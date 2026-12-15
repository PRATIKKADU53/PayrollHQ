import { Router, Response } from 'express';
import { q, getSupabase, fetchAll } from '../services/supabaseService';
import { getClientId } from '../services/licenseService';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { createEmployeeSchema, updateEmployeeSchema } from '../validators';
import { asyncHandler } from '../utils/asyncHandler';
import { flattenEmp } from '../helpers';
import { AuthenticatedRequest } from '../types';
import { logger } from '../logger';

const router = Router();

router.get('/', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const data = await fetchAll(() => q('employees').select('*').order('id'));
  res.json(data.map(flattenEmp));
}));

router.post('/', requireAuth, validate(createEmployeeSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const newEmp = req.body;
  const { data: existing } = await q('employees').select('id').eq('id', newEmp.id).maybeSingle();
  if (existing) {
    res.status(400).json({ error: 'Employee Code already exists!' });
    return;
  }
  const avatar = newEmp.name.split(' ').map((n: string) => n[0]).join('').toUpperCase().substring(0, 2);
  const supabase = getSupabase();
  const { data, error } = await supabase.from('employees').insert({
    client_id: getClientId(), id: newEmp.id, name: newEmp.name, designation: newEmp.designation || '',
    department: newEmp.department || '', doj: newEmp.doj || '', contact: newEmp.contact || '',
    salary_type: newEmp.salary?.type || 'Fixed', basic: newEmp.salary?.basic || 0,
    hourly_rate: newEmp.salary?.hourlyRate || 0, ot_rate: newEmp.salary?.otRate || 0,
    attendance_bonus: newEmp.salary?.attendanceBonus || 0,
    monthly_bonuses: newEmp.salary?.monthlyBonuses || {},
    pf: newEmp.compliance?.pf || false, esi: newEmp.compliance?.esi || false,
    pt_state: newEmp.compliance?.ptState || 'None',
    bank_name: newEmp.bank?.name || '', bank_account: newEmp.bank?.account || '',
    bank_ifsc: newEmp.bank?.ifsc || '', bank_method: newEmp.bank?.method || 'Bank Transfer',
    avatar
  }).select().single();
  if (error) {
    if (error.message && error.message.includes('duplicate key')) {
      res.status(400).json({ error: 'Employee Code already exists!' });
      return;
    }
    res.status(400).json({ error: error.message });
    return;
  }
  res.status(201).json(flattenEmp(data));
}));

router.get('/:id', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { data } = await q('employees').select('*').eq('id', req.params.id).single();
  if (!data) {
    res.status(404).json({ error: 'Employee not found' });
    return;
  }
  res.json(flattenEmp(data));
}));

router.put('/:id', requireAuth, validate(updateEmployeeSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const updated = req.body;
  const payload: Record<string, any> = {};
  if (updated.name !== undefined) payload.name = updated.name;
  if (updated.designation !== undefined) payload.designation = updated.designation;
  if (updated.department !== undefined) payload.department = updated.department;
  if (updated.doj !== undefined) payload.doj = updated.doj;
  if (updated.contact !== undefined) payload.contact = updated.contact;
  if (updated.salary?.type !== undefined) payload.salary_type = updated.salary.type;
  if (updated.salary?.basic !== undefined) payload.basic = updated.salary.basic;
  if (updated.salary?.hourlyRate !== undefined) payload.hourly_rate = updated.salary.hourlyRate;
  if (updated.salary?.otRate !== undefined) payload.ot_rate = updated.salary.otRate;
  if (updated.salary?.attendanceBonus !== undefined) payload.attendance_bonus = updated.salary.attendanceBonus;
  if (updated.salary?.monthlyBonuses !== undefined) payload.monthly_bonuses = updated.salary.monthlyBonuses;
  if (updated.compliance?.pf !== undefined) payload.pf = updated.compliance.pf;
  if (updated.compliance?.esi !== undefined) payload.esi = updated.compliance.esi;
  if (updated.compliance?.ptState !== undefined) payload.pt_state = updated.compliance.ptState;
  if (updated.bank?.name !== undefined) payload.bank_name = updated.bank.name;
  if (updated.bank?.account !== undefined) payload.bank_account = updated.bank.account;
  if (updated.bank?.ifsc !== undefined) payload.bank_ifsc = updated.bank.ifsc;
  if (updated.bank?.method !== undefined) payload.bank_method = updated.bank.method;

  const { data, error } = await q('employees').update(payload).eq('id', req.params.id).select().single();
  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }
  res.json(flattenEmp(data));
}));

router.delete('/:id', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await Promise.all([
    q('attendance').delete().eq('emp_code', req.params.id),
    q('loans').delete().eq('emp_code', req.params.id)
  ]);
  const { error } = await q('employees').delete().eq('id', req.params.id);
  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }
  res.json({ success: true, message: 'Employee deleted successfully!' });
}));

export default router;
