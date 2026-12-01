import { AuthSession } from '@/lib/auth';
import { repo } from '@/lib/db/repository';
import { CashShift, CashTransaction, ShiftType, StaffAttendance, StaffMember } from '@/types';

export interface DenominationMap {
  c2000?: number;
  c500?: number;
  c200?: number;
  c100?: number;
  c50?: number;
  c20?: number;
  c10?: number;
  c5?: number;
  c2?: number;
  c1?: number;
  coins?: number;
  [key: string]: number | undefined;
}

const VALID_SHIFTS: ShiftType[] = ['morning', 'evening', 'night', 'general'];
const DENOM_WEIGHTS: Record<string, number> = {
  c2000: 2000,
  c500: 500,
  c200: 200,
  c100: 100,
  c50: 50,
  c20: 20,
  c10: 10,
  c5: 5,
  c2: 2,
  c1: 1,
  coins: 1,
};

export function validateAndComputeDenominations(raw: unknown): {
  sanitized: Record<string, number>;
  total: number;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Denomination breakdown object is required.');
  }
  const input = raw as Record<string, unknown>;
  const sanitized: Record<string, number> = {};
  let total = 0;

  for (const [key, multiplier] of Object.entries(DENOM_WEIGHTS)) {
    const val = input[key] ?? 0;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) {
      throw new Error(`Invalid denomination quantity for ${key}: must be a non-negative whole number.`);
    }
    sanitized[key] = num;
    total += num * multiplier;
  }

  return { sanitized, total };
}

function isAuthorizedDutyManager(staff: StaffMember): boolean {
  const email = staff.email.toLowerCase();
  return (
    staff.is_active &&
    (staff.role === 'Hotel Manager' || email.includes('hari') || email.includes('sagar')) &&
    staff.role !== 'Super Admin'
  );
}

export class ShiftLifecycleService {
  static async getActiveManagerShift() {
    await Promise.all([
      repo.ensureCashbookLoaded(),
      repo.ensureStaffAttendanceLoaded(),
      repo.ensureStaffLoaded(),
    ]);

    const activeShift = repo.getActiveCashShift();
    const activeAttendance = repo.getActiveDutyManagerAttendance();
    const balanceData = repo.getCashBalance(activeShift?.id);
    const recentShifts = repo.getCashShifts().slice(0, 20);
    const recentTransactions = repo.getCashTransactions(activeShift?.id).slice(0, 50);
    const staff = repo.getStaff();
    const eligibleManagers = staff.filter(isAuthorizedDutyManager);

    return {
      hasActiveShift: Boolean(activeShift),
      activeShift,
      activeAttendance,
      balance: balanceData.currentBalance,
      openingFloat: balanceData.openingFloat,
      totalCashIn: balanceData.totalCashIn,
      totalCashOut: balanceData.totalCashOut,
      expectedClosingCash: balanceData.currentBalance,
      recentShifts,
      recentTransactions,
      eligibleManagers,
    };
  }

  static async getShiftReconciliation(shiftId: string) {
    await Promise.all([repo.ensureCashbookLoaded(), repo.ensureStaffAttendanceLoaded()]);
    const shift = repo.getCashShifts().find((s) => s.id === shiftId || s.shift_number === shiftId);
    if (!shift) {
      throw new Error(`Shift '${shiftId}' not found.`);
    }
    const balance = repo.getCashBalance(shift.id);
    const transactions: CashTransaction[] = repo.getCashTransactions(shift.id);
    const linkedAttendance = shift.attendance_id
      ? repo.getStaffAttendance().find((a) => a.id === shift.attendance_id) || null
      : null;

    return {
      shift,
      linkedAttendance,
      openingFloat: balance.openingFloat,
      totalCashIn: balance.totalCashIn,
      totalCashOut: balance.totalCashOut,
      expectedClosingCash: balance.currentBalance,
      transactions,
    };
  }

  static async getShiftHistory(limit = 30) {
    await Promise.all([repo.ensureCashbookLoaded(), repo.ensureStaffAttendanceLoaded()]);
    const shifts = repo.getCashShifts().slice(0, limit);
    return shifts.map((shift) => {
      const bal = repo.getCashBalance(shift.id);
      return {
        ...shift,
        computed_cash_in: shift.total_cash_in ?? bal.totalCashIn,
        computed_cash_out: shift.total_cash_out ?? bal.totalCashOut,
        computed_expected_closing: shift.expected_closing_cash ?? bal.currentBalance,
      };
    });
  }

