import { Booking, MaintenanceTicket, PhysicalRoom } from '@/types';

export type RoomBlockReasonCode =
  | 'inactive'
  | 'maintenance'
  | 'occupied'
  | 'reserved'
  | 'dirty'
  | 'overlap';

export interface RoomBlockAssessment {
  blocked: boolean;
  selectable: boolean;
  reasonCode?: RoomBlockReasonCode;
  label?: string;
  detail?: string;
  blockingTicket?: MaintenanceTicket;
  overlappingBooking?: Booking;
}

/**
 * Returns the first unresolved maintenance ticket that blocks room occupancy.
 * Treats both UI statuses ('reported', 'in_progress') and DB legacy status ('open') as active.
 */
export function getActiveBlockingMaintenanceTicket(
  roomNumber?: string | null,
  maintenanceTickets?: MaintenanceTicket[] | null
): MaintenanceTicket | undefined {
  const normalizedRoom = String(roomNumber || '').trim();
  if (!normalizedRoom || !Array.isArray(maintenanceTickets)) return undefined;

  return maintenanceTickets.find(
    (t) =>
      String(t.room_number || '').trim() === normalizedRoom &&
      t.room_blocked === true &&
      t.status !== 'resolved' &&
      t.status !== 'cancelled'
  );
}

/**
 * True when a physical room is inactive, explicitly marked maintenance/out_of_service,
 * or backed by an active room-blocking maintenance work order.
 */
export function isRoomMaintenanceBlocked(
  room: Pick<PhysicalRoom, 'room_number' | 'operational_status' | 'is_active'>,
  maintenanceTickets?: MaintenanceTicket[] | null
): boolean {
  if (room.is_active === false) return true;
  if (room.operational_status === 'maintenance' || room.operational_status === 'out_of_service') {
    return true;
  }
  return Boolean(getActiveBlockingMaintenanceTicket(room.room_number, maintenanceTickets));
}

/**
 * Canonical predicate for immediately sellable clean inventory.
 * Guarantees maintenance-blocked rooms never appear in Ready/Clean room counters or pickers.
 */
export function isRoomCleanAndAvailable(
  room: Pick<PhysicalRoom, 'room_number' | 'operational_status' | 'housekeeping_status' | 'is_active'>,
  maintenanceTickets?: MaintenanceTicket[] | null
): boolean {
  if (room.is_active === false) return false;
  if (room.operational_status !== 'available') return false;
  if (room.housekeeping_status !== 'clean') return false;
  return !getActiveBlockingMaintenanceTicket(room.room_number, maintenanceTickets);
}

/**
 * Filters a room array down to clean, non-maintenance-blocked available rooms.
 */
export function filterSelectableCleanRooms(
  rooms: PhysicalRoom[],
  maintenanceTickets?: MaintenanceTicket[] | null
): PhysicalRoom[] {
  return rooms.filter((r) => isRoomCleanAndAvailable(r, maintenanceTickets));
}

export function doesBookingMatchRoom(
  booking: Booking,
  room: Pick<PhysicalRoom, 'id' | 'supabase_id' | 'room_number'>
): boolean {
  if (
    booking.assigned_room_id === room.id ||
    (room.supabase_id && booking.assigned_room_id === room.supabase_id) ||
    booking.assigned_room_number === room.room_number ||
    (Array.isArray(booking.assigned_room_numbers) && booking.assigned_room_numbers.includes(room.room_number))
  ) {
    return true;
  }
  if (Array.isArray(booking.booking_rooms)) {
    return booking.booking_rooms.some(
      (br) =>
        br.status !== 'checked_out' &&
        br.status !== 'cancelled' &&
        (br.room_number === room.room_number ||
          br.room_id === room.id ||
          (room.supabase_id && br.room_id === room.supabase_id))
    );
  }
  return false;
}

/**
 * Evaluates whether a room is blocked or selectable across Walk-In Desk, Tape Chart,
 * Bookings Room Assignment, Check-In, and Room Transfer screens.
 */
