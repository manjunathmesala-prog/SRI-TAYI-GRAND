import { NextRequest, NextResponse } from 'next/server';
import { verifyStaffRole } from '@/lib/auth';
import { repo } from '@/lib/db/repository';
import { notifySuperAdmin } from '@/lib/notifications/engine';
import {
  DuplicateOtaVoucherError,
  OtaBookingService,
  isOtaBookingRecord,
} from '@/lib/services/ota-booking-service';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Receptionist',
      'Accounts',
    ]);
    if (!auth.authorized || !auth.session) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized: Staff session required' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);

    // 1. Guest phone lookup
    const lookupPhone = searchParams.get('lookupPhone');
    if (lookupPhone !== null) {
      const guests = await OtaBookingService.findMatchingGuestsByPhone(lookupPhone);
      return NextResponse.json({ success: true, guests });
    }

    // 2. Date-range category & physical room availability
    if (searchParams.get('checkAvailability') === '1') {
      const categoryId = searchParams.get('categoryId') || '';
      const checkInDate = searchParams.get('checkIn') || '';
      const checkOutDate = searchParams.get('checkOut') || '';
      const roomsCount = Number(searchParams.get('roomsCount') || 1);
      const excludeBookingReference = searchParams.get('excludeRef') || undefined;

      if (!categoryId || !checkInDate || !checkOutDate) {
        return NextResponse.json(
          { success: false, error: 'categoryId, checkIn, and checkOut are required.' },
          { status: 400 }
        );
      }

      const availability = await OtaBookingService.checkRoomAvailability({
        categoryId,
        checkInDate,
        checkOutDate,
        roomsCount,
        excludeBookingReference,
      });

      return NextResponse.json({ success: true, ...availability });
    }

    // 3. Duplicate voucher check
    if (searchParams.get('validateVoucher') === '1') {
      const otaPlatform = searchParams.get('platform') || '';
      const otaVoucherId = searchParams.get('voucherId') || '';
      const excludeBookingReference = searchParams.get('excludeRef') || undefined;
      const result = await OtaBookingService.validateOtaVoucher({
        otaPlatform,
        otaVoucherId,
        excludeBookingReference,
      });
      return NextResponse.json({
        success: true,
        isDuplicate: result.isDuplicate,
        existingReservation: result.existingBooking,
      });
    }

    // 4. Single OTA reservation details + settlement history
    const ref = searchParams.get('ref');
    if (ref) {
      const details = await OtaBookingService.getOtaBookingDetails(ref);
      if (!details) {
        return NextResponse.json({ success: false, error: `OTA reservation '${ref}' not found.` }, { status: 404 });
      }
      return NextResponse.json({ success: true, ...details });
    }

    // 5. Default: List all OTA bookings + configured platforms + settlement summary
    await Promise.all([repo.ensureBookingsLoaded(), repo.ensurePaymentsLoaded()]);
    const platforms = await OtaBookingService.listOtaPlatforms();

    const platformFilter = (searchParams.get('platform') || '').toLowerCase().trim();
    const settlementFilter = (searchParams.get('settlementStatus') || '').toLowerCase().trim();
    const search = (searchParams.get('search') || '').toLowerCase().trim();

    let reservations = repo.getBookings().filter(isOtaBookingRecord);

    if (platformFilter && platformFilter !== 'all') {
      reservations = reservations.filter(
        (b) => (b.ota_platform || b.booking_source || '').toLowerCase() === platformFilter
      );
    }
    if (settlementFilter && settlementFilter !== 'all') {
      reservations = reservations.filter(
        (b) => (b.ota_settlement_status || 'not_applicable').toLowerCase() === settlementFilter
      );
    }
    if (search) {
      reservations = reservations.filter(
        (b) =>
          b.booking_reference.toLowerCase().includes(search) ||
          (b.ota_voucher_id || '').toLowerCase().includes(search) ||
          b.guest_name.toLowerCase().includes(search) ||
          b.guest_phone.includes(search)
      );
    }

    const activeOtas = repo.getBookings().filter((b) => isOtaBookingRecord(b) && b.status !== 'cancelled');
    const prepaidBookings = activeOtas.filter(
      (b) => b.ota_payment_responsibility === 'prepaid_by_ota' || (b.payment_method === 'online' && b.payment_status === 'successful')
    );
    const pendingSettlements = prepaidBookings.filter(
      (b) => (b.ota_settlement_status || 'pending') === 'pending' || b.ota_settlement_status === 'partially_settled'
    );
    const settledBookings = prepaidBookings.filter((b) => b.ota_settlement_status === 'settled');

    return NextResponse.json({
      success: true,
      platforms,
      reservations,
      summary: {
        totalOtaBookings: activeOtas.length,
        prepaidCount: prepaidBookings.length,
        payAtHotelCount: activeOtas.length - prepaidBookings.length,
        pendingSettlementCount: pendingSettlements.length,
        pendingSettlementGross: pendingSettlements.reduce((s, b) => s + Number(b.total_amount || 0), 0),
        settledCount: settledBookings.length,
        settledNetAmount: settledBookings.reduce((s, b) => s + Number(b.ota_settlement_amount || 0), 0),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load OTA reservations.' },
      { status: 400 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Receptionist',
      'Accounts',
    ]);
    if (!auth.authorized || !auth.session) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized: Staff session required' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const action = body.action || 'create_ota_booking';

    if (action === 'update_platforms') {
      const updated = await OtaBookingService.updateOtaPlatforms(auth.session, body.platforms);
      return NextResponse.json({
        success: true,
        platforms: updated,
        message: 'OTA platform configuration updated successfully.',
      });
    }

    if (action === 'reconcile_settlement') {
      const result = await OtaBookingService.reconcileOtaSettlement(auth.session, body);
      return NextResponse.json({
        success: true,
        ...result,
        message: `OTA bank settlement reconciled for ${result.booking.booking_reference}.`,
      });
    }

    if (action === 'allocate_rooms') {
      const roomNumbers = Array.isArray(body.roomNumbers)
        ? body.roomNumbers
        : body.roomNumber
        ? [String(body.roomNumber)]
        : [];
      const booking = await OtaBookingService.allocateRoomInventory(auth.session, {
        bookingReference: body.bookingReference,
        roomNumbers,
      });
      return NextResponse.json({
        success: true,
        reservation: booking,
        booking,
        message: `Room(s) assigned cleanly to ${booking.booking_reference}.`,
      });
    }

    if (action === 'modify_booking') {
      const booking = await OtaBookingService.modifyOtaBooking(auth.session, body);
      return NextResponse.json({
        success: true,
        reservation: booking,
        booking,
        message: `OTA reservation ${booking.booking_reference} modified successfully.`,
      });
    }

    if (action === 'cancel_booking') {
      const booking = await OtaBookingService.cancelOtaBooking(auth.session, {
        bookingReference: body.bookingReference,
        reason: body.reason,
        markNoShow: Boolean(body.markNoShow),
      });
      return NextResponse.json({
        success: true,
        reservation: booking,
        booking,
        message: `OTA reservation ${booking.booking_reference} ${booking.status === 'no_show' ? 'marked No-Show' : 'cancelled'} and inventory released.`,
      });
    }

    // Default: Create OTA Booking (supports both simplified fields & backward-compatible payload names)
    const { reservation, isIdempotentReplay, payment } = await OtaBookingService.createOtaBooking(auth.session, {
      otaPlatform: body.otaPlatform || body.channelId || '',
      otaPlatformName: body.otaPlatformName || body.channelName,
      otaVoucherId: body.otaVoucherId || body.otaBookingReference || '',
      externalConfirmationNo: body.externalConfirmationNo,
      otaBookingDate: body.otaBookingDate,
      categoryId: body.categoryId || body.roomTypeId || '',
      roomsCount: Number(body.roomsCount || 1),
      assignedRoomNumber: body.assignedRoomNumber,
      assignedRoomNumbers: body.assignedRoomNumbers,
      rooms: Array.isArray(body.rooms) ? body.rooms : undefined,
      roomPreference: body.roomPreference,
      checkInDate: body.checkInDate,
      checkOutDate: body.checkOutDate,
      adultsCount: Number(body.adultsCount ?? body.numAdults ?? 2),
      childrenCount: Number(body.childrenCount ?? body.numChildren ?? 0),
      guestName: body.guestName || '',
      guestPhone: body.guestPhone || '',
      guestEmail: body.guestEmail,
      matchedGuestId: body.matchedGuestId,
      idProofType: body.idProofType,
      idProofNumber: body.idProofNumber,
      nationality: body.nationality,
      cityOfOrigin: body.cityOfOrigin,
      purposeOfVisit: body.purposeOfVisit,
      specialRequests: body.specialRequests,
      guestRemarks: body.guestRemarks,
      paymentResponsibility: body.paymentResponsibility || body.paymentCollectionType || 'prepaid_by_ota',
      otaPaymentReference: body.otaPaymentReference,
      currency: body.currency || 'INR',
      pricingMode: body.pricingMode,
      grossVoucherAmount: Number(body.grossVoucherAmount ?? body.totalAmountInr),
      taxAmount: body.taxAmount !== undefined ? Number(body.taxAmount) : undefined,
      taxSupplied: Boolean(body.taxSupplied),
      amountCollected: body.amountCollected !== undefined ? Number(body.amountCollected) : undefined,
      paymentMethod: body.paymentMethod,
      paymentReference: body.paymentReference,
      instantCheckIn: Boolean(body.instantCheckIn),
      idempotencyKey: body.idempotencyKey,
    });

    if (!isIdempotentReplay) {
      notifySuperAdmin({
        eventType: 'EVENT_NEW_BOOKING',
        payload: {
          guestName: reservation.guest_name,
          bookingReference: reservation.booking_reference,
          categoryName: reservation.category_name,
          totalAmount: reservation.total_amount,
          source: reservation.ota_platform_name || reservation.booking_source || 'OTA',
          staffName: auth.session.name,
        },
      });
    }

    return NextResponse.json({
      success: true,
      reservation,
      payment,
      isExisting: false,
      isIdempotentReplay,
      message: isIdempotentReplay
        ? `Idempotent replay: OTA booking #${reservation.booking_reference} already persisted.`
        : `OTA booking #${reservation.booking_reference} saved and room inventory blocked.`,
    });
  } catch (err: any) {
    if (err instanceof DuplicateOtaVoucherError) {
      return NextResponse.json(
        {
          success: false,
          duplicateVoucher: true,
          isExisting: true,
          error: err.message,
          existingReservation: err.existingReservation,
          reservation: err.existingReservation,
        },
        { status: 409 }
      );
    }

    const msg = String(err?.message || 'Failed to record OTA reservation');
    const isForbidden = msg.startsWith('Forbidden');
    const isConflict =
      msg.includes('Conflict') ||
      msg.includes('Insufficient') ||
      msg.includes('Unavailable') ||
      msg.includes('Duplicate') ||
      msg.includes('Overbooking') ||
      msg.includes('Cannot');

    return NextResponse.json(
      { success: false, error: msg },
      { status: isForbidden ? 403 : isConflict ? 409 : 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Receptionist',
      'Accounts',
    ]);
    if (!auth.authorized || !auth.session) {
      return NextResponse.json({ success: false, error: auth.error || 'Unauthorized' }, { status: 403 });
    }

    const body = await req.json();
    if (body.action === 'reconcile_settlement') {
      const result = await OtaBookingService.reconcileOtaSettlement(auth.session, body);
      return NextResponse.json({ success: true, ...result });
    }
    if (body.action === 'allocate_rooms') {
      const booking = await OtaBookingService.allocateRoomInventory(auth.session, body);
      return NextResponse.json({ success: true, reservation: booking, booking });
    }

    const booking = await OtaBookingService.modifyOtaBooking(auth.session, body);
    return NextResponse.json({
      success: true,
      reservation: booking,
      booking,
      message: `OTA reservation ${booking.booking_reference} updated.`,
    });
  } catch (err: any) {
    const msg = String(err?.message || 'Failed to update OTA reservation');
    const isForbidden = msg.startsWith('Forbidden');
    const isConflict = msg.includes('Conflict') || msg.includes('Unavailable') || msg.includes('Cannot');
    return NextResponse.json(
      { success: false, error: msg },
      { status: isForbidden ? 403 : isConflict ? 409 : 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
    if (!auth.authorized || !auth.session) {
      return NextResponse.json({ success: false, error: auth.error || 'Unauthorized' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const bookingReference = searchParams.get('bookingReference') || '';
    const reason = searchParams.get('reason') || 'Cancelled by Front Desk Manager';
    const markNoShow = searchParams.get('noShow') === '1';

    if (!bookingReference) {
      return NextResponse.json({ success: false, error: 'bookingReference is required.' }, { status: 400 });
    }

    const booking = await OtaBookingService.cancelOtaBooking(auth.session, {
      bookingReference,
      reason,
      markNoShow,
    });

    return NextResponse.json({
      success: true,
      reservation: booking,
      booking,
      message: `Reservation ${booking.booking_reference} ${markNoShow ? 'marked No-Show' : 'cancelled'} and room inventory released.`,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Cancellation failed' }, { status: 400 });
  }
}
