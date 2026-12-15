import { z } from 'zod';

export const punchSchema = z.object({
  empCode: z.string().min(1, 'Employee code is required'),
  date: z.string().min(1, 'Date is required'),
  time: z.string().min(1, 'Time is required'),
});

export const editAttendanceSchema = z.object({
  empCode: z.string().min(1, 'Employee code is required'),
  date: z.string().min(1, 'Date is required'),
  in: z.string().optional(),
  out: z.string().optional(),
  absent: z.boolean().optional(),
});

export const mappedRecordSchema = z.object({
  emp: z.string().min(1, 'Employee identifier is required'),
  date: z.string().min(1, 'Date is required'),
  in: z.string().optional(),
  out: z.string().optional(),
  times: z.array(z.string()).optional(),
});

export const bulkAttendanceSchema = z.object({
  format: z.enum(['DAT', 'CSV', 'EXCEL', 'MAPPED', 'FORMAT1']),
  dataStr: z.string().optional(),
  rows: z.array(z.array(z.any())).optional(),
  records: z.array(mappedRecordSchema).optional(),
});

export type PunchInput = z.infer<typeof punchSchema>;
export type EditAttendanceInput = z.infer<typeof editAttendanceSchema>;
export type BulkAttendanceInput = z.infer<typeof bulkAttendanceSchema>;
