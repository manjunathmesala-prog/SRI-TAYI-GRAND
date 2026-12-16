import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { getBookingFromSupabase, syncBookingToSupabase } from '@/lib/db/supabase-sync';
import { notifySuperAdmin } from '@/lib/notifications/engine';
import { sendNotification } from '@/lib/notifications';
import { attachBookingAccessCookie } from '@/lib/guest-access';
import { computeAdvancePolicyBounds } from '@/lib/pricing';
import { inrToPaise, paiseToInr, verifyPaymentSignature } from '@/lib/razorpay';
import { Booking, PaymentOrder, PaymentRecord, PaymentTransaction } from '@/types';

export interface AmountValidationResult {
  valid: boolean;
  requiredPaise: number;
  error?: string;
}

export interface VerifyGatewayPaymentParams {
  body: Record<string, any>;
  request?: Request;
  requireBookingReference?: boolean;
  attachCookie?: boolean;
  defaultActor?: string;
}

export interface VerifyGatewayPaymentResult {
  ok: boolean;
  status: number;
  response: NextResponse;
}

/**
 * Validates that a captured/verified Razorpay order matches either the booking's full remaining due
 * OR an explicitly server-authorized 'advance' PaymentOrder satisfying minimum advance policy bounds.
 * Blocks ₹1 payment substitution and order underpayment spoofing.
 */
export function validateVerifiedPaymentAmount(params: {
  booking: Booking;
  orderRecord?: PaymentOrder;
  capturedPaise: number;
}): AmountValidationResult {
  const { booking, orderRecord, capturedPaise } = params;
  const dueAmount = Math.max(0, Math.round((booking.total_amount - (booking.paid_amount || 0)) * 100) / 100);
  const targetDue = dueAmount > 0 ? dueAmount : booking.total_amount;
  const expectedFullPaise = inrToPaise(targetDue);

  const settings = repo.getSettings();
  const bounds = computeAdvancePolicyBounds(booking.total_amount, {
    allowPayAtHotel: settings.allow_pay_at_hotel !== false,
    allowPartialAdvance: settings.allow_partial_advance !== false,
    minAdvancePercentage: Number(settings.min_advance_percentage ?? 20),
    minAdvanceFixedRupees: Number(settings.min_advance_fixed_rupees ?? 500),
  });

  if (orderRecord?.payment_purpose === 'advance') {
    const minPolicyPaise = inrToPaise(Math.min(targetDue, bounds.minAdvanceRupees));
    if (orderRecord.amount_paise < minPolicyPaise) {
      return {
        valid: false,
        requiredPaise: minPolicyPaise,
        error: `Advance order amount (₹${orderRecord.amount_rupees}) is below hotel minimum advance policy (₹${paiseToInr(minPolicyPaise)}).`,
      };
    }
    if (capturedPaise < orderRecord.amount_paise) {
      return {
        valid: false,
        requiredPaise: orderRecord.amount_paise,
        error: `Captured amount (₹${paiseToInr(capturedPaise)}) is less than authorized advance order (₹${orderRecord.amount_rupees}).`,
      };
    }
    return { valid: true, requiredPaise: orderRecord.amount_paise };
  }

  const requiredPaise = expectedFullPaise;
  if (capturedPaise < requiredPaise || (orderRecord && orderRecord.amount_paise < requiredPaise)) {
    return {
      valid: false,
      requiredPaise,
      error: `Payment amount insufficient: paid ₹${paiseToInr(capturedPaise)} is less than required ₹${targetDue}.`,
    };
  }

  return { valid: true, requiredPaise };
}

/**
 * Authoritatively settles a verified Razorpay payment onto the booking, PaymentOrder,
 * PaymentTransaction, and PaymentRecord ledgers, deriving 'partial' vs 'successful'
 * from the real cumulative payments total and dispatching guest/admin notifications.
 */
