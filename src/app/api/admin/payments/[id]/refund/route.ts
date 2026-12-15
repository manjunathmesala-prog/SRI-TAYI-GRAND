import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';
import { getRazorpayClient, inrToPaise } from '@/lib/razorpay';

export const dynamic = 'force-dynamic';

const activeRefundRequests = new Set<string>();

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let lockPaymentId: string | null = null;
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Accounts']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.session ? 403 : 401 }
      );
    }

    const { id: paymentId } = await params;

    if (!paymentId) {
      return NextResponse.json({ success: false, error: 'Payment ID is required.' }, { status: 400 });
    }

    if (activeRefundRequests.has(paymentId)) {
      return NextResponse.json(
        { success: false, error: 'A refund is already in progress for this payment.' },
        { status: 409 }
      );
    }

    const body = await req.json();
    const amount = Number(body.amount);
    const reason = typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim()
      : 'General refund request';

    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { success: false, error: 'Valid positive refund amount is required.' },
        { status: 400 }
      );
    }

    // Load authoritative payment state BEFORE any validation or Razorpay gateway mutation
    await Promise.all([
      repo.ensurePaymentsLoaded(),
      repo.ensureCashbookLoaded(),
    ]);

    const payment = repo.getPayments().find((p) => p.id === paymentId);
    if (!payment) {
      return NextResponse.json({ success: false, error: 'Payment record not found.' }, { status: 404 });
    }

    if (payment.status !== 'successful') {
      return NextResponse.json(
        { success: false, error: 'Only successful payments can be refunded.' },
        { status: 400 }
      );
    }

    const remainingRefundable = Math.round(((payment.amount || 0) - (payment.refund_amount || 0)) * 100) / 100;
    if (remainingRefundable <= 0 || amount > remainingRefundable) {
      return NextResponse.json(
        {
          success: false,
          error: `Requested refund ₹${amount} exceeds remaining refundable balance (₹${Math.max(0, remainingRefundable)}).`,
        },
        { status: 400 }
      );
    }

    activeRefundRequests.add(paymentId);
    lockPaymentId = paymentId;

    // If online payment with Razorpay gateway payment ID, process real gateway refund
    let gatewayRefundId = '';
    const rzpPaymentId = payment.gateway_payment_id || (payment.id.startsWith('pay_') ? payment.id : null);
    if (rzpPaymentId && rzpPaymentId.startsWith('pay_')) {
      try {
        const razorpay = getRazorpayClient();
        const rzpRefund = await razorpay.payments.refund(rzpPaymentId, {
          amount: inrToPaise(amount),
          notes: {
            reason,
            payment_reference: payment.payment_reference,
            hotel: 'SRI TAYI GRAND',
          },
        });
        gatewayRefundId = rzpRefund.id;
      } catch (rzpErr: any) {
        console.error('[RAZORPAY REFUND API ERROR]', rzpErr);
        const errMsg = rzpErr?.error?.description || rzpErr?.message || 'Gateway refund processing error';
        return NextResponse.json({ success: false, error: `Razorpay Refund Failed: ${errMsg}` }, { status: 502 });
      }
    }

    const result = await repo.refundPayment(paymentId, amount, reason, auth.session?.name);
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    if (gatewayRefundId && result.payment) {
      result.payment.gateway_refund_id = gatewayRefundId;
    }

    return NextResponse.json({ ...result, gateway_refund_id: gatewayRefundId || undefined });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  } finally {
    if (lockPaymentId) activeRefundRequests.delete(lockPaymentId);
  }
}
