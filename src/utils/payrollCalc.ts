// ============================================================
// Centralized payroll computation.
//
// Single source of truth for the monthly payroll calculation.
// All statutory rates (PF / ESI / PT) and rules (OT threshold,
// work days, proration) come from client settings, with defaults
// matching the legacy behavior.
//
// Bug fixes vs legacy behavior:
//  - PT only applies when the employee has a registered PT state
//    and has earnings (pt_state 'None' → ₹0; no negative salary)
//  - net salary is clamped at ₹0 (never negative)
//  - early-departure penalty uses rule_work_end, not 21:00
//  - PF/ESI rates + caps are client-configurable
//  - fixed-salary absent-day proration is opt-in (default OFF)
// ============================================================

import { timeToMins } from '../helpers';
import { num, str, bool, round2 } from './ruleDefaults';

export interface PayrollSettingsLike {
  rule_work_start?: string;
  rule_work_end?: string;
  rule_grace?: number;
  rule_early_pen?: number;
  rule_ot_threshold_min?: number;
  rule_work_days_month?: number;
  pf_emp_percent?: number;
  pf_empr_percent?: number;
  pf_cap?: number;
  esi_emp_percent?: number;
  esi_empr_percent?: number;
  esi_cap?: number;
  pt_amount?: number;
  prorate_absent_days?: boolean;
}

/** Half-hour penalty deduction for a single attendance log. */
export function computePenaltyForLog(log: any, emp: any, settings: any): number {
  if (!log || !log.in_time || !log.out_time) return 0;
  const inMins = timeToMins(log.in_time);
  const outMins = timeToMins(log.out_time);
  const schMins = timeToMins(str(settings, 'rule_work_start', '09:00'));
  const endMins = timeToMins(str(settings, 'rule_work_end', '17:30'));
  const grace = num(settings, 'rule_grace', 15);
  const earlyLimit = num(settings, 'rule_early_pen', 30);

  const lateMins = Math.max(0, inMins - schMins);
  const earlyMins = Math.max(0, endMins - outMins);
  let pHours = 0;
  if (lateMins > grace) pHours += 1;
  if (earlyMins >= earlyLimit) pHours += 1;

  const workDays = num(settings, 'rule_work_days_month', 26);
  const hourlyWage = emp && emp.salary_type === 'Hourly'
    ? (emp.hourly_rate || 0)
    : ((emp && emp.basic ? emp.basic : 0) / (workDays * 8));

  const deductPercent = num(settings, 'rule_deduct_percent', 50);
  return pHours * hourlyWage * (deductPercent / 100);
}

/**
 * Full monthly payroll record for one employee.
 * `logs` = attendance rows for the target month; `loans` = all loans (filtered internally).
 */
