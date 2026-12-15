import { NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';

/**
 * RFID Card Management API
 * Endpoint: /api/rfid/cards
 * Strictly protected by staff RBAC.
 */
export async function GET(request: Request) {
  try {
    const auth = verifyStaffRole(request, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized: Staff session required' },
        { status: auth.session ? 403 : 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type'); // 'super_admin' | 'cleaner' | 'guest' | null

    const allCards = await repo.getRFIDCardsAsync();
    const cards = type && type !== 'all' ? allCards.filter((c) => c.card_type === type) : allCards;
    const rooms = repo.getRooms();

    return NextResponse.json({
      success: true,
      cards,
      rooms,
      metrics: {
        total: allCards.length,
        active: allCards.filter((c) => c.status === 'active').length,
        superAdmin: allCards.filter((c) => c.card_type === 'super_admin' && c.status === 'active').length,
        cleaner: allCards.filter((c) => c.card_type === 'cleaner' && c.status === 'active').length,
        guest: allCards.filter((c) => c.card_type === 'guest' && c.status === 'active').length,
      },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to query RFID cards';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { action } = body;

    const superAdminOnlyActions = ['create_super_admin', 'purge_mock_data', 'reset_production'];
    const allowedRoles: ('Super Admin' | 'Hotel Manager' | 'Front Desk' | 'Receptionist')[] =
      superAdminOnlyActions.includes(action)
        ? ['Super Admin']
        : ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist'];

    const auth = verifyStaffRole(request, allowedRoles);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Forbidden: Insufficient privileges for RFID card action' },
        { status: auth.session ? 403 : 401 }
      );
    }
    const actorName = auth.session?.name || 'Authorized Staff';

    switch (action) {
      case 'create_super_admin': {
        const cardLabel = body.cardLabel || body.card_label || 'Super Admin Master Key';
        const holderName = body.holderName || body.holder_name || 'Executive Admin';
        const issuedBy = actorName;
        const cardUid = body.cardUid || body.card_uid;

        const card = repo.issueSuperAdminCard(cardLabel, holderName, issuedBy, cardUid);
        return NextResponse.json({
          success: true,
          message: `Super Admin Lifetime Card created for ${card.holder_name}`,
          card,
        });
      }

      case 'create_cleaner': {
        const cardLabel = body.cardLabel || body.card_label || 'Housekeeping Cleaning Card';
        const holderName = body.holderName || body.holder_name || 'Housekeeping Staff';
        const issuedBy = actorName;
        const cardUid = body.cardUid || body.card_uid;

        const card = repo.issueCleanerCard(cardLabel, holderName, issuedBy, cardUid);
        return NextResponse.json({
          success: true,
          message: `Housekeeping Cleaning Card created for ${card.holder_name}`,
          card,
        });
      }

      case 'create_guest': {
        const roomNumber = body.roomNumber || body.room_number;
        const bookingRef = body.bookingRef || body.booking_reference || body.booking_ref || `TG-${Date.now().toString().slice(-4)}`;
        const guestName = body.guestName || body.guest_name || 'Walk-in Guest';
        const issuedBy = actorName;
        const expiresAt = body.expiresAt || body.expires_at;

        if (!roomNumber) {
          return NextResponse.json(
            { success: false, error: 'Room number is required for guest card' },
            { status: 400 }
          );
        }

        const cardUid = body.cardUid || body.card_uid;
        const card = repo.issueRFIDCard(
          roomNumber,
          bookingRef,
          guestName,
          issuedBy,
          expiresAt,
          cardUid
        );
        return NextResponse.json({
          success: true,
          message: `Guest card issued for Room ${roomNumber} (${card.guest_name})`,
          card,
        });
      }

      case 'extend_validity': {
        const cardId = body.cardId || body.card_id || body.cardUid || body.card_uid;
        const hours = body.hours !== undefined ? body.hours : 2;
        const customExpiry = body.customExpiry || body.custom_expiry;
        const staffUser = actorName;

        if (!cardId) {
          return NextResponse.json(
            { success: false, error: 'Card ID or Card UID is required' },
            { status: 400 }
          );
        }

        const hoursNum = typeof hours === 'number' ? hours : parseInt(hours || '2', 10);
        const updated = repo.extendGuestCardValidity(cardId, hoursNum, customExpiry, staffUser);
        if (!updated) {
          return NextResponse.json(
            { success: false, error: 'Card not found' },
            { status: 404 }
          );
        }

        return NextResponse.json({
          success: true,
          message: `Validity for ${updated.card_label} extended until ${new Date(updated.expires_at || '').toLocaleString('en-IN')}`,
          card: updated,
        });
      }

      case 'toggle_status': {
        const cardId = body.cardId || body.card_id || body.cardUid || body.card_uid;
        const roomNumber = body.roomNumber || body.room_number;
        const status = body.status;

        if (!cardId && !roomNumber) {
          return NextResponse.json(
            { success: false, error: 'Card ID, Card UID, or Room Number is required' },
            { status: 400 }
          );
        }

        if (cardId) {
          const updated = repo.toggleRFIDCardStatus(cardId, status);
          if (updated) {
            return NextResponse.json({
              success: true,
              message: `Card ${updated.card_label} is now ${updated.status.toUpperCase()}`,
              card: updated,
            });
          }
        }

        if (roomNumber) {
          const allCards = repo.getRFIDCards();
          const targetCards = allCards.filter(
            (c) => (c.assigned_room_number === roomNumber || c.room_number === roomNumber)
          );
          for (const c of targetCards) {
            repo.toggleRFIDCardStatus(c.card_uid, status || 'inactive');
          }
          return NextResponse.json({
            success: true,
            message: `Keycards for Room ${roomNumber} updated to ${status || 'inactive'}`,
            count: targetCards.length,
          });
        }

        return NextResponse.json(
          { success: false, error: 'Card not found' },
          { status: 404 }
        );
      }

      case 'delete_card': {
        const cardId = body.cardId || body.card_id;
        const cardUid = body.cardUid || body.card_uid;
        if (!cardId && !cardUid) {
          return NextResponse.json(
            { success: false, error: 'Card ID or Card UID is required' },
            { status: 400 }
          );
        }

        const deleted = await repo.deleteRFIDCard(cardId || cardUid, cardUid);
        return NextResponse.json({
          success: deleted,
          message: deleted ? 'Card permanently removed from database and registry' : 'Card not found',
        });
      }

      case 'replace_card': {
        const oldCardId = body.oldCardId || body.old_card_id || body.oldCardUid || body.old_card_uid;
        const newCardUid = body.newCardUid || body.new_card_uid;
        const issuedBy = actorName;
        const reason = body.reason || 'Lost/Damaged Keycard Replacement';

        if (!oldCardId) {
          return NextResponse.json(
            { success: false, error: 'Old card identifier (oldCardId / oldCardUid) is required for replacement' },
            { status: 400 }
          );
        }
        if (!newCardUid) {
          return NextResponse.json(
            { success: false, error: 'New card UID sequence (newCardUid) is required' },
            { status: 400 }
          );
        }

        const result = repo.replaceRFIDCard(oldCardId, newCardUid, issuedBy, reason);
        return NextResponse.json({
          success: true,
          message: `Keycard ${oldCardId} revoked and replaced with new card ${result.newCard.card_uid} for Room ${result.newCard.assigned_room_number}`,
          oldCard: result.oldCard,
          newCard: result.newCard,
        });
      }

      case 'purge_mock_data':
      case 'reset_production': {
        repo.purgeAllRFIDCards();
        repo.purgeAllRFIDEvents();
        return NextResponse.json({
          success: true,
          message: 'All mock and cached RFID cards and logs purged. System is 100% clean and production ready.',
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unsupported card action: ${action}` },
          { status: 400 }
        );
    }
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'RFID card management error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = verifyStaffRole(request, ['Super Admin', 'Hotel Manager']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Forbidden: Manager or Super Admin required to delete RFID cards' },
        { status: auth.session ? 403 : 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id') || searchParams.get('cardId');
    const uid = searchParams.get('uid') || searchParams.get('cardUid');

    let bodyId = '';
    let bodyUid = '';
    try {
      const body = await request.json();
      bodyId = body.cardId || body.id;
      bodyUid = body.cardUid || body.card_uid || body.uid;
    } catch {}

    const targetId = id || bodyId;
    const targetUid = uid || bodyUid;

    if (!targetId && !targetUid) {
      return NextResponse.json(
        { success: false, error: 'Card ID or Card UID is required' },
        { status: 400 }
      );
    }

    const deleted = await repo.deleteRFIDCard(targetId || targetUid, targetUid);
    return NextResponse.json({
      success: deleted,
      message: deleted ? 'Card permanently removed from database and registry' : 'Card not found',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to delete RFID card';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