export async function commitVerifiedGatewayPayment(params: {
  booking?: Booking;
  bookingReference?: string;
  orderRecord?: PaymentOrder;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  capturedPaise: number;
  method?: string;
  bank?: string;
  wallet?: string;
  vpa?: string;
  feePaise?: number;
  taxPaise?: number;
  rawWebhookPayload?: string;
  actor?: string;
  notificationNotes?: string;
}): Promise<{
  booking?: Booking;
  paymentRecord?: PaymentRecord;
  transaction?: PaymentTransaction;
  paidRupees: number;
  balanceDueAfter: number;
}> {
  await Promise.all([repo.ensureBookingsLoaded(), repo.ensurePaymentsLoaded()]);

  const resolvedRef = params.booking?.booking_reference || params.bookingReference || params.orderRecord?.booking_reference || '';
  let booking = params.booking || (resolvedRef ? repo.getBookingByReference(resolvedRef) : undefined);
  if (!booking && resolvedRef) {
    const supaBooking = await getBookingFromSupabase(undefined, resolvedRef);
    if (supaBooking) {
      repo.upsertBookingCache(supaBooking);
      booking = supaBooking;
    }
  } else if (booking) {
    repo.upsertBookingCache(booking);
  }

  if (params.razorpayOrderId) {
    repo.updatePaymentOrderStatus(params.razorpayOrderId, 'PAID');
  }

  const paidRupees = paiseToInr(params.capturedPaise);
  let transaction: PaymentTransaction | undefined;
  if (params.razorpayPaymentId) {
    transaction = repo.recordPaymentTransaction({
      order_id: params.orderRecord?.id,
      booking_reference: booking?.booking_reference || resolvedRef || params.razorpayOrderId,
      razorpay_order_id: params.razorpayOrderId,
      razorpay_payment_id: params.razorpayPaymentId,
      razorpay_signature: params.razorpaySignature,
      status: 'captured',
      amount_paise: params.capturedPaise,
      amount_rupees: paidRupees,
      currency: params.orderRecord?.currency || 'INR',
      method: params.method || 'online',
      bank: params.bank,
      wallet: params.wallet,
      vpa: params.vpa,
      fee_paise: params.feePaise,
      tax_paise: params.taxPaise,
      raw_webhook_payload: params.rawWebhookPayload,
    });
  }

  const existingPayments = repo.getPayments();
  const alreadyRecordedByGatewayPayment = Boolean(
    params.razorpayPaymentId &&
      existingPayments.some((p) => p.gateway_payment_id === params.razorpayPaymentId && p.status === 'successful')
  );
  const alreadyRecordedByOrder = Boolean(
    params.razorpayOrderId &&
      existingPayments.some(
        (p) =>
          p.gateway_order_id === params.razorpayOrderId &&
          p.status === 'successful' &&
          (!params.razorpayPaymentId || !p.gateway_payment_id || p.gateway_payment_id === params.razorpayPaymentId)
      )
  );

  let paymentRecord: PaymentRecord | undefined;
  if (!alreadyRecordedByGatewayPayment && !alreadyRecordedByOrder) {
    const paidBeforeOrder = booking ? Number(booking.paid_amount || 0) : 0;
    const totalDueOrder = booking ? Number(booking.total_amount || 0) : paidRupees;
    const resolvedGatewayPurpose =
      params.orderRecord?.payment_purpose ||
      (paidBeforeOrder > 0.01
        ? 'balance'
        : totalDueOrder > 0 && paidRupees < totalDueOrder - 0.01
        ? 'advance'
        : 'full');
    paymentRecord = await repo.recordPayment(
      {
        booking_reference: booking?.booking_reference || resolvedRef || params.razorpayOrderId,
        guest_name: booking?.guest_name || params.orderRecord?.guest_name || 'Online Guest',
        amount: paidRupees,
        currency: 'INR',
        payment_method: 'online',
        payment_purpose: resolvedGatewayPurpose,
        gateway_order_id: params.razorpayOrderId,
        gateway_payment_id: params.razorpayPaymentId,
        status: 'successful',
        paid_at: new Date().toISOString(),
      },
      params.actor || 'Razorpay Gateway'
    );
  }

  let balanceDueAfter = 0;
  if (booking) {
    const refreshedBooking = repo.getBookingByReference(booking.booking_reference) || booking;
    if (refreshedBooking.status === 'pending') {
      refreshedBooking.status = 'confirmed';
    }
    const recomputedPaid = repo.calculateBookingPaidAmount(refreshedBooking.booking_reference);
    refreshedBooking.paid_amount = recomputedPaid > 0 ? recomputedPaid : Math.min(refreshedBooking.total_amount, (refreshedBooking.paid_amount || 0) + paidRupees);
    refreshedBooking.payment_status =
      refreshedBooking.paid_amount >= refreshedBooking.total_amount && refreshedBooking.total_amount > 0
        ? 'successful'
        : refreshedBooking.paid_amount > 0
        ? 'partial'
        : refreshedBooking.payment_status;
    refreshedBooking.payment_method = 'online';
    await syncBookingToSupabase(refreshedBooking);
    booking = refreshedBooking;
    balanceDueAfter = Math.max(0, Math.round((booking.total_amount - (booking.paid_amount || 0)) * 100) / 100);
  }

  const recipientEmail = booking?.guest_email || params.orderRecord?.guest_email || '';
  if (recipientEmail && booking) {
    await sendNotification({
      recipient: recipientEmail,
      type: 'email',
      template: balanceDueAfter > 0 ? 'advance_deposit_booking_confirmed' : 'payment_successful_booking_confirmed',
      data: {
        reference: booking.booking_reference,
        totalAmount: booking.total_amount,
        advancePaid: booking.paid_amount,
        amountPaidNow: paidRupees,
        balanceDueAtCheckIn: balanceDueAfter,
        paymentStatus: balanceDueAfter > 0 ? 'Partial Advance Confirmed' : 'Paid in Full',
        paymentId: params.razorpayPaymentId || params.razorpayOrderId,
        ...(params.notificationNotes ? { notes: params.notificationNotes } : {}),
      },
    }).catch((err) => console.warn('Non-blocking notification error:', err));
  }

  if (booking) {
    notifySuperAdmin({
      eventType: 'EVENT_TRANSACTION',
      payload: {
        transactionId: params.razorpayPaymentId || params.razorpayOrderId,
        amount: paidRupees,
        currency: 'INR',
        method: params.method || 'upi',
        payerName: booking.guest_name,
        bookingReference: booking.booking_reference,
        status: 'captured',
        paymentPurpose: balanceDueAfter > 0 ? 'advance' : 'full',
        balanceDue: balanceDueAfter,
      },
    });
  }

  return {
    booking,
    paymentRecord,
    transaction,
    paidRupees,
    balanceDueAfter,
  };
}