export function getRoomBlockReason(
  room: PhysicalRoom,
  options: {
    maintenanceTickets?: MaintenanceTicket[] | null;
    bookings?: Booking[] | null;
    checkInDate?: string;
    checkOutDate?: string;
    isFutureStay?: boolean;
    requireClean?: boolean;
    ignoreBookingRef?: string;
  } = {}
): RoomBlockAssessment {
  const {
    maintenanceTickets,
    bookings,
    checkInDate,
    checkOutDate,
    isFutureStay = false,
    requireClean = true,
    ignoreBookingRef,
  } = options;

  if (room.is_active === false) {
    return {
      blocked: true,
      selectable: false,
      reasonCode: 'inactive',
      label: 'Inactive',
      detail: `Room ${room.room_number} is inactive in inventory.`,
    };
  }

  const blockingTicket = getActiveBlockingMaintenanceTicket(room.room_number, maintenanceTickets);
  if (
    room.operational_status === 'maintenance' ||
    room.operational_status === 'out_of_service' ||
    blockingTicket
  ) {
    const ticketDetail = blockingTicket?.issue_title
      ? `${blockingTicket.issue_title}`
      : 'Room is marked under maintenance / out of service.';
    return {
      blocked: true,
      selectable: false,
      reasonCode: 'maintenance',
      label: 'Maintenance (OOO)',
      detail: `Room ${room.room_number} is blocked for maintenance: ${ticketDetail}`,
      blockingTicket,
    };
  }

  if (checkInDate && checkOutDate && Array.isArray(bookings)) {
    const overlap = bookings.find((b) => {
      if (b.status === 'cancelled' || b.status === 'checked_out' || b.status === 'no_show') return false;
      if (ignoreBookingRef && b.booking_reference.toLowerCase() === ignoreBookingRef.toLowerCase()) {
        return false;
      }
      if (!doesBookingMatchRoom(b, room)) return false;
      return b.check_in_date.slice(0, 10) < checkOutDate && b.check_out_date.slice(0, 10) > checkInDate;
    });
    if (overlap) {
      return {
        blocked: true,
        selectable: false,
        reasonCode: 'overlap',
        label: `Booked (${overlap.booking_reference})`,
        detail: `Room ${room.room_number} overlaps with ${overlap.guest_name || 'guest'} (${overlap.booking_reference}, ${overlap.check_in_date.slice(0, 10)} to ${overlap.check_out_date.slice(0, 10)}).`,
        overlappingBooking: overlap,
      };
    }
  }

  if (!isFutureStay && room.operational_status === 'occupied') {
    if (!ignoreBookingRef || room.current_booking_ref?.toLowerCase() !== ignoreBookingRef.toLowerCase()) {
      return {
        blocked: true,
        selectable: false,
        reasonCode: 'occupied',
        label: 'Occupied',
        detail: `Room ${room.room_number} is currently occupied${room.current_guest_name ? ` by ${room.current_guest_name}` : ''}.`,
      };
    }
  }

  if (!isFutureStay && room.operational_status === 'reserved') {
    if (!ignoreBookingRef || (room.current_booking_ref && room.current_booking_ref.toLowerCase() !== ignoreBookingRef.toLowerCase())) {
      return {
        blocked: true,
        selectable: false,
        reasonCode: 'reserved',
        label: 'Reserved',
        detail: `Room ${room.room_number} is reserved today${room.current_booking_ref ? ` for ${room.current_booking_ref}` : ''}.`,
      };
    }
  }

  if (!isFutureStay && requireClean && room.housekeeping_status !== 'clean') {
    return {
      blocked: false,
      selectable: false,
      reasonCode: 'dirty',
      label: room.housekeeping_status === 'in_progress' ? 'Cleaning' : 'Dirty',
      detail: `Room ${room.room_number} is currently ${room.housekeeping_status.replace(/_/g, ' ')} — mark Clean in Housekeeping first or select an available clean room.`,
    };
  }

  return {
    blocked: false,
    selectable: true,
  };
}
