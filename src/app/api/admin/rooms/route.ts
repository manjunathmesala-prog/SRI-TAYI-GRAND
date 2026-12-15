import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';
import { updateRoomOperationalState } from '@/lib/services/room-status-service';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Housekeeping',
      'Receptionist',
      'Accounts',
    ]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized: Staff session required' },
        { status: 403 }
      );
    }

    await repo.ensureRoomsLoaded();
    const rooms = repo.getRooms();
    return NextResponse.json({
      success: true,
      rooms,
      totalRooms: rooms.length,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch rooms' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  return handleRoomUpdate(req);
}

export async function POST(req: NextRequest) {
  return handleRoomUpdate(req);
}

async function handleRoomUpdate(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Housekeeping',
    ]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Access denied' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const result = await updateRoomOperationalState({
      roomIdentifier: body.roomId || body.room_id || body.roomNumber || body.room_number || body.id,
      operationalStatus: body.operationalStatus || body.operational_status,
      housekeepingStatus: body.housekeepingStatus || body.housekeeping_status,
      notes: body.notes,
      actorName: auth.session?.name || 'Staff',
      requireHousekeepingStatus: false,
    });

    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      message: `Room ${result.room.room_number} status updated successfully.`,
      room: result.room,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to update room' },
      { status: 500 }
    );
  }
}
