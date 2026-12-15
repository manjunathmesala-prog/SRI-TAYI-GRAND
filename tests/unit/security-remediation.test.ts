import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

import {
  authenticateStaff,
  signSessionPayload,
  verifySessionToken,
  revokeSessionToken,
} from '@/lib/auth';
import { verifyEdgeSession } from '@/lib/auth-edge';
import { getAuthenticatedSession } from '@/lib/rbac/middleware';
import { canAccessRoute } from '@/lib/rbac/types';
import { repo } from '@/lib/db/repository';

import { POST as authPost, DELETE as authDelete } from '@/app/api/admin/auth/route';
import { GET as opsGet, POST as opsPost } from '@/app/api/admin/operations/route';
import { POST as enquiriesPost } from '@/app/api/admin/enquiries/route';
import { GET as categoriesGet } from '@/app/api/admin/rooms/categories/route';
import { GET as reviewsGet } from '@/app/api/reviews/route';
import { GET as settingsGet } from '@/app/api/admin/settings/route';
import { GET as auditLogsGet } from '@/app/api/admin/audit-logs/route';
import { GET as expensesGet } from '@/app/api/admin/expenses/route';
import { DELETE as bookingsDelete } from '@/app/api/admin/bookings/route';

import { GET as rfidCardsGet, POST as rfidCardsPost } from '@/app/api/rfid/cards/route';
import { GET as rfidBridgeGet, POST as rfidBridgePost } from '@/app/api/rfid/bridge/route';
import { POST as rfidLogsPost } from '@/app/api/admin/rfid-logs/route';
import { GET as downloadSetupGet } from '@/app/api/rfid/download-setup/route';

import { POST as createOrderPost } from '@/app/api/create-order/route';
import { POST as rzpCreateOrderPost } from '@/app/api/razorpay/create-order/route';
import { POST as rzpVerifyPost } from '@/app/api/razorpay/verify-payment/route';
import { GET as bookingVerifyGet, POST as bookingVerifyPost } from '@/app/api/bookings/verify/route';
import { POST as rzpWebhookPost } from '@/app/api/razorpay/webhook/route';

import { POST as walkInBookPost } from '@/app/api/walk-in/book/route';
import { GET as pickupStatusGet } from '@/app/api/walk-in/pickup-status/route';
import { GET as standeeQrGet } from '@/app/api/walk-in/standee-qr/route';

function makeStaffToken(role: 'Super Admin' | 'Hotel Manager' | 'Front Desk' | 'Housekeeping') {
  return signSessionPayload({
    userId: `test-${role.toLowerCase().replace(/\s+/g, '-')}`,
    name: `Test ${role}`,
    email: `${role.toLowerCase().replace(/\s+/g, '')}@sritayigrand.com`,
    role,
    exp: Date.now() + 3600_000,
  });
}

