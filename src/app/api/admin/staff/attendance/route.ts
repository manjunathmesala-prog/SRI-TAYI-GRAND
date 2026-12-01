import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';
import { ShiftType } from '@/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Accounts',
      'Front Desk',
      'Receptionist',
      'Housekeeping',
      'Event Manager',
    ]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const date = searchParams.get('date') || todayIST;

    await Promise.all([
      repo.ensureStaffAttendanceLoaded(),
      repo.ensureStaffLoaded(),
      repo.ensureCashbookLoaded(),
    ]);

    const attendance = repo.getStaffAttendance(date);
    const activeDutyManager = repo.getActiveDutyManagerAttendance();
    const activeCashShift = repo.getActiveCashShift();
    const staff = repo.getStaff();

    // Compute metrics
    const totalStaff = staff.length;
    const onDutyCount = repo.getActiveStaffAttendanceList().length;
    const morningShiftCount = attendance.filter((a) => a.shift === 'morning').length;
    const eveningShiftCount = attendance.filter((a) => a.shift === 'evening').length;
    const nightShiftCount = attendance.filter((a) => a.shift === 'night').length;
    const generalShiftCount = attendance.filter((a) => a.shift === 'general').length;

    return NextResponse.json({
      success: true,
      date,
      attendance,
      activeDutyManager,
      activeCashShift,
      staff,
      stats: {
        totalStaff,
        onDutyCount,
        morningShiftCount,
        eveningShiftCount,
        nightShiftCount,
        generalShiftCount,
      },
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
      'Accounts',
      'Front Desk',
      'Receptionist',
    ]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const body = await req.json();
    const action = body.action;
    const actor = body.actor || auth.session?.name || 'Duty Manager';

    if (action === 'clock_in') {
      const { staffId, shift = 'general', notes } = body;
      if (!staffId) {
        return NextResponse.json(
          { success: false, error: 'staffId is required to clock in.' },
          { status: 400 }
        );
      }

      const attendance = await repo.clockInStaff(
        {
          staffId,
          shift: shift as ShiftType,
          notes,
        },
        actor
      );

      return NextResponse.json({
        success: true,
        attendance,
        message: `${attendance.staff_name} successfully clocked in for ${attendance.shift} shift.`,
      });
    }

    if (action === 'clock_out') {
      const { attendanceId } = body;
      if (!attendanceId) {
        return NextResponse.json(
          { success: false, error: 'attendanceId is required to clock out.' },
          { status: 400 }
        );
      }

      const attendance = await repo.clockOutStaff(attendanceId, actor);

      return NextResponse.json({
        success: true,
        attendance,
        message: `${attendance.staff_name} clocked out (${attendance.work_hours || 0} hours worked).`,
      });
    }

    return NextResponse.json({ success: false, error: `Invalid action: ${action}` }, { status: 400 });
  } catch (err: any) {
    const errorMsg = err?.message || 'Failed to process attendance request.';
    const requiresDrawerClose = errorMsg.includes('Drawer Open Conflict');
    const isConflict =
      requiresDrawerClose ||
      errorMsg.includes('Manager Duty Collision') ||
      errorMsg.includes('already clocked in') ||
      errorMsg.includes('already clocked out') ||
      errorMsg.includes('Duty Manager');
    return NextResponse.json(
      { success: false, error: errorMsg, collision: isConflict, requiresDrawerClose },
      { status: isConflict ? 409 : 400 }
    );
  }
}
