'use client';

import Link from 'next/link';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { ReceptionStandeeModal } from '@/components/admin/ReceptionStandeeModal';
import { PrintGrcModal } from '@/components/admin/PrintGrcModal';
import { PrintGstInvoiceModal } from '@/components/admin/PrintGstInvoiceModal';
import { GuestFolioModal } from '@/components/admin/GuestFolioModal';
import { ChangeRoomModal } from '@/components/admin/ChangeRoomModal';
import { ExtendStayModal } from '@/components/admin/ExtendStayModal';
import { CheckInModal } from '@/components/admin/CheckInModal';
import { CheckOutModal } from '@/components/admin/CheckOutModal';
import { Booking, MaintenanceTicket, PhysicalRoom, RoomCategory, PaymentRecord } from '@/types';
import { getEffectiveRoomStateForDate } from '@/lib/room-availability';
import {
  issuePhysicalKeycard,
  playChimeSound,
  checkBridgeHealth,
} from '@/lib/rfid/bridge-client';
import { useRealtimeSync, adminOperations, getAdminHeaders } from '@/lib/realtime-client';
import { getBookingAdvanceBreakdown, getBookingBalanceBreakdown } from '@/lib/walk-in-ota-helpers';
import {
  ConciergeBell,
  Search,
  CheckCircle2,
  LogOut,
  BedDouble,
  User,
  CreditCard,
  KeyRound,
  RefreshCw,
  Printer,
  QrCode,
  Sparkles,
  X,
  Plus,
  AlertCircle,
  Radio,
  UserCheck,
  UserPlus,
  ShieldCheck,
  Phone,
  Zap,
  Banknote,
  Calendar,
  CalendarCheck,
  Clock,
  Receipt,
  ExternalLink,
  ArrowRightLeft,
  CalendarPlus,
} from 'lucide-react';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { useAdminLanguage } from '@/i18n/admin/AdminLanguageContext';

