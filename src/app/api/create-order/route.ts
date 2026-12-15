import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { createAuthoritativeRazorpayOrder } from '@/lib/services/razorpay-order-service';

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`create-order:${clientIp}`, 15, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: `Too many requests. Retry in ${rateCheck.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const notesInput = (body.notes && typeof body.notes === 'object' ? body.notes : {}) as Record<string, any>;
    const result = await createAuthoritativeRazorpayOrder({
      request,
      bookingReference: typeof body.bookingReference === 'string' ? body.bookingReference.trim() : '',
      categoryId: body.categoryId ? String(body.categoryId) : undefined,
      checkIn: body.checkIn ? String(body.checkIn) : undefined,
      checkOut: body.checkOut ? String(body.checkOut) : undefined,
      roomsCount: Number(body.roomsCount || 1),
      adultsCount: Number(body.adultsCount || 1),
      childrenCount: Number(body.childrenCount || 0),
      guestName: typeof notesInput.customer_name === 'string' ? notesInput.customer_name.trim() : body.guestName,
      guestEmail: typeof notesInput.customer_email === 'string' ? notesInput.customer_email.trim() : body.guestEmail,
      guestPhone: typeof notesInput.customer_phone === 'string' ? notesInput.customer_phone.trim() : body.guestPhone,
      paymentPlan: body.paymentPlan,
      advanceAmount: body.advanceAmount,
      rawAmountPaiseOrRupees: body.amount ?? body.amountInPaise,
      currency: body.currency,
      allowStaffRawAmount: true,
    });

    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      order_id: result.orderId,
      amount: result.amount,
      amountRupees: result.amountRupees,
      bookingTotalRupees: result.bookingTotalRupees,
      remainingAfterThisRupees: result.remainingAfterThisRupees,
      paymentPurpose: result.paymentPurpose,
      currency: result.currency,
      receipt: result.receipt,
      key_id: result.keyId,
    });
  } catch (err: unknown) {
    console.error('[API /api/create-order] Internal Error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error creating order';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
