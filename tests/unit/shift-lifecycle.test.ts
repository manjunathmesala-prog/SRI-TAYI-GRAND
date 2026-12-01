import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { CashShift, StaffAttendance } from '@/types';

// Stateful RPC mock simulating PostgreSQL start_manager_shift / end_manager_shift / emergency_handover_manager_shift
// while preserving the real VITEST isolation on direct table sync helpers.
vi.mock('@/lib/db/supabase-sync', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/supabase-sync')>('@/lib/db/supabase-sync');
  return {
    ...actual,
    executeStartManagerShiftSupabase: vi.fn(async (params) => {
      const { repo } = await import('@/lib/db/repository');
      const existingShifts: CashShift[] = repo.getCashShifts();
      const existingAtts: StaffAttendance[] = repo.getStaffAttendance();

      if (params.idempotencyKey) {
        const dup = existingShifts.find((s) => s.idempotency_key === params.idempotencyKey);
        if (dup) {
          const linked = existingAtts.find((a) => a.id === dup.attendance_id)!;
          return { shift: dup, attendance: linked, idempotentReplay: true };
        }
      }

      const openShift = existingShifts.find((s) => s.status === 'open');
      if (openShift) {
        throw new Error(`Drawer Collision: Cash shift #${openShift.shift_number} is still open.`);
      }

      const activeMgr = existingAtts.find((a) => a.role === 'Hotel Manager' && !a.clock_out);
      if (activeMgr && activeMgr.staff_id !== params.staffId) {
        throw new Error(`Manager Duty Collision: ${activeMgr.staff_name} is already clocked in on duty.`);
      }

      const now = new Date().toISOString();
      const attendance: StaffAttendance = activeMgr || {
        id: `att-test-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        staff_id: params.staffId,
        staff_name: params.staffName,
        role: params.role,
        date: '2026-12-01',
        shift: (params.shiftType || 'general') as any,
        clock_in: now,
        status: 'present',
        work_hours: 0,
        created_at: now,
      };

      const shift: CashShift = {
        id: `shift-test-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        shift_number: `SH-TEST-${existingShifts.length + 1}`,
        cashier_id: params.staffId,
        cashier_name: params.staffName,
        opened_at: now,
        opening_float: params.openingFloat,
        status: 'open',
        attendance_id: attendance.id,
        opening_denominations: params.openingDenominations,
        notes: params.notes,
        idempotency_key: params.idempotencyKey,
      };

      return { attendance, shift, idempotentReplay: false };
    }),
    executeEndManagerShiftSupabase: vi.fn(async (params) => {
      const { repo } = await import('@/lib/db/repository');
      const shifts: CashShift[] = repo.getCashShifts();
      const atts: StaffAttendance[] = repo.getStaffAttendance();

      if (params.idempotencyKey) {
        const dup = shifts.find((s) => s.close_idempotency_key === params.idempotencyKey);
        if (dup) {
          const linked = atts.find((a) => a.id === dup.attendance_id) || null;
          return {
            shift: dup,
            attendance: linked,
            idempotentReplay: true,
            financials: {
              openingFloat: dup.opening_float,
              totalCashIn: dup.total_cash_in || 0,
              totalCashOut: dup.total_cash_out || 0,
              expectedClosingCash: dup.expected_closing_cash || 0,
              closingCashCounted: dup.closing_cash_counted || 0,
              discrepancy: dup.discrepancy || 0,
              workHours: linked?.work_hours || 0,
            },
          };
        }
      }

      const shift = shifts.find((s) => s.id === params.shiftId && s.status === 'open');
      if (!shift) throw new Error('Active cash shift not found or already closed.');

      const bal = repo.getCashBalance(shift.id);
      const discrepancy = params.closingCashCounted - bal.currentBalance;
      if (discrepancy !== 0 && (!params.discrepancyReason || !params.discrepancyReason.trim())) {
        throw new Error(`Discrepancy explanation is required for non-zero cash discrepancy (${discrepancy}).`);
      }

      const now = new Date().toISOString();
      const updatedShift: CashShift = {
        ...shift,
        status: 'closed',
        closed_at: now,
        opening_float: bal.openingFloat,
        total_cash_in: bal.totalCashIn,
        total_cash_out: bal.totalCashOut,
        expected_closing_cash: bal.currentBalance,
        closing_cash_counted: params.closingCashCounted,
        discrepancy,
        closing_denominations: params.closingDenominations,
        handover_notes: params.handoverNotes,
        discrepancy_reason: params.discrepancyReason,
        close_idempotency_key: params.idempotencyKey,
      };

      const att = atts.find((a) => a.id === shift.attendance_id) || null;
      const updatedAtt = att
        ? {
            ...att,
            clock_out: now,
            work_hours: 0.25,
          }
        : null;

      return {
        shift: updatedShift,
        attendance: updatedAtt,
        idempotentReplay: false,
        financials: {
          openingFloat: bal.openingFloat,
          totalCashIn: bal.totalCashIn,
          totalCashOut: bal.totalCashOut,
          expectedClosingCash: bal.currentBalance,
          closingCashCounted: params.closingCashCounted,
          discrepancy,
          workHours: updatedAtt?.work_hours || 0,
        },
      };
    }),
    executeEmergencyHandoverShiftSupabase: vi.fn(async (params) => {
      const { repo } = await import('@/lib/db/repository');
      const shift = repo.getCashShifts().find((s) => s.id === params.shiftId && s.status === 'open');
      if (!shift) throw new Error('Active cash shift not found.');
      const bal = repo.getCashBalance(shift.id);
      const now = new Date().toISOString();
      const att = repo.getStaffAttendance().find((a) => a.id === shift.attendance_id) || null;
      const updatedAtt = att ? { ...att, clock_out: now, work_hours: 0.1 } : null;
      const discrepancy = params.closingCashCounted - bal.currentBalance;
      return {
        shift: {
          ...shift,
          status: 'closed' as const,
          closed_at: now,
          closing_cash_counted: params.closingCashCounted,
          expected_closing_cash: bal.currentBalance,
          discrepancy,
          is_emergency_handover: true,
          emergency_reason: params.emergencyReason,
          authorized_by_name: params.authorizedByName,
        },
        attendance: updatedAtt,
        financials: {
          openingFloat: bal.openingFloat,
          totalCashIn: bal.totalCashIn,
          totalCashOut: bal.totalCashOut,
          expectedClosingCash: bal.currentBalance,
          closingCashCounted: params.closingCashCounted,
          discrepancy,
          workHours: updatedAtt?.work_hours || 0,
        },
      };
    }),
  };
});

