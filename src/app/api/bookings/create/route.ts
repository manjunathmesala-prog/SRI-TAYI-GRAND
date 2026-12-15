import { NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { notifySuperAdmin } from '@/lib/notifications/engine';
import { checkCategoryAvailability } from '@/lib/booking-engine';
import { sendNotification } from '@/lib/notifications';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { attachBookingAccessCookie } from '@/lib/guest-access';
import { validateAdvanceDepositAmount } from '@/lib/pricing';
import { createAuthoritativeRazorpayOrder } from '@/lib/services/razorpay-order-service';

export async function POST(request: Request) {
  try {
    // 0. Anti-Abuse Rate Limiter (Max 12 booking creation requests per 5 minutes per IP)
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`booking-create:${clientIp}`, 12, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: `Too many booking requests. Please wait ${rateCheck.retryAfterSeconds} seconds before trying again.` },
        { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfterSeconds || 30) } }
      );
    }

    const body = await request.json();
    const {
      categoryId,
      checkIn,
      checkOut,
      adultsCount = 1,
      childrenCount = 0,
      roomsCount = 1,
      guestName,
      guestEmail,
      guestPhone,
      address,
      city,
      specialRequests,
      earlyCheckIn = false,
      lateCheckOut = false,
      paymentMethod = 'online', // 'online' | 'pay_at_hotel'
      paymentPlan, // 'full' | 'advance' | 'pay_at_hotel'
      advanceAmount,
    } = body;

    // 1. Perimeter Validation
    if (!categoryId || !checkIn || !checkOut || !guestName || !guestPhone || !guestEmail) {
      return NextResponse.json(
        { error: 'Missing required booking parameters' },
        { status: 400 }
      );
    }

    if (new Date(checkOut) <= new Date(checkIn)) {
      return NextResponse.json(
        { error: 'Check-out date must be strictly after check-in date' },
        { status: 400 }
      );
    }

    await repo.ensureSettingsLoaded();
    const settings = repo.getSettings();

    // 2. Server-side Availability & Exact Price Calculation
    const avail = checkCategoryAvailability(
      categoryId,
      checkIn,
      checkOut,
      Number(roomsCount),
      Number(adultsCount),
      Number(childrenCount)
    );
    if (!avail.isAvailable) {
      return NextResponse.json(
        { error: 'Selected room category is not available for these dates or exceeds permitted occupancy' },
        { status: 409 }
      );
    }

    // 2.1 Enforce Online vs Walk-In Only perimeter check
    if (avail.category.walk_in_only) {
      return NextResponse.json(
        { error: `${avail.category.name} is reserved strictly for front-desk walk-in reservations and cannot be booked online.` },
        { status: 403 }
      );
    }

    const isPayAtHotel = paymentMethod === 'pay_at_hotel' || paymentPlan === 'pay_at_hotel';
    if (isPayAtHotel && settings.allow_pay_at_hotel === false) {
      return NextResponse.json(
        { error: 'Pay at Hotel is currently disabled by hotel policy. Please pay full or advance deposit online.' },
        { status: 400 }
      );
    }

    // 2.2 Validate online advance/full deposit BEFORE persisting reservation
    let amountPayableNow = isPayAtHotel ? 0 : avail.totalAmount;
    let resolvedPurpose: 'full' | 'advance' | 'balance' = 'full';
    if (!isPayAtHotel) {
      const validation = validateAdvanceDepositAmount({
        totalAmount: avail.totalAmount,
        remainingDue: avail.totalAmount,
        requestedAmount: advanceAmount,
        paymentPlan: paymentPlan || (advanceAmount !== undefined && advanceAmount !== null && advanceAmount !== '' ? 'advance' : 'full'),
        config: {
          allowPayAtHotel: settings.allow_pay_at_hotel !== false,
          allowPartialAdvance: settings.allow_partial_advance !== false,
          minAdvancePercentage: Number(settings.min_advance_percentage ?? 20),
          minAdvanceFixedRupees: Number(settings.min_advance_fixed_rupees ?? 500),
        },
      });
      if (!validation.valid) {
        return NextResponse.json({ error: validation.error || 'Invalid advance amount.' }, { status: 400 });
      }
      amountPayableNow = validation.amountRupees;
      resolvedPurpose = validation.purpose;
    }
    const balanceAtCheckIn = Math.max(0, Math.round((avail.totalAmount - amountPayableNow) * 100) / 100);

    // 3. Create Booking Record
    const booking = await repo.createBooking({
      guest_id: 'temp-id',
      guest_name: guestName.trim(),
      guest_phone: guestPhone.trim(),
      guest_email: guestEmail.trim().toLowerCase(),
      check_in_date: checkIn,
      check_out_date: checkOut,
      category_id: avail.category.id,
      category_name: avail.category.name,
      adults_count: Number(adultsCount),
      children_count: Number(childrenCount),
      rooms_count: Number(roomsCount),
      status: isPayAtHotel ? 'confirmed' : 'pending',
      payment_status: isPayAtHotel ? 'pay_at_hotel' : 'pending',
      payment_method: isPayAtHotel ? 'pay_at_hotel' : 'online',
      room_charges_amount: avail.roomCharges,
      extra_persons_count: avail.extraPersonsCount,
      extra_person_charges_amount: avail.extraPersonCharges,
      subtotal_amount: avail.subtotal,
      tax_amount: avail.taxAmount,
      additional_charges_amount: 0,
      total_amount: avail.totalAmount,
      paid_amount: 0,
      special_requests: specialRequests,
      early_check_in_requested: Boolean(earlyCheckIn),
      late_check_out_requested: Boolean(lateCheckOut),
      tariff_source_date: avail.tariffSourceDate,
    });

    // 4. If Online Payment (full or partial advance), generate authoritative Razorpay Order
    let razorpayOrder = null;
    let keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || '';
    if (!isPayAtHotel) {
      const orderResult = await createAuthoritativeRazorpayOrder({
        bookingReference: booking.booking_reference,
        paymentPlan: resolvedPurpose,
        advanceAmount: amountPayableNow,
        guestName: booking.guest_name,
        guestEmail: booking.guest_email,
        guestPhone: booking.guest_phone,
      });

      if (!orderResult.ok) {
        return NextResponse.json({ error: orderResult.error }, { status: orderResult.status });
      }
      razorpayOrder = orderResult.razorpayOrder;
      keyId = orderResult.keyId || keyId;
    }

    // 5. Send Notification
    await sendNotification({
      recipient: guestEmail,
      type: 'email',
      template: isPayAtHotel ? 'booking_confirmed' : 'booking_created',
      data: {
        reference: booking.booking_reference,
        hotelName: 'SRI TAYI GRAND',
        totalAmount: avail.totalAmount,
        advancePaid: 0,
        amountPayableNow,
        balanceDueAtCheckIn: isPayAtHotel ? avail.totalAmount : balanceAtCheckIn,
        paymentPlan: isPayAtHotel ? 'Pay at Hotel' : resolvedPurpose === 'advance' ? 'Partial Advance Deposit' : 'Full Online Payment',
      },
    });

    notifySuperAdmin({
      eventType: 'EVENT_NEW_BOOKING',
      payload: {
        bookingReference: booking.booking_reference,
        customerName: booking.guest_name,
        roomCategory: booking.category_name,
        roomsCount: booking.rooms_count,
        checkInDate: booking.check_in_date,
        checkOutDate: booking.check_out_date,
        totalAmount: booking.total_amount,
        source: 'online',
      },
    });

    const response = NextResponse.json({
      success: true,
      bookingReference: booking.booking_reference,
      booking,
      razorpayOrder,
      paymentPurpose: isPayAtHotel ? 'pay_at_hotel' : resolvedPurpose,
      amountPayableNow,
      balanceAtCheckIn: isPayAtHotel ? avail.totalAmount : balanceAtCheckIn,
      keyId,
    });
    attachBookingAccessCookie(request, response, booking.booking_reference);
    return response;
  } catch (err: unknown) {
    console.error('Booking creation error:', err);
    const message = err instanceof Error ? err.message : 'Internal booking error';
    const isConflict = (err as any)?.code === '23P01' ||
      String(message).toLowerCase().includes('exclusion constraint') ||
      String(message).toLowerCase().includes('already booked') ||
      String(message).toLowerCase().includes('conflict');
    return NextResponse.json({ error: message }, { status: isConflict ? 409 : 500 });
  }
}
