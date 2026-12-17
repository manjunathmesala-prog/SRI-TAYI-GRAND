import { NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { createRazorpayOrder } from '@/lib/razorpay';
import { notifySuperAdmin } from '@/lib/notifications/engine';
import { attachBookingAccessCookie, maskIdProof } from '@/lib/guest-access';

export const dynamic = 'force-dynamic';

/**
 * Endpoint: POST /api/walk-in/book
 * Customer self-service walk-in booking endpoint triggered upon scanning the reception QR code.
 * Supports both full online payment (Razorpay instant order generation) and cash counter payment.
 */
export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`walk-in-book:${clientIp}`, 15, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: `Too many booking attempts. Please wait ${rateCheck.retryAfterSeconds} seconds.` },
        { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfterSeconds || 30) } }
      );
    }

    const body = await request.json();
    const {
      token,
      kiosk_token,
      categoryId,
      category_id,
      roomTypeId,
      room_type_id,
      guestName,
      guest_name,
      guestPhone,
      guest_phone,
      guestEmail,
      guest_email,
      idProofType,
      id_proof_type,
      idProofNumber,
      id_proof_number,
      numNights,
      numberOfNights,
      number_of_nights,
      paymentMethod,
      payment_method,
      specialRequests,
      special_requests,
    } = body;

    const walkInToken = typeof (token ?? kiosk_token) === 'string'
      ? (token || kiosk_token).trim()
      : '';
    const isValidToken = repo.verifyKioskToken(walkInToken);

    if (!isValidToken) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized: Invalid or missing reception kiosk token. Please scan the QR code at reception.',
        },
        { status: 403 }
      );
    }

    const name = (guestName || guest_name || (body as any).name || '').trim();
    const phone = (guestPhone || guest_phone || (body as any).phone || '').trim();
    const catId = categoryId || category_id || roomTypeId || room_type_id || (body as any).category;

    if (!name || !phone || !catId) {
      return NextResponse.json(
        {
          success: false,
          error: 'Missing required booking fields: guest name, phone number, and room category (categoryId or room_type_id) are required.',
        },
        { status: 400 }
      );
    }

    const rawIdType = (idProofType || id_proof_type || '').trim().toLowerCase();
    const rawIdNum = (idProofNumber || id_proof_number || '').trim().replace(/\s+/g, '').toUpperCase();

    if (!rawIdType || !rawIdNum) {
      return NextResponse.json(
        {
          success: false,
          error: 'Government ID Proof type and full ID number are mandatory statutory requirements for hotel check-in.',
        },
        { status: 400 }
      );
    }

    if (rawIdType === 'aadhaar') {
      const aadhaarDigits = rawIdNum.replace(/\D/g, '');
      if (aadhaarDigits.length !== 12) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid Aadhaar number: Aadhaar must be exactly 12 digits.',
          },
          { status: 400 }
        );
      }
    } else if (rawIdType === 'pan') {
      if (rawIdNum.length !== 10) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid PAN number: PAN must be exactly 10 alphanumeric characters.',
          },
          { status: 400 }
        );
      }
    } else if (rawIdType === 'passport') {
      if (rawIdNum.length < 8) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid Passport number: Please provide the full 8-character passport number.',
          },
          { status: 400 }
        );
      }
    } else if (rawIdNum.length < 6) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid Government ID number: Please provide the full statutory ID number.',
        },
        { status: 400 }
      );
    }

    const rawPayment = (paymentMethod || payment_method || 'cash').toLowerCase();
    const isOnline = rawPayment === 'online' || rawPayment === 'upi' || rawPayment === 'card';
    const nights = parseInt(String(numNights || numberOfNights || number_of_nights || '1'), 10);

    await Promise.all([
      repo.ensureCategoriesLoaded(),
      repo.ensureRoomsLoaded(),
      repo.ensureBookingsLoaded(),
      repo.ensureMaintenanceLoaded(),
    ]);

    const booking = await repo.createWalkInBooking({
      categoryId: catId,
      guestName: name,
      guestPhone: phone,
      guestEmail: guestEmail || guest_email,
      idProofType: rawIdType,
      idProofNumber: rawIdNum,
      numberOfNights: isNaN(nights) || nights < 1 ? 1 : nights,
      paymentMethod: isOnline ? 'upi' : 'cash',
      walkInToken,
      specialRequests: specialRequests || special_requests,
    });

    // If online payment is requested, generate an authoritative Razorpay order
    let razorpayOrder = null;
    if (isOnline) {
      try {
        razorpayOrder = await createRazorpayOrder({
          amount: booking.total_amount,
          currency: 'INR',
          receipt: booking.booking_reference,
          notes: {
            booking_reference: booking.booking_reference,
            guest_name: booking.guest_name,
            category: booking.category_name,
            source: 'walk_in_qr',
          },
        });

        // Persist payment order in repo
        repo.createPaymentOrder({
          booking_reference: booking.booking_reference,
          guest_name: booking.guest_name,
          guest_email: booking.guest_email,
          guest_phone: booking.guest_phone,
          amount_paise: razorpayOrder.amount,
          amount_rupees: booking.total_amount,
          currency: razorpayOrder.currency,
          status: 'PENDING',
          razorpay_order_id: razorpayOrder.id,
          receipt: razorpayOrder.receipt,
          notes: {
            category: booking.category_name,
            source: 'walk_in_qr',
          },
        });
      } catch (orderErr) {
        console.warn('[WALK-IN RAZORPAY ORDER WARN]', orderErr);
      }
    }

    // Trigger non-blocking Super Admin notification
    notifySuperAdmin({
      eventType: 'EVENT_NEW_BOOKING',
      payload: {
        bookingReference: booking.booking_reference,
        customerName: booking.guest_name,
        roomCategory: booking.category_name,
        roomsCount: 1,
        checkInDate: booking.check_in_date,
        checkOutDate: booking.check_out_date,
        totalAmount: booking.total_amount,
        source: 'walk_in_qr',
      },
    });

    const response = NextResponse.json({
      success: true,
      bookingReference: booking.booking_reference,
      booking_reference: booking.booking_reference,
      pickupCode: booking.pickup_code,
      pickup_code: booking.pickup_code,
      guestName: booking.guest_name,
      guest_name: booking.guest_name,
      categoryName: booking.category_name,
      category_name: booking.category_name,
      checkInDate: booking.check_in_date,
      check_in_date: booking.check_in_date,
      checkOutDate: booking.check_out_date,
      check_out_date: booking.check_out_date,
      totalAmount: booking.total_amount,
      total_amount: booking.total_amount,
      paymentStatus: booking.payment_status,
      payment_status: booking.payment_status,
      paymentMethod: isOnline ? 'online' : 'cash',
      razorpayOrder,
      keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || '',
      message: 'Walk-in booking created successfully! Please proceed to the front desk to collect your keycard.',
      booking: {
        ...booking,
        id_proof_number: maskIdProof(booking.id_proof_number),
      },
    });
    attachBookingAccessCookie(request, response, booking.booking_reference);
    return response;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Walk-in booking creation error';
    const lower = msg.toLowerCase();
    const status =
      lower.includes('no clean available rooms') || lower.includes('conflict') || lower.includes('occupied')
        ? 409
        : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
