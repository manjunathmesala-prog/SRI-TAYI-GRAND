import { repo } from '@/lib/db/repository';
import { getISTTodayKey } from '@/lib/date-ist';
import { Booking, BookingStatus } from '@/types';

let bookingMutex = Promise.resolve();

function withBookingMutex<T>(fn: () => Promise<T>): Promise<T> {
  const current = bookingMutex;
  let release: () => void;
  bookingMutex = new Promise<void>((res) => {
    release = res;
  });
  return current.then(fn).finally(() => {
    release();
  });
}

/**
 * Validates and persists a staff-created booking alongside any upfront partial/full deposit ledger entry.
 * Shared between POST /api/admin/bookings and POST /api/admin/operations (case 'create_booking').
 */
export async function createAdminBookingWithDeposit(
  input: Record<string, any>,
  actorName: string
): Promise<Booking> {
  if (!input || !input.category_id || !input.guest_name || !input.guest_phone) {
    throw new Error('Missing required booking parameters.');
  }

  return withBookingMutex(async () => {
    await Promise.all([
      repo.ensureRoomsLoaded(),
      repo.ensureBookingsLoaded(),
      repo.ensurePaymentsLoaded(),
      repo.ensureCashbookLoaded(),
      repo.ensureGuestsLoaded(),
      repo.ensureMaintenanceLoaded(),
    ]);

    const validDate = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value;

    if (!validDate(input.check_in_date) || !validDate(input.check_out_date) || input.check_out_date <= input.check_in_date) {
      throw new Error('Valid check-in and later check-out dates are required.');
    }

    let resolvedRoomId = typeof input.assigned_room_id === 'string' ? input.assigned_room_id : undefined;
    let resolvedRoomNumber = typeof input.assigned_room_number === 'string' ? input.assigned_room_number : undefined;

    if (resolvedRoomId || resolvedRoomNumber) {
      const room = repo.getRooms().find((r) =>
        resolvedRoomId ? r.id === resolvedRoomId : r.room_number === String(resolvedRoomNumber)
      );
      if (!room || !room.is_active || (resolvedRoomNumber && room.room_number !== String(resolvedRoomNumber))) {
        throw new Error('Assigned room must be an existing active room.');
      }
      const conflict = repo.getBookings().some(
        (b) =>
          b.status !== 'cancelled' &&
          b.status !== 'checked_out' &&
          (b.assigned_room_id === room.id || b.assigned_room_number === room.room_number) &&
          b.check_in_date < input.check_out_date &&
          b.check_out_date > input.check_in_date
      );
      const today = getISTTodayKey();
      const currentStay = input.check_in_date <= today && input.check_out_date > today;
      if (conflict || (currentStay && (room.operational_status === 'occupied' || room.operational_status === 'reserved'))) {
        const err: any = new Error(`Conflict: Room ${room.room_number} is already booked or occupied.`);
        err.code = 'CONFLICT';
        throw err;
      }
      resolvedRoomId = room.id;
      resolvedRoomNumber = room.room_number;
    }

    const subtotalAmount = Number(input.subtotal_amount ?? input.room_charges_amount ?? input.total_amount ?? 0);
    const taxAmount = Number(input.tax_amount ?? 0);
    const additionalChargesAmount = Number(input.additional_charges_amount ?? 0);
    const totalAmount = Number(input.total_amount ?? subtotalAmount + taxAmount + additionalChargesAmount);
    const requestedInitialPaid = Math.max(0, Math.min(totalAmount, Number(input.paid_amount ?? 0) || 0));
    const hasUpfrontDeposit = requestedInitialPaid > 0 && input.ota_payment_responsibility !== 'prepaid_by_ota';
    const resolvedPayMethod = hasUpfrontDeposit
      ? input.payment_method === 'upi' || input.payment_method === 'card' || input.payment_method === 'online'
        ? input.payment_method
        : 'cash'
      : input.payment_method || 'cash';
    const resolvedPayStatus =
      input.ota_payment_responsibility === 'prepaid_by_ota'
        ? 'successful'
        : hasUpfrontDeposit
        ? requestedInitialPaid >= totalAmount && totalAmount > 0
          ? 'successful'
          : 'partial'
        : input.payment_status || 'pending';

    const sanitizedPayload: Omit<Booking, 'id' | 'created_at' | 'booking_reference'> = {
      guest_id: typeof input.guest_id === 'string' ? input.guest_id : '',
      guest_name: String(input.guest_name).trim(),
      guest_phone: String(input.guest_phone).trim(),
      guest_email: typeof input.guest_email === 'string' ? input.guest_email.trim() : '',
      check_in_date: String(input.check_in_date),
      check_out_date: String(input.check_out_date),
      category_id: String(input.category_id),
      category_name: typeof input.category_name === 'string' ? input.category_name : '',
      adults_count: Number(input.adults_count || 1),
      children_count: Number(input.children_count || 0),
      rooms_count: Math.max(1, Number(input.rooms_count || 1)),
      extra_persons_count: Number(input.extra_persons_count || 0),
      room_charges_amount: input.room_charges_amount !== undefined ? Number(input.room_charges_amount) : subtotalAmount,
      extra_person_charges_amount: input.extra_person_charges_amount !== undefined ? Number(input.extra_person_charges_amount) : 0,
      subtotal_amount: subtotalAmount,
      tax_amount: taxAmount,
      additional_charges_amount: additionalChargesAmount,
      total_amount: totalAmount,
      paid_amount: hasUpfrontDeposit ? 0 : requestedInitialPaid,
      payment_method: resolvedPayMethod,
      payment_status: resolvedPayStatus,
      status: (input.status as BookingStatus) || 'confirmed',
      booking_source: input.booking_source || 'front_desk',
      special_requests: typeof input.special_requests === 'string' ? input.special_requests : undefined,
      assigned_room_id: resolvedRoomId,
      assigned_room_number: resolvedRoomNumber,
      id_proof_type: typeof input.id_proof_type === 'string' ? input.id_proof_type : undefined,
      id_proof_number: typeof input.id_proof_number === 'string' ? input.id_proof_number : undefined,
    };

    const created = await repo.createBooking(sanitizedPayload, actorName);
    if (hasUpfrontDeposit) {
      await repo.recordPayment(
        {
          booking_reference: created.booking_reference,
          guest_name: created.guest_name,
          amount: requestedInitialPaid,
          currency: 'INR',
          payment_method: resolvedPayMethod,
          status: 'successful',
          paid_at: new Date().toISOString(),
        },
        actorName
      );
    }

    return repo.getBookingByReference(created.booking_reference) || created;
  });
}
