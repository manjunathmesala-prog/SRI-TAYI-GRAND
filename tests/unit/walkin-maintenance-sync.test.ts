import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getRoomBlockReason,
  isRoomCleanAndAvailable,
  filterSelectableCleanRooms,
} from '@/lib/room-availability';
import type { Booking, MaintenanceTicket, PhysicalRoom } from '@/types';
import * as supabaseSync from '@/lib/db/supabase-sync';
import { repo } from '@/lib/db/repository';
import { PATCH as maintenancePatchHandler } from '@/app/api/admin/maintenance/route';
import { GET as verifyKioskTokenHandler } from '@/app/api/walk-in/verify-token/route';
import { signSessionPayload } from '@/lib/auth';

function buildAdminRequest(url: string, method: string, body?: unknown): NextRequest {
  process.env.ADMIN_JWT_SECRET =
    process.env.ADMIN_JWT_SECRET || 'test-super-secret-jwt-signing-key-32-chars-min';
  const token = signSessionPayload({
    userId: 'stf-01',
    name: 'Test Manager',
    email: 'hari@sritayigrand.com',
    role: 'Hotel Manager',
    exp: Date.now() + 3600_000,
  });

  return new NextRequest(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('Walk-In Room Availability, Maintenance Sync & Persistence Integrity', () => {
  const createdTicketIds: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (createdTicketIds.length > 0) {
      const id = createdTicketIds.pop()!;
      repo.deleteMaintenanceTicket(id, 'Vitest Cleanup');
    }
  });

  describe('Shared Room Availability Helper (src/lib/room-availability.ts)', () => {
    const baseRoom: PhysicalRoom = {
      id: 'rm-104',
      room_number: '104',
      category_id: 'cat-double-03',
      category_name: 'Double Room',
      floor_number: 1,
      operational_status: 'available',
      housekeeping_status: 'clean',
      is_active: true,
    };

    it('blocks a room marked available/clean in rooms when an active room_blocked ticket exists (status "open" or "reported")', () => {
      const openDbTicket = {
        id: 'maint-db-104',
        room_number: '104',
        issue_title: 'Electrical latch defect',
        description: 'Latched during room transfer',
        category: 'other',
        priority: 'high',
        status: 'open' as any,
        reported_by: 'Hari Achari',
        estimated_cost: 0,
        room_blocked: true,
        created_at: new Date().toISOString(),
      } satisfies MaintenanceTicket;

      expect(isRoomCleanAndAvailable(baseRoom, [openDbTicket])).toBe(false);
      expect(filterSelectableCleanRooms([baseRoom], [openDbTicket])).toHaveLength(0);

      const assessment = getRoomBlockReason(baseRoom, {
        maintenanceTickets: [openDbTicket],
        isFutureStay: false,
      });
      expect(assessment.blocked).toBe(true);
      expect(assessment.selectable).toBe(false);
      expect(assessment.reasonCode).toBe('maintenance');
      expect(assessment.detail).toContain('Electrical latch defect');
    });

    it('allows selection once the maintenance ticket is resolved or unblocked', () => {
      const resolvedTicket: MaintenanceTicket = {
        id: 'maint-db-104-res',
        room_number: '104',
        issue_title: 'Fixed',
        description: 'Done',
        category: 'other',
        priority: 'low',
        status: 'resolved',
        reported_by: 'Hari',
        estimated_cost: 0,
        room_blocked: true,
        created_at: new Date().toISOString(),
      };

      expect(isRoomCleanAndAvailable(baseRoom, [resolvedTicket])).toBe(true);
      const assessment = getRoomBlockReason(baseRoom, {
        maintenanceTickets: [resolvedTicket],
        isFutureStay: false,
      });
      expect(assessment.blocked).toBe(false);
      expect(assessment.selectable).toBe(true);
    });

    it('identifies dirty rooms for same-day stays and date overlaps with existing bookings', () => {
      const dirtyRoom: PhysicalRoom = {
        ...baseRoom,
        room_number: '107',
        housekeeping_status: 'dirty',
        operational_status: 'cleaning',
      };
      const dirtyRes = getRoomBlockReason(dirtyRoom, { isFutureStay: false, requireClean: true });
      expect(dirtyRes.blocked).toBe(false);
      expect(dirtyRes.selectable).toBe(false);
      expect(dirtyRes.reasonCode).toBe('dirty');

      const overlapBooking: Partial<Booking> = {
        booking_reference: 'TG-FD-OVERLAP',
        guest_name: 'Ramesh',
        status: 'confirmed',
        assigned_room_number: '104',
        check_in_date: '2026-12-20',
        check_out_date: '2026-12-22',
      };
      const overlapRes = getRoomBlockReason(baseRoom, {
        bookings: [overlapBooking as Booking],
        checkInDate: '2026-12-21',
        checkOutDate: '2026-12-23',
        isFutureStay: true,
      });
      expect(overlapRes.blocked).toBe(true);
      expect(overlapRes.reasonCode).toBe('overlap');
    });
  });

  describe('Maintenance <-> Housekeeping & Category Inventory Safeguards', () => {
    it('prevents housekeeping cleaning completion or status update from overriding an active maintenance block', async () => {
      const ticket = repo.createMaintenanceTicket(
        {
          room_number: '205',
          issue_title: 'AC cooling failure',
          description: 'Warm air blowing',
          category: 'ac_hvac',
          priority: 'high',
          reported_by: 'Hari Achari',
          estimated_cost: 0,
          room_blocked: true,
        },
        'Hari Achari'
      );
      createdTicketIds.push(ticket.id);

      // Simulate housekeeping cleaning the room while ticket is still open
      const updated = await repo.updateRoomStatus('205', 'available', 'clean', undefined, 'Housekeeper');
      expect(updated?.housekeeping_status).toBe('clean');
      expect(updated?.operational_status).toBe('maintenance');

      // Also verify turnaround completion cannot clear operational_status = 'maintenance'
      await repo.completeHousekeepingTurnaround('205', {
        linen_changed: true,
        towels_replaced: true,
        bathroom_sanitized: true,
        toiletries_restocked: true,
        ac_geyser_checked: false,
        dustbin_emptied: true,
        floor_mopped: true,
      });
      const afterTurnaround = repo.getRoomById('205');
      expect(afterTurnaround?.operational_status).toBe('maintenance');

      // Clean rooms list & category availability must both exclude Room 205
      const cleanPool = repo.getAvailableCleanRooms();
      expect(cleanPool.some((r) => r.room_number === '205')).toBe(false);

      // Even if a stale room status was forced to available in memory, reconciliation restores maintenance
      afterTurnaround!.operational_status = 'available';
      expect(repo.getAvailableCleanRooms().some((r) => r.room_number === '205')).toBe(false);
      repo.reconcileRoomOccupancyWithBookings();
      expect(repo.getRoomById('205')?.operational_status).toBe('maintenance');
    });

    it('allows PATCH /api/admin/maintenance to toggle room_blocked=false and restore clean/available room state', async () => {
      const roomBefore = repo.getRoomById('304');
      expect(roomBefore).toBeDefined();
      await repo.updateRoomStatus('304', 'available', 'clean');

      const ticket = repo.createMaintenanceTicket(
        {
          room_number: '304',
          issue_title: 'Temporary lock inspection',
          description: 'Testing unblock toggle',
          category: 'smart_lock',
          priority: 'normal',
          reported_by: 'Hari Achari',
          estimated_cost: 0,
          room_blocked: true,
        },
        'Hari Achari'
      );
      createdTicketIds.push(ticket.id);
      expect(repo.getRoomById('304')?.operational_status).toBe('maintenance');

      vi.spyOn(repo, 'ensureMaintenanceLoaded').mockResolvedValue();

      const req = buildAdminRequest('http://localhost:3000/api/admin/maintenance', 'PATCH', {
        id: ticket.id,
        updates: { room_blocked: false },
      });
      const res = await maintenancePatchHandler(req);
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.ticket.room_blocked).toBe(false);
      expect(repo.getRoomById('304')?.operational_status).toBe('available');
    });
  });

  describe('Walk-In Sync Ordering & Rollback Integrity', () => {
    beforeEach(async () => {
      await repo.updateRoomStatus('201', 'available', 'clean');
    });

    it('syncs guest -> booking -> payment in strict order so payments resolve booking_id on first insert', async () => {
      const callOrder: string[] = [];
      vi.spyOn(supabaseSync, 'syncGuestToSupabase').mockImplementation(async (g) => {
        callOrder.push(`guest:${g.phone}`);
      });
      vi.spyOn(supabaseSync, 'syncBookingToSupabase').mockImplementation(async (b, opts) => {
        callOrder.push(`booking:${b.booking_reference}:throw=${Boolean(opts?.throwOnError)}`);
      });
      vi.spyOn(supabaseSync, 'syncPaymentToSupabase').mockImplementation(async (p) => {
        callOrder.push(`payment:${p.booking_reference}`);
      });
      vi.spyOn(supabaseSync, 'syncRoomStatusToSupabase').mockResolvedValue();

      const res = await repo.createFrontDeskWalkIn({
        guestName: 'Ordering Test Guest',
        guestPhone: '9988776655',
        idProofType: 'Aadhaar Card',
        idProofNumber: '123412341234',
        categoryId: 'cat-double-03',
        roomNumber: '201',
        checkInDate: '2026-12-17',
        checkOutDate: '2026-12-18',
        paymentMethod: 'upi',
        pricingMode: 'gst_inclusive',
        amountCollected: 1800,
        issueKeycard: false,
        instantCheckIn: false,
      });

      expect(res.booking.booking_reference).toBeTruthy();
      expect(callOrder[0]).toBe('guest:9988776655');
      expect(callOrder[1]).toBe(`booking:${res.booking.booking_reference}:throw=true`);
      expect(callOrder[2]).toBe(`payment:${res.booking.booking_reference}`);

      // Clean up test booking
      await repo.deleteBooking(res.booking.booking_reference, 'Vitest Cleanup');
    });

    it('rolls back without mutating in-memory bookings or room state if Supabase booking sync throws', async () => {
      vi.spyOn(supabaseSync, 'syncGuestToSupabase').mockResolvedValue();
      vi.spyOn(supabaseSync, 'syncBookingToSupabase').mockRejectedValue(
        new Error('Simulated DB exclusion/check violation')
      );

      const bookingsBefore = repo.getBookings().length;

      await expect(
        repo.createFrontDeskWalkIn({
          guestName: 'Rollback Test Guest',
          guestPhone: '9123456789',
          idProofType: 'Aadhaar Card',
          idProofNumber: '987654321098',
          categoryId: 'cat-double-03',
          roomNumber: '201',
          checkInDate: '2026-12-17',
          checkOutDate: '2026-12-18',
          paymentMethod: 'cash',
          amountCollected: 1800,
          issueKeycard: false,
          instantCheckIn: true,
        })
      ).rejects.toThrow('Simulated DB exclusion/check violation');

      expect(repo.getBookings().length).toBe(bookingsBefore);
      expect(repo.getRoomById('201')?.operational_status).toBe('available');
    });
  });

  describe('QR Kiosk /api/walk-in/verify-token Category Normalization', () => {
    it('matches clean rooms stored with Supabase UUID category_id against normalized cat-* slugs', async () => {
      vi.spyOn(repo, 'ensureCategoriesLoaded').mockResolvedValue();
      vi.spyOn(repo, 'ensureRoomsLoaded').mockResolvedValue();
      vi.spyOn(repo, 'ensureBookingsLoaded').mockResolvedValue();
      vi.spyOn(repo, 'ensureMaintenanceLoaded').mockResolvedValue();
      vi.spyOn(repo, 'verifyKioskToken').mockReturnValue(true);

      const uuidRooms: PhysicalRoom[] = [
        {
          id: 'rm-202',
          room_number: '202',
          category_id: 'd0000000-0000-0000-0000-000000000003',
          floor_number: 2,
          operational_status: 'available',
          housekeeping_status: 'clean',
          is_active: true,
        },
        {
          id: 'rm-104',
          room_number: '104',
          category_id: 'd0000000-0000-0000-0000-000000000003',
          floor_number: 1,
          operational_status: 'available',
          housekeeping_status: 'clean',
          is_active: true,
        },
      ];
      vi.spyOn(repo, 'getAvailableCleanRooms').mockReturnValue(uuidRooms);
      vi.spyOn(repo, 'getMaintenanceTickets').mockReturnValue([
        {
          id: 'maint-uuid-104',
          room_number: '104',
          issue_title: 'Open block',
          description: 'Blocked',
          category: 'other',
          priority: 'high',
          status: 'reported',
          reported_by: 'Hari',
          estimated_cost: 0,
          room_blocked: true,
          created_at: new Date().toISOString(),
        },
      ]);

      const req = new NextRequest('http://localhost:3000/api/walk-in/verify-token?token=TEST');
      const res = await verifyKioskTokenHandler(req);
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      const doubleCat = data.categories.find((c: any) => c.id === 'cat-double-03');
      expect(doubleCat).toBeDefined();
      expect(doubleCat.clean_rooms_available).toBe(1); // Room 202 counted, Room 104 excluded by maintenance ticket!
      expect(doubleCat.is_available_now).toBe(true);
    });
  });
});
