import { Router, Response } from 'express';
import { q, getSupabase, fetchAll } from '../services/supabaseService';
import { getClientId } from '../services/licenseService';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { loanTransactionSchema, updateTransactionSchema } from '../validators';
import { asyncHandler } from '../utils/asyncHandler';
import { expandLoan } from '../helpers';
import { AuthenticatedRequest } from '../types';

const router = Router();

function generateId(): string {
  return 'TXN' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 5).toUpperCase();
}

function getPayments(loan: any): any[] {
  return loan.payments || [];
}

function computeTotals(payments: any[]) {
  const given = payments
    .filter((t: any) => t.type === 'LOAN_GIVEN')
    .reduce((s: number, t: any) => s + t.amount, 0);
  const received = payments
    .filter((t: any) => t.type === 'LOAN_RECEIVED')
    .reduce((s: number, t: any) => s + t.amount, 0);
  return { totalGiven: given, totalReceived: received };
}

router.get('/', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const data = await fetchAll(() => q('loans').select('*').order('id'));
  res.json(data.map((l: any) => expandLoan(l)));
}));

router.get('/summary', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const data = await fetchAll(() => q('loans').select('*').order('id'));
  const loans = data.map((l: any) => expandLoan(l));

  let totalOutstanding = 0;
  let totalGiven = 0;
  let totalReceived = 0;

  loans.forEach((l: any) => {
    totalGiven += l.totalGiven || 0;
    totalReceived += l.totalReceived || 0;
    totalOutstanding += l.outstanding || 0;
  });

  const currentMonth = new Date().toISOString().substring(0, 7);
  let monthlyRecovery = 0;
  loans.forEach((l: any) => {
    (l.payments || []).forEach((t: any) => {
      if (t.type === 'LOAN_RECEIVED' && t.date && t.date.startsWith(currentMonth)) {
        monthlyRecovery += t.amount;
      }
    });
  });

  res.json({ totalOutstanding, totalGiven, totalReceived, monthlyRecovery, loanCount: loans.length });
}));

router.post('/transaction', requireAuth, validate(loanTransactionSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { empCode, type, amount, date, note } = req.body;

  const { data: existingLoans } = await q('loans').select('*').eq('emp_code', empCode);
  let loan = (existingLoans || [])[0];

  const txnDate = date || new Date().toISOString().split('T')[0];
  const transaction = {
    id: generateId(),
    type,
    amount: parseInt(amount),
    date: txnDate,
    note: note || '',
    createdAt: new Date().toISOString()
  };

  if (loan) {
    const payments = [...getPayments(loan), transaction];
    const { totalGiven, totalReceived } = computeTotals(payments);

    // Prevent negative balance for LOAN_RECEIVED
    if (type === 'LOAN_RECEIVED') {
      const outstandingBefore = totalGiven - (totalReceived - transaction.amount);
      if (transaction.amount > outstandingBefore) {
        res.status(400).json({ error: `Repayment amount (₹${transaction.amount.toLocaleString('en-IN')}) exceeds outstanding balance (₹${outstandingBefore.toLocaleString('en-IN')})` });
        return;
      }
    }

    const { data: updated } = await q('loans').update({
      amount: totalGiven,
      repaid: totalReceived,
      payments,
      date: txnDate,
      reason: note || loan.reason
    }).eq('id', loan.id).select().single();

    res.json({ success: true, loan: expandLoan(updated), transaction });
  } else {
    const loanId = 'LOAN' + Math.floor(100 + Math.random() * 900);
    const supabase = getSupabase();
    const totalGiven = type === 'LOAN_GIVEN' ? transaction.amount : 0;
    const totalReceived = type === 'LOAN_RECEIVED' ? transaction.amount : 0;

    const { data: created } = await supabase.from('loans').insert({
      client_id: getClientId(),
      id: loanId,
      emp_code: empCode,
      amount: totalGiven,
      repaid: totalReceived,
      reason: note || '',
      date: txnDate,
      payments: [transaction],
      adjustments: []
    }).select().single();

    res.status(201).json({ success: true, loan: expandLoan(created), transaction });
  }
}));

