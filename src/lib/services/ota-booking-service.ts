import crypto from 'crypto';
import { AuthSession } from '@/lib/auth';
import { repo } from '@/lib/db/repository';
import { getSupabasePgPool, syncBookingToSupabase } from '@/lib/db/supabase-sync';
import { getISTTodayKey } from '@/lib/date-ist';
import { normalizeCategoryId } from '@/lib/pricing';
import {
  Booking,
  BookingRoomItem,
  BookingSource,
  OtaPaymentResponsibility,
  OtaPlatformConfig,
  OtaSettlementRecord,
  OtaSettlementStatus,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  PricingMode,
} from '@/types';

export const DEFAULT_OTA_PLATFORMS: OtaPlatformConfig[] = [
  { id: 'makemytrip', name: 'MakeMyTrip', badge: 'MMT', color: '#E41D2E', bg: '#FDF2F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'goibibo', name: 'Goibibo', badge: 'Goibibo', color: '#EC5B24', bg: '#FFF5F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'booking_com', name: 'Booking.com', badge: 'Booking.com', color: '#003580', bg: '#F0F4FA', isEnabled: true, mode: 'manual_voucher' },
  { id: 'agoda', name: 'Agoda', badge: 'Agoda', color: '#10B981', bg: '#F0FDF4', isEnabled: true, mode: 'manual_voucher' },
  { id: 'airbnb', name: 'Airbnb', badge: 'Airbnb', color: '#FF5A5F', bg: '#FFF1F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'expedia', name: 'Expedia', badge: 'Expedia', color: '#D97706', bg: '#FFFBEB', isEnabled: true, mode: 'manual_voucher' },
  { id: 'other_ota', name: 'Other OTA / Travel Agent', badge: 'OTA', color: '#7C3AED', bg: '#F5F3FF', isEnabled: true, mode: 'manual_voucher' },
];

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(val: unknown): val is string {
  if (typeof val !== 'string' || !VALID_DATE_RE.test(val)) return false;
  const parsed = new Date(`${val}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === val;
}

function normalizePhone10(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function normalizePlatformId(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean.includes('makemytrip') || clean === 'mmt') return 'makemytrip';
  if (clean.includes('goibibo')) return 'goibibo';
  if (clean.includes('booking')) return 'booking_com';
  if (clean.includes('agoda')) return 'agoda';
  if (clean.includes('airbnb')) return 'airbnb';
  if (clean.includes('expedia')) return 'expedia';
  if (clean === 'other_ota' || clean === 'ota' || clean.includes('agent')) return 'other_ota';
  return clean || 'other_ota';
}

export function isOtaBookingRecord(b: Booking): boolean {
  if (b.ota_platform || b.ota_voucher_id) return true;
  const src = String(b.booking_source || '').toLowerCase();
  return [
    'makemytrip',
    'goibibo',
    'booking_com',
    'agoda',
    'airbnb',
    'expedia',
    'other_ota',
    'ota',
  ].includes(src);
}

export class DuplicateOtaVoucherError extends Error {
  public existingReservation: Booking;
  constructor(message: string, existingReservation: Booking) {
    super(message);
    this.name = 'DuplicateOtaVoucherError';
    this.existingReservation = existingReservation;
  }
}

export interface CreateOtaBookingInput {
  otaPlatform: string;
  otaPlatformName?: string;
  otaVoucherId?: string;
  externalConfirmationNo?: string;
  otaBookingDate?: string;
  categoryId: string;
  roomsCount?: number;
  assignedRoomNumber?: string;
  assignedRoomNumbers?: string[];
  rooms?: Array<{
    categoryId: string;
    roomNumber?: string;
    roomId?: string;
    customRate?: number;
  }>;
  roomPreference?: string;
  checkInDate: string;
  checkOutDate: string;
  adultsCount?: number;
  childrenCount?: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  matchedGuestId?: string;
  idProofType?: string;
  idProofNumber?: string;
  nationality?: string;
  cityOfOrigin?: string;
  purposeOfVisit?: string;
  specialRequests?: string;
  guestRemarks?: string;
  paymentResponsibility: OtaPaymentResponsibility;
  otaPaymentReference?: string;
  currency?: string;
  pricingMode?: PricingMode;
  grossVoucherAmount: number;
  taxAmount?: number;
  taxSupplied?: boolean;
  amountCollected?: number;
  paymentMethod?: PaymentMethod;
  paymentReference?: string;
  instantCheckIn?: boolean;
  idempotencyKey?: string;
}

export class OtaBookingService {
  static async listOtaPlatforms(): Promise<OtaPlatformConfig[]> {
    const db = getSupabasePgPool();
    if (db) {
      try {
        const res = await db.query(
          `SELECT config FROM public.integrations WHERE service_name = 'ota_platforms' LIMIT 1;`
        );
        const platforms = res.rows[0]?.config?.platforms;
        if (Array.isArray(platforms) && platforms.length > 0) {
          return platforms;
        }
      } catch (err) {
        console.warn('[OTA PLATFORMS LOAD WARN]', err instanceof Error ? err.message : err);
      }
    }
    return DEFAULT_OTA_PLATFORMS;
  }

  static async updateOtaPlatforms(
    session: AuthSession,
    platforms: OtaPlatformConfig[]
  ): Promise<OtaPlatformConfig[]> {
    if (session.role !== 'Super Admin') {
      throw new Error('Forbidden: Only Super Admin can manage configured OTA platforms.');
    }
    if (!Array.isArray(platforms) || platforms.length === 0) {
      throw new Error('At least one OTA platform configuration is required.');
    }

    const sanitized: OtaPlatformConfig[] = platforms.map((p) => ({
      id: normalizePlatformId(p.id),
      name: String(p.name || p.id).trim(),
      badge: String(p.badge || p.name || p.id).trim().slice(0, 16),
      color: p.color || '#7C3AED',
      bg: p.bg || '#F5F3FF',
      isEnabled: Boolean(p.isEnabled),
      mode: p.mode === 'api_integrated' ? 'api_integrated' : 'manual_voucher',
    }));

    const db = getSupabasePgPool();
    if (db) {
      await db.query(
        `INSERT INTO public.integrations (service_name, config, is_enabled, health_status, updated_at)
         VALUES ('ota_platforms', $1::jsonb, true, 'manual_configured', NOW())
         ON CONFLICT (service_name) DO UPDATE SET
           config = EXCLUDED.config,
           updated_at = NOW();`,
        [JSON.stringify({ platforms: sanitized })]
      );
    }

    repo.recordAuditLog({
      action: 'OTA_PLATFORMS_UPDATED',
      entityType: 'system',
      entityId: 'ota_platforms',
      userId: session.userId,
      userName: session.name,
      userRole: session.role,
      details: `Updated OTA platforms configuration (${sanitized.filter((p) => p.isEnabled).length}/${sanitized.length} active).`,
      newValue: sanitized,
    });

    return sanitized;
  }

  static async findMatchingGuestsByPhone(phone: string) {
    await repo.ensureGuestsLoaded();
    const norm = normalizePhone10(phone);
    if (!norm || norm.length < 6) return [];

    return repo.getGuests().filter((g) => {
      const gNorm = normalizePhone10(g.phone);
      return gNorm === norm || g.phone.replace(/\D/g, '').includes(norm);
    });
  }

  static async validateOtaVoucher(params: {
    otaPlatform: string;
    otaVoucherId: string;
    excludeBookingReference?: string;
  }): Promise<{ isDuplicate: boolean; existingBooking: Booking | null }> {
    const platform = normalizePlatformId(params.otaPlatform);
    const voucherTrim = String(params.otaVoucherId || '').trim();
    if (!voucherTrim) {
      return { isDuplicate: false, existingBooking: null };
    }

    await repo.ensureBookingsLoaded();
    const db = getSupabasePgPool();
    if (db) {
      const res = await db.query(
        `SELECT booking_reference
         FROM public.ota_bookings
         WHERE hotel_id = 'sri-tayi-grand'
           AND LOWER(ota_platform) = LOWER($1)
           AND LOWER(TRIM(ota_voucher_id)) = LOWER($2)
           AND status <> 'cancelled'
           AND ($3::text IS NULL OR booking_reference <> $3)
         LIMIT 1;`,
        [platform, voucherTrim, params.excludeBookingReference || null]
      );

      if (res.rows.length > 0) {
        const ref = res.rows[0].booking_reference;
        const found = repo.getBookingByReference(ref) || null;
        if (found) return { isDuplicate: true, existingBooking: found };
      }
    }

    const existingMem = repo.getBookings().find((b) => {
      if (params.excludeBookingReference && b.booking_reference === params.excludeBookingReference) return false;
      if (b.status === 'cancelled') return false;
      const bPlatform = normalizePlatformId(b.ota_platform || b.booking_source || '');
      const bVoucher = String(b.ota_voucher_id || '').trim();
      if (bPlatform === platform && bVoucher.toLowerCase() === voucherTrim.toLowerCase()) return true;
      // Legacy fallback match when voucher was stored only in booking_reference
      if (bPlatform === platform && b.booking_reference.toLowerCase() === voucherTrim.toLowerCase()) return true;
      return false;
    });

    return {
      isDuplicate: Boolean(existingMem),
      existingBooking: existingMem || null,
    };
  }

  static async checkRoomAvailability(params: {
    categoryId: string;
    checkInDate: string;
    checkOutDate: string;
    roomsCount?: number;
    adultsCount?: number;
    childrenCount?: number;
    preferredRoomNumbers?: string[];
    excludeBookingReference?: string;
  }) {
    if (!isValidIsoDate(params.checkInDate) || !isValidIsoDate(params.checkOutDate)) {
      throw new Error('Valid YYYY-MM-DD check-in and check-out dates are required.');
    }
    if (params.checkOutDate <= params.checkInDate) {
      throw new Error('Check-out date must be strictly after check-in date.');
    }

    const roomsCount = Number(params.roomsCount ?? 1);
    if (!Number.isInteger(roomsCount) || roomsCount < 1) {
      throw new Error('Number of rooms must be a positive whole number (at least 1).');
    }

    await Promise.all([
      repo.ensureBookingsLoaded(),
      repo.ensureRoomsLoaded(),
      repo.ensureMaintenanceLoaded(),
    ]);

    const categories = repo.getCategories();
    const normCatId = normalizeCategoryId(params.categoryId);
    const category = categories.find(
      (c) => c.id === params.categoryId || c.slug === params.categoryId || normalizeCategoryId(c.id) === normCatId
    );
    if (!category) {
      throw new Error(`Selected room category '${params.categoryId}' does not exist.`);
    }

    // Validate guest capacity if adults/children passed
    const totalGuests = Number(params.adultsCount ?? 1) + Number(params.childrenCount ?? 0);
    const maxAllowedPerRoom = Number(category.max_permitted_occupancy || category.max_occupancy || 4);
    if (totalGuests > maxAllowedPerRoom * roomsCount) {
      throw new Error(
        `Capacity exceeded: ${category.name} permits up to ${maxAllowedPerRoom} guest(s) per room (${maxAllowedPerRoom * roomsCount} max across ${roomsCount} room(s)), but ${totalGuests} guest(s) were specified.`
      );
    }

    const avail = repo.getCategoryAvailabilityForDates({
      categoryId: category.id,
      checkInDate: params.checkInDate,
      checkOutDate: params.checkOutDate,
      excludeBookingReference: params.excludeBookingReference,
    });

    const preferredNums = (params.preferredRoomNumbers || []).map((s) => String(s).trim()).filter(Boolean);
    if (preferredNums.length > roomsCount) {
      throw new Error(`You assigned ${preferredNums.length} physical rooms for a ${roomsCount}-room reservation.`);
    }

    for (const rNum of preferredNums) {
      const physical = avail.dateAvailablePhysicalRooms.find((r) => r.room_number === rNum || r.id === rNum);
      if (!physical) {
        const roomInAll = repo.getRoomById(rNum);
        if (!roomInAll || !roomInAll.is_active) {
          throw new Error(`Physical room '${rNum}' does not exist or is inactive.`);
        }
        if (normalizeCategoryId(roomInAll.category_id) !== avail.normalizedCategoryId) {
          throw new Error(`Room ${roomInAll.room_number} belongs to a different category than ${category.name}.`);
        }
        throw new Error(
          `Room ${roomInAll.room_number} is unavailable or already allocated for ${params.checkInDate} to ${params.checkOutDate}.`
        );
      }
    }

    return {
      category,
      roomsCount,
      availableCount: avail.availableCount,
      totalRooms: avail.totalRooms,
      maintenanceCount: avail.maintenanceCount,
      unassignedCommittedSlots: avail.unassignedCommittedSlots,
      isAvailable: avail.availableCount >= roomsCount,
      availablePhysicalRooms: avail.dateAvailablePhysicalRooms.map((r) => ({
        id: r.id,
        roomNumber: r.room_number,
        floorNumber: r.floor_number,
        status: r.operational_status,
        housekeepingStatus: r.housekeeping_status,
      })),
    };
  }

  static async createOtaBooking(
    session: AuthSession,
    input: CreateOtaBookingInput
  ): Promise<{ reservation: Booking; isIdempotentReplay: boolean; payment?: PaymentRecord }> {
    const allowedRoles = ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist', 'Accounts'];
    if (!allowedRoles.includes(session.role)) {
      throw new Error(`Forbidden: Role '${session.role}' cannot record OTA reservations.`);
    }

    const platformId = normalizePlatformId(input.otaPlatform);
    const platforms = await this.listOtaPlatforms();
    const matchedPlatform = platforms.find((p) => p.id === platformId);
    const platformName =
      platformId === 'other_ota' && input.otaPlatformName?.trim()
        ? input.otaPlatformName.trim()
        : matchedPlatform?.name || input.otaPlatformName?.trim() || 'OTA Partner';

    let voucherId = String(input.otaVoucherId || '').trim();
    if (!voucherId) {
      if (platformId === 'other_ota') {
        voucherId = `OTA-WLK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      } else {
        throw new Error('OTA Booking Reference / Voucher ID is required.');
      }
    }
    if (!input.guestName?.trim()) throw new Error('Guest Full Name is required.');
    if (!input.guestPhone?.trim() || normalizePhone10(input.guestPhone).length < 6) {
      throw new Error('Valid guest mobile number is required.');
    }

    const grossAmount = Math.round(Number(input.grossVoucherAmount) * 100) / 100;
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
      throw new Error('Actual OTA voucher booking amount must be greater than ₹0.');
    }

    const taxSupplied = Boolean(input.taxSupplied && input.taxAmount !== undefined && Number(input.taxAmount) >= 0);
    const pricingMode: PricingMode = input.pricingMode || (taxSupplied ? 'gst_inclusive' : 'gst_exclusive');
    const taxAmount = taxSupplied
      ? Math.round(Number(input.taxAmount) * 100) / 100
      : pricingMode === 'gst_inclusive'
      ? Math.round((grossAmount - Math.round((grossAmount * 100) / 105)) * 100) / 100
      : 0;
    if (taxAmount > grossAmount) {
      throw new Error('Voucher tax breakdown cannot exceed the total voucher booking amount.');
    }
    const subtotalAmount = Math.round((grossAmount - taxAmount) * 100) / 100;

    if (input.paymentResponsibility !== 'prepaid_by_ota' && input.paymentResponsibility !== 'pay_at_hotel') {
      throw new Error("Payment responsibility must be 'prepaid_by_ota' or 'pay_at_hotel'.");
    }

    const structuredRooms = Array.isArray(input.rooms) && input.rooms.length > 0 ? input.rooms : null;
    const roomsCount = structuredRooms ? structuredRooms.length : Number(input.roomsCount ?? 1);
    const requestedRooms = structuredRooms
      ? structuredRooms.map((r) => String(r.roomNumber || r.roomId || '').trim()).filter(Boolean)
      : Array.isArray(input.assignedRoomNumbers)
      ? input.assignedRoomNumbers.map((s) => String(s).trim()).filter(Boolean)
      : input.assignedRoomNumber?.trim()
      ? [input.assignedRoomNumber.trim()]
      : [];

    const isPrepaid = input.paymentResponsibility === 'prepaid_by_ota';
    const rawPayAtHotelCollected = !isPrepaid && input.amountCollected !== undefined ? Number(input.amountCollected) : 0;
    const payAtHotelCollected = Number.isFinite(rawPayAtHotelCollected) ? Math.max(0, Math.round(rawPayAtHotelCollected * 100) / 100) : 0;
    if (!isPrepaid && payAtHotelCollected > grossAmount * 2) {
      throw new Error('Collected amount is unreasonably higher than OTA booking total.');
    }
    const initialOtaPaymentStatus: PaymentStatus = isPrepaid
      ? 'successful'
      : payAtHotelCollected >= grossAmount && grossAmount > 0
      ? 'successful'
      : payAtHotelCollected > 0
      ? 'partial'
      : 'pay_at_hotel';

    // Check idempotency key replay before doing anything
    await repo.ensureBookingsLoaded();
    const cleanIdem = input.idempotencyKey?.trim() || undefined;
    if (cleanIdem) {
      const existingByIdem = repo.getBookings().find((b) => b.idempotency_key === cleanIdem);
      if (existingByIdem) {
        return { reservation: existingByIdem, isIdempotentReplay: true };
      }
    }

    // Scoped duplicate voucher check
    const dupCheck = await this.validateOtaVoucher({
      otaPlatform: platformId,
      otaVoucherId: voucherId,
    });
    if (dupCheck.isDuplicate && dupCheck.existingBooking) {
      throw new DuplicateOtaVoucherError(
        `Duplicate OTA voucher '${voucherId}' already exists on ${platformName} (Booking #${dupCheck.existingBooking.booking_reference}).`,
        dupCheck.existingBooking
      );
    }

    // Validate dates, category/multi-category capacity & room availability
    const catRequests: Array<{ categoryId: string; roomsCount: number; preferredRoomNumbers: string[] }> = [];
    if (structuredRooms && structuredRooms.length > 0) {
      const grouped = new Map<string, { categoryId: string; roomsCount: number; preferredRoomNumbers: string[] }>();
      for (const r of structuredRooms) {
        const key = normalizeCategoryId(r.categoryId || input.categoryId);
        const entry = grouped.get(key) || { categoryId: r.categoryId || input.categoryId, roomsCount: 0, preferredRoomNumbers: [] };
        entry.roomsCount += 1;
        const rn = String(r.roomNumber || r.roomId || '').trim();
        if (rn) entry.preferredRoomNumbers.push(rn);
        grouped.set(key, entry);
      }
      catRequests.push(...grouped.values());
    } else {
      catRequests.push({ categoryId: input.categoryId, roomsCount, preferredRoomNumbers: requestedRooms });
    }

    const totalGuests = Number(input.adultsCount ?? 1) + Number(input.childrenCount ?? 0);
    let combinedMaxCapacity = 0;
    let availCheck = await this.checkRoomAvailability({
      categoryId: catRequests[0].categoryId,
      checkInDate: input.checkInDate,
      checkOutDate: input.checkOutDate,
      roomsCount: catRequests.length === 1 ? catRequests[0].roomsCount : Math.max(1, catRequests[0].roomsCount),
      adultsCount: catRequests.length === 1 ? input.adultsCount : 1,
      childrenCount: catRequests.length === 1 ? input.childrenCount : 0,
      preferredRoomNumbers: catRequests[0].preferredRoomNumbers,
    });
    if (!availCheck.isAvailable) {
      throw new Error(
        `Insufficient Inventory: ${availCheck.category.name} has only ${availCheck.availableCount} room(s) available for ${input.checkInDate} to ${input.checkOutDate}, but ${catRequests[0].roomsCount} room(s) were requested.`
      );
    }
    combinedMaxCapacity += Number(availCheck.category.max_permitted_occupancy || availCheck.category.max_occupancy || 4) * catRequests[0].roomsCount;

    const availChecksByCat = new Map<string, Awaited<ReturnType<typeof OtaBookingService.checkRoomAvailability>>>();
    availChecksByCat.set(normalizeCategoryId(availCheck.category.id), availCheck);

    for (let gi = 1; gi < catRequests.length; gi++) {
      const gReq = catRequests[gi];
      const subAvail = await this.checkRoomAvailability({
        categoryId: gReq.categoryId,
        checkInDate: input.checkInDate,
        checkOutDate: input.checkOutDate,
        roomsCount: gReq.roomsCount,
        adultsCount: 1,
        childrenCount: 0,
        preferredRoomNumbers: gReq.preferredRoomNumbers,
      });
      if (!subAvail.isAvailable) {
        throw new Error(
          `Insufficient Inventory: ${subAvail.category.name} has only ${subAvail.availableCount} room(s) available for ${input.checkInDate} to ${input.checkOutDate}, but ${gReq.roomsCount} room(s) were requested.`
        );
      }
      combinedMaxCapacity += Number(subAvail.category.max_permitted_occupancy || subAvail.category.max_occupancy || 4) * gReq.roomsCount;
      availChecksByCat.set(normalizeCategoryId(subAvail.category.id), subAvail);
    }

    if (catRequests.length > 1 && totalGuests > combinedMaxCapacity) {
      throw new Error(`Capacity exceeded: Total max occupancy across selected rooms is ${combinedMaxCapacity}, but ${totalGuests} guest(s) were specified.`);
    }

    // Resolve assigned physical rooms (leave unassigned unless specified or instantCheckIn requires rooms)
    const assignedRoomsList: any[] = [];
    for (const rNum of requestedRooms) {
      const rm = repo.getRoomById(rNum);
      if (rm) assignedRoomsList.push(rm);
    }
    if (input.instantCheckIn && assignedRoomsList.length < roomsCount) {
      for (const reqGroup of catRequests) {
        const subAvail = availChecksByCat.get(normalizeCategoryId(reqGroup.categoryId)) || availCheck;
        let neededInCat = reqGroup.roomsCount - reqGroup.preferredRoomNumbers.length;
        for (const candidate of subAvail.availablePhysicalRooms) {
          if (neededInCat <= 0) break;
          if (!assignedRoomsList.some((a) => a.room_number === candidate.roomNumber)) {
            const rm = repo.getRoomById(candidate.roomNumber);
            if (rm) {
              assignedRoomsList.push(rm);
              neededInCat--;
            }
          }
        }
      }
      if (assignedRoomsList.length < roomsCount) {
        throw new Error('Cannot perform Instant Check-In: Insufficient unassigned clean physical rooms in category.');
      }
    }

    const checkIn = input.checkInDate;
    const checkOut = input.checkOutDate;
    const nights = Math.max(
      1,
      Math.round((new Date(`${checkOut}T00:00:00Z`).getTime() - new Date(`${checkIn}T00:00:00Z`).getTime()) / 86400000)
    );
    const derivedPricePerNight = Math.round((subtotalAmount / (roomsCount * nights)) * 100) / 100;

    const settlementStatus: OtaSettlementStatus = isPrepaid ? 'pending' : 'not_applicable';
    const bookingSource = (['makemytrip', 'goibibo', 'booking_com', 'agoda', 'airbnb', 'expedia', 'other_ota'].includes(platformId)
      ? platformId
      : 'other_ota') as BookingSource;

    const mergedRequests = [input.guestRemarks?.trim(), input.specialRequests?.trim()]
      .filter(Boolean)
      .join(' | ') || undefined;

    const todayIST = getISTTodayKey();
    const dateStamp = todayIST.replace(/-/g, '');
    const bookingRef = `STG-${dateStamp}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const nowIso = new Date().toISOString();
    const initialStatus = input.instantCheckIn ? 'checked_in' : 'confirmed';

    const bookingRooms: BookingRoomItem[] = [];
    for (let i = 0; i < roomsCount; i++) {
      const rm = assignedRoomsList[i];
      const slotCatId = structuredRooms?.[i]?.categoryId || rm?.category_id || availCheck.category.id;
      const slotCatObj = repo.getCategories().find(
        (c) => c.id === slotCatId || normalizeCategoryId(c.id) === normalizeCategoryId(slotCatId)
      );
      bookingRooms.push({
        room_id: rm?.id,
        room_number: rm?.room_number,
        category_id: slotCatObj?.id || availCheck.category.id,
        category_name: slotCatObj?.name || availCheck.category.name,
        price_per_night: derivedPricePerNight,
        status: initialStatus === 'checked_in' ? 'checked_in' : 'confirmed',
        checked_in_at: initialStatus === 'checked_in' ? nowIso : undefined,
        assigned_guest_name: input.guestName.trim(),
      });
    }

    const notesSummary = [
      `OTA Platform: ${platformName}`,
      `Voucher: ${voucherId}`,
      input.externalConfirmationNo?.trim() ? `Ext Ref: ${input.externalConfirmationNo.trim()}` : '',
      isPrepaid ? 'PREPAID VIA OTA - DO NOT COLLECT AGAIN' : 'PAY AT HOTEL - COLLECT FROM GUEST',
      input.otaPaymentReference?.trim() ? `OTA Pay Ref: ${input.otaPaymentReference.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    let persistedBooking: Booking | null = null;
    const db = getSupabasePgPool();

    if (db) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');

        // 1. Check idempotency inside transaction
        if (cleanIdem) {
          const idemCheck = await client.query(
            `SELECT booking_reference FROM public.bookings WHERE idempotency_key = $1 LIMIT 1;`,
            [cleanIdem]
          );
          if (idemCheck.rows.length > 0) {
            await client.query('ROLLBACK');
            await repo.ensureBookingsLoaded();
            const existing = repo.getBookingByReference(idemCheck.rows[0].booking_reference);
            if (existing) return { reservation: existing, isIdempotentReplay: true };
          }
        }

        // 2. Lock category row to serialize concurrent category-level inventory allocations
        const catRes = await client.query(
          `SELECT id, slug, name FROM public.room_categories WHERE id::text = $1 OR slug = $2 OR name ILIKE $3 LIMIT 1 FOR UPDATE;`,
          [availCheck.category.id, availCheck.category.slug || availCheck.category.id, availCheck.category.name]
        );
        const catUuid: string | null = catRes.rows[0]?.id || null;
        const catSlug: string = catRes.rows[0]?.slug || availCheck.category.slug || '';

        // 3. Re-check duplicate voucher inside transaction
        const dupTx = await client.query(
          `SELECT booking_reference FROM public.ota_bookings
           WHERE hotel_id = 'sri-tayi-grand'
             AND LOWER(ota_platform) = LOWER($1)
             AND LOWER(TRIM(ota_voucher_id)) = LOWER($2)
             AND status <> 'cancelled'
           LIMIT 1;`,
          [platformId, voucherId]
        );
        if (dupTx.rows.length > 0) {
          await client.query('ROLLBACK');
          const ex = repo.getBookingByReference(dupTx.rows[0].booking_reference);
          if (ex) {
            throw new DuplicateOtaVoucherError(
              `Duplicate OTA voucher '${voucherId}' already exists on ${platformName} (Booking #${ex.booking_reference}).`,
              ex
            );
          }
          throw new Error(`Duplicate OTA voucher '${voucherId}' already exists on ${platformName}.`);
        }

        // 4. Authoritative PostgreSQL date-range availability & room overlap revalidation (per requested category)
        for (const reqGroup of catRequests) {
          const groupAvail = availChecksByCat.get(normalizeCategoryId(reqGroup.categoryId)) || availCheck;
          const grpCatRes = await client.query(
            `SELECT id, slug, name FROM public.room_categories WHERE id::text = $1 OR slug = $2 OR name ILIKE $3 LIMIT 1 FOR UPDATE;`,
            [groupAvail.category.id, groupAvail.category.slug || groupAvail.category.id, groupAvail.category.name]
          );
          const grpCatUuid: string | null = grpCatRes.rows[0]?.id || null;
          const grpCatSlug: string = grpCatRes.rows[0]?.slug || groupAvail.category.slug || '';

          if (grpCatUuid) {
            const physRes = await client.query(
              `SELECT COUNT(*)::int as total_phys,
                      COUNT(*) FILTER (
                        WHERE operational_status IN ('maintenance', 'out_of_service')
                           OR EXISTS (
                             SELECT 1 FROM public.room_maintenance rm
                             WHERE rm.room_number = public.rooms.room_number
                               AND rm.room_blocked = true
                               AND COALESCE(rm.status, 'open') NOT IN ('resolved', 'cancelled')
                           )
                      )::int as maint_cnt
               FROM public.rooms WHERE category_id = $1 AND is_active = true;`,
              [grpCatUuid]
            );
            const totalPhys = Number(physRes.rows[0]?.total_phys || 0);
            const maintCnt = Number(physRes.rows[0]?.maint_cnt || 0);

            const occRes = await client.query(
              `SELECT (
                COALESCE((
                  SELECT COUNT(*)::int
                  FROM public.booking_rooms br
                  JOIN public.bookings b ON b.id = br.booking_id
                  WHERE b.status NOT IN ('cancelled', 'no_show', 'checked_out')
                    AND COALESCE(br.status, 'confirmed') NOT IN ('cancelled', 'checked_out')
                    AND (br.category_id = $1 OR (br.category_id IS NULL AND (b.category_id IN ($2, $3) OR b.category_name ILIKE $4)))
                    AND daterange(b.check_in_date, b.check_out_date, '[)') && daterange($5::date, $6::date, '[)')
                ), 0) +
                COALESCE((
                  SELECT SUM(GREATEST(1, b.rooms_count))::int
                  FROM public.bookings b
                  WHERE b.status NOT IN ('cancelled', 'no_show', 'checked_out')
                    AND NOT EXISTS (SELECT 1 FROM public.booking_rooms br2 WHERE br2.booking_id = b.id)
                    AND (b.category_id IN ($1::text, $2, $3) OR b.category_name ILIKE $4)
                    AND daterange(b.check_in_date, b.check_out_date, '[)') && daterange($5::date, $6::date, '[)')
                ), 0)
              )::int as booked_cnt;`,
              [grpCatUuid, groupAvail.category.id, grpCatSlug, groupAvail.category.name, checkIn, checkOut]
            );
            const holdRes = await client.query(
              `SELECT COALESCE(SUM(room_quantity), 0)::int as hold_cnt
               FROM public.booking_holds
               WHERE category_id = $1 AND expires_at > NOW()
                 AND daterange(check_in_date, check_out_date, '[)') && daterange($2::date, $3::date, '[)');`,
              [grpCatUuid, checkIn, checkOut]
            );
            const remaining = totalPhys - maintCnt - Number(occRes.rows[0]?.booked_cnt || 0) - Number(holdRes.rows[0]?.hold_cnt || 0);
            if (remaining < reqGroup.roomsCount) {
              throw new Error(
                `Conflict: Insufficient rooms remaining in ${groupAvail.category.name} for ${checkIn} to ${checkOut} (available: ${Math.max(0, remaining)}).`
              );
            }
          }
        }

        // 5. Reuse or insert Guest Directory record cleanly (by matchedGuestId or normalized phone)
        let guestUuid: string | null = null;
        if (input.matchedGuestId && /^[0-9a-f-]{36}$/i.test(input.matchedGuestId)) {
          const gMatch = await client.query(`SELECT id FROM public.guests WHERE id = $1 LIMIT 1;`, [input.matchedGuestId]);
          if (gMatch.rows.length > 0) guestUuid = gMatch.rows[0].id;
        }
        if (!guestUuid) {
          const normPhone = normalizePhone10(input.guestPhone);
          const gExisting = await client.query(
            `SELECT id FROM public.guests
             WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
             LIMIT 1;`,
            [normPhone]
          );
          if (gExisting.rows.length > 0) {
            guestUuid = gExisting.rows[0].id;
          }
        }
        if (guestUuid) {
          await client.query(
            `UPDATE public.guests
             SET full_name = COALESCE(NULLIF($1, ''), full_name),
                 email = COALESCE(NULLIF($2, ''), email),
                 id_type = COALESCE(NULLIF($3, ''), id_type),
                 id_number = COALESCE(NULLIF($4, ''), id_number),
                 city = COALESCE(NULLIF($5, ''), city),
                 total_stays = total_stays + 1,
                 updated_at = NOW()
             WHERE id = $6;`,
            [
              input.guestName.trim(),
              input.guestEmail?.trim() || '',
              input.idProofType?.trim() || '',
              input.idProofNumber?.trim() || '',
              input.cityOfOrigin?.trim() || '',
              guestUuid,
            ]
          );
        } else {
          const gIns = await client.query(
            `INSERT INTO public.guests (full_name, phone, email, id_type, id_number, city, country, total_stays, notes, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, NOW(), NOW())
             RETURNING id;`,
            [
              input.guestName.trim(),
              input.guestPhone.trim(),
              input.guestEmail?.trim() || null,
              input.idProofType?.trim() || null,
              input.idProofNumber?.trim() || null,
              input.cityOfOrigin?.trim() || null,
              input.nationality === 'Foreigner' ? 'International' : 'India',
              input.guestRemarks?.trim() || null,
            ]
          );
          guestUuid = gIns.rows[0].id;
        }

        // 6. Insert parent booking row (PostgreSQL GiST exclusion constraint prevents any physical room race overlap)
        const primaryRoom = assignedRoomsList[0];
        const assignedNumbersArray = assignedRoomsList.map((r) => r.room_number);

        const bIns = await client.query(
          `INSERT INTO public.bookings (
            booking_reference, guest_id, check_in_date, check_out_date,
            adults_count, children_count, rooms_count, status,
            payment_status, payment_method, subtotal_amount, tax_amount,
            additional_charges_amount, total_amount, paid_amount,
            booking_source, special_requests, internal_notes,
            checked_in_at, assigned_room_id, assigned_room_number, assigned_room_numbers,
            category_id, category_name, room_assigned_by,
            id_proof_type, id_proof_number, pricing_mode, nationality, city_of_origin, purpose_of_visit,
            ota_platform, ota_platform_name, ota_voucher_id, ota_external_confirmation_no,
            ota_booking_date, ota_payment_responsibility, ota_payment_reference,
            ota_currency, ota_tax_supplied, ota_settlement_status,
            idempotency_key, room_preference, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8,
            $9, $10, $11, $12,
            0, $13, $14,
            $15, $16, $17,
            $18, $19, $20, $21,
            $22, $23, $24,
            $25, $26, $27, $28, $29, $30,
            $31, $32, $33, $34,
            $35, $36, $37,
            $38, $39, $40,
            $41, $42, NOW(), NOW()
          ) RETURNING id;`,
          [
            bookingRef,
            guestUuid,
            checkIn,
            checkOut,
            Number(input.adultsCount || 2),
            Number(input.childrenCount || 0),
            roomsCount,
            initialStatus,
            initialOtaPaymentStatus,
            isPrepaid ? 'online' : (payAtHotelCollected > 0 && input.paymentMethod ? input.paymentMethod : 'pay_at_hotel'),
            subtotalAmount,
            taxAmount,
            grossAmount,
            isPrepaid ? grossAmount : 0,
            bookingSource,
            mergedRequests || null,
            notesSummary,
            initialStatus === 'checked_in' ? nowIso : null,
            primaryRoom?.id || null,
            primaryRoom?.room_number || null,
            assignedNumbersArray.length > 0 ? assignedNumbersArray : null,
            availCheck.category.id,
            availCheck.category.name,
            primaryRoom ? session.name : null,
            input.idProofType?.trim() || null,
            input.idProofNumber?.trim() || null,
            pricingMode,
            input.nationality || 'Indian',
            input.cityOfOrigin?.trim() || null,
            input.purposeOfVisit?.trim() || null,
            platformId,
            platformName,
            voucherId,
            input.externalConfirmationNo?.trim() || null,
            isValidIsoDate(input.otaBookingDate) ? input.otaBookingDate : null,
            input.paymentResponsibility,
            input.otaPaymentReference?.trim() || null,
            input.currency?.trim() || 'INR',
            taxSupplied,
            settlementStatus,
            cleanIdem || null,
            input.roomPreference?.trim() || null,
          ]
        );
        const bookingUuid: string = bIns.rows[0].id;

        // 7. Insert booking_guests & booking_rooms allocations (1 row per requested room)
        await client.query(
          `INSERT INTO public.booking_guests (booking_id, guest_name, age, gender, is_primary)
           VALUES ($1, $2, 32, 'Not Specified', true);`,
          [bookingUuid, input.guestName.trim()]
        );

        for (let i = 0; i < bookingRooms.length; i++) {
          const item = bookingRooms[i];
          let roomUuid: string | null = null;
          if (item.room_number) {
            const rRow = await client.query(`SELECT id FROM public.rooms WHERE room_number = $1 LIMIT 1;`, [item.room_number]);
            roomUuid = rRow.rows[0]?.id || null;
          }
          let itemCatUuid: string | null = catUuid;
          if (item.category_id && item.category_id !== availCheck.category.id) {
            const itemCatRow = await client.query(
              `SELECT id FROM public.room_categories WHERE id::text = $1 OR slug = $1 OR name ILIKE $2 LIMIT 1;`,
              [item.category_id, item.category_name || item.category_id]
            );
            if (itemCatRow.rows[0]?.id) itemCatUuid = itemCatRow.rows[0].id;
          }
          const brIns = await client.query(
            `INSERT INTO public.booking_rooms (
              booking_id, category_id, assigned_room_id, price_per_night,
              room_number, status, checked_in_at, assigned_guest_name, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
            RETURNING id;`,
            [
              bookingUuid,
              itemCatUuid,
              roomUuid,
              derivedPricePerNight,
              item.room_number || null,
              item.status || 'confirmed',
              item.checked_in_at || null,
              input.guestName.trim(),
            ]
          );
          item.id = brIns.rows[0]?.id;
        }

        // 8. Insert normalized ota_bookings record (enforces scoped unique voucher index!)
        await client.query(
          `INSERT INTO public.ota_bookings (
            booking_id, booking_reference, hotel_id, ota_platform, ota_platform_name,
            ota_voucher_id, external_confirmation_no, ota_booking_date,
            payment_responsibility, ota_payment_reference, currency,
            gross_voucher_amount, tax_amount, tax_supplied,
            settlement_status, status, idempotency_key, created_at, updated_at
          ) VALUES (
            $1, $2, 'sri-tayi-grand', $3, $4,
            $5, $6, $7,
            $8, $9, $10,
            $11, $12, $13,
            $14, $15, $16, NOW(), NOW()
          );`,
          [
            bookingUuid,
            bookingRef,
            platformId,
            platformName,
            voucherId,
            input.externalConfirmationNo?.trim() || null,
            isValidIsoDate(input.otaBookingDate) ? input.otaBookingDate : null,
            input.paymentResponsibility,
            input.otaPaymentReference?.trim() || null,
            input.currency?.trim() || 'INR',
            grossAmount,
            taxAmount,
            taxSupplied,
            settlementStatus,
            initialStatus,
            cleanIdem || null,
          ]
        );

        // 9. Update physical room status if today stay and rooms assigned
        const today = getISTTodayKey();
        if (checkIn <= today && checkOut > today && assignedNumbersArray.length > 0) {
          await client.query(
            `UPDATE public.rooms
             SET operational_status = $1, updated_at = NOW()
             WHERE room_number = ANY($2::varchar[]);`,
            [initialStatus === 'checked_in' ? 'occupied' : 'reserved', assignedNumbersArray]
          );
        }

        // 10. Status history & Audit log
        await client.query(
          `INSERT INTO public.booking_status_history (booking_id, from_status, to_status, notes, created_at)
           VALUES ($1, null, $2, $3, NOW());`,
          [bookingUuid, initialStatus, `OTA reservation (${platformName} #${voucherId}) recorded by ${session.name}`]
        );

        await client.query(
          `INSERT INTO public.audit_logs (id, action, entity_name, entity_id, user_name, user_role, category, details, created_at)
           VALUES (gen_random_uuid(), 'OTA_BOOKING_CREATED', 'booking', $1, $2, $3, 'reservations', $4, NOW());`,
          [
            bookingRef,
            session.name,
            session.role,
            `Recorded ${platformName} OTA booking #${bookingRef} (Voucher: ${voucherId}, ${roomsCount} room(s), ₹${grossAmount}, ${isPrepaid ? 'PREPAID VIA OTA' : 'PAY AT HOTEL'})`,
          ]
        );

        await client.query('COMMIT');

        persistedBooking = {
          id: `bk-pg-${bookingUuid}`,
          booking_reference: bookingRef,
          guest_id: guestUuid || 'gst-ota',
          guest_name: input.guestName.trim(),
          guest_phone: input.guestPhone.trim(),
          guest_email: input.guestEmail?.trim() || '',
          check_in_date: checkIn,
          check_out_date: checkOut,
          category_id: availCheck.category.id,
          category_name: availCheck.category.name,
          assigned_room_id: primaryRoom?.id,
          assigned_room_number: primaryRoom?.room_number,
          assigned_room_numbers: assignedNumbersArray.length > 0 ? assignedNumbersArray : undefined,
          booking_rooms: bookingRooms,
          adults_count: Number(input.adultsCount || 2),
          children_count: Number(input.childrenCount || 0),
          rooms_count: roomsCount,
          status: initialStatus,
          payment_status: initialOtaPaymentStatus,
          payment_method: isPrepaid ? 'online' : (payAtHotelCollected > 0 && input.paymentMethod ? input.paymentMethod : 'pay_at_hotel'),
          pricing_mode: pricingMode,
          subtotal_amount: subtotalAmount,
          room_charges_amount: subtotalAmount,
          tax_amount: taxAmount,
          additional_charges_amount: 0,
          total_amount: grossAmount,
          paid_amount: isPrepaid ? grossAmount : 0,
          id_proof_type: input.idProofType?.trim() || undefined,
          id_proof_number: input.idProofNumber?.trim() || undefined,
          nationality: input.nationality || 'Indian',
          city_of_origin: input.cityOfOrigin?.trim(),
          purpose_of_visit: input.purposeOfVisit?.trim(),
          booking_source: bookingSource,
          special_requests: mergedRequests,
          internal_notes: notesSummary,
          checked_in_at: initialStatus === 'checked_in' ? nowIso : undefined,
          room_assigned_by: primaryRoom ? session.name : undefined,
          ota_platform: platformId,
          ota_platform_name: platformName,
          ota_voucher_id: voucherId,
          ota_external_confirmation_no: input.externalConfirmationNo?.trim() || undefined,
          ota_booking_date: isValidIsoDate(input.otaBookingDate) ? input.otaBookingDate : undefined,
          ota_payment_responsibility: input.paymentResponsibility,
          ota_payment_reference: input.otaPaymentReference?.trim() || undefined,
          ota_currency: input.currency?.trim() || 'INR',
          ota_tax_supplied: taxSupplied,
          ota_settlement_status: settlementStatus,
          idempotency_key: cleanIdem,
          room_preference: input.roomPreference?.trim() || undefined,
          created_at: nowIso,
        };
      } catch (txErr: any) {
        await client.query('ROLLBACK').catch(() => {});
        const msg = String(txErr?.message || '');
        if (txErr?.code === '23P01' || msg.includes('no_overlapping_assigned_room_stays')) {
          throw new Error('Conflict: One or more selected physical rooms are already allocated for overlapping dates.');
        }
        if (txErr?.code === '23505' && msg.includes('idx_ota_bookings_unique_voucher')) {
          const dup = await this.validateOtaVoucher({ otaPlatform: platformId, otaVoucherId: voucherId });
          if (dup.existingBooking) {
            throw new DuplicateOtaVoucherError(
              `Duplicate OTA voucher '${voucherId}' already exists on ${platformName} (Booking #${dup.existingBooking.booking_reference}).`,
              dup.existingBooking
            );
          }
          throw new Error(`Duplicate OTA voucher '${voucherId}' already exists on ${platformName}.`);
        }
        throw txErr;
      } finally {
        client.release();
      }
    } else {
      // Isolated in-memory / VITEST execution path preserving identical validations & semantics
      await repo.ensureGuestsLoaded();
      const guest = repo.upsertGuestRecord({
        guestId: input.matchedGuestId,
        fullName: input.guestName,
        phone: input.guestPhone,
        email: input.guestEmail,
        idProofType: input.idProofType,
        idProofNumber: input.idProofNumber,
        nationality: input.nationality || 'Indian',
        cityOfOrigin: input.cityOfOrigin,
        purposeOfVisit: input.purposeOfVisit,
        notes: input.guestRemarks,
        incrementStays: true,
      });

      const primaryRoom = assignedRoomsList[0];
      const assignedNumbersArray = assignedRoomsList.map((r) => r.room_number);

      persistedBooking = {
        id: `bk-ota-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        booking_reference: bookingRef,
        guest_id: guest.id,
        guest_name: input.guestName.trim(),
        guest_phone: input.guestPhone.trim(),
        guest_email: input.guestEmail?.trim() || '',
        id_proof_type: input.idProofType?.trim() || undefined,
        id_proof_number: input.idProofNumber?.trim() || undefined,
        nationality: input.nationality || 'Indian',
        city_of_origin: input.cityOfOrigin?.trim(),
        purpose_of_visit: input.purposeOfVisit?.trim(),
        check_in_date: checkIn,
        check_out_date: checkOut,
        category_id: availCheck.category.id,
        category_name: availCheck.category.name,
        assigned_room_id: primaryRoom?.id,
        assigned_room_number: primaryRoom?.room_number,
        assigned_room_numbers: assignedNumbersArray.length > 0 ? assignedNumbersArray : undefined,
        booking_rooms: bookingRooms,
        adults_count: Number(input.adultsCount || 2),
        children_count: Number(input.childrenCount || 0),
        rooms_count: roomsCount,
        status: initialStatus,
        payment_status: initialOtaPaymentStatus,
        payment_method: isPrepaid ? 'online' : (payAtHotelCollected > 0 && input.paymentMethod ? input.paymentMethod : 'pay_at_hotel'),
        pricing_mode: pricingMode,
        subtotal_amount: subtotalAmount,
        room_charges_amount: subtotalAmount,
        tax_amount: taxAmount,
        additional_charges_amount: 0,
        total_amount: grossAmount,
        paid_amount: isPrepaid ? grossAmount : 0,
        booking_source: bookingSource,
        special_requests: mergedRequests,
        internal_notes: notesSummary,
        checked_in_at: initialStatus === 'checked_in' ? nowIso : undefined,
        room_assigned_by: primaryRoom ? session.name : undefined,
        ota_platform: platformId,
        ota_platform_name: platformName,
        ota_voucher_id: voucherId,
        ota_external_confirmation_no: input.externalConfirmationNo?.trim() || undefined,
        ota_booking_date: isValidIsoDate(input.otaBookingDate) ? input.otaBookingDate : undefined,
        ota_payment_responsibility: input.paymentResponsibility,
        ota_payment_reference: input.otaPaymentReference?.trim() || undefined,
        ota_currency: input.currency?.trim() || 'INR',
        ota_tax_supplied: taxSupplied,
        ota_settlement_status: settlementStatus,
        idempotency_key: cleanIdem,
        room_preference: input.roomPreference?.trim() || undefined,
        created_at: nowIso,
      };
    }

    // Commit post-persistence cache & realtime events
    repo.upsertBookingCache(persistedBooking);
    await repo.ensureGuestsLoaded();

    let counterPayment: PaymentRecord | undefined;
    if (!isPrepaid && payAtHotelCollected > 0) {
      const payMethod: PaymentMethod =
        input.paymentMethod === 'upi' || input.paymentMethod === 'card' || input.paymentMethod === 'cash'
          ? input.paymentMethod
          : 'cash';
      counterPayment = await repo.recordPayment(
        {
          booking_reference: persistedBooking.booking_reference,
          guest_name: persistedBooking.guest_name,
          amount: payAtHotelCollected,
          currency: input.currency?.trim() || 'INR',
          payment_method: payMethod,
          payment_purpose: payAtHotelCollected < grossAmount - 0.01 ? 'advance' : 'full',
          payment_reference: input.paymentReference,
          status: 'successful',
          paid_at: nowIso,
        },
        session.name
      );
      persistedBooking = repo.getBookingByReference(persistedBooking.booking_reference) || persistedBooking;
    }

    repo.broadcastEvent('booking_created', persistedBooking, session.name);
    repo.broadcastEvent('ota_booking_created', persistedBooking, session.name);
    if (persistedBooking.assigned_room_number) {
      repo.broadcastEvent('room_status_changed', { roomNumber: persistedBooking.assigned_room_number }, session.name);
    }

    return { reservation: persistedBooking, isIdempotentReplay: false, payment: counterPayment };
  }

  static async allocateRoomInventory(
    session: AuthSession,
    params: { bookingReference: string; roomNumbers: string[] }
  ): Promise<Booking> {
    if (!['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist'].includes(session.role)) {
      throw new Error(`Forbidden: Role '${session.role}' cannot allocate rooms.`);
    }
    await repo.ensureBookingsLoaded();
    const booking = repo.getBookingByReference(params.bookingReference);
    if (!booking) throw new Error(`Booking '${params.bookingReference}' not found.`);
    if (booking.status === 'cancelled' || booking.status === 'checked_out') {
      throw new Error(`Cannot allocate rooms for a ${booking.status} reservation.`);
    }

    const cleanNums = (params.roomNumbers || []).map((s) => String(s).trim()).filter(Boolean);
    if (cleanNums.length === 0) throw new Error('At least one physical room number is required.');
    if (new Set(cleanNums).size !== cleanNums.length) {
      throw new Error('Duplicate physical room numbers cannot be allocated to the same reservation.');
    }

    await this.checkRoomAvailability({
      categoryId: booking.category_id,
      checkInDate: booking.check_in_date,
      checkOutDate: booking.check_out_date,
      roomsCount: Math.max(booking.rooms_count || 1, cleanNums.length),
      preferredRoomNumbers: cleanNums,
      excludeBookingReference: booking.booking_reference,
    });

    const allocatedRooms = cleanNums.map((rn) => {
      const rm = repo.getRoomById(rn);
      if (!rm) throw new Error(`Physical room '${rn}' not found.`);
      return rm;
    });

    booking.assigned_room_id = allocatedRooms[0].id;
    booking.assigned_room_number = allocatedRooms[0].room_number;
    booking.assigned_room_numbers = allocatedRooms.map((r) => r.room_number);
    booking.room_assigned_by = session.name;
    booking.booking_rooms = allocatedRooms.map((rm, idx) => ({
      id: booking.booking_rooms?.[idx]?.id,
      room_id: rm.id,
      room_number: rm.room_number,
      category_id: rm.category_id || booking.category_id,
      category_name: rm.category_name || booking.category_name,
      price_per_night:
        booking.booking_rooms?.[idx]?.price_per_night ||
        Math.round(Number(booking.subtotal_amount || booking.total_amount || 0) / Math.max(1, allocatedRooms.length)),
      status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
      assigned_guest_name: booking.guest_name,
    }));

    await syncBookingToSupabase(booking);
    repo.upsertBookingCache(booking, session.name);
    repo.broadcastEvent('room_assigned', { booking, roomNumbers: booking.assigned_room_numbers }, session.name);
    repo.broadcastEvent('ota_booking_updated', booking, session.name);

    repo.recordAuditLog({
      action: 'OTA_ROOM_ALLOCATED',
      entityType: 'booking',
      entityId: booking.booking_reference,
      userId: session.userId,
      userName: session.name,
      userRole: session.role,
      details: `Allocated physical room(s) #${booking.assigned_room_numbers.join(', #')} to OTA booking ${booking.booking_reference}.`,
    });

    return booking;
  }

  static async modifyOtaBooking(
    session: AuthSession,
    params: {
      bookingReference: string;
      checkInDate?: string;
      checkOutDate?: string;
      categoryId?: string;
      roomsCount?: number;
      guestName?: string;
      guestPhone?: string;
      guestEmail?: string;
      adultsCount?: number;
      childrenCount?: number;
      specialRequests?: string;
      roomPreference?: string;
      paymentResponsibility?: OtaPaymentResponsibility;
      otaPaymentReference?: string;
      grossVoucherAmount?: number;
      modificationReason?: string;
    }
  ): Promise<Booking> {
    if (!['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist', 'Accounts'].includes(session.role)) {
      throw new Error(`Forbidden: Role '${session.role}' cannot modify OTA bookings.`);
    }

    await repo.ensureBookingsLoaded();
    const booking = repo.getBookingByReference(params.bookingReference);
    if (!booking) throw new Error(`Booking '${params.bookingReference}' not found.`);
    if (booking.status === 'cancelled' || booking.status === 'checked_out') {
      throw new Error(`Cannot modify a reservation in '${booking.status}' state.`);
    }

    const prevSnapshot = {
      check_in_date: booking.check_in_date,
      check_out_date: booking.check_out_date,
      category_id: booking.category_id,
      rooms_count: booking.rooms_count,
      total_amount: booking.total_amount,
      payment_responsibility: booking.ota_payment_responsibility,
    };

    const nextCheckIn = params.checkInDate || booking.check_in_date;
    const nextCheckOut = params.checkOutDate || booking.check_out_date;
    const nextCategoryId = params.categoryId || booking.category_id;
    const nextRoomsCount = Number(params.roomsCount ?? booking.rooms_count ?? 1);
    const nextAdults = Number(params.adultsCount ?? booking.adults_count ?? 2);
    const nextChildren = Number(params.childrenCount ?? booking.children_count ?? 0);

    const avail = await this.checkRoomAvailability({
      categoryId: nextCategoryId,
      checkInDate: nextCheckIn,
      checkOutDate: nextCheckOut,
      roomsCount: nextRoomsCount,
      adultsCount: nextAdults,
      childrenCount: nextChildren,
      excludeBookingReference: booking.booking_reference,
    });

    if (!avail.isAvailable) {
      throw new Error(
        `Unavailable: ${avail.category.name} has only ${avail.availableCount} room(s) available for ${nextCheckIn} to ${nextCheckOut}.`
      );
    }

    // Release existing physical room assignments if dates, category, or room count changed on a non-checked-in stay
    const stayShapeChanged =
      nextCheckIn !== booking.check_in_date ||
      nextCheckOut !== booking.check_out_date ||
      normalizeCategoryId(nextCategoryId) !== normalizeCategoryId(booking.category_id) ||
      nextRoomsCount !== booking.rooms_count;

    if (stayShapeChanged && booking.status === 'confirmed') {
      booking.assigned_room_id = undefined;
      booking.assigned_room_number = undefined;
      booking.assigned_room_numbers = [];
      booking.booking_rooms = Array.from({ length: nextRoomsCount }, () => ({
        category_id: avail.category.id,
        category_name: avail.category.name,
        price_per_night: Math.round(Number(booking.total_amount || 0) / Math.max(1, nextRoomsCount)),
        status: 'confirmed' as const,
        assigned_guest_name: params.guestName?.trim() || booking.guest_name,
      }));
    }

    booking.check_in_date = nextCheckIn;
    booking.check_out_date = nextCheckOut;
    booking.category_id = avail.category.id;
    booking.category_name = avail.category.name;
    booking.rooms_count = nextRoomsCount;
    booking.adults_count = nextAdults;
    booking.children_count = nextChildren;
    if (params.guestName?.trim()) booking.guest_name = params.guestName.trim();
    if (params.guestPhone?.trim()) booking.guest_phone = params.guestPhone.trim();
    if (params.guestEmail !== undefined) booking.guest_email = params.guestEmail.trim();
    if (params.specialRequests !== undefined) booking.special_requests = params.specialRequests.trim();
    if (params.roomPreference !== undefined) booking.room_preference = params.roomPreference.trim();

    if (params.grossVoucherAmount !== undefined && Number(params.grossVoucherAmount) > 0) {
      const nextGross = Math.round(Number(params.grossVoucherAmount) * 100) / 100;
      booking.total_amount = nextGross;
      if (!booking.ota_tax_supplied) {
        booking.subtotal_amount = nextGross;
        booking.room_charges_amount = nextGross;
        booking.tax_amount = 0;
      }
      if (booking.ota_payment_responsibility === 'prepaid_by_ota') {
        booking.paid_amount = nextGross;
      }
    }

    if (params.paymentResponsibility && params.paymentResponsibility !== booking.ota_payment_responsibility) {
      // Only allow changing payment responsibility if no real reception payments already recorded
      const realPaymentsSum = repo
        .getPayments()
        .filter((p) => p.booking_reference === booking.booking_reference && p.status === 'successful')
        .reduce((s, p) => s + Number(p.amount || 0), 0);

      if (realPaymentsSum > 0) {
        throw new Error(
          `Cannot switch payment responsibility: ₹${realPaymentsSum} has already been collected in the payments ledger.`
        );
      }

      booking.ota_payment_responsibility = params.paymentResponsibility;
      if (params.paymentResponsibility === 'prepaid_by_ota') {
        booking.payment_status = 'successful';
        booking.payment_method = 'online';
        booking.paid_amount = booking.total_amount;
        booking.ota_settlement_status = 'pending';
      } else {
        booking.payment_status = 'pay_at_hotel';
        booking.payment_method = 'pay_at_hotel';
        booking.paid_amount = 0;
        booking.ota_settlement_status = 'not_applicable';
      }
    }

    if (params.otaPaymentReference !== undefined) {
      booking.ota_payment_reference = params.otaPaymentReference.trim();
    }

    await syncBookingToSupabase(booking);

    const db = getSupabasePgPool();
    if (db) {
      await db.query(
        `UPDATE public.ota_bookings
         SET payment_responsibility = COALESCE($2, payment_responsibility),
             ota_payment_reference = COALESCE($3, ota_payment_reference),
             gross_voucher_amount = $4,
             settlement_status = COALESCE($5, settlement_status),
             modification_history = modification_history || $6::jsonb,
             updated_at = NOW()
         WHERE booking_reference = $1;`,
        [
          booking.booking_reference,
          booking.ota_payment_responsibility || null,
          booking.ota_payment_reference || null,
          booking.total_amount,
          booking.ota_settlement_status || null,
          JSON.stringify([
            {
              modifiedAt: new Date().toISOString(),
              modifiedBy: session.name,
              reason: params.modificationReason || 'Manager modification',
              previous: prevSnapshot,
            },
          ]),
        ]
      );
    }

    repo.upsertBookingCache(booking, session.name);
    repo.broadcastEvent('ota_booking_updated', booking, session.name);

    repo.recordAuditLog({
      action: 'OTA_BOOKING_MODIFIED',
      entityType: 'booking',
      entityId: booking.booking_reference,
      userId: session.userId,
      userName: session.name,
      userRole: session.role,
      details: `Modified OTA booking ${booking.booking_reference} (${nextCheckIn} -> ${nextCheckOut}, ${avail.category.name} x${nextRoomsCount}).`,
      previousValue: prevSnapshot,
      newValue: {
        check_in_date: nextCheckIn,
        check_out_date: nextCheckOut,
        category_id: avail.category.id,
        rooms_count: nextRoomsCount,
        total_amount: booking.total_amount,
      },
    });

    return booking;
  }

  static async updateOtaBooking(session: AuthSession, params: Parameters<typeof OtaBookingService.modifyOtaBooking>[1]) {
    return this.modifyOtaBooking(session, params);
  }

  static async cancelOtaBooking(
    session: AuthSession,
    params: { bookingReference: string; reason: string; markNoShow?: boolean }
  ): Promise<Booking> {
    if (!['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist'].includes(session.role)) {
      throw new Error(`Forbidden: Role '${session.role}' cannot cancel OTA reservations.`);
    }
    if (!params.reason?.trim()) {
      throw new Error('A cancellation or no-show reason is required.');
    }

    await repo.ensureBookingsLoaded();
    const booking = repo.getBookingByReference(params.bookingReference);
    if (!booking) throw new Error(`Booking '${params.bookingReference}' not found.`);
    if (booking.status === 'checked_out') {
      throw new Error('Cannot cancel a stay that has already checked out.');
    }
    if (booking.status === 'cancelled' || booking.status === 'no_show') {
      return booking;
    }

    const nextStatus = params.markNoShow ? 'no_show' : 'cancelled';
    booking.cancellation_reason = params.reason.trim();
    const updated = await repo.updateBookingStatus(
      booking.booking_reference,
      nextStatus,
      `${booking.internal_notes || ''}\n${nextStatus.toUpperCase()} by ${session.name}: ${params.reason.trim()}`.trim(),
      session.name
    );

    if (!updated) throw new Error('Failed to cancel booking.');

    const db = getSupabasePgPool();
    if (db) {
      await db.query(
        `UPDATE public.ota_bookings
         SET status = $2,
             modification_history = modification_history || $3::jsonb,
             updated_at = NOW()
         WHERE booking_reference = $1;`,
        [
          booking.booking_reference,
          nextStatus,
          JSON.stringify([{ action: nextStatus, reason: params.reason.trim(), actor: session.name, at: new Date().toISOString() }]),
        ]
      );
    }

    repo.broadcastEvent('ota_booking_updated', updated, session.name);
    repo.recordAuditLog({
      action: params.markNoShow ? 'OTA_BOOKING_NO_SHOW' : 'OTA_BOOKING_CANCELLED',
      entityType: 'booking',
      entityId: booking.booking_reference,
      userId: session.userId,
      userName: session.name,
      userRole: session.role,
      details: `${nextStatus.toUpperCase()} OTA booking ${booking.booking_reference} (${booking.ota_platform_name || booking.booking_source} Voucher: ${booking.ota_voucher_id || booking.booking_reference}). Reason: ${params.reason.trim()}`,
    });

    return updated;
  }

  static async getOtaBookingDetails(refOrVoucher: string) {
    await Promise.all([repo.ensureBookingsLoaded(), repo.ensurePaymentsLoaded(), repo.ensureFolioChargesLoaded()]);
    const needle = String(refOrVoucher || '').trim().toLowerCase();
    const booking = repo
      .getBookings()
      .find(
        (b) =>
          b.booking_reference.toLowerCase() === needle ||
          String(b.ota_voucher_id || '').toLowerCase() === needle
      );

    if (!booking) return null;

    const payments = repo.getPayments().filter((p) => p.booking_reference === booking.booking_reference);
    const folioCharges = repo.getFolioCharges(booking.booking_reference);

    let settlements: OtaSettlementRecord[] = [];
    const db = getSupabasePgPool();
    if (db) {
      const sRes = await db.query(
        `SELECT id, ota_booking_id, booking_id, booking_reference, ota_platform, ota_voucher_id,
                gross_booking_amount::float as gross_booking_amount,
                commission_amount::float as commission_amount,
                commission_tax::float as commission_tax,
                adjustments_amount::float as adjustments_amount,
                settlement_amount::float as settlement_amount,
                settlement_date::text as settlement_date,
                settlement_reference, reconciliation_status, notes, recorded_by, created_at
         FROM public.ota_settlements
         WHERE booking_reference = $1
         ORDER BY created_at DESC;`,
        [booking.booking_reference]
      );
      settlements = sRes.rows;
    }

    return {
      booking,
      payments,
      folioCharges,
      settlements,
    };
  }

  static async reconcileOtaSettlement(
    session: AuthSession,
    params: {
      bookingReference: string;
      grossBookingAmount: number;
      commissionAmount: number;
      commissionTax?: number;
      adjustmentsAmount?: number;
      settlementAmount: number;
      settlementDate: string;
      settlementReference: string;
      reconciliationStatus: 'partially_settled' | 'settled' | 'disputed';
      notes?: string;
    }
  ) {
    if (!['Super Admin', 'Hotel Manager', 'Accounts'].includes(session.role)) {
      throw new Error(`Forbidden: Role '${session.role}' cannot reconcile OTA bank settlements.`);
    }

    if (!params.settlementReference?.trim()) {
      throw new Error('Bank settlement / OTA statement reference number is required.');
    }
    if (!isValidIsoDate(params.settlementDate)) {
      throw new Error('Valid settlement date (YYYY-MM-DD) is required.');
    }

    if (!['partially_settled', 'settled', 'disputed'].includes(params.reconciliationStatus)) {
      throw new Error('Reconciliation status must be settled, partially_settled, or disputed.');
    }

    const gross = Number(params.grossBookingAmount);
    const commission = Number(params.commissionAmount || 0);
    const commTax = Number(params.commissionTax || 0);
    const adjustments = Number(params.adjustmentsAmount || 0);
    const settledAmt = Number(params.settlementAmount);

    if (
      !Number.isFinite(gross) ||
      gross < 0 ||
      !Number.isFinite(commission) ||
      commission < 0 ||
      !Number.isFinite(commTax) ||
      commTax < 0 ||
      !Number.isFinite(adjustments) ||
      !Number.isFinite(settledAmt) ||
      settledAmt < 0
    ) {
      throw new Error('Settlement financial amounts must be valid non-negative numbers.');
    }

    await repo.ensureBookingsLoaded();
    const booking = repo.getBookingByReference(params.bookingReference);
    if (!booking) throw new Error(`Booking '${params.bookingReference}' not found.`);

    const db = getSupabasePgPool();
    let settlementRecord: OtaSettlementRecord | null = null;

    if (db) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');

        // Ensure ota_bookings row exists even for older bookings
        let obRes = await client.query(
          `SELECT id, booking_id, ota_platform, ota_voucher_id FROM public.ota_bookings WHERE booking_reference = $1 LIMIT 1 FOR UPDATE;`,
          [booking.booking_reference]
        );

        if (obRes.rows.length === 0) {
          const bkRes = await client.query(`SELECT id FROM public.bookings WHERE booking_reference = $1 LIMIT 1;`, [booking.booking_reference]);
          if (bkRes.rows.length === 0) throw new Error('Booking missing from PostgreSQL database.');
          const bkId = bkRes.rows[0].id;
          const plat = normalizePlatformId(booking.ota_platform || booking.booking_source || 'other_ota');
          const insOb = await client.query(
            `INSERT INTO public.ota_bookings (
              booking_id, booking_reference, hotel_id, ota_platform, ota_platform_name, ota_voucher_id,
              payment_responsibility, currency, gross_voucher_amount, tax_amount, tax_supplied, settlement_status, status
            ) VALUES ($1, $2, 'sri-tayi-grand', $3, $4, $5, $6, 'INR', $7, $8, $9, 'pending', $10)
            RETURNING id, booking_id, ota_platform, ota_voucher_id;`,
            [
              bkId,
              booking.booking_reference,
              plat,
              booking.ota_platform_name || plat,
              booking.ota_voucher_id || booking.booking_reference,
              booking.ota_payment_responsibility || 'prepaid_by_ota',
              booking.total_amount,
              booking.tax_amount || 0,
              Boolean(booking.ota_tax_supplied),
              booking.status,
            ]
          );
          obRes = insOb;
        }

        const obRow = obRes.rows[0];
        const sIns = await client.query(
          `INSERT INTO public.ota_settlements (
            ota_booking_id, booking_id, booking_reference, ota_platform, ota_voucher_id,
            gross_booking_amount, commission_amount, commission_tax, adjustments_amount,
            settlement_amount, settlement_date, settlement_reference, reconciliation_status,
            notes, recorded_by, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW())
          RETURNING *;`,
          [
            obRow.id,
            obRow.booking_id,
            booking.booking_reference,
            obRow.ota_platform,
            obRow.ota_voucher_id,
            gross,
            commission,
            commTax,
            adjustments,
            settledAmt,
            params.settlementDate,
            params.settlementReference.trim(),
            params.reconciliationStatus,
            params.notes?.trim() || null,
            session.name,
          ]
        );
        const r = sIns.rows[0];
        settlementRecord = {
          id: r.id,
          ota_booking_id: r.ota_booking_id,
          booking_id: r.booking_id,
          booking_reference: r.booking_reference,
          ota_platform: r.ota_platform,
          ota_voucher_id: r.ota_voucher_id,
          gross_booking_amount: Number(r.gross_booking_amount),
          commission_amount: Number(r.commission_amount),
          commission_tax: Number(r.commission_tax),
          adjustments_amount: Number(r.adjustments_amount),
          settlement_amount: Number(r.settlement_amount),
          settlement_date: String(r.settlement_date),
          settlement_reference: r.settlement_reference,
          reconciliation_status: r.reconciliation_status,
          notes: r.notes || undefined,
          recorded_by: r.recorded_by,
          created_at: new Date(r.created_at).toISOString(),
        };

        await client.query(
          `UPDATE public.ota_bookings
           SET settlement_status = $2,
               commission_amount = $3,
               commission_tax = $4,
               adjustments_amount = $5,
               settlement_amount = $6,
               settlement_date = $7,
               settlement_reference = $8,
               settlement_notes = $9,
               reconciled_by = $10,
               reconciled_at = NOW(),
               updated_at = NOW()
           WHERE id = $1;`,
          [
            obRow.id,
            params.reconciliationStatus,
            commission,
            commTax,
            adjustments,
            settledAmt,
            params.settlementDate,
            params.settlementReference.trim(),
            params.notes?.trim() || null,
            session.name,
          ]
        );

        await client.query(
          `UPDATE public.bookings SET ota_settlement_status = $2, updated_at = NOW() WHERE id = $1;`,
          [obRow.booking_id, params.reconciliationStatus]
        );

        await client.query(
          `INSERT INTO public.audit_logs (id, action, entity_name, entity_id, user_name, user_role, category, details, created_at)
           VALUES (gen_random_uuid(), 'OTA_SETTLEMENT_RECONCILED', 'booking', $1, $2, $3, 'finance', $4, NOW());`,
          [
            booking.booking_reference,
            session.name,
            session.role,
            `Reconciled OTA settlement for ${booking.booking_reference}: Gross ₹${gross}, Commission ₹${commission} (+Tax ₹${commTax}), Net Settled ₹${settledAmt} (${params.reconciliationStatus}, Ref: ${params.settlementReference.trim()})`,
          ]
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } else {
      settlementRecord = {
        id: `settle-${Date.now()}`,
        ota_booking_id: booking.id,
        booking_id: booking.id,
        booking_reference: booking.booking_reference,
        ota_platform: booking.ota_platform || booking.booking_source || 'other_ota',
        ota_voucher_id: booking.ota_voucher_id || booking.booking_reference,
        gross_booking_amount: gross,
        commission_amount: commission,
        commission_tax: commTax,
        adjustments_amount: adjustments,
        settlement_amount: settledAmt,
        settlement_date: params.settlementDate,
        settlement_reference: params.settlementReference.trim(),
        reconciliation_status: params.reconciliationStatus,
        notes: params.notes?.trim() || undefined,
        recorded_by: session.name,
        created_at: new Date().toISOString(),
      };
    }

    booking.ota_settlement_status = params.reconciliationStatus;
    booking.ota_commission_amount = commission;
    booking.ota_commission_tax = commTax;
    booking.ota_adjustments_amount = adjustments;
    booking.ota_settlement_amount = settledAmt;
    booking.ota_settlement_date = params.settlementDate;
    booking.ota_settlement_reference = params.settlementReference.trim();
    booking.ota_settlement_notes = params.notes?.trim() || undefined;
    booking.ota_reconciled_by = session.name;
    booking.ota_reconciled_at = new Date().toISOString();

    repo.upsertBookingCache(booking, session.name);
    repo.broadcastEvent('ota_settlement_updated', { booking, settlement: settlementRecord }, session.name);

    return { booking, settlement: settlementRecord };
  }
}
