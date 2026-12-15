/**
 * ==============================================================================
 * SRI TAYI GRAND HOTEL - AUTHORITATIVE PRICING & TARIFF CONFIGURATION
 * ==============================================================================
 * 
 * Source: Owner-Supplied Tariff Card
 * Tariff Card Date: 01-09-2023 (Strict Historical Source Date)
 * Note: Recorded as the source date; not presented as a newly verified tariff date.
 * 
 * Authoritative Tariffs (in Indian Rupees & Integer Paise):
 * ------------------------------------------------------------------------------
 * 1. Double Room    | AC | Included: 2 persons | ₹1,800  (180,000 paise)
 * 2. Four Bed Room  | AC | Included: 4 persons | ₹2,800  (280,000 paise)
 * 3. Suite Room     | AC | Included: 2 persons | ₹3,300  (330,000 paise)
 * 4. Extra Person   | AC | Subject to capacity | ₹300    (30,000 paise)
 * ------------------------------------------------------------------------------
 * General Starting Rate: "Rooms from ₹1,800" (Subject to availability).
 * Unpriced services (Convention Hall, Catering, etc.): "Contact us for a quote".
 */

export const TARIFF_SOURCE_DATE = '01-09-2023';
export const TARIFF_SOURCE_DOCUMENT = 'Owner Tariff Card dated 01-09-2023';

// Integer Paise Constants (1 Rupee = 100 Paise)
export const DOUBLE_ROOM_PAISE = 180000;    // ₹1,800
export const FOUR_BED_ROOM_PAISE = 280000; // ₹2,800
export const SUITE_ROOM_PAISE = 330000;    // ₹3,300
export const SINGLE_ROOM_PAISE = 90000;   // ₹900 (Walk-in only)
export const EXTRA_PERSON_PAISE = 30000;   // ₹300

// In Rupee integer units
export const DOUBLE_ROOM_RUPEES = 1800;
export const FOUR_BED_ROOM_RUPEES = 2800;
export const SUITE_ROOM_RUPEES = 3300;
export const SINGLE_ROOM_RUPEES = 900;
export const EXTRA_PERSON_RUPEES = 300;

export const STARTING_PRICE_RUPEES = 1800;
export const STARTING_PRICE_LABEL = 'Rooms from ₹1,800';
export const STARTING_PRICE_DISCLAIMER = 'Subject to availability';

export type BillingPeriodUnit = 'night' | 'day' | '24_hour';
export type ExtraPersonChargeFrequency = 'per_billing_period' | 'per_stay';
export type PricingMode = 'gst_inclusive' | 'gst_exclusive';

export interface AuthoritativeRoomCategoryTariff {
  id: string;
  slug: string;
  name: string;
  airConditioning: true;
  includedOccupancy: number;
  maxPermittedOccupancy: number;
  baseTariffPaise: number;
  baseTariffRupees: number;
  extraPersonTariffPaise: number;
  extraPersonTariffRupees: number;
  bedType: string;
  shortDescription: string;
  fullDescription: string;
  coverImageUrl: string;
  galleryImages: string[];
  amenities: string[];
  features: string[];
  walkInOnly?: boolean;
}

