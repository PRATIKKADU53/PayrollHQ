import { describe, it, expect } from 'vitest';
import { timeToMins } from '../src/helpers';
import { computePayrollForEmployee, computePenaltyForLog } from '../src/utils/payrollCalc';

// ============================================================
// Tests against the REAL centralized payroll engine
// (src/utils/payrollCalc.ts), which replaced the replicated
// logic that previously lived in src/routes/payrollRoutes.ts.
// ============================================================

interface Employee {
  id: string;
  name: string;
  salary_type: string;
  basic: number;
  hourly_rate: number;
  ot_rate: number;
  attendance_bonus: number;
  monthly_bonuses: Record<string, number>;
  pf: boolean;
  esi: boolean;
  pt_state: string;
}

interface AttendanceLog {
  status: string;
  in_time: string;
  out_time: string;
  duration: number;
  overtime: number;
}

const DEFAULT_SETTINGS = {
  rule_work_start: '09:00',
  rule_work_end: '17:30',
  rule_grace: 15,
  rule_early_pen: 30,
  rule_deduct_percent: 50,
  rule_ot_threshold_min: 480,
  rule_work_days_month: 26,
  pf_emp_percent: 12,
  pf_empr_percent: 13.61,
  pf_cap: 15000,
  esi_emp_percent: 0.75,
  esi_empr_percent: 3.25,
  esi_cap: 21000,
  pt_amount: 200,
  prorate_absent_days: false,
};

function makeEmp(overrides: Partial<Employee> = {}): Employee {
  return {
    id: 'E1', name: 'Test', salary_type: 'Fixed', basic: 26000,
    hourly_rate: 0, ot_rate: 100, attendance_bonus: 0, monthly_bonuses: {},
    pf: false, esi: false, pt_state: 'None',
    ...overrides,
  };
}

function day(status: string, inTime: string, outTime: string, duration: number, overtime = 0): AttendanceLog {
  return { status, in_time: inTime, out_time: outTime, duration, overtime };
}

describe('timeToMins', () => {
  it('converts HH:MM to minutes for common times', () => {
    expect(timeToMins('09:00')).toBe(540);
    expect(timeToMins('17:00')).toBe(1020);
    expect(timeToMins('17:30')).toBe(1050);
    expect(timeToMins('08:30')).toBe(510);
    expect(timeToMins('12:00')).toBe(720);
    expect(timeToMins('21:00')).toBe(1260);
  });
});

describe('computePenaltyForLog', () => {
  const emp = makeEmp();
  it('returns 0 for null log or missing punches', () => {
    expect(computePenaltyForLog(null, emp, DEFAULT_SETTINGS)).toBe(0);
    expect(computePenaltyForLog({ status: 'Absent', in_time: '', out_time: '' }, emp, DEFAULT_SETTINGS)).toBe(0);
    expect(computePenaltyForLog({ status: 'Present', in_time: '09:00', out_time: '' }, emp, DEFAULT_SETTINGS)).toBe(0);
  });

  it('penalizes leaving before rule_work_end (16:00 → 90 min early)', () => {
    const log = day('Present', '09:00', '16:00', 420);
    // hourlyWage = 26000/(26*8) = 125 → 1 penalty hour * 62.5
    expect(computePenaltyForLog(log, emp, DEFAULT_SETTINGS)).toBe(62.5);
  });

  it('no penalty when leaving at/after work_end (FIXED: legacy used 21:00)', () => {
    const log = day('Present', '09:00', '18:00', 540);
    expect(computePenaltyForLog(log, emp, DEFAULT_SETTINGS)).toBe(0);
  });

  it('penalizes late arrival beyond grace', () => {
    const log = day('Late', '10:00', '17:30', 450);
    expect(computePenaltyForLog(log, emp, DEFAULT_SETTINGS)).toBe(62.5);
  });

  it('late + early on same day (arrive 10:00, leave 16:00) → 2 penalty hours', () => {
    const log = day('Late', '10:00', '16:00', 360);
    expect(computePenaltyForLog(log, emp, DEFAULT_SETTINGS)).toBe(125);
  });

  it('late within grace → no penalty', () => {
    const log = day('Present', '09:10', '17:30', 500);
    expect(computePenaltyForLog(log, emp, DEFAULT_SETTINGS)).toBe(0);
  });

  it('hourly employee uses hourly_rate as the wage base', () => {
    const hourly = makeEmp({ salary_type: 'Hourly', hourly_rate: 200 });
    const log = day('Late', '10:00', '16:00', 360);
    expect(computePenaltyForLog(log, hourly, DEFAULT_SETTINGS)).toBe(200); // 2 * (200*0.5)
  });

  it('work-days divisor from settings affects fixed penalty wage', () => {
    const custom = { ...DEFAULT_SETTINGS, rule_work_days_month: 20 };
    const log = day('Present', '09:00', '16:00', 420);
    // wage = 26000/(20*8) = 162.5 → 81.25
    expect(computePenaltyForLog(log, emp, custom)).toBe(81.25);
  });

  it('honors a custom penalty deduction percentage (rule_deduct_percent)', () => {
    const custom = { ...DEFAULT_SETTINGS, rule_deduct_percent: 25 };
    const log = day('Late', '10:00', '17:30', 450);
    // hourlyWage = 125 → 1 penalty hour * 125 * 25% = 31.25
    expect(computePenaltyForLog(log, emp, custom)).toBe(31.25);
  });

  it('honors a 100% penalty deduction percentage', () => {
    const custom = { ...DEFAULT_SETTINGS, rule_deduct_percent: 100 };
    const log = day('Late', '10:00', '16:00', 360);
    // 2 penalty hours * 125 * 100% = 250
    expect(computePenaltyForLog(log, emp, custom)).toBe(250);
  });
});