router.put('/transaction/:id', requireAuth, validate(updateTransactionSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { amount, date, note, loanId, txnIndex } = req.body;
  const txnId = req.params.id;

  let loan: any = null;
  let payments: any[] = [];
  let idx = -1;

  // First try: by loanId + txnIndex (direct index access — handles legacy data)
  if (loanId && txnIndex !== undefined && txnIndex >= 0) {
    const { data: loans } = await q('loans').select('*').eq('id', loanId).limit(1);
    const byId = (loans || [])[0] || null;
    if (byId) {
      const p = [...getPayments(byId)];
      if (txnIndex < p.length) {
        payments = p;
        idx = txnIndex;
        loan = byId;
      }
    }
  }

  // Second try: look up by loanId + match ID
  if (!loan && loanId) {
    const { data: loans } = await q('loans').select('*').eq('id', loanId).limit(1);
    const byId = (loans || [])[0] || null;
    if (byId) {
      payments = [...getPayments(byId)];
      idx = payments.findIndex((t: any) => t.id === txnId);
      if (idx !== -1) loan = byId;
    }
  }

  // Third try: scan all loans for the transaction ID
  if (!loan) {
    const { data: allLoans } = await q('loans').select('*');
    for (const l of (allLoans || [])) {
      const p = [...getPayments(l)];
      const i = p.findIndex((t: any) => t.id === txnId);
      if (i !== -1) {
        loan = l;
        payments = p;
        idx = i;
        break;
      }
    }
  }

  // Fourth try: match by amount + date if both provided (fallback for ID mismatch)
  if (!loan && amount && date) {
    const { data: allLoans } = await q('loans').select('*');
    for (const l of (allLoans || [])) {
      const p = [...getPayments(l)];
      const i = p.findIndex((t: any) =>
        t.amount === amount && t.date === date && t.note === (note || '')
      );
      if (i !== -1) {
        loan = l;
        payments = p;
        idx = i;
        break;
      }
    }
  }

  if (!loan || idx === -1) {
    res.status(404).json({ error: `Transaction not found (id: ${txnId}, loanId: ${loanId || 'none'}, txnIndex: ${txnIndex ?? -1}, idx: ${idx})` });
    return;
  }

  if (amount !== undefined) payments[idx].amount = parseInt(amount);
  if (date !== undefined) payments[idx].date = date;
  if (note !== undefined) payments[idx].note = note;

  const { totalGiven, totalReceived } = computeTotals(payments);

  const { data: updated } = await q('loans').update({
    amount: totalGiven,
    repaid: totalReceived,
    payments
  }).eq('id', loan.id).select().single();

  res.json({ success: true, loan: expandLoan(updated), transaction: payments[idx] });
}));

router.delete('/transaction/:id', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const txnId = req.params.id;
  const { loanId: bodyLoanId } = req.body || {};

  let loan: any = null;
  let payments: any[] = [];
  let idx = -1;

  if (bodyLoanId) {
    const { data: loans } = await q('loans').select('*').eq('id', bodyLoanId).limit(1);
    const byId = (loans || [])[0] || null;
    if (byId) {
      payments = [...getPayments(byId)];
      idx = payments.findIndex((t: any) => t.id === txnId);
      if (idx !== -1) loan = byId;
    }
  }

  if (!loan) {
    const { data: allLoans } = await q('loans').select('*');
    for (const l of (allLoans || [])) {
      const p = [...getPayments(l)];
      const i = p.findIndex((t: any) => t.id === txnId);
      if (i !== -1) {
        loan = l;
        payments = p;
        idx = i;
        break;
      }
    }
  }

  if (!loan || idx === -1) {
    res.status(404).json({ error: 'Transaction not found' });
    return;
  }

  const removed = payments.splice(idx, 1)[0];
  const { totalGiven, totalReceived } = computeTotals(payments);

  const { data: updated } = await q('loans').update({
    amount: totalGiven,
    repaid: totalReceived,
    payments
  }).eq('id', loan.id).select().single();

  res.json({ success: true, loan: expandLoan(updated), removed });
}));

router.delete('/:id', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { data: loan } = await q('loans').select('*').eq('id', id).single();
  if (!loan) {
    res.status(404).json({ error: 'Loan not found' });
    return;
  }
  await q('loans').delete().eq('id', id);
  res.json({ success: true, deleted: expandLoan(loan) });
}));

router.post('/:id/receive-payment', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { amount, date, note, payrollMonth } = req.body;
  const { data: loan } = await q('loans').select('*').eq('id', req.params.id).single();
  if (!loan) {
    res.status(404).json({ error: 'Loan not found' });
    return;
  }

  const payments = [...getPayments(loan)];
  const { totalGiven, totalReceived } = computeTotals(payments);
  const outstanding = Math.max(0, totalGiven - totalReceived);

  const payAmount = Math.min(parseInt(amount), outstanding);
  if (payAmount <= 0) {
    res.status(400).json({ error: 'No outstanding balance to repay' });
    return;
  }

  const transaction = {
    id: generateId(),
    type: 'LOAN_RECEIVED',
    amount: payAmount,
    date: date || new Date().toISOString().split('T')[0],
    note: note || 'Manual repayment',
    createdAt: new Date().toISOString(),
    payrollMonth: payrollMonth || undefined
  };

  payments.push(transaction);
  const newTotalReceived = totalReceived + payAmount;

  const { data: updated } = await q('loans').update({
    repaid: newTotalReceived,
    payments
  }).eq('id', loan.id).select().single();

  res.json({ success: true, loan: expandLoan(updated), transaction });
}));

router.post('/:id/cancel-last-repayment', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { data: loan } = await q('loans').select('*').eq('id', req.params.id).single();
  if (!loan) {
    res.status(404).json({ error: 'Loan not found' });
    return;
  }

  const payments = [...getPayments(loan)];
  const receivedTxns = payments.filter((t: any) => t.type === 'LOAN_RECEIVED');
  if (receivedTxns.length === 0) {
    res.status(400).json({ error: 'No repayments to cancel' });
    return;
  }

  const lastReceived = receivedTxns[receivedTxns.length - 1];
  const idx = payments.findIndex((t: any) => t.id === lastReceived.id);
  payments.splice(idx, 1);

  const { totalReceived } = computeTotals(payments);

  const { data: updated } = await q('loans').update({
    repaid: totalReceived,
    payments
  }).eq('id', loan.id).select().single();

  res.json({ success: true, loan: expandLoan(updated), cancelled: lastReceived });
}));

router.get('/employee/:empCode', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { data } = await q('loans').select('*').eq('emp_code', req.params.empCode).limit(1);
  const loan = (data || [])[0];
  res.json(loan ? expandLoan(loan) : null);
}));

export default router;
