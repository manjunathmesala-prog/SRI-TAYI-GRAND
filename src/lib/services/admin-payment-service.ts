import { repo } from '@/lib/db/repository';
import { PaymentMethod, PaymentRecord, PaymentStatus } from '@/types';

export interface RecordAdminPaymentParams {
  bookingReference: string;
  guestName?: string;
  amount: number;
  paymentMethod?: PaymentMethod;
  paymentReference?: string;
  paymentPurpose?: 'advance' | 'balance' | 'full';
  status?: PaymentStatus;
  actor: string;
  requireBookingExists?: boolean;
}

export type RecordAdminPaymentResult =
  | { ok: true; payment: PaymentRecord; remainingBalance: number }
  | { ok: false; status: number; error: string };

/**
 * Canonical folio/counter payment recording helper shared across
 * POST /api/admin/payments and POST /api/admin/operations (case 'record_payment').
 */
export async function recordAdminFolioPayment(
  params: RecordAdminPaymentParams
): Promise<RecordAdminPaymentResult> {
  const ref = String(params.bookingReference || '').trim();
  const numericAmount = Number(params.amount);

  if (!ref || !Number.isFinite(numericAmount) || numericAmount <= 0) {
    return {
      ok: false,
      status: 400,
      error: 'Valid bookingReference and positive numeric amount are required.',
    };
  }

  await Promise.all([
    repo.ensureBookingsLoaded(),
    repo.ensurePaymentsLoaded(),
    repo.ensureCashbookLoaded(),
  ]);

  const booking = repo.getBookingByReference(ref);
  if (params.requireBookingExists && !booking) {
    return {
      ok: false,
      status: 404,
      error: `Booking ${ref} not found.`,
    };
  }

  const trimmedPayRef =
    typeof params.paymentReference === 'string' && params.paymentReference.trim()
      ? params.paymentReference.trim()
      : undefined;

  const validPurpose =
    params.paymentPurpose === 'advance' || params.paymentPurpose === 'balance' || params.paymentPurpose === 'full'
      ? params.paymentPurpose
      : undefined;

  const payment = await repo.recordPayment(
    {
      booking_reference: ref,
      guest_name: params.guestName || booking?.guest_name || 'Walk-in / Direct Guest',
      amount: numericAmount,
      currency: 'INR',
      payment_method: (params.paymentMethod || 'cash') as PaymentMethod,
      ...(validPurpose ? { payment_purpose: validPurpose } : {}),
      ...(trimmedPayRef ? { payment_reference: trimmedPayRef } : {}),
      status: (params.status || 'successful') as PaymentStatus,
      paid_at: new Date().toISOString(),
    },
    params.actor || 'Front Desk'
  );

  const refreshed = repo.getBookingByReference(ref);
  const remainingBalance = refreshed
    ? Math.max(0, Math.round((refreshed.total_amount - (refreshed.paid_amount || 0)) * 100) / 100)
    : 0;

  return { ok: true, payment, remainingBalance };
}