export default function FrontDeskPage() {
  const { t, formatCurrency, formatDate, translateStatus, isTelugu } = useAdminLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [rooms, setRooms] = useState<PhysicalRoom[]>([]);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [maintenanceTickets, setMaintenanceTickets] = useState<MaintenanceTicket[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Modals state
  const [checkInModalBooking, setCheckInModalBooking] = useState<Booking | null>(null);
  const [checkOutModalBooking, setCheckOutModalBooking] = useState<Booking | null>(null);
  const [grcModalBooking, setGrcModalBooking] = useState<Booking | null>(null);
  const [invoiceModalBooking, setInvoiceModalBooking] = useState<Booking | null>(null);
  const [folioModalBooking, setFolioModalBooking] = useState<Booking | null>(null);
  const [changeRoomModalBooking, setChangeRoomModalBooking] = useState<Booking | null>(null);
  const [extendStayModalBooking, setExtendStayModalBooking] = useState<Booking | null>(null);
  const [activeCashShiftOpen, setActiveCashShiftOpen] = useState<boolean | null>(null);
  const [checkOutSuccessRef, setCheckOutSuccessRef] = useState<string | null>(null);
  const [lastCheckedOutBooking, setLastCheckedOutBooking] = useState<Booking | null>(null);

  // Hardware RFID Bridge monitoring
  const [rfidOnline, setRfidOnline] = useState<boolean>(true);
  const [isCheckingRfid, setIsCheckingRfid] = useState(false);

  const handleRecheckRfid = useCallback(async (manual = false) => {
    setIsCheckingRfid(true);
    try {
      const res = await checkBridgeHealth();
      setRfidOnline(res.isOnline);
      if (manual) playChimeSound(res.isOnline);
    } catch {
      setRfidOnline(false);
    } finally {
      setIsCheckingRfid(false);
    }
  }, []);

  useEffect(() => {
    handleRecheckRfid(false);
    const interval = setInterval(() => handleRecheckRfid(false), 20000);
    return () => clearInterval(interval);
  }, [handleRecheckRfid]);

  // Live Walk-In Reception Queue
  interface WalkInItem extends Booking {
    pickup_code?: string;
  }
  const [walkInQueue, setWalkInQueue] = useState<WalkInItem[]>([]);
  const [cleanRoomsList, setCleanRoomsList] = useState<PhysicalRoom[]>([]);
  const [selectedWalkInRooms, setSelectedWalkInRooms] = useState<Record<string, string>>({});
  const [isEncodingWalkIn, setIsEncodingWalkIn] = useState<string | null>(null);
  const [walkInAlert, setWalkInAlert] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [showStandeeModal, setShowStandeeModal] = useState(false);

  // Fetch authoritative state from backend repository
  const fetchLiveState = useCallback(async () => {
    try {
      const data = await adminOperations.fetchFullState();
      if (data.success) {
        setBookings(data.bookings || []);
        setRooms(data.rooms || []);
        if (data.categories) setCategories(data.categories);
        if (data.payments) setPayments(data.payments);
        setMaintenanceTickets(Array.isArray(data.maintenanceTickets) ? data.maintenanceTickets : []);
        if (data.cashBalance !== undefined) {
          setActiveCashShiftOpen(Boolean(data.cashBalance?.activeShift));
        }
      }
    } catch {
      // Ignored
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchWalkInQueue = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/walk-ins/queue', {
        headers: getAdminHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        const q: WalkInItem[] = data.queue || [];
        setWalkInQueue(q);
        setCleanRoomsList(data.clean_rooms || []);

        setSelectedWalkInRooms((prev) => {
          const updated = { ...prev };
          q.forEach((item) => {
            if (!updated[item.booking_reference] && data.clean_rooms?.length > 0) {
              const match = data.clean_rooms.find((r: PhysicalRoom) => r.category_id === item.category_id);
              updated[item.booking_reference] = match ? match.room_number : data.clean_rooms[0].room_number;
            }
          });
          return updated;
        });
      }
    } catch {
      // Ignored
    }
  }, []);

  useEffect(() => {
    fetchLiveState();
    fetchWalkInQueue();
  }, [fetchLiveState, fetchWalkInQueue]);

  // Real-time synchronization subscription
  const { isConnected, status } = useRealtimeSync({
    onRefresh: () => {
      fetchLiveState();
      fetchWalkInQueue();
    },
  });

  const handleAssignAndEncodeWalkIn = async (booking: WalkInItem) => {
    const roomNumber = selectedWalkInRooms[booking.booking_reference];
    if (!roomNumber) {
      setWalkInAlert({ message: 'Please select a clean room number for this walk-in guest.', type: 'error' });
      return;
    }

    setIsEncodingWalkIn(booking.booking_reference);
    setWalkInAlert(null);

    try {
      const res = await fetch('/api/admin/walk-ins/assign-and-encode', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          bookingReference: booking.booking_reference,
          roomNumber,
          staffName: 'Front Desk Receptionist',
          markPaymentCollected: booking.payment_status === 'pay_at_hotel',
        }),
      });

      const data = await res.json();
      if (data.success) {
        playChimeSound(true);
        setWalkInAlert({
          message: 'Keycard issued for ' + booking.guest_name + '! Room ' + roomNumber + ' is checked in and ready.',
          type: 'success',
        });
        await fetchLiveState();
        await fetchWalkInQueue();
      } else {
        setWalkInAlert({ message: data.error || 'Failed to encode card and assign room.', type: 'error' });
      }
    } catch (err: unknown) {
      setWalkInAlert({ message: err instanceof Error ? err.message : 'Error processing keycard', type: 'error' });
    } finally {
      setIsEncodingWalkIn(null);
    }
  };

  // Re-encode / Duplicate RFID Card for In-House Guest
  const handleDuplicateKeycard = async (roomNumber: string, guestName: string) => {
    try {
      await issuePhysicalKeycard({
        roomNumber,
        guestName,
        staffUser: 'Front Desk',
      });
      playChimeSound(true);
      setWalkInAlert({
        type: 'success',
        message: `Duplicate RFID keycard for Room ${roomNumber} (${guestName}) programmed successfully.`,
      });
    } catch (err: any) {
      setWalkInAlert({
        type: 'error',
        message: err?.message || 'Be-Tech hardware bridge could not encode duplicate card.',
      });
    }
  };

  // IST Date String for Daily Metrics
  const todayStr = useMemo(() => {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  }, []);

  // Filter lists based on search
  const pendingArrivals = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return bookings.filter(
      (b) =>
        (b.status === 'confirmed' || b.status === 'pending' || b.status === 'partially_checked_in') &&
        (b.guest_name.toLowerCase().includes(q) ||
          b.booking_reference.toLowerCase().includes(q) ||
          b.guest_phone.includes(searchQuery) ||
          (b.assigned_room_number && b.assigned_room_number.includes(searchQuery)) ||
          (b.assigned_room_numbers && b.assigned_room_numbers.some((r) => r.includes(searchQuery))) ||
          (b.id_proof_number && b.id_proof_number.toLowerCase().includes(q)) ||
          (b.category_name && b.category_name.toLowerCase().includes(q)))
    );
  }, [bookings, searchQuery]);

  const activeStays = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return bookings.filter(
      (b) =>
        (b.status === 'checked_in' || b.status === 'partially_checked_in' || b.status === 'partially_checked_out') &&
        (b.guest_name.toLowerCase().includes(q) ||
          b.booking_reference.toLowerCase().includes(q) ||
          (b.assigned_room_number && b.assigned_room_number.includes(searchQuery)) ||
          (b.assigned_room_numbers && b.assigned_room_numbers.some((r) => r.includes(searchQuery))) ||
          b.guest_phone.includes(searchQuery))
    );
  }, [bookings, searchQuery]);

  const pendingSettlements = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return bookings
      .filter((b) => {
        if (b.status !== 'checked_out') return false;
        const bal = getBookingBalanceBreakdown(b);
        if (bal.balanceDue <= 0) return false;
        if (bal.isPrepaidOta && Number(b.additional_charges_amount || 0) <= 0) return false;
        return (
          !q ||
          b.guest_name.toLowerCase().includes(q) ||
          b.booking_reference.toLowerCase().includes(q) ||
          (b.assigned_room_number && b.assigned_room_number.includes(searchQuery)) ||
          (b.assigned_room_numbers && b.assigned_room_numbers.some((r) => r.includes(searchQuery))) ||
          b.guest_phone.includes(searchQuery)
        );
      })
      .sort((a, b) => {
        const tA = new Date(a.checked_out_at || a.check_out_date).getTime();
        const tB = new Date(b.checked_out_at || b.check_out_date).getTime();
        return tB - tA;
      });
  }, [bookings, searchQuery]);

  // Operational metrics
  const todayArrivalsCount = useMemo(() => {
    return bookings.filter(
      (b) =>
        (b.status === 'confirmed' || b.status === 'pending' || b.status === 'partially_checked_in') &&
        (b.check_in_date === todayStr || b.check_in_date <= todayStr)
    ).length;
  }, [bookings, todayStr]);

  const todayDeparturesCount = useMemo(() => {
    return bookings.filter(
      (b) =>
        (b.status === 'checked_in' || b.status === 'partially_checked_in' || b.status === 'partially_checked_out') &&
        b.check_out_date === todayStr
    ).length;
  }, [bookings, todayStr]);

  const availableCleanRooms = useMemo(() => {
    return rooms.filter(
      (r) =>
        getEffectiveRoomStateForDate(r, {
          bookings,
          maintenanceTickets,
          dateKey: todayStr,
        }).isWalkInSellable
    );
  }, [rooms, bookings, maintenanceTickets, todayStr]);

  const reservedTodayRoomsCount = useMemo(() => {
    return rooms.filter(
      (r) =>
        getEffectiveRoomStateForDate(r, {
          bookings,
          maintenanceTickets,
          dateKey: todayStr,
        }).effectiveStatus === 'reserved'
    ).length;
  }, [rooms, bookings, maintenanceTickets, todayStr]);

  const todayCollections = useMemo(() => {
    return payments
      .filter((p) => {
        const pDate = p.paid_at ? p.paid_at.slice(0, 10) : '';
        return pDate === todayStr && p.status === 'successful';
      })
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  }, [payments, todayStr]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full min-w-0">
      {/* Top Welcome & Telemetry Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6D9C5]/80">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-[10px] uppercase tracking-[0.2em] font-semibold text-[#8D672F]">
              Front Office Operations
            </span>
            <span
              className={`text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
                isConnected ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              <Radio className="w-2.5 h-2.5" />
              {isConnected ? 'Live Sync Active' : `Sync: ${status}`}
            </span>
            <span
              className={`text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
                rfidOnline ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              <KeyRound className="w-2.5 h-2.5" />
              {rfidOnline ? 'RFID Bridge: 8989 Online' : 'RFID Bridge: Offline'}
            </span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] flex items-center gap-2.5">
            <ConciergeBell className="w-6 h-6 text-[#8D672F]" />
            <span>{isTelugu ? 'ఫ్రంట్ డెస్క్ & రిసెప్షన్' : 'Front Desk & Reception'}</span>
          </h1>
          <p className="text-xs text-[#786A5B] mt-0.5">
            {t(
              'frontDesk.subtitle',
              'Guest arrivals, active in-house stays, keycard allocation, and departure settlements.'
            )}
          </p>
        </div>

        {/* Action Buttons & Search */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <Link
            href="/admin/walk-in"
            className="px-4 py-2.5 rounded-xl bg-[#2A1D13] hover:bg-black text-[#EAD8B8] text-xs font-semibold transition-all flex items-center justify-center gap-1.5 shadow-xs cursor-pointer shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5 text-[#D8AD56]" />
            <span>{isTelugu ? '+ వాక్-ఇన్ చెక్-ఇన్' : '+ Walk-In Check-In'}</span>
          </Link>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#786A5B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isTelugu ? 'అతిథి, ఫోన్, రూమ్ శోధించండి...' : 'Search guest, phone, room, or ref...'}
              className="w-full text-xs font-medium pl-9 pr-3 py-2.5 rounded-xl border border-[#E6D9C5] bg-white text-[#2A1D13] focus:border-[#8D672F] focus:outline-none shadow-xs placeholder-[#A39587]"
            />
          </div>
        </div>
      </div>

      {/* LUXURY KPI TELEMETRY STRIP */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="p-4 rounded-2xl bg-white border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">
              {isTelugu ? 'నేటి రాకడలు' : 'Expected Arrivals'}
            </span>
            <span className="font-serif text-2xl font-bold text-[#2A1D13] mt-1 block">
              {todayArrivalsCount}
            </span>
            <span className="text-[10px] text-[#8D672F] font-medium">
              {pendingArrivals.length} {isTelugu ? 'పెండింగ్' : 'pending check-in'}
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center">
            <CalendarCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">
              {isTelugu ? 'ఇన్-హౌస్ గదులు' : 'In-House Stays'}
            </span>
            <span className="font-serif text-2xl font-bold text-[#2A1D13] mt-1 block">
              {activeStays.length}
            </span>
            <span className="text-[10px] text-emerald-700 font-medium">
              {isTelugu ? 'ప్రస్తుతం ఆక్యుపైడ్' : 'Active occupied'}
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/60 flex items-center justify-center">
            <BedDouble className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">
              {isTelugu ? 'నేటి నిష్క్రమణలు' : 'Departures Due'}
            </span>
            <span className="font-serif text-2xl font-bold text-[#2A1D13] mt-1 block">
              {todayDeparturesCount}
            </span>
            <span className="text-[10px] text-amber-700 font-medium">
              {isTelugu ? '11:00 AM వరకు' : 'By 11:00 AM standard'}
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200/60 flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">
              {isTelugu ? 'సిద్ధమైన గదులు' : 'Clean & Ready'}
            </span>
            <span className="font-serif text-2xl font-bold text-[#2A1D13] mt-1 block">
              {availableCleanRooms.length}
            </span>
            <span className="text-[10px] text-[#786A5B] font-medium">
              {reservedTodayRoomsCount > 0
                ? `${reservedTodayRoomsCount} reserved today • ${rooms.length} total`
                : `${rooms.length} ${isTelugu ? 'మొత్తం గదులు' : 'total rooms'}`}
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] hover:border-[#8D672F]/50 transition-all flex items-center justify-between col-span-2 sm:col-span-1">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">
              {isTelugu ? 'నేటి వసూళ్లు' : "Today's Collections"}
            </span>
            <span className="font-serif text-2xl font-bold text-[#2A1D13] mt-1 block">
              ₹{todayCollections.toLocaleString('en-IN')}
            </span>
            <span className="text-[10px] text-emerald-700 font-medium">
              {isTelugu ? 'కౌంటర్ + యూపీఐ' : 'Counter cash + UPI'}
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/60 flex items-center justify-center">
            <Banknote className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Checkout Success Banner with Instant Print Invoice Shortcut */}
      {checkOutSuccessRef && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>
              Stay <strong>{checkOutSuccessRef}</strong> successfully checked out and settled. Room released for housekeeping turnover.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {lastCheckedOutBooking && (
              <button
                type="button"
                onClick={() => setInvoiceModalBooking(lastCheckedOutBooking)}
                className="px-3 py-1 rounded-lg bg-[#2A1D13] hover:bg-black text-[#FAF6EE] font-medium text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Printer className="w-3.5 h-3.5 text-[#B18A4A]" />
                <span>{isTelugu ? 'ఇన్‌వాయిస్ ప్రింట్' : 'Print GST Invoice'}</span>
              </button>
            )}
            <button
              onClick={() => setCheckOutSuccessRef(null)}
              className="text-emerald-800 font-semibold hover:underline px-2"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Walk-In Alert Banner */}
      {walkInAlert && (
        <div
          className={
            'p-4 rounded-xl text-xs flex items-center justify-between shadow-xs ' +
            (walkInAlert.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800')
          }
        >
          <div className="flex items-center gap-2">
            {walkInAlert.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{walkInAlert.message}</span>
          </div>
          <button onClick={() => setWalkInAlert(null)} className="font-bold hover:underline px-2 cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* REFINED RECEPTION WALK-IN QUEUE PANEL */}
      <div className="bg-[#FAF8F5] rounded-2xl border border-[#E6D9C5]/80 p-5 shadow-[0_4px_20px_rgba(33,24,15,0.02)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E6D9C5]/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white text-[#8D672F] border border-[#E6D9C5] flex items-center justify-center font-bold shadow-xs">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-lg font-bold text-[#2A1D13] tracking-wide">
                  Reception QR Walk-In Queue
                </h2>
                {walkInQueue.length > 0 ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 animate-pulse">
                    {walkInQueue.length} Guests Waiting
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    Counter Ready
                  </span>
                )}
              </div>
              <p className="text-xs text-[#786A5B]">
                Live customer queue from front desk QR scans. Allocate room and encode keycards.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowStandeeModal(true)}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#FAF6EE] border border-[#E6D9C5] text-[#8D672F] text-xs font-semibold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Desk Standee QR</span>
            </button>
            <a
              href="/admin/walk-in"
              className="px-3 py-2 rounded-xl bg-white hover:bg-[#FAF6EE] border border-[#E6D9C5] text-[#786A5B] hover:text-[#2A1D13] text-xs font-medium flex items-center gap-1 transition-all"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#8D672F]" />
              <span>Walk-In Desk</span>
            </a>
          </div>
        </div>

        {/* Queue Items List */}
        {walkInQueue.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#786A5B] flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#8D672F]" />
            <span>Reception counter is clear. Self-service walk-in arrivals appear here automatically.</span>
          </div>
        ) : (
          <div className="grid gap-3 pt-4 sm:grid-cols-2">
            {walkInQueue.map((item) => {
              const currentSelectedRoom = selectedWalkInRooms[item.booking_reference] || '';
              const isPaid = item.payment_status === 'successful';
              const isEncoding = isEncodingWalkIn === item.booking_reference;

              return (
                <div
                  key={item.id}
                  className="rounded-xl bg-white/95 text-[#241912] p-4 border border-[#D8AD56] shadow-md flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-black px-2 py-0.5 rounded-md bg-[#382216] text-[#D8AD56]">
                            {item.pickup_code || item.booking_reference.slice(-7)}
                          </span>
                          <span className="font-serif font-bold text-base text-[#241912]">
                            {item.guest_name}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#786B61] mt-0.5">
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-[#D8AD56]" />
                            <span>{item.guest_phone}</span>
                          </span>{' '}
                          &bull; {item.category_name}
                        </p>
                      </div>

                      <span
                        className={
                          'text-[10px] font-bold px-2.5 py-1 rounded-full ' +
                          (isPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')
                        }
                      >
                        {isPaid ? `PAID ₹${item.total_amount}` : `COLLECT CASH ₹${item.total_amount}`}
                      </span>
                    </div>

                    {/* Room Selector */}
                    <div className="p-2.5 rounded-lg bg-[#FAF7F2] border border-[#EFE3D6] space-y-1">
                      <label className="text-[10px] font-bold text-[#786B61] uppercase tracking-wider block">
                        Select Physical Clean Room:
                      </label>
                      <LuxurySelect
                        size="sm"
                        variant="admin"
                        value={currentSelectedRoom}
                        placeholder={cleanRoomsList.length === 0 ? 'No clean rooms available' : 'Select clean room...'}
                        onChange={(val) =>
                          setSelectedWalkInRooms((prev) => ({
                            ...prev,
                            [item.booking_reference]: String(val),
                          }))
                        }
                        options={cleanRoomsList.map((r) => ({
                          value: r.room_number,
                          label: `Room ${r.room_number} • Floor ${r.floor_number} • ${r.category_name || 'Standard'} (Clean)`,
                        }))}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {/* 1-Click Encode & Issue CTA */}
                    <button
                      type="button"
                      disabled={isEncoding || !currentSelectedRoom}
                      onClick={() => handleAssignAndEncodeWalkIn(item)}
                      className="w-full py-2 px-3 rounded-lg bg-[#382216] hover:bg-[#25150F] text-[#D8AD56] text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      {isEncoding ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#D8AD56]" />
                          <span>Programming Be-Tech Keycard...</span>
                        </>
                      ) : (
                        <>
                          <KeyRound className="w-3.5 h-3.5 text-[#D8AD56]" />
                          <span>
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1">
                                <Zap className="w-3.5 h-3.5 text-[#D8AD56]" />
                                <span>1-Click Encode & Issue Room {currentSelectedRoom || ''}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <Banknote className="w-3.5 h-3.5 text-[#D8AD56]" />
                                <span>Collect ₹{item.total_amount} & Issue Room {currentSelectedRoom || ''}</span>
                              </span>
                            )}
                          </span>
                        </>
                      )}
                    </button>

                    <Link
                      href={`/admin/walk-in?${new URLSearchParams({
                        ...(item.guest_name ? { guestName: item.guest_name } : {}),
                        ...(item.guest_phone ? { guestPhone: item.guest_phone } : {}),
                        ...(item.guest_email ? { guestEmail: item.guest_email } : {}),
                        ...(item.category_id ? { categoryId: item.category_id } : {}),
                        ...(currentSelectedRoom ? { room: currentSelectedRoom } : {}),
                      }).toString()}`}
                      className="w-full py-1.5 px-3 rounded-lg bg-[#FAF7F2] hover:bg-[#EFE3D6] border border-[#D8AD56]/40 text-[#382216] text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[#D8AD56]" />
                      <span>Statutory Registration &amp; Tariff Form</span>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Two Main Workstations: Expected Arrivals (Left) & In-House Stays (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        {/* Left Column: Arrivals / Check-In Queue */}
        <div className="bg-white rounded-2xl border border-[#D8AD56]/30 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#EFE3D6]">
            <div>
              <h2 className="font-serif text-lg font-bold text-[#241912] flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1565C0]" />
                <span>
                  {isTelugu ? 'రావలసిన అతిథులు' : 'Expected Arrivals'} ({pendingArrivals.length})
                </span>
              </h2>
              <p className="text-xs text-[#786B61]">Awaiting guest arrival, statutory ID check, and key handover</p>
            </div>
            <span className="text-[11px] font-semibold text-[#2E7D32] bg-[#E8F5E9] px-2.5 py-1 rounded-full">
              {availableCleanRooms.length} {isTelugu ? 'సిద్ధమైన గదులు' : 'Clean Rooms Ready'}
            </span>
          </div>

          {pendingArrivals.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#786B61] bg-[#FAF7F2] rounded-xl border border-dashed border-[#EFE3D6]">
              No expected arrivals matching current query.
            </div>
          ) : (
            <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
              {pendingArrivals.map((b) => (
                <div
                  key={b.id}
                  className="p-4 rounded-xl border border-[#EFE3D6] hover:border-[#D8AD56] transition-all bg-[#FAF7F2]/50 space-y-2.5 shadow-2xs"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="font-serif font-bold text-sm text-[#241912] block">
                        {b.guest_name}
                      </span>
                      <span className="text-[10px] font-mono text-[#786B61] flex items-center gap-1.5 mt-0.5">
                        <span>{b.booking_reference}</span>
                        <span>&bull;</span>
                        <a
                          href={`tel:${b.guest_phone}`}
                          className="text-[#1565C0] hover:underline flex items-center gap-0.5"
                        >
                          <Phone className="w-2.5 h-2.5" />
                          <span>{b.guest_phone}</span>
                        </a>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {b.assigned_room_numbers && b.assigned_room_numbers.length > 1 && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#FAF6EE] text-[#8D672F] border border-[#D8AD56]/40">
                          Rooms #{b.assigned_room_numbers.join(', #')}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E3F2FD] text-[#1565C0]">
                        {b.category_name}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-[#786B61] py-1 border-y border-[#EFE3D6]">
                    <div>
                      Dates: <strong>{b.check_in_date} to {b.check_out_date}</strong>
                    </div>
                    <div>
                      Pay Status:{' '}
                      <strong
                        className={
                          b.payment_status === 'successful'
                            ? 'text-[#2E7D32]'
                            : 'text-[#E65100]'
                        }
                      >
                        {b.payment_status}
                      </strong>
                    </div>
                  </div>

                  {/* HIGHLIGHTED GOVERNMENT ID BADGE */}
                  {b.id_proof_number ? (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-xs shadow-2xs">
                      <span className="inline-flex items-center gap-1 font-extrabold uppercase text-[9px] bg-amber-200 text-amber-950 px-1.5 py-0.5 rounded">
                        <ShieldCheck className="w-3 h-3 text-amber-800" />
                        {b.id_proof_type?.replace(/_/g, ' ').toUpperCase() || 'GOVT ID'}
                      </span>
                      <span className="font-mono font-black text-xs text-[#21180F] tracking-wider">
                        {b.id_proof_number}
                      </span>
                      <span className="text-[9px] text-amber-800 font-semibold bg-white/70 px-1.5 py-0.5 rounded">
                        Verify Physical Document
                      </span>
                    </div>
                  ) : (
                    <div className="text-[10px] text-rose-600 font-bold flex items-center gap-1 px-1">
                      <AlertCircle className="w-3 h-3 text-rose-500" />
                      <span>ID Verification Pending (Aadhaar / Passport required at desk)</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <span className="font-bold text-xs text-[#241912]">
                      ₹ {b.total_amount.toLocaleString('en-IN')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {/* Print GRC Button */}
                      <button
                        type="button"
                        onClick={() => setGrcModalBooking(b)}
                        className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                        title={isTelugu ? 'GRC రిజిస్ట్రేషన్ స్లిప్ ప్రింట్ చేయండి' : 'Print Guest Registration Slip (GRC)'}
                      >
                        <Printer className="w-3.5 h-3.5 text-gray-600" />
                        <span>GRC</span>
                      </button>

                      {/* Check In CTA */}
                      <button
                        type="button"
                        onClick={() => setCheckInModalBooking(b)}
                        className="px-3.5 py-1.5 rounded-lg bg-[#43001F] hover:bg-[#2E0015] text-white text-xs font-bold transition-colors flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <ConciergeBell className="w-3.5 h-3.5" />
                        <span>{isTelugu ? 'గెస్ట్ చెక్-ఇన్' : 'Check In Guest'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: In-House Stays / Checkout Queue */}
        <div className="bg-white rounded-2xl border border-[#D8AD56]/30 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#EFE3D6]">
            <div>
              <h2 className="font-serif text-lg font-bold text-[#241912] flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2E7D32]" />
                <span>
                  {isTelugu ? 'ఇన్-హౌస్ బసలు' : 'In-House Active Stays'} ({activeStays.length})
                </span>
              </h2>
              <p className="text-xs text-[#786B61]">Currently occupied rooms, incidentals, and pending checkouts</p>
            </div>
          </div>

          {activeStays.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#786B61] bg-[#FAF7F2] rounded-xl border border-dashed border-[#EFE3D6]">
              No active in-house guests at this time.
            </div>
          ) : (
            <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
              {activeStays.map((b) => {
                const pendingBalance = Math.max(0, b.total_amount - (b.paid_amount || 0));
                const isDepartingToday = b.check_out_date === todayStr;

                return (
                  <div
                    key={b.id}
                    className="p-4 rounded-xl border border-[#EFE3D6] hover:border-[#D8AD56] transition-all bg-white shadow-xs space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#382216] text-[#D8AD56] font-bold text-sm tracking-wide">
                          {b.assigned_room_numbers && b.assigned_room_numbers.length > 1
                            ? `Rooms #${b.assigned_room_numbers.join(', #')}`
                            : `Room ${b.assigned_room_number || 'N/A'}`}
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-serif font-bold text-sm text-[#241912]">
                              {b.guest_name}
                            </span>
                            {b.status === 'partially_checked_in' && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800">
                                Part In-House
                              </span>
                            )}
                            {b.status === 'partially_checked_out' && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                                Part Departure
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-[#786B61] block">
                            Stayed since {b.check_in_date} &bull; Depart: <strong>{b.check_out_date}</strong>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isDepartingToday && (
                          <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300">
                            Departing Today
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E8F5E9] text-[#2E7D32]">
                          OCCUPIED
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs py-1 border-y border-[#EFE3D6]">
                      <span>
                        Folio Total: <strong>₹ {b.total_amount.toLocaleString('en-IN')}</strong>
                      </span>
                      <span>
                        Balance:{' '}
                        <strong className={pendingBalance > 0 ? 'text-red-600 font-bold' : 'text-green-700 font-bold'}>
                          {pendingBalance > 0 ? `₹ ${pendingBalance.toLocaleString('en-IN')} Due` : 'Fully Settled'}
                        </strong>
                      </span>
                    </div>

                    {/* Operational Action Buttons Bar */}
                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                      {/* GRC Print */}
                      <button
                        type="button"
                        onClick={() => setGrcModalBooking(b)}
                        className="px-2 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                        title={isTelugu ? 'GRC రిజిస్ట్రేషన్ స్లిప్ ప్రింట్ చేయండి' : 'Print Guest Registration Card (GRC)'}
                      >
                        <Printer className="w-3.5 h-3.5 text-gray-600" />
                        <span>GRC</span>
                      </button>

                      {/* Folio & Charges */}
                      <button
                        type="button"
                        onClick={() => setFolioModalBooking(b)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#EFE3D6] border border-[#D8AD56]/40 text-[#382216] text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                        title={isTelugu ? 'ఫోలియో & అదనపు ఛార్జీలు' : 'Manage Folio & Incidentals'}
                      >
                        <Receipt className="w-3.5 h-3.5 text-[#D8AD56]" />
                        <span>{isTelugu ? 'ఫోలియో' : 'Folio'}</span>
                      </button>

                      {/* Change Room (Relocate) */}
                      <button
                        type="button"
                        onClick={() => setChangeRoomModalBooking(b)}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer shadow-xs"
                        title={isTelugu ? 'గది మార్పిడి (AC లేదా సాంకేతిక సమస్యల వల్ల)' : 'Change / Relocate Room (AC or Technical Issues)'}
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5 text-sky-700" />
                        <span>{isTelugu ? 'గది మార్పు' : 'Change Room'}</span>
                      </button>

                      {/* Extend Stay */}
                      <button
                        type="button"
                        onClick={() => setExtendStayModalBooking(b)}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer shadow-xs"
                        title={isTelugu ? 'బసను పొడిగించండి' : 'Extend Guest Stay'}
                      >
                        <CalendarPlus className="w-3.5 h-3.5 text-amber-700" />
                        <span>{isTelugu ? 'పొడిగించు' : 'Extend Stay'}</span>
                      </button>

                      {/* Duplicate Keycard */}
                      {b.assigned_room_number && (
                        <button
                          type="button"
                          onClick={() => handleDuplicateKeycard(b.assigned_room_number!, b.guest_name)}
                          className="px-2 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                          title={isTelugu ? 'డూప్లికేట్ కీకార్డు ఎన్‌కోడ్ చేయండి' : 'Encode / Duplicate Room Keycard'}
                        >
                          <KeyRound className="w-3.5 h-3.5 text-amber-700" />
                          <span>{isTelugu ? 'కీకార్డు' : 'Keycard'}</span>
                        </button>
                      )}

                      {/* Collect Pending Balance */}
                      {pendingBalance > 0 && (
                        <button
                          type="button"
                          onClick={() => setFolioModalBooking(b)}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                        >
                          <Banknote className="w-3.5 h-3.5 text-emerald-700" />
                          <span>{isTelugu ? `వసూలు ₹${pendingBalance}` : `Collect ₹${pendingBalance}`}</span>
                        </button>
                      )}

                      {/* Checkout & Settle */}
                      <button
                        type="button"
                        onClick={() => setCheckOutModalBooking(b)}
                        className="px-3 py-1.5 rounded-lg bg-[#382216] hover:bg-[#25150F] text-[#EFE3D6] text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-xs cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5 text-[#D8AD56]" />
                        <span>{isTelugu ? 'చెక్-అవుట్' : 'Checkout & Settle'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Pending Departure Settlements (Checked-out stays with remaining due balance) */}
      {pendingSettlements.length > 0 && (
        <div className="bg-amber-50/70 rounded-2xl border border-amber-300 p-4 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-amber-200">
            <div>
              <h2 className="font-serif text-lg font-bold text-[#241912] flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-600" />
                <span>
                  {isTelugu ? 'పెండింగ్ చెక్-అవుట్ సెటిల్‌మెంట్స్' : 'Pending Departure Settlements'} ({pendingSettlements.length})
                </span>
              </h2>
              <p className="text-xs text-amber-900/80">
                Checked-out guests with edited or deferred settlement balances remaining due
              </p>
            </div>
            <Link
              href="/admin/payments"
              className="text-xs font-bold text-[#8D672F] hover:underline flex items-center gap-1"
            >
              <span>Open Payments Ledger</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingSettlements.map((b) => {
              const bal = getBookingAdvanceBreakdown(b, payments);
              return (
                <div
                  key={b.id}
                  className="p-4 rounded-xl bg-white border border-amber-200 shadow-2xs flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-serif font-bold text-sm text-[#241912] truncate">
                          {b.guest_name}
                        </span>
                        <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-[#FAF7F2] border border-[#E6D9C5] text-[#8D672F]">
                          {b.booking_reference}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#786B61] mt-0.5">
                        {b.assigned_room_numbers && b.assigned_room_numbers.length > 1
                          ? `Rooms #${b.assigned_room_numbers.join(', #')}`
                          : `Room #${b.assigned_room_number || b.room_number || 'Stay'}`}{' '}
                        &bull; Checked out {b.checked_out_at ? new Date(b.checked_out_at).toLocaleDateString('en-IN') : b.check_out_date}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                      Due ₹{bal.balanceDue.toLocaleString('en-IN')}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFE3D6] text-xs">
                    <div className="text-[11px] text-[#5C4A3A]">
                      Total: <strong>₹{bal.total.toLocaleString('en-IN')}</strong> &bull; Advance:{' '}
                      <strong className="text-amber-800">₹{bal.advancePaid.toLocaleString('en-IN')}</strong> &bull; Paid:{' '}
                      <strong className="text-emerald-700">₹{bal.paid.toLocaleString('en-IN')}</strong>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInvoiceModalBooking(b)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E6D9C5] bg-white hover:bg-[#FAF7F2] text-[#382216] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Invoice</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFolioModalBooking(b)}
                        className="px-3 py-1.5 rounded-lg bg-[#382216] hover:bg-[#25150F] text-[#D8AD56] text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        <span>Settle ₹{bal.balanceDue.toLocaleString('en-IN')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CHECK-IN MODAL */}
      <CheckInModal
        booking={checkInModalBooking}
        rooms={rooms}
        allBookings={bookings}
        maintenanceTickets={maintenanceTickets}
        activeCashShiftOpen={activeCashShiftOpen}
        staffActorName="Front Desk Receptionist"
        showStatutoryDetails={true}
        showPrintGrcToggle={true}
        defaultPrintGrc={true}
        isTelugu={isTelugu}
        onClose={() => setCheckInModalBooking(null)}
        onSuccess={async ({ completedBooking, roomNumbers, rfidEncoded, printGrc }) => {
          setWalkInAlert({
            type: 'success',
            message: `Guest ${completedBooking.guest_name} checked in to Room${
              roomNumbers.length > 1 ? `s #${roomNumbers.join(', #')}` : ` ${roomNumbers[0]}`
            }.${rfidEncoded ? ' RFID Keycard(s) activated.' : ''}`,
          });
          setCheckInModalBooking(null);
          if (printGrc) {
            setGrcModalBooking(completedBooking);
          }
          await fetchLiveState();
          await fetchWalkInQueue();
        }}
      />

      {/* CHECK-OUT & SETTLEMENT MODAL */}
      <CheckOutModal
        booking={checkOutModalBooking}
        staffActorName="Front Desk Receptionist"
        onClose={() => setCheckOutModalBooking(null)}
        onSuccess={async ({ departedBooking, roomNumbers }) => {
          const remaining = Math.max(
            0,
            Math.round(((departedBooking.total_amount || 0) - (departedBooking.paid_amount || 0)) * 100) / 100
          );
          setCheckOutSuccessRef(departedBooking.booking_reference);
          setLastCheckedOutBooking(departedBooking);
          setWalkInAlert({
            type: 'success',
            message:
              remaining > 0
                ? `Stay ${departedBooking.booking_reference} checked out (${
                    roomNumbers.length > 1 ? `Rooms #${roomNumbers.join(', #')}` : `Room #${roomNumbers[0] || 'Room'}`
                  }). ₹${remaining.toLocaleString('en-IN')} balance remains pending for collection.`
                : `Stay ${departedBooking.booking_reference} checked out (${
                    roomNumbers.length > 1 ? `Rooms #${roomNumbers.join(', #')}` : `Room #${roomNumbers[0] || 'Room'}`
                  }). Room marked Vacant Dirty & keycard deactivated.`,
          });
          setCheckOutModalBooking(null);
          await fetchLiveState();
          await fetchWalkInQueue();
        }}
      />

      {/* PRINT GRC REGISTRATION MODAL */}
      <PrintGrcModal
        isOpen={!!grcModalBooking}
        onClose={() => setGrcModalBooking(null)}
        booking={grcModalBooking}
      />

      {/* PRINT GST TAX INVOICE MODAL */}
      <PrintGstInvoiceModal
        isOpen={!!invoiceModalBooking}
        onClose={() => setInvoiceModalBooking(null)}
        booking={invoiceModalBooking}
      />

      {/* GUEST FOLIO & INCIDENTALS MODAL */}
      <GuestFolioModal
        isOpen={!!folioModalBooking}
        onClose={() => setFolioModalBooking(null)}
        booking={folioModalBooking}
        onOpenPrintInvoice={(b) => {
          setInvoiceModalBooking(b);
        }}
        onBookingUpdated={async () => {
          await fetchLiveState();
        }}
      />

      {/* RECEPTION STANDEE QR MODAL */}
      <ReceptionStandeeModal
        isOpen={showStandeeModal}
        onClose={() => setShowStandeeModal(false)}
      />

      {/* GUEST ROOM CHANGE & RELOCATION MODAL */}
      <ChangeRoomModal
        isOpen={!!changeRoomModalBooking}
        onClose={() => setChangeRoomModalBooking(null)}
        booking={changeRoomModalBooking}
        rooms={rooms}
        maintenanceTickets={maintenanceTickets}
        onRoomChanged={async () => {
          await fetchLiveState();
        }}
      />

      {/* EXTEND GUEST STAY MODAL */}
      <ExtendStayModal
        isOpen={!!extendStayModalBooking}
        onClose={() => setExtendStayModalBooking(null)}
        booking={extendStayModalBooking}
        rooms={rooms}
        onStayExtended={async () => {
          await fetchLiveState();
        }}
      />
    </div>
  );
}