describe('Fixed employee salary', () => {
  const emp = makeEmp();

  it('full basic paid regardless of days worked (proration OFF by default)', () => {
    const result = computePayrollForEmployee(emp, [], [], DEFAULT_SETTINGS, '2026-06');
    expect(result.basic).toBe(26000);
    expect(result.daysWorked).toBe(0);
    expect(result.net).toBe(26000); // no deductions: no PT (pt_state None), no PF/ESI
  });

  it('absent days tracked but not prorated', () => {
    const logs = [day('Absent', '', '', 0)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.absentDays).toBe(1);
    expect(result.daysWorked).toBe(0);
    expect(result.basic).toBe(26000);
  });

  it('half-day counts as 0.5 days', () => {
    const logs = [
      day('Present', '09:00', '17:30', 510),
      day('Half-Day', '09:00', '13:00', 240),
    ];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.presentDays).toBe(1);
    expect(result.halfDays).toBe(0.5);
    expect(result.daysWorked).toBe(1.5);
  });

  it('proration opt-in: basic scales by days worked / work days', () => {
    const prorate = { ...DEFAULT_SETTINGS, prorate_absent_days: true };
    const logs = Array.from({ length: 13 }, () => day('Present', '09:00', '17:30', 510));
    const result = computePayrollForEmployee(emp, logs, [], prorate, '2026-06');
    expect(result.daysWorked).toBe(13);
    expect(result.basic).toBe(13000); // 26000 * 13/26
  });

  it('proration caps at full basic when days worked ≥ work days', () => {
    const prorate = { ...DEFAULT_SETTINGS, prorate_absent_days: true };
    const logs = Array.from({ length: 26 }, () => day('Present', '09:00', '17:30', 510));
    const result = computePayrollForEmployee(emp, logs, [], prorate, '2026-06');
    expect(result.basic).toBe(26000);
  });
});

