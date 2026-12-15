import { z } from 'zod';

export const createLoanSchema = z.object({
  empCode: z.string().min(1, 'Employee code is required'),
  amount: z.number().positive('Amount must be positive'),
  reason: z.string().optional(),
  date: z.string().optional(),
});

export const loanTransactionSchema = z.object({
  empCode: z.string().min(1, 'Employee code is required'),
  type: z.enum(['LOAN_GIVEN', 'LOAN_RECEIVED']),
  amount: z.number().positive('Amount must be positive'),
  date: z.string().optional(),
  note: z.string().optional(),
});

export const updateTransactionSchema = z.object({
  amount: z.number().positive('Amount must be positive').optional(),
  date: z.string().optional(),
  note: z.string().optional(),
  loanId: z.string().optional(),
  txnIndex: z.number().int().nonnegative().optional(),
});

export const loanPaymentSchema = z.object({
  amount: z.number().positive('Payment amount must be positive'),
  date: z.string().optional(),
  note: z.string().optional(),
});

export type CreateLoanInput = z.infer<typeof createLoanSchema>;
export type LoanTransactionInput = z.infer<typeof loanTransactionSchema>;
export type LoanPaymentInput = z.infer<typeof loanPaymentSchema>;
