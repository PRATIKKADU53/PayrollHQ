import { z } from 'zod';

export const createEmployeeSchema = z.object({
  id: z.string().min(1, 'Employee ID is required'),
  name: z.string().min(1, 'Name is required'),
  designation: z.string().optional(),
  department: z.string().optional(),
  doj: z.string().optional(),
  contact: z.string().optional(),
  salary: z.object({
    type: z.string().optional(),
    basic: z.number().optional(),
    hourlyRate: z.number().optional(),
    otRate: z.number().optional(),
    attendanceBonus: z.number().optional(),
    monthlyBonuses: z.record(z.string(), z.number()).optional(),
  }).optional(),
  compliance: z.object({
    pf: z.boolean().optional(),
    esi: z.boolean().optional(),
    ptState: z.string().optional(),
  }).optional(),
  bank: z.object({
    name: z.string().optional(),
    account: z.string().optional(),
    ifsc: z.string().optional(),
    method: z.string().optional(),
  }).optional(),
});

export const updateEmployeeSchema = createEmployeeSchema.partial();

export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;
