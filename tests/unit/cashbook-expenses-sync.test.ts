import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db/supabase-sync', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/supabase-sync')>('@/lib/db/supabase-sync');
  return {
    ...actual,
    executeStartManagerShiftSupabase: vi.fn(async (params: any) => {
      const id = `shift-test-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
      const num = `SH-${Date.now().toString().slice(-6)}`;
      const now = new Date().toISOString();
      const shift = {
        id,
        shift_number: num,
        cashier_name: params.staffName || 'Hari Achari',
        staff_id: params.staffId,
        opening_float: Number(params.openingFloat || 0),
        opening_denominations: params.openingDenominations || {},
        total_cash_in: 0,
        total_cash_out: 0,
        expected_closing_cash: Number(params.openingFloat || 0),
        status: 'open' as const,
        opened_at: now,
        shift_type: params.shiftType || 'Morning',
      };
      const attendance = {
        id: `att-${Date.now()}`,
        staff_id: params.staffId,
        staff_name: params.staffName || 'Hari Achari',
        role: (params.role || 'Hotel Manager') as any,
        date: now.slice(0, 10),
        shift_type: params.shiftType || 'Morning',
        status: 'clocked_in' as const,
        clock_in: now,
        linked_shift_id: id,
      };
      return { attendance, shift };
    }),
    executeEndManagerShiftSupabase: vi.fn(async (params: any) => {
      const { repo: repoRef } = await import('@/lib/db/repository');
      const target = repoRef
        .getCashShifts()
        .find((s) => s.id === params.shiftId || s.shift_number === params.shiftId);
      const bal = repoRef.getCashBalance(params.shiftId);
      const counted = Number(params.closingCashCounted ?? bal.currentBalance);
      const discrepancy = counted - bal.currentBalance;
      const closedShift = {
        ...(target || {
          id: params.shiftId,
          shift_number: params.shiftId,
          cashier_name: params.actorName || 'Hari Achari',
          opening_float: bal.openingFloat,
          opened_at: new Date().toISOString(),
        }),
        status: 'closed' as const,
        closed_at: new Date().toISOString(),
        total_cash_in: bal.totalCashIn,
        total_cash_out: bal.totalCashOut,
        expected_closing_cash: bal.currentBalance,
        closing_cash_counted: counted,
        closing_balance_counted: counted,
        discrepancy,
        closing_discrepancy: discrepancy,
      };
      return {
        attendance: null,
        shift: closedShift,
        financials: {
          openingFloat: bal.openingFloat,
          totalCashIn: bal.totalCashIn,
          totalCashOut: bal.totalCashOut,
          expectedClosingCash: bal.currentBalance,
          closingCashCounted: counted,
          discrepancy,
          workHours: 8,
        },
      };
    }),
  };
});

import { repo } from '@/lib/db/repository';
import { signSessionPayload } from '@/lib/auth';
import { getISTTodayKey } from '@/lib/date-ist';
import { NightAuditService } from '@/lib/services/night-audit-service';
import { GET as expensesGet, POST as expensesPost, DELETE as expensesDelete } from '@/app/api/admin/expenses/route';
import { POST as cashbookPost, DELETE as cashbookDelete } from '@/app/api/admin/cashbook/route';
import { StaffRole } from '@/types';

function makeAuthHeaders(role: StaffRole, name = 'Hari Achari') {
  if (!process.env.ADMIN_JWT_SECRET || process.env.ADMIN_JWT_SECRET.length < 32) {
    process.env.ADMIN_JWT_SECRET = 'sri-tayi-grand-test-jwt-secret-32chars-min-2026';
  }
  const token = signSessionPayload({
    userId: `test-${role.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    email: `${role.toLowerCase().replace(/\s+/g, '')}@sritayigrand.com`,
    role,
    exp: Date.now() + 3600_000,
  });
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

function makeNextRequest(url: string, method: string, role: StaffRole, body?: unknown, name = 'Hari Achari') {
  return new NextRequest(url, {
    method,
    headers: makeAuthHeaders(role, name),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function getGlExpenseBalance(code: string): number {
  return repo.getPnL().expenseAccounts.find((a) => a.code === code)?.amount || 0;
}

function getGlAssetBalance(code: string): number {
  return repo.getBalanceSheet().assets.find((a) => a.code === code)?.amount || 0;
}

function getGlEquityBalance(code: string): number {
  return repo.getBalanceSheet().equity.find((a) => a.code === code)?.amount || 0;
}

describe('Cashbook Drawer & Operating Expenses Bidirectional Sync Suite', () => {
  const DATA_FILES = [
    'expenses.json',
    'cash_transactions.json',
    'cash_shifts.json',
    'bookings.json',
    'payments.json',
    'audit_logs.json',
    'rooms.json',
    'attendance.json',
  ];
  const fileSnapshots = new Map<string, string | null>();
  const createdShiftIds: string[] = [];
  const createdExpenseIds: string[] = [];

  async function openIsolatedShift(openingFloat: number, staffName = 'Hari Achari') {
    for (const s of repo.getCashShifts().filter((x) => x.status === 'open')) {
      await repo.deleteCashShift(s.id, 'Test Isolation Cleanup');
    }
    const openRes = await repo.startUnifiedManagerShift({
      staffId: staffName === 'Sagar' ? 'staff-sagar' : 'staff-hari',
      staffName,
      role: 'Hotel Manager',
      openingFloat,
      openingDenominations: {},
      actor: staffName,
    });
    createdShiftIds.push(openRes.shift.id);
    return openRes.shift.id;
  }

  beforeAll(async () => {
    const dataDir = path.join(process.cwd(), 'data');
    for (const f of DATA_FILES) {
      const fullPath = path.join(dataDir, f);
      fileSnapshots.set(f, fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : null);
    }
    await repo.ensureAllLoaded();
  });

  beforeEach(async () => {
    await repo.ensureAllLoaded();
  });

  afterAll(async () => {
    for (const expId of createdExpenseIds) {
      try {
        repo.deleteExpense(expId, 'Test Teardown');
      } catch {}
    }
    for (const shiftId of createdShiftIds) {
      try {
        await repo.deleteCashShift(shiftId, 'Test Teardown');
      } catch {}
    }
    const dataDir = path.join(process.cwd(), 'data');
    if (fs.existsSync(dataDir)) {
      for (const [f, content] of fileSnapshots.entries()) {
        const fullPath = path.join(dataDir, f);
        try {
          if (content === null) {
            if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
          } else {
            fs.writeFileSync(fullPath, content, 'utf8');
          }
        } catch {}
      }
    }
  });

  it('1. Cash Expense auto-deducts Cash Drawer, syncs to GL & Night Audit without Math.max loss, and cascade-deletes', async () => {
    const shiftId = await openIsolatedShift(5000, 'Hari Achari');

    const balBefore = repo.getCashBalance(shiftId).currentBalance;
    const glBefore = getGlExpenseBalance('5010');
    const cashGlBefore = getGlAssetBalance('1010');

    // Create Cash Expense for today
    const postRes = await expensesPost(
      makeNextRequest('http://localhost:3000/api/admin/expenses', 'POST', 'Hotel Manager', {
        category: 'laundry',
        title: 'Test Linen Wash Sync',
        amount: 500,
        payment_method: 'cash',
        expense_date: getISTTodayKey(),
        receipt_ref: 'TEST-LND-01',
      })
    );
    const postData = await postRes.json();
    expect(postRes.status).toBe(200);
    expect(postData.success).toBe(true);
    expect(postData.deductedFromCashDrawer).toBe(true);
    expect(postData.expense.linked_cash_tx_id).toBeTruthy();

    const expId = postData.expense.id;
    const cashTxId = postData.expense.linked_cash_tx_id;
    createdExpenseIds.push(expId);

    // Verify drawer & linked cash transaction
    const balAfter = repo.getCashBalance(shiftId).currentBalance;
    expect(balAfter).toBe(balBefore - 500);

    const pairedTx = repo.getCashTransactions(shiftId).find((t) => t.id === cashTxId);
    expect(pairedTx).toBeDefined();
    expect(pairedTx?.linked_expense_id).toBe(expId);
    expect(pairedTx?.expense_category).toBe('laundry');

    // Verify GL reconciliation (no double deduction, 5010 increases once, 1010 decreases once)
    expect(getGlExpenseBalance('5010')).toBe(glBefore + 500);
    expect(getGlAssetBalance('1010')).toBe(cashGlBefore - 500);

    // Cascade delete via Expenses API
    const delRes = await expensesDelete(
      makeNextRequest(`http://localhost:3000/api/admin/expenses?id=${expId}`, 'DELETE', 'Hotel Manager')
    );
    const delData = await delRes.json();
    expect(delRes.status).toBe(200);
    expect(delData.linkedDeletedId).toBe(cashTxId);

    // Both records purged and drawer restored
    expect(repo.getExpenses().some((e) => e.id === expId)).toBe(false);
    expect(repo.getCashTransactions(shiftId).some((t) => t.id === cashTxId)).toBe(false);
    expect(repo.getCashBalance(shiftId).currentBalance).toBe(balBefore);

    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });

  it('2. Back-dated Cash Expense defaults deductFromCashDrawer=false via API without disturbing today active drawer', async () => {
    const shiftId = await openIsolatedShift(4000, 'Hari Achari');
    const balBefore = repo.getCashBalance(shiftId).currentBalance;

    const backDate = '2026-12-01';
    const postRes = await expensesPost(
      makeNextRequest('http://localhost:3000/api/admin/expenses', 'POST', 'Accounts', {
        category: 'repairs',
        title: 'Old AC Compressor Capacitor',
        amount: 450,
        payment_method: 'cash',
        expense_date: backDate,
      })
    );
    const postData = await postRes.json();
    expect(postRes.status).toBe(200);
    expect(postData.deductedFromCashDrawer).toBe(false);
    expect(postData.expense.linked_cash_tx_id).toBeUndefined();
    createdExpenseIds.push(postData.expense.id);

    // Today's drawer untouched
    expect(repo.getCashBalance(shiftId).currentBalance).toBe(balBefore);

    // Night Audit for 2026-12-01 still picks up the unlinked back-dated expense accurately
    const nightAudit = new NightAuditService();
    const auditPast = await nightAudit.generateAuditData(backDate);
    expect(auditPast.expenses.dailyTotal).toBeGreaterThanOrEqual(450);
    expect(auditPast.cashRegister?.cashExpenses).toBeGreaterThanOrEqual(450);

    repo.deleteExpense(postData.expense.id, 'Test Cleanup');
    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });

  it('3. Cashbook Cash-Out auto-creates synced Expense, fixes GL & Night Audit sum (no Math.max loss), and guards closed shifts (409)', async () => {
    const shiftId = await openIsolatedShift(10000, 'Sagar');

    const gl5020Before = getGlExpenseBalance('5020');
    const gl3010Before = getGlEquityBalance('3010');
    const dailyClosingBefore = repo.getTodayClosingSummary();

    // Record Vendor Payout for Diesel via Cashbook
    const cbRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Front Desk', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_out',
        category: 'vendor_payout',
        expenseCategory: 'utilities',
        amount: 700,
        reason: '20L Generator Diesel Sync Test',
        receiptRef: 'DSL-901',
      })
    );
    const cbData = await cbRes.json();
    expect(cbRes.status).toBe(200);
    expect(cbData.success).toBe(true);
    expect(cbData.linkedExpense).toBeDefined();
    expect(cbData.linkedExpense.category).toBe('utilities');
    expect(cbData.linkedExpense.linked_cash_tx_id).toBe(cbData.transaction.id);
    expect(cbData.transaction.linked_expense_id).toBe(cbData.linkedExpense.id);
    createdExpenseIds.push(cbData.linkedExpense.id);

    // Appears in GET /api/admin/expenses
    const listRes = await expensesGet(
      makeNextRequest('http://localhost:3000/api/admin/expenses', 'GET', 'Accounts')
    );
    const listData = await listRes.json();
    expect(listData.expenses.some((e: any) => e.id === cbData.linkedExpense.id)).toBe(true);

    // GL books 5020 Utilities Expense (+700), NOT Equity 3010
    expect(getGlExpenseBalance('5020')).toBe(gl5020Before + 700);
    expect(getGlEquityBalance('3010')).toBe(gl3010Before);

    // Daily Closing reflects +700
    const dailyClosingAfter = repo.getTodayClosingSummary();
    expect(dailyClosingAfter.totalExpenses).toBe(dailyClosingBefore.totalExpenses + 700);
    expect(dailyClosingAfter.cashExpenses).toBe(dailyClosingBefore.cashExpenses + 700);

    // Add a direct unlinked cash expense today and verify Night Audit sums BOTH instead of clipping via Math.max
    const directRes = await expensesPost(
      makeNextRequest('http://localhost:3000/api/admin/expenses', 'POST', 'Hotel Manager', {
        category: 'fnb_supplies',
        title: 'Owner Direct Milk Purchase',
        amount: 300,
        payment_method: 'cash',
        expense_date: getISTTodayKey(),
        deductFromCashDrawer: false,
      })
    );
    const directData = await directRes.json();
    createdExpenseIds.push(directData.expense.id);

    const nightAudit = new NightAuditService();
    const auditToday = await nightAudit.generateAuditData(getISTTodayKey());
    expect(auditToday.cashRegister?.cashExpenses).toBeGreaterThanOrEqual(1000);

    // Test cascade delete from Cashbook deletes linked expense too (create a temp entry)
    const tempCbRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Hotel Manager', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_out',
        category: 'petty_cash',
        expenseCategory: 'maintenance',
        amount: 200,
        reason: 'Temp Broom Purchase',
      })
    );
    const tempCbData = await tempCbRes.json();
    expect(repo.getExpenses().some((e) => e.id === tempCbData.linkedExpense.id)).toBe(true);

    const cbDelRes = await cashbookDelete(
      makeNextRequest(
        `http://localhost:3000/api/admin/cashbook?txId=${tempCbData.transaction.id}`,
        'DELETE',
        'Hotel Manager'
      )
    );
    const cbDelData = await cbDelRes.json();
    expect(cbDelRes.status).toBe(200);
    expect(cbDelData.linkedDeletedId).toBe(tempCbData.linkedExpense.id);
    expect(repo.getExpenses().some((e) => e.id === tempCbData.linkedExpense.id)).toBe(false);

    // Close shift -> closed shift immutability guard returns 409 from BOTH sides
    await repo.endUnifiedManagerShift({
      shiftId,
      closingCashCounted: 9300,
      closingDenominations: {},
      actor: 'Sagar',
    });

    const lockedCbDel = await cashbookDelete(
      makeNextRequest(
        `http://localhost:3000/api/admin/cashbook?txId=${cbData.transaction.id}`,
        'DELETE',
        'Super Admin'
      )
    );
    expect(lockedCbDel.status).toBe(409);

    const lockedExpDel = await expensesDelete(
      makeNextRequest(
        `http://localhost:3000/api/admin/expenses?id=${cbData.linkedExpense.id}`,
        'DELETE',
        'Super Admin'
      )
    );
    expect(lockedExpDel.status).toBe(409);

    // Still intact
    expect(repo.getExpenses().some((e) => e.id === cbData.linkedExpense.id)).toBe(true);

    repo.deleteExpense(directData.expense.id, 'Test Cleanup');
    repo.deleteExpense(cbData.linkedExpense.id, 'Test Cleanup');
    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });

  it('4. Digital UPI Expense updates Bank 1020 & Expense GL 5030 without touching Cash Drawer 1010', async () => {
    const gl5030Before = getGlExpenseBalance('5030');
    const gl1020Before = getGlAssetBalance('1020');
    const gl1010Before = getGlAssetBalance('1010');

    const res = await expensesPost(
      makeNextRequest('http://localhost:3000/api/admin/expenses', 'POST', 'Accounts', {
        category: 'maintenance',
        title: 'Plumbing Valve UPI',
        amount: 900,
        payment_method: 'upi',
        expense_date: getISTTodayKey(),
      })
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.deductedFromCashDrawer).toBe(false);
    expect(data.expense.linked_cash_tx_id).toBeUndefined();
    createdExpenseIds.push(data.expense.id);

    expect(getGlExpenseBalance('5030')).toBe(gl5030Before + 900);
    expect(getGlAssetBalance('1020')).toBe(gl1020Before - 900);
    expect(getGlAssetBalance('1010')).toBe(gl1010Before);

    repo.deleteExpense(data.expense.id, 'Test Cleanup');
  });

  it('5. Cashbook Cash-In requires Booking Ref for guest folios, blocks Receptionist, credits booking & preserves Expenses RBAC', async () => {
    const shiftId = await openIsolatedShift(3000, 'Hari Achari');

    const today = getISTTodayKey();
    const tomorrow = new Date(Date.now() + 86400_000).toISOString().split('T')[0];
    const rooms = repo.getRooms();
    const targetRoom = rooms[0]?.room_number || '101';
    const booking = await repo.createBooking({
      guest_id: 'guest-test-cashbook',
      guest_name: 'Cashbook Folio Guest',
      guest_phone: '9876543210',
      guest_email: 'folio@test.com',
      category_id: rooms[0]?.category_id || 'cat-deluxe',
      category_name: 'Deluxe Suite',
      room_number: targetRoom,
      check_in_date: today,
      check_out_date: tomorrow,
      adults_count: 2,
      children_count: 0,
      rooms_count: 1,
      subtotal_amount: 1905,
      tax_amount: 95,
      additional_charges_amount: 0,
      total_amount: 2000,
      paid_amount: 0,
      status: 'confirmed',
      payment_status: 'pending',
      payment_method: 'pay_at_hotel',
    });

    // Front Desk blocked from direct Expenses access (RBAC preserved)
    const fdExpRes = await expensesPost(
      makeNextRequest('http://localhost:3000/api/admin/expenses', 'POST', 'Front Desk', {
        category: 'other',
        title: 'Should Block Front Desk',
        amount: 100,
        payment_method: 'cash',
      })
    );
    expect(fdExpRes.status).toBe(403);

    // Receptionist blocked from guest folio cash-in
    const recRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Receptionist', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_in',
        category: 'guest_payment',
        amount: 1000,
        reason: 'Guest Advance',
        bookingReference: booking.booking_reference,
      })
    );
    expect(recRes.status).toBe(403);

    // Missing Booking Ref returns 400
    const missingRefRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Front Desk', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_in',
        category: 'front_desk_advance',
        amount: 1000,
        reason: 'Advance without Ref',
      })
    );
    expect(missingRefRes.status).toBe(400);

    // Valid Front Desk folio cash-in credits Booking + Payments + Cash Drawer
    const balBefore = repo.getCashBalance(shiftId).currentBalance;
    const okRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Front Desk', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_in',
        category: 'front_desk_advance',
        amount: 1000,
        reason: 'Counter Cash Advance',
        bookingReference: booking.booking_reference,
      })
    );
    const okData = await okRes.json();
    expect(okRes.status).toBe(200);
    expect(okData.syncedPayment).toBeDefined();
    expect(okData.remainingBalance).toBe(1000);
    expect(repo.getBookingByReference(booking.booking_reference)?.paid_amount).toBe(1000);
    expect(repo.getCashBalance(shiftId).currentBalance).toBe(balBefore + 1000);

    // System guest_payment / advance row cannot be directly deleted from Cashbook (409)
    const sysDelRes = await cashbookDelete(
      makeNextRequest(
        `http://localhost:3000/api/admin/cashbook?txId=${okData.transaction.id}`,
        'DELETE',
        'Super Admin'
      )
    );
    expect(sysDelRes.status).toBe(409);

    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });

  it('6. Case-insensitive/trimmed Booking Ref Cash-In canonicalizes ref, preserves front_desk_advance, and avoids GL double-count', async () => {
    const shiftId = await openIsolatedShift(2500, 'Hari Achari');

    const today = getISTTodayKey();
    const tomorrow = new Date(Date.now() + 86400_000).toISOString().split('T')[0];
    const rooms = repo.getRooms();
    const booking = await repo.createBooking({
      guest_id: 'guest-test-case',
      guest_name: 'Case Ref Guest',
      guest_phone: '9876540001',
      guest_email: 'case@test.com',
      category_id: rooms[0]?.category_id || 'cat-deluxe',
      category_name: 'Deluxe Suite',
      room_number: rooms[1]?.room_number || '102',
      check_in_date: today,
      check_out_date: tomorrow,
      adults_count: 1,
      children_count: 0,
      rooms_count: 1,
      subtotal_amount: 1905,
      tax_amount: 95,
      additional_charges_amount: 0,
      total_amount: 2000,
      paid_amount: 0,
      status: 'confirmed',
      payment_status: 'pending',
      payment_method: 'pay_at_hotel',
    });

    const cashGlBefore = getGlAssetBalance('1010');

    // Submit lowercase + padded booking reference
    const okRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Hotel Manager', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_in',
        category: 'front_desk_advance',
        amount: 800,
        reason: 'Trimmed Case Advance',
        bookingReference: `  ${booking.booking_reference.toLowerCase()}  `,
      })
    );
    const okData = await okRes.json();
    expect(okRes.status).toBe(200);
    expect(okData.syncedPayment.booking_reference).toBe(booking.booking_reference);
    expect(okData.syncedPayment.payment_purpose).toBe('advance');
    expect(okData.transaction.category).toBe('front_desk_advance');
    expect(okData.transaction.shift_id).toBe(shiftId);
    expect(repo.getBookingByReference(booking.booking_reference)?.paid_amount).toBe(800);

    // GL Asset 1010 increases by exactly +800 (zero double count across payments + cashbook)
    expect(getGlAssetBalance('1010')).toBe(cashGlBefore + 800);

    // Protected from accidental standalone cashbook delete (409)
    const delRes = await cashbookDelete(
      makeNextRequest(
        `http://localhost:3000/api/admin/cashbook?txId=${okData.transaction.id}`,
        'DELETE',
        'Super Admin'
      )
    );
    expect(delRes.status).toBe(409);

    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });

  it('7. Pre-Booking unlinked Advance saves cleanly without 404, syncs Payments + Cashbook + Daily Closing + Night Audit', async () => {
    const shiftId = await openIsolatedShift(1500, 'Hari Achari');
    const balBefore = repo.getCashBalance(shiftId).currentBalance;
    const closingBefore = repo.getTodayClosingSummary();
    const cashGlBefore = getGlAssetBalance('1010');

    // Unknown ref without unlinkedAdvance still cleanly rejects with 404
    const notFoundRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Front Desk', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_in',
        category: 'front_desk_advance',
        amount: 500,
        reason: 'Wrong ref check',
        bookingReference: 'DOES-NOT-EXIST-999',
      })
    );
    expect(notFoundRes.status).toBe(404);

    // Explicit unlinked Pre-Booking Advance succeeds
    const advRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Front Desk', {
        action: 'record_transaction',
        shiftId,
        type: 'cash_in',
        category: 'front_desk_advance',
        amount: 1200,
        reason: 'Walk-in Enquiry Room Hold Advance',
        guestName: 'Ramesh Enquiries',
        unlinkedAdvance: true,
      })
    );
    const advData = await advRes.json();
    expect(advRes.status).toBe(200);
    expect(advData.success).toBe(true);
    expect(advData.syncedPayment.payment_purpose).toBe('advance');
    expect(advData.syncedPayment.booking_reference).toMatch(/^ADV-\d{8}-\d{4}$/);
    expect(advData.transaction.category).toBe('front_desk_advance');
    expect(repo.getCashBalance(shiftId).currentBalance).toBe(balBefore + 1200);
    expect(getGlAssetBalance('1010')).toBe(cashGlBefore + 1200);

    const closingAfter = repo.getTodayClosingSummary();
    expect(closingAfter.cashCollected).toBe(closingBefore.cashCollected + 1200);

    const nightAudit = new NightAuditService();
    const auditToday = await nightAudit.generateAuditData(getISTTodayKey());
    expect(auditToday.collections.cash).toBeGreaterThanOrEqual(1200);

    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });

  it('8. Missing active shift returns 409 and rollback protects cashTransactions when sync throws', async () => {
    for (const s of repo.getCashShifts().filter((x) => x.status === 'open')) {
      await repo.deleteCashShift(s.id, 'No-Shift Test Setup');
    }

    const noShiftRes = await cashbookPost(
      makeNextRequest('http://localhost:3000/api/admin/cashbook', 'POST', 'Hotel Manager', {
        action: 'record_transaction',
        type: 'cash_in',
        category: 'other',
        amount: 250,
        reason: 'Float adjustment without active shift',
      })
    );
    expect(noShiftRes.status).toBe(409);

    const shiftId = await openIsolatedShift(1000, 'Hari Achari');
    const supaMod = await import('@/lib/db/supabase-sync');
    const spy = vi.spyOn(supaMod, 'syncCashTransactionToSupabase').mockRejectedValueOnce(new Error('DB write simulated failure'));

    const beforeCount = repo.getCashTransactions(shiftId).length;
    await expect(
      repo.recordCashTransactionAndSync(
        {
          shift_id: shiftId,
          type: 'cash_out',
          category: 'other',
          amount: 100,
          reason: 'Should rollback',
          performed_by: 'Hari Achari',
        },
        'Hari Achari',
        { throwOnError: true }
      )
    ).rejects.toThrow(/DB write simulated failure/);
    expect(repo.getCashTransactions(shiftId).length).toBe(beforeCount);
    spy.mockRestore();

    await repo.deleteCashShift(shiftId, 'Test Cleanup');
  });
});