import { repo } from '@/lib/db/repository';
import { ShiftLifecycleService, validateAndComputeDenominations } from '@/lib/services/shift-lifecycle';
import type { AuthSession } from '@/lib/auth';

const hariSession: AuthSession = {
  userId: '50aba2e5-0000-4fbd-bb89-000000000001',
  name: 'Hari Achari',
  email: 'hari@sritayigrand.com',
  role: 'Hotel Manager',
  token: 'test-token-hari',
  expiresAt: Date.now() + 3600_000,
};

const sagarSession: AuthSession = {
  userId: '50aba2e5-0000-4fbd-bb89-000000000002',
  name: 'Sagar',
  email: 'sagar@sritayigrand.com',
  role: 'Hotel Manager',
  token: 'test-token-sagar',
  expiresAt: Date.now() + 3600_000,
};

const superAdminSession: AuthSession = {
  userId: 'e6e40243-6f98-44dc-94ad-3c56303cf61a',
  name: 'Sri Tayi Grand Admin',
  email: 'admin@sritayigrand.com',
  role: 'Super Admin',
  token: 'test-token-admin',
  expiresAt: Date.now() + 3600_000,
};

describe('ShiftLifecycleService & Attendance E2E Business Logic', () => {
  beforeEach(() => {
    (repo as any).cashShifts = [];
    (repo as any).cashTransactions = [];
    (repo as any).staffAttendance = [];
    (repo as any).expenses = [];
    (repo as any).payments = [];
    (repo as any).staff = [
      {
        id: hariSession.userId,
        full_name: 'Hari Achari',
        email: hariSession.email,
        role: 'Hotel Manager',
        is_active: true,
        phone: '9000000001',
        created_at: new Date().toISOString(),
      },
      {
        id: sagarSession.userId,
        full_name: 'Sagar',
        email: sagarSession.email,
        role: 'Hotel Manager',
        is_active: true,
        phone: '9000000002',
        created_at: new Date().toISOString(),
      },
      {
        id: superAdminSession.userId,
        full_name: 'Sri Tayi Grand Admin',
        email: superAdminSession.email,
        role: 'Super Admin',
        is_active: true,
        phone: '9000000000',
        created_at: new Date().toISOString(),
      },
      {
        id: 'staff-hk-1',
        full_name: 'Lakshmi Devi',
        email: 'lakshmi@sritayigrand.com',
        role: 'Housekeeping',
        is_active: true,
        phone: '9000000003',
        created_at: new Date().toISOString(),
      },
    ];
  });

  it('validates and dynamically calculates cash denominations without hardcoded float', () => {
    const res = validateAndComputeDenominations({ c500: 6, c200: 1, c50: 1, coins: 0 });
    expect(res.total).toBe(3250);
    expect(() => validateAndComputeDenominations({ c500: -1 })).toThrow(/non-negative whole number/i);
    expect(() => validateAndComputeDenominations({ c100: 1.5 })).toThrow(/non-negative whole number/i);
  });

  it('starts shift atomically with dynamic float, blocks spoofing & cross-manager collision, and replays idempotently', async () => {
    await expect(
      ShiftLifecycleService.startManagerShift(hariSession, {
        managerId: sagarSession.userId,
        openingFloat: 3250,
        openingDenominations: { c500: 6, c200: 1, c50: 1 },
        shiftType: 'morning',
        physicalConfirmed: true,
      })
    ).rejects.toThrow(/Identity Mismatch/i);

    await expect(
      ShiftLifecycleService.startManagerShift(hariSession, {
        managerId: hariSession.userId,
        openingFloat: 5000,
        openingDenominations: { c500: 6, c200: 1, c50: 1 },
        shiftType: 'morning',
        physicalConfirmed: true,
      })
    ).rejects.toThrow(/Opening float mismatch/i);

    const first = await ShiftLifecycleService.startManagerShift(hariSession, {
      managerId: hariSession.userId,
      openingFloat: 3250,
      openingDenominations: { c500: 6, c200: 1, c50: 1 },
      shiftType: 'morning',
      physicalConfirmed: true,
      idempotencyKey: 'start-hari-001',
    });
    expect(first.shift.opening_float).toBe(3250);
    expect(first.shift.status).toBe('open');
    expect(first.shift.attendance_id).toBe(first.attendance.id);
    expect(first.attendance.clock_out).toBeUndefined();

    const replay = await ShiftLifecycleService.startManagerShift(hariSession, {
      managerId: hariSession.userId,
      openingFloat: 3250,
      openingDenominations: { c500: 6, c200: 1, c50: 1 },
      shiftType: 'morning',
      physicalConfirmed: true,
      idempotencyKey: 'start-hari-001',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.shift.id).toBe(first.shift.id);
    expect(repo.getCashShifts().length).toBe(1);

    await expect(
      ShiftLifecycleService.startManagerShift(sagarSession, {
        managerId: sagarSession.userId,
        openingFloat: 2000,
        openingDenominations: { c500: 4 },
        shiftType: 'evening',
        physicalConfirmed: true,
      })
    ).rejects.toThrow(/Collision|clocked in|still open/i);
  });

  it('allows concurrent general staff attendance, blocks Super Admin clock-in, and guards standalone manager clock-out while drawer is open', async () => {
    await expect(
      repo.clockInStaff({
        staffId: superAdminSession.userId,
        shift: 'general',
      })
    ).rejects.toThrow(/Super Admin/i);

    const { attendance: hariAtt } = await ShiftLifecycleService.startManagerShift(hariSession, {
      managerId: hariSession.userId,
      openingFloat: 2000,
      openingDenominations: { c500: 4 },
      shiftType: 'morning',
      physicalConfirmed: true,
    });

    const hkAtt = await repo.clockInStaff({
      staffId: 'staff-hk-1',
      shift: 'morning',
    });
    expect(hkAtt.role).toBe('Housekeeping');
    expect(repo.getActiveStaffAttendanceList().length).toBe(2);

    await expect(repo.clockOutStaff(hariAtt.id)).rejects.toThrow(/Drawer Open Conflict/i);
  });

  it('tracks cash-only payments/expenses/refunds, excludes UPI, enforces discrepancy reason, reconciles, and enables Sagar handover', async () => {
    const started = await ShiftLifecycleService.startManagerShift(hariSession, {
      managerId: hariSession.userId,
      openingFloat: 3250,
      openingDenominations: { c500: 6, c200: 1, c50: 1 },
      shiftType: 'morning',
      physicalConfirmed: true,
    });

    await repo.recordPayment(
      {
        booking_reference: 'STG-TEST-1',
        guest_name: 'Test Guest',
        amount: 1800,
        currency: 'INR',
        payment_method: 'cash',
        status: 'successful',
      },
      'Hari Achari'
    );

    await repo.recordPayment(
      {
        booking_reference: 'STG-TEST-2',
        guest_name: 'Online Guest',
        amount: 2500,
        currency: 'INR',
        payment_method: 'upi',
        status: 'successful',
      },
      'Hari Achari'
    );

    await repo.createExpense({
      title: 'Room amenities',
      category: 'laundry',
      description: 'Room amenities cash paid',
      amount: 350,
      payment_method: 'cash',
      expense_date: '2026-12-01',
      recorded_by: 'Hari Achari',
    });

    const cashPay = repo.getPayments().find((p) => p.payment_method === 'cash')!;
    repo.refundPayment(cashPay.id, 200, 'Early checkout adjustment', 'Hari Achari');

    const bal = repo.getCashBalance(started.shift.id);
    expect(bal.openingFloat).toBe(3250);
    expect(bal.totalCashIn).toBe(1800);
    expect(bal.totalCashOut).toBe(550);
    expect(bal.currentBalance).toBe(4500);

    await expect(
      ShiftLifecycleService.endManagerShift(hariSession, {
        shiftId: started.shift.id,
        closingCashCounted: 4400,
        closingDenominations: { c500: 8, c200: 2 },
        physicalConfirmed: true,
      })
    ).rejects.toThrow(/Discrepancy explanation is mandatory/i);

    const closed = await ShiftLifecycleService.endManagerShift(hariSession, {
      shiftId: started.shift.id,
      closingCashCounted: 4400,
      closingDenominations: { c500: 8, c200: 2 },
      discrepancyReason: 'Missing change voucher',
      handoverNotes: 'Handed over keys to Sagar',
      physicalConfirmed: true,
      idempotencyKey: 'end-hari-001',
    });
    expect(closed.shift.status).toBe('closed');
    expect(closed.financials.expectedClosingCash).toBe(4500);
    expect(closed.financials.discrepancy).toBe(-100);
    expect(closed.attendance?.clock_out).toBeDefined();

    // Super Admin shift correction test on Sagar's shift
    const sagarShift = await ShiftLifecycleService.startManagerShift(sagarSession, {
      managerId: sagarSession.userId,
      openingFloat: 4400,
      openingDenominations: { c500: 8, c200: 2 },
      shiftType: 'evening',
      physicalConfirmed: true,
    });
    expect(sagarShift.shift.status).toBe('open');
    expect(sagarShift.shift.cashier_name).toBe('Sagar');

    await ShiftLifecycleService.authorizeShiftCorrection(superAdminSession, {
      shiftId: sagarShift.shift.id,
      adjustmentType: 'cash_in',
      amount: 100,
      reason: 'Petty cash top-up',
      idempotencyKey: 'corr-1',
    });
    expect(repo.getCashBalance(sagarShift.shift.id).currentBalance).toBe(4500);

    const handover = await ShiftLifecycleService.emergencyHandover(superAdminSession, {
      shiftId: sagarShift.shift.id,
      closingCashCounted: 4500,
      closingDenominations: { c500: 9 },
      emergencyReason: 'Sudden medical leave',
    });
    expect(handover.shift.is_emergency_handover).toBe(true);
    expect(handover.shift.authorized_by_name).toBe(superAdminSession.name);
    expect(handover.shift.status).toBe('closed');
    expect(handover.attendance?.clock_out).toBeDefined();
  });
});
