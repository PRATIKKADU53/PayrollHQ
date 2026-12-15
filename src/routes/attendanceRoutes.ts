import { Router, Response } from 'express';
import { q, getSupabase, fetchAll } from '../services/supabaseService';
import { getClientId } from '../services/licenseService';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { punchSchema, editAttendanceSchema, bulkAttendanceSchema } from '../validators';
import { asyncHandler } from '../utils/asyncHandler';
import { expandAtt, normalizeTimeStr, normalizeDateStr } from '../helpers';
import { computeAttendance, isWithinDebounce } from '../utils/attendanceCalc';
import { recalculateAttendance } from '../services/attendanceService';
import { AuthenticatedRequest } from '../types';

const router = Router();

router.get('/', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const params = req.query;
  const buildQuery = () => {
    let query = q('attendance').select('*');
    if (params.empCode) query = query.eq('emp_code', params.empCode);
    if (params.date) query = query.eq('date', params.date);
    if (params.month) {
      const [year, month] = (params.month as string).split('-');
      const startDate = `${params.month}-01`;
      const lastDay = new Date(parseInt(year), parseInt(month), 0).getDate();
      const endDate = `${params.month}-${lastDay}`;
      query = query.gte('date', startDate).lte('date', endDate);
    }
    return query.order('date').order('id');
  };
  const data = await fetchAll(buildQuery);
  res.json(data.map((a: any) => expandAtt(a)));
}));

async function loadSettings(): Promise<any> {
  const { data: settingsArr } = await q('settings').select('*').limit(1);
  return settingsArr && settingsArr.length > 0 ? settingsArr[0] : {};
}

router.post('/', requireAuth, validate(punchSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const punch = req.body;
  const { data: emp } = await q('employees').select('*').eq('id', punch.empCode).single();
  if (!emp) {
    res.status(404).json({ error: 'Employee code not found.' });
    return;
  }
  const settings = await loadSettings();

  let { data: logs } = await q('attendance')
    .select('*').eq('emp_code', punch.empCode).eq('date', punch.date).limit(1);
  let log = logs && logs.length > 0 ? logs[0] : null;
  if (!log) {
    log = { emp_code: punch.empCode, date: punch.date, punches: [], in_time: '', out_time: '', status: 'Absent', duration: 0, overtime: 0, deductions: 0 };
  }

  if (log.punches && log.punches.length > 0) {
    const lastTime = log.punches[log.punches.length - 1];
    if (isWithinDebounce(lastTime, punch.time, settings)) {
      res.json({ success: false, message: `Consecutive punch within ${settings.rule_punch_debounce_sec ?? 120} seconds ignored.` });
      return;
    }
  }

  const calc = computeAttendance(emp, [...(log.punches || []), punch.time], settings);

  const supabase = getSupabase();
  const payload = {
    client_id: getClientId(), emp_code: punch.empCode, date: punch.date,
    punches: calc.punches, in_time: calc.inTime, out_time: calc.outTime,
    status: calc.status, duration: calc.totalMins, overtime: calc.overtime, deductions: calc.deductions
  };

  const { data: saved } = await supabase.from('attendance').upsert(payload, { onConflict: 'client_id,emp_code,date' }).select().single();
  res.json(expandAtt(saved));
}));

router.post('/edit', requireAuth, validate(editAttendanceSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const punch = req.body;
  const { data: emp } = await q('employees').select('*').eq('id', punch.empCode).single();
  if (!emp) {
    res.status(404).json({ error: 'Employee code not found.' });
    return;
  }
  const settings = await loadSettings();

  if (punch.absent || !punch.in) {
    await q('attendance').delete().eq('emp_code', punch.empCode).eq('date', punch.date);
    res.json({ empCode: punch.empCode, date: punch.date, punches: [], in: '', out: '', status: 'Absent', duration: 0, overtime: 0, deductions: 0 });
    return;
  }

  const inTime = punch.in.includes(':') && punch.in.split(':').length === 2 ? punch.in + ':00' : punch.in;
  const outTime = punch.out ? (punch.out.includes(':') && punch.out.split(':').length === 2 ? punch.out + ':00' : punch.out) : '';
  const calc = computeAttendance(emp, outTime ? [inTime, outTime] : [inTime], settings);

  const supabase = getSupabase();
  const payload = {
    client_id: getClientId(), emp_code: punch.empCode, date: punch.date,
    punches: calc.punches, in_time: calc.inTime, out_time: calc.outTime,
    status: calc.status, duration: calc.totalMins, overtime: calc.overtime, deductions: calc.deductions
  };
  const { data: saved } = await supabase.from('attendance').upsert(payload, { onConflict: 'client_id,emp_code,date' }).select().single();
  res.json(expandAtt(saved));
}));

