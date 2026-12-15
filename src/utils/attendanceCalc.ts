// ============================================================
// Centralized attendance computation.
//
// Single source of truth used by the punch route, edit route and
// all bulk-import paths (DAT / CSV / EXCEL), replacing the 5
// duplicated inline blocks that had drifted apart.
//
// Bug fixes vs legacy behavior:
//  - cross-midnight shifts now compute duration correctly
//  - 0-minute days are 'Absent' (not 'Present')
//  - early-departure compares against rule_work_end (not 21:00)
//  - OT threshold / half-day / work-days divisor come from settings
// ============================================================

import { timeToMins, calcDuration } from '../helpers';
import { num, str, round2 } from './ruleDefaults';

export interface ComputedAttendance {
  punches: string[];
  inTime: string;
  outTime: string;
  totalMins: number;
  lateMins: number;
  earlyMins: number;
  penaltyHours: number;
  hourlyWage: number;
  deductions: number;
  overtime: number;
  status: string;
}

/**
 * Compute attendance summary for an employee + sorted punch list.
 * `emp` may be the raw DB row (salary_type/basic/hourly_rate) or null.
 * `settings` is the raw settings row (rule_* columns).
 */
export function computeAttendance(emp: any, punches: string[] | null | undefined, settings: any): ComputedAttendance {
  const raw = [...(punches || [])];
  // A cross-midnight sequence (out-time < in-time in a pair) must keep its
  // chronological order — a plain string sort would reorder it (e.g. ['22:00','06:00']
  // would become ['06:00','22:00'] = 16h instead of 8h). Same-day sequences sort normally.
  const crossesMidnight = raw.some((p, i) => i % 2 === 1 && timeToMins(p) < timeToMins(raw[i - 1]));
  const sorted = crossesMidnight ? raw : raw.slice().sort();
  const inTime = sorted.length > 0 ? sorted[0] : '';
  const outTime = sorted.length > 1 ? sorted[sorted.length - 1] : '';
  const totalMins = calcDuration(sorted);

  const schMins = timeToMins(str(settings, 'rule_work_start', '09:00'));
  const endMins = timeToMins(str(settings, 'rule_work_end', '17:30'));
  const grace = num(settings, 'rule_grace', 15);
  const earlyLimit = num(settings, 'rule_early_pen', 30);
  const otThreshold = num(settings, 'rule_ot_threshold_min', 480);
  const halfDayMin = num(settings, 'rule_half_day_min', 300);
  const workDays = num(settings, 'rule_work_days_month', 26);
  const deductPercent = num(settings, 'rule_deduct_percent', 50);

  const inMins = timeToMins(inTime);
  const lateMins = inTime ? Math.max(0, inMins - schMins) : 0;
  let earlyMins = 0;
  if (outTime) {
    earlyMins = Math.max(0, endMins - timeToMins(outTime));
  }

  let penaltyHours = 0;
  if (lateMins > grace) penaltyHours += 1;
  if (outTime && earlyMins >= earlyLimit) penaltyHours += 1;

  const hourlyWage = emp && emp.salary_type === 'Hourly'
    ? (emp.hourly_rate || 0)
    : ((emp && emp.basic ? emp.basic : 0) / (workDays * 8));

  const deductions = round2(penaltyHours * hourlyWage * (deductPercent / 100));
  const overtime = Math.max(0, totalMins - otThreshold);

  let status = 'Absent';
  if (totalMins > 0) {
    status = totalMins < halfDayMin ? 'Half-Day' : (lateMins > grace ? 'Late' : 'Present');
  }

  return { punches: sorted, inTime, outTime, totalMins, lateMins, earlyMins, penaltyHours, hourlyWage, deductions, overtime, status };
}

/**
 * True when `punch` is within the debounce window of the previous punch
 * (configurable via rule_punch_debounce_sec, default 120s).
 */
export function isWithinDebounce(prevPunch: string | undefined, punch: string, settings: any): boolean {
  if (!prevPunch) return false;
  const debounceSec = num(settings, 'rule_punch_debounce_sec', 120);
  const toSec = (t: string): number => {
    const [h, m, s = 0] = t.split(':').map(Number);
    return h * 3600 + m * 60 + (s || 0);
  };
  return Math.abs(toSec(punch) - toSec(prevPunch)) < debounceSec;
}