  static async startManagerShift(
    session: AuthSession,
    params: {
      managerId?: string;
      managerName?: string;
      openingFloat?: number;
      openingDenominations?: unknown;
      shiftType?: string;
      notes?: string;
      physicalConfirmed?: boolean;
      idempotencyKey?: string;
    }
  ): Promise<{ attendance: StaffAttendance; shift: CashShift; idempotentReplay?: boolean }> {
    if (!['Super Admin', 'Hotel Manager'].includes(session.role)) {
      throw new Error(`Unauthorized: Role '${session.role}' cannot start a Duty Manager shift.`);
    }

    await repo.ensureStaffLoaded();
    const staffList = repo.getStaff();
    const managers = staffList.filter(isAuthorizedDutyManager);

    const requestedId = params.managerId || session.userId;
    const targetManager = managers.find(
      (m) =>
        m.id === requestedId ||
        m.email.toLowerCase() === String(requestedId).toLowerCase() ||
        (params.managerName && m.full_name.toLowerCase() === params.managerName.toLowerCase())
    );

    if (!targetManager) {
      throw new Error('Selected account is not an active authorized Duty Manager (Hari Achari or Sagar).');
    }

    // Prevent manager identity spoofing: a Hotel Manager can only start their own shift
    if (session.role === 'Hotel Manager') {
      const callerMatches =
        targetManager.id === session.userId ||
        targetManager.email.toLowerCase() === session.email.toLowerCase();
      if (!callerMatches) {
        throw new Error(
          `Identity Mismatch: Authenticated as ${session.name}. You cannot start a shift on behalf of ${targetManager.full_name}.`
        );
      }
    }

    if (params.physicalConfirmed === false) {
      throw new Error('Explicit physical cash drawer confirmation is required before opening the shift.');
    }

    const shiftType = (params.shiftType || 'general') as ShiftType;
    if (!VALID_SHIFTS.includes(shiftType)) {
      throw new Error(`Invalid shift type '${params.shiftType}'. Must be one of: ${VALID_SHIFTS.join(', ')}.`);
    }

    let sanitizedDenoms: Record<string, number> = {};
    let authoritativeFloat = 0;

    if (params.openingDenominations && Object.keys(params.openingDenominations as object).length > 0) {
      const parsed = validateAndComputeDenominations(params.openingDenominations);
      sanitizedDenoms = parsed.sanitized;
      authoritativeFloat = parsed.total;

      if (
        params.openingFloat !== undefined &&
        Math.abs(Number(params.openingFloat) - authoritativeFloat) > 0.01
      ) {
        throw new Error(
          `Opening float mismatch: submitted ₹${params.openingFloat} does not match physical denomination count ₹${authoritativeFloat}.`
        );
      }
    } else if (params.openingFloat !== undefined) {
      const num = Number(params.openingFloat);
      if (!Number.isFinite(num) || num < 0) {
        throw new Error('A valid non-negative opening float amount is required.');
      }
      authoritativeFloat = num;
    } else {
      throw new Error('Physical opening cash denomination count is required.');
    }

    return repo.startUnifiedManagerShift({
      staffId: targetManager.id,
      staffName: targetManager.full_name,
      role: targetManager.role,
      openingFloat: authoritativeFloat,
      openingDenominations: sanitizedDenoms,
      shiftType,
      notes: params.notes?.trim() || undefined,
      actor: session.name,
      idempotencyKey: params.idempotencyKey,
    });
  }