router.post('/recalculate', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const month = req.body?.month || undefined;
  const result = await recalculateAttendance({ month });
  res.json({ success: true, ...result });
}));

router.post('/bulk', requireAuth, validate(bulkAttendanceSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const payload = req.body;
  const lines = payload.dataStr ? payload.dataStr.split(/\r?\n/) : [];
  let parsedCount = 0;
  let skippedCount = 0;

  const { data: allEmps } = await q('employees').select('*');
  const settings = await loadSettings();
  const empById = new Map<string, any>((allEmps || []).map((e: any) => [e.id, e]));

  const recordsToUpsert: any[] = [];

  // Shared builder: computes a row for one employee + one day from raw punches
  const buildRecord = (emp: any, empCode: string, date: string, punches: string[]): boolean => {
    const calc = computeAttendance(emp, punches, settings);
    recordsToUpsert.push({
      emp_code: empCode, date, punches: calc.punches, in_time: calc.inTime, out_time: calc.outTime,
      status: calc.status, duration: calc.totalMins, overtime: calc.overtime, deductions: calc.deductions
    });
    parsedCount++;
    return true;
  };

  // Resolve raw employee id (e.g. "123" → "EMP123" or numeric suffix match)
  const resolveEmp = (rawId: string): any => {
    const direct = empById.get(rawId);
    if (direct) return direct;
    if (/^\d+$/.test(rawId)) {
      const padded = 'EMP' + rawId.padStart(3, '0');
      const viaPad = empById.get(padded);
      if (viaPad) return viaPad;
      const numVal = parseInt(rawId);
      for (const [id, e] of empById) {
        const m = id.match(/\d+$/);
        if (m && parseInt(m[0]) === numVal) return e;
      }
    }
    return null;
  };

  if (payload.format === 'DAT') {
    const punchMap: Record<string, string[]> = {};
    lines.forEach((line: string) => {
      const lineClean = line.replace(/\r/g, '').trim();
      if (!lineClean) return;
      let cols = lineClean.split('\t');
      if (cols.length < 2) cols = lineClean.split(/\s+/);
      if (cols.length < 2) return;
      const matchedEmp = resolveEmp(cols[0].trim());
      if (!matchedEmp) { skippedCount++; return; }
      const empCode = matchedEmp.id;
      let date = '';
      const ymdMatch = lineClean.match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
      const dmyMatch = lineClean.match(/(\d{2})[-/](\d{2})[-/](\d{4})/);
      if (ymdMatch) date = `${ymdMatch[1]}-${ymdMatch[2]}-${ymdMatch[3]}`;
      else if (dmyMatch) date = `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
      else { skippedCount++; return; }
      const timeMatch = lineClean.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
      if (!timeMatch) { skippedCount++; return; }
      const h = timeMatch[1].padStart(2, '0');
      const m = timeMatch[2].padStart(2, '0');
      const s = timeMatch[3] ? timeMatch[3].padStart(2, '0') : '00';
      const time = `${h}:${m}:${s}`;
      const key = `${empCode}_${date}`;
      if (!punchMap[key]) punchMap[key] = [];
      punchMap[key].push(time);
    });
    Object.keys(punchMap).forEach(key => {
      const [empCode, date] = key.split('_');
      const emp = empById.get(empCode);
      if (!emp) { skippedCount++; return; }
      const times = punchMap[key].sort().filter((t, i, arr) => {
        if (i === 0) return true;
        return !isWithinDebounce(arr[i - 1], t, settings);
      });
      if (times.length === 0) return;
      buildRecord(emp, empCode, date, times);
    });
  } else if (payload.format === 'CSV') {
    lines.forEach((line: string, idx: number) => {
      if (idx === 0 && line.toLowerCase().includes('code')) return;
      if (!line.trim()) return;
      const cols = line.split(',');
      if (cols.length < 3) return;
      const empCode = cols[0].trim();
      const date = cols[1].trim();
      const inTime = cols[2].trim();
      const outTime = cols.length > 3 ? cols[3].trim() : '';
      const emp = empById.get(empCode);
      if (!emp) { skippedCount++; return; }
      buildRecord(emp, empCode, date, outTime ? [inTime, outTime] : [inTime]);
    });
  } else if (payload.format === 'EXCEL') {
    let year = new Date().getFullYear();
    let month = new Date().getMonth() + 1;
    const processedKeys = new Set<string>();
    const monthMap: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    for (let i = 0; i < payload.rows.length; i++) {
      const row = payload.rows[i];
      if (!row || row.length === 0) continue;
      const firstCell = String(row[0] || '').trim();
      if (firstCell.includes('Date:') || firstCell.includes('Month:')) {
        let dm = firstCell.match(/Date:\s*(\d{4})[-/](\d{1,2})/);
        if (dm) { year = parseInt(dm[1]); month = parseInt(dm[2]); break; }
        dm = firstCell.match(/(?:Date|Month):\s*(\d{1,2})[-/](\d{4})/);
        if (dm) { month = parseInt(dm[1]); year = parseInt(dm[2]); break; }
        dm = firstCell.match(/(?:Date|Month):\s*([A-Za-z]+)\s+(\d{4})/);
        if (dm) {
          const mn = dm[1].substring(0, 3).toLowerCase();
          if (monthMap[mn]) { month = monthMap[mn]; year = parseInt(dm[2]); break; }
        }
      }
    }
    let currentEmp: any = null;
    let dayHeaders: (number | null)[] | null = null;
    for (let i = 0; i < payload.rows.length; i++) {
      const row = payload.rows[i];
      if (!row || row.length === 0) continue;
      const firstCell = String(row[0] || '').trim();
      if (firstCell.includes('ID:') && firstCell.includes('Name:')) {
        const idMatch = firstCell.match(/ID:\s*([A-Za-z0-9]+)/i);
        const nameMatch = firstCell.match(/Name:\s*([^\t,:]+?)(?:\s+Dept:|\s+Dept\.:|\s+Shift:|$)/i);
        if (idMatch) {
          const rawId = idMatch[1].trim();
          currentEmp = resolveEmp(rawId) || { id: rawId, name: nameMatch ? nameMatch[1].trim() : rawId };
        }
        dayHeaders = null;
        continue;
      }
      if (currentEmp && !dayHeaders) {
        const has1 = row.some((c: any) => parseInt(c) === 1);
        const has2 = row.some((c: any) => parseInt(c) === 2);
        if (has1 && has2) {
          dayHeaders = row.map((c: any) => { const v = parseInt(c); return (!isNaN(v) && v >= 1 && v <= 31) ? v : null; });
          continue;
        }
      }
      if (currentEmp && dayHeaders) {
        for (let ci = 0; ci < row.length; ci++) {
          const dayNum = dayHeaders[ci];
          if (!dayNum) continue;
          const cellVal = String(row[ci] || '').trim();
          if (!cellVal) continue;
          const timeMatches = cellVal.match(/(\d{1,2}:\d{2})/g);
          const punches = timeMatches ? timeMatches.map((t: string) => t.trim()) : [];
          if (punches.length === 0) continue;
          const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
          const empCode = currentEmp.id;
          const emp = empById.get(empCode);
          if (!emp) { skippedCount++; continue; }
          const key = `${empCode}_${dateStr}`;
          if (!processedKeys.has(key)) { processedKeys.add(key); }
          buildRecord(emp, empCode, dateStr, punches);
        }
      }
    }
  } else if (payload.format === 'FORMAT1') {
    // Daily Attendance Report — ZKTeco/ZKTime summary export (.xls / .xlsx).
    // Layout (2D grid sent from the frontend, 0-based rows):
    //   Employee row : col1 "Employee Code:" | col3 "<code>" | col4 "Employee Name :" | col7 "<name>"
    //   Header row   : col1 "Date" | col3 "InTime" | col4 "OutTime" | col8 "Status" ...
    //   Data rows    : col1 DD-Mon-YYYY | col3 InTime | col4 OutTime | col7 "H:MM" Total Duration | col8 Status
    // Days with IN but no OUT ("Present (No OutPunch)") carry an authoritative
    // Total Duration — we synthesize the missing OUT from it so the day stays
    // Present instead of collapsing to a 0-minute Absent.
    // The report may contain MANY employee sections one after another; every
    // "Employee Code:" row starts a new section, so we scan the whole sheet and
    // parse each section against its own employee. Sections whose employee code
    // is not registered in the current client are skipped (counted as skips).
    const format1Rows = payload.rows || [];
    const cell = (row: any, idx: number) =>
      (row && typeof row[idx] !== 'undefined' && row[idx] !== null) ? String(row[idx]).trim() : '';

    // 1) Locate every "Employee Code:" row across the whole sheet
    const sectionRows: number[] = [];
    for (let i = 0; i < format1Rows.length; i++) {
      if (/employee\s*code/i.test(cell(format1Rows[i], 1))) sectionRows.push(i);
    }
    if (sectionRows.length === 0) {
      res.status(400).json({ error: 'Invalid Daily Attendance Report: Employee Code row not found.' });
      return;
    }

    const processedKeys = new Set<string>();
    for (let s = 0; s < sectionRows.length; s++) {
      const secStart = sectionRows[s];
      const secEnd = s + 1 < sectionRows.length ? sectionRows[s + 1] : format1Rows.length;
      const empCode = cell(format1Rows[secStart], 3);
      if (!empCode) { skippedCount++; continue; }
      const emp = resolveEmp(empCode);
      if (!emp) { skippedCount++; continue; } // not registered in this client — skip section

      // 2) Find this section's column-header row ("Date" + "InTime"); data rows follow it
      let dataStart = -1;
      for (let i = secStart + 1; i < secEnd; i++) {
        if (/^date$/i.test(cell(format1Rows[i], 1)) && /^intime$/i.test(cell(format1Rows[i], 3))) {
          dataStart = i + 1;
          break;
        }
      }
      if (dataStart <= 0 || dataStart >= secEnd) { skippedCount++; continue; }

      // 3) Parse each day row within this section
      for (let i = dataStart; i < secEnd; i++) {
        const row = format1Rows[i];
        const date = normalizeDateStr(cell(row, 1));
        if (!date) continue; // blank / footer rows

        const key = `${emp.id}_${date}`;
        if (processedKeys.has(key)) { skippedCount++; continue; }
        processedKeys.add(key);

      let inTime = normalizeTimeStr(cell(row, 3));
      let outTime = normalizeTimeStr(cell(row, 4));

      // No-OutPunch fallback: Total Duration column is "H:MM" (e.g. "11:17")
      if (inTime && !outTime) {
        const dm = cell(row, 7).match(/^(\d+):(\d{1,2})/);
        if (dm) {
          const extraMins = parseInt(dm[1]) * 60 + parseInt(dm[2]);
          if (extraMins > 0) {
            const [h, m] = inTime.split(':').map(Number);
            let outMins = h * 60 + m + extraMins;
            if (outMins > 1439) outMins = 1439;
            outTime = `${String(Math.floor(outMins / 60)).padStart(2, '0')}:${String(outMins % 60).padStart(2, '0')}:00`;
          }
        }
      }

      const punches = [inTime, outTime].filter((t: string | null): t is string => t !== null);
      if (punches.length === 0) { skippedCount++; continue; }
      // Same debounce rule as the DAT / MAPPED paths
      const filtered = punches.slice().sort().filter((t, idx, arr) => {
        if (idx === 0) return true;
        return !isWithinDebounce(arr[idx - 1], t, settings);
      });
      if (filtered.length === 0) { skippedCount++; continue; }
      buildRecord(emp, emp.id, date, filtered);
      }
    }
  } else if (payload.format === 'MAPPED') {
    // Universal import: the frontend wizard has already parsed + normalized
    // arbitrary sheets into { emp, date, in, out, times } records. The backend
    // still resolves employees (with legacy id fallbacks), validates every
    // value defensively, applies the punch debounce, and computes attendance
    // through the shared pipeline so results match manual punches exactly.
    const sampleErrors: string[] = [];
    const noteError = (msg: string) => {
      if (sampleErrors.length < 20) sampleErrors.push(msg);
    };
    for (const rec of payload.records || []) {
      const rawEmp = String(rec.emp || '').trim();
      if (!rawEmp) { skippedCount++; noteError('Row with empty employee identifier'); continue; }
      const emp = resolveEmp(rawEmp);
      if (!emp) { skippedCount++; noteError(`Unknown employee code: ${rawEmp}`); continue; }
      const date = normalizeDateStr(rec.date);
      if (!date) { skippedCount++; noteError(`Bad date for ${rawEmp}: ${String(rec.date).slice(0, 40)}`); continue; }
      let punches: string[] = [];
      if (Array.isArray(rec.times) && rec.times.length > 0) {
        punches = rec.times
          .map((t: any) => normalizeTimeStr(String(t)))
          .filter((t: string | null): t is string => t !== null);
      } else {
        const inT = normalizeTimeStr(rec.in);
        const outT = normalizeTimeStr(rec.out);
        punches = [inT, outT].filter((t: string | null): t is string => t !== null);
      }
      if (punches.length === 0) {
        skippedCount++;
        noteError(`No valid times for ${rawEmp} on ${date}`);
        continue;
      }
      // Same debounce rule as the DAT path: consecutive punches within the
      // configured window (default 2 min) are treated as one.
      punches = punches.slice().sort().filter((t, i, arr) => {
        if (i === 0) return true;
        return !isWithinDebounce(arr[i - 1], t, settings);
      });
      if (punches.length === 0) { skippedCount++; continue; }
      buildRecord(emp, emp.id, date, punches);
    }
    res.json({ success: true, parsedCount, skippedCount, errors: sampleErrors });
    return;
  }
    const supabase = getSupabase();
    recordsToUpsert.forEach((r: any) => r.client_id = getClientId());
    await supabase.from('attendance').upsert(recordsToUpsert, { onConflict: 'client_id,emp_code,date' });
    res.json({ success: true, parsedCount, skippedCount });
}));

export default router;