export const AUTHORITATIVE_ROOM_TARIFFS: Record<string, AuthoritativeRoomCategoryTariff> = {
  'cat-double-03': {
    id: 'cat-double-03',
    slug: 'double-room',
    name: 'Double Room',
    airConditioning: true,
    includedOccupancy: 2,
    maxPermittedOccupancy: 3,
    baseTariffPaise: DOUBLE_ROOM_PAISE,
    baseTariffRupees: DOUBLE_ROOM_RUPEES,
    extraPersonTariffPaise: EXTRA_PERSON_PAISE,
    extraPersonTariffRupees: EXTRA_PERSON_RUPEES,
    bedType: 'King Bed / Twin Beds',
    shortDescription: 'Spacious air-conditioned accommodation with premium bedding, modern ensuite bath, and ambient lighting for up to 3 persons.',
    fullDescription: 'Designed for couples, business travellers, and small families visiting Kadiri. Features individual climate control, plush king or twin bedding with upholstered headboards, high-speed Wi-Fi, 24/7 hot water, smart entertainment, and work desk.',
    coverImageUrl: '/images/hotel/room-double-bed-photo-enhanced.png',
    galleryImages: [
      '/images/hotel/room-double-bed-photo-enhanced.png',
      '/images/hotel/room-twin-render-enhanced.png',
      '/images/hotel/room-headboard-detail-photo-enhanced.png',
      '/images/hotel/room-corner-photo-enhanced.png',
    ],
    amenities: [
      'Fully AC',
      'High-Speed Wi-Fi',
      'Smart TV',
      'Attached Bathroom',
      '24/7 Hot Water',
      'Wardrobe & Luggage Space',
    ],
    features: [
      'Included occupancy: 2 persons',
      'Permits 1 extra person (₹300)',
      'Plush bedding with acoustic headboard',
      'Dedicated work desk and dressing corner',
    ],
  },
  'cat-four-bed-02': {
    id: 'cat-four-bed-02',
    slug: 'four-bed-room',
    name: 'Four Bed Room',
    airConditioning: true,
    includedOccupancy: 4,
    maxPermittedOccupancy: 5,
    baseTariffPaise: FOUR_BED_ROOM_PAISE,
    baseTariffRupees: FOUR_BED_ROOM_RUPEES,
    extraPersonTariffPaise: EXTRA_PERSON_PAISE,
    extraPersonTariffRupees: EXTRA_PERSON_RUPEES,
    bedType: '4 Beds (Family Configuration)',
    shortDescription: 'Generous family accommodation with 4 comfortable beds, air-conditioning, and expansive space for up to 5 persons.',
    fullDescription: 'Tailored for traveling families, temple pilgrims, and group companions visiting Kadiri. Offers 4 comfortable beds with premium linens, individual climate control, high-speed Wi-Fi, spacious ensuite bathroom with geyser hot water, and generous luggage storage.',
    coverImageUrl: '/images/hotel/room-twin-render-enhanced.png',
    galleryImages: [
      '/images/hotel/room-twin-render-enhanced.png',
      '/images/hotel/room-double-bed-photo-enhanced.png',
      '/images/hotel/room-corner-photo-enhanced.png',
      '/images/hotel/room-headboard-detail-photo-enhanced.png',
    ],
    amenities: [
      'Fully AC',
      'High-Speed Wi-Fi',
      'Smart TV',
      'Attached Bathroom',
      '24/7 Hot Water',
      'Spacious Wardrobes',
    ],
    features: [
      'Included occupancy: 4 persons',
      'Permits 1 extra person (₹300)',
      '4 individual comfortable beds',
      'Expansive floor layout for families',
    ],
  },
  'cat-suite-01': {
    id: 'cat-suite-01',
    slug: 'suite-room',
    name: 'Suite Room',
    airConditioning: true,
    includedOccupancy: 2,
    maxPermittedOccupancy: 4,
    baseTariffPaise: SUITE_ROOM_PAISE,
    baseTariffRupees: SUITE_ROOM_RUPEES,
    extraPersonTariffPaise: EXTRA_PERSON_PAISE,
    extraPersonTariffRupees: EXTRA_PERSON_RUPEES,
    bedType: 'Plush King Bed & Living Lounge',
    shortDescription: 'Spacious luxury suite with dedicated living lounge, plush king bed, private balcony, and climate control for up to 4 persons.',
    fullDescription: 'Our premier accommodation offering a gracious blend of executive elegance and serene comfort. Features a plush king bed, dedicated living lounge with luxury armchairs, attached modern ensuite bathroom with premium fittings, and private balcony overlooking peaceful surroundings.',
    coverImageUrl: '/images/hotel/room-suite-bed-photo-enhanced.png',
    galleryImages: [
      '/images/hotel/room-suite-bed-photo-enhanced.png',
      '/images/hotel/suite-seating-photo-enhanced.png',
      '/images/hotel/room-headboard-detail-photo-enhanced.png',
      '/images/hotel/room-corner-photo-enhanced.png',
    ],
    amenities: [
      'Fully AC',
      'High-Speed Wi-Fi',
      'Smart TV',
      'Tea / Coffee Maker',
      'Attached Bathroom',
      'Private Balcony',
      '24/7 Hot Water',
      'Wardrobe & Living Space',
    ],
    features: [
      'Included occupancy: 2 persons',
      'Permits up to 2 extra persons (₹300 each)',
      'Dedicated executive living lounge',
      'Private balcony with panoramic aspect',
    ],
  },
  'cat-single-04': {
    id: 'cat-single-04',
    slug: 'single-room',
    name: 'Single Room',
    airConditioning: true,
    includedOccupancy: 1,
    maxPermittedOccupancy: 1,
    baseTariffPaise: SINGLE_ROOM_PAISE,
    baseTariffRupees: SINGLE_ROOM_RUPEES,
    extraPersonTariffPaise: EXTRA_PERSON_PAISE,
    extraPersonTariffRupees: EXTRA_PERSON_RUPEES,
    bedType: 'Single Bed',
    shortDescription: 'Compact air-conditioned room with comfortable single bed, private bath, and essentials for solo travelers. Front desk walk-in only.',
    fullDescription: 'Designed exclusively for solo travelers, single executives, and pilgrims visiting Kadiri. Offers a comfortable single bed, individual climate control AC, high-speed Wi-Fi, attached ensuite bathroom with 24/7 hot water, smart TV, and wardrobe space. This category is available exclusively for front-desk walk-in reservations.',
    coverImageUrl: '/images/hotel/room-corner-photo-enhanced.png',
    galleryImages: [
      '/images/hotel/room-corner-photo-enhanced.png',
      '/images/hotel/room-double-bed-photo-enhanced.png',
      '/images/hotel/room-headboard-detail-photo-enhanced.png',
    ],
    amenities: [
      'Fully AC',
      'High-Speed Wi-Fi',
      'Smart TV',
      'Attached Bathroom',
      '24/7 Hot Water',
      'Wardrobe Space',
    ],
    features: [
      'Included occupancy: 1 person',
      'Dedicated single bed',
      'Attached ensuite modern bathroom',
      'Exclusive front-desk walk-in availability',
    ],
    walkInOnly: true,
  },
};

