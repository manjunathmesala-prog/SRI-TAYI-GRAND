import { repo } from '@/lib/db/repository';
import { getBookingFromSupabase } from '@/lib/db/supabase-sync';
import { checkCategoryAvailability } from '@/lib/booking-engine';
import { verifyStaffRole } from '@/lib/auth';
import { createRazorpayOrder, inrToPaise, paiseToInr } from '@/lib/razorpay';
import { validateAdvanceDepositAmount } from '@/lib/pricing';
import { PaymentOrder } from '@/types';

export interface CreateOrderServiceParams {
  request?: Request;
  bookingReference?: string;
  categoryId?: string;
  checkIn?: string;
  checkOut?: string;
  roomsCount?: number;
  adultsCount?: number;
  childrenCount?: number;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  paymentPlan?: string;
  advanceAmount?: unknown;
  rawAmountPaiseOrRupees?: unknown;
  currency?: string;
  allowStaffRawAmount?: boolean;
}

export type CreateOrderServiceResult =
  | {
      ok: true;
      orderId: string;
      currency: string;
      amount: number;
      amountRupees: number;
      bookingTotalRupees: number;
      remainingAfterThisRupees: number;
      paymentPurpose: 'full' | 'advance' | 'balance';
      receipt: string;
      keyId: string;
      orderRecord: PaymentOrder;
      razorpayOrder: {
        id: string;
        amount: number;
        currency: string;
        receipt: string;
        status: string;
      };
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

/**
 * Authoritative server-side Razorpay order builder shared across /api/razorpay/create-order,
 * /api/create-order, and /api/bookings/create.
 * Enforces server pricing, hotel advance policy bounds, and durable PaymentOrder intent binding.
 */
export async function createAuthoritativeRazorpayOrder(
  params: CreateOrderServiceParams
): Promise<CreateOrderServiceResult> {
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret) {
    return {
      ok: false,
      status: 401,
      error: 'Razorpay authentication failed: missing or unconfigured API credentials.',
    };
  }

  await Promise.all([repo.ensureSettingsLoaded(), repo.ensureBookingsLoaded(), repo.ensurePaymentsLoaded()]);
  const settings = repo.getSettings();
  const policyConfig = {
    allowPayAtHotel: settings.allow_pay_at_hotel !== false,
    allowPartialAdvance: settings.allow_partial_advance !== false,
    minAdvancePercentage: Number(settings.min_advance_percentage ?? 20),
    minAdvanceFixedRupees: Number(settings.min_advance_fixed_rupees ?? 500),
  };

  const bookingReference = typeof params.bookingReference === 'string' ? params.bookingReference.trim() : '';
  let targetBookingReference = bookingReference;
  let customerName = typeof params.guestName === 'string' ? params.guestName.trim() : 'Guest';
  let customerEmail = typeof params.guestEmail === 'string' ? params.guestEmail.trim() : '';
  let customerPhone = typeof params.guestPhone === 'string' ? params.guestPhone.trim() : '';
  let roomCategoryName = '';
  let bookingTotalRupees = 0;
  let remainingAfterThisRupees = 0;
  let paymentPurpose: 'full' | 'advance' | 'balance' = 'full';
  let amountInPaise = 0;
  let amountRupees = 0;
  let receipt = '';

  if (bookingReference) {
    let existingBooking = repo.getBookingByReference(bookingReference);
    if (!existingBooking) {
      const supaBooking = await getBookingFromSupabase(undefined, bookingReference);
      if (supaBooking) {
        repo.upsertBookingCache(supaBooking);
        existingBooking = supaBooking;
      }
    }

    if (!existingBooking) {
      return {
        ok: false,
        status: 404,
        error: `Booking reference ${bookingReference} not found.`,
      };
    }
    if (existingBooking.status === 'cancelled' || existingBooking.payment_status === 'successful') {
      return {
        ok: false,
        status: 409,
        error: `Booking ${bookingReference} is already cancelled or fully settled.`,
      };
    }

    const total = Number(existingBooking.total_amount || 0);
    const paid = Number(existingBooking.paid_amount || 0);
    const remainingDue = Math.max(0, Math.round((total - paid) * 100) / 100);
    if (remainingDue <= 0 && total > 0) {
      return {
        ok: false,
        status: 409,
        error: `Booking ${bookingReference} has no remaining balance due.`,
      };
    }

    const validation = validateAdvanceDepositAmount({
      totalAmount: total,
      remainingDue: remainingDue > 0 ? remainingDue : total,
      requestedAmount: params.advanceAmount,
      paymentPlan: params.paymentPlan,
      config: policyConfig,
    });

    if (!validation.valid) {
      return {
        ok: false,
        status: 400,
        error: validation.error || 'Invalid advance payment amount.',
      };
    }

    amountRupees = validation.amountRupees;
    amountInPaise = inrToPaise(amountRupees);
    paymentPurpose = validation.purpose;
    bookingTotalRupees = total;
    remainingAfterThisRupees = Math.max(
      0,
      Math.round((total - paid - amountRupees) * 100) / 100
    );
    receipt = existingBooking.booking_reference.substring(0, 40);
    customerName = existingBooking.guest_name;
    customerEmail = existingBooking.guest_email;
    customerPhone = existingBooking.guest_phone;
    roomCategoryName = existingBooking.category_name;
  } else if (params.categoryId && params.checkIn && params.checkOut) {
    const avail = checkCategoryAvailability(
      String(params.categoryId),
      String(params.checkIn),
      String(params.checkOut),
      Number(params.roomsCount || 1),
      Number(params.adultsCount || 1),
      Number(params.childrenCount || 0)
    );
    if (!avail.isAvailable || avail.totalAmount <= 0) {
      return {
        ok: false,
        status: 409,
        error: 'Selected room category is not available for requested dates.',
      };
    }

    const validation = validateAdvanceDepositAmount({
      totalAmount: avail.totalAmount,
      remainingDue: avail.totalAmount,
      requestedAmount: params.advanceAmount,
      paymentPlan: params.paymentPlan,
      config: policyConfig,
    });

    if (!validation.valid) {
      return {
        ok: false,
        status: 400,
        error: validation.error || 'Invalid advance payment amount.',
      };
    }

    amountRupees = validation.amountRupees;
    amountInPaise = inrToPaise(amountRupees);
    paymentPurpose = validation.purpose;
    bookingTotalRupees = avail.totalAmount;
    remainingAfterThisRupees = Math.max(0, Math.round((avail.totalAmount - amountRupees) * 100) / 100);
    roomCategoryName = avail.category.name;
    targetBookingReference = `STG-TMP-${Date.now().toString().slice(-6)}`;
    receipt = targetBookingReference;
  } else if (params.allowStaffRawAmount) {
    if (!params.request) {
      return {
        ok: false,
        status: 403,
        error: 'bookingReference or room selection is required for public payment orders.',
      };
    }
    const staffAuth = verifyStaffRole(params.request, [
      'Super Admin',
      'Hotel Manager',
      'Accounts',
      'Front Desk',
    ]);
    if (!staffAuth.authorized) {
      return {
        ok: false,
        status: 403,
        error: 'bookingReference or room selection is required for public payment orders.',
      };
    }
    const rawAmount = Number(params.rawAmountPaiseOrRupees);
    if (!Number.isFinite(rawAmount) || rawAmount < 100) {
      return {
        ok: false,
        status: 400,
        error: 'Valid positive amount (>= 100 paise) is required.',
      };
    }
    amountInPaise = Math.round(rawAmount);
    amountRupees = paiseToInr(amountInPaise);
    paymentPurpose = 'advance';
    bookingTotalRupees = amountRupees;
    targetBookingReference = `STG-DESK-${Date.now().toString().slice(-6)}`;
    receipt = targetBookingReference;
  } else {
    return {
      ok: false,
      status: 400,
      error: 'Missing required parameters: bookingReference or categoryId, checkIn, and checkOut are required.',
    };
  }

  if (amountInPaise < 100 || amountRupees <= 0) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid order amount calculated on server.',
    };
  }

  const currency = params.currency === 'INR' || !params.currency ? 'INR' : 'INR';
  const razorpayOrder = await createRazorpayOrder({
    amountInPaise,
    currency,
    receipt,
    notes: {
      hotel: 'SRI TAYI GRAND',
      booking_reference: targetBookingReference,
      payment_purpose: paymentPurpose,
      booking_total_rupees: String(bookingTotalRupees),
      customer_name: customerName,
      ...(roomCategoryName ? { category: roomCategoryName } : {}),
    },
  });

  const orderRecord = repo.createPaymentOrder({
    booking_reference: targetBookingReference,
    guest_name: customerName,
    guest_email: customerEmail,
    guest_phone: customerPhone,
    payment_purpose: paymentPurpose,
    booking_total_rupees: bookingTotalRupees,
    amount_paise: razorpayOrder.amount,
    amount_rupees: amountRupees,
    currency: razorpayOrder.currency,
    status: 'PENDING',
    razorpay_order_id: razorpayOrder.id,
    receipt: razorpayOrder.receipt,
    notes: {
      booking_reference: targetBookingReference,
      payment_purpose: paymentPurpose,
      booking_total_rupees: String(bookingTotalRupees),
      ...(roomCategoryName ? { category: roomCategoryName } : {}),
    },
  });

  return {
    ok: true,
    orderId: razorpayOrder.id,
    currency: razorpayOrder.currency,
    amount: razorpayOrder.amount,
    amountRupees,
    bookingTotalRupees,
    remainingAfterThisRupees,
    paymentPurpose,
    receipt: razorpayOrder.receipt,
    keyId,
    orderRecord,
    razorpayOrder,
  };
}
