import { getISTTodayKey } from '@/lib/date-ist';
import { repo } from '@/lib/db/repository';
import { recordAdminFolioPayment } from '@/lib/services/admin-payment-service';
import {
  EXPENSE_LINKED_CASH_CATEGORIES,
  FOLIO_LINKED_CASH_IN_CATEGORIES,
  SYSTEM_LOCKED_CASH_CATEGORIES,
  VALID_EXPENSE_CATEGORIES,
  inferExpenseCategory,
  isExpenseLinkedCashCategory,
  isFolioLinkedCashInCategory,
  isProtectedCashbookLedgerEntry,
  isSystemLockedCashCategory,
} from '@/lib/expenses/cashbook-expense-utils';
import {
  CashTransaction,
  CashTransactionCategory,
  Expense,
  ExpenseCategory,
  PaymentMethod,
  PaymentRecord,
} from '@/types';

export {
  EXPENSE_LINKED_CASH_CATEGORIES,
  FOLIO_LINKED_CASH_IN_CATEGORIES,
  SYSTEM_LOCKED_CASH_CATEGORIES,
  VALID_EXPENSE_CATEGORIES,
  inferExpenseCategory,
  isExpenseLinkedCashCategory,
  isFolioLinkedCashInCategory,
  isSystemLockedCashCategory,
};

export interface CreateSyncedExpenseInput {
  category: ExpenseCategory;
  title: string;
  description?: string;
  amount: number;
  payment_method: PaymentMethod;
  recorded_by: string;
  expense_date: string;
  receipt_ref?: string;
  status?: 'approved' | 'pending' | 'rejected';
  deductFromCashDrawer?: boolean;
  actor?: string;
}

export interface RecordCashbookEntryInput {
  shiftId?: string;
  type: 'cash_in' | 'cash_out';
  category: CashTransactionCategory;
  amount: number;
  reason: string;
  bookingReference?: string;
  unlinkedAdvance?: boolean;
  guestName?: string;
  receiptRef?: string;
  expenseCategory?: ExpenseCategory;
  expenseTitle?: string;
  expenseDate?: string;
  performedBy: string;
  performedRole?: string;
}

export type RecordCashbookEntryResult =
  | {
      ok: true;
      transaction: CashTransaction;
      linkedExpense?: Expense;
      syncedPayment?: PaymentRecord;
      remainingBalance?: number;
      message: string;
    }
  | { ok: false; status: number; error: string };

export type CascadeDeleteResult =
  | { ok: true; deletedId: string; linkedDeletedId?: string }
  | { ok: false; status: number; error: string };

function isTransactionInClosedShift(tx: CashTransaction): boolean {
  if (!tx.shift_id) return false;
  const shift = repo
    .getCashShifts()
    .find((s) => s.id === tx.shift_id || s.shift_number === tx.shift_id);
  return shift?.status === 'closed';
}

export async function createExpenseWithCashbookSync(
  input: CreateSyncedExpenseInput
): Promise<Expense> {
  const shouldDeduct =
    input.payment_method === 'cash' && input.deductFromCashDrawer !== false;

  await repo.ensureExpensesLoaded();
  if (shouldDeduct) {
    await repo.ensureCashbookLoaded();
  }

  return repo.createExpense(
    {
      category: input.category,
      title: input.title,
      description: input.description || '',
      amount: Number(input.amount),
      payment_method: input.payment_method,
      recorded_by: input.recorded_by,
      expense_date: input.expense_date,
      receipt_ref: input.receipt_ref,
      status: input.status || 'approved',
    },
    input.actor || input.recorded_by,
    { syncCashTransaction: shouldDeduct, throwOnError: true }
  );
}

