export function timeToMins(t: string | undefined | null): number {
  if (!t) return 540;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function calcDuration(punches: string[] | undefined | null): number {
  if (!punches || punches.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < punches.length - 1; i += 2) {
    const [h1, m1] = punches[i].split(':').map(Number);
    const [h2, m2] = punches[i + 1].split(':').map(Number);
    let diff = (h2 * 60 + m2) - (h1 * 60 + m1);
    // Cross-midnight shift (e.g. 22:00 → 06:00): add a full day
    if (diff < 0) diff += 1440;
    total += diff;
  }
  return total;
}

/**
 * Normalize a user-supplied time string to "HH:mm:ss" (24h).
 * Accepts "8:30", "08:30", "08:30:00", "8:30 AM"/"8:30 PM". Returns null if unparseable.
 * Used by the universal (MAPPED) import path so arbitrary sheets can be trusted
 * to carry clean values.
 */
export function normalizeTimeStr(raw: string | undefined | null): string | null {
  if (raw === undefined || raw === null) return null;
  const t = String(raw).trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|am|pm)?$/);
  if (!m) return null;
  let h = parseInt(m[1]);
  const min = parseInt(m[2]);
  const sec = m[3] ? parseInt(m[3]) : 0;
  const ap = (m[4] || '').toUpperCase();
  if (h < 0 || h > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) return null;
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * Normalize a user-supplied date string to "YYYY-MM-DD".
 * Accepts YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY, DD-MMM-YYYY, "15 Jan 2024", 2-digit years.
 * Returns null if unparseable.
 */