describe('Hourly employee salary', () => {
  const emp = makeEmp({ salary_type: 'Hourly', basic: 0, hourly_rate: 200, ot_rate: 250 });

  it('calculates basic from regular hours only', () => {
    const logs = [day('Present', '09:00', '18:00', 540, 60)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.totalHours).toBe(9);
    expect(result.otHours).toBe(1);
    expect(result.basic).toBe(1600); // 8 * 200
    expect(result.otPay).toBe(200);  // 1 * 200
    expect(result.gross).toBe(1800);
  });

  it('zero hours worked → zero pay and net clamped at 0 (FIXED: was -200)', () => {
    const result = computePayrollForEmployee(emp, [], [], DEFAULT_SETTINGS, '2026-06');
    expect(result.basic).toBe(0);
    expect(result.otPay).toBe(0);
    expect(result.gross).toBe(0);
    expect(result.pt).toBe(0); // no earnings → no PT even with a PT state
    expect(result.net).toBe(0);
  });

  it('multiple days accumulate correctly', () => {
    const logs = [
      day('Present', '09:00', '18:00', 540, 60),
      day('Present', '09:00', '17:00', 480, 0),
      day('Present', '09:00', '17:30', 510, 30),
    ];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.totalHours).toBe(25.5);
    expect(result.otHours).toBe(1.5);
    expect(result.basic).toBe(4800); // 24 * 200
    expect(result.otPay).toBe(300);  // 1.5 * 200
  });

  it('sums string-valued attendance durations from database responses', () => {
    const logs = [
      day('Present', '09:00', '17:30', '510' as any, '30' as any),
      day('Present', '09:00', '17:00', '480' as any, '0' as any),
    ];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.totalHours).toBe(16.5);
    expect(result.otHours).toBe(0.5);
    expect(result.basic).toBe(3200);
  });
});

describe('Overtime calculation', () => {
  it('OT = minutes above configured threshold (default 480)', () => {
    const emp = makeEmp({ salary_type: 'Fixed', ot_rate: 100 });
    const logs = [day('Present', '09:00', '20:00', 660, 180)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.otHours).toBe(3);
    expect(result.otPay).toBe(300);
  });

  it('no OT under 8 hours', () => {
    const emp = makeEmp({ ot_rate: 100 });
    const logs = [day('Present', '09:00', '16:00', 420, 0)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.otHours).toBe(0);
    expect(result.otPay).toBe(0);
  });

  it('zero ot_rate → zero OT pay', () => {
    const emp = makeEmp({ ot_rate: 0 });
    const logs = [day('Present', '09:00', '20:00', 660, 180)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.otPay).toBe(0);
  });
});

describe('PF (Provident Fund) calculation', () => {
  const logs = [day('Present', '09:00', '18:00', 540, 60)];

  it('12% employee / 13.61% employer on basic capped at 15000', () => {
    const emp = makeEmp({ basic: 26000, pf: true });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.pfEmp).toBe(1800);   // 15000 * 0.12
    expect(result.pfEmpr).toBe(2041.5); // 15000 * 0.1361
  });

  it('no PF when emp.pf is false', () => {
    const emp = makeEmp({ pf: false });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.pfEmp).toBe(0);
    expect(result.pfEmpr).toBe(0);
  });

  it('PF on basic below cap uses full basic', () => {
    const emp = makeEmp({ basic: 12000, pf: true });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.pfEmp).toBe(1440); // 12000 * 0.12
  });

  it('custom PF rate and cap from settings', () => {
    const emp = makeEmp({ basic: 26000, pf: true });
    const custom = { ...DEFAULT_SETTINGS, pf_emp_percent: 10, pf_empr_percent: 11, pf_cap: 10000 };
    const result = computePayrollForEmployee(emp, logs, [], custom, '2026-06');
    expect(result.pfEmp).toBe(1000);  // 10000 * 0.10
    expect(result.pfEmpr).toBe(1100); // 10000 * 0.11
  });

  it('PF on hourly employee basic', () => {
    const emp = makeEmp({ salary_type: 'Hourly', basic: 0, hourly_rate: 200, pf: true });
    const oneDay = [day('Present', '09:00', '17:00', 480, 0)];
    const result = computePayrollForEmployee(emp, oneDay, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.basic).toBe(1600);
    expect(result.pfEmp).toBe(192);    // 1600 * 0.12
    expect(result.pfEmpr).toBe(217.76); // 1600 * 0.1361
  });
});