export async function recordCashbookEntryWithFinancialSync(
  input: RecordCashbookEntryInput
): Promise<RecordCashbookEntryResult> {
  const numericAmount = Number(input.amount);
  const cleanReason = String(input.reason || '').trim();
  const cleanReceiptRef = input.receiptRef?.trim() || undefined;

  if (
    (input.type !== 'cash_in' && input.type !== 'cash_out') ||
    !Number.isFinite(numericAmount) ||
    numericAmount <= 0 ||
    !cleanReason
  ) {
    return {
      ok: false,
      status: 400,
      error: 'type (cash_in/cash_out), positive numeric amount, and reason are required.',
    };
  }

  if (cleanReceiptRef && cleanReceiptRef.length > 55) {
    return {
      ok: false,
      status: 400,
      error: 'Receipt / Voucher reference cannot exceed 55 characters.',
    };
  }

  const isFolioCashIn = isFolioLinkedCashInCategory(input.type, input.category);
  const isOperatingCashOut =
    input.type === 'cash_out' && isExpenseLinkedCashCategory(input.category);

  await Promise.all([
    repo.ensureCashbookLoaded(),
    ...(isOperatingCashOut ? [repo.ensureExpensesLoaded()] : []),
  ]);

  const activeShift = repo.getActiveCashShift();
  const targetShift = input.shiftId
    ? repo
        .getCashShifts()
        .find((s) => s.id === input.shiftId || s.shift_number === input.shiftId)
    : activeShift;

  if (input.shiftId && !targetShift) {
    return {
      ok: false,
      status: 404,
      error: `Shift "${input.shiftId}" not found. Refresh the Cashbook page and try again.`,
    };
  }

  if (targetShift && targetShift.status === 'closed') {
    return {
      ok: false,
      status: 409,
      error:
        'Cannot add cash entries to a closed shift. Open an active shift or use Authorize Shift Correction.',
    };
  }

  if (!targetShift) {
    return {
      ok: false,
      status: 409,
      error:
        'No active cash drawer shift is open. A Duty Manager must start a shift before recording cash entries.',
    };
  }

  // Case 1: Cash-In guest receipts & advances flow through canonical folio payment pipeline
  if (isFolioCashIn) {
    if (input.performedRole === 'Receptionist') {
      return {
        ok: false,
        status: 403,
        error:
          'Receptionist role is not permitted to record guest folio receipts directly. Hand over to Front Desk or Manager.',
      };
    }

    const rawBookingRef = String(input.bookingReference || '').trim();
    const isUnlinkedPreBookingAdvance =
      input.category === 'front_desk_advance' && Boolean(input.unlinkedAdvance);

    if (!rawBookingRef && !isUnlinkedPreBookingAdvance) {
      return {
        ok: false,
        status: 400,
        error:
          'Booking Reference is required for Guest Payment / Advance Cash-In entries so the guest folio stays reconciled.',
      };
    }

    const effectiveBookingRef =
      rawBookingRef ||
      `ADV-${getISTTodayKey().replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
    const effectiveGuestName =
      String(input.guestName || '').trim() ||
      (isUnlinkedPreBookingAdvance ? cleanReason.slice(0, 80) : undefined);

    const payRes = await recordAdminFolioPayment({
      bookingReference: effectiveBookingRef,
      guestName: effectiveGuestName,
      amount: numericAmount,
      paymentMethod: 'cash',
      paymentPurpose: input.category === 'front_desk_advance' ? 'advance' : undefined,
      cashCategory: input.category,
      shiftId: targetShift.id,
      paymentReference: cleanReceiptRef,
      actor: input.performedBy,
      requireBookingExists: !isUnlinkedPreBookingAdvance,
      skipCashbookReload: true,
      throwOnSyncError: true,
    });

    if (!payRes.ok) {
      return payRes;
    }

    const idemKey = `pay-${payRes.payment.payment_reference}`;
    const pairedTx =
      repo.getCashTransactions().find((t) => t.idempotency_key === idemKey) ||
      repo.getCashTransactions()[0];

    const finalRef = payRes.payment.booking_reference || effectiveBookingRef;
    return {
      ok: true,
      transaction: pairedTx,
      syncedPayment: payRes.payment,
      remainingBalance: payRes.remainingBalance,
      message: isUnlinkedPreBookingAdvance
        ? `Pre-booking cash advance of ₹${numericAmount} recorded (${finalRef}) & synced to Payments + Cash Drawer.`
        : `Cash receipt of ₹${numericAmount} recorded on Booking ${finalRef} & synced to Cash Drawer.`,
    };
  }

  // Case 2: Cash-Out operating disbursements auto-create a paired Expense voucher
  const resolvedExpenseCategory = isOperatingCashOut
    ? inferExpenseCategory(input.expenseCategory, cleanReason)
    : undefined;

  const tx = await repo.recordCashTransactionAndSync(
    {
      shift_id: targetShift.id,
      type: input.type,
      category: input.category || 'other',
      amount: numericAmount,
      reason: cleanReason,
      booking_reference: input.bookingReference?.trim() || undefined,
      receipt_ref: cleanReceiptRef,
      performed_by: input.performedBy,
      ...(resolvedExpenseCategory ? { expense_category: resolvedExpenseCategory } : {}),
    },
    input.performedBy,
    { throwOnError: true }
  );

  if (!isOperatingCashOut || !resolvedExpenseCategory) {
    return {
      ok: true,
      transaction: tx,
      message: `Cash ${input.type === 'cash_in' ? 'receipt' : 'payout'} of ₹${tx.amount} recorded.`,
    };
  }

  let linkedExpense: Expense;
  try {
    linkedExpense = await repo.createExpense(
      {
        category: resolvedExpenseCategory,
        title: String(input.expenseTitle || cleanReason).trim(),
        description: `Cash Drawer disbursement (${input.category})${
          cleanReceiptRef ? ` • Ref: ${cleanReceiptRef}` : ''
        }`,
        amount: numericAmount,
        payment_method: 'cash',
        recorded_by: input.performedBy,
        expense_date: input.expenseDate || getISTTodayKey(),
        receipt_ref: cleanReceiptRef,
        status: 'approved',
        linked_cash_tx_id: tx.id,
        idempotency_key: `ctx-${tx.id}`,
      },
      input.performedBy,
      { syncCashTransaction: false, throwOnError: true }
    );

    await repo.linkCashTransactionToExpense(tx.id, linkedExpense.id, resolvedExpenseCategory, {
      throwOnError: true,
    });
  } catch (err) {
    await repo.deleteCashTransaction(tx.id, input.performedBy).catch(() => {});
    throw err;
  }

  return {
    ok: true,
    transaction: tx,
    linkedExpense,
    message: `Cash payout of ₹${tx.amount} recorded in Cash Drawer & synced to Operating Expenses.`,
  };
}

export async function deleteExpenseWithCascade(
  id: string,
  actor?: string
): Promise<CascadeDeleteResult> {
  await Promise.all([repo.ensureExpensesLoaded(), repo.ensureCashbookLoaded()]);

  const expense = repo.getExpenses().find((e) => e.id === id);
  if (!expense) {
    return { ok: false, status: 404, error: 'Expense record not found.' };
  }

  const linkedTx = repo
    .getCashTransactions()
    .find(
      (t) =>
        t.id === expense.linked_cash_tx_id ||
        t.linked_expense_id === expense.id ||
        t.idempotency_key === `exp-${expense.id}`
    );

  if (linkedTx && isTransactionInClosedShift(linkedTx)) {
    return {
      ok: false,
      status: 409,
      error:
        'This expense is linked to a cash disbursement inside a closed shift and cannot be deleted. Use Authorize Shift Correction in Cashbook instead.',
    };
  }

  const deleted = repo.deleteExpense(id, actor);
  if (!deleted) {
    return { ok: false, status: 404, error: 'Expense record not found.' };
  }

  return {
    ok: true,
    deletedId: id,
    linkedDeletedId: linkedTx?.id,
  };
}

export async function deleteCashTransactionWithCascade(
  id: string,
  actor?: string
): Promise<CascadeDeleteResult> {
  await Promise.all([repo.ensureCashbookLoaded(), repo.ensureExpensesLoaded()]);

  const tx = repo.getCashTransactions().find((t) => t.id === id);
  if (!tx) {
    return { ok: false, status: 404, error: 'Cash transaction record not found.' };
  }

  if (isTransactionInClosedShift(tx)) {
    return {
      ok: false,
      status: 409,
      error:
        'Transactions inside a closed shift are locked for audit integrity. Use Authorize Shift Correction instead.',
    };
  }

  if (isProtectedCashbookLedgerEntry(tx)) {
    return {
      ok: false,
      status: 409,
      error:
        'System-generated folio payment, refund, or shift correction entries cannot be deleted from Cashbook directly. Process a refund or reversal from Bookings / Payments instead.',
    };
  }

  const linkedExpense = repo
    .getExpenses()
    .find(
      (e) =>
        e.id === tx.linked_expense_id ||
        e.linked_cash_tx_id === tx.id ||
        tx.idempotency_key === `exp-${e.id}`
    );

  const deletedTx = await repo.deleteCashTransaction(tx.id, actor);
  if (!deletedTx) {
    return { ok: false, status: 404, error: 'Cash transaction record not found.' };
  }

  let linkedDeletedId: string | undefined;
  if (linkedExpense) {
    const expDeleted = repo.deleteExpense(linkedExpense.id, actor);
    if (expDeleted) {
      linkedDeletedId = linkedExpense.id;
    }
  }

  return {
    ok: true,
    deletedId: tx.id,
    linkedDeletedId,
  };
}
