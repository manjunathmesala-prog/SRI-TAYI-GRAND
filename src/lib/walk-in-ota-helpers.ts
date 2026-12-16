import type { Booking, OtaPlatformConfig, PaymentPurpose, PaymentRecord, PricingMode } from '@/types';
import { getAdminHeaders } from '@/lib/auth-storage';

export const DEFAULT_WALKIN_OTA_PLATFORMS: OtaPlatformConfig[] = [
  { id: 'makemytrip', name: 'MakeMyTrip', badge: 'MMT', color: '#E41D2E', bg: '#FDF2F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'goibibo', name: 'Goibibo', badge: 'Goibibo', color: '#EC5B24', bg: '#FFF5F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'booking_com', name: 'Booking.com', badge: 'Booking.com', color: '#003580', bg: '#F0F4FA', isEnabled: true, mode: 'manual_voucher' },
  { id: 'agoda', name: 'Agoda', badge: 'Agoda', color: '#10B981', bg: '#F0FDF4', isEnabled: true, mode: 'manual_voucher' },
  { id: 'airbnb', name: 'Airbnb', badge: 'Airbnb', color: '#FF5A5F', bg: '#FFF1F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'expedia', name: 'Expedia', badge: 'Expedia', color: '#D97706', bg: '#FFFBEB', isEnabled: true, mode: 'manual_voucher' },
  { id: 'other_ota', name: 'Other OTA / Travel Agent', badge: 'OTA', color: '#7C3AED', bg: '#F5F3FF', isEnabled: true, mode: 'manual_voucher' },
];

export function computeGstBreakdown(
  baseOrGrossAmount: number,
  pricingMode: PricingMode,
  taxRatePercent = 5
): { taxable: number; tax: number; total: number } {
  const clean = Math.max(0, Math.round(Number(baseOrGrossAmount || 0) * 100) / 100);
  if (pricingMode === 'gst_inclusive') {
    const taxable = Math.round((clean * 100) / (100 + taxRatePercent));
    const tax = Math.round((clean - taxable) * 100) / 100;
    return { taxable, tax, total: clean };
  }
  const tax = Math.round(clean * (taxRatePercent / 100));
  return { taxable: clean, tax, total: Math.round((clean + tax) * 100) / 100 };
}

export function getBookingBalanceBreakdown(booking: Booking | null | undefined): {
  total: number;
  paid: number;
  balanceDue: number;
  isPrepaidOta: boolean;
  isPayAtHotelOta: boolean;
  isPartiallyPaid: boolean;
  isSettled: boolean;
} {
  if (!booking) {
    return {
      total: 0,
      paid: 0,
      balanceDue: 0,
      isPrepaidOta: false,
      isPayAtHotelOta: false,
      isPartiallyPaid: false,
      isSettled: true,
    };
  }
  const total = Math.max(0, Number(booking.total_amount || 0));
  const paid = Math.max(0, Number(booking.paid_amount || 0));
  const balanceDue = Math.max(0, Math.round((total - paid) * 100) / 100);
  const isPrepaidOta = booking.ota_payment_responsibility === 'prepaid_by_ota';
  const isPayAtHotelOta = booking.ota_payment_responsibility === 'pay_at_hotel';
  const isPartiallyPaid = paid > 0 && balanceDue > 0;
  const isSettled = balanceDue <= 0;

  return {
    total,
    paid,
    balanceDue,
    isPrepaidOta,
    isPayAtHotelOta,
    isPartiallyPaid,
    isSettled,
  };
}

/**
 * Resolves canonical payment_purpose ('advance' | 'balance' | 'full') cleanly
 * for counter, check-in, check-out, folio, and gateway payment recording.
 */
export function resolvePaymentPurpose(params: {
  amount: number;
  bookingTotal?: number;
  previouslyPaid?: number;
  explicitPurpose?: PaymentPurpose | string | null;
}): PaymentPurpose {
  const exp = String(params.explicitPurpose || '').trim().toLowerCase();
  if (exp === 'advance' || exp === 'balance' || exp === 'full') {
    return exp;
  }
  const amt = Math.max(0, Number(params.amount || 0));
  const prevPaid = Math.max(0, Number(params.previouslyPaid || 0));
  const total = Math.max(0, Number(params.bookingTotal || 0));

  if (prevPaid > 0.01) {
    return 'balance';
  }
  if (total > 0 && amt > 0 && amt < total - 0.01) {
    return 'advance';
  }
  return 'full';
}

/**
 * Computes consistent booking advance-deposit vs balance-settlement breakdown
 * using authoritative payments rows alongside the booking folio.
 */
export function getBookingAdvanceBreakdown(
  booking: Booking | null | undefined,
  payments: PaymentRecord[] = []
): ReturnType<typeof getBookingBalanceBreakdown> & {
  advancePaid: number;
  settlementPaid: number;
} {
  const base = getBookingBalanceBreakdown(booking);
  if (!booking) {
    return { ...base, advancePaid: 0, settlementPaid: 0 };
  }
  const cleanRef = (booking.booking_reference || '').trim().toLowerCase();
  const matched = payments
    .filter(
      (p) =>
        p.booking_reference &&
        p.booking_reference.trim().toLowerCase() === cleanRef &&
        (p.status === 'successful' || !p.status)
    )
    .sort((a, b) => new Date(a.paid_at || a.created_at).getTime() - new Date(b.paid_at || b.created_at).getTime());

  let advancePaid = 0;
  let running = 0;
  for (let i = 0; i < matched.length; i++) {
    const p = matched[i];
    const amt = Math.max(0, Number(p.amount) || 0);
    const purpose =
      p.payment_purpose ||
      resolvePaymentPurpose({
        amount: amt,
        bookingTotal: base.total,
        previouslyPaid: running,
      });
    if (purpose === 'advance') {
      advancePaid += amt;
    }
    running += amt;
  }
  advancePaid = Math.round(advancePaid * 100) / 100;
  if (advancePaid === 0 && matched.length === 0 && base.isPartiallyPaid) {
    advancePaid = base.paid;
  }
  const settlementPaid = Math.max(0, Math.round((base.paid - advancePaid) * 100) / 100);
  return {
    ...base,
    advancePaid,
    settlementPaid,
  };
}

export function formatBookingRoomLabel(booking: Booking | null | undefined): string {
  if (!booking) return 'Assign at Check-In';
  if (Array.isArray(booking.assigned_room_numbers) && booking.assigned_room_numbers.length > 1) {
    return `Rooms #${booking.assigned_room_numbers.join(', #')}`;
  }
  if (booking.assigned_room_number) {
    return `Room #${booking.assigned_room_number}`;
  }
  if (booking.room_number) {
    return `Room #${booking.room_number}`;
  }
  const count = Math.max(1, Number(booking.rooms_count || 1));
  return count > 1 ? `Assign ${count} Rooms at Check-In` : 'Assign at Check-In';
}

export function buildCounterPaymentReference(
  method: 'cash' | 'upi' | 'card',
  amount: number,
  opts?: { upiUtr?: string; cardNetwork?: string; cardLast4?: string; cardAuthCode?: string; manualRef?: string }
): string {
  if (opts?.manualRef?.trim()) return opts.manualRef.trim();
  const suffix = `${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  if (method === 'cash') {
    return `FD-CASH-${suffix}-₹${amount}`;
  }
  if (method === 'upi') {
    const cleanUtr = opts?.upiUtr?.trim().toUpperCase();
    return cleanUtr ? `UPI-UTR-${cleanUtr}-${suffix}` : `UPI-VERIFIED-${suffix}`;
  }
  const net = (opts?.cardNetwork || 'CARD').toUpperCase();
  const last4 = opts?.cardLast4?.trim() ? `****${opts.cardLast4.trim()}` : 'CARD';
  const auth = opts?.cardAuthCode?.trim() ? opts.cardAuthCode.trim().toUpperCase() : 'AUTH';
  return `POS-${net}-${last4}-${auth}-${suffix}`;
}

export async function fetchConfiguredOtaPlatforms(): Promise<OtaPlatformConfig[]> {
  try {
    const res = await fetch('/api/admin/reservations/ota', { headers: getAdminHeaders() });
    if (!res.ok) return DEFAULT_WALKIN_OTA_PLATFORMS;
    const data = await res.json();
    if (Array.isArray(data?.platforms) && data.platforms.length > 0) {
      const enabled = data.platforms.filter((p: OtaPlatformConfig) => p.isEnabled !== false);
      if (enabled.length > 0) return enabled;
    }
  } catch {
    // Fallback cleanly to defaults
  }
  return DEFAULT_WALKIN_OTA_PLATFORMS;
}

export async function validateOtaVoucherDuplicate(
  platform: string,
  voucherId: string
): Promise<{ isDuplicate: boolean; existingReservation: Booking | null }> {
  const cleanVoucher = voucherId.trim();
  if (!platform || cleanVoucher.length < 3) {
    return { isDuplicate: false, existingReservation: null };
  }
  try {
    const res = await fetch(
      `/api/admin/reservations/ota?validateVoucher=1&platform=${encodeURIComponent(platform)}&voucherId=${encodeURIComponent(cleanVoucher)}`,
      { headers: getAdminHeaders() }
    );
    if (!res.ok) return { isDuplicate: false, existingReservation: null };
    const data = await res.json();
    return {
      isDuplicate: Boolean(data?.isDuplicate),
      existingReservation: data?.existingReservation || null,
    };
  } catch {
    return { isDuplicate: false, existingReservation: null };
  }
}