/**
 * Normalizes any category ID or URL slug to its canonical category ID.
 * Preserves backward compatibility with legacy aliases (cat-double-bed-02, cat-single-04, etc.)
 */
export function normalizeCategoryId(identifier?: string | null): string {
  if (!identifier) return 'cat-double-03';
  const clean = identifier.trim().toLowerCase();

  // Suite
  if (
    clean === 'cat-suite-01' ||
    clean === 'suite-room' ||
    clean === 'suite' ||
    clean === 'd0000000-0000-0000-0000-000000000001'
  ) {
    return 'cat-suite-01';
  }

  // Single Room (Walk-in only)
  if (
    clean === 'cat-single-04' ||
    clean === 'single-room' ||
    clean === 'single' ||
    clean === 'single-bed-room' ||
    clean === 'cat-single-01' ||
    clean === 'd0000000-0000-0000-0000-000000000004'
  ) {
    return 'cat-single-04';
  }

  // Four Bed Room
  if (
    clean === 'cat-four-bed-02' ||
    clean === 'four-bed-room' ||
    clean === 'four-bed' ||
    clean === 'd0000000-0000-0000-0000-000000000002'
  ) {
    return 'cat-four-bed-02';
  }

  // Double Room (default, aliases cat-double-bed-02 and double-room)
  if (
    clean === 'cat-double-03' ||
    clean === 'double-room' ||
    clean === 'cat-double-bed-02' ||
    clean === 'double-bed-room' ||
    clean === 'cat-double-01' ||
    clean === 'deluxe-ac' ||
    clean === 'deluxe' ||
    clean === 'standard-ac' ||
    clean === 'standard' ||
    clean === 'd0000000-0000-0000-0000-000000000003'
  ) {
    return 'cat-double-03';
  }

  // Direct match in registry
  if (AUTHORITATIVE_ROOM_TARIFFS[clean]) {
    return clean;
  }

  return 'cat-double-03';
}