describe('ESI (Employee State Insurance) calculation', () => {
  const logs = [day('Present', '09:00', '18:00', 540, 60)];

  it('0.75% employee / 3.25% employer when gross ≤ 21000', () => {
    const emp = makeEmp({ basic: 15000, esi: true });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    // gross = 15000 + 100 (OT) = 15100
    expect(result.gross).toBe(15100);
    expect(result.esiEmp).toBe(113.25);   // 15100 * 0.0075
    expect(result.esiEmpr).toBe(490.75);  // 15100 * 0.0325
  });

  it('no ESI when gross exceeds cap', () => {
    const emp = makeEmp({ basic: 30000, esi: true });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.gross).toBe(30100);
    expect(result.esiEmp).toBe(0);
    expect(result.esiEmpr).toBe(0);
  });

  it('no ESI when emp.esi is false', () => {
    const emp = makeEmp({ basic: 15000, esi: false });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.esiEmp).toBe(0);
    expect(result.esiEmpr).toBe(0);
  });

  it('ESI includes attendance bonus in gross', () => {
    const emp = makeEmp({ basic: 15000, attendance_bonus: 1000, esi: true });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.gross).toBe(16100); // 15000 + 100 + 1000
    expect(result.esiEmp).toBe(120.75);
    expect(result.esiEmpr).toBe(523.25);
  });

  it('custom ESI cap from settings can include higher gross', () => {
    const emp = makeEmp({ basic: 30000, esi: true });
    const custom = { ...DEFAULT_SETTINGS, esi_cap: 35000 };
    const result = computePayrollForEmployee(emp, logs, [], custom, '2026-06');
    expect(result.gross).toBe(30100);
    expect(result.esiEmp).toBe(225.75);   // 30100 * 0.0075
    expect(result.esiEmpr).toBe(978.25);  // 30100 * 0.0325
  });
});

describe('Professional Tax', () => {
  const logs = [day('Present', '09:00', '18:00', 540, 60)];

  it('pt_state "None" → PT 0 (FIXED: legacy always deducted 200)', () => {
    const emp = makeEmp({ basic: 15000, pt_state: 'None' });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.pt).toBe(0);
  });

  it('registered PT state with earnings → PT amount from settings', () => {
    const emp = makeEmp({ basic: 15000, pt_state: 'MH' });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.pt).toBe(200);
  });

  it('custom PT amount from settings', () => {
    const emp = makeEmp({ basic: 15000, pt_state: 'MH' });
    const custom = { ...DEFAULT_SETTINGS, pt_amount: 250 };
    const result = computePayrollForEmployee(emp, logs, [], custom, '2026-06');
    expect(result.pt).toBe(250);
  });

  it('no earnings → no PT even with a registered state', () => {
    const emp = makeEmp({ salary_type: 'Hourly', basic: 0, hourly_rate: 200, pt_state: 'MH' });
    const result = computePayrollForEmployee(emp, [], [], DEFAULT_SETTINGS, '2026-06');
    expect(result.gross).toBe(0);
    expect(result.pt).toBe(0);
  });
});

describe('Net salary calculation', () => {
  it('net = gross - deductions for Fixed employee (no early-departure bug)', () => {
    const emp = makeEmp({ basic: 26000, attendance_bonus: 1000, pf: true, esi: true, pt_state: 'MH' });
    const logs = [day('Present', '09:00', '18:00', 540, 60)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    // gross = 26000 + 100 + 1000 = 27100
    // PF = 1800; ESI: 27100 > 21000 → 0; PT = 200; penalty: leave 18:00 vs 17:30 → 0
    expect(result.gross).toBe(27100);
    expect(result.pfEmp).toBe(1800);
    expect(result.esiEmp).toBe(0);
    expect(result.pt).toBe(200);
    expect(result.latePenalty).toBe(0); // FIXED: legacy penalized leaving at 18:00
    expect(result.totalDeductions).toBe(2000);
    expect(result.net).toBe(25100);
  });

  it('complete hourly calculation with all deductions', () => {
    const emp = makeEmp({ salary_type: 'Hourly', basic: 0, hourly_rate: 200, ot_rate: 250, pf: true, pt_state: 'MH' });
    const logs = [day('Present', '09:00', '18:00', 540, 60)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.basic).toBe(1600);
    expect(result.otPay).toBe(200);
    expect(result.gross).toBe(1800);
    expect(result.pfEmp).toBe(192);
    expect(result.pt).toBe(200);
    expect(result.latePenalty).toBe(0);
    expect(result.totalDeductions).toBe(392);
    expect(result.net).toBe(1408);
  });

  it('net is never negative (FIXED: legacy allowed -200)', () => {
    const emp = makeEmp({ salary_type: 'Hourly', basic: 0, hourly_rate: 200, pt_state: 'MH' });
    const result = computePayrollForEmployee(emp, [], [], DEFAULT_SETTINGS, '2026-06');
    expect(result.gross).toBe(0);
    expect(result.pt).toBe(0);
    expect(result.net).toBe(0);
  });

  it('late + early penalty included in deductions', () => {
    const emp = makeEmp({ basic: 26000, pt_state: 'None' });
    const logs = [day('Late', '10:00', '16:00', 360)];
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.latePenalty).toBe(125);
    expect(result.totalDeductions).toBe(125);
    expect(result.net).toBe(25875);
  });
});