  static async endManagerShift(
    session: AuthSession,
    params: {
      shiftId?: string;
      closingCashCounted?: number;
      closingDenominations?: unknown;
      handoverNotes?: string;
      discrepancyReason?: string;
      physicalConfirmed?: boolean;
      idempotencyKey?: string;
    }
  ) {
    if (!['Super Admin', 'Hotel Manager'].includes(session.role)) {
      throw new Error(`Unauthorized: Role '${session.role}' cannot close a Duty Manager shift.`);
    }

    await repo.ensureCashbookLoaded();
    await repo.ensureStaffAttendanceLoaded();

    const activeShift = repo.getActiveCashShift();
    const targetShiftId = params.shiftId || activeShift?.id;

    // Allow idempotency replay even after shift closed
    if (!targetShiftId && !params.idempotencyKey) {
      throw new Error('No active open cash shift found to close.');
    }

    if (activeShift && (!params.shiftId || activeShift.id === params.shiftId || activeShift.shift_number === params.shiftId)) {
      if (session.role === 'Hotel Manager') {
        const ownsShift =
          activeShift.cashier_id === session.userId ||
          activeShift.cashier_name.toLowerCase() === session.name.toLowerCase();
        if (!ownsShift) {
          throw new Error(
            `Authorization Conflict: Shift #${activeShift.shift_number} belongs to ${activeShift.cashier_name}. Only ${activeShift.cashier_name} or Super Admin can close this shift.`
          );
        }
      }
    }

    if (params.physicalConfirmed === false) {
      throw new Error('Explicit physical cash verification confirmation is required before closing the shift.');
    }

    let sanitizedDenoms: Record<string, number> = {};
    let authoritativeClosing = 0;

    if (params.closingDenominations && Object.keys(params.closingDenominations as object).length > 0) {
      const parsed = validateAndComputeDenominations(params.closingDenominations);
      sanitizedDenoms = parsed.sanitized;
      authoritativeClosing = parsed.total;

      if (
        params.closingCashCounted !== undefined &&
        Math.abs(Number(params.closingCashCounted) - authoritativeClosing) > 0.01
      ) {
        throw new Error(
          `Closing cash mismatch: submitted ₹${params.closingCashCounted} does not match physical denomination count ₹${authoritativeClosing}.`
        );
      }
    } else if (params.closingCashCounted !== undefined) {
      const num = Number(params.closingCashCounted);
      if (!Number.isFinite(num) || num < 0) {
        throw new Error('A valid non-negative counted closing cash amount is required.');
      }
      authoritativeClosing = num;
    } else {
      throw new Error('Counted physical closing cash denominations are required.');
    }

    // Pre-check discrepancy explanation before calling DB RPC
    if (activeShift) {
      const bal = repo.getCashBalance(activeShift.id);
      const discrepancy = authoritativeClosing - bal.currentBalance;
      if (Math.abs(discrepancy) > 0.01 && (!params.discrepancyReason || !params.discrepancyReason.trim())) {
        throw new Error(
          `Discrepancy explanation is mandatory when physical cash (₹${authoritativeClosing}) differs from expected drawer balance (₹${bal.currentBalance}).`
        );
      }
    }

    return repo.endUnifiedManagerShift({
      shiftId: targetShiftId || activeShift?.id || '',
      closingCashCounted: authoritativeClosing,
      closingDenominations: sanitizedDenoms,
      handoverNotes: params.handoverNotes?.trim() || undefined,
      discrepancyReason: params.discrepancyReason?.trim() || undefined,
      actor: session.name,
      idempotencyKey: params.idempotencyKey,
    });
  }

  static async emergencyHandover(
    session: AuthSession,
    params: {
      shiftId?: string;
      closingCashCounted?: number;
      closingDenominations?: unknown;
      emergencyReason: string;
      incomingManagerId?: string;
    }
  ) {
    if (session.role !== 'Super Admin') {
      throw new Error('Forbidden: Only Super Admin can authorize an emergency shift handover.');
    }
    if (!params.emergencyReason || !params.emergencyReason.trim()) {
      throw new Error('An explicit emergency handover reason is strictly mandatory.');
    }

    await repo.ensureCashbookLoaded();
    await repo.ensureStaffLoaded();

    const activeShift = repo.getActiveCashShift();
    const targetShiftId = params.shiftId || activeShift?.id;
    if (!targetShiftId) {
      throw new Error('No active open cash shift found for emergency handover.');
    }

    let sanitizedDenoms: Record<string, number> = {};
    let authoritativeClosing = 0;
    if (params.closingDenominations && Object.keys(params.closingDenominations as object).length > 0) {
      const parsed = validateAndComputeDenominations(params.closingDenominations);
      sanitizedDenoms = parsed.sanitized;
      authoritativeClosing = parsed.total;
    } else if (params.closingCashCounted !== undefined && Number(params.closingCashCounted) >= 0) {
      authoritativeClosing = Number(params.closingCashCounted);
    } else {
      throw new Error('Counted physical cash is required for emergency handover.');
    }

    const incomingMgr = params.incomingManagerId
      ? repo.getStaff().find((m) => m.id === params.incomingManagerId && isAuthorizedDutyManager(m))
      : undefined;

    return repo.emergencyHandoverManagerShift({
      shiftId: targetShiftId,
      closingCashCounted: authoritativeClosing,
      closingDenominations: sanitizedDenoms,
      emergencyReason: params.emergencyReason.trim(),
      authorizedByName: session.name,
      incomingManagerId: incomingMgr?.id,
      incomingManagerName: incomingMgr?.full_name,
    });
  }

  static async authorizeShiftCorrection(
    session: AuthSession,
    params: {
      shiftId: string;
      adjustmentType: 'cash_in' | 'cash_out';
      amount: number;
      reason: string;
      idempotencyKey?: string;
    }
  ) {
    if (session.role !== 'Super Admin') {
      throw new Error('Forbidden: Only Super Admin can authorize shift financial corrections.');
    }
    if (!params.shiftId) {
      throw new Error('shiftId is required.');
    }
    if (!['cash_in', 'cash_out'].includes(params.adjustmentType)) {
      throw new Error("adjustmentType must be 'cash_in' or 'cash_out'.");
    }

    return repo.authorizeShiftCorrection({
      shiftId: params.shiftId,
      adjustmentType: params.adjustmentType,
      amount: Number(params.amount),
      reason: params.reason,
      authorizedByName: session.name,
      idempotencyKey: params.idempotencyKey,
    });
  }
}
