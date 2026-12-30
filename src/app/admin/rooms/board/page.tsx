'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import NextLink from 'next/link';
import { PhysicalRoom, Booking, MaintenanceTicket, RoomCategory, FolioCharge, PaymentRecord } from '@/types';
import { useRealtimeSync, adminOperations } from '@/lib/realtime-client';
import { getEffectiveRoomStateForDate, isRoomCleanAndAvailable, isRoomMaintenanceBlocked } from '@/lib/room-availability';
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Filter,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  Sparkles,
  BedDouble,
  User,
  Phone,
  Mail,
  CreditCard,
  Building,
  KeyRound,
  Key,
  RefreshCw,
  Plus,
  X,
  Layers,
  ArrowRight,
  ShieldCheck,
  Wrench,
  Check,
  ExternalLink,
  LogOut,
  LogIn,
  Users,
  Calendar,
  DollarSign,
  AlertTriangle,
  CalendarPlus,
} from 'lucide-react';
import { ExtendStayModal } from '@/components/admin/ExtendStayModal';
import { GuestFolioModal } from '@/components/admin/GuestFolioModal';
import { PrintGstInvoiceModal } from '@/components/admin/PrintGstInvoiceModal';
import { RfidHistoryTable } from '@/components/admin/RfidHistoryTable';
import { CheckInModal } from '@/components/admin/CheckInModal';
import { CheckOutModal } from '@/components/admin/CheckOutModal';
import { getBookingAdvanceBreakdown, getBookingBalanceBreakdown } from '@/lib/walk-in-ota-helpers';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { toast } from '@/components/ui/Toast';