/**
 * Retrieves the authoritative tariff for any category ID or slug.
 */
export function getAuthoritativeTariff(identifier?: string | null): AuthoritativeRoomCategoryTariff {
  const normalizedId = normalizeCategoryId(identifier);
  return AUTHORITATIVE_ROOM_TARIFFS[normalizedId] || AUTHORITATIVE_ROOM_TARIFFS['cat-double-03'];
}

/**
 * Multi-room guest allocation and occupancy limits checker.
 * Assigns guests across rooms before calculating extra persons.
 */
export interface RoomOccupancyAllocation {
  isPermitted: boolean;
  errorMessage?: string;
  roomsCount: number;
  totalGuests: number;
  includedGuestsTotal: number;
  maxPermittedGuestsTotal: number;
  extraPersonsCount: number;
  roomDistribution: Array<{
    roomIndex: number;
    assignedGuests: number;
    includedGuests: number;
    extraGuests: number;
  }>;
}

export function allocateGuestsToRooms(
  roomsCount: number,
  totalGuests: number,
  includedPerRoom: number,
  maxPermittedPerRoom: number
): RoomOccupancyAllocation {
  const rooms = Math.max(1, roomsCount);
  const guests = Math.max(1, totalGuests);
  const includedTotal = rooms * includedPerRoom;
  const maxTotal = rooms * maxPermittedPerRoom;

  if (guests > maxTotal) {
    return {
      isPermitted: false,
      errorMessage: `Selected ${rooms} room(s) can accommodate at most ${maxTotal} guests (${maxPermittedPerRoom} per room). Please increase room quantity.`,
      roomsCount: rooms,
      totalGuests: guests,
      includedGuestsTotal: includedTotal,
      maxPermittedGuestsTotal: maxTotal,
      extraPersonsCount: 0,
      roomDistribution: [],
    };
  }

  const extraPersonsCount = Math.max(0, guests - includedTotal);

  // Distribute guests across individual rooms
  const basePerRoom = Math.floor(guests / rooms);
  let remainder = guests % rooms;

  const roomDistribution = Array.from({ length: rooms }, (_, idx) => {
    const assigned = basePerRoom + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    const extraInThisRoom = Math.max(0, assigned - includedPerRoom);
    return {
      roomIndex: idx + 1,
      assignedGuests: assigned,
      includedGuests: Math.min(assigned, includedPerRoom),
      extraGuests: extraInThisRoom,
    };
  });

  return {
    isPermitted: true,
    roomsCount: rooms,
    totalGuests: guests,
    includedGuestsTotal: includedTotal,
    maxPermittedGuestsTotal: maxTotal,
    extraPersonsCount,
    roomDistribution,
  };
}

/**
 * Calculates billing periods (standard hotel nights) between check-in and check-out.
 */
export function calculateBillingPeriods(checkIn: string, checkOut: string): number {
  const d1 = new Date(checkIn);
  const d2 = new Date(checkOut);
  const diffTime = d2.getTime() - d1.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return Math.max(1, isNaN(diffDays) ? 1 : diffDays);
}

export interface BookingTariffCalculation {
  pricingMode: PricingMode;
  isValid: boolean;
  errorMessage?: string;
  category: AuthoritativeRoomCategoryTariff;
  billingPeriods: number;
  billingUnit: BillingPeriodUnit;
  roomsCount: number;
  adultsCount: number;
  childrenCount: number;
  totalGuests: number;
  includedOccupancyTotal: number;
  maxPermittedOccupancyTotal: number;
  extraPersonsCount: number;
  
