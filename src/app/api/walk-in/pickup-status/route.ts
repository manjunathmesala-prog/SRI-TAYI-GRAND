import { NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { getBookingFromSupabase } from '@/lib/db/supabase-sync';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { verifyStaffRole } from '@/lib/auth';
import { hasBookingAccessCookie, maskPhone } from '@/lib/guest-access';

export const dynamic = 'force-dynamic';

/**
 * Endpoint: GET /api/walk-in/pickup-status?code=TG-8821&ref=TG-W-...
 * Returns live status of a walk-in booking for the customer's pickup pass screen.
 * Requires matching pickup code + booking reference pair (or valid guest cookie / staff session).
 */
export async function GET(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`pickup-status:${clientIp}`, 40, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: `Too many requests. Please wait ${rateCheck.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(request.url);
    const code = (searchParams.get('code') || '').trim();
    const ref = (searchParams.get('ref') || '').trim();

    if (!code && !ref) {
      return NextResponse.json(
        { success: false, error: 'Pickup code or booking reference is required' },
        { status: 400 }
      );
    }

    const isStaff = verifyStaffRole(request).authorized;

    // 1. Check local in-memory cache first
    let booking = repo.getBookings().find(
      (b) =>
        (code && b.pickup_code?.toLowerCase() === code.toLowerCase()) ||
        (ref && b.booking_reference.toLowerCase() === ref.toLowerCase())
    );

    // 2. Authoritative live check: Query Supabase if not in memory or if room not yet assigned
    if (!booking || !booking.assigned_room_number || booking.status !== 'checked_in') {
      try {
        const remote = await getBookingFromSupabase(code, ref);
        if (remote) {
          booking = remote;
          repo.upsertBooking(remote);
        }
      } catch (dbErr) {
        console.warn('[PICKUP STATUS DB FETCH WARN]', dbErr);
      }
    }

    if (!booking) {
      return NextResponse.json(
        { success: false, error: 'Pickup code or booking reference not found' },
        { status: 404 }
      );
    }

    const hasCookie = hasBookingAccessCookie(request, booking.booking_reference);
    const hasBothPair = Boolean(
      code &&
        ref &&
        booking.pickup_code?.toLowerCase() === code.toLowerCase() &&
        booking.booking_reference.toLowerCase() === ref.toLowerCase()
    );

    if (!isStaff && !hasCookie && !hasBothPair) {
      return NextResponse.json(
        {
          success: false,
          error: 'Both pickup code and booking reference are required to access stay pass details.',
        },
        { status: 403 }
      );
    }

    const isAssigned = !!booking.assigned_room_number;
    const isCheckedIn =
      booking.status === 'checked_in' || !!booking.keycard_issued_at || !!booking.keycard_uid;
    const isPaid =
      booking.payment_status === 'successful' ||
      (booking.payment_status as string) === 'paid' ||
      booking.paid_amount >= booking.total_amount;

    const exposeFullPhone = isStaff || hasCookie;
    const displayPhone = exposeFullPhone ? booking.guest_phone : maskPhone(booking.guest_phone);
    const showWifiPass = isStaff || hasCookie || isAssigned || isCheckedIn;

    return NextResponse.json({
      success: true,
      bookingReference: booking.booking_reference,
      booking_reference: booking.booking_reference,
      pickupCode: booking.pickup_code,
      pickup_code: booking.pickup_code,
      guestName: booking.guest_name,
      guest_name: booking.guest_name,
      guestPhone: displayPhone,
      guest_phone: displayPhone,
      roomTypeName: booking.category_name,
      category_name: booking.category_name,
      assignedRoomNumber: booking.assigned_room_number,
      assigned_room_number: booking.assigned_room_number,
      isKeyHandedOver: isCheckedIn,
      is_key_issued: isCheckedIn,
      is_assigned: isAssigned,
      status: booking.status,
      paymentStatus: isPaid ? 'paid' : 'unpaid',
      payment_status: booking.payment_status,
      paymentMethod: booking.payment_method,
      payment_method: booking.payment_method,
      totalAmountInr: booking.total_amount,
      total_amount: booking.total_amount,
      amountPaidInr: booking.paid_amount,
      paid_amount: booking.paid_amount,
      checkInDate: booking.check_in_date,
      check_in_date: booking.check_in_date,
      checkOutDate: booking.check_out_date,
      check_out_date: booking.check_out_date,
      wifiSsid: 'SriTayiGrand_Guest',
      wifi_ssid: 'SriTayiGrand_Guest',
      wifiPassword: showWifiPass ? (process.env.GUEST_WIFI_PASSWORD || 'TayiGrand@2026') : 'Available upon room assignment',
      wifi_password: showWifiPass ? (process.env.GUEST_WIFI_PASSWORD || 'TayiGrand@2026') : 'Available upon room assignment',
      hotelName: 'Sri Tayi Grand',
      hotelAddress: 'Main Road, Kadiri, Andhra Pradesh 515591',
      hotelPhone: '+91 85002 23344',
      keycard_issued_at: booking.keycard_issued_at,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Status poll error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