describe('Attendance bonus', () => {
  const logs = [day('Present', '09:00', '18:00', 540, 60)];

  it('monthly_bonuses overrides attendance_bonus for target month', () => {
    const emp = makeEmp({ basic: 20000, attendance_bonus: 500, monthly_bonuses: { '2026-06': 1000 } });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.attendanceBonus).toBe(1000);
  });

  it('falls back to attendance_bonus if no monthly override', () => {
    const emp = makeEmp({ basic: 20000, attendance_bonus: 500, monthly_bonuses: {} });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.attendanceBonus).toBe(500);
  });

  it('other months in monthly_bonuses do not leak into target month', () => {
    const emp = makeEmp({ basic: 20000, attendance_bonus: 500, monthly_bonuses: { '2026-05': 9999 } });
    const result = computePayrollForEmployee(emp, logs, [], DEFAULT_SETTINGS, '2026-06');
    expect(result.attendanceBonus).toBe(500);
  });
});

describe('Loan / advance outstanding', () => {
  const logs = [day('Present', '09:00', '17:30', 510)];

  function loanRow(id: string, empCode: string, amount: number, repaid: number, payments: any[]) {
    return { id, emp_code: empCode, amount, repaid, payments };
  }

  it('computes outstanding from LOAN_GIVEN/LOAN_RECEIVED transactions', () => {
    const emp = makeEmp({ basic: 20000 });
    const loans = [
      loanRow('L1', 'E1', 5000, 0, [
        { type: 'LOAN_GIVEN', amount: 5000 },
        { type: 'LOAN_RECEIVED', amount: 1000 },
      ]),
    ];
    const result = computePayrollForEmployee(emp, logs, loans, DEFAULT_SETTINGS, '2026-06');
    expect(result.loanId).toBe('L1');
    expect(result.outstandingLoan).toBe(4000);
  });

  it('fully repaid loan is not active', () => {
    const emp = makeEmp({ basic: 20000 });
    const loans = [
      loanRow('L1', 'E1', 5000, 0, [
        { type: 'LOAN_GIVEN', amount: 5000 },
        { type: 'LOAN_RECEIVED', amount: 5000 },
      ]),
    ];
    const result = computePayrollForEmployee(emp, logs, loans, DEFAULT_SETTINGS, '2026-06');
    expect(result.loanId).toBeNull();
    expect(result.outstandingLoan).toBe(0);
  });

  it('ignores loans belonging to other employees', () => {
    const emp = makeEmp({ basic: 20000 });
    const loans = [
      loanRow('L9', 'E2', 5000, 0, [{ type: 'LOAN_GIVEN', amount: 5000 }]),
    ];
    const result = computePayrollForEmployee(emp, logs, loans, DEFAULT_SETTINGS, '2026-06');
    expect(result.loanId).toBeNull();
    expect(result.outstandingLoan).toBe(0);
  });
});

describe('Penalty hourly wage calculation', () => {
  it('Fixed employee hourly wage = basic / (workDays * 8)', () => {
    const basic = 26000;
    const hourlyWage = basic / (26 * 8);
    expect(hourlyWage).toBe(125);
  });

  it('Fixed employee hourly wage rounds for odd basics', () => {
    const basic = 15000;
    const hourlyWage = basic / (26 * 8);
    expect(hourlyWage).toBeCloseTo(72.115, 3);
  });
});