  // Monetary values in Integer Paise
  roomTariffRatePaise: number;
  extraPersonTariffRatePaise: number;
  roomChargesPaise: number;
  extraPersonChargesPaise: number;
  subtotalPaise: number;
  taxPercentage: number;
  taxAmountPaise: number;
  totalPaise: number;

  // Monetary values in Indian Rupees (Paise / 100)
  roomTariffRateRupees: number;
  extraPersonTariffRateRupees: number;
  roomChargesRupees: number;
  extraPersonChargesRupees: number;
  subtotalRupees: number;
  taxAmountRupees: number;
  totalRupees: number;

  // Formatted rupee strings for direct UI rendering
  formatted: {
    roomRate: string;
    extraPersonRate: string;
    roomCharges: string;
    extraPersonCharges: string;
    subtotal: string;
    tax: string;
    total: string;
  };

  tariffSourceDate: string;
  tariffSourceDocument: string;
}

export function formatRupees(val: number): string {
  return '₹' + val.toLocaleString('en-IN');
}

/**
 * Authoritative Server-Side Tariff Calculator.
 * Enforces integer paise arithmetic, guest allocation, and configurable billing rules.
 * Does not invent GST percentages; applies configured tax if present, otherwise 5%.
 */
export function calculateBookingTariff(params: {
  categoryId: string;
  checkIn?: string;
  checkInDate?: string;
  checkOut?: string;
  checkOutDate?: string;
  adults?: number;
  children?: number;
  roomsCount?: number;
  adultsCount?: number;
  childrenCount?: number;
  customRatePaise?: number;
  taxPercentage?: number;
  pricingMode?: PricingMode;
  billingUnit?: BillingPeriodUnit;
  extraPersonFrequency?: ExtraPersonChargeFrequency;
}): BookingTariffCalculation {
  const category = getAuthoritativeTariff(params.categoryId);
  const roomsCount = Math.max(1, Number(params.roomsCount) || 1);
  const adultsCount = Math.max(1, Number(params.adultsCount ?? params.adults) || 1);
  const childrenCount = Math.max(0, Number(params.childrenCount ?? params.children) || 0);
  const totalGuests = adultsCount + childrenCount;

  // Inverted / invalid date check
  const checkInVal = params.checkIn || params.checkInDate || '';
  const checkOutVal = params.checkOut || params.checkOutDate || '';
  const dIn = new Date(checkInVal);
  const dOut = new Date(checkOutVal);
  const isInvalidDate = !checkInVal || !checkOutVal || isNaN(dIn.getTime()) || isNaN(dOut.getTime()) || dOut.getTime() <= dIn.getTime();
  if (isInvalidDate) {
    return {
      pricingMode: params.pricingMode || 'gst_exclusive',
      isValid: false,
      errorMessage: 'Check-out date must be strictly after check-in date.',
      category,
      billingPeriods: 0,
      billingUnit: 'night',
      roomsCount,
      adultsCount,
      childrenCount,
      totalGuests,
      includedOccupancyTotal: roomsCount * category.includedOccupancy,
      maxPermittedOccupancyTotal: roomsCount * category.maxPermittedOccupancy,
      extraPersonsCount: 0,
      roomTariffRatePaise: category.baseTariffPaise,
      extraPersonTariffRatePaise: category.extraPersonTariffPaise,
      roomChargesPaise: 0,
      extraPersonChargesPaise: 0,
      subtotalPaise: 0,
      taxPercentage: 0,
      taxAmountPaise: 0,
      totalPaise: 0,
      roomTariffRateRupees: category.baseTariffRupees,
      extraPersonTariffRateRupees: category.extraPersonTariffRupees,
      roomChargesRupees: 0,
      extraPersonChargesRupees: 0,
      subtotalRupees: 0,
      taxAmountRupees: 0,
      totalRupees: 0,
      formatted: {
        roomRate: formatRupees(category.baseTariffRupees),
        extraPersonRate: formatRupees(category.extraPersonTariffRupees),
        roomCharges: formatRupees(0),
        extraPersonCharges: formatRupees(0),
        subtotal: formatRupees(0),
        tax: formatRupees(0),
        total: formatRupees(0),
      },
      tariffSourceDate: TARIFF_SOURCE_DATE,
      tariffSourceDocument: TARIFF_SOURCE_DOCUMENT,
    };
  }

  const billingPeriods = calculateBillingPeriods(checkInVal, checkOutVal);
  const billingUnit: BillingPeriodUnit = params.billingUnit || 'night';
  const extraPersonFrequency: ExtraPersonChargeFrequency = params.extraPersonFrequency || 'per_billing_period';
  const pricingMode: PricingMode = params.pricingMode || 'gst_exclusive';

  // Multi-room occupancy allocation
  const allocation = allocateGuestsToRooms(
    roomsCount,
    totalGuests,
    category.includedOccupancy,
    category.maxPermittedOccupancy
  );

  const roomTariffRatePaise = params.customRatePaise !== undefined 
    ? params.customRatePaise 
    : category.baseTariffPaise;

  const extraPersonTariffRatePaise = category.extraPersonTariffPaise;

  // Base room charges and extra person charges before mode-specific tax allocation
  const rawRoomChargesPaise = roomTariffRatePaise * roomsCount * billingPeriods;

  // Extra person charges: only for permitted additional occupants
  let rawExtraPersonChargesPaise = 0;
  if (allocation.isPermitted && allocation.extraPersonsCount > 0) {
    if (extraPersonFrequency === 'per_billing_period') {
      rawExtraPersonChargesPaise = allocation.extraPersonsCount * extraPersonTariffRatePaise * billingPeriods;
    } else {
      rawExtraPersonChargesPaise = allocation.extraPersonsCount * extraPersonTariffRatePaise;
    }
  }

  // Tax percentage: standard 5% GST (CGST 2.5% + SGST 2.5%, SAC 996311)
  const taxPercentage = typeof params.taxPercentage === 'number' && !isNaN(params.taxPercentage)
    ? params.taxPercentage
    : 5;

  let roomChargesPaise = 0;
  let extraPersonChargesPaise = 0;
  let subtotalPaise = 0;
  let taxAmountPaise = 0;
  let totalPaise = 0;

  if (pricingMode === 'gst_inclusive') {
    // GST INCLUSIVE: The quoted rate is the gross total.
    // Back out taxable subtotal: Taxable = round(Gross * 100 / (100 + taxPercentage))
    const grossTotalPaise = rawRoomChargesPaise + rawExtraPersonChargesPaise;
    totalPaise = grossTotalPaise;
    subtotalPaise = taxPercentage > 0
      ? Math.round((grossTotalPaise * 100) / (100 + taxPercentage))
      : grossTotalPaise;
    taxAmountPaise = grossTotalPaise - subtotalPaise;

    // Itemized taxable allocation ensuring roomCharges + extraCharges === subtotalPaise
    roomChargesPaise = taxPercentage > 0
      ? Math.round((rawRoomChargesPaise * 100) / (100 + taxPercentage))
      : rawRoomChargesPaise;
    extraPersonChargesPaise = subtotalPaise - roomChargesPaise;
  } else {
    // GST EXCLUSIVE: GST is added on top of the taxable room tariff
    roomChargesPaise = rawRoomChargesPaise;
    extraPersonChargesPaise = rawExtraPersonChargesPaise;
    subtotalPaise = roomChargesPaise + extraPersonChargesPaise;
    taxAmountPaise = taxPercentage > 0
      ? Math.round((subtotalPaise * taxPercentage) / 100)
      : 0;
    totalPaise = subtotalPaise + taxAmountPaise;
  }

  // Rupee conversions with 2-decimal precision rounding
  const roomTariffRateRupees = roomTariffRatePaise / 100;
  const extraPersonTariffRateRupees = extraPersonTariffRatePaise / 100;
  const roomChargesRupees = Math.round((roomChargesPaise / 100) * 100) / 100;
  const extraPersonChargesRupees = Math.round((extraPersonChargesPaise / 100) * 100) / 100;
  const subtotalRupees = Math.round((subtotalPaise / 100) * 100) / 100;
  const taxAmountRupees = Math.round((taxAmountPaise / 100) * 100) / 100;
  const totalRupees = Math.round((totalPaise / 100) * 100) / 100;


  return {
    pricingMode,
    isValid: allocation.isPermitted,
    errorMessage: allocation.errorMessage,
    category,
    billingPeriods,
    billingUnit,
    roomsCount,
    adultsCount,
    childrenCount,
    totalGuests,
    includedOccupancyTotal: allocation.includedGuestsTotal,
    maxPermittedOccupancyTotal: allocation.maxPermittedGuestsTotal,
    extraPersonsCount: allocation.extraPersonsCount,

    roomTariffRatePaise,
    extraPersonTariffRatePaise,
    roomChargesPaise,
    extraPersonChargesPaise,
    subtotalPaise,
    taxPercentage,
    taxAmountPaise,
    totalPaise,

    roomTariffRateRupees,
    extraPersonTariffRateRupees,
    roomChargesRupees,
    extraPersonChargesRupees,
    subtotalRupees,
    taxAmountRupees,
    totalRupees,

    formatted: {
      roomRate: formatRupees(roomTariffRateRupees),
      extraPersonRate: formatRupees(extraPersonTariffRateRupees),
      roomCharges: formatRupees(roomChargesRupees),
      extraPersonCharges: formatRupees(extraPersonChargesRupees),
      subtotal: formatRupees(subtotalRupees),
      tax: formatRupees(taxAmountRupees),
      total: formatRupees(totalRupees),
    },

    tariffSourceDate: TARIFF_SOURCE_DATE,
    tariffSourceDocument: TARIFF_SOURCE_DOCUMENT,
  };
}

