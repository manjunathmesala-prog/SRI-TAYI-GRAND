import { repo } from '@/lib/db/repository';
import { HousekeepingStatus, OperationalStatus, PhysicalRoom } from '@/types';

const VALID_HK_STATUSES: HousekeepingStatus[] = ['clean', 'dirty', 'inspected', 'in_progress'];
const VALID_OP_STATUSES: OperationalStatus[] = ['available', 'occupied', 'reserved', 'maintenance', 'cleaning'];

export type RoomStateUpdateResult =
  | { ok: true; room: PhysicalRoom }
  | { ok: false; status: number; error: string };

/**
 * Canonical room operational & housekeeping state updater.
 * Prevents overwriting active checked-in stay occupancy and safely merges omitted fields.
 */
export async function updateRoomOperationalState(params: {
  roomIdentifier: string;
  operationalStatus?: string;
  housekeepingStatus?: string;
  notes?: string;
  actorName: string;
  requireHousekeepingStatus?: boolean;
}): Promise<RoomStateUpdateResult> {
  const roomId = String(params.roomIdentifier || '').trim();
  if (!roomId || (params.requireHousekeepingStatus && !params.housekeepingStatus)) {
    return {
      ok: false,
      status: 400,
      error: params.requireHousekeepingStatus
        ? 'roomId (or roomNumber) and housekeepingStatus are required'
        : 'roomId (or room_id) is required.',
    };
  }

  if (params.housekeepingStatus && !VALID_HK_STATUSES.includes(params.housekeepingStatus as HousekeepingStatus)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid housekeepingStatus: '${params.housekeepingStatus}'. Allowed: ${VALID_HK_STATUSES.join(', ')}`,
    };
  }

  if (params.operationalStatus && !VALID_OP_STATUSES.includes(params.operationalStatus as OperationalStatus)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid operationalStatus: '${params.operationalStatus}'. Allowed: ${VALID_OP_STATUSES.join(', ')}`,
    };
  }

  await Promise.all([repo.ensureRoomsLoaded(), repo.ensureMaintenanceLoaded()]);
  const room = repo.getRoomById(roomId);
  if (!room) {
    return { ok: false, status: 404, error: `Room with identifier '${roomId}' was not found.` };
  }

  const targetHkStatus = (params.housekeepingStatus as HousekeepingStatus) || room.housekeeping_status;

  const hasActiveStay = repo.getBookings().some(
    (b) =>
      b.status === 'checked_in' &&
      (b.assigned_room_id === room.id ||
        b.assigned_room_number === room.room_number ||
        (b.assigned_room_numbers && b.assigned_room_numbers.includes(room.room_number)) ||
        (b.booking_rooms &&
          b.booking_rooms.some(
            (br) =>
              (br.room_number === room.room_number || br.room_id === room.id) &&
              br.status === 'checked_in'
          )))
  );

  let targetOpStatus: OperationalStatus = room.operational_status;
  if (hasActiveStay) {
    targetOpStatus = 'occupied';
  } else if (repo.hasBlockingMaintenance(room.room_number)) {
    targetOpStatus = 'maintenance';
  } else if (params.operationalStatus) {
    targetOpStatus = params.operationalStatus as OperationalStatus;
  } else if (targetHkStatus === 'clean' || targetHkStatus === 'inspected') {
    targetOpStatus = room.operational_status === 'cleaning' ? 'available' : room.operational_status;
  } else if (targetHkStatus === 'dirty' || targetHkStatus === 'in_progress') {
    targetOpStatus = room.operational_status === 'available' ? 'cleaning' : room.operational_status;
  }

  const updatedRoom = await repo.updateRoomStatus(
    roomId,
    targetOpStatus,
    targetHkStatus,
    params.notes,
    params.actorName
  );

  if (!updatedRoom) {
    return { ok: false, status: 404, error: `Room ${roomId} not found.` };
  }

  return { ok: true, room: updatedRoom };
}
