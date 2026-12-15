import { Router, Response } from 'express';
import { q, getSupabase, fetchAll } from '../services/supabaseService';
import { getClientId } from '../services/licenseService';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { AuthenticatedRequest } from '../types';
import { logger } from '../logger';

const router = Router();

router.get('/db', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const [employees, attendance, loans, payrolls, settings] = await Promise.all([
    fetchAll(() => q('employees').select('*').order('id')),
    fetchAll(() => q('attendance').select('*').order('id')),
    fetchAll(() => q('loans').select('*').order('id')),
    fetchAll(() => q('payrolls').select('*').order('id')),
    fetchAll(() => q('settings').select('*').order('client_id'))
  ]);
  const db = {
    employees,
    attendance,
    loans,
    payrolls,
    settings: settings.length > 0 ? settings[0] : {}
  };
  res.json(db);
}));

router.post('/db/restore', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const restored = req.body;
  if (!restored.employees || !restored.attendance || !restored.loans || !restored.settings) {
    res.status(400).json({ error: 'Invalid backup structure' });
    return;
  }

  const supabase = getSupabase();

  await Promise.all([
    q('employees').delete().neq('id', ''),
    q('attendance').delete().neq('id', 0),
    q('loans').delete().neq('id', ''),
    q('payrolls').delete().neq('id', 0)
  ]);

  if (restored.employees.length > 0) {
    const empInserts = restored.employees.map((e: any) => ({
      id: e.id, name: e.name, designation: e.designation || '', department: e.department || '',
      doj: e.doj || '', contact: e.contact || '',
      salary_type: e.salary?.type || 'Fixed', basic: e.salary?.basic || 0,
      hourly_rate: e.salary?.hourlyRate || 0, ot_rate: e.salary?.otRate || 0,
      attendance_bonus: e.salary?.attendanceBonus || 0,
      pf: e.compliance?.pf || false, esi: e.compliance?.esi || false,
      pt_state: e.compliance?.ptState || 'None',
      bank_name: e.bank?.name || '', bank_account: e.bank?.account || '',
      bank_ifsc: e.bank?.ifsc || '', bank_method: e.bank?.method || 'Bank Transfer',
      avatar: e.avatar || ''
    }));
    empInserts.forEach((e: any) => e.client_id = getClientId());
    await supabase.from('employees').insert(empInserts);
  }

  if (restored.attendance.length > 0) {
    const attInserts = restored.attendance.map((a: any) => ({
      emp_code: a.empCode, date: a.date, punches: a.punches || [],
      in_time: a.in || '', out_time: a.out || '',
      status: a.status || 'Absent', duration: a.duration || 0,
      overtime: a.overtime || 0, deductions: a.deductions || 0
    }));
    attInserts.forEach((a: any) => a.client_id = getClientId());
    await supabase.from('attendance').insert(attInserts);
  }

  if (restored.loans.length > 0) {
    const loanInserts = restored.loans.map((l: any) => ({
      id: l.id, emp_code: l.empCode, amount: l.amount || 0,
      emi: l.emi || 0, tenure: l.tenure || 0, repaid: l.repaid || 0,
      reason: l.reason || '', date: l.date || '',
      payments: l.payments || [], adjustments: l.adjustments || []
    }));
    loanInserts.forEach((l: any) => l.client_id = getClientId());
    await supabase.from('loans').insert(loanInserts);
  }

  if (restored.payrolls && restored.payrolls.length > 0) {
    const prInserts = restored.payrolls.map((p: any) => ({
      month: p.month, records: p.records || []
    }));
    prInserts.forEach((p: any) => p.client_id = getClientId());
    await supabase.from('payrolls').insert(prInserts);
  }

  await supabase.from('settings').upsert({
    client_id: getClientId(),
    company_name: restored.settings.company?.name || '',
    company_address: restored.settings.company?.address || '',
    company_pan: restored.settings.company?.pan || '',
    company_tan: restored.settings.company?.tan || '',
    company_gst: restored.settings.company?.gst || '',
    company_reg: restored.settings.company?.registration || '',
    rule_work_start: restored.settings.rules?.workStart || '09:00',
    rule_work_end: restored.settings.rules?.workEnd || '17:30',
    rule_grace: restored.settings.rules?.gracePeriod || 15,
    rule_late_pen: restored.settings.rules?.latePenaltyMin || 30,
    rule_early_pen: restored.settings.rules?.earlyPenaltyMin || 30,
    rule_weekly_off: restored.settings.rules?.weeklyOff || 'Thursday',
    rule_deduct_percent: restored.settings.rules?.deductPercent ?? 50,
    rule_ot_threshold_min: restored.settings.rules?.otThresholdMin ?? 480,
    rule_half_day_min: restored.settings.rules?.halfDayMin ?? 300,
    rule_punch_debounce_sec: restored.settings.rules?.punchDebounceSec ?? 120,
    rule_work_days_month: restored.settings.rules?.workDaysMonth ?? 26,
    attendance_bonus_amount: restored.settings.rules?.attendanceBonusAmount ?? 2000,
    prorate_absent_days: restored.settings.rules?.prorateAbsentDays ?? false,
    theme_color: restored.settings.themeColor || '#8b5cf6'
  });

  res.json({ success: true, message: 'Database restored successfully!' });
}));

export default router;
