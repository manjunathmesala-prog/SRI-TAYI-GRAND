import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Booking, RoomCategory, PhysicalRoom } from '@/types';

vi.mock('@/lib/db/operational-storage', () => ({
  loadPersistedData: vi.fn(async () => null),
  savePersistedData: vi.fn(async () => {}),
}));

vi.mock('@/lib/db/supabase-sync', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/supabase-sync')>('@/lib/db/supabase-sync');
  return {
    ...actual,
    getSupabasePgPool: vi.fn(() => null),
    syncBookingToSupabase: vi.fn(async () => {}),
    deleteBookingFromSupabase: vi.fn(async () => {}),
    syncPaymentToSupabase: vi.fn(async () => {}),
    syncCashShiftToSupabase: vi.fn(async () => {}),
    syncCashTransactionToSupabase: vi.fn(async () => {}),
    syncFolioChargeToSupabase: vi.fn(async () => {}),
    syncGuestToSupabase: vi.fn(async () => {}),
    syncRoomStatusToSupabase: vi.fn(async () => {}),
    loadBookingsFromSupabase: vi.fn(async () => null),
    loadPaymentsFromSupabase: vi.fn(async () => null),
    loadCashbookFromSupabase: vi.fn(async () => null),
    loadGuestsFromSupabase: vi.fn(async () => null),
  };
});

vi.mock('@/lib/db/supabase-rfid', () => ({
  syncCardToSupabase: vi.fn(async () => {}),
  syncEventToSupabase: vi.fn(async () => {}),
  deleteCardFromSupabase: vi.fn(async () => {}),
  loadCardsFromSupabase: vi.fn(async () => null),
  updateCardStatusInSupabase: vi.fn(async () => {}),
}));

import { repo } from '@/lib/db/repository';
import { NightAuditService } from '@/lib/services/night-audit-service';
import { POST as opsPost } from '@/app/api/admin/operations/route';
import { signSessionPayload } from '@/lib/auth';
import { getISTTodayKey } from '@/lib/date-ist';
import {
  computeGstBreakdown,
  getBookingBalanceBreakdown,
  formatBookingRoomLabel,
} from '@/lib/walk-in-ota-helpers';

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().split('T')[0];
}

function makeFrontDeskHeaders() {
  const token = signSessionPayload({
    userId: 'fd-test-001',
    name: 'Front Desk Test',
    email: 'frontdesk@sritayigrand.com',
    role: 'Front Desk',
    exp: Date.now() + 3600_000,
  });
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    Cookie: `stg_admin_session=${token}`,
    'x-admin-token': token,
  };
}

function makeManagerHeaders() {
  const token = signSessionPayload({
    userId: 'mgr-test-001',
    name: 'Hotel Manager Test',
    email: 'manager@sritayigrand.com',
    role: 'Hotel Manager',
    exp: Date.now() + 3600_000,
  });
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    Cookie: `stg_admin_session=${token}`,
    'x-admin-token': token,
  };
}

