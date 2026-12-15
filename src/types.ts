import { Request } from 'express';

export type UserRole = 'admin' | 'viewer' | 'editor';

export interface Session {
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  createdAt: number;
}

export interface AuthenticatedRequest extends Request {
  session?: Session;
}

export interface EmployeeRow {
  id: string;
  client_id: string;
  name: string;
  designation: string;
  department: string;
  doj: string;
  contact: string;
  salary_type: string;
  basic: number;
  hourly_rate: number;
  ot_rate: number;
  attendance_bonus: number;
  pf: boolean;
  esi: boolean;
  pt_state: string;
  bank_name: string;
  bank_account: string;
  bank_ifsc: string;
  bank_method: string;
  avatar: string;
  created_at?: string;
}

export interface EmployeeFrontend {
  id: string;
  name: string;
  designation: string;
  department: string;
  doj: string;
  contact: string;
  avatar: string;
  salary: { type: string; basic: number; hourlyRate: number; otRate: number; attendanceBonus: number };
  compliance: { pf: boolean; esi: boolean; ptState: string };
  bank: { name: string; account: string; ifsc: string; method: string };
}

export interface AttendanceRow {
  id?: number;
  client_id: string;
  emp_code: string;
  date: string;
  punches: string[];
  in_time: string;
  out_time: string;
  status: string;
  duration: number;
  overtime: number;
  deductions: number;
}

export interface AttendanceFrontend {
  empCode: string;
  date: string;
  punches: string[];
  in: string;
  out: string;
  status: string;
  duration: number;
  overtime: number;
  deductions: number;
}

export interface LoanRow {
  id: string;
  client_id: string;
  emp_code: string;
  amount: number;
  emi: number;
  tenure: number;
  repaid: number;
  reason: string;
  date: string;
  payments: LoanTransaction[];
  adjustments: LoanAdjustment[];
  transactions: LoanTransaction[];
}

export interface LoanTransaction {
  id: string;
  type: 'LOAN_GIVEN' | 'LOAN_RECEIVED';
  amount: number;
  date: string;
  note: string;
  createdAt: string;
  payrollMonth?: string;
}

export interface LoanPayment {
  month: string;
  amount: number;
  date: string;
  note?: string;
  type?: string;
}

export interface LoanAdjustment {
  date: string;
  type: string;
  oldAmount?: number;
  newAmount?: number;
  additionalAmount?: number;
  outstandingBefore?: number;
  outstandingAfter?: number;
  reason?: string;
}

export interface PayrollRecord {
  empId: string;
  name: string;
  designation: string;
  department: string;
  salaryType: string;
  hourlyRate: number;
  totalHours: number;
  basic: number;
  attendanceBonus: number;
  otHours: number;
  otPay: number;
  gross: number;
  pfEmp: number;
  pfEmpr: number;
  esiEmp: number;
  esiEmpr: number;
  pt: number;
  latePenalty: number;
  totalDeductions: number;
  net: number;
  daysWorked: number;
  loanId: string | null;
  paid?: boolean;
}

export interface SettingsFrontend {
  company: { name: string; address: string; pan: string; tan: string; gst: string; registration: string; logoBase64: string };
  rules: { workStart: string; workEnd: string; gracePeriod: number; latePenaltyMin: number; earlyPenaltyMin: number; weeklyOff: string; deductPercent: number };
  themeColor: string;
}

export interface ApiResponse<T = unknown> {
  success?: boolean;
  error?: string;
  message?: string;
  data?: T;
}
