import { describe, it, expect, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

vi.mock('@/lib/razorpay', async () => {
  const actual = await vi.importActual<typeof import('@/lib/razorpay')>('@/lib/razorpay');
  return {
    ...actual,
    createRazorpayOrder: vi.fn(async (opts: { amount?: number; amountInPaise?: number; currency?: string; receipt?: string }) => {
      const amtPaise =
        typeof opts.amountInPaise === 'number'
          ? Math.round(opts.amountInPaise)
          : actual.inrToPaise(opts.amount || 0);
      return {
        id: `order_mock_${Date.now()}_${Math.floor(Math.random() * 9000)}`,
        amount: amtPaise,
        currency: opts.currency || 'INR',
        receipt: (opts.receipt || `rcpt_${Date.now()}`).substring(0, 40),
        status: 'created',
      };
    }),
  };
});

import { repo } from '@/lib/db/repository';
import { signSessionPayload } from '@/lib/auth';
import {
  computeAdvancePolicyBounds,
  validateAdvanceDepositAmount,
} from '@/lib/pricing';
import { POST as bookingCreatePost } from '@/app/api/bookings/create/route';
import { POST as bookingVerifyPost } from '@/app/api/bookings/verify/route';
import { POST as rzpCreateOrderPost } from '@/app/api/razorpay/create-order/route';
import { POST as rzpWebhookPost } from '@/app/api/razorpay/webhook/route';
import { POST as paymentsWebhookPost } from '@/app/api/payments/webhook/route';
import { POST as verifyPaymentAliasPost } from '@/app/api/verify-payment/route';
import { POST as reschedulePost } from '@/app/api/bookings/reschedule/route';
import { POST as cancelPost } from '@/app/api/bookings/cancel/route';
import { POST as adminBookingsPost } from '@/app/api/admin/bookings/route';
import { POST as opsPost } from '@/app/api/admin/operations/route';
import { OtaBookingService } from '@/lib/services/ota-booking-service';

function makeStaffHeaders(role: 'Super Admin' | 'Front Desk' = 'Front Desk') {
  const token = signSessionPayload({
    userId: 'test-staff-adv',
    name: 'Test Advance Staff',
    email: 'staffadv@sritayigrand.com',
    role,
    exp: Date.now() + 3600_000,
  });
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

function signRzpPayment(orderId: string, paymentId: string) {
  const secret = process.env.RAZORPAY_KEY_SECRET || '';
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function signRzpWebhook(rawBody: string) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

describe('Customer & Staff Partial Advance Booking End-to-End Suite', () => {
  beforeEach(async () => {
    process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_local';
    process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '4PqLtkwDSubGyKJXKmJN9Xfd';
    process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'whsec_sritayigrand_live_webhook_secret_key_2026';
    await repo.ensureAllLoaded();
  });

  it('1. Policy helpers enforce minimum floor and prevent ₹1 underpayment attacks', () => {
    const bounds = computeAdvancePolicyBounds(1890, {
      allowPayAtHotel: true,
      allowPartialAdvance: true,
      minAdvancePercentage: 20,
      minAdvanceFixedRupees: 500,
    });
    expect(bounds.minAdvanceRupees).toBe(500);
    expect(bounds.suggestedAdvanceRupees).toBe(945);
    expect(bounds.maxAdvanceRupees).toBe(1890);

    const rejectedOneInr = validateAdvanceDepositAmount({
      totalAmount: 5000,
      requestedAmount: 1,
      paymentPlan: 'advance',
    });
    expect(rejectedOneInr.valid).toBe(false);
    expect(rejectedOneInr.error).toContain('Minimum online payment');

    const validAdvance = validateAdvanceDepositAmount({
      totalAmount: 1890,
      requestedAmount: 1000,
      paymentPlan: 'advance',
    });
    expect(validAdvance.valid).toBe(true);
    expect(validAdvance.purpose).toBe('advance');
    expect(validAdvance.amountRupees).toBe(1000);
  });

  it('2. Blocks ₹1 custom advance on /api/bookings/create while confirming valid ₹1,000 advance & later ₹890 balance settlement', async () => {
    const checkIn = new Date(Date.now() + 20 * 86400_000).toISOString().split('T')[0];
    const checkOut = new Date(Date.now() + 21 * 86400_000).toISOString().split('T')[0];

    // Attack: attempt booking with ₹1 advance deposit
    const attackRes = await bookingCreatePost(
      new Request('http://localhost:3000/api/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.1' },
        body: JSON.stringify({
          categoryId: 'cat-double-03',
          checkIn,
          checkOut,
          adultsCount: 2,
          childrenCount: 0,
          roomsCount: 1,
          guestName: 'Tamper Attempt',
          guestEmail: 'tamper@example.com',
          guestPhone: '9876540001',
          paymentMethod: 'online',
          paymentPlan: 'advance',
          advanceAmount: 1,
        }),
      })
    );
    expect(attackRes.status).toBe(400);

    // Valid Customer Partial Advance Booking: ₹1,000 paid online out of ₹1,890 total
    const createRes = await bookingCreatePost(
      new Request('http://localhost:3000/api/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.2' },
        body: JSON.stringify({
          categoryId: 'cat-double-03',
          checkIn,
          checkOut,
          adultsCount: 2,
          childrenCount: 0,
          roomsCount: 1,
          guestName: 'Srinivas Rao',
          guestEmail: 'srinivas@example.com',
          guestPhone: '9876540002',
          paymentMethod: 'online',
          paymentPlan: 'advance',
          advanceAmount: 1000,
        }),
      })
    );
    expect(createRes.status).toBe(200);
    const createData = await createRes.json();
    expect(createData.paymentPurpose).toBe('advance');
    expect(createData.amountPayableNow).toBe(1000);
    expect(createData.razorpayOrder?.amount).toBe(100000);

    const ref = createData.bookingReference;
    const orderId1 = createData.razorpayOrder.id;
    const payId1 = `pay_adv_${Date.now()}`;
    const sig1 = signRzpPayment(orderId1, payId1);

    const verifyAdvRes = await bookingVerifyPost(
      new Request('http://localhost:3000/api/bookings/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingReference: ref,
          razorpayOrderId: orderId1,
          razorpayPaymentId: payId1,
          razorpaySignature: sig1,
        }),
      })
    );
    expect(verifyAdvRes.status).toBe(200);
    const verifyAdvData = await verifyAdvRes.json();
    expect(verifyAdvData.paymentStatus).toBe('partial');
    expect(verifyAdvData.paidAmount).toBe(1000);

    const afterAdv = repo.getBookingByReference(ref);
    expect(afterAdv?.status).toBe('confirmed');
    expect(afterAdv?.payment_status).toBe('partial');
    expect(afterAdv?.paid_amount).toBe(1000);
    const expectedBalance = Math.round(((afterAdv?.total_amount || 0) - 1000) * 100) / 100;
    expect(verifyAdvData.balanceDueAtCheckIn).toBe(expectedBalance);

    // Step 2: Customer returns to Confirmation page to settle remaining balance online
    const balOrderRes = await rzpCreateOrderPost(
      new Request('http://localhost:3000/api/razorpay/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.3' },
        body: JSON.stringify({
          bookingReference: ref,
          paymentPlan: 'balance',
        }),
      })
    );
    expect(balOrderRes.status).toBe(200);
    const balOrderData = await balOrderRes.json();
    expect(balOrderData.amountRupees).toBe(expectedBalance);
    expect(balOrderData.paymentPurpose).toBe('balance');

    const payId2 = `pay_bal_${Date.now()}`;
    const sig2 = signRzpPayment(balOrderData.orderId, payId2);
    const verifyBalRes = await verifyPaymentAliasPost(
      new Request('http://localhost:3000/api/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingReference: ref,
          razorpay_order_id: balOrderData.orderId,
          razorpay_payment_id: payId2,
          razorpay_signature: sig2,
        }),
      })
    );
    expect(verifyBalRes.status).toBe(200);
    const verifyBalData = await verifyBalRes.json();
    expect(verifyBalData.paymentStatus).toBe('successful');
    expect(verifyBalData.paidAmount).toBe(afterAdv?.total_amount);
    expect(verifyBalData.balanceDueAtCheckIn).toBe(0);
  });

  it('3. Webhooks (/api/razorpay/webhook & /api/payments/webhook) confirm server-issued partial advance as partial and block forged 1 INR payloads', async () => {
    const checkIn = new Date(Date.now() + 25 * 86400_000).toISOString().split('T')[0];
    const checkOut = new Date(Date.now() + 26 * 86400_000).toISOString().split('T')[0];

    const resA = await bookingCreatePost(
      new Request('http://localhost:3000/api/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.2.1' },
        body: JSON.stringify({
          categoryId: 'cat-double-03',
          checkIn,
          checkOut,
          adultsCount: 2,
          childrenCount: 0,
          roomsCount: 1,
          guestName: 'Webhook Advance Guest',
          guestEmail: 'whadv@example.com',
          guestPhone: '9876540003',
          paymentMethod: 'online',
          paymentPlan: 'advance',
          advanceAmount: 1000,
        }),
      })
    );
    const dataA = await resA.json();
    const refA = dataA.bookingReference;
    const orderIdA = dataA.razorpayOrder.id;

    // Underpayment spoof on valid advance order (₹1 instead of ₹1,000) must be blocked
    const badWhBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_bad_${Date.now()}`,
            order_id: orderIdA,
            amount: 100,
            currency: 'INR',
            notes: { booking_reference: refA },
          },
        },
      },
    });
    const badWhRes = await rzpWebhookPost(
      new Request('http://localhost:3000/api/razorpay/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRzpWebhook(badWhBody) },
        body: badWhBody,
      })
    );
    expect(badWhRes.status).toBe(200);
    expect(repo.getBookingByReference(refA)?.payment_status).toBe('pending');

    // Genuine ₹1,000 webhook via /api/payments/webhook sets 'partial' + 'confirmed'
    const goodWhBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_good_${Date.now()}`,
            order_id: orderIdA,
            amount: 100000,
            currency: 'INR',
            method: 'upi',
            notes: { booking_reference: refA },
          },
        },
      },
    });
    const goodWhRes = await paymentsWebhookPost(
      new NextRequest('http://localhost:3000/api/payments/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRzpWebhook(goodWhBody) },
        body: goodWhBody,
      })
    );
    expect(goodWhRes.status).toBe(200);
    const settledA = repo.getBookingByReference(refA);
    expect(settledA?.status).toBe('confirmed');
    expect(settledA?.payment_status).toBe('partial');
    expect(settledA?.paid_amount).toBe(1000);
  });

  it('4. Staff quick creates (/api/admin/operations & /api/admin/bookings) and OTA pay_at_hotel deposits record partial payment ledger cleanly', async () => {
    const checkIn = new Date(Date.now() + 28 * 86400_000).toISOString().split('T')[0];
    const checkOut = new Date(Date.now() + 29 * 86400_000).toISOString().split('T')[0];

    const opsRes = await opsPost(
      new NextRequest('http://localhost:3000/api/admin/operations', {
        method: 'POST',
        headers: makeStaffHeaders('Front Desk'),
        body: JSON.stringify({
          action: 'create_booking',
          bookingData: {
            guest_name: 'Tape Chart Advance',
            guest_phone: '9876540004',
            guest_email: 'tapechart@example.com',
            category_id: 'cat-double-03',
            check_in_date: checkIn,
            check_out_date: checkOut,
            total_amount: 1890,
            subtotal_amount: 1800,
            tax_amount: 90,
            paid_amount: 1000,
            payment_method: 'upi',
            payment_status: 'partial',
          },
        }),
      })
    );
    expect(opsRes.status).toBe(200);
    const opsData = await opsRes.json();
    expect(opsData.booking.payment_status).toBe('partial');
    expect(opsData.booking.paid_amount).toBe(1000);
    expect(
      repo.getPayments().some((p) => p.booking_reference === opsData.booking.booking_reference && p.amount === 1000)
    ).toBe(true);

    const adminPostRes = await adminBookingsPost(
      new NextRequest('http://localhost:3000/api/admin/bookings', {
        method: 'POST',
        headers: makeStaffHeaders('Front Desk'),
        body: JSON.stringify({
          guest_name: 'Desk Partial Guest',
          guest_phone: '9876540005',
          category_id: 'cat-double-03',
          check_in_date: checkIn,
          check_out_date: checkOut,
          total_amount: 1890,
          subtotal_amount: 1800,
          tax_amount: 90,
          paid_amount: 900,
          payment_method: 'cash',
        }),
      })
    );
    expect(adminPostRes.status).toBe(200);
    const adminData = await adminPostRes.json();
    expect(adminData.booking.payment_status).toBe('partial');
    expect(adminData.booking.paid_amount).toBe(900);

    // OTA Pay at Hotel with upfront deposit collected at desk
    const otaRes = await OtaBookingService.createOtaBooking(
      {
        userId: 'staff-ota',
        name: 'OTA Staff',
        email: 'staff@sritayigrand.com',
        role: 'Front Desk',
        token: 'test-token-ota',
        expiresAt: Date.now() + 3600_000,
      },
      {
        otaPlatform: 'booking_com',
        otaVoucherId: `BDC-PARTIAL-${Date.now()}`,
        categoryId: 'cat-double-03',
        roomsCount: 1,
        checkInDate: checkIn,
        checkOutDate: checkOut,
        guestName: 'OTA Partial Guest',
        guestPhone: '9876540006',
        paymentResponsibility: 'pay_at_hotel',
        grossVoucherAmount: 2400,
        amountCollected: 1000,
        paymentMethod: 'upi',
      }
    );
    expect(otaRes.reservation.payment_status).toBe('partial');
    expect(otaRes.reservation.paid_amount).toBe(1000);
    expect(otaRes.payment?.amount).toBe(1000);

    // Reschedule recalculates status cleanly & cancel reports refundEligibleAmount strictly from paid_amount
    const rCheckIn = new Date(Date.now() + 35 * 86400_000).toISOString().split('T')[0];
    const rCheckOut = new Date(Date.now() + 37 * 86400_000).toISOString().split('T')[0];
    const reschedRes = await reschedulePost(
      new NextRequest('http://localhost:3000/api/bookings/reschedule', {
        method: 'POST',
        headers: makeStaffHeaders('Front Desk'),
        body: JSON.stringify({
          bookingReference: opsData.booking.booking_reference,
          newCheckInDate: rCheckIn,
          newCheckOutDate: rCheckOut,
        }),
      })
    );
    expect(reschedRes.status).toBe(200);
    const reschedData = await reschedRes.json();
    expect(reschedData.booking.payment_status).toBe('partial');

    const cancelRes = await cancelPost(
      new NextRequest('http://localhost:3000/api/bookings/cancel', {
        method: 'POST',
        headers: makeStaffHeaders('Front Desk'),
        body: JSON.stringify({
          bookingReference: opsData.booking.booking_reference,
          reason: 'Guest cancelled before check-in',
        }),
      })
    );
    expect(cancelRes.status).toBe(200);
    const cancelData = await cancelRes.json();
    expect(cancelData.paidAmount).toBe(1000);
    expect(cancelData.refundEligibleAmount).toBe(1000);
  });
});
