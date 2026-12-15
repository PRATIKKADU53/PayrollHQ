// ============================================================
// Attendance recalculation service.
//
// Recomputes stored attendance rows from their raw punch lists
// using the CURRENT settings (shift times, grace, penalties, OT
// threshold, half-day threshold, work-days divisor). This is what
// keeps the books consistent when the admin changes shift rules:
// rows punched under the old schedule are re-derived in place.
// ============================================================

import { q, getSupabase, fetchAll } from './supabaseService';
import { getClientId } from './licenseService';
import { computeAttendance } from '../utils/attendanceCalc';

export interface RecalcResult {
  processed: number;
  updated: number;
}

export async function recalculateAttendance(opts?: { month?: string }): Promise<RecalcResult> {
  // Helper: given a YYYY-MM string, return the first day of that month and the first day of next month
  function monthBounds(month: string): { start: string; end: string } {
    const [year, mon] = month.split('-');
    const start = `${year}-${mon}-01`;
    const end = mon === '12' ? `${parseInt(year) + 1}-01-01` : `${year}-${String(parseInt(mon) + 1).padStart(2, '0')}-01`;
    return { start, end };
  }

  const [employees, settingsArr] = await Promise.all([
    fetchAll(() => q('employees').select('*').order('id')),
    fetchAll(() => q('settings').select('*').order('client_id'))
  ]);
  const settings = settingsArr.length > 0 ? settingsArr[0] : {};
  const empById = new Map<string, any>(employees.map((e: any) => [e.id, e]));

  const rows = await fetchAll(() => {
    let query = q('attendance').select('*');
    if (opts?.month) {
      const { start, end } = monthBounds(opts.month);
      query = query.gte('date', start).lt('date', end);
    }
    return query.order('id');
  });

  const updated: any[] = [];
  rows.forEach((row: any) => {
    const emp = empById.get(row.emp_code);
    if (!emp) return;
    const calc = computeAttendance(emp, row.punches, settings);
    const changed =
      (row.status || '') !== calc.status ||
      (row.in_time || '') !== (calc.inTime || '') ||
      (row.out_time || '') !== (calc.outTime || '') ||
      Number(row.duration || 0) !== calc.totalMins ||
      Number(row.overtime || 0) !== calc.overtime ||
      Number(row.deductions || 0) !== calc.deductions;
    if (changed) {
      updated.push({
        client_id: getClientId(),
        emp_code: row.emp_code,
        date: row.date,
        punches: calc.punches,
        in_time: calc.inTime,
        out_time: calc.outTime,
        status: calc.status,
        duration: calc.totalMins,
        overtime: calc.overtime,
        deductions: calc.deductions
      });
    }
  });

  if (updated.length > 0) {
    await getSupabase().from('attendance').upsert(updated, { onConflict: 'client_id,emp_code,date' });
  }
  return { processed: rows.length, updated: updated.length };
}
