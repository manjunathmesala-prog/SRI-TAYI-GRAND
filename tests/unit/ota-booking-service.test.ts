import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AuthSession } from '@/lib/auth';
import type { Booking, RoomCategory, PhysicalRoom } from '@/types';

vi.mock('@/lib/db/supabase-sync', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/supabase-sync')>('@/lib/db/supabase-sync');
  return {
    ...actual,
    getSupabasePgPool: vi.fn(() => null),
    syncBookingToSupabase: vi.fn(async () => {}),
    syncPaymentToSupabase: vi.fn(async () => {}),
    syncCashTransactionToSupabase: vi.fn(async () => {}),
    syncFolioChargeToSupabase: vi.fn(async () => {}),
    loadBookingsFromSupabase: vi.fn(async () => null),
  };
});

import { repo } from '@/lib/db/repository';
import {
  OtaBookingService,
  DuplicateOtaVoucherError,
} from '@/lib/services/ota-booking-service';
import { NightAuditService } from '@/lib/services/night-audit-service';

const managerSession: AuthSession = {
  userId: 'mgr-hari-001',
  name: 'Hari Achari',
  email: 'hari@sritayigrand.com',
  role: 'Hotel Manager',
  token: 'test-token-hari',
  expiresAt: Date.now() + 3600_000,
};

const superAdminSession: AuthSession = {
  userId: 'admin-stg-001',
  name: 'Sri Tayi Grand Admin',
  email: 'admin@sritayigrand.com',
  role: 'Super Admin',
  token: 'test-token-admin',
  expiresAt: Date.now() + 3600_000,
};

