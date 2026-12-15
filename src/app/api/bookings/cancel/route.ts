import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { hasBookingAccessCookie } from '@/lib/guest-access';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rateCheck = checkRateLimit(`booking-cancel:${clientIp}`, 15, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: `Too many requests. Retry in ${rateCheck.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { bookingReference, guestPhone, guestEmail, reason } = body;

    if (!bookingReference) {
      return NextResponse.json(
        { success: false, error: 'Booking reference is required.' },
        { status: 400 }
      );
    }

    const booking = repo.getBookingByReference(bookingReference);
    if (!booking) {
      return NextResponse.json(
        { success: false, error: `Booking with reference ${bookingReference} was not found.` },
        { status: 404 }
      );
    }

    // BOLA/IDOR Defense: Verify requesting caller is authorized staff, holds signed guest cookie, or proves contact ownership
    const staffAuth = verifyStaffRole(req);
    const isStaff = staffAuth.authorized;
    const hasGuestCookie = hasBookingAccessCookie(req, booking.booking_reference);

    if (!isStaff && !hasGuestCookie) {
      const inputPhone = (guestPhone || '').replace(/\D/g, '');
      const recordPhone = (booking.guest_phone || '').replace(/\D/g, '');
      const phoneMatch =
        inputPhone.length >= 10 &&
        recordPhone.length >= 10 &&
        inputPhone.slice(-10) === recordPhone.slice(-10);

      const inputEmail = (guestEmail || '').trim().toLowerCase();
      const recordEmail = (booking.guest_email || '').trim().toLowerCase();
      const emailMatch = inputEmail.includes('@') && inputEmail === recordEmail;

      if (!phoneMatch && !emailMatch) {
        return NextResponse.json(
          {
            success: false,
            error: 'Verification required: Please provide the full 10-digit phone number or email address registered with this reservation to cancel.',
          },
          { status: 403 }
        );
      }
    }

    if (booking.status === 'cancelled') {
      return NextResponse.json(
        { success: false, error: `Booking ${bookingReference} is already cancelled.` },
        { status: 409 }
      );
    }

    if (booking.status === 'checked_in') {
      return NextResponse.json(
        { success: false, error: 'Cannot cancel reservation: Guest is currently checked-in. Please proceed to front desk for checkout.' },
        { status: 409 }
      );
    }

    if (booking.status === 'checked_out') {
      return NextResponse.json(
        { success: false, error: 'Cannot cancel reservation: Stay is already completed.' },
        { status: 409 }
      );
    }

    const actor = isStaff ? (staffAuth.session?.name || 'Authorized Staff') : 'Guest Self-Service';

    // Cancel booking via repository
    const updated = repo.updateBookingStatus(
      bookingReference,
      'cancelled',
      actor
    );

    // If physical rooms were assigned, release all of them back to available
    const roomsToRelease = (booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0)
      ? booking.assigned_room_numbers
      : (booking.assigned_room_id ? [booking.assigned_room_id] : (booking.assigned_room_number ? [booking.assigned_room_number] : []));

    for (const rmIdOrNum of roomsToRelease) {
      try {
        const rm = repo.getRooms().find((r) => r.id === rmIdOrNum || r.room_number === rmIdOrNum);
        if (rm) {
          repo.updateRoomStatus(
            rm.id,
            'available',
            'clean',
            `Reservation ${bookingReference} cancelled by ${actor}`
          );
        }
      } catch {}
    }

    // Record audit log
    try {
      repo.recordAuditLog({
        action: 'CANCEL_BOOKING',
        entityType: 'booking',
        entityId: booking.id,
        userId: staffAuth.session?.userId,
        userName: actor,
        userRole: staffAuth.session?.role || 'Guest',
        details: `Reservation ${bookingReference} cancelled. Reason: ${reason || 'Guest requested cancellation'}`,
        previousValue: booking.status,
        newValue: 'cancelled',
      });
    } catch {}

    const paidAmount = Number(booking.paid_amount || 0);
    const refundMessage =
      paidAmount > 0 && paidAmount < Number(booking.total_amount || 0)
        ? `Reservation ${bookingReference} has been successfully cancelled. Refundable advance paid (₹${paidAmount.toLocaleString('en-IN')}) will be processed per hotel cancellation policy.`
        : `Reservation ${bookingReference} has been successfully cancelled. Any eligible refund will be credited back per hotel cancellation policy.`;

    return NextResponse.json({
      success: true,
      booking: updated,
      paidAmount,
      refundEligibleAmount: paidAmount,
      message: refundMessage,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to cancel reservation.' },
      { status: 500 }
    );
  }
}
