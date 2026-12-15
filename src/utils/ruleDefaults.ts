// ============================================================
// Centralized defaults + typed accessors for configurable
// attendance/payroll rules and statutory rates.
//
// Defaults intentionally mirror the legacy hardcoded behavior so
// existing clients see no change unless they edit Settings.
// ============================================================

export const DEFAULT_RULES = {
  rule_work_start: '09:00',
  rule_work_end: '17:30',
  rule_grace: 15,
  rule_late_pen: 30,
  rule_early_pen: 30,
  rule_weekly_off: 'Thursday',
  rule_deduct_percent: 50,
  rule_ot_threshold_min: 480,
  rule_half_day_min: 300,
  rule_punch_debounce_sec: 120,
  rule_work_days_month: 26,
  attendance_bonus_amount: 2000,
  prorate_absent_days: false,
} as const;

export const DEFAULT_STATUTORY = {
  pf_emp_percent: 12,
  pf_empr_percent: 13.61,
  pf_cap: 15000,
  esi_emp_percent: 0.75,
  esi_empr_percent: 3.25,
  esi_cap: 21000,
  pt_amount: 200,
} as const;

/** Numeric setting with fallback to the legacy default. */
export function num(settings: any, key: string, fallback: number): number {
  const v = settings ? settings[key] : undefined;
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** String setting with fallback. */
export function str(settings: any, key: string, fallback: string): string {
  const v = settings ? settings[key] : undefined;
  if (v === undefined || v === null || v === '') return fallback;
  return String(v);
}

/** Boolean setting (accepts true/false/1/0/'true'/'false'). */
export function bool(settings: any, key: string, fallback: boolean): boolean {
  const v = settings ? settings[key] : undefined;
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return v === 'true' || v === '1' || v === 'yes';
}

/** Round to 2 decimal places (money-safe). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
