import { NextRequest, NextResponse } from 'next/server';
import { verifyStaffRole } from '@/lib/auth';
import { ShiftLifecycleService } from '@/lib/services/shift-lifecycle';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Receptionist',
      'Accounts',
    ]);
    if (!auth.authorized || !auth.session) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const shiftId = searchParams.get('shiftId');
    const includeHistory = searchParams.get('history') === '1';

    if (shiftId) {
      const reconciliation = await ShiftLifecycleService.getShiftReconciliation(shiftId);
      return NextResponse.json({ success: true, reconciliation });
    }

    const activeState = await ShiftLifecycleService.getActiveManagerShift();
    const shiftHistory = includeHistory ? await ShiftLifecycleService.getShiftHistory(30) : undefined;

    return NextResponse.json({
      success: true,
      ...activeState,
      ...(shiftHistory ? { shiftHistory } : {}),
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
    ]);
    if (!auth.authorized || !auth.session) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const body = await req.json();
    const { action } = body;

    if (action === 'start_shift') {
      const {
        managerId,
        managerName,
        openingFloat,
        openingDenominations,
        shiftType = 'general',
        notes,
        physicalConfirmed = true,
        idempotencyKey,
      } = body;

      const result = await ShiftLifecycleService.startManagerShift(auth.session, {
        managerId,
        managerName,
        openingFloat,
        openingDenominations,
        shiftType,
        notes,
        physicalConfirmed,
        idempotencyKey,
      });

      return NextResponse.json({
        success: true,
        idempotentReplay: Boolean(result.idempotentReplay),
        message: `Shift #${result.shift.shift_number} successfully started for ${result.attendance.staff_name}. Cash drawer is open with float ₹${result.shift.opening_float}.`,
        shift: result.shift,
        attendance: result.attendance,
      });
    }

    if (action === 'end_shift') {
      const {
        shiftId,
        closingCashCounted,
        closingDenominations,
        handoverNotes,
        discrepancyReason,
        physicalConfirmed = true,
        idempotencyKey,
      } = body;

      const result = await ShiftLifecycleService.endManagerShift(auth.session, {
        shiftId,
        closingCashCounted,
        closingDenominations,
        handoverNotes,
        discrepancyReason,
        physicalConfirmed,
        idempotencyKey,
      });

      return NextResponse.json({
        success: true,
        idempotentReplay: Boolean(result.idempotentReplay),
        message: `Shift #${result.shift.shift_number} closed successfully. Attendance clocked out.`,
        shift: result.shift,
        attendance: result.attendance,
        financials: result.financials,
      });
    }

    if (action === 'emergency_handover') {
      const {
        shiftId,
        closingCashCounted,
        closingDenominations,
        emergencyReason,
        incomingManagerId,
      } = body;

      const result = await ShiftLifecycleService.emergencyHandover(auth.session, {
        shiftId,
        closingCashCounted,
        closingDenominations,
        emergencyReason,
        incomingManagerId,
      });

      return NextResponse.json({
        success: true,
        message: `Emergency handover completed for Shift #${result.shift.shift_number} by ${auth.session.name}.`,
        shift: result.shift,
        attendance: result.attendance,
        financials: result.financials,
      });
    }

    if (action === 'authorize_correction') {
      const {
        shiftId,
        adjustmentType,
        amount,
        reason,
        idempotencyKey,
      } = body;

      const result = await ShiftLifecycleService.authorizeShiftCorrection(auth.session, {
        shiftId,
        adjustmentType,
        amount,
        reason,
        idempotencyKey,
      });

      return NextResponse.json({
        success: true,
        message: `Shift #${result.shift.shift_number} adjustment of ₹${amount} recorded by ${auth.session.name}.`,
        ...result,
      });
    }

    return NextResponse.json(
      {
        success: false,
        error: `Invalid action: ${action}. Supported: 'start_shift', 'end_shift', 'emergency_handover', 'authorize_correction'`,
      },
      { status: 400 }
    );
  } catch (err: any) {
    const errorMsg = err?.message || 'Failed to process unified shift operation.';
    const isForbidden = errorMsg.startsWith('Forbidden') || errorMsg.startsWith('Identity Mismatch') || errorMsg.startsWith('Authorization Conflict');
    const isConflict =
      errorMsg.includes('Collision') ||
      errorMsg.includes('already clocked in') ||
      errorMsg.includes('already active') ||
      errorMsg.includes('still open') ||
      errorMsg.includes('idx_single_');

    return NextResponse.json(
      { success: false, error: errorMsg, collision: isConflict },
      { status: isForbidden ? 403 : isConflict ? 409 : 400 }
    );
  }
}