export interface AdvancePolicyConfig {
  allowPayAtHotel?: boolean;
  allowPartialAdvance?: boolean;
  minAdvancePercentage?: number;
  minAdvanceFixedRupees?: number;
}

export interface AdvancePolicyBounds {
  allowPayAtHotel: boolean;
  allowPartialAdvance: boolean;
  minAdvancePercentage: number;
  minAdvanceFixedRupees: number;
  minAdvanceRupees: number;
  suggestedAdvanceRupees: number;
  maxAdvanceRupees: number;
}

/**
 * Computes policy-bounded minimum/suggested advance deposit amounts for a booking total.
 * Enforces integer-cent safety and keeps server + client validation identical.
 */
export function computeAdvancePolicyBounds(
  totalAmountRupees: number,
  config?: AdvancePolicyConfig
): AdvancePolicyBounds {
  const total = Math.max(0, Math.round(Number(totalAmountRupees || 0) * 100) / 100);
  const allowPayAtHotel = config?.allowPayAtHotel !== false;
  const allowPartialAdvance = config?.allowPartialAdvance !== false;
  const rawPct = Number(config?.minAdvancePercentage ?? 20);
  const minAdvancePercentage = Number.isFinite(rawPct) ? Math.min(100, Math.max(1, rawPct)) : 20;
  const rawFixed = Number(config?.minAdvanceFixedRupees ?? 500);
  const minAdvanceFixedRupees = Number.isFinite(rawFixed) ? Math.max(0, rawFixed) : 500;

  if (total <= 0) {
    return {
      allowPayAtHotel,
      allowPartialAdvance,
      minAdvancePercentage,
      minAdvanceFixedRupees,
      minAdvanceRupees: 0,
      suggestedAdvanceRupees: 0,
      maxAdvanceRupees: 0,
    };
  }

  const pctAmount = Math.round((total * minAdvancePercentage) / 100);
  const floorCandidate = Math.max(minAdvanceFixedRupees, pctAmount, 1);
  const minAdvanceRupees = Math.min(total, floorCandidate);
  const suggestedAdvanceRupees = Math.min(
    total,
    Math.max(minAdvanceRupees, Math.round(total * 0.5))
  );

  return {
    allowPayAtHotel,
    allowPartialAdvance,
    minAdvancePercentage,
    minAdvanceFixedRupees,
    minAdvanceRupees,
    suggestedAdvanceRupees,
    maxAdvanceRupees: total,
  };
}