// Timezone-safe local date string helper (YYYY-MM-DD)
function formatDateIso(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function RoomTapeChartPage() {
  const [rooms, setRooms] = useState<PhysicalRoom[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [maintenanceTickets, setMaintenanceTickets] = useState<MaintenanceTicket[]>([]);
  const [rfidAuditRoom, setRfidAuditRoom] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // 14-day timeline start date (defaults to 2 days before today to show current stays)
  const [startDateStr, setStartDateStr] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    return formatDateIso(d);
  });

  // Filters
  const [floorFilter, setFloorFilter] = useState<'all' | '1' | '2' | '3'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [quickRoomModal, setQuickRoomModal] = useState<{
    room: PhysicalRoom;
    dateStr: string;
  } | null>(null);

  // Direct actions inside modal
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);
  const [checkInTarget, setCheckInTarget] = useState<Booking | null>(null);
  const [checkOutTarget, setCheckOutTarget] = useState<Booking | null>(null);
  const [extendStayBooking, setExtendStayBooking] = useState<Booking | null>(null);
  const [folioModalBooking, setFolioModalBooking] = useState<Booking | null>(null);
  const [printInvoiceBooking, setPrintInvoiceBooking] = useState<Booking | null>(null);
  const [printInvoiceCharges, setPrintInvoiceCharges] = useState<FolioCharge[]>([]);

  // Room assignment guards for unallocated bookings on board
  const [activeCashShiftOpen, setActiveCashShiftOpen] = useState<boolean | null>(null);
  const [assignBoardBooking, setAssignBoardBooking] = useState<Booking | null>(null);
  const [assignBoardRoomIds, setAssignBoardRoomIds] = useState<string[]>([]);
  const [assigningBoard, setAssigningBoard] = useState(false);

  // Real-time hook for live tape chart updates
  const { isConnected } = useRealtimeSync({
    onEvent: (event) => {
      if (
        event.eventType === 'booking_created' ||
        event.eventType === 'booking_updated' ||
        event.eventType === 'stay_extended' ||
        event.eventType === 'room_assigned' ||
        event.eventType === 'check_in' ||
        event.eventType === 'check_out' ||
        event.eventType === 'housekeeping_updated' ||
        event.eventType === 'rfid_event' ||
        event.eventType === 'maintenance_ticket_created' ||
        event.eventType === 'maintenance_ticket_updated' ||
        event.eventType === 'channel_synced' ||
        event.eventType === 'ota_booking_created' ||
        event.eventType === 'ota_booking_updated' ||
        event.eventType === 'ota_settlement_updated' ||
        event.eventType === 'full_sync'
      ) {
        fetchData(false);
      }
    },
  });

  const fetchData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const data = await adminOperations.fetchFullState();
      if (data && data.success) {
        setRooms(data.rooms || []);
        setBookings(data.bookings || []);
        setPayments(data.payments || []);
        setCategories(data.categories || []);
        setMaintenanceTickets(Array.isArray(data.maintenanceTickets) ? data.maintenanceTickets : []);
        if (data.cashBalance !== undefined) {
          setActiveCashShiftOpen(Boolean(data.cashBalance?.activeShift));
        }
      }
    } catch {
      // Gracefully handle network interruptions
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

  // Generate array of 14 consecutive calendar dates
  const timelineDates = useMemo(() => {
    const dates: Date[] = [];
    const base = new Date(`${startDateStr}T12:00:00`);
    for (let i = 0; i < 14; i++) {
      const current = new Date(base);
      current.setDate(base.getDate() + i);
      dates.push(current);
    }
    return dates;
  }, [startDateStr]);

  // Timeline Navigation helpers
  const handleShiftDays = (days: number) => {
    const current = new Date(`${startDateStr}T12:00:00`);
    current.setDate(current.getDate() + days);
    setStartDateStr(formatDateIso(current));
  };

  const handleSetToday = () => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    setStartDateStr(formatDateIso(d));
  };

  // Filtered rooms
  const filteredRooms = useMemo(() => {
    return rooms.filter((room) => {
      if (floorFilter !== 'all' && String(room.floor_number) !== floorFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && room.category_id !== categoryFilter) {
        return false;
      }
      if (statusFilter !== 'all' && room.operational_status !== statusFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesRoom = room.room_number.includes(q);
        const matchesCategory = room.category_name?.toLowerCase().includes(q);
        const matchesGuest = room.current_guest_name?.toLowerCase().includes(q);
        if (!matchesRoom && !matchesCategory && !matchesGuest) {
          return false;
        }
      }
      return true;
    });
  }, [rooms, floorFilter, categoryFilter, statusFilter, searchQuery]);

  // Group rooms by floor (1, 2, 3)
  const floorGroups = useMemo(() => {
    const groups: { floor: number; rooms: PhysicalRoom[] }[] = [];
    [1, 2, 3].forEach((f) => {
      const floorRooms = filteredRooms.filter((r) => r.floor_number === f);
      if (floorRooms.length > 0) {
        groups.push({ floor: f, rooms: floorRooms });
      }
    });
    return groups;
  }, [filteredRooms]);

  // Helper: Authoritatively determine if a room is assigned to a booking
  const isRoomAssigned = useCallback((b: Booking, room: PhysicalRoom): boolean => {
    if (b.assigned_room_id === room.id || b.assigned_room_number === room.room_number || b.room_number === room.room_number) {
      return true;
    }
    if (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.includes(room.room_number)) {
      return true;
    }
    if (Array.isArray(b.booking_rooms) && b.booking_rooms.some((br) => br.room_number === room.room_number || br.room_id === room.id)) {
      return true;
    }
    return false;
  }, []);

  // Find booking active for a given room on a given calendar day
  const getBookingForRoomDate = useCallback(
    (room: PhysicalRoom, date: Date) => {
      const dateIso = formatDateIso(date);
      return bookings.find((b) => {
        if (b.status === 'cancelled' || b.status === 'checked_out') return false;
        if (!isRoomAssigned(b, room)) return false;

        // Active stay covers check_in_date <= dateIso < check_out_date
        return b.check_in_date <= dateIso && b.check_out_date > dateIso;
      });
    },
    [bookings, isRoomAssigned]
  );

  // Find booking checking OUT of a room on a given date (for turnaround display)
  const getCheckOutForRoomDate = useCallback(
    (room: PhysicalRoom, date: Date) => {
      const dateIso = formatDateIso(date);
      return bookings.find((b) => {
        if (b.status === 'cancelled' || b.status === 'checked_out') return false;
        if (!isRoomAssigned(b, room)) return false;
        return b.check_out_date === dateIso;
      });
    },
    [bookings, isRoomAssigned]
  );

  // Find booking checking IN to a room on a given date
  const getCheckInForRoomDate = useCallback(
    (room: PhysicalRoom, date: Date) => {
      const dateIso = formatDateIso(date);
      return bookings.find((b) => {
        if (b.status === 'cancelled' || b.status === 'checked_out') return false;
        if (!isRoomAssigned(b, room)) return false;
        return b.check_in_date === dateIso;
      });
    },
    [bookings, isRoomAssigned]
  );

  // Daily Occupancy Statistics across all 25 rooms
  const dailyOccupancyMap = useMemo(() => {
    const map = new Map<string, { count: number; percent: number }>();
    const totalCount = rooms.length || 25;

    timelineDates.forEach((d) => {
      const dateIso = formatDateIso(d);
      let occ = 0;
      rooms.forEach((r) => {
        const hasStay = bookings.some((b) => {
          if (b.status === 'cancelled' || b.status === 'checked_out') return false;
          return isRoomAssigned(b, r) && b.check_in_date <= dateIso && b.check_out_date > dateIso;
        });
        if (hasStay) occ++;
      });
      map.set(dateIso, {
        count: occ,
        percent: Math.round((occ / totalCount) * 100),
      });
    });

    return map;
  }, [rooms, bookings, timelineDates, isRoomAssigned]);

  // Operational Summary Metrics for Today
  const todayIso = useMemo(() => formatDateIso(new Date()), []);

  const metrics = useMemo(() => {
    const total = rooms.length || 25;
    let occupied = 0;
    let reserved = 0;
    let availableClean = 0;
    let cleaningDirty = 0;
    let maintenance = 0;

    rooms.forEach((r) => {
      const eff = getEffectiveRoomStateForDate(r, {
        bookings,
        maintenanceTickets,
        dateKey: todayIso,
      });
      if (eff.isMaintenanceBlocked) maintenance++;
      else if (eff.effectiveStatus === 'occupied') occupied++;
      else if (eff.effectiveStatus === 'reserved') reserved++;
      else if (eff.isWalkInSellable) availableClean++;
      else cleaningDirty++;
    });

    const occupancyRate = total > 0 ? Math.round(((occupied + reserved) / total) * 100) : 0;

    return { total, occupied, reserved, availableClean, cleaningDirty, maintenance, occupancyRate };
  }, [rooms, bookings, maintenanceTickets, todayIso]);

  // Update room operational or housekeeping status
  const handleUpdateRoomStatus = async (
    roomId: string,
    operationalStatus: string,
    housekeepingStatus: string
  ) => {
    try {
      await adminOperations.updateHousekeeping({
        roomId,
        operationalStatus,
        housekeepingStatus,
        staffName: 'Room Matrix Console',
      });
      fetchData(false);
      setModalFeedback('Room status updated successfully.');
      setTimeout(() => setModalFeedback(null), 3000);
    } catch (err: any) {
      setModalFeedback(`Error: ${err.message}`);
    }
  };

  // Open Quick Modal
  const openQuickModal = (room: PhysicalRoom, dateStr: string) => {
    setQuickRoomModal({ room, dateStr });
    setModalFeedback(null);
  };

  useEffect(() => {
    if (!selectedBooking) return;
    setActionFeedback(null);
  }, [selectedBooking]);

  const unassignedAdvanceBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (b.status === 'cancelled' || b.status === 'checked_out' || b.status === 'no_show') return false;
      const hasAssigned =
        Boolean(b.assigned_room_number) ||
        Boolean(b.room_number) ||
        (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0);
      return !hasAssigned;
    });
  }, [bookings]);

  const handleAssignBoardRooms = async () => {
    if (!assignBoardBooking) return;
    const expectedCount = Math.max(1, Number(assignBoardBooking.rooms_count || 1), assignBoardBooking.booking_rooms?.length || 0);
    const clean = assignBoardRoomIds.map((r) => r.trim()).filter(Boolean);
    if (clean.length < expectedCount) {
      setActionFeedback({ type: 'error', message: `Please select ${expectedCount} physical room(s).` });
      return;
    }
    if (new Set(clean).size !== clean.length) {
      setActionFeedback({ type: 'error', message: 'Each selected physical room must be unique.' });
      return;
    }
    setAssigningBoard(true);
    try {
      const res = await adminOperations.assignRoom({
        roomId: clean[0],
        roomNumbers: clean,
        bookingReference: assignBoardBooking.booking_reference,
        guestName: assignBoardBooking.guest_name,
        staffName: 'Front Desk Matrix',
      });
      if (res.success) {
        setAssignBoardBooking(null);
        setAssignBoardRoomIds([]);
        fetchData(false);
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Failed to assign room(s).' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message || 'Failed to assign room(s).' });
    } finally {
      setAssigningBoard(false);
    }
  };

  // Status badge config
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'available':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300">
            Available
          </span>
        );
      case 'occupied':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-300">
            Occupied
          </span>
        );
      case 'reserved':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
            Reserved
          </span>
        );
      case 'cleaning':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-yellow-50 text-yellow-800 border border-yellow-300">
            Cleaning
          </span>
        );
      case 'maintenance':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-300">
            OOO Maint.
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-stone-100 text-stone-700 border border-stone-300">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto w-full min-w-0 pb-16">
      {/* Top Welcome & Telemetry Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6D9C5]/80">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] uppercase tracking-[0.2em] font-semibold text-[#8D672F]">
              Front Office Operations
            </span>
            <div
              className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-bold border ${
                isConnected
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              {isConnected ? 'Live Sync Active' : 'Connecting Stream...'}
            </div>
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-[#2A1D13] flex items-center gap-2.5">
            <CalendarRange className="w-6 h-6 text-[#8D672F]" />
            <span>Room Tape Chart &amp; Inventory Matrix</span>
          </h1>
          <p className="text-[#786A5B] text-xs mt-0.5">
            14-Day Gantt visual room inventory, guest allocations, cleaning turnaround, and maintenance blocks.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => fetchData(true)}
            disabled={loading}
            className="px-4 py-2.5 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-[#8D672F] font-semibold text-xs flex items-center gap-2 transition-all shadow-xs active:scale-95 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Matrix</span>
          </button>
        </div>
      </div>

      {/* LUXURY OPERATIONAL METRICS STRIP */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Total Inventory</span>
            <span className="text-2xl font-serif font-bold text-[#2A1D13] mt-1 block">{metrics.total}</span>
            <span className="text-[10px] text-[#8D672F] font-medium">3 Floors</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center font-bold">
            <BedDouble className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Occupied</span>
            <span className="text-2xl font-serif font-bold text-[#2A1D13] mt-1 block">{metrics.occupied}</span>
            <span className="text-[10px] text-blue-700 font-medium">In-House Stays</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 border border-blue-200/60 flex items-center justify-center font-bold">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Reserved</span>
            <span className="text-2xl font-serif font-bold text-[#2A1D13] mt-1 block">{metrics.reserved}</span>
            <span className="text-[10px] text-amber-700 font-medium">Expected Today</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200/60 flex items-center justify-center font-bold">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Clean &amp; Ready</span>
            <span className="text-2xl font-serif font-bold text-[#2A1D13] mt-1 block">{metrics.availableClean}</span>
            <span className="text-[10px] text-emerald-700 font-medium">Immediate Walk-In</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/60 flex items-center justify-center font-bold">
            <Sparkles className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Turnaround</span>
            <span className="text-2xl font-serif font-bold text-[#2A1D13] mt-1 block">{metrics.cleaningDirty}</span>
            <span className="text-[10px] text-amber-800 font-medium">Needs Cleaning</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-800 border border-amber-200/60 flex items-center justify-center font-bold">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Occupancy Rate</span>
            <span className="text-2xl font-serif font-bold text-[#8D672F] mt-1 block">{metrics.occupancyRate}%</span>
            <span className="text-[10px] text-[#786A5B] font-medium">{metrics.occupied + metrics.reserved} / {metrics.total} active</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center font-bold">
            <ShieldCheck className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Control Bar: Timeline Navigation & Filters */}
      <div className="bg-white rounded-2xl border border-[#D8AD56]/20 shadow-sm p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* 14-Day Date Navigation */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleShiftDays(-7)}
              className="p-2 rounded-xl border border-stone-200 hover:border-[#D8AD56] hover:bg-[#FAF7F2] text-stone-700 transition-colors cursor-pointer"
              title="Previous 7 Days"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              onClick={handleSetToday}
              className="px-3.5 py-2 rounded-xl border border-[#D8AD56]/40 bg-[#FAF7F2] hover:bg-[#FAF7F2]/80 text-[#8A5A2B] font-semibold text-xs transition-colors cursor-pointer shadow-2xs"
            >
              Today
            </button>

            <button
              onClick={() => handleShiftDays(7)}
              className="p-2 rounded-xl border border-stone-200 hover:border-[#D8AD56] hover:bg-[#FAF7F2] text-stone-700 transition-colors cursor-pointer"
              title="Next 7 Days"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 ml-1 sm:ml-2 pl-2 sm:pl-3 border-l border-stone-200">
              <span className="text-xs text-stone-500 font-medium hidden sm:inline">Jump to Date:</span>
              <input
                type="date"
                value={startDateStr}
                onChange={(e) => setStartDateStr(e.target.value)}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-stone-300 focus:outline-none focus:border-[#D8AD56] bg-stone-50/50"
              />
            </div>

            <div className="ml-1 sm:ml-2 px-3 py-1.5 rounded-lg bg-[#FAF7F2] border border-[#D8AD56]/20 text-xs font-mono font-semibold text-[#241912]">
              {timelineDates[0]?.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })} –{' '}
              {timelineDates[13]?.toLocaleDateString('en-IN', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </div>
          </div>

          {/* Quick Status Legend */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-stone-400 text-[11px] uppercase font-mono">Legend:</span>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              <span className="text-stone-600">Available</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
              <span className="text-stone-600">Occupied (In-House)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600" />
              <span className="text-stone-600">Reserved (Confirmed)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-500" />
              <span className="text-stone-600">Housekeeping</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
              <span className="text-stone-600">Maintenance OOO</span>
            </div>
          </div>
        </div>

        {/* Filter Controls Bar */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-stone-100 text-xs">
          {/* Floor Filter */}
          <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <span className="text-stone-500 font-medium">Floor:</span>
            {(['all', '1', '2', '3'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFloorFilter(f)}
                className={`px-2.5 py-1.5 min-h-[36px] sm:min-h-0 sm:py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  floorFilter === f
                    ? 'bg-[#382216] text-[#D8AD56] font-semibold'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                {f === 'all' ? 'All Floors' : `Floor ${f}`}
              </button>
            ))}
          </div>

          {/* Category Filter */}
          <div className="flex items-center gap-1.5 w-full xs:w-auto">
            <span className="text-stone-500 font-medium shrink-0">Category:</span>
            <div className="flex-1 xs:flex-initial min-w-[140px] sm:min-w-[150px]">
              <LuxurySelect
                size="sm"
                variant="admin"
                value={categoryFilter}
                onChange={(val) => setCategoryFilter(String(val))}
                options={[
                  { value: 'all', label: 'All Categories' },
                  ...categories.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            </div>
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5 w-full xs:w-auto">
            <span className="text-stone-500 font-medium shrink-0">Status:</span>
            <div className="flex-1 xs:flex-initial min-w-[130px] sm:min-w-[140px]">
              <LuxurySelect
                size="sm"
                variant="admin"
                value={statusFilter}
                onChange={(val) => setStatusFilter(String(val))}
                options={[
                  { value: 'all', label: 'All Statuses' },
                  { value: 'available', label: 'Available' },
                  { value: 'occupied', label: 'Occupied' },
                  { value: 'reserved', label: 'Reserved' },
                  { value: 'cleaning', label: 'Cleaning' },
                  { value: 'maintenance', label: 'Maintenance' },
                ]}
              />
            </div>
          </div>

          {/* Search Box */}
          <div className="relative flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px] sm:ml-auto">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search Room Number or Guest Name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-200 text-xs focus:outline-none focus:border-[#D8AD56] bg-stone-50/50"
            />
          </div>
        </div>
      </div>

      {/* Unassigned Advance / Category-Held Reservations Strip */}
      {unassignedAdvanceBookings.length > 0 && (
        <div className="bg-amber-50/90 rounded-2xl border border-amber-300/70 p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BedDouble className="w-4 h-4 text-amber-800" />
              <h3 className="font-serif font-bold text-sm text-amber-950">
                Unassigned Advance Arrivals ({unassignedAdvanceBookings.length} Waiting Room Allocation)
              </h3>
            </div>
            <span className="text-[11px] text-amber-800 font-medium">
              Category inventory is held — assign physical room(s) before or at check-in
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {unassignedAdvanceBookings.map((ub) => {
              const bal = getBookingBalanceBreakdown(ub);
              return (
                <div
                  key={ub.id || ub.booking_reference}
                  className="bg-white rounded-xl p-3 border border-amber-200 flex items-center justify-between gap-2 text-xs shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-[10px] text-[#8D672F]">{ub.booking_reference}</span>
                      {ub.ota_platform_name && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-900">
                          {ub.ota_platform_name}
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-[#241912] truncate">{ub.guest_name}</div>
                    <div className="text-[10px] text-[#786A5B]">
                      {ub.check_in_date} &rarr; {ub.check_out_date} &bull; {ub.category_name} ({Math.max(1, Number(ub.rooms_count || 1))}R)
                    </div>
                    <div className="text-[10px] font-mono mt-0.5">
                      {bal.isPrepaidOta ? (
                        <span className="text-emerald-700 font-bold">OTA Prepaid</span>
                      ) : bal.balanceDue > 0 ? (
                        <span className="text-amber-700 font-bold">
                          Paid ₹{bal.paid.toLocaleString('en-IN')} · Due ₹{bal.balanceDue.toLocaleString('en-IN')}
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-bold">Settled (₹{bal.total.toLocaleString('en-IN')})</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setAssignBoardBooking(ub);
                        const cnt = Math.max(1, Number(ub.rooms_count || 1), ub.booking_rooms?.length || 0);
                        setAssignBoardRoomIds(Array.from({ length: cnt }, () => ''));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold cursor-pointer"
                    >
                      Assign Room
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedBooking(ub)}
                      className="px-2.5 py-1 rounded-lg bg-[#241912] hover:bg-black text-[#D8AD56] text-[10px] font-bold cursor-pointer"
                    >
                      Check In
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2D Interactive Room Tape Chart Matrix */}
      <div className="bg-white rounded-2xl border border-[#D8AD56]/20 shadow-md overflow-hidden">
        <div className="overflow-x-auto touch-scroll">
          <table className="w-full border-collapse text-xs">
            {/* Table Header: Dates Row */}
            <thead>
              <tr className="bg-[#241912] text-[#FAF7F2] border-b border-[#D8AD56]/30">
                {/* Fixed Room Column */}
                <th className="sticky left-0 z-20 bg-[#241912] w-28 min-w-[112px] sm:w-44 sm:min-w-[176px] lg:w-52 lg:min-w-[208px] p-2 sm:p-3 text-left font-serif font-bold text-xs sm:text-sm tracking-wide border-r border-[#D8AD56]/30">
                  <div className="flex items-center justify-between">
                    <span>Rooms ({filteredRooms.length})</span>
                    <Layers className="w-4 h-4 text-[#D8AD56]" />
                  </div>
                </th>

                {/* 14 Calendar Date Columns */}
                {timelineDates.map((date, idx) => {
                  const dateIso = formatDateIso(date);
                  const isToday = dateIso === todayIso;
                  const dayOfWeek = date.getDay();
                  const isWeekend = dayOfWeek === 5 || dayOfWeek === 6; // Friday, Saturday
                  const dayStats = dailyOccupancyMap.get(dateIso) || { count: 0, percent: 0 };

                  return (
                    <th
                      key={idx}
                      className={`min-w-[100px] w-24 p-2 text-center border-r border-[#382216] transition-colors ${
                        isToday
                          ? 'bg-[#382216] text-[#D8AD56] font-bold'
                          : isWeekend
                          ? 'bg-[#2e1d14] text-amber-200'
                          : ''
                      }`}
                    >
                      <div className="text-[10px] uppercase font-mono tracking-wider opacity-80">
                        {date.toLocaleDateString('en-IN', { weekday: 'short' })}
                      </div>
                      <div className="text-sm font-bold mt-0.5">
                        {date.getDate()} {date.toLocaleDateString('en-IN', { month: 'short' })}
                      </div>

                      <div className="mt-1 flex items-center justify-center gap-1">
                        {isToday ? (
                          <span className="px-1.5 py-0.2 rounded text-[8px] uppercase tracking-wider font-bold bg-[#D8AD56] text-[#241912]">
                            Today
                          </span>
                        ) : (
                          <span
                            className={`px-1.5 py-0.2 rounded text-[8px] font-mono font-semibold ${
                              dayStats.percent >= 80
                                ? 'bg-rose-950/80 text-rose-300 border border-rose-800'
                                : dayStats.percent >= 40
                                ? 'bg-amber-950/80 text-amber-300 border border-amber-800'
                                : 'bg-emerald-950/80 text-emerald-300 border border-emerald-800'
                            }`}
                            title={`${dayStats.count} / ${rooms.length || 25} rooms booked (${dayStats.percent}%)`}
                          >
                            {dayStats.count}/{rooms.length || 25} Occ
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            {/* Matrix Body: Rooms grouped by Floor */}
            <tbody className="divide-y divide-stone-100">
              {floorGroups.map(({ floor, rooms: floorRooms }) => (
                <React.Fragment key={floor}>
                  {/* Floor Header Bar */}
                  <tr className="bg-[#FAF7F2] font-semibold text-[#8A5A2B] border-y border-[#D8AD56]/20">
                    <td
                      colSpan={15}
                      className="px-3 sm:px-4 py-2 text-xs font-serif font-bold tracking-wide"
                    >
                      <div className="sticky left-3 inline-flex items-center gap-2">
                        <Building className="w-3.5 h-3.5 text-[#8A5A2B]" />
                        <span>
                          FLOOR {floor} ({floorRooms.length} Rooms)
                        </span>
                      </div>
                    </td>
                  </tr>

                  {/* Rooms on this Floor */}
                  {floorRooms.map((room) => {
                    return (
                      <tr key={room.id} className="hover:bg-amber-50/20 transition-colors group">
                        {/* Room Meta Left Column (Sticky) */}
                        <td className="sticky left-0 z-10 bg-white group-hover:bg-[#FDFBF7] p-2 sm:p-2.5 border-r border-stone-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.05)]">
                          <div className="flex items-center justify-between gap-1 sm:gap-2">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2 min-w-0">
                              <span className="font-serif font-bold text-xs sm:text-sm text-[#241912] truncate">
                                Rm {room.room_number}
                              </span>
                              <span className="text-[9px] sm:text-[10px] text-stone-500 font-mono truncate">
                                {room.category_name?.replace('Room', '').trim()}
                              </span>
                            </div>

                            <button
                              onClick={() => openQuickModal(room, startDateStr)}
                              className="text-stone-400 hover:text-[#D8AD56] p-1 rounded hover:bg-stone-100 cursor-pointer"
                              title="Room Details & New Reservation"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center justify-between mt-1">
                            {getStatusBadge(room.operational_status)}
                            <span className="text-[9px] text-stone-400 font-mono">
                              HK: {room.housekeeping_status}
                            </span>
                          </div>
                        </td>

                        {/* 14 Timeline Day Cells */}
                        {timelineDates.map((date, dateIdx) => {
                          const dateIso = formatDateIso(date);
                          const isToday = dateIso === todayIso;
                          const dayOfWeek = date.getDay();
                          const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;

                          const booking = getBookingForRoomDate(room, date);
                          const checkoutBooking = !booking ? getCheckOutForRoomDate(room, date) : null;
                          const checkinBooking = getCheckInForRoomDate(room, date);

                          // Gantt ribbon positioning flags
                          const isStayStart = Boolean(booking && booking.check_in_date === dateIso);
                          const isStayEnd = Boolean(
                            booking &&
                              timelineDates[dateIdx + 1] &&
                              formatDateIso(timelineDates[dateIdx + 1]) === booking.check_out_date
                          );

                          // Turnaround scenario: One guest checks out on dateIso, another checks in on dateIso
                          const isTurnaround = Boolean(
                            checkinBooking && checkoutBooking && checkinBooking.id !== checkoutBooking.id
                          );

                          return (
                            <td
                              key={dateIdx}
                              onClick={() => {
                                if (booking) {
                                  setSelectedBooking(booking);
                                } else if (checkoutBooking) {
                                  setSelectedBooking(checkoutBooking);
                                } else {
                                  openQuickModal(room, dateIso);
                                }
                              }}
                              className={`h-14 p-0.5 border-r border-b border-stone-100 text-center relative cursor-pointer transition-all ${
                                isToday ? 'bg-amber-50/40' : isWeekend ? 'bg-stone-50/40' : ''
                              } hover:bg-amber-100/50`}
                            >
                              {isTurnaround && checkinBooking && checkoutBooking ? (
                                // Turnaround Split Cell
                                <div className="w-full h-full flex flex-col gap-0.5 justify-between p-0.5">
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedBooking(checkoutBooking);
                                    }}
                                    className="bg-stone-700 text-white rounded px-1 py-0.5 text-[9px] truncate text-left border-l-2 border-stone-300 font-mono"
                                    title={`Departs: ${checkoutBooking.guest_name}`}
                                  >
                                    ⇥ {checkoutBooking.guest_name.split(' ')[0]}
                                  </div>
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedBooking(checkinBooking);
                                    }}
                                    className="bg-blue-800 text-white rounded px-1 py-0.5 text-[9px] truncate text-left border-l-2 border-blue-300 font-mono"
                                    title={`Arrives: ${checkinBooking.guest_name}`}
                                  >
                                    ➔ {checkinBooking.guest_name.split(' ')[0]}
                                  </div>
                                </div>
                              ) : booking ? (
                                // Continuous Gantt Stay Ribbon
                                <div
                                  className={`w-full h-full p-1.5 flex flex-col justify-between text-left text-[11px] shadow-2xs transition-all ${
                                    isStayStart && isStayEnd
                                      ? 'rounded-lg'
                                      : isStayStart
                                      ? 'rounded-l-lg rounded-r-none'
                                      : isStayEnd
                                      ? 'rounded-r-lg rounded-l-none'
                                      : 'rounded-none'
                                  } ${
                                    booking.status === 'checked_in'
                                      ? 'bg-gradient-to-r from-emerald-800 to-teal-900 text-white border-y border-emerald-700/60'
                                      : booking.status === 'confirmed'
                                      ? 'bg-gradient-to-r from-blue-800 to-indigo-900 text-white border-y border-blue-700/60'
                                      : 'bg-gradient-to-r from-[#382216] to-[#5a3622] text-[#D8AD56] border-y border-[#D8AD56]/40'
                                  } ${isStayStart ? 'border-l-4 border-l-[#D8AD56]' : ''} ${
                                    isStayEnd ? 'border-r-2 border-r-white/40' : ''
                                  }`}
                                  title={`${booking.guest_name} (${booking.booking_reference}) | ${booking.check_in_date} to ${booking.check_out_date}`}
                                >
                                  {isStayStart ? (
                                    <>
                                      <div className="font-bold truncate text-[10px] leading-tight flex items-center gap-1">
                                        <User className="w-2.5 h-2.5 shrink-0 opacity-80" />
                                        <span className="truncate">{booking.guest_name}</span>
                                      </div>
                                      <div className="flex items-center justify-between text-[9px] opacity-80 font-mono">
                                        <span>
                                          {booking.status === 'checked_in'
                                            ? 'In-House'
                                            : booking.status === 'confirmed'
                                            ? 'Confirmed'
                                            : 'Reserved'}
                                        </span>
                                        <span>{booking.adults_count}A</span>
                                      </div>
                                    </>
                                  ) : isStayEnd ? (
                                    <>
                                      <div className="text-[9px] truncate font-medium opacity-90 text-right">
                                        Dep: {booking.check_out_date.slice(5)}
                                      </div>
                                      <div className="text-[9px] text-right opacity-70 font-mono">
                                        {booking.guest_name.split(' ')[0]}
                                      </div>
                                    </>
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center opacity-40">
                                      <span className="w-6 h-0.5 bg-white/40 rounded-full" />
                                    </div>
                                  )}
                                </div>
                              ) : checkoutBooking ? (
                                // Departure Morning Indicator
                                <div
                                  className="w-full h-full rounded bg-stone-100 border border-dashed border-stone-300 p-1 flex flex-col justify-between text-left text-[9px] text-stone-600 hover:bg-stone-200 transition-colors"
                                  title={`Departure: ${checkoutBooking.guest_name} checked out on this date`}
                                >
                                  <span className="font-mono text-[8px] text-stone-400">Departed</span>
                                  <span className="truncate font-semibold text-stone-700">
                                    {checkoutBooking.guest_name.split(' ')[0]}
                                  </span>
                                </div>
                              ) : isRoomMaintenanceBlocked(room, maintenanceTickets) ? (
                                <div className="w-full h-full rounded bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center text-[10px] font-semibold gap-1">
                                  <Wrench className="w-3 h-3" />
                                  <span>OOO</span>
                                </div>
                              ) : (
                                <div className="w-full h-full flex items-center justify-center opacity-0 hover:opacity-100 text-stone-400 transition-opacity">
                                  <Plus className="w-3.5 h-3.5 text-[#D8AD56]" />
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Booking Details & Stay Action Modal */}
      {selectedBooking && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto my-auto">
            <div className="bg-[#241912] text-[#FAF7F2] p-5 flex items-center justify-between border-b border-[#D8AD56]/30">
              <div>
                <span className="text-[10px] uppercase font-mono tracking-wider text-[#D8AD56]">
                  Reservation Overview & Actions
                </span>
                <h3 className="font-serif font-bold text-lg text-white">
                  {selectedBooking.guest_name}
                </h3>
              </div>
              <button
                onClick={() => setSelectedBooking(null)}
                className="text-stone-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Action feedback */}
              {actionFeedback && (
                <div
                  className={`p-3 rounded-lg border font-medium flex items-center gap-2 ${
                    actionFeedback.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {actionFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  )}
                  <span>{actionFeedback.message}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-[#FAF7F2] border border-[#D8AD56]/20">
                <div>
                  <span className="text-stone-500 font-medium block">Booking Reference:</span>
                  <span className="font-mono font-bold text-[#241912] text-sm">
                    {selectedBooking.booking_reference}
                  </span>
                </div>
                <div>
                  <span className="text-stone-500 font-medium block">Stay Status:</span>
                  <span
                    className={`font-bold px-2 py-0.5 rounded text-[10px] inline-block mt-0.5 ${
                      selectedBooking.status === 'checked_in'
                        ? 'bg-emerald-100 text-emerald-800'
                        : selectedBooking.status === 'confirmed'
                        ? 'bg-blue-100 text-blue-800'
                        : selectedBooking.status === 'checked_out'
                        ? 'bg-stone-100 text-stone-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {selectedBooking.status.toUpperCase()}
                  </span>
                </div>
                <div>
                  <span className="text-stone-500 font-medium block">Assigned Room:</span>
                  <span className="font-mono font-bold text-[#241912] text-sm">
                    Room {selectedBooking.assigned_room_number || selectedBooking.room_number || 'Unassigned'}
                  </span>
                </div>
                <div>
                  <span className="text-stone-500 font-medium block">Category:</span>
                  <span className="font-medium text-stone-700">
                    {selectedBooking.category_name}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2 text-stone-700">
                  <Phone className="w-3.5 h-3.5 text-[#8A5A2B]" />
                  <span>{selectedBooking.guest_phone}</span>
                </div>
                <div className="flex items-center gap-2 text-stone-700">
                  <Mail className="w-3.5 h-3.5 text-[#8A5A2B]" />
                  <span>{selectedBooking.guest_email}</span>
                </div>
                <div className="flex items-center gap-2 text-stone-700">
                  <CalendarRange className="w-3.5 h-3.5 text-[#8A5A2B]" />
                  <span>
                    {selectedBooking.check_in_date} ➔ {selectedBooking.check_out_date} (
                    {Math.max(
                      1,
                      Math.round(
                        (new Date(selectedBooking.check_out_date).getTime() -
                          new Date(selectedBooking.check_in_date).getTime()) /
                          (1000 * 60 * 60 * 24)
                      )
                    )}{' '}
                    Nights)
                  </span>
                </div>
                <div className="flex items-center gap-2 text-stone-700">
                  <CreditCard className="w-3.5 h-3.5 text-[#8A5A2B]" />
                  <span>
                    {(() => {
                      const adv = getBookingAdvanceBreakdown(selectedBooking, payments);
                      return (
                        <>
                          Total: ₹{adv.total.toLocaleString('en-IN')}
                          {adv.advancePaid > 0 ? ` | Adv: ₹${adv.advancePaid.toLocaleString('en-IN')}` : ''} | Paid: ₹
                          {adv.paid.toLocaleString('en-IN')} | Due: ₹
                          {adv.balanceDue.toLocaleString('en-IN')} ({selectedBooking.payment_status.toUpperCase()})
                        </>
                      );
                    })()}
                  </span>
                </div>
              </div>

              {selectedBooking.special_requests && (
                <div className="p-3 rounded-lg bg-stone-50 border border-stone-200">
                  <span className="font-medium text-stone-600 block mb-1">Special Instructions:</span>
                  <p className="text-stone-800 italic">{selectedBooking.special_requests}</p>
                </div>
              )}

              {/* Direct Stay Actions Bar */}
              <div className="pt-3 border-t border-stone-200 space-y-2">
                <span className="text-stone-500 font-semibold block">Front Desk Operations:</span>
                <div className="grid grid-cols-2 gap-2">
                  {(selectedBooking.status === 'confirmed' ||
                    selectedBooking.status === 'pending' ||
                    selectedBooking.status === 'partially_checked_in') && (
                    <button
                      type="button"
                      onClick={() => {
                        const b = selectedBooking;
                        setSelectedBooking(null);
                        setCheckInTarget(b);
                      }}
                      className="py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Check In Guest</span>
                    </button>
                  )}

                  {(selectedBooking.status === 'checked_in' || selectedBooking.status === 'partially_checked_in') && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const b = selectedBooking;
                          setSelectedBooking(null);
                          setCheckOutTarget(b);
                        }}
                        className="py-2 px-3 rounded-xl bg-stone-800 hover:bg-stone-900 text-[#D8AD56] font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Checkout & Settle</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const b = selectedBooking;
                          setSelectedBooking(null);
                          setExtendStayBooking(b);
                        }}
                        className="py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                        title="Extend guest stay"
                      >
                        <CalendarPlus className="w-3.5 h-3.5 text-amber-700" />
                        <span>Extend Stay</span>
                      </button>
                    </>
                  )}

                  {(selectedBooking.status === 'checked_out' ||
                    selectedBooking.status === 'checked_in' ||
                    selectedBooking.status === 'partially_checked_in') &&
                    getBookingBalanceBreakdown(selectedBooking).balanceDue > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const b = selectedBooking;
                        setSelectedBooking(null);
                        setFolioModalBooking(b);
                      }}
                      className="py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                    >
                      <DollarSign className="w-3.5 h-3.5" />
                      <span>
                        Settle ₹{getBookingBalanceBreakdown(selectedBooking).balanceDue.toLocaleString('en-IN')}
                      </span>
                    </button>
                  )}

                  <NextLink
                    href={`/admin/bookings?search=${encodeURIComponent(selectedBooking.booking_reference)}`}
                    className="py-2 px-3 rounded-xl border border-stone-300 hover:border-[#D8AD56] bg-stone-50 text-stone-800 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>View Folio / Invoice</span>
                  </NextLink>

                  <button
                    type="button"
                    onClick={() => {
                      const b = selectedBooking;
                      setSelectedBooking(null);
                      setRfidAuditRoom(b.assigned_room_number || b.room_number || null);
                    }}
                    className="py-2 px-3 rounded-xl border border-[#D8AD56]/60 bg-[#FAF5EB] text-[#8a6a2a] text-xs font-bold hover:bg-[#E2D5BE]/60 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Key className="w-3.5 h-3.5 text-[#9b7a3e]" />
                    <span>RFID Tap History</span>
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-stone-100 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedBooking(null)}
                  className="px-5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pre-Arrival Assign Room Modal for Unassigned Reservations */}
      {assignBoardBooking && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 shadow-2xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE3D6]">
              <div>
                <span className="text-[10px] uppercase font-bold text-[#8D672F]">Category Hold Allocation</span>
                <h3 className="font-serif font-bold text-base text-[#241912]">
                  Assign Room: {assignBoardBooking.guest_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAssignBoardBooking(null)}
                className="text-stone-400 hover:text-black cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              {assignBoardRoomIds.map((rmVal, idx) => (
                <div key={idx} className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-[#786B61]">
                    Room #{idx + 1} ({assignBoardBooking.category_name})
                  </label>
                  <LuxurySelect
                    size="sm"
                    variant="admin"
                    value={rmVal}
                    placeholder="Choose clean physical room..."
                    onChange={(val) => {
                      setAssignBoardRoomIds((prev) => {
                        const next = [...prev];
                        next[idx] = String(val);
                        return next;
                      });
                    }}
                    options={rooms
                      .filter((r) => isRoomCleanAndAvailable(r, maintenanceTickets))
                      .map((r) => ({
                        value: r.room_number,
                        label: `Room ${r.room_number} (Floor ${r.floor_number} • ${r.category_name})`,
                      }))}
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE3D6]">
              <button
                type="button"
                onClick={() => setAssignBoardBooking(null)}
                className="px-4 py-2 rounded-xl border border-[#EFE3D6] text-[#786B61] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={assigningBoard || assignBoardRoomIds.some((id) => !id)}
                onClick={handleAssignBoardRooms}
                className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                {assigningBoard ? 'Assigning...' : 'Confirm Room Allocation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Room Details & New Reservation Modal */}
      {quickRoomModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto my-auto">
            {/* Header */}
            <div className="bg-[#241912] text-[#FAF7F2] p-5 flex items-center justify-between border-b border-[#D8AD56]/30">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#382216] border border-[#D8AD56]/30 flex items-center justify-center font-bold font-serif text-[#D8AD56]">
                  {quickRoomModal.room.room_number}
                </div>
                <div>
                  <h3 className="font-serif font-bold text-base text-white">
                    Room {quickRoomModal.room.room_number} Management
                  </h3>
                  <span className="text-[11px] text-[#FAF7F2]/70 font-mono">
                    Floor {quickRoomModal.room.floor_number} • {quickRoomModal.room.category_name}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setQuickRoomModal(null)}
                className="text-stone-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Feedback Alert */}
              {modalFeedback && (
                <div
                  className={`p-3 rounded-lg border font-medium ${
                    modalFeedback.startsWith('Error')
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {modalFeedback}
                </div>
              )}

              {/* Status Action Buttons */}
              <div>
                <label className="block text-stone-500 font-semibold mb-2">
                  Update Operational Status:
                </label>
                <div className="grid grid-cols-1 xs:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateRoomStatus(quickRoomModal.room.id, 'available', 'clean')
                    }
                    className="py-2 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold hover:bg-emerald-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Set Clean</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateRoomStatus(quickRoomModal.room.id, 'cleaning', 'dirty')
                    }
                    className="py-2 px-2.5 rounded-lg border border-yellow-200 bg-yellow-50 text-yellow-800 font-semibold hover:bg-yellow-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Set Dirty</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateRoomStatus(quickRoomModal.room.id, 'maintenance', 'dirty')
                    }
                    className="py-2 px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 font-semibold hover:bg-rose-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Mark OOO</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const rNum = quickRoomModal.room.room_number;
                    setQuickRoomModal(null);
                    setRfidAuditRoom(rNum);
                  }}
                  className="w-full mt-2.5 py-2 px-3 rounded-lg border border-[#D8AD56]/60 bg-[#FAF5EB] text-[#8a6a2a] text-xs font-bold hover:bg-[#E2D5BE]/60 transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                >
                  <Key className="w-3.5 h-3.5 text-[#9b7a3e]" />
                  <span>View Room {quickRoomModal.room.room_number} RFID Tap History</span>
                </button>
              </div>

              {/* Unified Walk-In / Advance / OTA Launch */}
              <div className="pt-3 border-t border-stone-200 space-y-2.5">
                <h4 className="font-serif font-bold text-sm text-[#241912] flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#8A5A2B]" />
                  <span>New Reservation for Room {quickRoomModal.room.room_number}</span>
                </h4>
                <p className="text-[11px] text-stone-600">
                  Launch the unified Walk-In &amp; OTA Desk pre-filled with Room #{quickRoomModal.room.room_number} and check-in date {quickRoomModal.dateStr} (supports Immediate Check-In, Future Advance Deposit, Assign Room Later, and OTA Channel Bookings).
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <NextLink
                    href={`/admin/walk-in?${new URLSearchParams({
                      room: quickRoomModal.room.room_number,
                      categoryId: quickRoomModal.room.category_id,
                      checkIn: quickRoomModal.dateStr,
                    }).toString()}`}
                    onClick={() => setQuickRoomModal(null)}
                    className="py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#D8AD56] to-[#b3883b] hover:from-[#e0b761] hover:to-[#c49744] text-[#241912] font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition-all text-center"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Walk-In / Advance</span>
                  </NextLink>

                  <NextLink
                    href={`/admin/walk-in?${new URLSearchParams({
                      channel: 'ota',
                      room: quickRoomModal.room.room_number,
                      categoryId: quickRoomModal.room.category_id,
                      checkIn: quickRoomModal.dateStr,
                    }).toString()}`}
                    onClick={() => setQuickRoomModal(null)}
                    className="py-2.5 px-4 rounded-xl bg-[#2A1D13] hover:bg-black text-[#EAD8B8] font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all text-center"
                  >
                    <Building className="w-3.5 h-3.5 text-[#D8AD56]" />
                    <span>Record OTA Booking</span>
                  </NextLink>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* RFID TAP HISTORY MODAL FOR ROOM */}
      {rfidAuditRoom && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-2.5 sm:p-5 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 p-4 sm:p-6 max-w-4xl w-full shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-stone-200">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#FAF5EB] border border-[#E2D5BE] flex items-center justify-center text-[#9b7a3e]">
                  <Key className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#9b7a3e] block">
                    Forensic Door Lock Audit Trail
                  </span>
                  <h3 className="font-serif text-base sm:text-lg font-bold text-stone-900">
                    Room {rfidAuditRoom} Access History
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setRfidAuditRoom(null)}
                className="text-stone-400 hover:text-stone-700 p-1.5 rounded-lg hover:bg-stone-100 transition-colors cursor-pointer"
                title="Close Audit Trail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <RfidHistoryTable roomNumber={rfidAuditRoom} />
          </div>
        </div>
      )}

      {/* SHARED CHECK-IN & CHECK-OUT MODALS */}
      <CheckInModal
        booking={checkInTarget}
        rooms={rooms}
        allBookings={bookings}
        maintenanceTickets={maintenanceTickets}
        activeCashShiftOpen={activeCashShiftOpen}
        staffActorName="Front Desk Matrix"
        showStatutoryDetails={false}
        onClose={() => setCheckInTarget(null)}
        onSuccess={async ({ completedBooking, roomNumbers, rfidEncoded }) => {
          toast.success(
            `Guest ${completedBooking.guest_name} checked in to Room${
              roomNumbers.length > 1 ? `s #${roomNumbers.join(', #')}` : ` #${roomNumbers[0]}`
            }.${rfidEncoded ? ' RFID Keycard(s) activated.' : ''}`
          );
          setCheckInTarget(null);
          await fetchData(false);
        }}
      />

      <CheckOutModal
        booking={checkOutTarget}
        staffActorName="Front Desk Matrix"
        onClose={() => setCheckOutTarget(null)}
        onSuccess={async ({ departedBooking, roomNumbers }) => {
          const remaining = Math.max(
            0,
            Math.round(((departedBooking.total_amount || 0) - (departedBooking.paid_amount || 0)) * 100) / 100
          );
          toast.success(
            remaining > 0
              ? `Guest checked out (${
                  roomNumbers.length > 1 ? `Rooms #${roomNumbers.join(', #')}` : `Room #${roomNumbers[0] || 'Room'}`
                }). ₹${remaining.toLocaleString('en-IN')} balance pending settlement.`
              : `Guest checked out. ${
                  roomNumbers.length > 1 ? `Rooms #${roomNumbers.join(', #')}` : `Room #${roomNumbers[0] || 'Room'}`
                } marked as Vacant Dirty & RFID keycard deactivated.`
          );
          setCheckOutTarget(null);
          await fetchData(false);
        }}
      />

      {/* EXTEND GUEST STAY MODAL */}
      <ExtendStayModal
        isOpen={!!extendStayBooking}
        onClose={() => setExtendStayBooking(null)}
        booking={extendStayBooking}
        rooms={rooms}
        onStayExtended={async () => {
          await fetchData(false);
        }}
      />

      {/* GUEST FOLIO & SETTLEMENT MODAL */}
      <GuestFolioModal
        isOpen={!!folioModalBooking}
        onClose={() => setFolioModalBooking(null)}
        booking={folioModalBooking}
        onOpenPrintInvoice={(b, charges) => {
          setFolioModalBooking(null);
          setPrintInvoiceBooking(b);
          setPrintInvoiceCharges(charges);
        }}
        onBookingUpdated={async () => {
          await fetchData(false);
        }}
      />

      {/* PRINT GST TAX INVOICE MODAL */}
      <PrintGstInvoiceModal
        isOpen={!!printInvoiceBooking}
        onClose={() => setPrintInvoiceBooking(null)}
        booking={printInvoiceBooking}
        folioCharges={printInvoiceCharges}
      />
    </div>
  );
}