function seedCategoriesAndRooms() {
  const categories: RoomCategory[] = [
    {
      id: 'cat-double-03',
      name: 'Standard Double Room',
      slug: 'double-room',
      short_description: 'Double room',
      full_description: 'Double room at Sri Tayi Grand',
      base_price_per_night: 1500,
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
      short_description: 'Luxury suite',
      full_description: 'Executive Suite at Sri Tayi Grand',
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
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-102',
      room_number: '102',
      floor_number: 1,
      category_id: 'cat-double-03',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-103',
      room_number: '103',
      floor_number: 1,
      category_id: 'cat-double-03',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-201',
      room_number: '201',
      floor_number: 2,
      category_id: 'cat-suite-01',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
    {
      id: 'rm-202',
      room_number: '202',
      floor_number: 2,
      category_id: 'cat-suite-01',
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    },
  ];

  (repo as any).categories = categories;
  (repo as any).rooms = rooms;
  (repo as any).bookings = [];
  (repo as any).payments = [];
  (repo as any).cashTransactions = [];
  (repo as any).folioCharges = [];
  (repo as any).guests = [];
  (repo as any).auditLogs = [];
  (repo as any).bookingsLoadedFromSupabase = true;
}

describe('OtaBookingService End-to-End Business Rules & Inventory Sync', () => {
  beforeEach(() => {
    seedCategoriesAndRooms();
  });

  it('Test A: Prepaid MakeMyTrip reservation covers guest folio without creating counter cash/payment rows or faking bank settlement', async () => {
    const result = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'makemytrip',
      otaVoucherId: 'MMT-2026-88412',
      externalConfirmationNo: 'CONF-MMT-11',
      categoryId: 'cat-double-03',
      roomsCount: 1,
      checkInDate: '2026-12-10',
      checkOutDate: '2026-12-12',
      adultsCount: 2,
      childrenCount: 0,
      guestName: 'Raghavendra Rao',
      guestPhone: '9848011223',
      guestEmail: 'raghav@example.com',
      paymentResponsibility: 'prepaid_by_ota',
      otaPaymentReference: 'MMT-VCC-8899',
      grossVoucherAmount: 4500,
    });

    const booking: Booking = result.reservation;
    expect(result.isIdempotentReplay).toBe(false);
    expect(booking.booking_source).toBe('makemytrip');
    expect(booking.ota_platform).toBe('makemytrip');
    expect(booking.ota_voucher_id).toBe('MMT-2026-88412');
    expect(booking.ota_payment_responsibility).toBe('prepaid_by_ota');
    expect(booking.ota_settlement_status).toBe('pending');
    expect(booking.payment_status).toBe('successful');
    expect(booking.total_amount).toBe(4500);
    expect(booking.paid_amount).toBe(4500);
    // No tax invented unless explicitly supplied
    expect(booking.tax_amount).toBe(0);
    expect(booking.ota_tax_supplied).toBe(false);

    // Crucial: Prepaid OTA voucher MUST NOT create reception cash or payment transaction rows
    expect(repo.getPayments().length).toBe(0);
    expect(repo.getCashTransactions().length).toBe(0);

    // Night Audit recognizes prepaid OTA settlement pending without flagging missing counter payment
    const audit = await new NightAuditService().generateAuditData('2026-12-10');
    expect(audit.otaSummary?.prepaidOtaCount).toBe(1);
    expect(audit.otaSummary?.pendingSettlementCount).toBe(1);
    expect(audit.otaSummary?.pendingSettlementAmount).toBe(4500);
    expect(audit.reconciled).toBe(true);
    expect(audit.reconciliationWarnings).toEqual([]);
  });

  it('Test B: Goibibo Pay at Hotel leaves paid_amount=0 until collected at front desk', async () => {
    const { reservation: booking } = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'goibibo',
      otaVoucherId: 'GOI-55019',
      categoryId: 'cat-double-03',
      roomsCount: 1,
      checkInDate: '2026-12-10',
      checkOutDate: '2026-12-11',
      guestName: 'Sita Devi',
      guestPhone: '9912345678',
      paymentResponsibility: 'pay_at_hotel',
      grossVoucherAmount: 2200,
    });

    expect(booking.ota_payment_responsibility).toBe('pay_at_hotel');
    expect(booking.payment_status).toBe('pay_at_hotel');
    expect(booking.ota_settlement_status).toBe('not_applicable');
    expect(booking.paid_amount).toBe(0);
    expect(repo.getPayments().length).toBe(0);

    // Collect at hotel reception via folio settlement
    const pmt = await repo.recordPayment(
      {
        booking_reference: booking.booking_reference,
        guest_name: booking.guest_name,
        amount: 2200,
        currency: 'INR',
        payment_method: 'cash',
        status: 'successful',
        paid_at: new Date().toISOString(),
      },
      managerSession.name
    );
    expect(pmt.amount).toBe(2200);
    expect(repo.getPayments().length).toBe(1);
    const updated = repo.getBookingByReference(booking.booking_reference)!;
    expect(updated.paid_amount).toBe(2200);
    expect(updated.payment_status).toBe('successful');
  });

  it('Test C: Duplicate OTA voucher check is strictly scoped per OTA platform', async () => {
    await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'makemytrip',
      otaVoucherId: 'VOUCHER-777',
      categoryId: 'cat-double-03',
      checkInDate: '2026-12-15',
      checkOutDate: '2026-12-16',
      guestName: 'Arjun Reddy',
      guestPhone: '9000112233',
      paymentResponsibility: 'prepaid_by_ota',
      grossVoucherAmount: 1800,
    });

    // Same voucher on same platform -> MUST throw DuplicateOtaVoucherError
    await expect(
      OtaBookingService.createOtaBooking(managerSession, {
        otaPlatform: 'makemytrip',
        otaVoucherId: '  voucher-777  ',
        categoryId: 'cat-double-03',
        checkInDate: '2026-12-15',
        checkOutDate: '2026-12-16',
        guestName: 'Arjun Reddy',
        guestPhone: '9000112233',
        paymentResponsibility: 'prepaid_by_ota',
        grossVoucherAmount: 1800,
      })
    ).rejects.toBeInstanceOf(DuplicateOtaVoucherError);

    // Same voucher ID string on a DIFFERENT platform (Booking.com) -> MUST SUCCEED
    const otherPlatform = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'booking_com',
      otaVoucherId: 'VOUCHER-777',
      categoryId: 'cat-double-03',
      checkInDate: '2026-12-15',
      checkOutDate: '2026-12-16',
      guestName: 'Kiran Kumar',
      guestPhone: '9000445566',
      paymentResponsibility: 'pay_at_hotel',
      grossVoucherAmount: 1950,
    });

    expect(otherPlatform.reservation.ota_platform).toBe('booking_com');
    expect(otherPlatform.reservation.ota_voucher_id).toBe('VOUCHER-777');
  });

  it('Test D: Unassigned and assigned OTA stays block inventory across Walk-Ins and release on cancellation', async () => {
    // Executive Suite has 2 total rooms (201, 202)
    // Create unassigned OTA booking holding both suites for 2026-12-20..22
    const { reservation: otaHold } = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'agoda',
      otaVoucherId: 'AGD-HOLD-20',
      categoryId: 'cat-suite-01',
      roomsCount: 2,
      checkInDate: '2026-12-20',
      checkOutDate: '2026-12-22',
      guestName: 'Group Guest',
      guestPhone: '9888777666',
      paymentResponsibility: 'prepaid_by_ota',
      grossVoucherAmount: 10000,
    });

    const avail = await OtaBookingService.checkRoomAvailability({
      categoryId: 'cat-suite-01',
      checkInDate: '2026-12-20',
      checkOutDate: '2026-12-22',
    });
    expect(avail.availableCount).toBe(0);

    // Conflicting walk-in on overlapping dates MUST fail due to category capacity
    await expect(
      repo.createFrontDeskWalkIn({
        guestName: 'WalkIn Conflict',
        guestPhone: '9111222333',
        idProofType: 'aadhaar',
        idProofNumber: '123456789012',
        purposeOfVisit: 'Personal',
        categoryId: 'cat-suite-01',
        roomNumber: '201',
        checkInDate: '2026-12-20',
        checkOutDate: '2026-12-21',
        paymentMethod: 'cash',
      })
    ).rejects.toThrow();

    // Cancel the OTA booking -> inventory MUST be released immediately
    const cancelled = await OtaBookingService.cancelOtaBooking(managerSession, {
      bookingReference: otaHold.booking_reference,
      reason: 'Guest cancelled on Agoda',
    });
    expect(cancelled.status).toBe('cancelled');

    const availAfterCancel = await OtaBookingService.checkRoomAvailability({
      categoryId: 'cat-suite-01',
      checkInDate: '2026-12-20',
      checkOutDate: '2026-12-22',
    });
    expect(availAfterCancel.availableCount).toBe(2);

    // Now the walk-in for Room 201 succeeds cleanly
    const walkIn = await repo.createFrontDeskWalkIn({
      guestName: 'WalkIn Success',
      guestPhone: '9111222333',
      idProofType: 'aadhaar',
      idProofNumber: '123456789012',
      purposeOfVisit: 'Personal',
      categoryId: 'cat-suite-01',
      roomNumber: '201',
      checkInDate: '2026-12-20',
      checkOutDate: '2026-12-21',
      paymentMethod: 'cash',
    });
    expect(walkIn.booking.assigned_room_number).toBe('201');
  });

  it('Test E & F: Multi-room allocation, explicit statement tax & bank settlement reconciliation without assumed commission %', async () => {
    const { reservation: booking } = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'expedia',
      otaVoucherId: 'EXP-MULTI-2',
      categoryId: 'cat-double-03',
      roomsCount: 2,
      assignedRoomNumbers: ['101', '102'],
      checkInDate: '2026-12-24',
      checkOutDate: '2026-12-26',
      guestName: 'Nagarjuna',
      guestPhone: '9777666555',
      paymentResponsibility: 'prepaid_by_ota',
      grossVoucherAmount: 6300,
      taxSupplied: true,
      taxAmount: 300,
    });

    expect(booking.rooms_count).toBe(2);
    expect(booking.assigned_room_numbers).toEqual(['101', '102']);
    expect(booking.booking_rooms?.length).toBe(2);
    expect(booking.tax_amount).toBe(300);
    expect(booking.subtotal_amount).toBe(6000);
    expect(booking.total_amount).toBe(6300);

    // Modify stay dates and verify availability recheck & release of stale assignments
    const modified = await OtaBookingService.modifyOtaBooking(managerSession, {
      bookingReference: booking.booking_reference,
      checkInDate: '2026-12-27',
      checkOutDate: '2026-12-29',
      modificationReason: 'Guest shifted dates',
    });
    expect(modified.check_in_date).toBe('2026-12-27');
    expect(modified.check_out_date).toBe('2026-12-29');

    // Re-allocate physical rooms for the new dates
    const allocated = await OtaBookingService.allocateRoomInventory(managerSession, {
      bookingReference: modified.booking_reference,
      roomNumbers: ['102', '103'],
    });
    expect(allocated.assigned_room_numbers).toEqual(['102', '103']);

    // Reconcile actual OTA bank statement settlement (explicit statement figures)
    const { booking: settledBooking, settlement } = await OtaBookingService.reconcileOtaSettlement(
      superAdminSession,
      {
        bookingReference: modified.booking_reference,
        grossBookingAmount: 6300,
        commissionAmount: 945,
        commissionTax: 170.1,
        adjustmentsAmount: 0,
        settlementAmount: 5184.9,
        settlementDate: '2026-12-30',
        settlementReference: 'NEFT-EXP-99102',
        reconciliationStatus: 'settled',
        notes: 'Verified against HDFC payout batch',
      }
    );

    expect(settledBooking.ota_settlement_status).toBe('settled');
    expect(settlement.settlement_amount).toBe(5184.9);
    expect(settlement.commission_amount).toBe(945);
    expect(settlement.settlement_reference).toBe('NEFT-EXP-99102');
  });

  it('Test H: Idempotency key prevents duplicate OTA reservations on double-click or retry', async () => {
    const idemKey = 'idem-ota-doubleclick-001';
    const first = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'airbnb',
      otaVoucherId: 'AIR-UNIQUE-1',
      categoryId: 'cat-suite-01',
      roomsCount: 1,
      checkInDate: '2026-12-18',
      checkOutDate: '2026-12-19',
      guestName: 'Meera Nair',
      guestPhone: '9666555444',
      paymentResponsibility: 'prepaid_by_ota',
      grossVoucherAmount: 3200,
      idempotencyKey: idemKey,
    });

    const second = await OtaBookingService.createOtaBooking(managerSession, {
      otaPlatform: 'airbnb',
      otaVoucherId: 'AIR-UNIQUE-1',
      categoryId: 'cat-suite-01',
      roomsCount: 1,
      checkInDate: '2026-12-18',
      checkOutDate: '2026-12-19',
      guestName: 'Meera Nair',
      guestPhone: '9666555444',
      paymentResponsibility: 'prepaid_by_ota',
      grossVoucherAmount: 3200,
      idempotencyKey: idemKey,
    });

    expect(first.isIdempotentReplay).toBe(false);
    expect(second.isIdempotentReplay).toBe(true);
    expect(second.reservation.booking_reference).toBe(first.reservation.booking_reference);
    expect(repo.getBookings().filter((b) => b.ota_voucher_id === 'AIR-UNIQUE-1').length).toBe(1);
  });
});