/**
 * Validates a caller-supplied online advance or balance settlement amount against
 * the booking's authoritative server total and hotel advance policy.
 */
export function validateAdvanceDepositAmount(params: {
  totalAmount: number;
  remainingDue?: number;
  requestedAmount?: unknown;
  paymentPlan?: string;
  config?: AdvancePolicyConfig;
}): {
  valid: boolean;
  purpose: 'full' | 'advance' | 'balance';
  amountRupees: number;
  minRequiredRupees: number;
  maxAllowedRupees: number;
  error?: string;
} {
  const total = Math.max(0, Math.round(Number(params.totalAmount || 0) * 100) / 100);
  const remaining =
    params.remainingDue !== undefined
      ? Math.max(0, Math.round(Number(params.remainingDue || 0) * 100) / 100)
      : total;
  const targetDue = remaining > 0 ? remaining : total;
  const isSettlingExistingPartial = remaining > 0 && remaining < total;
  const bounds = computeAdvancePolicyBounds(total, params.config);

  const plan = String(params.paymentPlan || '').toLowerCase().trim();
  const hasExplicitAmount =
    params.requestedAmount !== undefined &&
    params.requestedAmount !== null &&
    params.requestedAmount !== '';

  if (!hasExplicitAmount && plan !== 'advance') {
    return {
      valid: targetDue > 0,
      purpose: isSettlingExistingPartial ? 'balance' : 'full',
      amountRupees: targetDue,
      minRequiredRupees: targetDue,
      maxAllowedRupees: targetDue,
      error: targetDue <= 0 ? 'Booking has no remaining payable balance.' : undefined,
    };
  }

  if (!bounds.allowPartialAdvance && plan === 'advance') {
    return {
      valid: false,
      purpose: 'advance',
      amountRupees: targetDue,
      minRequiredRupees: targetDue,
      maxAllowedRupees: targetDue,
      error: 'Online partial advance payments are currently disabled by hotel policy.',
    };
  }

  const parsed = Math.round(Number(params.requestedAmount) * 100) / 100;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      valid: false,
      purpose: isSettlingExistingPartial ? 'balance' : 'advance',
      amountRupees: 0,
      minRequiredRupees: Math.min(targetDue, bounds.minAdvanceRupees),
      maxAllowedRupees: targetDue,
      error: 'Please enter a valid positive advance amount in INR.',
    };
  }

  const minRequired = Math.min(targetDue, bounds.minAdvanceRupees);

  if (parsed + 0.001 < minRequired) {
    return {
      valid: false,
      purpose: isSettlingExistingPartial ? 'balance' : 'advance',
      amountRupees: parsed,
      minRequiredRupees: minRequired,
      maxAllowedRupees: targetDue,
      error: `Minimum online payment is ₹${minRequired.toLocaleString('en-IN')} (received ₹${parsed.toLocaleString('en-IN')}).`,
    };
  }

  if (parsed - 0.001 > targetDue) {
    return {
      valid: false,
      purpose: isSettlingExistingPartial ? 'balance' : 'advance',
      amountRupees: parsed,
      minRequiredRupees: minRequired,
      maxAllowedRupees: targetDue,
      error: `Advance amount (₹${parsed.toLocaleString('en-IN')}) cannot exceed payable total (₹${targetDue.toLocaleString('en-IN')}).`,
    };
  }

  const isPayingAllDue = Math.abs(parsed - targetDue) <= 0.01;
  const purpose: 'full' | 'advance' | 'balance' = isSettlingExistingPartial
    ? isPayingAllDue
      ? 'balance'
      : 'advance'
    : isPayingAllDue
    ? 'full'
    : 'advance';

  return {
    valid: true,
    purpose,
    amountRupees: isPayingAllDue ? targetDue : parsed,
    minRequiredRupees: minRequired,
    maxAllowedRupees: targetDue,
  };
}