async function callOps(body: Record<string, unknown>, headers = makeFrontDeskHeaders()) {
  const req = new NextRequest('http://localhost/api/admin/operations', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const res = await opsPost(req);
  const json = await res.json();
  return { status: res.status, json };
}

function seedCleanPmsState() {
  const categories: RoomCategory[] = [
    {
      id: 'cat-double-03',
      name: 'Standard Double Room',
      slug: 'double-room',
      short_description: 'Double room',
      full_description: 'Standard Double Room at Sri Tayi Grand',
      base_price_per_night: 1800,
      max_occupancy: 4,
      max_adults: 2,
      max_children: 2,
      max_permitted_occupancy: 4,
      bed_type: 'Queen Bed',
      cover_image_url: '/images/double.jpg',
      amenities: ['WiFi', 'AC'],
      is_active: true,
    },
    {
      id: 'cat-suite-01',
      name: 'Executive Suite Room',
      slug: 'suite-room',
      short_description: 'Executive Suite',
      full_description: 'Executive Suite Room at Sri Tayi Grand',
      base_price_per_night: 2500,
      max_occupancy: 4,
      max_adults: 2,
      max_children: 2,
      max_permitted_occupancy: 4,
      bed_type: 'King Bed',
      cover_image_url: '/images/suite.jpg',
      amenities: ['WiFi', 'AC', 'Sofa'],
      is_active: true,
    },
  ];

  const rooms: PhysicalRoom[] = [
    {
      id: 'rm-101',
      room_number: '101',
      floor_number: 1,
      category_id: 'cat-double-03',
      category_name: 'Standard Double Room',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-102',
      room_number: '102',
      floor_number: 1,
      category_id: 'cat-double-03',
      category_name: 'Standard Double Room',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-103',
      room_number: '103',
      floor_number: 1,
      category_id: 'cat-double-03',
      category_name: 'Standard Double Room',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-201',
      room_number: '201',
      floor_number: 2,
      category_id: 'cat-suite-01',
      category_name: 'Executive Suite Room',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-202',
      room_number: '202',
      floor_number: 2,
      category_id: 'cat-suite-01',
      category_name: 'Executive Suite Room',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
  ];

  const r = repo as any;
  r.initialized = true;
  r.categories = categories;
  r.rooms = rooms;
  r.bookings = [];
  r.payments = [];
  r.cashShifts = [];
  r.cashTransactions = [];
  r.folioCharges = [];
  r.guests = [];
  r.auditLogs = [];
  r.maintenanceTickets = [];
  r.bookingsLoadedFromSupabase = true;
  r.roomsLoadedFromSupabase = true;
  r.categoriesLoadedFromSupabase = true;
  r.paymentsLoadedFromSupabase = true;
  r.cashbookLoadedFromSupabase = true;
  r.folioChargesLoadedFromSupabase = true;
  r.guestsLoadedFromSupabase = true;
  r.maintenanceLoadedFromSupabase = true;
}

describe('Unified OTA Walk-In, Unassigned Advance & Split Advance/Balance Settlement', () => {
  beforeEach(() => {
    seedCleanPmsState();
  });

  it('Test 1: Walk-In OTA prepaid_by_ota checks in with custom price, Rs.0 counter rows, and preserves OTA credit after incidental cash payment', async () => {
    const today = getISTTodayKey();
    const tomorrow = addDays(today, 1);

    const walkInRes = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'ota',
      otaPlatform: 'makemytrip',
      otaPlatformName: 'MakeMyTrip',
      otaVoucherId: 'MMT-WALKIN-9910',
      otaPaymentResponsibility: 'prepaid_by_ota',
      otaPaymentReference: 'MMT-VCC-9910',
      otaTotalAmount: 1900,
      pricingMode: 'gst_inclusive',
      guestName: 'Venkatesh Rao',
      guestPhone: '9848022334',
      nationality: 'Indian',
      cityOfOrigin: 'Tirupati',
      idProofType: 'Aadhaar Card',
      idProofNumber: '548219283847',
      purposeOfVisit: 'Pilgrimage / Temple Darshan',
      categoryId: 'cat-double-03',
      roomNumber: '101',
      rooms: [{ categoryId: 'cat-double-03', roomNumber: '101', customRate: 1900 }],
      checkInDate: today,
      checkOutDate: tomorrow,
      adultsCount: 2,
      childrenCount: 0,
      amountCollected: 0,
      instantCheckIn: true,
    });

    expect(walkInRes.status).toBe(200);
    expect(walkInRes.json.success).toBe(true);
    const booking: Booking = walkInRes.json.booking;
    expect(booking.booking_source).toBe('makemytrip');
    expect(booking.ota_voucher_id).toBe('MMT-WALKIN-9910');
    expect(booking.ota_payment_responsibility).toBe('prepaid_by_ota');
    expect(booking.status).toBe('checked_in');
    expect(booking.assigned_room_number).toBe('101');
    expect(booking.total_amount).toBe(1900);
    expect(booking.paid_amount).toBe(1900);
    expect(booking.payment_status).toBe('successful');

    // Strictly zero counter payment / cashbook rows for prepaid OTA stay
    expect(repo.getPayments().length).toBe(0);
    expect(repo.getCashTransactions().length).toBe(0);

    // Post Rs.200 + 5% GST (= Rs.210) incidental charge, then collect Rs.210 cash at desk
    await repo.addFolioCharge({
      booking_id: booking.id,
      booking_reference: booking.booking_reference,
      category: 'room_service',
      description: 'South Indian Breakfast Tray',
      amount: 200,
      tax_rate: 0.05,
      tax_amount: 10,
      total_amount: 210,
      posted_by: 'Front Desk',
    });

    const afterCharge = repo.getBookingByReference(booking.booking_reference)!;
    expect(afterCharge.total_amount).toBe(2110);
    expect(afterCharge.paid_amount).toBe(1900);
    expect(afterCharge.payment_status).toBe('partial');

    const incidentalPay = await callOps(
      {
        action: 'record_payment',
        bookingReference: booking.booking_reference,
        amount: 210,
        paymentMethod: 'cash',
        paymentReference: 'FD-INC-210',
      },
      makeManagerHeaders()
    );

    expect(incidentalPay.status).toBe(200);
    expect(incidentalPay.json.booking.paid_amount).toBe(2110);
    expect(incidentalPay.json.booking.payment_status).toBe('successful');
    expect(repo.getPayments().length).toBe(1);
    expect(repo.getPayments()[0].amount).toBe(210);
  });

  it('Test 2: Walk-In OTA pay_at_hotel (today GST-exclusive & future other_ota optional voucher) handles counter receipts properly', async () => {
    const today = getISTTodayKey();
    const tomorrow = addDays(today, 1);

    // Case A: Today check-in Pay at Hotel (Booking.com, Rs.2,000 + 5% GST = Rs.2,100)
    const walkInA = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'ota',
      otaPlatform: 'booking_com',
      otaPlatformName: 'Booking.com',
      otaVoucherId: 'BDC-WALK-301',
      otaPaymentResponsibility: 'pay_at_hotel',
      otaTotalAmount: 2000,
      pricingMode: 'gst_exclusive',
      guestName: 'Anitha Reddy',
      guestPhone: '9701234567',
      idProofType: 'Aadhaar Card',
      idProofNumber: '432187659012',
      categoryId: 'cat-double-03',
      roomNumber: '102',
      rooms: [{ categoryId: 'cat-double-03', roomNumber: '102', customRate: 2000 }],
      checkInDate: today,
      checkOutDate: tomorrow,
      paymentMethod: 'upi',
      amountCollected: 2100,
      paymentReference: 'UPI-UTR-445566',
      instantCheckIn: true,
    });

    expect(walkInA.status).toBe(200);
    const bookingA: Booking = walkInA.json.booking;
    expect(bookingA.ota_payment_responsibility).toBe('pay_at_hotel');
    expect(bookingA.total_amount).toBe(2100);
    expect(bookingA.paid_amount).toBe(2100);
    expect(bookingA.payment_status).toBe('successful');
    expect(bookingA.status).toBe('checked_in');
    expect(repo.getPayments().length).toBe(1);
    expect(repo.getPayments()[0].payment_method).toBe('upi');

    // Case B: Future other_ota without voucher ID, room number, or Govt ID, paying Rs.0 now (pay at check-in)
    const futureIn = addDays(today, 3);
    const futureOut = addDays(today, 4);

    const walkInB = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'ota',
      otaPlatform: 'other_ota',
      otaPlatformName: 'Local Temple Yatra Agent',
      otaVoucherId: '',
      otaPaymentResponsibility: 'pay_at_hotel',
      otaTotalAmount: 1600,
      pricingMode: 'gst_inclusive',
      guestName: 'Subbaiah Naidu',
      guestPhone: '9885511223',
      categoryId: 'cat-double-03',
      rooms: [{ categoryId: 'cat-double-03', customRate: 1600 }],
      checkInDate: futureIn,
      checkOutDate: futureOut,
      paymentMethod: 'cash',
      amountCollected: 0,
      instantCheckIn: false,
    });

    expect(walkInB.status).toBe(200);
    const bookingB: Booking = walkInB.json.booking;
    expect(bookingB.booking_source).toBe('other_ota');
    expect(bookingB.ota_platform_name).toBe('Local Temple Yatra Agent');
    expect(bookingB.ota_voucher_id).toMatch(/^OTA-/);
    expect(bookingB.assigned_room_number).toBeUndefined();
    expect(bookingB.status).toBe('confirmed');
    expect(bookingB.payment_status).toBe('pay_at_hotel');
    expect(bookingB.total_amount).toBe(1600);
    expect(bookingB.paid_amount).toBe(0);

    // Physical room inventory today stays completely clean & available
    expect(repo.getRoomById('103')?.operational_status).toBe('available');
    // Future category availability decrements due to unassigned hold (3 physical - 1 held = 2)
    expect(
      repo.getCategoryAvailabilityForDates({
        categoryId: 'cat-double-03',
        checkInDate: futureIn,
        checkOutDate: futureOut,
      }).availableCount
    ).toBe(2);
  });

  it('Test 3: Unassigned multi-room future reservation prevents overbooking, supports pre-arrival assign_room, and enforces Govt ID on check-in', async () => {
    const today = getISTTodayKey();
    const d3 = addDays(today, 3);
    const d4 = addDays(today, 4);

    // Book 2 rooms of Double Room for future dates WITHOUT room numbers and WITHOUT Govt ID
    const res = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'direct',
      guestName: 'Lakshmi Narayana',
      guestPhone: '9440125899',
      categoryId: 'cat-double-03',
      rooms: [
        { categoryId: 'cat-double-03', customRate: 1800 },
        { categoryId: 'cat-double-03', customRate: 1800 },
      ],
      checkInDate: d3,
      checkOutDate: d4,
      adultsCount: 4,
      paymentMethod: 'cash',
      pricingMode: 'gst_inclusive',
      amountCollected: 0,
      instantCheckIn: false,
    });

    expect(res.status).toBe(200);
    const advanceBooking: Booking = res.json.booking;
    expect(advanceBooking.rooms_count).toBe(2);
    expect(advanceBooking.assigned_room_number).toBeUndefined();
    expect(advanceBooking.status).toBe('confirmed');
    expect(
      repo.getCategoryAvailabilityForDates({
        categoryId: 'cat-double-03',
        checkInDate: d3,
        checkOutDate: d4,
      }).availableCount
    ).toBe(1);

    // Attempting to hold 2 more rooms in the same category on overlapping future dates fails
    const overbook = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'direct',
      guestName: 'Overbook Tester',
      guestPhone: '9000000001',
      categoryId: 'cat-double-03',
      rooms: [
        { categoryId: 'cat-double-03', customRate: 1800 },
        { categoryId: 'cat-double-03', customRate: 1800 },
      ],
      checkInDate: d3,
      checkOutDate: d4,
      paymentMethod: 'cash',
      pricingMode: 'gst_inclusive',
      amountCollected: 0,
      instantCheckIn: false,
    });

    expect(overbook.status).toBe(409);

    // Pre-assign both rooms before check-in
    const assignRes = await callOps({
      action: 'assign_room',
      bookingReference: advanceBooking.booking_reference,
      guestName: advanceBooking.guest_name,
      roomId: '101',
      roomNumbers: ['101', '102'],
    });

    expect(assignRes.status).toBe(200);
    expect(assignRes.json.booking.assigned_room_numbers).toEqual(['101', '102']);
    // Today's room operational status must NOT flip to occupied before arrival
    expect(repo.getRoomById('101')?.operational_status).toBe('available');
    expect(repo.getRoomById('102')?.operational_status).toBe('available');

    // Check-in WITHOUT Govt ID must be blocked cleanly
    const missingIdCheckIn = await callOps({
      action: 'check_in',
      bookingReference: advanceBooking.booking_reference,
      roomNumbers: ['101', '102'],
    });
    expect(missingIdCheckIn.status).toBe(400);
    expect(missingIdCheckIn.json.error).toMatch(/government id/i);

    // Check-in WITH Govt ID succeeds and syncs Guest profile
    const checkInOk = await callOps({
      action: 'check_in',
      bookingReference: advanceBooking.booking_reference,
      roomNumbers: ['101', '102'],
      idProofType: 'Aadhaar Card',
      idProofNumber: '548299110022',
    });
    expect(checkInOk.status).toBe(200);
    expect(checkInOk.json.booking.status).toBe('checked_in');
    expect(repo.getRoomById('101')?.operational_status).toBe('occupied');
    expect(repo.getRoomById('102')?.operational_status).toBe('occupied');
    const savedGuest = repo.getGuests().find((g) => g.phone.includes('9440125899'));
    expect(savedGuest?.id_number).toBe('548299110022');
  });

  it('Test 4: Split Advance (Rs.1,000 of Rs.1,800) leaves partial GL 1040 receivable (Rs.800) and settles cleanly at Check-In (Rs.800) with Night Audit reconciliation', async () => {
    const today = getISTTodayKey();
    const d3 = addDays(today, 3);
    const d4 = addDays(today, 4);

    // Open active Cash Shift for cash advance collection
    repo.openCashShift(
      { cashierId: 'fd-shift-1', cashierName: 'Front Desk Lead', openingFloat: 2000 },
      'Front Desk Lead'
    );

    const advanceRes = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'direct',
      guestName: 'Srinivasulu Chetty',
      guestPhone: '9849055566',
      categoryId: 'cat-double-03',
      rooms: [{ categoryId: 'cat-double-03', customRate: 1800 }],
      checkInDate: d3,
      checkOutDate: d4,
      pricingMode: 'gst_inclusive',
      paymentMethod: 'cash',
      amountCollected: 1000,
      paymentReference: 'FD-ADV-1000',
      instantCheckIn: false,
    });

    expect(advanceRes.status).toBe(200);
    const bookingAfterAdv: Booking = advanceRes.json.booking;
    expect(bookingAfterAdv.total_amount).toBe(1800);
    expect(bookingAfterAdv.paid_amount).toBe(1000);
    expect(bookingAfterAdv.payment_status).toBe('partial');

    // Verify GL 1040 Receivable reflects Rs.800 remaining before check-in
    const glBefore = repo.getChartOfAccounts();
    const arLineBefore = glBefore.find((g) => g.code === '1040');
    expect(arLineBefore?.balance).toBe(800);
    expect(repo.getCashBalance().currentBalance).toBe(3000); // 2000 float + 1000 advance

    // On check-in day: assign Room #103, capture Aadhaar, and collect remaining Rs.800 via UPI
    const checkInRes = await callOps({
      action: 'check_in',
      bookingReference: bookingAfterAdv.booking_reference,
      roomNumber: '103',
      roomNumbers: ['103'],
      idProofType: 'Aadhaar Card',
      idProofNumber: '548219283847',
      collectPayment: true,
      paymentAmount: 800,
      paymentMethod: 'upi',
      paymentReference: 'UPI-ARRIVAL-800',
    });

    expect(checkInRes.status).toBe(200);
    expect(checkInRes.json.cashShiftOpen).toBe(true);
    const settledBooking: Booking = checkInRes.json.booking;
    expect(settledBooking.status).toBe('checked_in');
    expect(settledBooking.assigned_room_number).toBe('103');
    expect(settledBooking.paid_amount).toBe(1800);
    expect(settledBooking.payment_status).toBe('successful');

    const payments = repo.getPayments().filter((p) => p.booking_reference === settledBooking.booking_reference);
    expect(payments.length).toBe(2);
    expect(payments.map((p) => p.amount).sort((a, b) => a - b)).toEqual([800, 1000]);

    // Verify GL 1040 Receivable clears back to Rs.0 & Night Audit stays reconciled
    const glAfter = repo.getChartOfAccounts();
    const arLineAfter = glAfter.find((g) => g.code === '1040');
    expect(arLineAfter?.balance).toBe(0);

    const audit = await new NightAuditService().generateAuditData(today);
    expect(audit.reconciled).toBe(true);
    expect(audit.reconciliationWarnings).toEqual([]);
  });

  it('Test 5: Prepaid OTA check-in blocks accidental double room tariff collection, and shared UI helpers compute balances accurately', async () => {
    const today = getISTTodayKey();
    const d2 = addDays(today, 2);
    const d3 = addDays(today, 3);

    const otaCreate = await callOps({
      action: 'statutory_walk_in',
      channelMode: 'ota',
      otaPlatform: 'goibibo',
      otaPlatformName: 'Goibibo',
      otaVoucherId: 'GOI-PREPAID-777',
      otaPaymentResponsibility: 'prepaid_by_ota',
      otaTotalAmount: 2000,
      pricingMode: 'gst_inclusive',
      guestName: 'Padmavathi Devi',
      guestPhone: '9123456789',
      categoryId: 'cat-double-03',
      rooms: [{ categoryId: 'cat-double-03', customRate: 2000 }],
      checkInDate: d2,
      checkOutDate: d3,
      instantCheckIn: false,
    });
    expect(otaCreate.status).toBe(200);
    const otaBooking: Booking = otaCreate.json.booking;

    // Attempting to collect room tariff via check-in when booking is prepaid_by_ota is rejected cleanly (400)
    const blockedDoubleCollect = await callOps({
      action: 'check_in',
      bookingReference: otaBooking.booking_reference,
      roomNumber: '101',
      idProofType: 'Aadhaar Card',
      idProofNumber: '998877665544',
      collectPayment: true,
      paymentAmount: 2000,
      paymentMethod: 'cash',
    });

    expect(blockedDoubleCollect.status).toBe(400);
    expect(blockedDoubleCollect.json.error).toMatch(/prepaid via ota/i);
    expect(repo.getPayments().length).toBe(0);

    // Clean check-in without collectPayment succeeds cleanly
    const cleanCheckIn = await callOps({
      action: 'check_in',
      bookingReference: otaBooking.booking_reference,
      roomNumber: '101',
      idProofType: 'Aadhaar Card',
      idProofNumber: '998877665544',
    });
    expect(cleanCheckIn.status).toBe(200);
    expect(cleanCheckIn.json.booking.paid_amount).toBe(2000);
    expect(repo.getPayments().length).toBe(0);

    // Shared helpers validation
    expect(computeGstBreakdown(1800, 'gst_inclusive', 5)).toEqual({ taxable: 1714, tax: 86, total: 1800 });
    expect(computeGstBreakdown(2000, 'gst_exclusive', 5)).toEqual({ taxable: 2000, tax: 100, total: 2100 });
    expect(formatBookingRoomLabel(otaBooking)).toBe('Assign at Check-In');
    expect(
      getBookingBalanceBreakdown({
        ...otaBooking,
        total_amount: 1800,
        paid_amount: 1000,
        ota_payment_responsibility: undefined,
      })
    ).toMatchObject({
      total: 1800,
      paid: 1000,
      balanceDue: 800,
      isPartiallyPaid: true,
      isSettled: false,
    });
  });
});
