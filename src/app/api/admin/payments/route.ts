import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';
import { recordAdminFolioPayment } from '@/lib/services/admin-payment-service';
import { PaymentMethod, PaymentPurpose, PaymentStatus } from '@/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const bookingRefParam = searchParams.get('bookingReference');
    const search = searchParams.get('search') || bookingRefParam;

    // Booking-scoped payment lookup is needed by Front Desk/Receptionist for GRC & GST Invoices;
    // full unscoped ledger queries remain restricted to Accounts/Managers/Super Admin.
    const allowedRoles = bookingRefParam?.trim()
      ? ['Super Admin', 'Hotel Manager', 'Accounts', 'Front Desk', 'Receptionist']
      : ['Super Admin', 'Hotel Manager', 'Accounts'];

    const auth = verifyStaffRole(req, allowedRoles as any);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.session ? 403 : 401 }
      );
    }

    await Promise.all([repo.ensurePaymentsLoaded(), repo.ensureBookingsLoaded()]);

    let payments = repo.getPayments();

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      payments = payments.filter((p) =>
        p.booking_reference?.toLowerCase().includes(q) ||
        p.payment_reference?.toLowerCase().includes(q) ||
        p.guest_name?.toLowerCase().includes(q)
      );
    }

    const successfulPayments = payments.filter((p) => p.status === 'successful');
    const totalReceived = successfulPayments.reduce((sum, p) => sum + p.amount, 0);
    const totalAdvanceCollected = successfulPayments
      .filter((p) => p.payment_purpose === 'advance')
      .reduce((sum, p) => sum + p.amount, 0);
    const advanceCount = successfulPayments.filter((p) => p.payment_purpose === 'advance').length;
    const totalBalanceSettled = successfulPayments
      .filter((p) => p.payment_purpose === 'balance')
      .reduce((sum, p) => sum + p.amount, 0);

    const reconciledCount = payments.filter((p) => p.reconciled).length;
    const pendingCount = payments.filter((p) => p.status === 'pending' || !p.reconciled).length;
    const totalRefunded = payments.reduce((sum, p) => sum + (p.refund_amount || 0), 0);

    return NextResponse.json({
      success: true,
      payments,
      metrics: {
        totalReceived,
        totalAdvanceCollected,
        advanceCount,
        totalBalanceSettled,
        reconciledCount,
        pendingCount,
        totalRefunded,
        totalCount: payments.length,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Accounts', 'Front Desk', 'Receptionist']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.session ? 403 : 401 }
      );
    }

    const body = await req.json();
    const result = await recordAdminFolioPayment({
      bookingReference: body.bookingReference,
      guestName: body.guestName,
      amount: Number(body.amount),
      paymentMethod: body.paymentMethod as PaymentMethod,
      paymentPurpose: body.paymentPurpose as PaymentPurpose,
      paymentReference: body.paymentReference,
      status: body.status as PaymentStatus,
      actor: auth.session?.name || body.staffName || 'Accounts Admin',
      requireBookingExists: false,
    });

    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: true,
      payment: result.payment,
      remainingBalance: result.remainingBalance,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
