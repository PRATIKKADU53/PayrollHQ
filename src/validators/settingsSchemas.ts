import { z } from 'zod';

export const updateSettingsSchema = z.object({
  company: z.object({
    name: z.string().optional(),
    address: z.string().optional(),
    pan: z.string().optional(),
    tan: z.string().optional(),
    gst: z.string().optional(),
    registration: z.string().optional(),
    logoBase64: z.string().optional(),
  }).optional(),
  rules: z.object({
    workStart: z.string().optional(),
    workEnd: z.string().optional(),
    gracePeriod: z.number().optional(),
    latePenaltyMin: z.number().optional(),
    earlyPenaltyMin: z.number().optional(),
    weeklyOff: z.string().optional(),
    deductPercent: z.number().optional(),
    otThresholdMin: z.number().optional(),
    halfDayMin: z.number().optional(),
    punchDebounceSec: z.number().optional(),
    workDaysMonth: z.number().optional(),
    attendanceBonusAmount: z.number().optional(),
    prorateAbsentDays: z.boolean().optional(),
  }).optional(),
  statutory: z.object({
    pfEmpPercent: z.number().optional(),
    pfEmprPercent: z.number().optional(),
    pfCap: z.number().optional(),
    esiEmpPercent: z.number().optional(),
    esiEmprPercent: z.number().optional(),
    esiCap: z.number().optional(),
    ptAmount: z.number().optional(),
  }).optional(),
  themeColor: z.string().optional(),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