function timingSafeHmacVerify(orderId: string, paymentId: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) {
    throw new Error('Payment gateway configuration error.');
  }
  if (verifyPaymentSignature(orderId, paymentId, signature)) {
    return true;
  }
  const expectedSignature = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  const signatureBuf = Buffer.from(signature, 'utf8');
  return expectedBuf.length === signatureBuf.length && crypto.timingSafeEqual(expectedBuf, signatureBuf);
}

/**
 * Unified HTTP payment verification handler shared across /api/bookings/verify,
 * /api/razorpay/verify-payment, and /api/verify-payment.
 */
export async function verifyAndCommitRazorpayPayment({
  body,
  request,
  requireBookingReference = false,
  attachCookie = false,
  defaultActor = 'Razorpay Checkout',
}: VerifyGatewayPaymentParams): Promise<NextResponse> {
  const orderId = String(body.razorpay_order_id || body.order_id || body.orderId || body.razorpayOrderId || '').trim();
  const paymentId = String(body.razorpay_payment_id || body.payment_id || body.paymentId || body.razorpayPaymentId || '').trim();
  const signature = String(body.razorpay_signature || body.signature || body.razorpaySignature || '').trim();
  const requestedBookingRef = String(body.bookingReference || body.booking_reference || '').trim();

  if (!orderId || !paymentId || !signature || (requireBookingReference && !requestedBookingRef)) {
    return NextResponse.json(
      {
        success: false,
        error: 'Missing required payment verification credentials: orderId, paymentId, and signature are required.',
      },
      { status: 400 }
    );
  }

  await repo.ensureBookingsLoaded();
  let booking = requestedBookingRef ? repo.getBookingByReference(requestedBookingRef) : undefined;
  if (!booking && requestedBookingRef) {
    booking = (await getBookingFromSupabase(undefined, requestedBookingRef)) || undefined;
    if (booking) repo.upsertBookingCache(booking);
  }
  if (requireBookingReference && !booking) {
    return NextResponse.json(
      { success: false, error: 'Booking reference not found' },
      { status: 404 }
    );
  }

  let isValid = false;
  try {
    isValid = timingSafeHmacVerify(orderId, paymentId, signature);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Payment gateway configuration error.';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }

  if (!isValid) {
    console.warn(`[SECURITY ALERT] Invalid Razorpay signature for order ${orderId}, payment ${paymentId}`);
    try {
      repo.updatePaymentOrderStatus(orderId, 'FAILED');
      repo.recordPaymentTransaction({
        booking_reference: requestedBookingRef || orderId,
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
        status: 'failed',
        amount_paise: booking ? inrToPaise(booking.total_amount) : 0,
        amount_rupees: booking ? booking.total_amount : 0,
        currency: 'INR',
        error_code: 'SIGNATURE_VERIFICATION_FAILED',
        error_description: 'Cryptographic HMAC-SHA256 signature did not match server expectation.',
      });
    } catch {}

    return NextResponse.json(
      { success: false, error: 'Payment signature verification failed. Invalid payment signature.' },
      { status: 400 }
    );
  }

  const orderRecord = await repo.getPaymentOrderByRazorpayIdOrLoad(orderId);
  if (!orderRecord) {
    return NextResponse.json(
      { success: false, error: 'Unrecognized payment order. Payment order must be initiated by this server.' },
      { status: 400 }
    );
  }

  const resolvedBookingRef = requestedBookingRef || orderRecord.booking_reference;
  if (
    requestedBookingRef &&
    orderRecord.booking_reference !== requestedBookingRef &&
    orderRecord.receipt !== requestedBookingRef
  ) {
    return NextResponse.json(
      { success: false, error: 'Order-to-booking mismatch: this Razorpay order belongs to a different booking.' },
      { status: 403 }
    );
  }

  const existingCapturedTx = repo
    .getPaymentTransactions()
    .find((t) => t.razorpay_payment_id === paymentId && t.status === 'captured');
  if (existingCapturedTx) {
    if (
      existingCapturedTx.razorpay_order_id !== orderId ||
      existingCapturedTx.booking_reference !== resolvedBookingRef
    ) {
      return NextResponse.json(
        { success: false, error: 'Replay rejected: this Razorpay payment has already been redeemed.' },
        { status: 409 }
      );
    }
    const idempotentRes = NextResponse.json({
      success: true,
      idempotent: true,
      message: 'Payment already verified & confirmed.',
      bookingReference: resolvedBookingRef,
      order_id: orderId,
      orderId,
      payment_id: paymentId,
      paymentId,
      transactionId: existingCapturedTx.id,
    });
    if (attachCookie && request && resolvedBookingRef) {
      attachBookingAccessCookie(request, idempotentRes, resolvedBookingRef);
    }
    return idempotentRes;
  }

  if (orderRecord.status === 'PAID') {
    return NextResponse.json(
      { success: false, error: 'Replay rejected: this Razorpay order has already been settled.' },
      { status: 409 }
    );
  }

  if (!booking && resolvedBookingRef) {
    booking = repo.getBookingByReference(resolvedBookingRef);
    if (!booking) {
      booking = (await getBookingFromSupabase(undefined, resolvedBookingRef)) || undefined;
      if (booking) repo.upsertBookingCache(booking);
    }
  }

  if (booking) {
    const amountValidation = validateVerifiedPaymentAmount({
      booking,
      orderRecord,
      capturedPaise: orderRecord.amount_paise,
    });
    if (!amountValidation.valid) {
      return NextResponse.json(
        { success: false, error: amountValidation.error || 'Payment amount insufficient.' },
        { status: 400 }
      );
    }
  }

  const result = await commitVerifiedGatewayPayment({
    booking,
    bookingReference: resolvedBookingRef,
    orderRecord,
    razorpayOrderId: orderId,
    razorpayPaymentId: paymentId,
    razorpaySignature: signature,
    capturedPaise: orderRecord.amount_paise,
    method: typeof body.method === 'string' && body.method ? body.method : 'online',
    actor: defaultActor,
  });

  const settledBooking = result.booking || booking;
  const verifiedResponse = NextResponse.json({
    success: true,
    signature_valid: true,
    message:
      result.balanceDueAfter > 0
        ? `Advance deposit of ₹${result.paidRupees.toLocaleString('en-IN')} verified & reservation confirmed! Remaining balance ₹${result.balanceDueAfter.toLocaleString('en-IN')} due at check-in.`
        : 'Payment verified & reservation confirmed!',
    booking: settledBooking,
    bookingReference: settledBooking?.booking_reference || resolvedBookingRef || orderId,
    order_id: orderId,
    orderId,
    payment_id: paymentId,
    paymentId,
    transactionId: result.transaction?.id,
    paymentReference: result.paymentRecord?.payment_reference,
    status: settledBooking?.status,
    paymentStatus: settledBooking?.payment_status,
    paidAmount: settledBooking?.paid_amount,
    balanceDueAtCheckIn: result.balanceDueAfter,
  });

  if (attachCookie && request && settledBooking?.booking_reference) {
    attachBookingAccessCookie(request, verifiedResponse, settledBooking.booking_reference);
  }

  return verifiedResponse;
}
