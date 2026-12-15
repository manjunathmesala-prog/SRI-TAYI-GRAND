import { NextResponse } from 'next/server';
import { verifyAndCommitRazorpayPayment } from '@/lib/services/razorpay-verification-service';

export async function POST(request: Request) {
  try {
    let body: Record<string, any> = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    return await verifyAndCommitRazorpayPayment({
      body,
      request,
      requireBookingReference: false,
      attachCookie: false,
      defaultActor: 'Razorpay Checkout',
    });
  } catch (err: unknown) {
    console.error('[API /api/razorpay/verify-payment] Error:', err);
    const message = err instanceof Error ? err.message : 'Internal payment verification error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
