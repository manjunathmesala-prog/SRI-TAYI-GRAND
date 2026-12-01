'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  Globe,
  User,
  CheckCircle2,
  AlertCircle,
  FileText,
  Clock,
  IndianRupee,
  BedDouble,
  Eye,
  UserCheck,
  ShieldCheck,
} from 'lucide-react';
import { adminOperations } from '@/lib/realtime-client';
import { getAdminHeaders } from '@/lib/auth-storage';
import type { Booking, Guest, OtaPaymentResponsibility, OtaPlatformConfig } from '@/types';

interface RoomTypeOption {
  id: string;
  name: string;
  basePriceInr: number;
  maxOccupancy: number;
}

interface DateAvailableRoom {
  id: string;
  roomNumber: string;
  floorNumber: number;
  status: string;
  housekeepingStatus: string;
}

interface RecordOtaBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (res: Booking) => void;
  onInspectExisting?: (existing: Booking) => void;
  defaultRoomTypeId?: string;
  defaultCheckInDate?: string;
  defaultCheckOutDate?: string;
}

const FALLBACK_OTA_CHANNELS: OtaPlatformConfig[] = [
  { id: 'makemytrip', name: 'MakeMyTrip', badge: 'MMT', color: '#E41D2E', bg: '#FDF2F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'goibibo', name: 'Goibibo', badge: 'Goibibo', color: '#EC5B24', bg: '#FFF5F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'booking_com', name: 'Booking.com', badge: 'Booking.com', color: '#003580', bg: '#F0F4FA', isEnabled: true, mode: 'manual_voucher' },
  { id: 'agoda', name: 'Agoda', badge: 'Agoda', color: '#10B981', bg: '#F0FDF4', isEnabled: true, mode: 'manual_voucher' },
  { id: 'airbnb', name: 'Airbnb', badge: 'Airbnb', color: '#FF5A5F', bg: '#FFF1F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'expedia', name: 'Expedia', badge: 'Expedia', color: '#D97706', bg: '#FFFBEB', isEnabled: true, mode: 'manual_voucher' },
  { id: 'other_ota', name: 'Other OTA / Travel Agent', badge: 'OTA', color: '#7C3AED', bg: '#F5F3FF', isEnabled: true, mode: 'manual_voucher' },
];

function createOtaIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ota-${crypto.randomUUID()}`;
  }
  return `ota-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function RecordOtaBookingModal({
  isOpen,
  onClose,
  onSuccess,
  onInspectExisting,
  defaultRoomTypeId,
  defaultCheckInDate,
  defaultCheckOutDate,
}: RecordOtaBookingModalProps) {
  // Section A: OTA Platform
  const [platforms, setPlatforms] = useState<OtaPlatformConfig[]>(FALLBACK_OTA_CHANNELS);
  const [selectedPlatform, setSelectedPlatform] = useState('makemytrip');
  const [customPlatformName, setCustomPlatformName] = useState('');

  // Section B: Voucher Details
  const [otaVoucherId, setOtaVoucherId] = useState('');
  const [externalConfirmationNo, setExternalConfirmationNo] = useState('');
  const [otaBookingDate, setOtaBookingDate] = useState('');
  const [duplicateBooking, setDuplicateBooking] = useState<Booking | null>(null);
  const [checkingVoucher, setCheckingVoucher] = useState(false);

  // Section C: Guest Details
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [numAdults, setNumAdults] = useState(2);
  const [numChildren, setNumChildren] = useState(0);
  const [guestRemarks, setGuestRemarks] = useState('');
  const [specialRequests, setSpecialRequests] = useState('');
  const [matchedGuests, setMatchedGuests] = useState<Guest[]>([]);
  const [confirmedGuestId, setConfirmedGuestId] = useState<string | undefined>(undefined);

  // Section D: Stay Details
  const [roomTypeId, setRoomTypeId] = useState(defaultRoomTypeId || '');
  const [roomsCount, setRoomsCount] = useState(1);
  const [assignedRoomNumber, setAssignedRoomNumber] = useState('');
  const [roomPreference, setRoomPreference] = useState('');
  const [checkInDate, setCheckInDate] = useState(
    defaultCheckInDate || new Date().toISOString().split('T')[0]
  );
  const [checkOutDate, setCheckOutDate] = useState(
    defaultCheckOutDate || new Date(Date.now() + 86400000).toISOString().split('T')[0]
  );
  const [instantCheckIn, setInstantCheckIn] = useState(false);

  // Section E: Payment Responsibility & Actual Voucher Amount
  const [paymentResponsibility, setPaymentResponsibility] =
    useState<OtaPaymentResponsibility>('prepaid_by_ota');
  const [otaPaymentReference, setOtaPaymentReference] = useState('');
  const [grossAmountInput, setGrossAmountInput] = useState<string>('');
  const [currency, setCurrency] = useState('INR');
  const [hasExplicitTax, setHasExplicitTax] = useState(false);
  const [taxAmountInput, setTaxAmountInput] = useState<string>('');

  // Dynamic Inventory & Submission States
  const [roomTypes, setRoomTypes] = useState<RoomTypeOption[]>([]);
  const [availableCount, setAvailableCount] = useState<number | null>(null);
  const [totalCategoryRooms, setTotalCategoryRooms] = useState<number>(0);
  const [dateAvailableRooms, setDateAvailableRooms] = useState<DateAvailableRoom[]>([]);
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createOtaIdempotencyKey());

  // Reset form & generate fresh idempotency key when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setDuplicateBooking(null);
    setIdempotencyKey(createOtaIdempotencyKey());

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    Promise.all([
      adminOperations.fetchFullState(),
      fetch('/api/admin/reservations/ota', { headers: getAdminHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([pmsData, otaMeta]) => {
        if (pmsData?.categories) {
          const mappedCats: RoomTypeOption[] = pmsData.categories.map((c: any) => ({
            id: c.id,
            name: c.name,
            basePriceInr: c.base_price_per_night || 0,
            maxOccupancy: c.max_permitted_occupancy || c.max_occupancy || 4,
          }));
          setRoomTypes(mappedCats);
          if (!roomTypeId && mappedCats.length > 0) {
            setRoomTypeId(mappedCats[0].id);
          }
        }
        if (otaMeta?.platforms && Array.isArray(otaMeta.platforms)) {
          const enabled = otaMeta.platforms.filter((p: OtaPlatformConfig) => p.isEnabled);
          if (enabled.length > 0) {
            setPlatforms(enabled);
            if (!enabled.some((p: OtaPlatformConfig) => p.id === selectedPlatform)) {
              setSelectedPlatform(enabled[0].id);
            }
          }
        }
      })
      .catch((err) => console.warn('Failed to initialize OTA modal:', err));

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Compute stay nights cleanly
  const numNights = useMemo(() => {
    try {
      const d1 = new Date(`${checkInDate}T00:00:00Z`);
      const d2 = new Date(`${checkOutDate}T00:00:00Z`);
      if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d2 <= d1) return 0;
      return Math.round((d2.getTime() - d1.getTime()) / 86400000);
    } catch {
      return 0;
    }
  }, [checkInDate, checkOutDate]);

  // Live Date-Range Availability & Date-Filtered Physical Room Fetch
  const refreshAvailability = useCallback(async () => {
    if (!isOpen || !roomTypeId || !checkInDate || !checkOutDate || checkOutDate <= checkInDate) {
      setAvailableCount(null);
      setDateAvailableRooms([]);
      return;
    }
    try {
      setCheckingAvail(true);
      const url = `/api/admin/reservations/ota?checkAvailability=1&categoryId=${encodeURIComponent(
        roomTypeId
      )}&checkIn=${encodeURIComponent(checkInDate)}&checkOut=${encodeURIComponent(
        checkOutDate
      )}&roomsCount=${roomsCount}`;
      const res = await fetch(url, { headers: getAdminHeaders() });
      const data = await res.json();
      if (res.ok && data.success) {
        setAvailableCount(data.availableCount);
        setTotalCategoryRooms(data.totalRooms || 0);
        setDateAvailableRooms(data.availablePhysicalRooms || []);
        if (
          assignedRoomNumber &&
          !(data.availablePhysicalRooms || []).some((r: DateAvailableRoom) => r.roomNumber === assignedRoomNumber)
        ) {
          setAssignedRoomNumber('');
        }
      }
    } catch {
      // Backend still enforces availability atomically on submit
    } finally {
      setCheckingAvail(false);
    }
  }, [isOpen, roomTypeId, checkInDate, checkOutDate, roomsCount, assignedRoomNumber]);

  useEffect(() => {
    refreshAvailability();
  }, [refreshAvailability]);

  // Scoped Duplicate Voucher Check per OTA Platform
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = otaVoucherId.trim();
    if (!trimmed || trimmed.length < 3) {
      setDuplicateBooking(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setCheckingVoucher(true);
        const url = `/api/admin/reservations/ota?validateVoucher=1&platform=${encodeURIComponent(
          selectedPlatform
        )}&voucherId=${encodeURIComponent(trimmed)}`;
        const res = await fetch(url, { headers: getAdminHeaders() });
        const data = await res.json();
        if (res.ok && data.success && data.isDuplicate && data.existingReservation) {
          setDuplicateBooking(data.existingReservation);
        } else {
          setDuplicateBooking(null);
        }
      } catch {
        setDuplicateBooking(null);
      } finally {
        setCheckingVoucher(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [isOpen, selectedPlatform, otaVoucherId]);

  // Guest Directory Matching by Phone
  useEffect(() => {
    if (!isOpen) return;
    const digits = guestPhone.replace(/\D/g, '');
    if (digits.length < 8) {
      setMatchedGuests([]);
      setConfirmedGuestId(undefined);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/admin/reservations/ota?lookupPhone=${encodeURIComponent(guestPhone)}`,
          { headers: getAdminHeaders() }
        );
        const data = await res.json();
        if (res.ok && data.success) {
          setMatchedGuests(data.guests || []);
        }
      } catch {}
    }, 300);
    return () => clearTimeout(timer);
  }, [isOpen, guestPhone]);

  const grossAmount = Number(grossAmountInput) || 0;
  const parsedTaxAmount = hasExplicitTax ? Number(taxAmountInput) || 0 : 0;
  const activeChannelMeta =
    platforms.find((c) => c.id === selectedPlatform) || FALLBACK_OTA_CHANNELS[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (duplicateBooking) {
      setError(
        `Voucher '${otaVoucherId.trim()}' already exists on ${activeChannelMeta.name} (Booking #${duplicateBooking.booking_reference}).`
      );
      return;
    }
    if (!otaVoucherId.trim()) {
      setError('Please enter the OTA Booking Reference / Voucher ID.');
      return;
    }
    if (!guestName.trim()) {
      setError('Please enter the guest full name.');
      return;
    }
    if (!guestPhone.trim() || guestPhone.replace(/\D/g, '').length < 6) {
      setError('Please enter a valid guest mobile number.');
      return;
    }
    if (numNights <= 0) {
      setError('Check-out date must be strictly after check-in date.');
      return;
    }
    if (!roomTypeId) {
      setError('Please select a room category.');
      return;
    }
    if (availableCount !== null && availableCount < roomsCount) {
      setError(
        `Only ${availableCount} room(s) available in selected category for ${checkInDate} to ${checkOutDate}.`
      );
      return;
    }
    if (grossAmount <= 0) {
      setError('Please enter the actual booking amount from the OTA voucher.');
      return;
    }
    if (hasExplicitTax && (parsedTaxAmount < 0 || parsedTaxAmount > grossAmount)) {
      setError('Tax amount must be between ₹0 and the total voucher booking amount.');
      return;
    }

    const channelName =
      selectedPlatform === 'other_ota' && customPlatformName.trim()
        ? customPlatformName.trim()
        : activeChannelMeta.name;

    setIsLoading(true);
    try {
      const res = await fetch('/api/admin/reservations/ota', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'create_ota_booking',
          otaPlatform: selectedPlatform,
          otaPlatformName: channelName,
          otaVoucherId: otaVoucherId.trim(),
          externalConfirmationNo: externalConfirmationNo.trim() || undefined,
          otaBookingDate: otaBookingDate || undefined,
          categoryId: roomTypeId,
          roomsCount,
          assignedRoomNumber: roomsCount === 1 && assignedRoomNumber ? assignedRoomNumber : undefined,
          roomPreference: roomPreference.trim() || undefined,
          checkInDate,
          checkOutDate,
          adultsCount: numAdults,
          childrenCount: numChildren,
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim(),
          guestEmail: guestEmail.trim() || undefined,
          matchedGuestId: confirmedGuestId,
          guestRemarks: guestRemarks.trim() || undefined,
          specialRequests: specialRequests.trim() || undefined,
          paymentResponsibility,
          otaPaymentReference: otaPaymentReference.trim() || undefined,
          currency,
          grossVoucherAmount: grossAmount,
          taxAmount: hasExplicitTax ? parsedTaxAmount : undefined,
          taxSupplied: hasExplicitTax,
          instantCheckIn,
          idempotencyKey,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        if (data.duplicateVoucher && data.existingReservation) {
          setDuplicateBooking(data.existingReservation);
        }
        throw new Error(data.error || 'Failed to save OTA booking.');
      }

      // Reset inputs only after verified database commit
      setOtaVoucherId('');
      setExternalConfirmationNo('');
      setGuestName('');
      setGuestPhone('');
      setGuestEmail('');
      setGuestRemarks('');
      setSpecialRequests('');
      setOtaPaymentReference('');
      setGrossAmountInput('');
      setTaxAmountInput('');
      setHasExplicitTax(false);
      setAssignedRoomNumber('');
      setConfirmedGuestId(undefined);
      setInstantCheckIn(false);

      onSuccess(data.reservation);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Network error recording OTA booking.');
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm overflow-y-auto"
    >
      <div className="relative w-full max-w-3xl bg-[#FAF6EE] rounded-3xl shadow-2xl border border-[#E8DFD1] overflow-hidden my-6">
        {/* Header */}
        <div className="px-5 py-4 sm:px-6 bg-[#21180F] text-[#FAF6EE] flex items-center justify-between border-b border-[#3D2E20]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#B18A4A]/20 border border-[#B18A4A]/40 flex items-center justify-center text-[#B18A4A]">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-serif font-bold tracking-wide">
                Record OTA Booking (Manual Voucher Entry)
              </h2>
              <p className="text-[11px] text-[#C4B5A5]">
                Enter MakeMyTrip, Goibibo, Booking.com, or Agoda voucher details. Inventory blocks automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#C4B5A5] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Simplified 5-Section Form */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {/* SECTION A: OTA PLATFORM */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[#33271D] mb-2">
              1. OTA Platform <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {platforms.map((ch) => {
                const isSelected = selectedPlatform === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setSelectedPlatform(ch.id)}
                    style={{
                      borderColor: isSelected ? ch.color : '#E8DFD1',
                      backgroundColor: isSelected ? ch.bg : '#FFFFFF',
                    }}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition-all cursor-pointer ${
                      isSelected ? 'shadow-sm ring-1' : 'hover:bg-white/80 text-[#5C4A3A]'
                    }`}
                  >
                    <span className="truncate" style={{ color: isSelected ? ch.color : '#33271D' }}>
                      {ch.name}
                    </span>
                    <span
                      style={{ color: ch.color, borderColor: ch.color }}
                      className="text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ml-1"
                    >
                      {ch.badge}
                    </span>
                  </button>
                );
              })}
            </div>

            {selectedPlatform === 'other_ota' && (
              <div className="mt-2.5">
                <input
                  type="text"
                  placeholder="Enter Travel Agent or OTA Name (e.g. EaseMyTrip, Yatra, ClearTrip)"
                  value={customPlatformName}
                  onChange={(e) => setCustomPlatformName(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>
            )}
          </div>

          {/* SECTION B: VOUCHER DETAILS */}
          <div className="bg-white p-4 rounded-2xl border border-[#E8DFD1] space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-[#33271D] flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#8D672F]" />
                <span>2. Voucher Details</span>
              </span>
              {checkingVoucher && <span className="text-[10px] text-[#8D672F] font-normal">Checking duplicates...</span>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  OTA Booking / Voucher ID <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder={`e.g. ${activeChannelMeta.badge}-8942109`}
                  value={otaVoucherId}
                  onChange={(e) => setOtaVoucherId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] font-mono font-semibold focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  External Confirmation No. (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. PIN / Alt Confirmation ID"
                  value={externalConfirmationNo}
                  onChange={(e) => setExternalConfirmationNo(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] font-mono focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  OTA Booking Date (Optional)
                </label>
                <input
                  type="date"
                  value={otaBookingDate}
                  onChange={(e) => setOtaBookingDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>
            </div>

            {/* Duplicate Voucher Alert & Inspection Panel */}
            {duplicateBooking && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5 text-amber-900">
                    <AlertCircle className="w-4 h-4 text-amber-700" />
                    Duplicate Voucher Found on {activeChannelMeta.name}
                  </span>
                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-amber-200/80 text-[10px]">
                    {duplicateBooking.booking_reference}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-amber-900">
                  <div>
                    <span className="block text-[10px] opacity-75">Guest</span>
                    <span className="font-semibold">{duplicateBooking.guest_name}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] opacity-75">Mobile</span>
                    <span className="font-mono">{duplicateBooking.guest_phone}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] opacity-75">Stay Dates</span>
                    <span>{duplicateBooking.check_in_date} → {duplicateBooking.check_out_date}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] opacity-75">Allocation</span>
                    <span>
                      {duplicateBooking.assigned_room_number
                        ? `Room #${duplicateBooking.assigned_room_number}`
                        : `${duplicateBooking.category_name} (${duplicateBooking.rooms_count || 1} room)`}
                    </span>
                  </div>
                </div>
                {onInspectExisting && (
                  <button
                    type="button"
                    onClick={() => {
                      onInspectExisting(duplicateBooking);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#21180F] text-[#FAF6EE] text-[11px] font-semibold hover:bg-black cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#B18A4A]" />
                    <span>Inspect Existing Reservation</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* SECTION C: GUEST DETAILS */}
          <div className="bg-white p-4 rounded-2xl border border-[#E8DFD1] space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#33271D] flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-[#8D672F]" />
              <span>3. Guest Details</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Guest Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Rajesh Vardhan"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Mobile Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  placeholder="+91 98765 43210"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] font-mono focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  placeholder="guest@example.com"
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>
            </div>

            {/* Guest Directory Match Suggestions */}
            {matchedGuests.length > 0 && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1.5">
                <div className="text-[11px] font-bold text-emerald-900 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Matching Guest Found in Guest Directory (Click to confirm & avoid duplicates):</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {matchedGuests.slice(0, 3).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setConfirmedGuestId(g.id);
                        setGuestName(g.full_name);
                        setGuestPhone(g.phone);
                        if (g.email) setGuestEmail(g.email);
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-all ${
                        confirmedGuestId === g.id
                          ? 'bg-emerald-700 text-white border-emerald-800'
                          : 'bg-white text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                      }`}
                    >
                      <span>{g.full_name} ({g.phone}) — {g.total_stays || 1} stay(s)</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">Adults</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={numAdults}
                  onChange={(e) => setNumAdults(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">Children</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={numChildren}
                  onChange={(e) => setNumChildren(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Guest Remarks / Special Requests (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Early arrival, extra pillows, ground floor preference"
                  value={specialRequests}
                  onChange={(e) => setSpecialRequests(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white"
                />
              </div>
            </div>
          </div>

          {/* SECTION D: STAY DETAILS */}
          <div className="bg-white p-4 rounded-2xl border border-[#E8DFD1] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#33271D] flex items-center gap-1.5">
                <BedDouble className="w-3.5 h-3.5 text-[#8D672F]" />
                <span>4. Stay & Room Inventory</span>
              </h3>
              {availableCount !== null && (
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                    availableCount >= roomsCount
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {checkingAvail
                    ? 'Checking availability...'
                    : `${availableCount} of ${totalCategoryRooms} room(s) available for dates`}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Check-In Date <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={checkInDate}
                  onChange={(e) => setCheckInDate(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] text-[#33271D]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Check-Out Date <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={checkOutDate}
                  onChange={(e) => setCheckOutDate(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] text-[#33271D]"
                />
                <span className={`text-[10px] font-semibold ${numNights > 0 ? 'text-[#B18A4A]' : 'text-rose-600'}`}>
                  {numNights > 0 ? `${numNights} Night${numNights > 1 ? 's' : ''} stay` : 'Invalid date range'}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Room Category <span className="text-red-500">*</span>
                </label>
                <select
                  value={roomTypeId}
                  onChange={(e) => {
                    setRoomTypeId(e.target.value);
                    setAssignedRoomNumber('');
                  }}
                  required
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white text-[#33271D] font-semibold"
                >
                  {roomTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Number of Rooms <span className="text-red-500">*</span>
                </label>
                <select
                  value={roomsCount}
                  onChange={(e) => {
                    const next = Math.max(1, Number(e.target.value) || 1);
                    setRoomsCount(next);
                    if (next > 1) setAssignedRoomNumber('');
                  }}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white text-[#33271D] font-semibold"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} Room{n > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Physical Room Assignment (Optional — can assign later at check-in)
                </label>
                <select
                  value={assignedRoomNumber}
                  onChange={(e) => setAssignedRoomNumber(e.target.value)}
                  disabled={roomsCount > 1}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white text-[#33271D] disabled:bg-stone-100"
                >
                  <option value="">
                    {roomsCount > 1
                      ? `Category Hold (${roomsCount} Rooms — Assign at Check-In)`
                      : 'Assign Physical Room Later at Check-In (Recommended)'}
                  </option>
                  {dateAvailableRooms.map((pr) => (
                    <option key={pr.id} value={pr.roomNumber}>
                      Room #{pr.roomNumber} (Floor {pr.floorNumber}) — Available for Dates
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Room Preference / Assignment Note (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Quiet corner room, adjacent rooms for family"
                  value={roomPreference}
                  onChange={(e) => setRoomPreference(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D5C7B5] bg-white"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl bg-[#FAF6EE] border border-[#E8DFD1]">
              <input
                type="checkbox"
                checked={instantCheckIn}
                onChange={(e) => setInstantCheckIn(e.target.checked)}
                className="w-4 h-4 rounded text-[#8D672F] focus:ring-[#8D672F]"
              />
              <span className="text-xs font-semibold text-[#33271D]">
                Guest is already at Front Desk (Perform Instant Check-In now)
              </span>
            </label>
          </div>

          {/* SECTION E: PAYMENT RESPONSIBILITY & ACTUAL VOUCHER AMOUNT */}
          <div className="p-4 rounded-2xl bg-[#F4EDE0] border border-[#E0D2C0] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#33271D] flex items-center gap-1.5">
                <IndianRupee className="w-3.5 h-3.5 text-[#8D672F]" />
                <span>5. Payment Responsibility & Voucher Amount</span>
              </h3>
              <span className="text-[10px] text-[#786A5B] font-medium">
                Commission is handled separately in Accounts Reconciliation
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label
                className={`p-3 rounded-xl border text-xs cursor-pointer flex items-start gap-2.5 transition-all ${
                  paymentResponsibility === 'prepaid_by_ota'
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-950 ring-1 ring-emerald-300'
                    : 'bg-white border-[#D5C7B5] text-[#5C4A3A]'
                }`}
              >
                <input
                  type="radio"
                  name="paymentResponsibility"
                  checked={paymentResponsibility === 'prepaid_by_ota'}
                  onChange={() => setPaymentResponsibility('prepaid_by_ota')}
                  className="mt-0.5 text-emerald-600"
                />
                <div>
                  <div className="font-bold flex items-center gap-1.5">
                    <span>PREPAID BY OTA</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-200 text-emerald-900 font-extrabold">
                      DO NOT COLLECT AGAIN
                    </span>
                  </div>
                  <p className="text-[10px] opacity-85 mt-0.5">
                    Guest already paid {activeChannelMeta.name}. No cash entry is created at reception; OTA settlement stays pending until bank statement verification.
                  </p>
                </div>
              </label>

              <label
                className={`p-3 rounded-xl border text-xs cursor-pointer flex items-start gap-2.5 transition-all ${
                  paymentResponsibility === 'pay_at_hotel'
                    ? 'bg-amber-50 border-amber-500 text-amber-950 ring-1 ring-amber-300'
                    : 'bg-white border-[#D5C7B5] text-[#5C4A3A]'
                }`}
              >
                <input
                  type="radio"
                  name="paymentResponsibility"
                  checked={paymentResponsibility === 'pay_at_hotel'}
                  onChange={() => setPaymentResponsibility('pay_at_hotel')}
                  className="mt-0.5 text-amber-600"
                />
                <div>
                  <div className="font-bold flex items-center gap-1.5">
                    <span>PAY AT HOTEL</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-extrabold">
                      COLLECT FROM GUEST
                    </span>
                  </div>
                  <p className="text-[10px] opacity-85 mt-0.5">
                    Guest will pay Sri Tayi Grand at check-in or checkout via Cash / UPI / Card through the reception folio.
                  </p>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Actual Voucher Amount ({currency}) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  step="0.01"
                  placeholder="Exact total shown on OTA voucher"
                  value={grossAmountInput}
                  onChange={(e) => setGrossAmountInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] font-mono font-bold focus:outline-none focus:ring-1 focus:ring-[#B18A4A]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] font-semibold"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5C4A3A] mb-1">
                  {paymentResponsibility === 'prepaid_by_ota'
                    ? 'OTA Payment / Collection Ref (Optional)'
                    : 'Voucher Remarks (Optional)'}
                </label>
                <input
                  type="text"
                  placeholder={
                    paymentResponsibility === 'prepaid_by_ota'
                      ? 'e.g. VCC / OTA Txn ID'
                      : 'e.g. Collect balance on arrival'
                  }
                  value={paymentResponsibility === 'prepaid_by_ota' ? otaPaymentReference : guestRemarks}
                  onChange={(e) =>
                    paymentResponsibility === 'prepaid_by_ota'
                      ? setOtaPaymentReference(e.target.value)
                      : setGuestRemarks(e.target.value)
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#D5C7B5] bg-white text-[#33271D] font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#5C4A3A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasExplicitTax}
                  onChange={(e) => {
                    setHasExplicitTax(e.target.checked);
                    if (!e.target.checked) setTaxAmountInput('');
                  }}
                  className="rounded text-[#8D672F]"
                />
                <span>Voucher explicitly provides a tax breakdown (leave unchecked if not shown)</span>
              </label>

              {hasExplicitTax && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#5C4A3A] font-semibold">Supplied Tax (₹):</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={taxAmountInput}
                    onChange={(e) => setTaxAmountInput(e.target.value)}
                    className="w-28 px-2.5 py-1 text-xs rounded-lg border border-[#D5C7B5] bg-white font-mono font-semibold"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-[#E8DFD1] flex items-center justify-between">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="px-4 py-2 text-xs font-semibold text-[#786A5B] hover:text-[#33271D] transition-colors cursor-pointer"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                isLoading ||
                Boolean(duplicateBooking) ||
                (availableCount !== null && availableCount < roomsCount)
              }
              className="px-6 py-2.5 rounded-xl bg-[#21180F] hover:bg-black text-[#FAF6EE] text-xs font-bold uppercase tracking-wider shadow-lg flex items-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Clock className="w-4 h-4 animate-spin text-[#B18A4A]" />
                  <span>Saving OTA Booking...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#B18A4A]" />
                  <span>Save OTA Booking</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default RecordOtaBookingModal;