export function computePayrollForEmployee(
  emp: any,
  logs: any[],
  loans: any[],
  settings: any,
  targetMonth: string,
): any {
  let presentDays = 0, absentDays = 0, halfDays = 0, lateDeductions = 0, totalOTMins = 0, totalWorkedMins = 0;

  (logs || []).forEach((log: any) => {
    if (log.status === 'Present' || log.status === 'Late') presentDays++;
    else if (log.status === 'Half-Day') halfDays += 0.5;
    else if (log.status === 'Absent') absentDays++;
    lateDeductions += computePenaltyForLog(log, emp, settings);
    // PostgreSQL numeric fields can arrive as strings through REST. Convert
    // explicitly so multiple days are added rather than concatenated.
    totalOTMins += Number(log.overtime) || 0;
    totalWorkedMins += Number(log.duration) || 0;
  });

  const totalDaysWorked = presentDays + halfDays;
  let basic = 0, otPay = 0;

  if (emp.salary_type === 'Hourly') {
    const hourlyRate = emp.hourly_rate || 0;
    const regularHours = Math.max(0, (totalWorkedMins - totalOTMins) / 60);
    const otHours = totalOTMins / 60;
    basic = round2(regularHours * hourlyRate);
    otPay = otHours * hourlyRate;
  } else {
    basic = emp.basic || 0;
    const otHours = totalOTMins / 60;
    otPay = otHours * (emp.ot_rate || 0);

    // Opt-in proration of fixed salary by days worked
    if (bool(settings, 'prorate_absent_days', false)) {
      const workDays = num(settings, 'rule_work_days_month', 26);
      const ratio = workDays > 0 ? Math.min(1, Math.max(0, totalDaysWorked / workDays)) : 1;
      basic = round2(basic * ratio);
    }
  }

  const monthBonuses = emp.monthly_bonuses || {};
  const attendanceBonus = monthBonuses[targetMonth] !== undefined
    ? monthBonuses[targetMonth]
    : (emp.attendance_bonus || 0);
  const grossEarnings = round2(basic + otPay + attendanceBonus);

  // ---- Statutory deductions (configurable) ----
  let pfEmployee = 0, pfEmployer = 0;
  if (emp.pf) {
    const pfBasis = Math.min(basic, num(settings, 'pf_cap', 15000));
    pfEmployee = round2(pfBasis * num(settings, 'pf_emp_percent', 12) / 100);
    pfEmployer = round2(pfBasis * num(settings, 'pf_empr_percent', 13.61) / 100);
  }

  let esiEmployee = 0, esiEmployer = 0;
  if (emp.esi && grossEarnings <= num(settings, 'esi_cap', 21000)) {
    esiEmployee = round2(grossEarnings * num(settings, 'esi_emp_percent', 0.75) / 100);
    esiEmployer = round2(grossEarnings * num(settings, 'esi_empr_percent', 3.25) / 100);
  }

  // PT applies only when the employee is registered in a PT state AND has earnings
  const pt = (emp.pt_state && emp.pt_state !== 'None' && grossEarnings > 0)
    ? num(settings, 'pt_amount', 200)
    : 0;

  // ---- Loan / advance outstanding (scoped to this employee) ----
  const empLoans = (loans || []).filter((l: any) => l.emp_code === emp.id);
  const activeLoan = empLoans.find((l: any) => {
    const payments = l.payments || [];
    const given = payments.filter((t: any) => t.type === 'LOAN_GIVEN').reduce((s: number, t: any) => s + t.amount, 0);
    const received = payments.filter((t: any) => t.type === 'LOAN_RECEIVED').reduce((s: number, t: any) => s + t.amount, 0);
    return (given || l.amount) - (received || l.repaid) > 0;
  });
  const outstandingLoan = activeLoan ? (() => {
    const payments = activeLoan.payments || [];
    const given = payments.filter((t: any) => t.type === 'LOAN_GIVEN').reduce((s: number, t: any) => s + t.amount, 0);
    const received = payments.filter((t: any) => t.type === 'LOAN_RECEIVED').reduce((s: number, t: any) => s + t.amount, 0);
    return (given || activeLoan.amount) - (received || activeLoan.repaid);
  })() : 0;

  const totalDeductions = round2(pfEmployee + esiEmployee + pt + lateDeductions);
  const netSalary = Math.max(0, round2(grossEarnings - totalDeductions));

  return {
    empId: emp.id, name: emp.name, designation: emp.designation,
    department: emp.department, salaryType: emp.salary_type || 'Fixed',
    hourlyRate: emp.hourly_rate || 0,
    totalHours: round2(totalWorkedMins / 60),
    basic: round2(basic), attendanceBonus,
    otHours: round2(totalOTMins / 60), otPay: round2(otPay),
    gross: round2(grossEarnings),
    pfEmp: pfEmployee, pfEmpr: pfEmployer,
    esiEmp: esiEmployee, esiEmpr: esiEmployer, pt,
    latePenalty: round2(lateDeductions),
    totalDeductions,
    net: netSalary,
    daysWorked: totalDaysWorked,
    presentDays, halfDays, absentDays,
    loanId: activeLoan ? activeLoan.id : null,
    outstandingLoan,
  };
}
