import { z } from 'zod';

export const calculatePayrollSchema = z.object({
  month: z.string().min(1, 'Month is required').regex(/^\d{4}-\d{2}$/, 'Month must be in YYYY-MM format'),
});

export const lockPayrollSchema = z.object({
  month: z.string().min(1, 'Month is required').regex(/^\d{4}-\d{2}$/, 'Month must be in YYYY-MM format'),
  records: z.array(z.any()).min(1, 'At least one record is required'),
});

export const setPaidSchema = z.object({
  month: z.string().min(1, 'Month is required').regex(/^\d{4}-\d{2}$/, 'Month must be in YYYY-MM format'),
  empId: z.string().min(1, 'Employee ID is required'),
  paid: z.boolean(),
});

export type CalculatePayrollInput = z.infer<typeof calculatePayrollSchema>;
export type LockPayrollInput = z.infer<typeof lockPayrollSchema>;
export type SetPaidInput = z.infer<typeof setPaidSchema>;