export function normalizeDateStr(raw: string | undefined | null): string | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;

  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (ymd) {
    const [y, mo, d] = [parseInt(ymd[1]), parseInt(ymd[2]), parseInt(ymd[3])];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const [d, mo, y] = [parseInt(dmy[1]), parseInt(dmy[2]), parseInt(dmy[3])];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const ddmmyy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
  if (ddmmyy) {
    const [d, mo, yy] = [parseInt(ddmmyy[1]), parseInt(ddmmyy[2]), parseInt(ddmmyy[3])];
    let y = 2000 + yy;
    if (yy > 69) y = 1900 + yy;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const monthMap: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const named = s.match(/^(\d{1,2})[-/.\s]+([A-Za-z]{3,9})[-/.\s]+(\d{4})$/);
  if (named) {
    const mn = monthMap[named[2].substring(0, 3).toLowerCase()];
    if (mn) return `${named[3]}-${String(mn).padStart(2, '0')}-${String(parseInt(named[1])).padStart(2, '0')}`;
  }
  const named2 = s.match(/^([A-Za-z]{3,9})[-/.\s]+(\d{1,2})[,]?\s+(\d{4})$/);
  if (named2) {
    const mn = monthMap[named2[1].substring(0, 3).toLowerCase()];
    if (mn) return `${named2[3]}-${String(mn).padStart(2, '0')}-${String(parseInt(named2[2])).padStart(2, '0')}`;
  }
  return null;
}

export function flattenEmp(row: any): any {
  if (!row) return null;
  return {
    id: row.id, name: row.name, designation: row.designation, department: row.department,
    doj: row.doj, contact: row.contact, avatar: row.avatar,
    salary: { type: row.salary_type, basic: row.basic, hourlyRate: row.hourly_rate, otRate: row.ot_rate, attendanceBonus: row.attendance_bonus, monthlyBonuses: row.monthly_bonuses || {} },
    compliance: { pf: row.pf, esi: row.esi, ptState: row.pt_state },
    bank: { name: row.bank_name, account: row.bank_account, ifsc: row.bank_ifsc, method: row.bank_method }
  };
}

export function expandAtt(row: any): any {
  if (!row) return row;
  return {
    empCode: row.emp_code, date: row.date, punches: row.punches,
    in: row.in_time, out: row.out_time, status: row.status,
    duration: row.duration, overtime: row.overtime, deductions: row.deductions
  };
}

export function expandLoan(row: any): any {
  if (!row) return row;

  const payments = row.payments || [];
  const hasNewFormat = payments.some((t: any) => t.type === 'LOAN_GIVEN' || t.type === 'LOAN_RECEIVED');

  let totalGiven: number;
  let totalReceived: number;
  let transactions: any[];

  if (hasNewFormat) {
    transactions = payments;
    totalGiven = transactions
      .filter((t: any) => t.type === 'LOAN_GIVEN')
      .reduce((s: number, t: any) => s + t.amount, 0);
    totalReceived = transactions
      .filter((t: any) => t.type === 'LOAN_RECEIVED')
      .reduce((s: number, t: any) => s + t.amount, 0);
  } else {
    // Backward compatibility: old format uses payments as EMI repayments
    transactions = [
      ...payments.map((p: any) => ({
        id: `old_${Math.random().toString(36).substring(2, 8)}`,
        type: 'LOAN_RECEIVED' as const,
        amount: p.amount,
        date: p.date,
        note: p.note || `Repayment ${p.month || ''}`,
        createdAt: row.created_at || '',
        payrollMonth: p.month
      }))
    ];
    // If there are old adjustments that were increases, add them as LOAN_GIVEN
    (row.adjustments || []).forEach((a: any) => {
      if (a.type === 'increase' || a.type === 'rollover') {
        const diff = a.additionalAmount || (a.newAmount - a.oldAmount);
        if (diff > 0) {
          transactions.push({
            id: `old_adj_${Math.random().toString(36).substring(2, 8)}`,
            type: 'LOAN_GIVEN' as const,
            amount: diff,
            date: a.date,
            note: a.reason || 'Advance (legacy)',
            createdAt: a.date || ''
          });
        }
      }
    });
    totalGiven = row.amount || 0;
    totalReceived = row.repaid || 0;
  }

  return {
    id: row.id, empCode: row.emp_code, amount: totalGiven || row.amount,
    emi: row.emi, tenure: row.tenure,
    repaid: totalReceived || row.repaid, reason: row.reason, date: row.date,
    payments: transactions, adjustments: row.adjustments || [],
    transactions,
    outstanding: Math.max(0, totalGiven - totalReceived),
    totalGiven,
    totalReceived,
  };
}

export function formatSettings(s: any, logoBase64: string): any {
  return {
    company: { name: s.company_name || '', address: s.company_address || '', pan: s.company_pan || '', tan: s.company_tan || '', gst: s.company_gst || '', registration: s.company_reg || '', logoBase64 },
    rules: {
      workStart: s.rule_work_start || '09:00',
      workEnd: s.rule_work_end || '17:30',
      gracePeriod: s.rule_grace ?? 15,
      latePenaltyMin: s.rule_late_pen ?? 30,
      earlyPenaltyMin: s.rule_early_pen ?? 30,
      weeklyOff: s.rule_weekly_off || 'Thursday',
      deductPercent: s.rule_deduct_percent ?? 50,
      otThresholdMin: s.rule_ot_threshold_min ?? 480,
      halfDayMin: s.rule_half_day_min ?? 300,
      punchDebounceSec: s.rule_punch_debounce_sec ?? 120,
      workDaysMonth: s.rule_work_days_month ?? 26,
      attendanceBonusAmount: s.attendance_bonus_amount ?? 2000,
      prorateAbsentDays: s.prorate_absent_days ?? false,
    },
    statutory: {
      pfEmpPercent: s.pf_emp_percent ?? 12,
      pfEmprPercent: s.pf_empr_percent ?? 13.61,
      pfCap: s.pf_cap ?? 15000,
      esiEmpPercent: s.esi_emp_percent ?? 0.75,
      esiEmprPercent: s.esi_empr_percent ?? 3.25,
      esiCap: s.esi_cap ?? 21000,
      ptAmount: s.pt_amount ?? 200,
    },
    themeColor: s.theme_color || '#8b5cf6'
  };
}
