import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { repo } from '@/lib/db/repository';
import { notifySuperAdmin } from '@/lib/notifications/engine';
import { recordRfidTapAsync } from '@/lib/rfid/tap-logger';
import { verifyStaffRole } from '@/lib/auth';

function hasValidBridgeSecret(request: Request): boolean {
  const configured = (process.env.RFID_BRIDGE_SECRET || '').trim();
  const provided = (
    request.headers.get('x-bridge-secret') ||
    request.headers.get('x-bridge-auth') ||
    ''
  ).trim();
  if (!configured || !provided) return false;
  const key = crypto.randomBytes(32);
  const a = crypto.createHmac('sha256', key).update(configured, 'utf8').digest();
  const b = crypto.createHmac('sha256', key).update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * RFID Tap Processing Engine
 * Endpoint: POST /api/rfid/tap
 */
export async function POST(request: Request) {
  try {
    const auth = verifyStaffRole(request, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Receptionist',
      'Housekeeping',
    ]);
    if (!auth.authorized && !hasValidBridgeSecret(request)) {
      return NextResponse.json(
        {
          success: false,
          authorized: false,
          accessGranted: false,
          error: 'Unauthorized: Staff session or valid bridge secret required.',
        },
        { status: auth.session ? 403 : 401 }
      );
    }

    const body = await request.json();
    const cardUid = body.cardUid || body.card_uid;
    const roomNumber = body.roomNumber || body.room_number;
    const action = body.action || body.action_type;

    if (!cardUid || !roomNumber) {
      return NextResponse.json(
        {
          success: false,
          authorized: false,
          accessGranted: false,
          error: 'Card UID and Room Number are required',
          message: 'Card UID and Room Number are required',
        },
        { status: 400 }
      );
    }

    const result = repo.processDoorTap(cardUid, roomNumber, action);

    // =========================================================================
    // STEP 2: NON-BLOCKING RFID TAP HISTORY & AUDIT TRAIL HOOK (OBSERVER PATTERN)
    // Zero throw propagation — hardware door response is never blocked or delayed
    // =========================================================================
    recordRfidTapAsync({
      cardUid,
      roomNumber,
      result,
      cardType: result.cardType,
    }).catch((err) => console.error('RFID History Log Error:', err));

    // Non-blocking Super Admin notification dispatch with 3s deduplication
    notifySuperAdmin({
      eventType: 'EVENT_RFID_TAP',
      payload: {
        deviceId: body.deviceId || `reader-${roomNumber}`,
        location: `Room ${roomNumber}`,
        cardUid,
        holderName: result.event?.holder_name,
        cardType: result.cardType,
        result: result.success ? 'GRANTED' : 'DENIED',
        reason: result.message,
        timestamp: new Date().toISOString(),
      },
    });

    return NextResponse.json({
      success: result.success,
      authorized: result.success,
      accessGranted: result.success,
      message: result.message,
      reason: result.message,
      cardType: result.cardType,
      card_type: result.cardType,
      roomStatus: result.roomStatus,
      housekeepingStatus: result.housekeepingStatus,
      action: result.event?.action_type || 'door_unlock',
      event: result.event,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'RFID event processing error';
    return NextResponse.json(
      {
        success: false,
        authorized: false,
        accessGranted: false,
        error: message,
        message,
      },
      { status: 500 }
    );
  }
}
