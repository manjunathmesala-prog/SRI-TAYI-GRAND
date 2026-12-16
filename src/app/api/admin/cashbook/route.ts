import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';
import {
  deleteCashTransactionWithCascade,
  recordCashbookEntryWithFinancialSync,
} from '@/lib/services/cashbook-expense-service';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Accounts', 'Receptionist']);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    // Ensure state is rehydrated from PostgreSQL database
    await repo.ensureCashbookLoaded({ force: true });

    const { searchParams } = new URL(req.url);
    const shiftId = searchParams.get('shiftId') || undefined;

    const balanceData = repo.getCashBalance(shiftId);
    const shifts = repo.getCashShifts();
    const transactions = repo.getCashTransactions(shiftId);

    return NextResponse.json({
      success: true,
      activeShift: balanceData.activeShift,
      balance: balanceData.currentBalance,
      openingFloat: balanceData.openingFloat,
      totalCashIn: balanceData.totalCashIn,
      totalCashOut: balanceData.totalCashOut,
      shifts,
      transactions,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Accounts', 'Receptionist']);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const body = await req.json();
    const { action } = body;
    const staffName = auth.session?.name || body.performedBy || 'Front Desk Staff';

    if (action === 'record_transaction') {
      const {
        type,
        category,
        amount,
        reason,
        bookingReference,
        unlinkedAdvance,
        guestName,
        receiptRef,
        shiftId,
        expenseCategory,
        expenseTitle,
        expenseDate,
      } = body;

      const syncRes = await recordCashbookEntryWithFinancialSync({
        shiftId,
        type,
        category: category || 'other',
        amount: Number(amount),
        reason,
        bookingReference,
        unlinkedAdvance: Boolean(unlinkedAdvance),
        guestName,
        receiptRef,
        expenseCategory,
        expenseTitle,
        expenseDate,
        performedBy: staffName,
        performedRole: auth.session?.role,
      });

      if (!syncRes.ok) {
        return NextResponse.json(
          { success: false, error: syncRes.error },
          { status: syncRes.status }
        );
      }

      return NextResponse.json({
        success: true,
        message: syncRes.message,
        transaction: syncRes.transaction,
        linkedExpense: syncRes.linkedExpense,
        syncedPayment: syncRes.syncedPayment,
        remainingBalance: syncRes.remainingBalance,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Invalid action. Supported: record_transaction (manage shifts via /api/admin/shifts/unified)' },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to record cash transaction.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager']);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const shiftId = searchParams.get('shiftId');
    const txId = searchParams.get('txId') || searchParams.get('transactionId');

    if (txId) {
      const delRes = await deleteCashTransactionWithCascade(txId, auth.session?.name);
      if (!delRes.ok) {
        return NextResponse.json({ success: false, error: delRes.error }, { status: delRes.status });
      }
      return NextResponse.json({
        success: true,
        linkedDeletedId: delRes.linkedDeletedId,
        message: delRes.linkedDeletedId
          ? `Cash transaction #${txId} and linked Operating Expense #${delRes.linkedDeletedId} deleted.`
          : `Cash transaction #${txId} successfully deleted.`,
      });
    }

    if (!shiftId) {
      return NextResponse.json({ success: false, error: 'shiftId or txId parameter is required.' }, { status: 400 });
    }

    const ok = await repo.deleteCashShift(shiftId, auth.session?.name);
    if (!ok) {
      return NextResponse.json({ success: false, error: 'Shift record not found.' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: `Shift #${shiftId} successfully deleted.`,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
