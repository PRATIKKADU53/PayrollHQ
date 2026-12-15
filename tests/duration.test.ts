import { describe, it, expect } from 'vitest';
import { timeToMins, calcDuration } from '../src/helpers';
import { computeAttendance, isWithinDebounce } from '../src/utils/attendanceCalc';

// --- Replicate frontend format functions for testing ---

function fmtMins(m: number | null | undefined): string {
  if (!m && m !== 0) return '--';
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h}:${min.toString().padStart(2, '0')}`;
}

function fmtHrs(dec: number | null | undefined): string {
  if (!dec && dec !== 0) return '--';
  const m = Math.round(dec * 60);
  return `${Math.floor(m / 60)}:${(m % 60).toString().padStart(2, '0')}`;
}

function fmtHM(t: string | null | undefined): string {
  if (!t || t === '--') return '--';
  return t.length > 5 ? t.substring(0, 5) : t;
}

// Simulated payroll aggregation (mirrors src/routes/payrollRoutes.ts logic)
function payrollSum(records: { duration: number; overtime: number }[]) {
  let totalWorkedMins = 0;
  let totalOTMins = 0;
  for (const r of records) {
    totalWorkedMins += r.duration || 0;
    totalOTMins += r.overtime || 0;
  }
  const regularMins = Math.max(0, totalWorkedMins - totalOTMins);
  return {
    totalWorkedMins,
    totalOTMins,
    regularMins,
    totalHoursDecimal: Math.round((totalWorkedMins / 60) * 100) / 100,
    otHoursDecimal: Math.round((totalOTMins / 60) * 100) / 100,
  };
}

// Map a day name ('Thursday') to JS getDay() index (Sunday = 0)
function dayNameToIndex(name: string): number {
  const idx = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(name);
  return idx >= 0 ? idx : 4;
}

// Simulated PDF report aggregation (mirrors public/app.js generateEmployeeAttendancePDF)
function pdfReportSum(
  monthDays: number,
  attendance: { empCode: string; date: string; duration: number; overtime: number; status?: string }[],
  empId: string,
  weeklyOff = 'Thursday',
) {
  let totalMins = 0;
  let totalOTMins = 0;
  let presentCount = 0;
  let absentCount = 0;
  let halfDayCount = 0;
  let offCount = 0;
  const weeklyOffDay = dayNameToIndex(weeklyOff);

  for (let d = 1; d <= monthDays; d++) {
    const dayStr = `2026-05-${d.toString().padStart(2, '0')}`;
    const dateObj = new Date(2026, 4, d);
    const dayOfWeek = dateObj.getDay();
    const log = attendance.find((a) => a.empCode === empId && a.date === dayStr);

    if (log) {
      if (log.status === 'Present' || log.status === 'Late') presentCount++;
      else if (log.status === 'Half-Day') halfDayCount++;
      else if (log.status === 'Absent') absentCount++;
      else if (log.status === 'Weekly Off') offCount++;
      totalMins += log.duration || 0;
      totalOTMins += log.overtime || 0;
    } else if (dayOfWeek === weeklyOffDay) {
      offCount++;
    } else {
      absentCount++;
    }
  }

  return { totalMins, totalOTMins, presentCount, absentCount, halfDayCount, offCount };
}

// --- Tests ---

describe('timeToMins', () => {
  it('converts HH:MM string to total minutes', () => {
    expect(timeToMins('12:15')).toBe(735);
    expect(timeToMins('09:36')).toBe(576);
    expect(timeToMins('00:00')).toBe(0);
    expect(timeToMins('01:30')).toBe(90);
    expect(timeToMins('23:59')).toBe(1439);
  });

  it('handles null/undefined by returning default 540 (9:00)', () => {
    expect(timeToMins(null)).toBe(540);
    expect(timeToMins(undefined)).toBe(540);
  });

  it('handles HH:MM:SS by ignoring seconds', () => {
    expect(timeToMins('12:15:45')).toBe(735);
    expect(timeToMins('09:36:00')).toBe(576);
  });

  it('handles single-digit hours', () => {
    expect(timeToMins('9:05')).toBe(545);
    expect(timeToMins('5:00')).toBe(300);
  });
});

describe('calcDuration', () => {
  it('returns 0 for empty or single-punch arrays', () => {
    expect(calcDuration(null)).toBe(0);
    expect(calcDuration(undefined)).toBe(0);
    expect(calcDuration([])).toBe(0);
    expect(calcDuration(['09:00'])).toBe(0);
  });

  it('calculates duration from a single in-out pair', () => {
    expect(calcDuration(['09:00', '17:00'])).toBe(480);
    expect(calcDuration(['09:00', '12:30'])).toBe(210);
  });

  it('calculates duration summing multiple intervals (lunch break)', () => {
    expect(calcDuration(['09:00', '13:00', '14:00', '18:00'])).toBe(480);
    expect(calcDuration(['08:00', '12:00', '13:00', '17:00'])).toBe(480);
  });

  it('handles HH:MM:SS format', () => {
    expect(calcDuration(['09:00:00', '17:30:00'])).toBe(510);
    expect(calcDuration(['09:00:00', '13:00:30', '14:00:30', '18:00:00'])).toBe(480);
  });

  it('ignores odd unpaired punch at the end', () => {
    expect(calcDuration(['09:00', '13:00', '14:00'])).toBe(240);
  });

  it('cross-midnight shift (22:00 → 06:00) = 480 min (FIXED)', () => {
    // Legacy bug: negative diff was clamped to 0; now a full day is added
    expect(calcDuration(['22:00', '06:00'])).toBe(480);
  });

  it('cross-midnight with break (22:00 → 02:00, 02:30 → 06:00) = 450 min', () => {
    // 22:00→02:00 = 240 min (crosses midnight), 02:30→06:00 = 210 min → 450 total
    expect(calcDuration(['22:00', '02:00', '02:30', '06:00'])).toBe(450);
  });
});

describe('computeAttendance (centralized status/penalty/OT)', () => {
  const settings = {
    rule_work_start: '09:00',
    rule_work_end: '17:30',
    rule_grace: 15,
    rule_early_pen: 30,
    rule_ot_threshold_min: 480,
    rule_half_day_min: 300,
    rule_work_days_month: 26,
  };
  const emp = { salary_type: 'Fixed', basic: 26000, hourly_rate: 0 };

  it('0 minutes worked → Absent (FIXED: was Present)', () => {
    const r = computeAttendance(emp, [], settings);
    expect(r.status).toBe('Absent');
    expect(r.totalMins).toBe(0);
    expect(r.deductions).toBe(0);
  });

  it('less than half-day minimum → Half-Day', () => {
    const r = computeAttendance(emp, ['09:00', '13:00'], settings); // 240 min
    expect(r.status).toBe('Half-Day');
    expect(r.totalMins).toBe(240);
  });

  it('full day on time → Present', () => {
    const r = computeAttendance(emp, ['09:00', '17:30'], settings); // 510 min
    expect(r.status).toBe('Present');
    expect(r.lateMins).toBe(0);
    expect(r.earlyMins).toBe(0);
  });

  it('late beyond grace → Late', () => {
    const r = computeAttendance(emp, ['10:00', '17:30'], settings);
    expect(r.status).toBe('Late');
    expect(r.lateMins).toBe(60);
    expect(r.penaltyHours).toBe(1);
    // hourlyWage = 26000/(26*8) = 125 → 1 * 62.5
    expect(r.deductions).toBe(62.5);
  });

  it('late within grace → Present, no penalty', () => {
    const r = computeAttendance(emp, ['09:10', '17:30'], settings);
    expect(r.status).toBe('Present');
    expect(r.penaltyHours).toBe(0);
  });

  it('custom penalty deduction percentage (rule_deduct_percent)', () => {
    const custom = { ...settings, rule_deduct_percent: 25 };
    const r = computeAttendance(emp, ['10:00', '17:30'], custom);
    // hourlyWage = 125 → 1 penalty hour * 125 * 25% = 31.25
    expect(r.deductions).toBe(31.25);
    const zero = { ...settings, rule_deduct_percent: 0 };
    expect(computeAttendance(emp, ['10:00', '17:30'], zero).deductions).toBe(0);
  });

  it('early departure compared against rule_work_end (FIXED: was 21:00)', () => {
    // Leave 16:00 → 90 min early vs 17:30 ≥ 30 → 1 penalty
    const r = computeAttendance(emp, ['09:00', '16:00'], settings);
    expect(r.earlyMins).toBe(90);
    expect(r.penaltyHours).toBe(1);

    // Leave 18:00 → later than work_end → NO early penalty (legacy penalized this)
    const r2 = computeAttendance(emp, ['09:00', '18:00'], settings);
    expect(r2.earlyMins).toBe(0);
    expect(r2.penaltyHours).toBe(0);
  });

  it('custom work_end from settings', () => {
    const nightSettings = { ...settings, rule_work_end: '20:00' };
    const r = computeAttendance(emp, ['09:00', '18:00'], nightSettings);
    expect(r.earlyMins).toBe(120);
    expect(r.penaltyHours).toBe(1);
  });

  it('OT = minutes above configured threshold (default 480)', () => {
    const r = computeAttendance(emp, ['09:00', '20:00'], settings); // 660 min
    expect(r.overtime).toBe(180);
    const under = computeAttendance(emp, ['09:00', '16:00'], settings); // 420 min
    expect(under.overtime).toBe(0);
  });

  it('custom OT threshold from settings', () => {
    const longDay = { ...settings, rule_ot_threshold_min: 540 };
    const r = computeAttendance(emp, ['09:00', '18:00'], longDay); // 540 min
    expect(r.overtime).toBe(0);
    const r2 = computeAttendance(emp, ['09:00', '19:00'], longDay); // 600 min
    expect(r2.overtime).toBe(60);
  });

  it('cross-midnight shift computes duration and OT correctly', () => {
    const r = computeAttendance(emp, ['22:00', '06:00'], settings); // 480 min
    expect(r.totalMins).toBe(480);
    expect(r.overtime).toBe(0);
    // Shift starts 22:00 → beyond work-start 09:00, so it is Late by day-shift rules
    expect(r.status).toBe('Late');
  });
});

describe('isWithinDebounce', () => {
  const settings = { rule_punch_debounce_sec: 120 };

  it('ignores punches within the debounce window', () => {
    expect(isWithinDebounce('09:00:00', '09:01:30', settings)).toBe(true);
    expect(isWithinDebounce('09:00:00', '09:01:59', settings)).toBe(true);
  });

  it('accepts punches after the debounce window', () => {
    expect(isWithinDebounce('09:00:00', '09:02:00', settings)).toBe(false);
    expect(isWithinDebounce('09:00:00', '09:05:00', settings)).toBe(false);
  });

  it('returns false for first punch (no previous)', () => {
    expect(isWithinDebounce(undefined, '09:00:00', settings)).toBe(false);
  });

  it('respects custom debounce setting', () => {
    const fiveMin = { rule_punch_debounce_sec: 300 };
    expect(isWithinDebounce('09:00:00', '09:04:30', fiveMin)).toBe(true);
    expect(isWithinDebounce('09:00:00', '09:05:00', fiveMin)).toBe(false);
  });
});

describe('fmtMins (minutes → HH:MM)', () => {
  it('converts minutes to HH:MM display string', () => {
    expect(fmtMins(735)).toBe('12:15');
    expect(fmtMins(576)).toBe('9:36');
    expect(fmtMins(0)).toBe('0:00');
    expect(fmtMins(90)).toBe('1:30');
    expect(fmtMins(11743)).toBe('195:43');
  });

  it('displays zero correctly', () => {
    expect(fmtMins(0)).toBe('0:00');
  });

  it('handles null/undefined', () => {
    expect(fmtMins(null)).toBe('--');
    expect(fmtMins(undefined)).toBe('--');
  });

  it('pads minutes to 2 digits', () => {
    expect(fmtMins(60)).toBe('1:00');
    expect(fmtMins(61)).toBe('1:01');
    expect(fmtMins(65)).toBe('1:05');
    expect(fmtMins(610)).toBe('10:10');
  });
});

describe('fmtHrs (decimal hours → HH:MM)', () => {
  it('converts decimal hours to HH:MM display string', () => {
    expect(fmtHrs(12.25)).toBe('12:15');
    expect(fmtHrs(9.6)).toBe('9:36');
    expect(fmtHrs(1.5)).toBe('1:30');
    expect(fmtHrs(0)).toBe('0:00');
  });

  it('handles large decimal hour values', () => {
    const totalMins = 11743;
    const decimalHours = Math.round((totalMins / 60) * 100) / 100;
    expect(decimalHours).toBe(195.72);
    expect(fmtHrs(decimalHours)).toBe('195:43');
  });

  it('rounds correctly for edge cases', () => {
    // 8h20m = 500 min = 8.333... decimal hours
    expect(fmtHrs(8.33)).toBe('8:20');
    // 8h21m = 501 min = 8.35 decimal hours
    expect(fmtHrs(8.35)).toBe('8:21');
  });

  it('handles null/undefined', () => {
    expect(fmtHrs(null)).toBe('--');
    expect(fmtHrs(undefined)).toBe('--');
  });
});

describe('fmtHM (truncate HH:MM:SS → HH:MM)', () => {
  it('truncates HH:MM:SS to HH:MM', () => {
    expect(fmtHM('09:00:00')).toBe('09:00');
    expect(fmtHM('12:15:30')).toBe('12:15');
  });

  it('passes through HH:MM unchanged', () => {
    expect(fmtHM('09:00')).toBe('09:00');
    expect(fmtHM('12:15')).toBe('12:15');
  });

  it('handles null/empty', () => {
    expect(fmtHM(null)).toBe('--');
    expect(fmtHM('')).toBe('--');
    expect(fmtHM('--')).toBe('--');
  });
});

describe('Round-trip conversions', () => {
  it('HH:MM → minutes → HH:MM preserves value', () => {
    const inputs = ['12:15', '9:36', '10:33', '00:00', '23:59', '08:00', '00:01'];
    for (const hhmm of inputs) {
      const mins = timeToMins(hhmm);
      const result = fmtMins(mins);
      // Normalize input to match output format (leading zeros, etc.)
      const [h, m] = hhmm.split(':').map(Number);
      const normalized = `${h}:${m.toString().padStart(2, '0')}`;
      expect(result).toBe(normalized);
    }
  });

  it('HH:MM → minutes → decimal hours → HH:MM preserves value (via Math.round route)', () => {
    const inputs = ['12:15', '9:36', '10:33', '8:20', '1:30', '2:45', '4:15'];
    for (const hhmm of inputs) {
      const mins = timeToMins(hhmm);
      const decimalHours = Math.round((mins / 60) * 100) / 100;
      const result = fmtHrs(decimalHours);
      const [h, m] = hhmm.split(':').map(Number);
      const normalized = `${h}:${m.toString().padStart(2, '0')}`;
      expect(result).toBe(normalized);
    }
  });

  it('odd-minute totals round-trip correctly through decimal hours', () => {
    // Test edge cases where minute values don't divide evenly
    const testCases: { mins: number; expected: string }[] = [
      { mins: 1, expected: '0:01' },
      { mins: 7, expected: '0:07' },
      { mins: 59, expected: '0:59' },
      { mins: 61, expected: '1:01' },
      { mins: 1501, expected: '25:01' },
      { mins: 1502, expected: '25:02' },
      { mins: 1503, expected: '25:03' },
      { mins: 1504, expected: '25:04' },
      { mins: 1505, expected: '25:05' },
      { mins: 1506, expected: '25:06' },
      { mins: 1507, expected: '25:07' },
    ];
    for (const tc of testCases) {
      const decimalHours = Math.round((tc.mins / 60) * 100) / 100;
      expect(fmtHrs(decimalHours)).toBe(tc.expected);
    }
  });
});

describe('Payroll aggregation (minutes accumulation)', () => {
  it('sums durations correctly', () => {
    const records = [
      { duration: 735, overtime: 15 },   // 12:15 worked, 0:15 OT
      { duration: 480, overtime: 0 },    // 8:00 worked, 0:00 OT
      { duration: 510, overtime: 30 },   // 8:30 worked, 0:30 OT
    ];
    const result = payrollSum(records);
    expect(result.totalWorkedMins).toBe(1725);
    expect(result.totalOTMins).toBe(45);
    expect(result.regularMins).toBe(1680);
    expect(result.totalHoursDecimal).toBe(28.75);
    expect(result.otHoursDecimal).toBe(0.75);
    expect(fmtHrs(result.totalHoursDecimal)).toBe('28:45');
    expect(fmtHrs(result.otHoursDecimal)).toBe('0:45');
  });

  it('handles missing overtime correctly', () => {
    const records = [
      { duration: 735, overtime: null as any },
      { duration: 480, overtime: undefined as any },
    ];
    const result = payrollSum(records);
    expect(result.totalWorkedMins).toBe(1215);
    expect(result.totalOTMins).toBe(0);
    expect(fmtHrs(result.totalHoursDecimal)).toBe('20:15');
  });
});

describe('Validation dataset: 17 durations = 195:43', () => {
  const durations = [
    '12:15', '12:19', '9:36', '10:33', '12:07', '12:19', '11:43', '12:31',
    '11:38', '11:38', '12:12', '12:18', '9:32', '12:15', '8:32', '12:18', '11:57',
  ];

  it('sums HH:MM durations in minutes to exactly 11743', () => {
    const totalMins = durations.reduce((sum, d) => sum + timeToMins(d), 0);
    expect(totalMins).toBe(11743);
  });

  it('displays total as 195:43', () => {
    const totalMins = durations.reduce((sum, d) => sum + timeToMins(d), 0);
    expect(fmtMins(totalMins)).toBe('195:43');
  });

  it('round-trips through payroll decimal hours to 195:43', () => {
    const totalMins = durations.reduce((sum, d) => sum + timeToMins(d), 0);
    const decimalHours = Math.round((totalMins / 60) * 100) / 100;
    expect(fmtHrs(decimalHours)).toBe('195:43');
  });

  it('payrollSum produces correct totalHours and otHours', () => {
    // Simulate daily records where OT is duration - 480 for days > 8h
    const records = durations.map((d) => {
      const mins = timeToMins(d);
      const ot = Math.max(0, mins - 480);
      return { duration: mins, overtime: ot };
    });
    const result = payrollSum(records);
    expect(result.totalWorkedMins).toBe(11743);
    expect(fmtMins(result.totalWorkedMins)).toBe('195:43');
    // All 17 durations exceed 480 min (8h), so each has OT
    const expectedOT = 11743 - 17 * 480; // = 3583 min = 59:43
    expect(result.totalOTMins).toBe(expectedOT);
    expect(fmtMins(result.totalOTMins)).toBe('59:43');
    // Regular hours = total - OT
    expect(result.regularMins).toBe(11743 - expectedOT);
    expect(fmtMins(result.regularMins)).toBe('136:00');
    expect(fmtHrs(result.totalHoursDecimal)).toBe('195:43');
  });
});

describe('PDF report aggregation', () => {
  it('sums attendance records day-by-day correctly', () => {
    const empId = 'EMP001';
    // Simulate 3 attendance days in a 31-day month
    const attendance = [
      { empCode: 'EMP001', date: '2026-05-01', status: 'Present', duration: 735, overtime: 15 },
      { empCode: 'EMP001', date: '2026-05-02', status: 'Present', duration: 480, overtime: 0 },
      { empCode: 'EMP001', date: '2026-05-03', status: 'Half-Day', duration: 240, overtime: 0 },
    ];
    const result = pdfReportSum(31, attendance as any, empId);
    expect(result.totalMins).toBe(1455); // 735 + 480 + 240
    expect(result.totalOTMins).toBe(15);
    expect(result.presentCount).toBe(2);
    expect(result.halfDayCount).toBe(1);
    // May 2026 has 31 days, 4 Thursdays (days 7,14,21,28 → days of week: Thursday = 4)
    // 31 - 4(off) - 2(present) - 1(halfday) = 24 absent
    expect(result.absentCount).toBe(24);
    expect(result.offCount).toBe(4);
    expect(fmtMins(result.totalMins)).toBe('24:15');
  });

  it('handles empty months with no attendance', () => {
    const result = pdfReportSum(31, [], 'EMP001');
    expect(result.totalMins).toBe(0);
    expect(result.presentCount).toBe(0);
    // 31 - 4 Thursdays = 27 absent
    expect(result.absentCount + result.offCount).toBe(31);
  });

  it('does not double-count days when status is Absent in DB', () => {
    const attendance = [
      { empCode: 'EMP001', date: '2026-05-01', status: 'Absent', duration: 0, overtime: 0 },
    ];
    const result = pdfReportSum(31, attendance as any, 'EMP001');
    // Absent day with log: counted as absent (line 1842) but NOT by the else branch
    // So absentCount should be 1 (from the log) + remaining absent days
    // Remaining: 31 - 1(absent log) - 4(Thursdays) = 26
    // Total absent = 1 + 26 = 27
    expect(result.absentCount).toBe(27);
    expect(result.totalMins).toBe(0);
  });

  it('respects a configured weekly off day (e.g. Sunday)', () => {
    const result = pdfReportSum(31, [], 'EMP001', 'Sunday');
    // May 2026 has 5 Sundays (3, 10, 17, 24, 31)
    expect(result.offCount).toBe(5);
    expect(result.absentCount).toBe(26);
    expect(result.absentCount + result.offCount).toBe(31);
  });
});

describe('Overtime calculation consistency', () => {
  it('OT never exceeds duration', () => {
    const testCases = [
      { mins: 480, ot: 0 },
      { mins: 500, ot: 20 },
      { mins: 960, ot: 480 },
      { mins: 0, ot: 0 },
      { mins: 240, ot: 0 },
    ];
    for (const tc of testCases) {
      const calculatedOT = Math.max(0, tc.mins - 480);
      expect(calculatedOT).toBe(tc.ot);
      expect(calculatedOT).toBeLessThanOrEqual(tc.mins);
    }
  });

  it('regular hours + OT hours = total hours', () => {
    // For 17 durations, verify regular + OT = total
    const durations = [
      '12:15', '12:19', '9:36', '10:33', '12:07', '12:19', '11:43', '12:31',
      '11:38', '11:38', '12:12', '12:18', '9:32', '12:15', '8:32', '12:18', '11:57',
    ];
    let totalRegularMins = 0;
    let totalOTMins = 0;
    for (const d of durations) {
      const mins = timeToMins(d);
      const ot = Math.max(0, mins - 480);
      totalOTMins += ot;
      totalRegularMins += mins - ot;
    }
    const totalMins = durations.reduce((s, d) => s + timeToMins(d), 0);
    expect(totalRegularMins + totalOTMins).toBe(totalMins);
    expect(totalRegularMins).toBe(8160); // 17 * 480
    expect(totalOTMins).toBe(3583); // 11743 - 8160
    expect(fmtMins(totalOTMins)).toBe('59:43');
  });
});