describe('Security Remediation Verification Suite', () => {
  beforeAll(async () => {
    await repo.ensureAllLoaded();
  });

  describe('1. Authentication, Secret Hygiene & Session Hardening', () => {
    it('rejects tokens signed with the removed legacy fallback secret', async () => {
      const legacySecret = 'sri_tayi_grand_secure_default_hmac_jwt_secret_kadiri_2026_enterprise';
      const dataB64 = Buffer.from(
        JSON.stringify({
          userId: '00000000-0000-0000-0000-000000000001',
          name: 'Forged Admin',
          email: 'admin@sritayigrand.com',
          role: 'Super Admin',
          exp: Date.now() + 60_000,
        })
      ).toString('base64url');
      const sig = crypto.createHmac('sha256', legacySecret).update(dataB64).digest('base64url');
      const forged = `${dataB64}.${sig}`;

      expect(verifySessionToken(forged)).toBeNull();
      expect(await verifyEdgeSession(forged)).toBeNull();
    });

    it('enforces exact passwords without trailing-! tolerance or universal master bypass', () => {
      const saPass = process.env.SUPER_ADMIN_PASSWORD || '';
      const staffPass = process.env.STAFF_PASSWORD || '';
      expect(saPass.length).toBeGreaterThan(8);

      const ok = authenticateStaff('admin@sritayigrand.com', saPass);
      expect(ok.success).toBe(true);

      // Trailing '!' tolerance removed
      const withoutBang = saPass.endsWith('!') ? saPass.slice(0, -1) : `${saPass}!`;
      expect(authenticateStaff('admin@sritayigrand.com', withoutBang).success).toBe(false);

      // Lower privilege role password rejected on Super Admin account
      if (staffPass && staffPass !== saPass) {
        expect(authenticateStaff('admin@sritayigrand.com', staffPass).success).toBe(false);
      }
    });

    it('login sets httpOnly cookie, hides raw token from JSON, and logout revokes JTI', async () => {
      const saPass = process.env.SUPER_ADMIN_PASSWORD || '';
      const loginReq = new NextRequest('http://localhost:3000/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@sritayigrand.com', password: saPass }),
      });

      const res = await authPost(loginReq);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.session.token).toBeUndefined();

      const cookieToken = res.cookies.get('stg_session')?.value;
      expect(cookieToken).toBeDefined();
      expect(verifySessionToken(cookieToken)).not.toBeNull();

      // Revoke via DELETE /api/admin/auth
      const logoutReq = new NextRequest('http://localhost:3000/api/admin/auth', {
        method: 'DELETE',
        headers: { Cookie: `stg_session=${cookieToken}` },
      });
      const logoutRes = await authDelete(logoutReq);
      expect(logoutRes.status).toBe(200);
      expect(verifySessionToken(cookieToken)).toBeNull();
    });

    it('rejects ?token=... URL query strings in RBAC middleware', () => {
      const token = makeStaffToken('Super Admin');
      const req = new Request(`http://localhost:3000/api/admin/settings?token=${encodeURIComponent(token)}`);
      expect(getAuthenticatedSession(req)).toBeNull();
      revokeSessionToken(token);
    });

    it('fails closed on unmapped /admin/* sub-paths for non-Super-Admin roles', () => {
      expect(canAccessRoute('Front Desk', '/admin/some-new-hidden-panel')).toBe(false);
      expect(canAccessRoute('Hotel Manager', '/admin/settings')).toBe(false);
      expect(canAccessRoute('Front Desk', '/admin/reservations')).toBe(true);
    });
  });

  describe('2. Unauthenticated Access & RBAC Privilege Escalation Controls', () => {
    it('blocks unauthenticated admin/internal endpoints cleanly', async () => {
      const rCreateBooking = await opsPost(
        new NextRequest('http://localhost:3000/api/admin/operations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create_booking',
            bookingData: {
              category_id: 'cat-double-03',
              guest_name: 'Attacker',
              guest_phone: '9999999999',
              check_in_date: '2026-12-20',
              check_out_date: '2026-12-21',
              total_amount: 0,
              payment_status: 'successful',
            },
          }),
        })
      );
      expect(rCreateBooking.status).toBe(401);

      const rEnquiry = await enquiriesPost(
        new NextRequest('http://localhost:3000/api/admin/enquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Spam', phone: '9999999999' }),
        })
      );
      expect(rEnquiry.status).toBe(401);

      const rCats = await categoriesGet(new NextRequest('http://localhost:3000/api/admin/rooms/categories'));
      expect(rCats.status).toBe(401);

      const rReviewsAll = await reviewsGet(new NextRequest('http://localhost:3000/api/reviews?all=true'));
      expect(rReviewsAll.status).toBe(401);

      const rSetup = await downloadSetupGet(new NextRequest('http://localhost:3000/api/rfid/download-setup'));
      expect(rSetup.status).toBe(401);

      const rCards = await rfidCardsGet(new Request('http://localhost:3000/api/rfid/cards'));
      expect(rCards.status).toBe(401);

      const rBridge = await rfidBridgeGet(new Request('http://localhost:3000/api/rfid/bridge'));
      expect(rBridge.status).toBe(401);

      const rRfidLogs = await rfidLogsPost(
        new Request('http://localhost:3000/api/admin/rfid-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'TAP_ACTIVATE', room_number: '101' }),
        })
      );
      expect(rRfidLogs.status).toBe(401);
    });

    it('prevents Front Desk & Housekeeping privilege escalation', async () => {
      const frontDeskToken = makeStaffToken('Front Desk');
      const housekeepingToken = makeStaffToken('Housekeeping');

      const fdHeaders = { Authorization: `Bearer ${frontDeskToken}` };
      const hkHeaders = { Authorization: `Bearer ${housekeepingToken}` };

      expect((await settingsGet(new NextRequest('http://localhost:3000/api/admin/settings', { headers: fdHeaders }))).status).toBe(403);
      expect((await auditLogsGet(new NextRequest('http://localhost:3000/api/admin/audit-logs', { headers: fdHeaders }))).status).toBe(403);
      expect((await expensesGet(new NextRequest('http://localhost:3000/api/admin/expenses', { headers: fdHeaders }))).status).toBe(403);
      expect((await bookingsDelete(new NextRequest('http://localhost:3000/api/admin/bookings?ref=NOPE', { method: 'DELETE', headers: fdHeaders }))).status).toBe(403);

      const rSuperAdminCard = await rfidCardsPost(
        new Request('http://localhost:3000/api/rfid/cards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...fdHeaders },
          body: JSON.stringify({ action: 'create_super_admin' }),
        })
      );
      expect(rSuperAdminCard.status).toBe(403);

      // Scoped GET /api/admin/operations strips accounting/audit logs for Housekeeping
      const opsRes = await opsGet(new NextRequest('http://localhost:3000/api/admin/operations', { headers: hkHeaders }));
      expect(opsRes.status).toBe(200);
      const opsData = await opsRes.json();
      expect(opsData.glAccounts).toEqual([]);
      expect(opsData.auditLogs).toEqual([]);
      expect(opsData.bookings).toEqual([]);
      expect(opsData.payments).toEqual([]);

      revokeSessionToken(frontDeskToken);
      revokeSessionToken(housekeepingToken);
    });
  });

  describe('3. RFID Bridge SSRF Prevention', () => {
    it('blocks unauthorized hosts and arbitrary endpoints even for authenticated staff', async () => {
      const token = makeStaffToken('Front Desk');
      const ssrfGet = await rfidBridgeGet(
        new Request('http://localhost:3000/api/rfid/bridge?host=http://169.254.169.254', {
          headers: { Authorization: `Bearer ${token}` },
        })
      );
      expect(ssrfGet.status).toBe(400);

      const badEndpointPost = await rfidBridgePost(
        new Request('http://localhost:3000/api/rfid/bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ targetHost: 'https://rfid.sritayigrand.com', endpoint: '/admin/shutdown' }),
        })
      );
      expect(badEndpointPost.status).toBe(400);
      revokeSessionToken(token);
    });
  });

  describe('4. Payment Integrity & Cross-Booking Anti-Replay', () => {
    it('blocks unauthenticated custom amount order creation & ₹1 payment substitution', async () => {
      // Unauthenticated custom-amount /api/create-order blocked
      const rawOrderRes = await createOrderPost(
        new Request('http://localhost:3000/api/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: 100, notes: { booking_reference: 'FAKE-REF' } }),
        })
      );
      expect(rawOrderRes.status).toBe(403);

      // /api/razorpay/create-order no longer accepts caller-controlled raw amount
      const rzpCustomRes = await rzpCreateOrderPost(
        new Request('http://localhost:3000/api/razorpay/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amountInPaise: 100 }),
        })
      );
      expect(rzpCustomRes.status).toBe(400);

      // Create ₹5000 pending booking and try to verify with a ₹1 (100 paise) order signature
      const tomorrow = new Date(Date.now() + 40 * 86400_000).toISOString().split('T')[0];
      const dayAfter = new Date(Date.now() + 41 * 86400_000).toISOString().split('T')[0];
      const highValueBooking = await repo.createBooking({
        guest_id: 'sec-test-guest',
        guest_name: 'High Value Guest',
        guest_phone: '9876500001',
        guest_email: 'highvalue@example.com',
        check_in_date: tomorrow,
        check_out_date: dayAfter,
        category_id: 'cat-suite-01',
        category_name: 'Executive Suite',
        adults_count: 2,
        children_count: 0,
        rooms_count: 1,
        status: 'pending',
        payment_status: 'pending',
        payment_method: 'online',
        room_charges_amount: 5000,
        extra_persons_count: 0,
        extra_person_charges_amount: 0,
        subtotal_amount: 5000,
        tax_amount: 0,
        additional_charges_amount: 0,
        total_amount: 5000,
        paid_amount: 0,
      });

      const oneRupeeOrderId = `order_one_inr_${Date.now()}`;
      const oneRupeePaymentId = `pay_one_inr_${Date.now()}`;
      repo.createPaymentOrder({
        booking_reference: highValueBooking.booking_reference,
        guest_name: 'High Value Guest',
        guest_email: 'highvalue@example.com',
        guest_phone: '9876500001',
        amount_paise: 100,
        amount_rupees: 1,
        currency: 'INR',
        status: 'PENDING',
        razorpay_order_id: oneRupeeOrderId,
        receipt: highValueBooking.booking_reference,
      });

      const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
      const sig = crypto.createHmac('sha256', keySecret).update(`${oneRupeeOrderId}|${oneRupeePaymentId}`).digest('hex');

      const verifyOneRes = await bookingVerifyPost(
        new Request('http://localhost:3000/api/bookings/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookingReference: highValueBooking.booking_reference,
            razorpayOrderId: oneRupeeOrderId,
            razorpayPaymentId: oneRupeePaymentId,
            razorpaySignature: sig,
          }),
        })
      );
      expect(verifyOneRes.status).toBe(400);
      expect(repo.getBookingByReference(highValueBooking.booking_reference)?.payment_status).toBe('pending');

      // Also verify underpaid webhook cannot confirm booking
      const whPayload = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_wh_under_${Date.now()}`,
              order_id: oneRupeeOrderId,
              amount: 100,
              currency: 'INR',
              notes: { booking_reference: highValueBooking.booking_reference },
            },
          },
        },
      });
      const whSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
      const whSig = crypto.createHmac('sha256', whSecret).update(whPayload).digest('hex');
      const whRes = await rzpWebhookPost(
        new Request('http://localhost:3000/api/razorpay/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig },
          body: whPayload,
        })
      );
      expect(whRes.status).toBe(200);
      expect(repo.getBookingByReference(highValueBooking.booking_reference)?.payment_status).toBe('pending');

      // Verify paid signature from Booking A cannot replay onto Booking B
      const futureBStart = new Date(Date.now() + 45 * 86400_000).toISOString().split('T')[0];
      const futureBEnd = new Date(Date.now() + 46 * 86400_000).toISOString().split('T')[0];
      const bookingB = await repo.createBooking({
        guest_id: 'sec-test-guest-b',
        guest_name: 'Victim Guest',
        guest_phone: '9876500002',
        guest_email: 'victim@example.com',
        check_in_date: futureBStart,
        check_out_date: futureBEnd,
        category_id: 'cat-suite-01',
        category_name: 'Executive Suite',
        adults_count: 1,
        children_count: 0,
        rooms_count: 1,
        status: 'pending',
        payment_status: 'pending',
        payment_method: 'online',
        room_charges_amount: 5000,
        extra_persons_count: 0,
        extra_person_charges_amount: 0,
        subtotal_amount: 5000,
        tax_amount: 0,
        additional_charges_amount: 0,
        total_amount: 5000,
        paid_amount: 0,
      });

      const fullOrderA = `order_full_a_${Date.now()}`;
      const fullPayA = `pay_full_a_${Date.now()}`;
      repo.createPaymentOrder({
        booking_reference: highValueBooking.booking_reference,
        guest_name: 'High Value Guest',
        guest_email: 'highvalue@example.com',
        guest_phone: '9876500001',
        amount_paise: 500000,
        amount_rupees: 5000,
        currency: 'INR',
        status: 'PENDING',
        razorpay_order_id: fullOrderA,
        receipt: highValueBooking.booking_reference,
      });
      const fullSigA = crypto.createHmac('sha256', keySecret).update(`${fullOrderA}|${fullPayA}`).digest('hex');
      const okVerifyA = await rzpVerifyPost(
        new Request('http://localhost:3000/api/razorpay/verify-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookingReference: highValueBooking.booking_reference,
            orderId: fullOrderA,
            paymentId: fullPayA,
            signature: fullSigA,
          }),
        })
      );
      expect(okVerifyA.status).toBe(200);

      const replayToB = await rzpVerifyPost(
        new Request('http://localhost:3000/api/razorpay/verify-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookingReference: bookingB.booking_reference,
            orderId: fullOrderA,
            paymentId: fullPayA,
            signature: fullSigA,
          }),
        })
      );
      expect([403, 409]).toContain(replayToB.status);
      expect(repo.getBookingByReference(bookingB.booking_reference)?.payment_status).toBe('pending');
    });
  });

  describe('5. Walk-In Kiosk Tokens, Booking PII Masking & QR Safety', () => {
    it('blocks prefix bypass, missing kiosk token, phishing standee QR, and unverified PII', async () => {
      expect(repo.verifyKioskToken('STG_RECEPT_ANY_ATTACKER_STRING')).toBe(false);

      const missingTokenRes = await walkInBookPost(
        new Request('http://localhost:3000/api/walk-in/book', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            categoryId: 'cat-double-03',
            guestName: 'Test',
            guestPhone: '9849012345',
            idProofType: 'aadhaar',
            idProofNumber: '123412341234',
          }),
        })
      );
      expect(missingTokenRes.status).toBe(403);

      const unauthQr = await standeeQrGet(new Request('http://localhost:3000/api/walk-in/standee-qr?targetUrl=https://evil.example'));
      expect(unauthQr.status).toBe(401);

      const fdToken = makeStaffToken('Front Desk');
      const evilQr = await standeeQrGet(
        new Request('http://localhost:3000/api/walk-in/standee-qr?targetUrl=https://evil.example/phish', {
          headers: { Authorization: `Bearer ${fdToken}` },
        })
      );
      expect(evilQr.status).toBe(400);
      revokeSessionToken(fdToken);

      // Booking verify without cookie/contact masks PII
      const bookings = repo.getBookings();
      const sampleRef = bookings[0]?.booking_reference;
      expect(sampleRef).toBeDefined();
      const anonVerify = await bookingVerifyGet(
        new Request(`http://localhost:3000/api/bookings/verify?reference=${encodeURIComponent(sampleRef)}`)
      );
      expect(anonVerify.status).toBe(200);
      const anonData = await anonVerify.json();
      expect(anonData.guestVerified).toBe(false);
      expect(anonData.booking.guest_phone).toBeUndefined();
      expect(anonData.booking.guest_email).toBeUndefined();
      expect(anonData.booking.id_proof_number).toBeUndefined();

      // Pickup status rejects guessing pickup code alone without matching bookingReference
      const pickupOnlyRes = await pickupStatusGet(
        new Request('http://localhost:3000/api/walk-in/pickup-status?code=TG-0000')
      );
      expect([403, 404]).toContain(pickupOnlyRes.status);
    });
  });
});
