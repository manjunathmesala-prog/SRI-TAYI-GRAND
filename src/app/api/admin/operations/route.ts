import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { notifySuperAdmin } from '@/lib/notifications/engine';
import { verifyStaffRole } from '@/lib/auth';
import { BookingStatus, HousekeepingStatus, OperationalStatus, PaymentMethod, PaymentPurpose } from '@/types';
import { resolvePaymentPurpose } from '@/lib/walk-in-ota-helpers';
import { syncBookingToSupabase } from '@/lib/db/supabase-sync';
import { getISTTodayKey } from '@/lib/date-ist';
import { detectSuspiciousDiscountReason } from '@/lib/room-availability';
import { OtaBookingService, DuplicateOtaVoucherError } from '@/lib/services/ota-booking-service';
import { recordAdminFolioPayment } from '@/lib/services/admin-payment-service';
import { createAdminBookingWithDeposit } from '@/lib/services/admin-booking-service';
import { updateRoomOperationalState } from '@/lib/services/room-status-service';

function classifyWalkInErrorStatus(err: unknown): number {
  const code = String((err as { code?: unknown })?.code || '');
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

  // Fatal / infrastructure SQL errors (relation missing, connection loss, syntax/type bugs) -> 500
  if (code.startsWith('42') || code.startsWith('08') || code.startsWith('5')) {
    return 500;
  }

  // Domain booking/inventory/duplicate/room-block conflicts -> 409
  if (
    code === '23P01' ||
    code === '23505' ||
    msg.includes('overbooking') ||
    msg.includes('conflict') ||
    msg.includes('occupied') ||
    msg.includes('maintenance') ||
    msg.includes('out of service') ||
    msg.includes('already booked') ||
    msg.includes('already exists') ||
    msg.includes('duplicate') ||
    msg.includes('insufficient') ||
    msg.includes('capacity exceeded') ||
    msg.includes('cannot assign') ||
    msg.includes('already reserved') ||
    msg.includes('already checked')
  ) {
    return 409;
  }

  // Missing physical room or booking record -> 404
  if (msg.includes('does not exist') || msg.includes('not found')) {
    return 404;
  }

  // Validation / constraint input errors -> 400
  if (
    code === '23514' ||
    code === '22001' ||
    code === '23503' ||
    msg.includes('required') ||
    msg.includes('must be') ||
    msg.includes('invalid')
  ) {
    return 400;
  }

  return 500;
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Accounts',
      'Receptionist',
      'Housekeeping',
    ]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error || 'Unauthorized: Staff session required' }, { status: 403 });
    }

    await repo.ensureAllLoaded();
    const fullState = repo.getFullState();
    const callerRole = auth.session?.role || 'Front Desk';

    let scopedState = fullState;
    if (callerRole === 'Housekeeping') {
      scopedState = {
        ...fullState,
        bookings: [],
        payments: [],
        expenses: [],
        dailyClosings: [],
        cashShifts: [],
        cashTransactions: [],
        cashBalance: {
          activeShift: null,
          currentBalance: 0,
          openingFloat: 0,
          totalCashIn: 0,
          totalCashOut: 0,
        },
        rfidCards: [],
        rfidDevices: [],
        rfidEvents: [],
        otaChannels: [],
        channelSyncLogs: [],
        pricingRules: [],
        glAccounts: [],
        journalEntries: [],
        auditLogs: [],
        stayExtensions: [],
        settings: {
          ...fullState.settings,
          night_audit_config: undefined,
        },
      };
    } else if (callerRole === 'Front Desk' || callerRole === 'Receptionist') {
      scopedState = {
        ...fullState,
        expenses: [],
        dailyClosings: [],
        otaChannels: [],
        channelSyncLogs: [],
        pricingRules: [],
        glAccounts: [],
        journalEntries: [],
        auditLogs: [],
        settings: {
          ...fullState.settings,
          night_audit_config: undefined,
        },
      };
    } else if (callerRole !== 'Super Admin') {
      scopedState = {
        ...fullState,
        auditLogs: [],
      };
    }

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      ...scopedState,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch authoritative state' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body.action;

    if (!action) {
      return NextResponse.json({ success: false, error: 'Missing required field: action' }, { status: 400 });
    }

    // Role-based access validation
    switch (action) {
      case 'check_in': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        await Promise.all([
          repo.ensureBookingsLoaded(),
          repo.ensurePaymentsLoaded(),
          repo.ensureCashbookLoaded(),
          repo.ensureRoomsLoaded(),
        ]);

        const { bookingReference, roomId, roomNumber, issueRfid } = body;
        const booking = repo.getBookingByReference(bookingReference);
        if (!booking) {
          return NextResponse.json({ success: false, error: `Booking ${bookingReference} not found` }, { status: 404 });
        }

        // Stale Data Guard: Validate current booking state
        if (booking.status === 'checked_in') {
          return NextResponse.json(
            { success: false, error: `Booking ${bookingReference} is already checked in.` },
            { status: 409 }
          );
        }
        if (booking.status === 'checked_out') {
          return NextResponse.json(
            { success: false, error: `Cannot check in: Booking ${bookingReference} has already checked out.` },
            { status: 409 }
          );
        }
        if (booking.status === 'cancelled') {
          return NextResponse.json(
            { success: false, error: `Cannot check in: Booking ${bookingReference} was cancelled.` },
            { status: 409 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk';
        const effectiveIdNumber = String(body.idProofNumber || booking.id_proof_number || '').trim();
        const effectiveIdType = String(body.idProofType || booking.id_proof_type || '').trim();
        if (!effectiveIdNumber) {
          return NextResponse.json(
            { success: false, error: 'Guest Government ID Number is mandatory per Indian statutory check-in regulations.' },
            { status: 400 }
          );
        }

        const requestedRoomNums: string[] | null = Array.isArray(body.roomNumbers)
          ? body.roomNumbers.map((s: any) => String(s || '').trim()).filter(Boolean)
          : Array.isArray(body.room_numbers)
          ? body.room_numbers.map((s: any) => String(s || '').trim()).filter(Boolean)
          : null;

        // Pre-validate check-in payment collection before any room/status mutation (atomic 400 guard)
        let pendingCheckInPayment: {
          amount: number;
          method: PaymentMethod;
          paymentPurpose: PaymentPurpose;
          reference?: string;
        } | null = null;
        if (body.collectPayment && Number(body.paymentAmount) > 0) {
          const isPrepaidOta = booking.ota_payment_responsibility === 'prepaid_by_ota';
          const effectivePaidBefore = repo.calculateBookingPaidAmount(booking.booking_reference);
          const authoritativePaid = Math.max(Number(booking.paid_amount || 0), effectivePaidBefore);
          const outstanding = Math.max(0, Number(booking.total_amount || 0) - authoritativePaid);

          if (isPrepaidOta && outstanding <= 0) {
            return NextResponse.json(
              { success: false, error: 'Room tariff is already PREPAID VIA OTA. Cannot collect duplicate room tariff at Check-In.' },
              { status: 400 }
            );
          }

          const requestedAmt = Number(body.paymentAmount);
          const collectedAmt = Math.min(requestedAmt, outstanding > 0 ? outstanding : requestedAmt);
          pendingCheckInPayment = {
            amount: collectedAmt,
            method: (body.paymentMethod as PaymentMethod) || 'cash',
            paymentPurpose: resolvePaymentPurpose({
              amount: collectedAmt,
              bookingTotal: Number(booking.total_amount || 0),
              previouslyPaid: authoritativePaid,
            }),
            reference:
              typeof body.paymentReference === 'string' && body.paymentReference.trim()
                ? body.paymentReference.trim()
                : undefined,
          };
        }

        // Assign unassigned rooms (supports both single and multi-room reservations arriving without rooms)
        const targetSingleIdentifier = roomId || roomNumber || booking.assigned_room_id;
        if (requestedRoomNums && requestedRoomNums.length > 0) {
          const alreadyAllAssigned = requestedRoomNums.every(
            (rn) =>
              booking.assigned_room_number === rn ||
              (Array.isArray(booking.assigned_room_numbers) && booking.assigned_room_numbers.includes(rn))
          );
          if (!alreadyAllAssigned || !booking.assigned_room_id) {
            try {
              await repo.assignRoomsToBooking(requestedRoomNums, booking.booking_reference, booking.guest_name, staffName);
            } catch (assignErr: any) {
              return NextResponse.json({ success: false, error: assignErr.message }, { status: 409 });
            }
          }
        } else if (targetSingleIdentifier && !booking.assigned_room_id) {
          try {
            await repo.assignRoomToBooking(targetSingleIdentifier, booking.booking_reference, booking.guest_name, staffName);
          } catch (assignErr: any) {
            return NextResponse.json({ success: false, error: assignErr.message }, { status: 409 });
          }
        }

        // Support partial check-in if roomNumbers is specified as an array
        let updatedBooking: any;
        if (requestedRoomNums && requestedRoomNums.length > 0) {
          updatedBooking = await repo.checkInSpecificRooms(bookingReference, requestedRoomNums, staffName);
        } else {
          updatedBooking = await repo.updateBookingStatus(bookingReference, 'checked_in', undefined, staffName);
        }

        // Update statutory guest registration fields & sync back to Guest Directory
        if (updatedBooking) {
          if (effectiveIdType) updatedBooking.id_proof_type = effectiveIdType;
          if (effectiveIdNumber) updatedBooking.id_proof_number = effectiveIdNumber;
          if (body.nationality) updatedBooking.nationality = body.nationality;
          if (body.cityOfOrigin) updatedBooking.city_of_origin = body.cityOfOrigin;
          if (body.purposeOfVisit) updatedBooking.purpose_of_visit = body.purposeOfVisit;

          repo.upsertGuestRecord({
            guestId: updatedBooking.guest_id,
            fullName: updatedBooking.guest_name,
            phone: updatedBooking.guest_phone,
            email: updatedBooking.guest_email,
            idProofType: updatedBooking.id_proof_type,
            idProofNumber: updatedBooking.id_proof_number,
            nationality: updatedBooking.nationality,
            cityOfOrigin: updatedBooking.city_of_origin,
            purposeOfVisit: updatedBooking.purpose_of_visit,
            incrementStays: false,
          });
        }

        // Record check-in balance payment if pre-validated above
        if (pendingCheckInPayment && updatedBooking) {
          await repo.recordPayment(
            {
              booking_reference: updatedBooking.booking_reference,
              guest_name: updatedBooking.guest_name,
              amount: pendingCheckInPayment.amount,
              payment_method: pendingCheckInPayment.method,
              payment_purpose: pendingCheckInPayment.paymentPurpose,
              payment_reference: pendingCheckInPayment.reference,
              currency: 'INR',
              status: 'successful',
              paid_at: new Date().toISOString(),
            },
            staffName
          );
          updatedBooking = repo.getBookingByReference(updatedBooking.booking_reference) || updatedBooking;
        }

        // Record RFID metadata cleanly if caller supplied already-encoded card UID (physical hardware encoding happens once via /api/rfid/bridge)
        let issuedCard = null;
        if (updatedBooking?.assigned_room_number && (body.cardUid || body.card_uid)) {
          const checkOutDateStr = updatedBooking.check_out_date || new Date(Date.now() + 86400000).toISOString().split('T')[0];
          const expiryIso = new Date(`${checkOutDateStr}T11:00:00+05:30`).toISOString();
          const suppliedUid = String(body.cardUid || body.card_uid).trim();
          issuedCard = repo.issueRFIDCard(
            updatedBooking.assigned_room_number,
            updatedBooking.booking_reference,
            updatedBooking.guest_name,
            staffName,
            expiryIso,
            suppliedUid
          );
          updatedBooking.keycard_issued_at = new Date().toISOString();
          updatedBooking.keycard_uid = issuedCard.card_uid;
        }

        if (updatedBooking) {
          updatedBooking.paid_amount = booking.paid_amount;
          updatedBooking.payment_status = booking.payment_status;
          await syncBookingToSupabase(updatedBooking);
        }

        notifySuperAdmin({
          eventType: 'EVENT_CHECK_IN',
          payload: {
            guestName: booking.guest_name,
            roomNumber: updatedBooking?.assigned_room_number || targetSingleIdentifier || 'Room',
            bookingReference: booking.booking_reference,
            checkInTime: new Date().toISOString(),
            staffName,
          },
        });

        return NextResponse.json({
          success: true,
          message: `Guest ${booking.guest_name} successfully checked in.`,
          booking: updatedBooking,
          card: issuedCard,
          cashShiftOpen: Boolean(repo.getActiveCashShift()),
        });
      }

      case 'check_out': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        await Promise.all([
          repo.ensureBookingsLoaded(),
          repo.ensurePaymentsLoaded(),
          repo.ensureCashbookLoaded(),
          repo.ensureRoomsLoaded(),
        ]);

        const { bookingReference, additionalCharges, chargeDescription, settlementMethod, settlementAmount, settlementRef } = body;
        const booking = repo.getBookingByReference(bookingReference);
        if (!booking) {
          return NextResponse.json({ success: false, error: `Booking ${bookingReference} not found` }, { status: 404 });
        }

        // Stale Data Guard: Check-out requires active in-house stay
        if (booking.status === 'checked_out') {
          return NextResponse.json(
            { success: false, error: `Booking ${bookingReference} has already checked out.` },
            { status: 409 }
          );
        }
        if (
          booking.status !== 'checked_in' &&
          booking.status !== 'partially_checked_in' &&
          booking.status !== 'partially_checked_out'
        ) {
          return NextResponse.json(
            { success: false, error: `Cannot check out: Booking ${bookingReference} is not checked in (current status: ${booking.status}).` },
            { status: 409 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk';
        const extraAmt = additionalCharges ? Math.max(0, Math.round(Number(additionalCharges) * 100) / 100) : 0;

        // Pre-validate settlement collection amount BEFORE mutating folio charges or booking state
        const authoritativePaidBefore = Math.max(
          Number(booking.paid_amount || 0),
          repo.calculateBookingPaidAmount(booking.booking_reference)
        );
        const projectedTotal = Math.round(((Number(booking.total_amount || 0)) + extraAmt) * 100) / 100;
        const projectedBalance = Math.max(0, Math.round((projectedTotal - authoritativePaidBefore) * 100) / 100);

        const hasExplicitSettlement =
          settlementAmount !== undefined && settlementAmount !== null && String(settlementAmount).trim() !== '';
        let amountToCollect = projectedBalance;
        if (hasExplicitSettlement) {
          const parsedSettlement = Number(settlementAmount);
          if (!Number.isFinite(parsedSettlement) || parsedSettlement < 0) {
            return NextResponse.json(
              { success: false, error: 'Settlement amount must be a valid non-negative number.' },
              { status: 400 }
            );
          }
          if (parsedSettlement > projectedBalance + 0.01) {
            return NextResponse.json(
              {
                success: false,
                error: `Settlement collection amount (₹${parsedSettlement.toLocaleString('en-IN')}) cannot exceed Net Balance Due (₹${projectedBalance.toLocaleString('en-IN')}).`,
              },
              { status: 400 }
            );
          }
          amountToCollect = Math.min(projectedBalance, Math.round(parsedSettlement * 100) / 100);
        }

        // Add incidental charges if specified (recorded in FolioCharges + Additional Charges so folio & invoice match)
        if (extraAmt > 0) {
          await repo.addFolioCharge({
            booking_id: booking.id,
            booking_reference: booking.booking_reference,
            category: 'room_service',
            description: String(chargeDescription || '').trim() || 'Extra Services / Incidentals',
            amount: extraAmt,
            tax_rate: 0,
            tax_amount: 0,
            total_amount: extraAmt,
            posted_by: staffName,
          });
          booking.internal_notes = `${booking.internal_notes || ''}\nIncidental Charge: ₹${extraAmt} (${chargeDescription || 'Extra Services'})`.trim();
        }

        // Refresh authoritative paid amount & pending balance after incidental posting
        booking.paid_amount = Math.max(
          Number(booking.paid_amount || 0),
          repo.calculateBookingPaidAmount(booking.booking_reference)
        );
        const pendingBalance = Math.max(
          0,
          Math.round((Number(booking.total_amount || 0) - Number(booking.paid_amount || 0)) * 100) / 100
        );
        const finalCollectAmount = Math.min(pendingBalance, amountToCollect);
        const cleanRef = typeof settlementRef === 'string' && settlementRef.trim() ? settlementRef.trim() : '';

        let settlementPayment = null;
        if (finalCollectAmount > 0) {
          const checkoutPayPurpose =
            authoritativePaidBefore > 0.01 || finalCollectAmount < pendingBalance - 0.01
              ? 'balance'
              : 'full';
          const uniqueManualRef = cleanRef
            ? `${cleanRef.replace(/\s+/g, '-').slice(0, 32)}-${Date.now().toString().slice(-4)}-${Math.floor(100 + Math.random() * 900)}`
            : undefined;
          settlementPayment = await repo.recordPayment(
            {
              booking_reference: booking.booking_reference,
              guest_name: booking.guest_name,
              amount: finalCollectAmount,
              currency: 'INR',
              payment_method: (settlementMethod as PaymentMethod) || 'cash',
              payment_purpose: checkoutPayPurpose,
              ...(uniqueManualRef ? { payment_reference: uniqueManualRef } : {}),
              status: 'successful',
              paid_at: new Date().toISOString(),
            },
            staffName
          );
        }

        // Reconcile paid_amount & payment_status accurately (especially for partial or ₹0 deferred checkout)
        booking.paid_amount = Math.max(
          Number(booking.paid_amount || 0),
          repo.calculateBookingPaidAmount(booking.booking_reference)
        );
        const remainingAfterCheckout = Math.max(
          0,
          Math.round((Number(booking.total_amount || 0) - Number(booking.paid_amount || 0)) * 100) / 100
        );
        if (remainingAfterCheckout <= 0 && Number(booking.total_amount || 0) > 0) {
          booking.payment_status = 'successful';
        } else if (booking.paid_amount > 0) {
          booking.payment_status = 'partial';
        } else if (booking.ota_payment_responsibility === 'pay_at_hotel' || booking.payment_method === 'pay_at_hotel') {
          booking.payment_status = 'pay_at_hotel';
        } else {
          booking.payment_status = 'pending';
        }

        if (remainingAfterCheckout > 0) {
          booking.internal_notes = `${booking.internal_notes || ''}\n[Checkout Settlement] Collected ₹${finalCollectAmount} via ${(settlementMethod || 'cash').toUpperCase()} at check-out; Pending Balance Due: ₹${remainingAfterCheckout}${cleanRef ? ` (Ref: ${cleanRef})` : ''}`.trim();
        } else if (cleanRef && finalCollectAmount > 0) {
          booking.internal_notes = `${booking.internal_notes || ''}\n[Checkout Settlement] Collected ₹${finalCollectAmount} via ${(settlementMethod || 'cash').toUpperCase()} (Ref: ${cleanRef})`.trim();
        }

        // Support partial checkout if roomNumbers is specified as an array
        const requestedCheckoutRooms = Array.isArray(body.roomNumbers)
          ? body.roomNumbers
          : Array.isArray(body.room_numbers)
          ? body.room_numbers
          : null;

        let updatedBooking: any;
        if (requestedCheckoutRooms && requestedCheckoutRooms.length > 0) {
          updatedBooking = await repo.checkOutSpecificRooms(bookingReference, requestedCheckoutRooms, staffName);
        } else {
          // Physical keycard deactivation runs on Reception client via authenticated /api/rfid/bridge
          // Update status to checked_out and mark room dirty
          updatedBooking = await repo.updateBookingStatus(bookingReference, 'checked_out', undefined, staffName);
        }

        if (updatedBooking) {
          updatedBooking.paid_amount = booking.paid_amount;
          updatedBooking.payment_status = booking.payment_status;
          await syncBookingToSupabase(updatedBooking);
        }

        notifySuperAdmin({
          eventType: 'EVENT_CHECK_OUT',
          payload: {
            guestName: booking.guest_name,
            roomNumber: booking.assigned_room_number || 'Room',
            bookingReference: booking.booking_reference,
            checkOutTime: new Date().toISOString(),
            balanceStatus: remainingAfterCheckout > 0 ? 'pending' : 'settled',
            outstandingAmount: remainingAfterCheckout,
            staffName,
          },
        });

        return NextResponse.json({
          success: true,
          message:
            remainingAfterCheckout > 0
              ? `Guest ${booking.guest_name} checked out (₹${finalCollectAmount.toLocaleString('en-IN')} collected, ₹${remainingAfterCheckout.toLocaleString('en-IN')} balance pending).`
              : `Guest ${booking.guest_name} successfully checked out. Room scheduled for housekeeping turnover.`,
          booking: updatedBooking,
          settlementPayment,
          collectedAmount: finalCollectAmount,
          remainingBalance: remainingAfterCheckout,
        });
      }

      case 'cancel_checkout': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { bookingReference } = body;
        if (!bookingReference) {
          return NextResponse.json({ success: false, error: 'bookingReference is required' }, { status: 400 });
        }

        const booking = repo.getBookingByReference(bookingReference);
        if (!booking) {
          return NextResponse.json({ success: false, error: `Booking ${bookingReference} not found` }, { status: 404 });
        }

        if (booking.status !== 'checked_out') {
          return NextResponse.json(
            { success: false, error: `Cannot cancel checkout: Booking ${bookingReference} is not checked out (current status: ${booking.status}).` },
            { status: 409 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk';
        const updatedBooking = await repo.cancelCheckout(bookingReference, staffName);

        if (updatedBooking) {
          updatedBooking.paid_amount = booking.paid_amount;
          updatedBooking.payment_status = booking.payment_status;
          await syncBookingToSupabase(updatedBooking);
        }

        notifySuperAdmin({
          eventType: 'EVENT_CHECK_IN',
          payload: {
            guestName: updatedBooking.guest_name,
            roomNumber: updatedBooking.assigned_room_number || 'Room',
            bookingReference: updatedBooking.booking_reference,
            checkInTime: new Date().toISOString(),
            staffName,
          },
        });

        return NextResponse.json({
          success: true,
          message: `Checkout cancelled. Stay ${bookingReference} restored to In-House status.`,
          booking: updatedBooking,
        });
      }

      case 'assign_room': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { roomId, roomNumbers, bookingReference, guestName } = body;
        const multiRoomList = Array.isArray(roomNumbers)
          ? roomNumbers.map((s: any) => String(s || '').trim()).filter(Boolean)
          : [];
        if ((!roomId && multiRoomList.length === 0) || !bookingReference) {
          return NextResponse.json(
            { success: false, error: 'roomId (or roomNumbers) and bookingReference are required' },
            { status: 400 }
          );
        }

        const booking = repo.getBookingByReference(bookingReference);
        if (!booking) {
          return NextResponse.json({ success: false, error: `Booking ${bookingReference} not found` }, { status: 404 });
        }
        if (booking.status === 'checked_out') {
          return NextResponse.json(
            { success: false, error: `Cannot assign room: Booking ${bookingReference} has already checked out.` },
            { status: 409 }
          );
        }
        if (booking.status === 'cancelled') {
          return NextResponse.json(
            { success: false, error: `Cannot assign room: Booking ${bookingReference} was cancelled.` },
            { status: 409 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk';
        try {
          if (multiRoomList.length > 0) {
            const assignedRooms = await repo.assignRoomsToBooking(
              multiRoomList,
              bookingReference,
              guestName || booking.guest_name || 'Guest',
              staffName
            );
            const updated = repo.getBookingByReference(bookingReference);
            return NextResponse.json({
              success: true,
              message: `Room(s) ${assignedRooms.map((r) => r.room_number).join(', ')} assigned to booking ${bookingReference}.`,
              room: assignedRooms[0],
              rooms: assignedRooms,
              booking: updated,
            });
          }

          const room = await repo.assignRoomToBooking(roomId, bookingReference, guestName || booking.guest_name || 'Guest', staffName);
          const updated = repo.getBookingByReference(bookingReference);
          return NextResponse.json({
            success: true,
            message: `Room ${room.room_number} assigned to booking ${bookingReference}.`,
            room,
            booking: updated,
          });
        } catch (conflictErr: any) {
          return NextResponse.json({ success: false, error: conflictErr.message }, { status: 409 });
        }
      }

      case 'add_extra_room': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { bookingReference, roomId, roomNumber, categoryId } = body;
        if (!bookingReference) {
          return NextResponse.json(
            { success: false, error: 'bookingReference is required' },
            { status: 400 }
          );
        }
        if (!roomId && !roomNumber && !categoryId) {
          return NextResponse.json(
            { success: false, error: 'roomId, roomNumber, or categoryId is required to add an extra room' },
            { status: 400 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk Duty Officer';
        try {
          const result = await repo.addExtraRoomToBooking({
            bookingReference,
            roomId,
            roomNumber,
            categoryId,
            actor: staffName,
          });

          return NextResponse.json({
            success: true,
            message: `Extra Room #${result.extraRoom.room_number} added to booking ${bookingReference}.`,
            newRoomsCount: result.booking.rooms_count,
            ...result,
          });
        } catch (err: any) {
          const isConflict =
            err?.message?.toLowerCase().includes('already booked') ||
            err?.message?.toLowerCase().includes('conflict') ||
            err?.message?.toLowerCase().includes('occupied') ||
            err?.message?.toLowerCase().includes('already assigned');
          return NextResponse.json(
            { success: false, error: err.message || 'Failed to add extra room' },
            { status: isConflict ? 409 : 400 }
          );
        }
      }

      case 'remove_room': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { bookingReference, roomNumber } = body;
        if (!bookingReference || !roomNumber) {
          return NextResponse.json(
            { success: false, error: 'bookingReference and roomNumber are required to remove a room' },
            { status: 400 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk Duty Officer';
        try {
          const result = await repo.removeRoomFromBooking({
            bookingReference,
            roomNumber,
            actor: staffName,
          });

          return NextResponse.json({
            success: true,
            message: `Room #${roomNumber} removed from booking ${bookingReference}.`,
            ...result,
          });
        } catch (err: any) {
          return NextResponse.json(
            { success: false, error: err.message || 'Failed to remove room' },
            { status: 400 }
          );
        }
      }

      case 'change_room':
      case 'transfer_room': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const {
          bookingReference,
          toRoomIdOrNumber,
          toRoomNumber,
          toRoomId,
          reasonCategory = 'other_technical',
          reasonNotes = 'Guest requested room change',
          createMaintenanceTicket = true,
          oldRoomAction,
        } = body;

        const targetRoom = toRoomIdOrNumber || toRoomNumber || toRoomId;

        if (!bookingReference || !targetRoom) {
          return NextResponse.json(
            { success: false, error: 'bookingReference and toRoomIdOrNumber are required' },
            { status: 400 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk Staff';

        try {
          const result = await repo.transferBookingRoom({
            bookingReference,
            toRoomIdOrNumber: targetRoom,
            reasonCategory,
            reasonNotes,
            actor: staffName,
            createMaintenanceTicket,
            oldRoomAction,
          });

          notifySuperAdmin({
            eventType: 'EVENT_CHECK_IN',
            payload: { bookingReference, guestName: result.booking.guest_name, roomNumber: result.newRoom.room_number, categoryName: result.newRoom.category_name || 'Room', nights: 1, source: 'front_desk' },
            title: `Room Transfer: ${result.oldRoom.room_number} ➔ ${result.newRoom.room_number}`,
            message: `Guest ${result.booking.guest_name} (${bookingReference}) transferred from Room ${result.oldRoom.room_number} to Room ${result.newRoom.room_number}. Reason: ${reasonNotes}`,
            metadata: {
              bookingReference,
              guestName: result.booking.guest_name,
              fromRoom: result.oldRoom.room_number,
              toRoom: result.newRoom.room_number,
              reasonCategory,
              reasonNotes,
              staffName,
              maintenanceTicketId: result.maintenanceTicket?.id,
            },
          });

          return NextResponse.json({
            success: true,
            message: `Guest ${result.booking.guest_name} successfully transferred from Room ${result.oldRoom.room_number} to Room ${result.newRoom.room_number}.`,
            ...result,
          });
        } catch (transferErr: any) {
          return NextResponse.json({ success: false, error: transferErr.message || 'Room transfer failed' }, { status: 400 });
        }
      }

      case 'check_extension_availability': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { bookingReference, newCheckOutDate, targetRoomNumber } = body;
        if (!bookingReference || !newCheckOutDate) {
          return NextResponse.json(
            { success: false, error: 'bookingReference and newCheckOutDate are required' },
            { status: 400 }
          );
        }

        try {
          const availResult = repo.checkStayExtensionAvailability({
            bookingReference,
            newCheckOutDate,
            targetRoomNumber,
          });
          return NextResponse.json({ success: true, ...availResult });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message || 'Availability check failed' }, { status: 400 });
        }
      }

      case 'extend_stay': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const {
          bookingReference,
          newCheckOutDate,
          additionalNights,
          dailyRoomCharge,
          taxRate,
          pricingMode,
          paidNow,
          paymentMethod,
          reason,
          targetRoomNumber,
          idempotencyKey,
        } = body;

        if (!bookingReference || !newCheckOutDate) {
          return NextResponse.json(
            { success: false, error: 'bookingReference and newCheckOutDate are required' },
            { status: 400 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Front Desk Staff';

        try {
          const result = await repo.extendStay({
            bookingReference,
            newCheckOutDate,
            additionalNights,
            dailyRoomCharge,
            taxRate,
            pricingMode,
            paidNow,
            paymentMethod,
            actor: staffName,
            idempotencyKey,
            reason,
            targetRoomNumber,
          });

          notifySuperAdmin({
            eventType: 'EVENT_CHECK_IN',
            payload: {
              bookingReference,
              guestName: result.booking.guest_name,
              roomNumber: result.extension.room_number,
              nights: result.extension.additional_nights,
              source: 'front_desk_extension',
            },
            title: `Stay Extended: Room ${result.extension.room_number} (${bookingReference})`,
            message: `Guest ${result.booking.guest_name} stay extended by ${result.extension.additional_nights} night(s) to ${result.extension.new_checkout_date}. Total: ₹${result.extension.total_extension_charge}. Paid: ₹${result.extension.paid_now}.`,
            metadata: {
              bookingReference,
              guestName: result.booking.guest_name,
              roomNumber: result.extension.room_number,
              previousCheckout: result.extension.previous_checkout_date,
              newCheckout: result.extension.new_checkout_date,
              additionalNights: result.extension.additional_nights,
              totalCharge: result.extension.total_extension_charge,
              paidNow: result.extension.paid_now,
              paymentMethod: result.extension.payment_method,
              staffName,
            },
          });

          return NextResponse.json({
            ...result,
            message: `Stay successfully extended for ${result.booking.guest_name} to ${result.extension.new_checkout_date}.`,
          });
        } catch (extErr: any) {
          return NextResponse.json({ success: false, error: extErr.message || 'Stay extension failed' }, { status: 400 });
        }
      }

      case 'housekeeping': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Housekeeping', 'Front Desk']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const result = await updateRoomOperationalState({
          roomIdentifier: body.roomId || body.room_id || body.roomNumber || body.room_number,
          operationalStatus: body.operationalStatus || body.operational_status,
          housekeepingStatus: body.housekeepingStatus || body.housekeeping_status,
          notes: body.notes,
          actorName: auth.session?.name || body.staffName || 'Housekeeping',
          requireHousekeepingStatus: true,
        });

        if (!result.ok) {
          return NextResponse.json({ success: false, error: result.error }, { status: result.status });
        }

        return NextResponse.json({
          success: true,
          message: `Room ${result.room.room_number} housekeeping updated to ${result.room.housekeeping_status}.`,
          room: result.room,
        });
      }

      case 'booking_status': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { bookingReference, status, notes } = body;
        if (!bookingReference || !status) {
          return NextResponse.json(
            { success: false, error: 'bookingReference and status are required' },
            { status: 400 }
          );
        }

        const validBookingStatuses: BookingStatus[] = ['pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled'];
        if (!validBookingStatuses.includes(status as BookingStatus)) {
          return NextResponse.json(
            { success: false, error: `Invalid booking status: '${status}'. Allowed: ${validBookingStatuses.join(', ')}` },
            { status: 400 }
          );
        }

        const staffName = auth.session?.name || body.staffName || 'Staff';
        const updated = await repo.updateBookingStatus(bookingReference, status as BookingStatus, notes, staffName);
        if (!updated) {
          return NextResponse.json({ success: false, error: 'Booking reference not found' }, { status: 404 });
        }

        return NextResponse.json({
          success: true,
          message: `Booking ${bookingReference} status updated to ${status}.`,
          booking: updated,
        });
      }

      case 'record_payment': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Accounts']);
        if (!auth.authorized) {
          return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
        }

        const { bookingReference, guestName, amount, paymentMethod, paymentReference } = body;
        const result = await recordAdminFolioPayment({
          bookingReference,
          guestName,
          amount: Number(amount),
          paymentMethod: paymentMethod as PaymentMethod,
          paymentReference,
          actor: auth.session?.name || body.staffName || 'Accounts',
          requireBookingExists: true,
        });

        if (!result.ok) {
          return NextResponse.json({ success: false, error: result.error }, { status: result.status });
        }

        const updatedBooking = repo.getBookingByReference(bookingReference);

        return NextResponse.json({
          success: true,
          message: `Payment of ₹${amount} recorded for ${bookingReference}.`,
          payment: result.payment,
          booking: updatedBooking,
        });
      }

      case 'create_booking': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized) {
          return NextResponse.json(
            { success: false, error: auth.error || 'Unauthorized' },
            { status: auth.session ? 403 : 401 }
          );
        }

        const { bookingData } = body;
        if (!bookingData || !bookingData.category_id || !bookingData.guest_name || !bookingData.guest_phone) {
          return NextResponse.json(
            { success: false, error: 'Missing required booking parameters' },
            { status: 400 }
          );
        }

        try {
          const actorName = auth.session?.name || 'Front Desk Staff';
          const finalBooking = await createAdminBookingWithDeposit(bookingData, actorName);
          return NextResponse.json({
            success: true,
            message: `Booking ${finalBooking.booking_reference} confirmed.`,
            booking: finalBooking,
          });
        } catch (overbookErr: any) {
          return NextResponse.json({ success: false, error: overbookErr.message }, { status: 409 });
        }
      }

      case 'statutory_walk_in': {
        const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
        if (!auth.authorized || !auth.session) {
          return NextResponse.json(
            { success: false, error: auth.error || 'Unauthorized: Staff session required' },
            { status: auth.session ? 403 : 401 }
          );
        }

        const {
          channelMode,
          otaPlatform,
          otaPlatformName,
          otaVoucherId,
          otaExternalConfirmationNo,
          otaPaymentResponsibility,
          otaPaymentReference,
          otaTotalAmount,
          guestName,
          guestPhone,
          guestEmail,
          nationality,
          cityOfOrigin,
          idProofType,
          idProofNumber,
          purposeOfVisit,
          categoryId,
          roomNumber,
          checkInDate,
          checkOutDate,
          adultsCount,
          childrenCount,
          baseTariff,
          isTariffOverridden,
          tariffOverrideReason,
          discountAmount,
          discountReason,
          addOnChargesAmount,
          paymentMethod,
          amountCollected,
          paymentReference,
          issueKeycard,
          cardUid,
          specialRequests,
        } = body;

        const staffName = auth.session.name || body.staffName || 'Front Desk Reception';
        const todayIST = getISTTodayKey();
        const resolvedCheckIn = checkInDate || todayIST;
        const resolvedCheckOut = checkOutDate || (() => {
          const d = new Date(`${resolvedCheckIn}T00:00:00Z`);
          d.setUTCDate(d.getUTCDate() + 1);
          return d.toISOString().split('T')[0];
        })();
        const isTodayStay = resolvedCheckIn <= todayIST && resolvedCheckOut > todayIST;
        const shouldCheckInNow = isTodayStay && body.instantCheckIn !== false;

        const hasRoomsList = Array.isArray(body.rooms) && body.rooms.length > 0;
        const primaryCat = categoryId || (hasRoomsList ? body.rooms[0]?.categoryId : '');
        const hasPhysicalRoom = Boolean(roomNumber) || (hasRoomsList && body.rooms.every((r: any) => Boolean(r?.roomNumber || r?.roomId)));

        if (!guestName || !guestPhone || !primaryCat) {
          return NextResponse.json(
            { success: false, error: 'Guest name, mobile number, and room category are required.' },
            { status: 400 }
          );
        }

        if (shouldCheckInNow && (!idProofType || !idProofNumber)) {
          return NextResponse.json(
            { success: false, error: 'Government ID type and number are strictly required for immediate check-in.' },
            { status: 400 }
          );
        }

        if (shouldCheckInNow && !hasPhysicalRoom) {
          return NextResponse.json(
            { success: false, error: 'Physical room selection is required for immediate check-in.' },
            { status: 400 }
          );
        }

        await Promise.all([
          repo.ensureRoomsLoaded(),
          repo.ensureBookingsLoaded(),
          repo.ensurePaymentsLoaded(),
          repo.ensureCashbookLoaded(),
          repo.ensureGuestsLoaded(),
          repo.ensureMaintenanceLoaded(),
        ]);

        // Unified OTA Booking path via Walk-In screen / modal
        if (channelMode === 'ota') {
          if (!otaPlatform) {
            return NextResponse.json({ success: false, error: 'Please select an OTA platform.' }, { status: 400 });
          }
          const grossAmt = Number(otaTotalAmount ?? body.grossVoucherAmount ?? 0);
          if (!Number.isFinite(grossAmt) || grossAmt <= 0) {
            return NextResponse.json({ success: false, error: 'Valid OTA booking price (> ₹0) is required.' }, { status: 400 });
          }

          const otaResponsibility = otaPaymentResponsibility === 'pay_at_hotel' ? 'pay_at_hotel' : 'prepaid_by_ota';
          const effectiveMode = body.pricingMode === 'gst_exclusive' ? 'gst_exclusive' : 'gst_inclusive';
          const gstTaxCalc = effectiveMode === 'gst_inclusive'
            ? Math.round((grossAmt - Math.round((grossAmt * 100) / 105)) * 100) / 100
            : Math.round(grossAmt * 0.05 * 100) / 100;
          const totalGrossForOta = effectiveMode === 'gst_exclusive' ? Math.round((grossAmt + gstTaxCalc) * 100) / 100 : grossAmt;

          try {
            const otaRes = await OtaBookingService.createOtaBooking(auth.session, {
              otaPlatform,
              otaPlatformName,
              otaVoucherId: otaVoucherId || '',
              externalConfirmationNo: otaExternalConfirmationNo,
              categoryId: primaryCat,
              roomsCount: hasRoomsList ? body.rooms.length : 1,
              assignedRoomNumber: roomNumber || undefined,
              assignedRoomNumbers: hasRoomsList
                ? body.rooms.map((r: any) => String(r.roomNumber || '').trim()).filter(Boolean)
                : undefined,
              rooms: hasRoomsList ? body.rooms : undefined,
              checkInDate: resolvedCheckIn,
              checkOutDate: resolvedCheckOut,
              adultsCount: Number(adultsCount) || 2,
              childrenCount: Number(childrenCount) || 0,
              guestName,
              guestPhone,
              guestEmail,
              idProofType,
              idProofNumber,
              nationality,
              cityOfOrigin,
              purposeOfVisit: purposeOfVisit || 'Pilgrimage / Temple Darshan',
              specialRequests,
              paymentResponsibility: otaResponsibility,
              otaPaymentReference,
              pricingMode: effectiveMode,
              grossVoucherAmount: totalGrossForOta,
              taxAmount: gstTaxCalc,
              taxSupplied: true,
              amountCollected: otaResponsibility === 'pay_at_hotel' && amountCollected !== undefined ? Number(amountCollected) : 0,
              paymentMethod: otaResponsibility === 'pay_at_hotel' ? (paymentMethod || 'cash') : 'online',
              paymentReference,
              instantCheckIn: shouldCheckInNow,
              idempotencyKey: body.idempotencyKey,
            });

            const bk = otaRes.reservation;
            const assignedRoom = bk.assigned_room_number ? repo.getRoomById(bk.assigned_room_number) : undefined;
            const isCheckedIn = bk.status === 'checked_in';
            return NextResponse.json({
              success: true,
              message: isCheckedIn
                ? `OTA Walk-In (${bk.ota_platform_name || otaPlatform}) checked in to Room ${bk.assigned_room_number || 'Assigned'}.`
                : `OTA Advance reservation ${bk.booking_reference} (${bk.ota_platform_name || otaPlatform}) confirmed (${bk.check_in_date} to ${bk.check_out_date}).`,
              booking: bk,
              room: assignedRoom,
              payment: otaRes.payment,
            });
          } catch (otaErr: any) {
            if (otaErr instanceof DuplicateOtaVoucherError) {
              return NextResponse.json(
                {
                  success: false,
                  duplicateVoucher: true,
                  error: otaErr.message,
                  existingReservation: otaErr.existingReservation,
                },
                { status: 409 }
              );
            }
            return NextResponse.json(
              { success: false, error: otaErr.message || 'OTA booking registration failed' },
              { status: classifyWalkInErrorStatus(otaErr) }
            );
          }
        }

        if (isTariffOverridden && !tariffOverrideReason) {
          return NextResponse.json(
            { success: false, error: 'Manager justification note is required when tariff is overridden' },
            { status: 400 }
          );
        }

        const parsedDiscount = discountAmount !== undefined ? Number(discountAmount) : 0;
        if (Number.isFinite(parsedDiscount) && parsedDiscount > 0) {
          const stayNights = Math.max(
            1,
            Math.round(
              (new Date(`${resolvedCheckOut}T00:00:00Z`).getTime() -
                new Date(`${resolvedCheckIn}T00:00:00Z`).getTime()) /
                (1000 * 60 * 60 * 24)
            ) || 1
          );
          const roomCountForDiscount = hasRoomsList ? body.rooms.length : 1;
          const catObj = repo.getCategories().find((c) => c.id === primaryCat);
          const unitRate =
            hasRoomsList && body.rooms.every((r: any) => Number(r?.customRate) > 0)
              ? body.rooms.reduce((s: number, r: any) => s + Number(r.customRate), 0) / roomCountForDiscount
              : Number(baseTariff) > 0
              ? Number(baseTariff)
              : Number(catObj?.base_price_per_night || 1800);
          const estimatedBaseTotal = unitRate * roomCountForDiscount * stayNights + Math.max(0, Number(addOnChargesAmount || 0));
          const guardrail = detectSuspiciousDiscountReason({
            discountAmount: parsedDiscount,
            discountReason,
            baseTotal: estimatedBaseTotal,
          });
          if (guardrail.blocking && (guardrail.category !== 'full_waiver' || body.confirmFullDiscount !== true)) {
            return NextResponse.json(
              {
                success: false,
                code: `DISCOUNT_${(guardrail.category || 'BLOCKED').toUpperCase()}`,
                error: guardrail.message || 'Discount misused — please use Partial Advance or OTA Booking mode.',
              },
              { status: 400 }
            );
          }
        }

        try {
          const result = await repo.createFrontDeskWalkIn({
            guestName,
            guestPhone,
            guestEmail,
            nationality,
            cityOfOrigin,
            idProofType,
            idProofNumber,
            purposeOfVisit: purposeOfVisit || 'Pilgrimage / Temple Darshan',
            categoryId: primaryCat,
            roomNumber,
            rooms: body.rooms,
            checkInDate: resolvedCheckIn,
            checkOutDate: resolvedCheckOut,
            adultsCount: Number(adultsCount) || 2,
            childrenCount: Number(childrenCount) || 0,
            baseTariff: baseTariff !== undefined ? Number(baseTariff) : undefined,
            isTariffOverridden: Boolean(isTariffOverridden),
            tariffOverrideReason,
            discountAmount: discountAmount !== undefined ? Number(discountAmount) : undefined,
            discountReason,
            addOnChargesAmount: addOnChargesAmount !== undefined ? Number(addOnChargesAmount) : undefined,
            paymentMethod: paymentMethod || 'cash',
            pricingMode: body.pricingMode,
            amountCollected: amountCollected !== undefined ? Number(amountCollected) : undefined,
            paymentReference,
            issueKeycard: issueKeycard !== false,
            instantCheckIn: body.instantCheckIn,
            cardUid,
            specialRequests,
            staffName,
          });

          const isCheckedIn = result.booking.status === 'checked_in';
          const roomLabel = result.room?.room_number ? `Room ${result.room.room_number}` : 'Room Assign at Check-In';
          return NextResponse.json({
            success: true,
            message: isCheckedIn
              ? `Walk-in guest ${result.booking.guest_name} registered and checked into ${roomLabel}.`
              : `Advance reservation ${result.booking.booking_reference} confirmed for ${result.booking.guest_name} (${result.booking.check_in_date} to ${result.booking.check_out_date}, ${roomLabel}).`,
            ...result,
          });
        } catch (err: any) {
          return NextResponse.json(
            { success: false, error: err?.message || 'Walk-in registration failed' },
            { status: classifyWalkInErrorStatus(err) }
          );
        }
      }

      default:
        return NextResponse.json({ success: false, error: `Unrecognized action: ${action}` }, { status: 400 });
    }
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Internal operations error' },
      { status: 500 }
    );
  }
}
