import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { createAuthoritativeRazorpayOrder } from '@/lib/services/razorpay-order-service';

export async function POST(request: Request) {
  try {
    // 1. Anti-Abuse Rate Limiter (Max 15 order creation requests per 5 minutes per IP)
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`rzp-create-order:${clientIp}`, 15, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: `Too many payment requests. Please wait ${rateCheck.retryAfterSeconds} seconds before trying again.` },
        { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfterSeconds || 30) } }
      );
    }

    const body = await request.json();
    const result = await createAuthoritativeRazorpayOrder({
      request,
      bookingReference: body.bookingReference || body.booking_reference,
      categoryId: body.categoryId,
      checkIn: body.checkIn,
      checkOut: body.checkOut,
      roomsCount: body.roomsCount,
      adultsCount: body.adultsCount,
      childrenCount: body.childrenCount,
      guestName: body.guestName,
      guestEmail: body.guestEmail,
      guestPhone: body.guestPhone,
      paymentPlan: body.paymentPlan,
      advanceAmount: body.advanceAmount,
      currency: body.currency,
      allowStaffRawAmount: false,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      order_id: result.orderId,
      orderId: result.orderId,
      currency: result.currency,
      amount: result.amount, // in paise
      amountRupees: result.amountRupees,
      bookingTotalRupees: result.bookingTotalRupees,
      remainingAfterThisRupees: result.remainingAfterThisRupees,
      paymentPurpose: result.paymentPurpose,
      keyId: result.keyId,
      receipt: result.receipt,
      ledgerOrderId: result.orderRecord.id,
    });
  } catch (err: unknown) {
    console.error('[API /api/razorpay/create-order] Error:', err);
    const message = err instanceof Error ? err.message : 'Failed to create Razorpay order';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
