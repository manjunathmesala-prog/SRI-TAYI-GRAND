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

export type EffectiveRoomStatus =
  | 'maintenance'
  | 'occupied'
  | 'reserved'
  | 'cleaning'
  | 'available';

export interface EffectiveRoomState {
  effectiveStatus: EffectiveRoomStatus;
  isMaintenanceBlocked: boolean;
  isOccupied: boolean;
  isReservedToday: boolean;
  isClean: boolean;
  isWalkInSellable: boolean;
  isOverdueInHouse: boolean;
  activeStay?: Booking;
  reservationToday?: Booking;
  blockingTicket?: MaintenanceTicket;
}

export function getNextIsoDate(dateKey: string): string {
  const clean = String(dateKey || '').slice(0, 10);
  const dt = new Date(`${clean}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return clean;
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

/**
 * Finds the active in-house (checked_in / partially_checked_in / partially_checked_out)
 * booking currently occupying a physical room.
 */
export function getActiveStayForRoom(
  room: Pick<PhysicalRoom, 'id' | 'supabase_id' | 'room_number'>,
  bookings?: Booking[] | null
): Booking | undefined {
  if (!Array.isArray(bookings)) return undefined;
  return bookings.find((b) => {
    if (
      b.status !== 'checked_in' &&
      b.status !== 'partially_checked_in' &&
      b.status !== 'partially_checked_out'
    ) {
      return false;
    }
    if (Array.isArray(b.booking_rooms) && b.booking_rooms.length > 0) {
      return b.booking_rooms.some(
        (br) =>
          br.status !== 'cancelled' &&
          br.status !== 'checked_out' &&
          (br.status === 'checked_in' || b.status === 'checked_in') &&
          (br.room_number === room.room_number ||
            br.room_id === room.id ||
            (room.supabase_id && br.room_id === room.supabase_id))
      );
    }
    return doesBookingMatchRoom(b, room);
  });
}

/**
 * Finds an active reservation (confirmed / pending / partially_checked_in) holding
 * a specific physical room across [dateKey, nextDateKey).
 */
export function getActiveReservationForRoomOnDate(
  room: Pick<PhysicalRoom, 'id' | 'supabase_id' | 'room_number'>,
  bookings?: Booking[] | null,
  dateKey?: string
): Booking | undefined {
  if (!Array.isArray(bookings) || !dateKey) return undefined;
  const cleanDate = dateKey.slice(0, 10);
  const nextDate = getNextIsoDate(cleanDate);

  return bookings.find((b) => {
    if (b.status !== 'confirmed' && b.status !== 'pending' && b.status !== 'partially_checked_in') {
      return false;
    }
    const ci = String(b.check_in_date || '').slice(0, 10);
    const co = String(b.check_out_date || '').slice(0, 10);
    if (!ci || !co || !(ci < nextDate && co > cleanDate)) {
      return false;
    }
    if (Array.isArray(b.booking_rooms) && b.booking_rooms.length > 0) {
      return b.booking_rooms.some(
        (br) =>
          br.status !== 'cancelled' &&
          br.status !== 'checked_out' &&
          br.status !== 'checked_in' &&
          (br.room_number === room.room_number ||
            br.room_id === room.id ||
            (room.supabase_id && br.room_id === room.supabase_id))
      );
    }
    return doesBookingMatchRoom(b, room);
  });
}

/**
 * Canonical room state resolver shared across Housekeeping, Dashboard, Front Desk,
 * Room Board, and API responses. Prevents reserved rooms from ever appearing as
 * "Clean & Ready for Walk-Ins".
 */
export function getEffectiveRoomStateForDate(
  room: PhysicalRoom,
  options: {
    bookings?: Booking[] | null;
    maintenanceTickets?: MaintenanceTicket[] | null;
    dateKey: string;
  }
): EffectiveRoomState {
  const { bookings, maintenanceTickets, dateKey } = options;
  const cleanDate = dateKey.slice(0, 10);
  const blockingTicket = getActiveBlockingMaintenanceTicket(room.room_number, maintenanceTickets);
  const isMaintenanceBlocked =
    room.is_active === false ||
    room.operational_status === 'maintenance' ||
    room.operational_status === 'out_of_service' ||
    Boolean(blockingTicket);

  const activeStay = getActiveStayForRoom(room, bookings);
  const reservationToday = getActiveReservationForRoomOnDate(room, bookings, cleanDate);
  const isOccupied = room.operational_status === 'occupied' || Boolean(activeStay);
  const isReservedToday = !isOccupied && (room.operational_status === 'reserved' || Boolean(reservationToday));
  const isClean = room.housekeeping_status === 'clean' || room.housekeeping_status === 'inspected';
  const isOverdueInHouse = Boolean(
    activeStay && String(activeStay.check_out_date || '').slice(0, 10) < cleanDate
  );

  let effectiveStatus: EffectiveRoomStatus;
  if (isMaintenanceBlocked) {
    effectiveStatus = 'maintenance';
  } else if (isOccupied) {
    effectiveStatus = 'occupied';
  } else if (isReservedToday) {
    effectiveStatus = 'reserved';
  } else if (room.operational_status === 'cleaning' || !isClean) {
    effectiveStatus = 'cleaning';
  } else {
    effectiveStatus = 'available';
  }

  return {
    effectiveStatus,
    isMaintenanceBlocked,
    isOccupied,
    isReservedToday,
    isClean,
    isWalkInSellable: effectiveStatus === 'available' && isClean,
    isOverdueInHouse,
    activeStay,
    reservationToday,
    blockingTicket,
  };
}

export type DiscountGuardrailCategory = 'advance_due' | 'ota_channel' | 'full_waiver';

export interface DiscountGuardrailResult {
  suspicious: boolean;
  blocking: boolean;
  category?: DiscountGuardrailCategory;
  title?: string;
  message?: string;
  actionLabel?: string;
}

const ADVANCE_OR_DUE_DISCOUNT_REGEX =
  /\b(adv|advance|due|bal|balance|pend|pending|part|partial|remain|remaining|deposit|token|installment|pay\s*later|check[\s-]?in\s*bal)\b/i;

const OTA_OR_ONLINE_DISCOUNT_REGEX =
  /\b(mmt|makemytrip|make\s*my\s*trip|booking\.?com|goibibo|agoda|oyo|expedia|cleartrip|yatra|easemytrip|tripadvisor|airbnb|ota|prepaid\s*(via|by)\s*ota|online\s*payment)\b/i;

/**
 * Guards against front-desk misuse of the Discount field for:
 *  - Partial advance / pending balance ("adv", "due amt", "balance")
 *  - OTA / prepaid aggregator bookings ("MMT", "booking.com", "ONLINE PAYMENT")
 *  - Unconfirmed 100% complimentary waivers (total becomes ₹0)
 */
export function detectSuspiciousDiscountReason(params: {
  discountAmount?: number;
  discountReason?: string | null;
  baseTotal?: number;
}): DiscountGuardrailResult {
  const amt = Number(params.discountAmount || 0);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { suspicious: false, blocking: false };
  }

  const reason = String(params.discountReason || '').trim();
  const baseTotal = Number(params.baseTotal || 0);

  if (reason && ADVANCE_OR_DUE_DISCOUNT_REGEX.test(reason)) {
    return {
      suspicious: true,
      blocking: true,
      category: 'advance_due',
      title: 'Do Not Use Discount for Advance or Due Amounts',
      message: `Discount reason "${reason}" indicates an advance or pending balance. Entering it as a discount hides the money due and marks the invoice fully paid. Clear the discount and enter the collected cash/UPI in "Amount Collected Now" (Partial Advance) instead.`,
      actionLabel: 'Clear Discount & Use Partial Advance',
    };
  }

  if (reason && OTA_OR_ONLINE_DISCOUNT_REGEX.test(reason)) {
    return {
      suspicious: true,
      blocking: true,
      category: 'ota_channel',
      title: 'Use OTA Booking Mode Instead of Discount',
      message: `Discount reason "${reason}" refers to an OTA / online payment. Applying a discount zeroes out revenue and GST reporting. Switch to the "OTA Booking" button at the top and choose Prepaid via OTA or Pay at Hotel.`,
      actionLabel: 'Switch to OTA Booking Mode',
    };
  }

  if (baseTotal > 0 && amt >= baseTotal) {
    return {
      suspicious: true,
      blocking: true,
      category: 'full_waiver',
      title: '100% Discount Waiver (₹0 Bill)',
      message: `This discount (₹${amt.toLocaleString('en-IN')}) reduces the entire stay (₹${baseTotal.toLocaleString('en-IN')}) to ₹0. If this is genuinely a complimentary stay, tick the confirmation checkbox below with a valid manager reason.`,
    };
  }

  return { suspicious: false, blocking: false };
}
