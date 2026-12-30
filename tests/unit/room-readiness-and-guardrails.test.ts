import { describe, expect, it } from 'vitest';
import {
  detectSuspiciousDiscountReason,
  getEffectiveRoomStateForDate,
  getNextIsoDate,
} from '@/lib/room-availability';
import type { Booking, MaintenanceTicket, PhysicalRoom } from '@/types';

const makeRoom = (overrides: Partial<PhysicalRoom> = {}): PhysicalRoom => ({
  id: 'rm-106',
  room_number: '106',
  category_id: 'cat-four-bed-02',
  category_name: 'Four Bed Room',
  floor_number: 1,
  operational_status: 'available',
  housekeeping_status: 'clean',
  is_active: true,
  ...overrides,
});

const makeBooking = (overrides: Partial<Booking> = {}): Booking => ({
  id: 'bk-1',
  booking_reference: 'TG-FD-20261229-2904',
  guest_id: 'g-1',
  guest_name: 'roja',
  guest_phone: '8971689808',
  guest_email: 'roja@guest.sritayigrand.com',
  category_id: 'cat-four-bed-02',
  category_name: 'Four Bed Room',
  assigned_room_id: 'rm-106',
  assigned_room_number: '106',
  assigned_room_numbers: ['106', '206'],
  rooms_count: 2,
  adults_count: 4,
  children_count: 0,
  check_in_date: '2026-12-30',
  check_out_date: '2026-12-31',
  subtotal_amount: 5600,
  tax_amount: 280,
  additional_charges_amount: 0,
  total_amount: 5880,
  paid_amount: 2000,
  status: 'confirmed',
  payment_status: 'partial',
  payment_method: 'cash',
  booking_source: 'front_desk_manual',
  created_at: '2026-12-29T06:58:17.142Z',
  ...overrides,
});

describe('getNextIsoDate', () => {
  it('advances YYYY-MM-DD cleanly across month and year boundaries', () => {
    expect(getNextIsoDate('2026-12-30')).toBe('2026-12-31');
    expect(getNextIsoDate('2026-12-31')).toBe('2027-01-01');
  });
});

