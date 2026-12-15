import { NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { getBookingFromSupabase } from '@/lib/db/supabase-sync';
import { verifyStaffRole } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import {
  attachBookingAccessCookie,
  hasBookingAccessCookie,
  maskGuestName,
  maskIdProof,
} from '@/lib/guest-access';
import { verifyAndCommitRazorpayPayment } from '@/lib/services/razorpay-verification-service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`booking-verify:${clientIp}`, 30, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: `Too many verification requests. Please wait ${rateCheck.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(request.url);
    const reference = (searchParams.get('reference') || '').trim();
    const verifyContact = (searchParams.get('verifyContact') || '').trim();
    const verifyPhone = (searchParams.get('verifyPhone') || verifyContact).trim();
    const verifyEmail = (searchParams.get('verifyEmail') || verifyContact).trim();

    if (!reference) {
      return NextResponse.json({ error: 'Missing reference' }, { status: 400 });
    }

    await repo.ensureBookingsLoaded();
    let booking = repo.getBookingByReference(reference);
    if (!booking) {
      booking = (await getBookingFromSupabase(undefined, reference)) || undefined;
      if (booking) repo.upsertBookingCache(booking);
    }
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const isStaff = verifyStaffRole(request).authorized;
    const hasCookie = hasBookingAccessCookie(request, booking.booking_reference);

    const inputDigits = verifyPhone.replace(/\D/g, '');
    const recordDigits = (booking.guest_phone || '').replace(/\D/g, '');
    const phoneVerified =
      inputDigits.length >= 10 &&
      recordDigits.length >= 10 &&
      inputDigits.slice(-10) === recordDigits.slice(-10);

    const inputEmailNorm = verifyEmail.toLowerCase();
    const recordEmailNorm = (booking.guest_email || '').trim().toLowerCase();
    const emailVerified = inputEmailNorm.includes('@') && inputEmailNorm === recordEmailNorm;

    const contactVerified = phoneVerified || emailVerified;
    const isAuthorized = isStaff || hasCookie || contactVerified;

    if (!isAuthorized) {
      return NextResponse.json({
        success: true,
        guestVerified: false,
        booking: {
          booking_reference: booking.booking_reference,
          category_name: booking.category_name,
          check_in_date: booking.check_in_date,
          check_out_date: booking.check_out_date,
          adults_count: booking.adults_count,
          children_count: booking.children_count,
          rooms_count: booking.rooms_count,
          payment_method: booking.payment_method,
          payment_status: booking.payment_status,
          status: booking.status,
          total_amount: booking.total_amount,
          paid_amount: booking.paid_amount,
          guest_name: maskGuestName(booking.guest_name),
          guestVerified: false,
        },
      });
    }

    const safeBooking = isStaff
      ? booking
      : {
          ...booking,
          id_proof_number: booking.id_proof_number ? maskIdProof(booking.id_proof_number) : undefined,
          guestVerified: true,
        };

    const response = NextResponse.json({
      success: true,
      guestVerified: true,
      booking: safeBooking,
    });
    if (contactVerified) {
      attachBookingAccessCookie(request, response, booking.booking_reference);
    }
    return response;
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Error fetching booking' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    let body: Record<string, any> = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    return await verifyAndCommitRazorpayPayment({
      body,
      request,
      requireBookingReference: true,
      attachCookie: true,
      defaultActor: 'Customer Checkout',
    });
  } catch (err: unknown) {
    console.error('Payment verification error:', err);
    const message = err instanceof Error ? err.message : 'Payment verification error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
