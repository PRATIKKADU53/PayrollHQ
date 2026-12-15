import { Router, Response } from 'express';
import { q, getSupabase, fetchAll } from '../services/supabaseService';
import { getClientId } from '../services/licenseService';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { calculatePayrollSchema, lockPayrollSchema, setPaidSchema } from '../validators';
import { asyncHandler } from '../utils/asyncHandler';
import { computePayrollForEmployee } from '../utils/payrollCalc';
import { AuthenticatedRequest } from '../types';

const router = Router();

// Helper: given a YYYY-MM string, return the first day of that month and the first day of next month
function monthBounds(month: string): { start: string; end: string } {
  const [year, mon] = month.split('-');
  const start = `${year}-${mon}-01`;
  const end = mon === '12' ? `${parseInt(year) + 1}-01-01` : `${year}-${String(parseInt(mon) + 1).padStart(2, '0')}-01`;
  return { start, end };
}

// Shared: compute the payroll records for a month (same engine as /calculate).
// Single source of truth so the paid toggle and the calc screen never drift.
async function calculateMonthRecords(month: string): Promise<any[]> {
  const { start, end } = monthBounds(month);
  const [employees, allAttendance, loans, settingsArr] = await Promise.all([
    fetchAll(() => q('employees').select('*').order('id')),
    fetchAll(() => q('attendance').select('*').gte('date', start).lt('date', end).order('id')),
    fetchAll(() => q('loans').select('*').order('id')),
    fetchAll(() => q('settings').select('*').order('client_id'))
  ]);
  const settings = settingsArr.length > 0 ? settingsArr[0] : {};

  return employees.map((emp: any) => {
    const empLogs = allAttendance.filter((a: any) => a.emp_code === emp.id && a.date.startsWith(month));
    return computePayrollForEmployee(emp, empLogs, loans, settings, month);
  });
}

// Carry previously saved paid flags onto freshly computed records
// (used when a stored payroll row is missing the toggled employee).
function mergePaidFlags(fresh: any[], stored: any[] | undefined | null): void {
  const paidByEmp = new Map<string, boolean>();
  (stored || []).forEach((r: any) => {
    if (r && typeof r.paid === 'boolean') paidByEmp.set(r.empId, r.paid);
  });
  fresh.forEach((r: any) => {
    const p = paidByEmp.get(r.empId);
    if (p !== undefined) r.paid = p;
  });
}

router.get('/', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const data = await fetchAll(() => q('payrolls').select('*').order('id'));
  res.json(data.map((p: any) => ({ month: p.month, records: p.records })));
}));

router.post('/calculate', requireAuth, validate(calculatePayrollSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { month: targetMonth } = req.body;
  const results = await calculateMonthRecords(targetMonth);
  res.json({ month: targetMonth, records: results });
}));

router.post('/lock', requireAuth, validate(lockPayrollSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const record = req.body;
  record.records.forEach((r: any) => { if (r.paid === undefined) r.paid = false; });

  const supabase = getSupabase();
  await supabase.from('payrolls').upsert({ client_id: getClientId(), month: record.month, records: record.records }, { onConflict: 'client_id,month' });
  res.json({ success: true, message: `Payroll locked for ${record.month} successfully!` });
}));

router.put('/paid', requireAuth, validate(setPaidSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { month, empId, paid } = req.body;
  const { data: payrolls } = await q('payrolls').select('*').eq('month', month).limit(1);
  const existing = payrolls && payrolls.length > 0 ? payrolls[0] : null;

  let records: any[] = existing ? [...(existing.records || [])] : [];
  let rec = records.find((r: any) => r.empId === empId);

  if (!rec) {
    // Self-heal: no locked payroll for this month (or the employee is missing
    // from it). Compute the month server-side, preserve any saved paid flags,
    // and persist a row with the toggled record so the toggle always works.
    records = await calculateMonthRecords(month);
    mergePaidFlags(records, existing ? existing.records : null);
    rec = records.find((r: any) => r.empId === empId);
    if (!rec) {
      res.status(404).json({ error: 'Employee not found in payroll calculation' });
      return;
    }
  }

  rec.paid = !!paid;

  if (existing) {
    await q('payrolls').update({ records }).eq('id', existing.id);
  } else {
    await getSupabase().from('payrolls').upsert(
      { client_id: getClientId(), month, records },
      { onConflict: 'client_id,month' }
    );
  }

  res.json({ success: true, empId, paid: rec.paid, created: !existing });
}));

export default router;