describe('getEffectiveRoomStateForDate', () => {
  it('marks clean available room with no overlapping booking as walk-in sellable', () => {
    const state = getEffectiveRoomStateForDate(makeRoom(), {
      bookings: [],
      maintenanceTickets: [],
      dateKey: '2026-12-30',
    });

    expect(state.effectiveStatus).toBe('available');
    expect(state.isWalkInSellable).toBe(true);
    expect(state.isReservedToday).toBe(false);
  });

  it('marks clean available room reserved for today as reserved (NOT walk-in sellable)', () => {
    const roja = makeBooking();
    const state = getEffectiveRoomStateForDate(makeRoom(), {
      bookings: [roja],
      maintenanceTickets: [],
      dateKey: '2026-12-30',
    });

    expect(state.effectiveStatus).toBe('reserved');
    expect(state.isReservedToday).toBe(true);
    expect(state.isWalkInSellable).toBe(false);
    expect(state.reservationToday?.booking_reference).toBe('TG-FD-20261229-2904');
    expect(state.reservationToday?.guest_name).toBe('roja');
  });

  it('keeps clean room sellable today when confirmed booking is for a future date', () => {
    const future = makeBooking({
      booking_reference: 'TG-FD-20261223-4485',
      guest_name: 'SAI KIRAN',
      check_in_date: '2027-01-08',
      check_out_date: '2027-01-09',
    });
    const state = getEffectiveRoomStateForDate(makeRoom(), {
      bookings: [future],
      maintenanceTickets: [],
      dateKey: '2026-12-30',
    });

    expect(state.effectiveStatus).toBe('available');
    expect(state.isWalkInSellable).toBe(true);
    expect(state.isReservedToday).toBe(false);
  });

  it('flags overdue checked-in stays accurately', () => {
    const overdue = makeBooking({
      booking_reference: 'TG-FD-20261228-6259',
      status: 'checked_in',
      check_in_date: '2026-12-28',
      check_out_date: '2026-12-29',
    });
    const state = getEffectiveRoomStateForDate(makeRoom(), {
      bookings: [overdue],
      maintenanceTickets: [],
      dateKey: '2026-12-30',
    });

    expect(state.effectiveStatus).toBe('occupied');
    expect(state.isOverdueInHouse).toBe(true);
    expect(state.isWalkInSellable).toBe(false);
  });

  it('prioritizes blocking maintenance tickets over clean available rooms', () => {
    const ticket: MaintenanceTicket = {
      id: 'mnt-1',
      room_number: '106',
      issue_title: 'AC fault',
      description: 'Compressor fault',
      category: 'ac_hvac',
      priority: 'high',
      status: 'in_progress',
      room_blocked: true,
      estimated_cost: 0,
      reported_by: 'Hari',
      created_at: '2026-12-30T08:00:00Z',
    };
    const state = getEffectiveRoomStateForDate(makeRoom(), {
      bookings: [],
      maintenanceTickets: [ticket],
      dateKey: '2026-12-30',
    });

    expect(state.effectiveStatus).toBe('maintenance');
    expect(state.isMaintenanceBlocked).toBe(true);
    expect(state.isWalkInSellable).toBe(false);
  });

  it('does not mark clean room reserved for expired past-due confirmed booking', () => {
    const stale = makeBooking({
      check_in_date: '2026-12-26',
      check_out_date: '2026-12-27',
      status: 'confirmed',
    });
    const state = getEffectiveRoomStateForDate(makeRoom(), {
      bookings: [stale],
      maintenanceTickets: [],
      dateKey: '2026-12-30',
    });

    expect(state.effectiveStatus).toBe('available');
    expect(state.isReservedToday).toBe(false);
  });
});

describe('detectSuspiciousDiscountReason', () => {
  it('blocks advance / due amount entries inside Discount field', () => {
    expect(
      detectSuspiciousDiscountReason({ discountAmount: 3600, discountReason: 'due amt', baseTotal: 5600 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'advance_due' });

    expect(
      detectSuspiciousDiscountReason({ discountAmount: 2800, discountReason: 'adv', baseTotal: 2800 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'advance_due' });

    expect(
      detectSuspiciousDiscountReason({ discountAmount: 1000, discountReason: 'balance pending', baseTotal: 1800 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'advance_due' });
  });

  it('blocks OTA / aggregator names inside Discount field', () => {
    expect(
      detectSuspiciousDiscountReason({ discountAmount: 3600, discountReason: 'MMT', baseTotal: 3600 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'ota_channel' });

    expect(
      detectSuspiciousDiscountReason({ discountAmount: 1800, discountReason: 'booking.com', baseTotal: 1800 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'ota_channel' });

    expect(
      detectSuspiciousDiscountReason({ discountAmount: 1800, discountReason: 'ONLINE PAYMENT', baseTotal: 1800 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'ota_channel' });
  });

  it('requires confirmation on 100% complimentary discount waivers', () => {
    expect(
      detectSuspiciousDiscountReason({ discountAmount: 1800, discountReason: 'GM Courtesy', baseTotal: 1800 })
    ).toMatchObject({ suspicious: true, blocking: true, category: 'full_waiver' });
  });

  it('allows legitimate partial courtesy and corporate discounts', () => {
    expect(
      detectSuspiciousDiscountReason({ discountAmount: 300, discountReason: 'GM Courtesy', baseTotal: 1800 })
    ).toEqual({ suspicious: false, blocking: false });

    expect(
      detectSuspiciousDiscountReason({ discountAmount: 200, discountReason: 'Repeat corporate guest', baseTotal: 1800 })
    ).toEqual({ suspicious: false, blocking: false });
  });
});
