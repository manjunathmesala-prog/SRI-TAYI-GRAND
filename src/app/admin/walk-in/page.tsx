'use client';
import QRCode from 'qrcode';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  UserPlus,
  BedDouble,
  Calendar,
  CreditCard,
  Banknote,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Printer,
  ShieldCheck,
  Building,
  User,
  Phone,
  Mail,
  MapPin,
  Clock,
  ArrowRight,
  RefreshCw,
  Zap,
  QrCode,
  KeyRound,
  X,
  Sparkles,
  Check,
  Wifi,
  Copy,
  Radio,
  Lock,
  Unlock,
  Ban,
  Globe,
} from 'lucide-react';
import { ReceptionStandeeModal } from '@/components/admin/ReceptionStandeeModal';
import { OtaBookingFields } from '@/components/admin/OtaBookingFields';
import { InlineModalError } from '@/components/admin/InlineModalError';
import LuxuryDateRangePicker from '@/components/anantha/LuxuryDateRangePicker';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import {
  Booking,
  MaintenanceTicket,
  OtaPaymentResponsibility,
  OtaPlatformConfig,
  PhysicalRoom,
  RoomCategory,
  RFIDCard,
  PricingMode,
} from '@/types';
import {
  DEFAULT_WALKIN_OTA_PLATFORMS,
  computeGstBreakdown,
  buildCounterPaymentReference,
  fetchConfiguredOtaPlatforms,
  validateOtaVoucherDuplicate,
} from '@/lib/walk-in-ota-helpers';
import {
  issuePhysicalKeycard,
  checkBridgeHealth,
  readPhysicalCard,
  checkoutPhysicalCard,
  playChimeSound,
} from '@/lib/rfid/bridge-client';
import { useRealtimeSync, adminOperations, getAdminHeaders, handleExpiredStaffSession } from '@/lib/realtime-client';
import { useAdminLanguage } from '@/i18n/admin/AdminLanguageContext';
import { normalizeCategoryId } from '@/lib/pricing';
import { getISTTodayKey } from '@/lib/date-ist';
import { detectSuspiciousDiscountReason, getRoomBlockReason, isRoomCleanAndAvailable } from '@/lib/room-availability';

const isCategoryMatch = (roomCatId?: string | null, targetCatId?: string | null) => {
  if (!roomCatId || !targetCatId) return false;
  if (roomCatId === targetCatId) return true;
  return normalizeCategoryId(roomCatId) === normalizeCategoryId(targetCatId);
};

interface AdditionalServiceItem {
  id: string;
  name: string;
  priceInr: number;
}

export interface WalkInSelectedRoom {
  roomId: string;
  roomNumber: string;
  categoryId: string;
  categoryName: string;
  basePrice: number;
  customRate?: number;
  floorNumber?: number;
}

const DEFAULT_ADDITIONAL_SERVICES: AdditionalServiceItem[] = [
  { id: 'srv-breakfast', name: 'Traditional Temple Breakfast', priceInr: 250 },
  { id: 'srv-pickup', name: 'Kadiri Railway / Bus Station Pickup', priceInr: 300 },
  { id: 'srv-extra-linen', name: 'Extra Mineral Water & Fresh Linen Set', priceInr: 150 },
];

export default function SriTayiWalkInPage() {
  const { t, formatCurrency, formatDate, translateStatus, isTelugu } = useAdminLanguage();
  const todayStr = getISTTodayKey();
  const tomorrow = new Date(`${todayStr}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split('T')[0];

  // Data sources
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [physicalRooms, setPhysicalRooms] = useState<PhysicalRoom[]>([]);
  const [allBookings, setAllBookings] = useState<Booking[]>([]);
  const [maintenanceTickets, setMaintenanceTickets] = useState<MaintenanceTicket[]>([]);
  const [services] = useState<AdditionalServiceItem[]>(DEFAULT_ADDITIONAL_SERVICES);
  const [loadingInitial, setLoadingInitial] = useState(true);

  // Form states
  const [checkInDate, setCheckInDate] = useState(todayStr);
  const [checkOutDate, setCheckOutDate] = useState(tomorrowStr);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedRoomNumber, setSelectedRoomNumber] = useState<string>('');
  const [selectedRooms, setSelectedRooms] = useState<WalkInSelectedRoom[]>([]);
  const [multiRoomMode, setMultiRoomMode] = useState<boolean>(false);
  const [numAdults, setNumAdults] = useState<number>(2);
  const [numChildren, setNumChildren] = useState<number>(0);

  // Guest details
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [guestIdProofType, setGuestIdProofType] = useState<string>('Aadhaar Card');
  const [guestIdProofNumber, setGuestIdProofNumber] = useState('');
  const [guestAddress, setGuestAddress] = useState('');
  const [guestCity, setGuestCity] = useState('Kadiri');
  const [nationality, setNationality] = useState<'Indian' | 'Foreigner'>('Indian');
  const [purposeOfVisit, setPurposeOfVisit] = useState('Pilgrimage / Temple Darshan');

  // Rate & discounts
  const [customRate, setCustomRate] = useState<string>('');
  const [discountInr, setDiscountInr] = useState<string>('');
  const [discountReason, setDiscountReason] = useState<string>('');
  const [confirmFullDiscount, setConfirmFullDiscount] = useState<boolean>(false);
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [pricingMode, setPricingMode] = useState<PricingMode>('gst_exclusive');

  // Channel & OTA Mode State
  const [channelMode, setChannelMode] = useState<'direct' | 'ota'>('direct');
  const [otaPlatforms, setOtaPlatforms] = useState<OtaPlatformConfig[]>(DEFAULT_WALKIN_OTA_PLATFORMS);
  const [selectedOtaPlatform, setSelectedOtaPlatform] = useState<string>('booking_com');
  const [customOtaPlatformName, setCustomOtaPlatformName] = useState<string>('');
  const [otaVoucherId, setOtaVoucherId] = useState<string>('');
  const [checkingOtaVoucher, setCheckingOtaVoucher] = useState<boolean>(false);
  const [duplicateOtaBooking, setDuplicateOtaBooking] = useState<Booking | null>(null);
  const [otaTotalAmount, setOtaTotalAmount] = useState<string>('');
  const [otaPaymentResponsibility, setOtaPaymentResponsibility] =
    useState<OtaPaymentResponsibility>('prepaid_by_ota');
  const [otaPaymentReference, setOtaPaymentReference] = useState<string>('');

  // Future advance unassigned category-hold option
  const [assignRoomLater, setAssignRoomLater] = useState<boolean>(false);
  const [unassignedRoomsCount, setUnassignedRoomsCount] = useState<number>(1);
  const [activeCashShiftOpen, setActiveCashShiftOpen] = useState<boolean | null>(null);
  const prevIsFutureRef = useRef<boolean>(false);
  const prefillAppliedRef = useRef<boolean>(false);
  const keepPreselectedRoomRef = useRef<boolean>(false);
  const guestNameInputRef = useRef<HTMLInputElement | null>(null);
  const guestPhoneInputRef = useRef<HTMLInputElement | null>(null);
  const guestIdInputRef = useRef<HTMLInputElement | null>(null);
  const errorAlertRef = useRef<HTMLDivElement | null>(null);

  // Payment & check-in
  const [instantCheckIn, setInstantCheckIn] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const [amountPaid, setAmountPaid] = useState<string>('');
  const [hasManualAmountPaid, setHasManualAmountPaid] = useState<boolean>(false);
  const [transactionRef, setTransactionRef] = useState('');
  const [frontDeskNotes, setFrontDeskNotes] = useState('');

  // Cash Tendered & Live Change State
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [hasManualCashTendered, setHasManualCashTendered] = useState<boolean>(false);

  // UPI QR & Verification State
  const [upiUtr, setUpiUtr] = useState<string>('');
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');
  const [showUpiQr, setShowUpiQr] = useState<boolean>(true);
  const [upiCopied, setUpiCopied] = useState<boolean>(false);
  const [upiConfirmed, setUpiConfirmed] = useState<boolean>(false);

  // Card POS Machine Details
  const [cardLast4, setCardLast4] = useState<string>('');
  const [cardAuthCode, setCardAuthCode] = useState<string>('');
  const [cardNetwork, setCardNetwork] = useState<string>('Visa');
  const [cardConfirmed, setCardConfirmed] = useState<boolean>(false);

  // Operational states
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdReservation, setCreatedReservation] = useState<Booking | null>(null);
  const [isStandeeModalOpen, setIsStandeeModalOpen] = useState(false);
  const [walkInQueue, setWalkInQueue] = useState<Booking[]>([]);
  const [selectedQueueItem, setSelectedQueueItem] = useState<Booking | null>(null);
  const [assignRoomNumber, setAssignRoomNumber] = useState('');
  const [assigningKey, setAssigningKey] = useState(false);

  // RFID Keycard Activation Post-Confirmation State
  const [rfidSelectedRoom, setRfidSelectedRoom] = useState('');
  const [rfidCardUid, setRfidCardUid] = useState('');
  const [rfidIsEncoding, setRfidIsEncoding] = useState(false);
  const [rfidBridgeOnline, setRfidBridgeOnline] = useState(false);
  const [rfidBridgeDetails, setRfidBridgeDetails] = useState<{ port?: number; readerType?: number; service?: string }>({});
  const [isRecheckingBridge, setIsRecheckingBridge] = useState(false);
  const [isReadingPhysicalCard, setIsReadingPhysicalCard] = useState(false);
  const [rfidSuccessMessage, setRfidSuccessMessage] = useState<string | null>(null);
  const [rfidErrorMessage, setRfidErrorMessage] = useState<string | null>(null);
  const [rfidActivatedCount, setRfidActivatedCount] = useState<number>(0);
  const [activeGuestCards, setActiveGuestCards] = useState<RFIDCard[]>([]);
  const [tapTestStatus, setTapTestStatus] = useState<{ cardUid: string; message: string; success: boolean } | null>(null);
  const [isTestingTap, setIsTestingTap] = useState(false);

  // Real-time synchronization
  useRealtimeSync({
    onEvent: (event) => {
      if (
        event.eventType === 'room_assigned' ||
        event.eventType === 'room_status_changed' ||
        event.eventType === 'housekeeping_updated' ||
        event.eventType === 'check_in' ||
        event.eventType === 'check_out' ||
        event.eventType === 'booking_created' ||
        event.eventType === 'booking_updated' ||
        event.eventType === 'ota_booking_created' ||
        event.eventType === 'ota_booking_updated' ||
        event.eventType === 'ota_settlement_updated'
      ) {
        fetchData();
        loadWalkInQueue();
      }
    },
  });

  // Check RFID Hardware Bridge health with auto-recovery and notifications
  const checkRfidStatus = useCallback(async (manual = false) => {
    if (manual) setIsRecheckingBridge(true);
    try {
      const res = await checkBridgeHealth();
      setRfidBridgeOnline(res.isOnline);
      if (res.isOnline) {
        setRfidBridgeDetails({ port: res.port, readerType: res.readerType, service: res.service });
        if (manual) {
          playChimeSound(true);
          setRfidSuccessMessage(`ðŸŸ¢ Be-Tech BIS 5.7 USB Card Encoder is ONLINE & READY (Port ${res.port || 1}, Type ${res.readerType || 4})`);
          setRfidErrorMessage(null);
        }
      } else {
        if (manual) {
          playChimeSound(false);
          setRfidErrorMessage(res.error || 'Be-Tech USB Reader not responding. Check that the USB cable is firmly connected.');
        }
      }
    } catch {
      setRfidBridgeOnline(false);
      if (manual) {
        playChimeSound(false);
        setRfidErrorMessage('Keycard bridge unreachable. Ensure the Be-Tech USB cable is plugged into this computer.');
      }
    } finally {
      if (manual) setIsRecheckingBridge(false);
    }
  }, []);

  useEffect(() => {
    checkRfidStatus();
    const interval = setInterval(checkRfidStatus, 15000);
    return () => clearInterval(interval);
  }, [checkRfidStatus]);

  // Load walk-in queue
  const loadWalkInQueue = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/walk-ins/queue', {
        headers: getAdminHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setWalkInQueue(data.queue || []);
      }
    } catch {}
  }, []);

  // Fetch all live data
  const fetchData = useCallback(async () => {
    try {
      setLoadingInitial(true);
      const res = await fetch('/api/admin/operations?action=get_full_state', {
        headers: getAdminHeaders(),
      });
      if (res.status === 401 || res.status === 403) {
        const authErr = await res.json().catch(() => ({}));
        const msg = String(authErr?.error || '');
        if (res.status === 401 || msg.toLowerCase().includes('valid staff session required')) {
          setError('Staff session expired. Redirecting to login...');
          handleExpiredStaffSession(true);
          return;
        }
        setError(msg || 'Unauthorized access to Walk-In Desk.');
        return;
      }
      const data = await res.json();
      if (data.success) {
        const cats: RoomCategory[] = data.categories || [];
        const rms: PhysicalRoom[] = data.rooms || [];
        const tickets: MaintenanceTicket[] = Array.isArray(data.maintenanceTickets) ? data.maintenanceTickets : [];
        setCategories(cats);
        setPhysicalRooms(rms);
        setMaintenanceTickets(tickets);
        if (Array.isArray(data.bookings)) {
          setAllBookings(data.bookings);
        }
        if (data.cashBalance !== undefined) {
          setActiveCashShiftOpen(Boolean(data.cashBalance?.activeShift));
        }

        if (cats.length > 0) {
          setSelectedCategoryId((prev) => {
            if (prev) return prev;
            const initialCat = cats[0].id;
            const availPhys = rms.filter(
              (pr) => isCategoryMatch(pr.category_id, initialCat) && isRoomCleanAndAvailable(pr, tickets)
            );
            if (availPhys.length > 0) {
              setSelectedRoomNumber(availPhys[0].room_number);
              setSelectedRooms([
                {
                  roomId: availPhys[0].id,
                  roomNumber: availPhys[0].room_number,
                  categoryId: initialCat,
                  categoryName: cats[0].name,
                  basePrice: cats[0].base_price_per_night || 2100,
                  floorNumber: availPhys[0].floor_number,
                },
              ]);
            }
            return initialCat;
          });
        }
      } else if (data?.error) {
        setError(data.error);
      }
    } catch {
      setError('Failed to load room inventory data.');
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    loadWalkInQueue();
    fetchConfiguredOtaPlatforms().then(setOtaPlatforms);
    const interval = setInterval(loadWalkInQueue, 8000);
    return () => clearInterval(interval);
  }, [fetchData, loadWalkInQueue]);

  // Apply deep-link query params (?channel=ota, ?room=, ?categoryId=, ?checkIn=, guest fields)
  useEffect(() => {
    if (prefillAppliedRef.current || categories.length === 0 || physicalRooms.length === 0) return;
    if (typeof window === 'undefined') return;
    prefillAppliedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const channelParam = params.get('channel');
    const checkInParam = params.get('checkIn');
    const checkOutParam = params.get('checkOut');
    const roomParam = params.get('room') || params.get('roomNumber');
    const catParam = params.get('categoryId');
    const guestNameParam = params.get('guestName');
    const guestPhoneParam = params.get('guestPhone');
    const guestEmailParam = params.get('guestEmail');

    if (channelParam === 'ota') setChannelMode('ota');
    if (guestNameParam) setGuestName(guestNameParam);
    if (guestPhoneParam) setGuestPhone(guestPhoneParam);
    if (guestEmailParam) setGuestEmail(guestEmailParam);

    const targetRoom = roomParam
      ? physicalRooms.find((pr) => pr.room_number === roomParam || pr.id === roomParam)
      : undefined;
    if (targetRoom) {
      keepPreselectedRoomRef.current = true;
      const matchedCat = categories.find((c) => isCategoryMatch(c.id, targetRoom.category_id));
      if (matchedCat) setSelectedCategoryId(matchedCat.id);
      setSelectedRoomNumber(targetRoom.room_number);
      setAssignRoomLater(false);
      setSelectedRooms([
        {
          roomId: targetRoom.id,
          roomNumber: targetRoom.room_number,
          categoryId: matchedCat?.id || targetRoom.category_id,
          categoryName: matchedCat?.name || targetRoom.category_name || 'Standard Room',
          basePrice: matchedCat?.base_price_per_night || 2100,
          floorNumber: targetRoom.floor_number,
        },
      ]);
    } else if (catParam) {
      const matchedCat = categories.find((c) => isCategoryMatch(c.id, catParam) || c.id === catParam);
      if (matchedCat) setSelectedCategoryId(matchedCat.id);
    }

    if (checkInParam && /^\d{4}-\d{2}-\d{2}$/.test(checkInParam)) {
      setCheckInDate(checkInParam);
      if (checkOutParam && /^\d{4}-\d{2}-\d{2}$/.test(checkOutParam) && checkOutParam > checkInParam) {
        setCheckOutDate(checkOutParam);
      } else {
        const nextD = new Date(`${checkInParam}T00:00:00Z`);
        nextD.setUTCDate(nextD.getUTCDate() + 1);
        setCheckOutDate(nextD.toISOString().split('T')[0]);
      }
      if (checkInParam > todayStr) {
        setInstantCheckIn(false);
        setAssignRoomLater(!targetRoom);
      }
    }
  }, [categories, physicalRooms, todayStr]);

  // Real-time OTA duplicate voucher check
  useEffect(() => {
    if (channelMode !== 'ota') {
      setDuplicateOtaBooking(null);
      setCheckingOtaVoucher(false);
      return;
    }
    const trimmed = otaVoucherId.trim();
    if (!trimmed || trimmed.length < 3) {
      setDuplicateOtaBooking(null);
      return;
    }
    const timer = setTimeout(async () => {
      setCheckingOtaVoucher(true);
      const res = await validateOtaVoucherDuplicate(selectedOtaPlatform, trimmed);
      setDuplicateOtaBooking(res.isDuplicate ? res.existingReservation : null);
      setCheckingOtaVoucher(false);
    }, 350);
    return () => clearTimeout(timer);
  }, [channelMode, selectedOtaPlatform, otaVoucherId]);

  const isFutureStay = Boolean(checkInDate && checkInDate > todayStr);

  // Auto-toggle check-in & optional room hold when moving between today & future stay dates
  useEffect(() => {
    if (isFutureStay && instantCheckIn) {
      setInstantCheckIn(false);
    }
    if (isFutureStay && !prevIsFutureRef.current) {
      if (keepPreselectedRoomRef.current) {
        keepPreselectedRoomRef.current = false;
      } else {
        setAssignRoomLater(true);
      }
    } else if (!isFutureStay && prevIsFutureRef.current) {
      setAssignRoomLater(false);
    }
    prevIsFutureRef.current = isFutureStay;
  }, [isFutureStay, instantCheckIn]);

  const effectiveAssignRoomLater = isFutureStay && assignRoomLater;
  const requiresCounterPayment = !(channelMode === 'ota' && otaPaymentResponsibility === 'prepaid_by_ota');

  // Helper: evaluate room availability for [checkInDate, checkOutDate] including maintenance tickets
  const getWalkInRoomAssessment = useCallback(
    (room: PhysicalRoom, requireClean = true) =>
      getRoomBlockReason(room, {
        maintenanceTickets,
        bookings: allBookings,
        checkInDate,
        checkOutDate,
        isFutureStay,
        requireClean,
      }),
    [maintenanceTickets, allBookings, checkInDate, checkOutDate, isFutureStay]
  );

  const isRoomBlockedForDates = useCallback(
    (room: PhysicalRoom) => getWalkInRoomAssessment(room, false).blocked,
    [getWalkInRoomAssessment]
  );

  // When room category changes, pick first available physical room (or retain multi-selection)
  const handleRoomTypeChange = (catId: string) => {
    setSelectedCategoryId(catId);
    setError(null);
    setHasManualAmountPaid(false);
    setHasManualCashTendered(false);
    if (!multiRoomMode || selectedRooms.length <= 1) {
      const cat = categories.find((c) => c.id === catId);
      const matchingPhys = physicalRooms.filter(
        (pr) =>
          isCategoryMatch(pr.category_id, catId) &&
          !isRoomBlockedForDates(pr) &&
          (isFutureStay || pr.housekeeping_status === 'clean')
      );
      if (matchingPhys.length > 0) {
        setSelectedRoomNumber(matchingPhys[0].room_number);
        setSelectedRooms([
          {
            roomId: matchingPhys[0].id,
            roomNumber: matchingPhys[0].room_number,
            categoryId: catId,
            categoryName: cat?.name || 'Standard Room',
            basePrice: cat?.base_price_per_night || 2100,
            floorNumber: matchingPhys[0].floor_number,
          },
        ]);
      } else {
        setSelectedRoomNumber('');
        setSelectedRooms([]);
      }
    }
  };

  // Toggle selection of a physical room in single or multi-room mode
  const handleToggleRoomSelection = (room: PhysicalRoom) => {
    const assessment = getWalkInRoomAssessment(room, true);
    if (!assessment.selectable) {
      setError(assessment.detail || `Room ${room.room_number} cannot be selected right now.`);
      return;
    }
    setError(null);

    const roomCat =
      categories.find((c) => isCategoryMatch(c.id, room.category_id)) ||
      categories.find((c) => c.id === selectedCategoryId) ||
      categories[0];

    const isAlreadySelected = selectedRooms.some((r) => r.roomNumber === room.room_number);

    if (multiRoomMode) {
      if (isAlreadySelected) {
        if (selectedRooms.length > 1) {
          const filtered = selectedRooms.filter((r) => r.roomNumber !== room.room_number);
          setSelectedRooms(filtered);
          setSelectedRoomNumber(filtered[0]?.roomNumber || '');
        }
      } else {
        const newEntry: WalkInSelectedRoom = {
          roomId: room.id,
          roomNumber: room.room_number,
          categoryId: roomCat?.id || selectedCategoryId,
          categoryName: roomCat?.name || 'Standard Room',
          basePrice: roomCat?.base_price_per_night || 2100,
          floorNumber: room.floor_number,
        };
        const updated = [...selectedRooms, newEntry];
        setSelectedRooms(updated);
        setSelectedRoomNumber(updated[0]?.roomNumber || '');
        setNumAdults(Math.max(numAdults, updated.length * 2));
      }
    } else {
      // Single room mode: swap room
      setHasManualAmountPaid(false);
      setHasManualCashTendered(false);
      const newEntry: WalkInSelectedRoom = {
        roomId: room.id,
        roomNumber: room.room_number,
        categoryId: roomCat?.id || selectedCategoryId,
        categoryName: roomCat?.name || 'Standard Room',
        basePrice: roomCat?.base_price_per_night || 2100,
        floorNumber: room.floor_number,
      };
      setSelectedRooms([newEntry]);
      setSelectedRoomNumber(room.room_number);
    }
  };

  // Calculations
  const selectedCategory = categories.find((c) => c.id === selectedCategoryId) || categories[0];

  const calculateNights = () => {
    try {
      const d1 = new Date(checkInDate + 'T00:00:00Z');
      const d2 = new Date(checkOutDate + 'T00:00:00Z');
      const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
      return Math.max(1, diff);
    } catch {
      return 1;
    }
  };

  const numNights = calculateNights();

  // Multi-room subtotal calculation across all selected rooms
  const roomSubtotal = useMemo(() => {
    if (effectiveAssignRoomLater) {
      const rate = customRate && Number(customRate) > 0 ? Number(customRate) : (selectedCategory?.base_price_per_night || 2100);
      return rate * numNights * Math.max(1, unassignedRoomsCount);
    }
    if (selectedRooms.length === 0) {
      const fallbackRate = customRate && Number(customRate) > 0 ? Number(customRate) : (selectedCategory?.base_price_per_night || 2100);
      return fallbackRate * numNights;
    }
    return selectedRooms.reduce((acc, r) => {
      const nightly =
        r.customRate && r.customRate > 0
          ? r.customRate
          : customRate && Number(customRate) > 0 && selectedRooms.length === 1
          ? Number(customRate)
          : r.basePrice;
      return acc + nightly * numNights;
    }, 0);
  }, [effectiveAssignRoomLater, unassignedRoomsCount, selectedRooms, numNights, customRate, selectedCategory]);

  const effectiveNightlyRate =
    effectiveAssignRoomLater
      ? Math.round(roomSubtotal / (numNights * Math.max(1, unassignedRoomsCount)))
      : selectedRooms.length > 0
      ? Math.round(roomSubtotal / numNights)
      : (selectedCategory?.base_price_per_night || 2100);

  const servicesSubtotal = selectedServices.reduce((acc, sId) => {
    const s = services.find((srv) => srv.id === sId);
    return acc + (s ? s.priceInr : 0);
  }, 0);

  const discountAmount = Math.max(0, Number(discountInr) || 0);
  const rawSubtotal = Math.max(0, roomSubtotal + servicesSubtotal - discountAmount);
  const otaPriceNum = Math.max(0, Number(otaTotalAmount) || 0);
  // 5% standard GST per luxury room guidelines
  const taxPercentage = 5;
  let taxableSubtotal = rawSubtotal;
  let taxesInr = Math.round(taxableSubtotal * (taxPercentage / 100));
  let totalAmountInr = taxableSubtotal + taxesInr;

  if (channelMode === 'ota') {
    const otaBreakdown = computeGstBreakdown(otaPriceNum + servicesSubtotal, pricingMode, taxPercentage);
    taxableSubtotal = otaBreakdown.taxable;
    taxesInr = otaBreakdown.tax;
    totalAmountInr = otaBreakdown.total;
  } else if (pricingMode === 'gst_inclusive') {
    totalAmountInr = rawSubtotal;
    taxableSubtotal = Math.round((totalAmountInr * 100) / (100 + taxPercentage));
    taxesInr = totalAmountInr - taxableSubtotal;
  }

  // Auto-sync paid amount when total or payment mode changes if not manually edited
  useEffect(() => {
    if (!requiresCounterPayment) {
      setAmountPaid('0');
      setCashTendered(0);
      return;
    }
    if (!hasManualAmountPaid) {
      setAmountPaid(totalAmountInr.toString());
    }
  }, [totalAmountInr, hasManualAmountPaid, requiresCounterPayment]);

  // Auto-sync cash tendered to paid amount if not manually edited by user
  useEffect(() => {
    if (!requiresCounterPayment) {
      setCashTendered(0);
      return;
    }
    if (!hasManualCashTendered && paymentMethod === 'cash') {
      const pNum = amountPaid !== '' ? Number(amountPaid) : totalAmountInr;
      setCashTendered(Number.isFinite(pNum) ? pNum : 0);
    }
  }, [amountPaid, totalAmountInr, hasManualCashTendered, paymentMethod, requiresCounterPayment]);

  const rawAmountPaid = requiresCounterPayment ? Number(amountPaid) : 0;
  const paidAmountNum = !requiresCounterPayment
    ? 0
    : isNaN(rawAmountPaid)
    ? 0
    : Math.max(0, rawAmountPaid);
  const displayedPaidCredit =
    channelMode === 'ota' && otaPaymentResponsibility === 'prepaid_by_ota'
      ? totalAmountInr
      : paidAmountNum;
  const excessDeposit = requiresCounterPayment ? Math.max(0, paidAmountNum - totalAmountInr) : 0;
  const balanceDue = Math.max(0, totalAmountInr - displayedPaidCredit);
  const changeToReturn =
    requiresCounterPayment && paymentMethod === 'cash' ? Math.max(0, cashTendered - paidAmountNum) : 0;

  const discountGuardrail = useMemo(
    () =>
      channelMode === 'direct'
        ? detectSuspiciousDiscountReason({
            discountAmount,
            discountReason,
            baseTotal: roomSubtotal + servicesSubtotal,
          })
        : { suspicious: false, blocking: false },
    [channelMode, discountAmount, discountReason, roomSubtotal, servicesSubtotal]
  );

  const selectedCategoryOverlappingArrivals = useMemo(() => {
    if (!selectedCategoryId || !checkInDate || !checkOutDate) return [];
    return allBookings.filter((b) => {
      if (b.status !== 'confirmed' && b.status !== 'pending' && b.status !== 'partially_checked_in') return false;
      if (!isCategoryMatch(b.category_id, selectedCategoryId)) return false;
      const ci = String(b.check_in_date || '').slice(0, 10);
      const co = String(b.check_out_date || '').slice(0, 10);
      return Boolean(ci && co && ci < checkOutDate && co > checkInDate);
    });
  }, [allBookings, selectedCategoryId, checkInDate, checkOutDate]);

  const unassignedHoldCountForSelectedCategory = useMemo(() => {
    return selectedCategoryOverlappingArrivals
      .filter(
        (b) =>
          !b.assigned_room_number &&
          !(Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0)
      )
      .reduce((acc, b) => acc + Math.max(1, Number(b.rooms_count || 1)), 0);
  }, [selectedCategoryOverlappingArrivals]);

  const getCategoryAvailableCount = useCallback(
    (catId: string) => {
      const freePhys = physicalRooms.filter(
        (pr) =>
          isCategoryMatch(pr.category_id, catId) &&
          !isRoomBlockedForDates(pr) &&
          (isFutureStay || pr.housekeeping_status === 'clean')
      ).length;
      const unassignedHeld = allBookings
        .filter((b) => {
          if (b.status === 'cancelled' || b.status === 'checked_out') return false;
          if (!isCategoryMatch(b.category_id, catId)) return false;
          const hasAssigned =
            Boolean(b.assigned_room_number) ||
            (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0);
          if (hasAssigned) return false;
          return Boolean(checkInDate && checkOutDate && b.check_in_date < checkOutDate && b.check_out_date > checkInDate);
        })
        .reduce((acc, b) => acc + Math.max(1, Number(b.rooms_count || 1)), 0);
      return Math.max(0, freePhys - unassignedHeld);
    },
    [physicalRooms, isRoomBlockedForDates, isFutureStay, allBookings, checkInDate, checkOutDate]
  );

  const handleChannelModeChange = (mode: 'direct' | 'ota') => {
    setChannelMode(mode);
    setError(null);
    setHasManualAmountPaid(false);
    setHasManualCashTendered(false);
    if (mode === 'ota') {
      setPricingMode('gst_inclusive');
      if (!otaTotalAmount && rawSubtotal > 0) {
        setOtaTotalAmount(rawSubtotal.toString());
      }
    } else {
      setPricingMode('gst_exclusive');
      setDuplicateOtaBooking(null);
    }
  };

  const handleResetToFullAmount = () => {
    setHasManualAmountPaid(false);
    setAmountPaid(totalAmountInr.toString());
    setHasManualCashTendered(false);
    setCashTendered(totalAmountInr);
  };

  // Filter available physical rooms for selected category
  const availableRoomsForType = useMemo(() => {
    return physicalRooms.filter(
      (pr) => isCategoryMatch(pr.category_id, selectedCategoryId)
    );
  }, [physicalRooms, selectedCategoryId]);

  const handleServiceToggle = (serviceId: string) => {
    setSelectedServices((prev) =>
      prev.includes(serviceId) ? prev.filter((id) => id !== serviceId) : [...prev, serviceId]
    );
  };

  const showValidationError = (msg: string, focusRef?: React.RefObject<HTMLInputElement | null>) => {
    setError(msg);
    if (focusRef?.current) {
      focusRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => focusRef.current?.focus(), 200);
    } else if (errorAlertRef.current) {
      errorAlertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  // Submit Handler: Creates walk-in booking and records payment
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!effectiveAssignRoomLater && selectedRooms.length === 0 && !selectedRoomNumber) {
      showValidationError('Please select at least one available physical room number (or enable "Assign Room Later" for future dates).');
      return;
    }
    if (!guestName.trim()) {
      showValidationError('Guest full name is required.', guestNameInputRef);
      return;
    }
    if (!guestPhone.trim()) {
      showValidationError('Guest mobile number is required.', guestPhoneInputRef);
      return;
    }

    if (channelMode === 'ota') {
      if (!selectedOtaPlatform) {
        showValidationError('Please select an OTA platform.');
        return;
      }
      if (selectedOtaPlatform === 'other_ota' && !customOtaPlatformName.trim()) {
        showValidationError('Please enter the custom OTA / travel agent name.');
        return;
      }
      if (selectedOtaPlatform !== 'other_ota' && !otaVoucherId.trim()) {
        showValidationError('Please enter the OTA Booking / Voucher ID.');
        return;
      }
      if (duplicateOtaBooking) {
        showValidationError(
          `Voucher '${otaVoucherId.trim()}' already exists on Booking ${duplicateOtaBooking.booking_reference} (${duplicateOtaBooking.guest_name}).`
        );
        return;
      }
      if (otaPriceNum <= 0) {
        showValidationError('Please enter the OTA booking amount (₹).');
        return;
      }
    }

    const cleanManualId = guestIdProofNumber.trim().replace(/\s+/g, '').toUpperCase();
    const idIsMandatoryNow = !isFutureStay;
    if (idIsMandatoryNow && !cleanManualId) {
      showValidationError('Government ID Proof Number is mandatory for same-day check-in compliance.', guestIdInputRef);
      return;
    }
    if (cleanManualId) {
      if (guestIdProofType.toLowerCase().includes('aadhaar')) {
        const numericAadhaar = cleanManualId.replace(/\D/g, '');
        if (numericAadhaar.length !== 12) {
          showValidationError('Please enter the full 12-digit Aadhaar Card number.', guestIdInputRef);
          return;
        }
      } else if (guestIdProofType.toLowerCase().includes('pan')) {
        if (cleanManualId.length !== 10) {
          showValidationError('PAN Card number must be exactly 10 alphanumeric characters.', guestIdInputRef);
          return;
        }
      } else if (cleanManualId.length < 6) {
        showValidationError('Please enter the complete full Government ID number.', guestIdInputRef);
        return;
      }
    }

    if (channelMode === 'direct' && discountGuardrail.blocking) {
      if (discountGuardrail.category !== 'full_waiver' || !confirmFullDiscount) {
        showValidationError(
          discountGuardrail.message || 'Please fix the Discount entry before submitting.'
        );
        return;
      }
    }

    try {
      setSubmitting(true);

      const pMethod: 'cash' | 'upi' | 'card' = paymentMethod;
      const finalPayRef =
        requiresCounterPayment && paidAmountNum > 0
          ? buildCounterPaymentReference(pMethod, paidAmountNum, {
              upiUtr,
              cardNetwork,
              cardLast4,
              cardAuthCode,
              manualRef: transactionRef,
            })
          : undefined;

      const selectedOtaMeta = otaPlatforms.find((p) => p.id === selectedOtaPlatform);
      const resolvedOtaName =
        selectedOtaPlatform === 'other_ota' && customOtaPlatformName.trim()
          ? customOtaPlatformName.trim()
          : selectedOtaMeta?.name || selectedOtaPlatform;

      const notesArr = [
        frontDeskNotes.trim() || null,
        channelMode === 'ota' ? `OTA Channel: ${resolvedOtaName} (${otaPaymentResponsibility === 'prepaid_by_ota' ? 'Prepaid via OTA' : 'Pay at Hotel'})` : null,
        channelMode === 'direct' && discountAmount > 0 ? `Discount ₹${discountAmount}: ${discountReason || 'Front Desk Discount'}` : null,
        selectedServices.length > 0 ? `Add-ons: ${selectedServices.join(', ')}` : null,
        requiresCounterPayment && paidAmountNum > 0 && pMethod === 'cash'
          ? `Cash Collected: ₹${paidAmountNum}${cashTendered > paidAmountNum ? ` (Tendered ₹${cashTendered}, Change ₹${cashTendered - paidAmountNum})` : ''}`
          : null,
        requiresCounterPayment && paidAmountNum > 0 && pMethod === 'upi' ? `UPI Verified${upiUtr.trim() ? ` | UTR: ${upiUtr.trim()}` : ''}` : null,
        requiresCounterPayment && paidAmountNum > 0 && pMethod === 'card'
          ? `POS Slip: ${cardNetwork} ${cardLast4.trim() ? `****${cardLast4.trim()}` : ''} ${cardAuthCode.trim() ? `Auth: ${cardAuthCode.trim()}` : ''}`.trim()
          : null,
        balanceDue > 0 ? `Advance Paid: ₹${displayedPaidCredit} | Check-In Balance Due: ₹${balanceDue}` : null,
      ].filter(Boolean).join(' | ');

      const roomsPayload: Array<{
        categoryId: string;
        roomNumber?: string;
        roomId?: string;
        customRate: number;
      }> = effectiveAssignRoomLater
        ? Array.from({ length: Math.max(1, unassignedRoomsCount) }, () => ({
            categoryId: selectedCategoryId,
            customRate:
              channelMode === 'ota'
                ? Math.round((otaPriceNum / (numNights * Math.max(1, unassignedRoomsCount))) * 100) / 100
                : customRate && Number(customRate) > 0
                ? Number(customRate)
                : selectedCategory?.base_price_per_night || 2100,
          }))
        : (selectedRooms.length > 0
            ? selectedRooms
            : [
                {
                  roomId: selectedRoomNumber,
                  roomNumber: selectedRoomNumber,
                  categoryId: selectedCategoryId,
                  categoryName: selectedCategory?.name || 'Standard Room',
                  basePrice: effectiveNightlyRate,
                  customRate: customRate && Number(customRate) > 0 ? Number(customRate) : undefined,
                },
              ]
          ).map((r) => ({
            categoryId: r.categoryId,
            roomNumber: r.roomNumber,
            roomId: r.roomId,
            customRate: r.customRate || r.basePrice,
          }));

      const res = await adminOperations.statutoryWalkIn({
        channelMode,
        ...(channelMode === 'ota'
          ? {
              otaPlatform: selectedOtaPlatform,
              otaPlatformName: resolvedOtaName,
              otaVoucherId: otaVoucherId.trim(),
              otaPaymentResponsibility,
              otaPaymentReference: otaPaymentReference.trim() || undefined,
              otaTotalAmount: otaPriceNum + servicesSubtotal,
            }
          : {}),
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        guestEmail: guestEmail.trim() || undefined,
        nationality,
        cityOfOrigin: guestCity.trim() || undefined,
        idProofType: cleanManualId ? guestIdProofType : undefined,
        idProofNumber: cleanManualId ? guestIdProofNumber.trim() : undefined,
        purposeOfVisit,
        categoryId: roomsPayload[0]?.categoryId || selectedCategoryId,
        roomNumber: effectiveAssignRoomLater ? undefined : roomsPayload[0]?.roomNumber,
        rooms: roomsPayload,
        checkInDate,
        checkOutDate,
        adultsCount: numAdults,
        childrenCount: numChildren,
        baseTariff: roomsPayload[0]?.customRate || effectiveNightlyRate,
        isTariffOverridden: channelMode === 'direct' && Boolean(customRate && Number(customRate) > 0),
        tariffOverrideReason: channelMode === 'direct' && customRate ? 'Front desk custom rate' : undefined,
        ...(channelMode === 'direct' && discountAmount > 0
          ? {
              discountAmount,
              discountReason: discountReason.trim() || 'Front Desk Discount',
              ...(discountGuardrail.category === 'full_waiver' && confirmFullDiscount
                ? { confirmFullDiscount: true }
                : {}),
            }
          : {}),
        ...(channelMode === 'direct' && servicesSubtotal > 0
          ? { addOnChargesAmount: servicesSubtotal }
          : {}),
        paymentMethod: requiresCounterPayment ? pMethod : 'online',
        pricingMode,
        amountCollected: requiresCounterPayment ? paidAmountNum : 0,
        paymentReference: finalPayRef,
        issueKeycard: false, // We activate keycard explicitly in post-booking step per user requirement!
        instantCheckIn: isFutureStay ? false : instantCheckIn,
        specialRequests: notesArr || undefined,
        staffName: 'Front Desk Lead',
      });

      if (!res.success || !res.booking) {
        throw new Error(res.error || 'Failed to process walk-in reservation.');
      }

      setCreatedReservation(res.booking);
      const initialRoom = res.booking.assigned_room_numbers?.[0] || res.booking.assigned_room_number || selectedRoomNumber;
      setRfidSelectedRoom(initialRoom);
      setRfidCardUid('');
      setRfidSuccessMessage(null);
      setRfidErrorMessage(null);
      setRfidActivatedCount(0);

      playChimeSound(true);

      // Refresh physical rooms
      fetchData();
    } catch (err: any) {
      setError(err.message || 'Error occurred while saving walk-in reservation.');
    } finally {
      setSubmitting(false);
    }
  };

  // RFID Keycard Activation Handler (Called in Voucher View)
  const handleActivateRfidCard = async () => {
    if (!rfidSelectedRoom) {
      setRfidErrorMessage('Please select a room number for keycard activation.');
      return;
    }

    try {
      setRfidIsEncoding(true);
      setRfidErrorMessage(null);
      setRfidSuccessMessage(null);
      setTapTestStatus(null);

      const targetGuestName = createdReservation?.guest_name || guestName.trim() || 'Valued Guest';
      const targetBookingRef = createdReservation?.booking_reference || `TG-W-${Date.now().toString().slice(-6)}`;
      const targetExpiryDate = new Date(
        `${checkOutDate || createdReservation?.check_out_date || getISTTodayKey()}T11:00:00+05:30`
      );

      // 1. Issue physical keycard through Be-Tech hardware bridge (strictly perpetual lifetime)
      const cardResult = await issuePhysicalKeycard({
        roomNumber: rfidSelectedRoom,
        guestName: targetGuestName,
        bookingRef: targetBookingRef,
        staffUser: 'Front Desk Walk-In Desk',
      });

      const effectiveCardUid = cardResult.cardNo
        ? `BT-57-${cardResult.cardNo}`
        : rfidCardUid.trim();

      if (!effectiveCardUid) {
        throw new Error('Be-Tech USB encoder did not detect a card UID. Place a Mifare keycard flat on the reader or scan it first.');
      }

      // 2. Persist the issued card to database via /api/rfid/cards
      let savedCard: RFIDCard | null = null;
      try {
        const regRes = await fetch('/api/rfid/cards', {
          method: 'POST',
          headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'create_guest',
            roomNumber: rfidSelectedRoom,
            guestName: targetGuestName,
            bookingRef: targetBookingRef,
            issuedBy: 'Front Desk Walk-In Desk',
            expiresAt: targetExpiryDate.toISOString(),
            cardUid: effectiveCardUid,
          }),
        });

        if (regRes.ok) {
          const regData = await regRes.json();
          if (regData.success && regData.card) {
            savedCard = regData.card;
            setActiveGuestCards((prev) => [
              regData.card,
              ...prev.filter((c) => c.card_uid !== regData.card.card_uid),
            ]);
          }
        }
      } catch (dbErr) {
        console.warn('[RFID CARD DB PERSISTENCE NOTICE]', dbErr);
      }

      // If database registration produced a card, or fallback object
      if (!savedCard) {
        savedCard = {
          id: `crd-${Date.now()}`,
          card_uid: effectiveCardUid,
          card_label: `Guest Card - Room ${rfidSelectedRoom}`,
          card_type: 'guest',
          assigned_room_number: rfidSelectedRoom,
          room_number: rfidSelectedRoom,
          booking_reference: targetBookingRef,
          guest_name: targetGuestName,
          status: 'active',
          activated_at: new Date().toISOString(),
          expires_at: targetExpiryDate.toISOString(),
          created_at: new Date().toISOString(),
        };
        setActiveGuestCards((prev) => [savedCard!, ...prev.filter((c) => c.card_uid !== effectiveCardUid)]);
      }

      // Update reservation keycard info
      if (createdReservation) {
        createdReservation.keycard_uid = effectiveCardUid;
        createdReservation.keycard_issued_at = new Date().toISOString();
      }

      playChimeSound(true);
      setRfidActivatedCount((c) => c + 1);
      setRfidBridgeOnline(true);
      setRfidSuccessMessage(
        `Physical Keycard (SN: ${cardResult.cardNo || effectiveCardUid}) successfully encoded & activated for Room #${rfidSelectedRoom}! Door lock access is live.`
      );

      // Clear sequence ready for optional companion card scan
      setRfidCardUid('');
    } catch (err: any) {
      playChimeSound(false);
      setRfidErrorMessage(err.message || 'Keycard bridge communication failed. Please check USB reader connection.');
    } finally {
      setRfidIsEncoding(false);
    }
  };

  // Read card currently resting on Be-Tech reader
  const handleReadPhysicalCard = async () => {
    setIsReadingPhysicalCard(true);
    setRfidErrorMessage(null);
    setRfidSuccessMessage(null);
    try {
      const result = await readPhysicalCard('Front Desk Walk-In Desk');
      playChimeSound(result.success);
      if (result.success && result.cardNo) {
        const scannedUid = `BT-57-${result.cardNo}`;
        setRfidCardUid(scannedUid);
        setRfidSuccessMessage(
          `Scanned card on Be-Tech encoder: SN #${result.cardNo}${result.roomNumber ? ` (Allocated: Room #${result.roomNumber})` : ''}`
        );
      } else {
        setRfidErrorMessage(result.error || 'No Mifare card detected on encoder. Please place card flat on reader.');
      }
    } catch (err: any) {
      playChimeSound(false);
      setRfidErrorMessage(err.message || 'Failed to read physical card from hardware reader.');
    } finally {
      setIsReadingPhysicalCard(false);
    }
  };

  // Test simulated door lock tap to verify access
  const handleTestDoorTap = async (targetCardUid: string) => {
    setIsTestingTap(true);
    setTapTestStatus(null);
    try {
      const res = await fetch('/api/rfid/tap', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          cardUid: targetCardUid,
          roomNumber: rfidSelectedRoom,
          action: 'door_unlock',
        }),
      });

      const data = await res.json();
      playChimeSound(data.accessGranted);
      if (data.accessGranted) {
        setTapTestStatus({
          cardUid: targetCardUid,
          success: true,
          message: `ACCESS GRANTED: Green LED / Door Unlocked for Room #${rfidSelectedRoom}!`,
        });
      } else {
        setTapTestStatus({
          cardUid: targetCardUid,
          success: false,
          message: `ACCESS DENIED: ${data.message || 'Card is not authorized for Room #' + rfidSelectedRoom}`,
        });
      }
    } catch (err: any) {
      playChimeSound(false);
      setTapTestStatus({
        cardUid: targetCardUid,
        success: false,
        message: err.message || 'Tap verification failed',
      });
    } finally {
      setIsTestingTap(false);
    }
  };

  // Deactivate or revoke a card
  const handleDeactivateCard = async (targetCardUid: string) => {
    try {
      await fetch('/api/rfid/cards', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'toggle_status',
          cardUid: targetCardUid,
          status: 'inactive',
        }),
      });

      // Also invoke physical checkout
      checkoutPhysicalCard(rfidSelectedRoom, 'Front Desk Walk-In Desk').catch(() => {});

      setActiveGuestCards((prev) =>
        prev.map((c) => (c.card_uid === targetCardUid ? { ...c, status: 'inactive' } : c))
      );
      playChimeSound(true);
      setRfidSuccessMessage(`Card ${targetCardUid} deactivated and removed from active door locks.`);
    } catch (err: any) {
      setRfidErrorMessage(err.message || 'Failed to deactivate card');
    }
  };

  const handlePrintGRC = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  const resetForm = () => {
    setCreatedReservation(null);
    setGuestName('');
    setGuestPhone('');
    setGuestEmail('');
    setGuestIdProofNumber('');
    setGuestAddress('');
    setGuestCity('Kadiri');
    setCustomRate('');
    setDiscountInr('');
    setDiscountReason('');
    setConfirmFullDiscount(false);
    setSelectedServices([]);
    setAmountPaid('');
    setHasManualAmountPaid(false);
    setCashTendered(0);
    setHasManualCashTendered(false);
    setPaymentMethod('cash');
    setUpiUtr('');
    setCardLast4('');
    setCardAuthCode('');
    setCardConfirmed(false);
    setUpiConfirmed(false);
    setTransactionRef('');
    setFrontDeskNotes('');
    setCheckInDate(todayStr);
    setCheckOutDate(tomorrowStr);
    setRfidSuccessMessage(null);
    setRfidErrorMessage(null);
    setRfidActivatedCount(0);
    setActiveGuestCards([]);
    setTapTestStatus(null);
    setSelectedRooms([]);
    setMultiRoomMode(false);
    setOtaVoucherId('');
    setOtaTotalAmount('');
    setOtaPaymentReference('');
    setCustomOtaPlatformName('');
    setDuplicateOtaBooking(null);
    setAssignRoomLater(false);
    setUnassignedRoomsCount(1);
    fetchData();
    loadWalkInQueue();
  };

  // Handle live queue assignment
  const handleAssignAndHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQueueItem || !assignRoomNumber) return;

    try {
      setAssigningKey(true);
      const res = await fetch('/api/admin/walk-ins/assign-and-encode', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          bookingReference: selectedQueueItem.booking_reference,
          roomNumber: assignRoomNumber,
          staffName: 'Front Desk Lead',
        }),
      });

      if (res.ok) {
        playChimeSound(true);
        setSelectedQueueItem(null);
        setAssignRoomNumber('');
        loadWalkInQueue();
        fetchData();
      } else {
        const d = await res.json();
        setError(d.error || 'Failed to assign room.');
      }
    } catch {
      setError('Error connecting to front desk queue.');
    } finally {
      setAssigningKey(false);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8 max-w-7xl mx-auto w-full min-w-0 pb-24 md:pb-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6D9C5]">
        <div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-[#2A1D13] tracking-tight">
            {t('walkIn.title', 'Walk-In Registration')}
          </h1>
          <p className="text-xs text-[#786A5B] mt-0.5">
            {t('walkIn.subtitle', 'Direct counter check-in & room assignment')}
          </p>
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          <Link
            href="/admin/rooms/board"
            className="flex-1 sm:flex-none justify-center px-3.5 py-2 rounded-xl border border-[#E6D9C5] bg-white text-xs font-medium text-[#786A5B] hover:text-[#2A1D13] hover:bg-[#FAF8F5] transition-all flex items-center space-x-1.5 shadow-xs"
          >
            <BedDouble className="w-3.5 h-3.5 text-[#8D672F]" />
            <span>Tape Chart</span>
          </Link>

          <button
            type="button"
            onClick={() => setIsStandeeModalOpen(true)}
            className="flex-1 sm:flex-none justify-center px-3.5 py-2 rounded-xl border border-[#E6D9C5] bg-white text-xs font-medium text-[#786A5B] hover:text-[#2A1D13] hover:bg-[#FAF8F5] transition-all flex items-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5 text-[#8D672F]" />
            <span>{t('walkIn.printStandee', 'Standee QR')}</span>
          </button>

          <button
            type="button"
            onClick={fetchData}
            className="p-2 rounded-xl border border-[#E6D9C5] bg-white text-xs text-[#786A5B] hover:text-[#2A1D13] hover:bg-[#FAF8F5] shadow-xs transition-all flex items-center justify-center cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingInitial ? 'animate-spin text-[#8D672F]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Mobile QR Walk-In Arrivals Queue Banner */}
      {walkInQueue.length > 0 && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-[#8D672F]/40 shadow-[0_4px_20px_rgba(33,24,15,0.03)] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <h3 className="font-serif font-bold text-sm text-[#2A1D13]">
                Walk-In Arrivals Queue ({walkInQueue.length} Waiting)
              </h3>
            </div>
            <span className="text-[11px] text-[#786A5B] hidden sm:inline">
              Scanned desk standee
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
            {walkInQueue.map((item) => (
              <div
                key={item.id}
                className="bg-[#FAF8F5] rounded-xl p-3.5 border border-[#E6D9C5] space-y-2.5"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span className="font-mono text-[10px] text-[#8D672F] font-bold block">
                      Ref: {item.booking_reference}
                    </span>
                    <h4 className="font-serif font-bold text-sm text-[#2A1D13]">
                      {item.guest_name}
                    </h4>
                    <span className="text-[11px] text-[#786A5B] block">{item.guest_phone}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-semibold uppercase">
                    Awaiting Key
                  </span>
                </div>

                {/* ID Verification Box */}
                <div className="bg-white border border-[#E6D9C5] rounded-xl p-2.5 space-y-1 shadow-2xs">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8D672F] font-semibold uppercase flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#8D672F]" />
                      <span>{item.id_proof_type?.replace(/_/g, ' ').toUpperCase() || 'GOVT ID'}</span>
                    </span>
                    <span className="text-[9px] bg-[#FAF8F5] text-[#786A5B] border border-[#E6D9C5] font-medium px-1.5 py-0.2 rounded">
                      Verify Copy
                    </span>
                  </div>
                  <div className="font-mono font-bold text-xs text-[#2A1D13] tracking-wide bg-[#FAF8F5] px-2 py-1 rounded-lg border border-[#E6D9C5]/60 flex items-center justify-between">
                    <span>{item.id_proof_number || 'NO ID SUBMITTED'}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-[#786A5B] pt-1 border-t border-[#E6D9C5]/60">
                  <span>{item.category_name || 'Room Stay'}</span>
                  <span className="font-bold text-[#2A1D13]">₹{item.total_amount?.toLocaleString('en-IN')}</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedQueueItem(item);
                    const matchRooms = physicalRooms.filter(
                      (pr) => isCategoryMatch(pr.category_id, item.category_id) && isRoomCleanAndAvailable(pr, maintenanceTickets)
                    );
                    if (matchRooms.length > 0) {
                      setAssignRoomNumber(matchRooms[0].room_number);
                    } else {
                      setAssignRoomNumber('');
                    }
                  }}
                  className="w-full py-2 rounded-xl bg-[#2A1D13] hover:bg-[#3D2B1D] text-[#EAD8B8] text-xs font-medium flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Assign Room & Key</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Error Alert */}
      {error && (
        <div
          ref={errorAlertRef}
          role="alert"
          className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-3 text-rose-800 text-xs sm:text-sm shadow-xs"
        >
          <div className="flex items-center space-x-3">
            <AlertTriangle className="w-5 h-5 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-500 hover:text-rose-800 p-1 rounded cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUCCESS CONFIRMATION & RFID ACTIVATION VIEW */}
      {createdReservation && (
        <div className="bg-white rounded-3xl p-4 sm:p-8 border border-[#B18A4A]/30 shadow-xl space-y-6">
          {/* Hotel Letterhead */}
          <div className="flex items-center justify-between pb-4 border-b border-[#E6D9C5] gap-4">
            <div className="flex items-center gap-3">
              <div className="relative w-12 h-12 rounded-xl border border-[#D8AD56]/80 p-1 bg-[#21180F] shadow-xs flex items-center justify-center shrink-0">
                <Image
                  src="/images/hotel/tayi-grand-logo.png"
                  alt="Sri Tayi Grand Logo"
                  width={36}
                  height={36}
                  className="object-contain"
                />
              </div>
              <div>
                <h3 className="font-serif font-bold text-base text-[#33271D] tracking-wide uppercase leading-tight">
                  Sri Tayi Grand
                </h3>
                <p className="text-[11px] text-[#786A5B]">
                  Clock Tower Main Road, Beside Syndicate Bank, Kadiri 515591 &bull; Tel: +91 98765 43210
                </p>
                <p className="text-[9px] uppercase font-bold text-[#8D672F] tracking-wider mt-0.5">
                  Guest Registration Card (GRC) &bull; Statutory In-House Record
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#E6D9C5]">
            <div className="flex items-center space-x-3 sm:space-x-4">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6 sm:w-7 sm:h-7" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {createdReservation.status === 'checked_in' ? 'Guest Checked In' : 'Reservation Confirmed'}
                  </span>
                  {createdReservation.ota_platform_name && (
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#8D672F] bg-[#FAF6EE] px-2.5 py-0.5 rounded-full border border-[#D8AD56]/50">
                      {createdReservation.ota_platform_name}
                      {createdReservation.ota_voucher_id ? ` • ${createdReservation.ota_voucher_id}` : ''}
                    </span>
                  )}
                  <span className="text-xs text-[#786A5B]">Ref: <b>{createdReservation.booking_reference}</b></span>
                </div>
                <h2 className="text-lg sm:text-xl font-serif font-bold text-[#33271D] mt-1">
                  {createdReservation.assigned_room_number
                    ? `Room ${createdReservation.assigned_room_number}`
                    : `${Math.max(1, Number(createdReservation.rooms_count || 1))} Room${Number(createdReservation.rooms_count || 1) > 1 ? 's' : ''} (To Assign at Check-In)`}{' '}
                  &mdash; {createdReservation.guest_name}
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={handlePrintGRC}
                className="flex-1 sm:flex-none justify-center px-4 sm:px-5 py-2.5 rounded-xl bg-[#21180F] hover:bg-black text-white text-xs uppercase tracking-wider font-semibold shadow-md transition-all flex items-center space-x-1.5 min-h-[42px] cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#B18A4A]" />
                <span>Print GRC</span>
              </button>
              <button
                type="button"
                onClick={resetForm}
                className="flex-1 sm:flex-none justify-center px-4 sm:px-5 py-2.5 rounded-xl bg-[#8D672F] hover:bg-[#6D4E21] text-white text-xs uppercase tracking-wider font-semibold shadow-md transition-all flex items-center space-x-1.5 min-h-[42px] cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Next Walk-In</span>
              </button>
            </div>
          </div>

          {/* Folio Voucher Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-[#F8F3E9]/50 border border-[#E6D9C5]/80">
              <span className="text-[#786A5B] block mb-1">
                {createdReservation.assigned_room_numbers && createdReservation.assigned_room_numbers.length > 1
                  ? `Rooms Allocated (${createdReservation.assigned_room_numbers.length} Rooms)`
                  : 'Room Assigned'}
              </span>
              <span className="text-base font-bold text-[#33271D]">
                {createdReservation.assigned_room_numbers && createdReservation.assigned_room_numbers.length > 1
                  ? `Rooms #${createdReservation.assigned_room_numbers.join(', #')}`
                  : createdReservation.assigned_room_number || createdReservation.room_number
                  ? `Room ${createdReservation.assigned_room_number || createdReservation.room_number}`
                  : 'To Assign at Check-In'}
              </span>
              <span className="text-[11px] text-[#786A5B] block">{createdReservation.category_name}</span>
            </div>
            <div className="p-4 rounded-2xl bg-[#F8F3E9]/50 border border-[#E6D9C5]/80">
              <span className="text-[#786A5B] block mb-1">Duration</span>
              <span className="text-base font-bold text-[#33271D]">{numNights} Night(s)</span>
              <span className="text-[11px] text-[#786A5B] block">{createdReservation.check_in_date} to {createdReservation.check_out_date}</span>
            </div>
            <div className="p-4 rounded-2xl bg-[#F8F3E9]/50 border border-[#E6D9C5]/80">
              <span className="text-[#786A5B] block mb-1">Government ID</span>
              <span className="text-base font-bold text-[#33271D] uppercase">
                {createdReservation.id_proof_number ? (createdReservation.id_proof_type || guestIdProofType) : 'Pending Check-In'}
              </span>
              <span className="text-[11px] text-[#786A5B] block font-mono">
                {createdReservation.id_proof_number || guestIdProofNumber || 'Verify on arrival'}
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-[#F8F3E9]/50 border border-[#E6D9C5]/80">
              <span className="text-[#786A5B] block mb-1">Payment Status</span>
              <span className="text-base font-bold text-emerald-700 capitalize">
                {createdReservation.ota_payment_responsibility === 'prepaid_by_ota'
                  ? `Prepaid via OTA (₹${(createdReservation.paid_amount ?? createdReservation.total_amount ?? 0).toLocaleString('en-IN')})`
                  : `${createdReservation.payment_status} (₹${(createdReservation.paid_amount ?? 0).toLocaleString('en-IN')})`}
              </span>
              <span className="text-[11px] text-[#786A5B] block">
                Total Folio: ₹{createdReservation.total_amount?.toLocaleString('en-IN')}
                {(createdReservation.total_amount || 0) - (createdReservation.paid_amount || 0) > 0
                  ? ` • Due at Check-In: ₹${((createdReservation.total_amount || 0) - (createdReservation.paid_amount || 0)).toLocaleString('en-IN')}`
                  : ''}
              </span>
            </div>
          </div>

          {/* Multi-Room Allocated Rooms Tray */}
          {((createdReservation.booking_rooms && createdReservation.booking_rooms.length > 1) ||
            (createdReservation.assigned_room_numbers && createdReservation.assigned_room_numbers.length > 1)) && (
            <div className="p-4 rounded-2xl bg-[#FAF6EE] border border-[#E6D9C5] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#33271D] uppercase tracking-wider flex items-center gap-1.5">
                  <BedDouble className="w-4 h-4 text-[#8D672F]" />
                  <span>Party Room Allocations ({createdReservation.booking_rooms?.length || createdReservation.assigned_room_numbers?.length} Rooms)</span>
                </span>
                <span className="text-[10px] bg-[#8D672F]/15 text-[#8D672F] font-bold px-2 py-0.5 rounded-full">
                  Master Booking: {createdReservation.booking_reference}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 text-xs">
                {(createdReservation.booking_rooms && createdReservation.booking_rooms.length > 0
                  ? createdReservation.booking_rooms
                  : (createdReservation.assigned_room_numbers || []).map((rn) => ({ room_number: rn, price_per_night: 1800, category_name: createdReservation.category_name }))
                ).map((rm, idx) => (
                  <div key={idx} className="p-3 rounded-xl bg-white border border-[#E6D9C5] flex items-center justify-between shadow-2xs">
                    <div>
                      <div className="font-bold text-[#33271D]">Room #{rm.room_number}</div>
                      <div className="text-[10px] text-[#786A5B]">{rm.category_name || createdReservation.category_name}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold text-[#8D672F]">₹{rm.price_per_night?.toLocaleString('en-IN')}<span className="text-[9px] text-[#786A5B]">/nt</span></div>
                      <span className={`text-[9px] px-1.5 py-0.2 rounded font-medium ${createdReservation.status === 'checked_in' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                        {createdReservation.status === 'checked_in' ? 'Checked In' : 'Reserved'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* DEDICATED RFID KEYCARD ACTIVATION MODULE (ONLY FOR ACTIVE CHECKED-IN STAYS) */}
          {createdReservation.status !== 'checked_in' ? (
            <div className="p-5 sm:p-6 rounded-3xl bg-amber-50 border border-amber-200 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800 shrink-0">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-base font-bold text-amber-950">
                    Advance Reservation Confirmed for {createdReservation.check_in_date}
                  </h3>
                  <p className="text-xs text-amber-900/80 mt-0.5">
                    {rfidSelectedRoom
                      ? `Room #${rfidSelectedRoom} stays unaffected in today's inventory until check-in on arrival day. Physical RFID keycard encoding will be enabled when checking the guest in.`
                      : `Category ${createdReservation.category_name || 'inventory'} is held for arrival on ${createdReservation.check_in_date}. You can assign a physical room and encode RFID keycards on check-in day.`}
                  </p>
                </div>
              </div>
              <Link
                href="/admin/bookings"
                className="px-4 py-2 rounded-xl bg-[#21180F] text-white text-xs font-semibold hover:bg-black transition-colors shrink-0 text-center"
              >
                View in Bookings
              </Link>
            </div>
          ) : (
          <div className="p-6 sm:p-7 rounded-3xl bg-gradient-to-r from-[#21180F] via-[#2D1F14] to-[#21180F] text-white border-2 border-[#D8AD56] shadow-2xl space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#8D672F]/30 border border-[#D8AD56] flex items-center justify-center text-[#D8AD56] shrink-0">
                  <KeyRound className="w-6 h-6 animate-pulse" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] uppercase font-bold tracking-widest text-[#D8AD56]">
                      PHYSICAL RFID KEYCARD ENCODING
                    </span>
                    <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1.5 ${rfidBridgeOnline ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40' : 'bg-rose-500/20 text-rose-300 border border-rose-400/40'}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${rfidBridgeOnline ? 'bg-emerald-400 animate-ping' : 'bg-rose-400'}`} />
                      {rfidBridgeOnline ? (rfidBridgeDetails.port ? `Encoder Online (Port ${rfidBridgeDetails.port}, ACR120 Mifare)` : 'Encoder Online (Port 1, ACR120 Mifare)') : 'Bridge Offline'}
                    </span>
                    <button
                      type="button"
                      onClick={() => checkRfidStatus(true)}
                      disabled={isRecheckingBridge}
                      className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-[#E6D9C5] hover:text-white text-[9px] font-medium flex items-center gap-1 cursor-pointer transition-all disabled:opacity-50"
                      title="Recheck Be-Tech Hardware Bridge status"
                    >
                      <RefreshCw className={`w-2.5 h-2.5 ${isRecheckingBridge ? 'animate-spin' : ''}`} />
                      <span>{isRecheckingBridge ? 'Rechecking...' : 'Recheck Bridge'}</span>
                    </button>
                  </div>
                  <h3 className="font-serif text-lg sm:text-xl font-bold text-white mt-0.5">
                    Activate Smart Door Keycard for Guest
                  </h3>
                  <p className="text-xs text-[#E6D9C5]/80">
                    Place physical Mifare card on Be-Tech encoder to program door lock access.
                  </p>
                </div>
              </div>

              {rfidActivatedCount > 0 && (
                <div className="px-3 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 self-start sm:self-auto">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>{rfidActivatedCount} Card(s) Active</span>
                </div>
              )}
            </div>

            {/* Tap Test Verification Banner */}
            {tapTestStatus && (
              <div className={`p-3.5 rounded-2xl text-xs flex items-center justify-between gap-2 border transition-all ${tapTestStatus.success ? 'bg-emerald-950/70 border-emerald-400 text-emerald-200' : 'bg-rose-950/70 border-rose-400 text-rose-200'}`}>
                <div className="flex items-center gap-2.5">
                  {tapTestStatus.success ? (
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span className="font-semibold">{tapTestStatus.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setTapTestStatus(null)}
                  className="text-white/60 hover:text-white text-xs px-2 py-0.5 rounded cursor-pointer"
                >
                  âœ•
                </button>
              </div>
            )}

            {/* Success / Error Messages */}
            {rfidSuccessMessage && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/20 border border-emerald-400 text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>{rfidSuccessMessage}</span>
              </div>
            )}
            {rfidErrorMessage && (
              <div className="p-3.5 rounded-2xl bg-rose-500/20 border border-rose-400 text-rose-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
                <span>{rfidErrorMessage}</span>
              </div>
            )}

            {/* Room Number & Encoder Form */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-xs font-medium text-[#E6D9C5] mb-1.5 flex items-center justify-between">
                  <span>Assigned Room Number:</span>
                  {createdReservation.assigned_room_numbers && createdReservation.assigned_room_numbers.length > 1 && (
                    <span className="text-[10px] text-[#D8AD56] font-semibold">Select Room to Encode</span>
                  )}
                </label>
                {createdReservation.assigned_room_numbers && createdReservation.assigned_room_numbers.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-white/10 border border-white/20">
                    {createdReservation.assigned_room_numbers.map((rNum) => {
                      const isSelected = rfidSelectedRoom === rNum;
                      const cardsForThisRoom = activeGuestCards.filter(
                        (c) => (c.assigned_room_number || c.room_number) === rNum
                      );
                      return (
                        <button
                          key={rNum}
                          type="button"
                          onClick={() => {
                            setRfidSelectedRoom(rNum);
                            setRfidSuccessMessage(null);
                            setRfidErrorMessage(null);
                            setRfidCardUid('');
                          }}
                          className={`px-2.5 py-1.5 rounded-lg font-mono font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-gradient-to-r from-[#D8AD56] to-[#C49B45] text-stone-900 shadow-md ring-2 ring-amber-300/40'
                              : 'bg-white/10 hover:bg-white/20 text-stone-200 border border-white/10'
                          }`}
                        >
                          <span>Room #{rNum}</span>
                          {cardsForThisRoom.length > 0 && (
                            <span
                              className={`px-1 py-0.2 text-[9px] rounded-full font-sans font-bold ${
                                isSelected ? 'bg-stone-900 text-[#D8AD56]' : 'bg-emerald-500/30 text-emerald-300'
                              }`}
                            >
                              {cardsForThisRoom.length}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-2.5 rounded-xl bg-white/10 border border-white/20 font-mono font-bold text-white text-sm flex items-center justify-between">
                    <span>Room #{rfidSelectedRoom}</span>
                    <span className="text-[10px] text-[#D8AD56] font-sans uppercase">
                      Floor {rfidSelectedRoom?.slice(0, 1) || '1'}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#E6D9C5] mb-1.5">
                  Guest Name on Card:
                </label>
                <div className="p-2.5 rounded-xl bg-white/10 border border-white/20 font-semibold text-white text-xs truncate">
                  {createdReservation.guest_name}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#E6D9C5]">
                    Card UID Sequence:
                  </label>
                  <button
                    type="button"
                    onClick={handleReadPhysicalCard}
                    disabled={isReadingPhysicalCard || !rfidBridgeOnline}
                    className="text-[10px] text-[#D8AD56] hover:text-amber-300 font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    title="Scan card placed on Be-Tech encoder"
                  >
                    <Radio className={`w-3 h-3 ${isReadingPhysicalCard ? 'animate-pulse text-amber-400' : ''}`} />
                    <span>{isReadingPhysicalCard ? 'Scanning Reader...' : 'Read from Reader'}</span>
                  </button>
                </div>
                <div className="p-1.5 pl-2.5 rounded-xl bg-white/10 border border-white/20 font-mono text-amber-200 text-xs flex items-center justify-between">
                  <input
                    type="text"
                    value={rfidCardUid}
                    onChange={(e) => setRfidCardUid(e.target.value)}
                    className="bg-transparent border-0 text-amber-200 font-mono text-xs w-full focus:outline-hidden"
                    placeholder="BT-57-XXXXXX"
                  />
                  <button
                    type="button"
                    onClick={handleReadPhysicalCard}
                    disabled={isReadingPhysicalCard || !rfidBridgeOnline}
                    className="p-1.5 rounded-lg bg-[#D8AD56]/20 hover:bg-[#D8AD56]/40 text-[#D8AD56] transition-colors cursor-pointer shrink-0 ml-1"
                    title="Read Mifare Card on Be-Tech Reader"
                  >
                    <Radio className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Active Guest Cards List */}
            {activeGuestCards.length > 0 && (
              <div className="p-4 rounded-2xl bg-black/40 border border-[#D8AD56]/30 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#D8AD56] uppercase tracking-wider flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" />
                    Active Keycards for Room #{rfidSelectedRoom} ({activeGuestCards.filter((c) => (c.assigned_room_number || c.room_number) === rfidSelectedRoom).length} of {activeGuestCards.length} Total)
                  </span>
                  <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-400/30">
                    Encoded for Room #{rfidSelectedRoom}
                  </span>
                </div>

                <div className="space-y-2">
                  {activeGuestCards
                    .filter((card) => !rfidSelectedRoom || (card.assigned_room_number || card.room_number) === rfidSelectedRoom)
                    .map((card, idx) => (
                    <div
                      key={card.card_uid || idx}
                      className="p-3 rounded-xl bg-white/5 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-7 h-7 rounded-lg bg-[#D8AD56]/20 border border-[#D8AD56]/40 flex items-center justify-center text-[#D8AD56] shrink-0 font-mono text-[10px] font-bold">
                          #{idx + 1}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-amber-300">{card.card_uid}</span>
                            <span className={`text-[9px] px-2 py-0.2 rounded-full font-semibold ${card.status === 'active' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40' : 'bg-rose-500/20 text-rose-300 border border-rose-400/40'}`}>
                              {card.status === 'active' ? 'Active & Authorized' : 'Inactive / Revoked'}
                            </span>
                          </div>
                          <span className="text-[10px] text-[#E6D9C5]/70">
                            Issued: {new Date(card.activated_at || card.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} &bull; Guest: {card.guest_name}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-auto">
                        {card.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => handleDeactivateCard(card.card_uid)}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 border border-rose-400/40 text-rose-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-all"
                            title="Deactivate and revoke keycard access"
                          >
                            <Ban className="w-3 h-3" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Keycard Encoding Action Button */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
              <span className="text-[11px] text-[#E6D9C5]/70">
                Perpetual lifetime validity (beginTime 0001010000 &bull; endTime 9912312359) compliant with Be-Tech door locks.
              </span>

              <button
                type="button"
                onClick={handleActivateRfidCard}
                disabled={rfidIsEncoding}
                className="w-full sm:w-auto px-6 py-3 rounded-full bg-gradient-to-r from-[#D8AD56] via-[#C49A45] to-[#8D672F] hover:brightness-110 active:scale-[0.99] text-[#21180F] font-bold text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-all shrink-0"
              >
                {rfidIsEncoding ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#21180F]" />
                    <span>Encoding on Hardware Reader...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4 text-[#21180F]" />
                    <span>{rfidActivatedCount > 0 ? '+ Encode Additional Keycard' : 'Activate Physical Keycard Now'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
          )}
        </div>
      )}

      {/* Main Terminal Grid (Shown when creating a new walk-in) */}
      {!createdReservation && (
        <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
          {/* Left Column: Channel Switcher, OTA & Guest/Room Form (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Booking Channel Switcher: Direct Walk-In vs OTA Booking */}
            <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#E6D9C5] shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-widest text-[#8D672F] block">
                    Booking Channel
                  </span>
                  <h2 className="font-serif font-bold text-base text-[#33271D]">
                    Direct Counter Walk-In or OTA Platform Booking
                  </h2>
                </div>
                <div className="inline-flex rounded-2xl bg-[#FAF6EE] p-1 border border-[#E6D9C5]">
                  <button
                    type="button"
                    onClick={() => handleChannelModeChange('direct')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                      channelMode === 'direct'
                        ? 'bg-[#21180F] text-[#D8AD56] shadow-xs'
                        : 'text-[#786A5B] hover:text-[#33271D]'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Direct Walk-In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChannelModeChange('ota')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                      channelMode === 'ota'
                        ? 'bg-[#21180F] text-[#D8AD56] shadow-xs'
                        : 'text-[#786A5B] hover:text-[#33271D]'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>OTA Booking</span>
                  </button>
                </div>
              </div>

              {channelMode === 'ota' && (
                <OtaBookingFields
                  platforms={otaPlatforms}
                  selectedPlatform={selectedOtaPlatform}
                  onPlatformChange={setSelectedOtaPlatform}
                  customPlatformName={customOtaPlatformName}
                  onCustomPlatformNameChange={setCustomOtaPlatformName}
                  otaVoucherId={otaVoucherId}
                  onVoucherIdChange={setOtaVoucherId}
                  duplicateBooking={duplicateOtaBooking}
                  checkingVoucher={checkingOtaVoucher}
                  otaTotalAmount={otaTotalAmount}
                  onOtaTotalAmountChange={(val) => {
                    setOtaTotalAmount(val);
                    setHasManualAmountPaid(false);
                  }}
                  pricingMode={pricingMode}
                  onPricingModeChange={(mode) => {
                    setPricingMode(mode);
                    setHasManualAmountPaid(false);
                  }}
                  paymentResponsibility={otaPaymentResponsibility}
                  onPaymentResponsibilityChange={(val) => {
                    setOtaPaymentResponsibility(val);
                    setHasManualAmountPaid(false);
                  }}
                  otaPaymentReference={otaPaymentReference}
                  onOtaPaymentReferenceChange={setOtaPaymentReference}
                  standardRackEstimate={rawSubtotal}
                  variant="light"
                />
              )}
            </div>

            {/* 1. Stay & Room Assignment */}
            <div className="bg-white rounded-3xl p-4 sm:p-7 border border-[#E6D9C5] shadow-xs space-y-4 sm:space-y-5">
              <div className="flex items-center space-x-2 pb-3 border-b border-[#E6D9C5]">
                <div className="w-7 h-7 rounded-lg bg-[#8D672F]/10 text-[#8D672F] flex items-center justify-center font-bold text-xs">
                  1
                </div>
                <h3 className="font-serif font-bold text-base text-[#33271D]">
                  Stay Dates, Category &amp; Room Allocation
                </h3>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div className="sm:col-span-2">
                  <LuxuryDateRangePicker
                    checkInDate={checkInDate}
                    checkOutDate={checkOutDate}
                    onChange={(inDate, outDate) => {
                      setCheckInDate(inDate);
                      setCheckOutDate(outDate);
                    }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Duration</label>
                  <div className="p-2.5 rounded-xl border border-[#E6D9C5] bg-[#FAF6EE] text-xs sm:text-sm font-semibold text-[#8D672F] flex items-center justify-between">
                    <span>{numNights} Night(s)</span>
                    <Clock className="w-3.5 h-3.5 text-[#B18A4A]" />
                  </div>
                </div>
              </div>

              {/* Future Advance Stay Mode Banner */}
              {isFutureStay && (
                <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs text-amber-950">
                      <span className="font-bold flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-amber-700" />
                        <span>Future Advance Booking ({checkInDate} to {checkOutDate})</span>
                      </span>
                      <p className="text-[11px] text-amber-900/80 mt-0.5">
                        Physical room selection and Government ID are optional right now and can be completed on arrival at Check-In.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAssignRoomLater(true)}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        assignRoomLater
                          ? 'bg-[#21180F] text-[#D8AD56] border-[#21180F] shadow-xs'
                          : 'bg-white text-[#786A5B] border-[#E6D9C5] hover:bg-[#FAF6EE]'
                      }`}
                    >
                      Assign Room Later at Check-In (Hold Category)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssignRoomLater(false)}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        !assignRoomLater
                          ? 'bg-[#21180F] text-[#D8AD56] border-[#21180F] shadow-xs'
                          : 'bg-white text-[#786A5B] border-[#E6D9C5] hover:bg-[#FAF6EE]'
                      }`}
                    >
                      Assign Specific Room Number(s) Now
                    </button>
                  </div>
                  {requiresCounterPayment && (
                    <div className="pt-2 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-amber-950 font-medium">
                        Advance Payment Now:{' '}
                        <strong className="font-mono text-emerald-800">₹{paidAmountNum.toLocaleString('en-IN')}</strong>
                        <span className="mx-1.5 text-amber-400">|</span>
                        Check-In Balance:{' '}
                        <strong className="font-mono text-amber-900">₹{balanceDue.toLocaleString('en-IN')}</strong>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const el = document.getElementById('walkin-amount-collected-input');
                          if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            setTimeout(() => (el as HTMLInputElement).focus(), 250);
                          }
                        }}
                        className="px-3 py-1 rounded-lg bg-amber-900 text-amber-50 font-bold text-[11px] hover:bg-[#21180F] transition-colors cursor-pointer"
                      >
                        Enter / Edit Advance Amount →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Category Picker */}
              <div>
                <label className="block text-xs font-medium text-[#786A5B] mb-2">Room Category</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {categories.map((rt) => {
                    const isSelected = selectedCategoryId === rt.id;
                    const countAvailable = getCategoryAvailableCount(rt.id);

                    return (
                      <button
                        key={rt.id}
                        type="button"
                        onClick={() => handleRoomTypeChange(rt.id)}
                        className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#8D672F] bg-[#8D672F]/5 ring-1 ring-[#8D672F]'
                            : 'border-[#E6D9C5] bg-white hover:bg-[#F8F3E9]/50'
                        }`}
                      >
                        <div className="text-xs font-bold text-[#33271D] truncate">{rt.name}</div>
                        <div className="text-[11px] text-[#8D672F] font-semibold mt-0.5">
                          ₹{rt.base_price_per_night?.toLocaleString('en-IN')}<span className="text-[9px] font-normal text-[#786A5B]">/nt</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[10px]">
                          <span className={countAvailable > 0 ? 'text-emerald-700 font-medium' : 'text-rose-600 font-medium'}>
                            {countAvailable > 0 ? `${countAvailable} Available` : 'None available'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Physical Room Selection OR Category-Hold Mode */}
              {effectiveAssignRoomLater ? (
                <div className="p-4 rounded-2xl bg-[#FAF6EE] border border-[#D8AD56]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-[#33271D] flex items-center gap-1.5">
                      <BedDouble className="w-4 h-4 text-[#8D672F]" />
                      <span>Holding Category Inventory: {selectedCategory?.name || 'Room'}</span>
                    </div>
                    <p className="text-[11px] text-[#786A5B]">
                      {getCategoryAvailableCount(selectedCategoryId)} room(s) available in this category for {checkInDate} to {checkOutDate}. Physical room number will be assigned at Check-In.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-semibold text-[#786A5B]">Rooms:</span>
                    <div className="inline-flex rounded-xl bg-white p-0.5 border border-[#E6D9C5]">
                      {[1, 2, 3, 4].map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => {
                            setUnassignedRoomsCount(cnt);
                            setHasManualAmountPaid(false);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                            unassignedRoomsCount === cnt
                              ? 'bg-[#21180F] text-[#D8AD56]'
                              : 'text-[#786A5B] hover:text-[#33271D]'
                          }`}
                        >
                          {cnt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#33271D]">Selection Mode:</span>
                    <div className="inline-flex rounded-xl bg-[#FAF6EE] p-0.5 border border-[#E6D9C5] text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setMultiRoomMode(false);
                          if (selectedRooms.length > 1) {
                            setSelectedRooms([selectedRooms[0]]);
                            setSelectedRoomNumber(selectedRooms[0].roomNumber);
                            setNumAdults(2);
                          }
                        }}
                        className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                          !multiRoomMode
                            ? 'bg-[#21180F] text-white shadow-xs font-bold'
                            : 'text-[#786A5B] hover:text-[#33271D]'
                        }`}
                      >
                        Single Room
                      </button>
                      <button
                        type="button"
                        onClick={() => setMultiRoomMode(true)}
                        className={`px-3 py-1 rounded-lg font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                          multiRoomMode
                            ? 'bg-[#8D672F] text-white shadow-xs font-bold'
                            : 'text-[#786A5B] hover:text-[#33271D]'
                        }`}
                      >
                        <span>Multi-Room Party</span>
                        {selectedRooms.length > 1 && (
                          <span className="px-1.5 py-0.2 bg-white/20 rounded-full text-[10px] font-mono">
                            {selectedRooms.length}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                  <span className="text-[11px] text-[#8D672F]">
                    {multiRoomMode
                      ? `Click available rooms to add/remove (${getCategoryAvailableCount(selectedCategoryId)} sellable)`
                      : `${getCategoryAvailableCount(selectedCategoryId)} sellable in ${selectedCategory?.name || 'category'}${
                          unassignedHoldCountForSelectedCategory > 0
                            ? ` (${unassignedHoldCountForSelectedCategory} held unassigned)`
                            : ''
                        }`}
                  </span>
                </div>

                {/* Duplicate-Prevention Banner: Show existing reservations in this category */}
                {!isFutureStay && selectedCategoryOverlappingArrivals.length > 0 && (
                  <div className="p-3 rounded-2xl bg-blue-50/90 border border-blue-200 text-xs text-blue-950 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold text-blue-950">
                            {selectedCategoryOverlappingArrivals.length} Existing Reservation(s) in {selectedCategory?.name || 'this category'} for {checkInDate}
                          </div>
                          <p className="text-[11px] text-blue-900/90">
                            If this guest already booked in advance, check them in from Bookings — do <strong>not</strong> create a duplicate walk-in.
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/admin/bookings"
                        className="px-2.5 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-950 text-white text-[10px] font-bold shrink-0 whitespace-nowrap"
                      >
                        Open Bookings →
                      </Link>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCategoryOverlappingArrivals.slice(0, 4).map((b) => {
                        const roomTag =
                          Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0
                            ? `Rooms #${b.assigned_room_numbers.join(', #')}`
                            : b.assigned_room_number
                            ? `Room #${b.assigned_room_number}`
                            : `${b.rooms_count || 1} unassigned hold`;
                        return (
                          <span
                            key={b.booking_reference}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[10px] font-medium text-blue-950"
                          >
                            <strong>{b.guest_name}</strong>
                            <span className="font-mono text-blue-700">{b.booking_reference}</span>
                            <span className="text-blue-800/80">· {roomTag}</span>
                            {b.paid_amount > 0 && (
                              <span className="text-emerald-700 font-semibold">· Paid ₹{b.paid_amount}</span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Selected Rooms Tray */}
                {selectedRooms.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-[#FAF6EE] border border-[#E6D9C5] space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-[#33271D]">
                      <span className="flex items-center gap-1.5">
                        <BedDouble className="w-4 h-4 text-[#8D672F]" />
                        <span>Selected Rooms ({selectedRooms.length} {selectedRooms.length === 1 ? 'Room' : 'Rooms'})</span>
                      </span>
                      {multiRoomMode && selectedRooms.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRooms([selectedRooms[0]]);
                            setSelectedRoomNumber(selectedRooms[0].roomNumber);
                            setMultiRoomMode(false);
                            setNumAdults(2);
                          }}
                          className="text-[11px] text-[#8D672F] hover:underline cursor-pointer font-medium"
                        >
                          Reset to Single Room
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {selectedRooms.map((sr) => (
                        <div
                          key={sr.roomNumber}
                          className="flex items-center gap-2 px-3 py-1.5 bg-[#21180F] text-white rounded-xl text-xs font-medium shadow-xs"
                        >
                          <span className="font-bold text-[#D8AD56]">#{sr.roomNumber}</span>
                          <span className="text-[10px] text-white/75 truncate max-w-[120px]">{sr.categoryName}</span>
                          <span className="text-[11px] font-semibold text-[#D8AD56]">₹{sr.basePrice?.toLocaleString('en-IN')}/nt</span>
                          {selectedRooms.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const filtered = selectedRooms.filter((r) => r.roomNumber !== sr.roomNumber);
                                setSelectedRooms(filtered);
                                setSelectedRoomNumber(filtered[0]?.roomNumber || '');
                              }}
                              className="ml-1 text-white/60 hover:text-white cursor-pointer text-sm font-bold"
                              title="Remove room"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {availableRoomsForType.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                    No clean rooms currently available for this category. Please clean a dirty room in the Tape Chart or select another category.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                    {availableRoomsForType.map((pr) => {
                      const isSelected = selectedRooms.some((r) => r.roomNumber === pr.room_number) || selectedRoomNumber === pr.room_number;
                      const assessment = getWalkInRoomAssessment(pr, true);
                      const isMaint = assessment.reasonCode === 'maintenance';
                      const isDirty = assessment.reasonCode === 'dirty';
                      const isBlocked = assessment.blocked;

                      return (
                        <button
                          key={pr.id}
                          type="button"
                          title={assessment.detail || `Room #${pr.room_number} (Floor ${pr.floor_number})`}
                          onClick={() => handleToggleRoomSelection(pr)}
                          className={`p-2.5 rounded-xl border text-center transition-all min-h-[46px] flex flex-col justify-center items-center ${
                            isSelected
                              ? 'bg-[#21180F] text-white border-black shadow-md font-bold ring-2 ring-[#D8AD56] cursor-pointer'
                              : isMaint
                              ? 'bg-rose-50/80 border-rose-200 text-rose-700 cursor-not-allowed opacity-75'
                              : isBlocked
                              ? 'bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed opacity-60'
                              : isDirty
                              ? 'bg-amber-50/70 border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer'
                              : 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-100 font-medium cursor-pointer'
                          }`}
                        >
                          <div className="text-xs font-bold flex items-center gap-1">
                            {isSelected && <Check className="w-3 h-3 text-[#D8AD56]" />}
                            <span>#{pr.room_number}</span>
                          </div>
                          <div className="text-[9px] uppercase tracking-wider opacity-85">
                            {isMaint
                              ? 'Maint (OOO)'
                              : assessment.reasonCode === 'overlap' || assessment.reasonCode === 'reserved'
                              ? 'Reserved'
                              : assessment.reasonCode === 'occupied'
                              ? 'Occupied'
                              : isDirty
                              ? 'Dirty'
                              : `Fl. ${pr.floor_number}`}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              )}

              {/* Adults & Children */}
              <div className="grid grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Adults (Age 12+)</label>
                  <LuxurySelect<number>
                    value={numAdults}
                    onChange={(val) => setNumAdults(val)}
                    options={[1, 2, 3, 4].map((n) => ({
                      value: n,
                      label: `${n} ${n === 1 ? 'Adult' : 'Adults'}`,
                    }))}
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Children (Age 0-11)</label>
                  <LuxurySelect<number>
                    value={numChildren}
                    onChange={(val) => setNumChildren(val)}
                    options={[0, 1, 2, 3].map((n) => ({
                      value: n,
                      label: `${n} ${n === 1 ? 'Child' : 'Children'}`,
                    }))}
                    className="w-full"
                  />
                </div>
              </div>
            </div>

            {/* 2. Guest Information & Statutory ID Proof */}
            <div className="bg-white rounded-3xl p-4 sm:p-7 border border-[#E6D9C5] shadow-xs space-y-4 sm:space-y-5">
              <div className="flex items-center space-x-2 pb-3 border-b border-[#E6D9C5]">
                <div className="w-7 h-7 rounded-lg bg-[#8D672F]/10 text-[#8D672F] flex items-center justify-center font-bold text-xs">
                  2
                </div>
                <h3 className="font-serif font-bold text-base text-[#33271D]">
                  Guest Identification & Statutory Compliance
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Guest Full Name *</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#B18A4A] absolute left-3 top-3" />
                    <input
                      ref={guestNameInputRef}
                      type="text"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="e.g. Rajesh Kumar Sharma"
                      className="w-full pl-9 p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Mobile Phone *</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-[#B18A4A] absolute left-3 top-3" />
                    <input
                      ref={guestPhoneInputRef}
                      type="tel"
                      value={guestPhone}
                      onChange={(e) => setGuestPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full pl-9 p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Email (Optional)</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#B18A4A] absolute left-3 top-3" />
                    <input
                      type="email"
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder="guest@example.com"
                      className="w-full pl-9 p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Origin City / State</label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 text-[#B18A4A] absolute left-3 top-3" />
                    <input
                      type="text"
                      value={guestCity}
                      onChange={(e) => setGuestCity(e.target.value)}
                      placeholder="e.g. Bangalore, Karnataka"
                      className="w-full pl-9 p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Indian Hotel Statutory ID Proof */}
              <div className="p-4 rounded-2xl bg-[#B18A4A]/5 border border-[#B18A4A]/20 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#8D672F]">
                  <div className="flex items-center space-x-2">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Statutory Government ID Verification (Police Compliance)</span>
                  </div>
                  {isFutureStay && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 font-bold">
                      Optional now for advance booking • Required at Check-In
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#786A5B] mb-1">
                      ID Proof Type {isFutureStay ? '(Optional)' : '*'}
                    </label>
                    <LuxurySelect<string>
                      value={guestIdProofType}
                      onChange={(val) => setGuestIdProofType(val)}
                      variant="white"
                      options={[
                        { value: 'Aadhaar Card', label: 'Aadhaar Card (UIDAI)' },
                        { value: 'Passport', label: 'Passport' },
                        { value: 'Driving License', label: 'Driving License' },
                        { value: 'Voter ID', label: 'Voter ID (EPIC)' },
                        { value: 'Other Official Govt ID', label: 'Other Official Govt ID' },
                      ]}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#786A5B] mb-1">
                      ID Proof Number / Document Ref {isFutureStay ? '(Optional)' : '*'}
                    </label>
                    <input
                      ref={guestIdInputRef}
                      type="text"
                      value={guestIdProofNumber}
                      onChange={(e) => setGuestIdProofNumber(e.target.value.toUpperCase())}
                      placeholder={isFutureStay ? 'Optional now — verify at check-in' : 'e.g. 5482 1928 3847'}
                      className="w-full p-2.5 rounded-xl border border-[#E6D9C5] bg-white text-xs sm:text-sm text-[#33271D] outline-none font-mono"
                      required={!isFutureStay}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Residential Address</label>
                  <input
                    type="text"
                    value={guestAddress}
                    onChange={(e) => setGuestAddress(e.target.value)}
                    placeholder="Permanent Address as per ID Proof"
                    className="w-full p-2.5 rounded-xl border border-[#E6D9C5] bg-white text-xs sm:text-sm text-[#33271D] outline-none"
                  />
                </div>
              </div>
            </div>

            {/* 3. Rates, Add-ons & Front-Desk Adjustments */}
            <div className="bg-white rounded-3xl p-4 sm:p-7 border border-[#E6D9C5] shadow-xs space-y-4 sm:space-y-5">
              <div className="flex items-center space-x-2 pb-3 border-b border-[#E6D9C5]">
                <div className="w-7 h-7 rounded-lg bg-[#8D672F]/10 text-[#8D672F] flex items-center justify-center font-bold text-xs">
                  3
                </div>
                <h3 className="font-serif font-bold text-base text-[#33271D]">
                  Rate Override, Services & Front-Desk Discounts
                </h3>
              </div>

              {/* Rate Override & Discount (Direct Walk-In Mode) */}
              {channelMode === 'ota' ? (
                <div className="p-3 rounded-xl bg-[#FAF6EE] border border-[#E6D9C5] text-xs text-[#786A5B]">
                  Room pricing in OTA mode is governed by the <strong>OTA Booking Price</strong> entered above (rack rate: ₹{rawSubtotal.toLocaleString('en-IN')}). Optional add-ons below are added cleanly if selected.
                </div>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Custom Nightly Rate (₹)</label>
                  <input
                    type="number"
                    value={customRate}
                    onChange={(e) => setCustomRate(e.target.value)}
                    placeholder={`Rack: ₹${selectedCategory?.base_price_per_night || 2100}`}
                    className="w-full p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                  />
                  <span className="text-[10px] text-[#786A5B] block mt-0.5">Leave blank to use base rate.</span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Special Discount (₹)</label>
                  <input
                    type="number"
                    value={discountInr}
                    onChange={(e) => {
                      setDiscountInr(e.target.value);
                      setConfirmFullDiscount(false);
                    }}
                    placeholder="0"
                    className="w-full p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-1">Discount Reason</label>
                  <input
                    type="text"
                    value={discountReason}
                    onChange={(e) => setDiscountReason(e.target.value)}
                    placeholder="e.g. GM Courtesy / Corporate"
                    className="w-full p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                  />
                </div>
              </div>
              )}

              {channelMode === 'direct' && discountGuardrail.suspicious && (
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-xs text-rose-950 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-bold text-rose-900">{discountGuardrail.title}</div>
                      <p className="text-[11px] leading-relaxed text-rose-900/90">{discountGuardrail.message}</p>
                    </div>
                  </div>
                  {discountGuardrail.category === 'advance_due' && (
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountInr('');
                        setDiscountReason('');
                        setConfirmFullDiscount(false);
                        const el = document.getElementById('walkin-amount-collected-input');
                        if (el) {
                          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          setTimeout(() => (el as HTMLInputElement).focus(), 200);
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-rose-800 hover:bg-rose-900 text-white text-[11px] font-bold cursor-pointer"
                    >
                      {discountGuardrail.actionLabel} →
                    </button>
                  )}
                  {discountGuardrail.category === 'ota_channel' && (
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountInr('');
                        setDiscountReason('');
                        setConfirmFullDiscount(false);
                        handleChannelModeChange('ota');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white text-[11px] font-bold cursor-pointer"
                    >
                      {discountGuardrail.actionLabel} →
                    </button>
                  )}
                  {discountGuardrail.category === 'full_waiver' && (
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-rose-950 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={confirmFullDiscount}
                        onChange={(e) => setConfirmFullDiscount(e.target.checked)}
                        className="w-4 h-4 rounded border-rose-400 accent-rose-700"
                      />
                      <span>I confirm this stay is 100% complimentary / ₹0 total (not an advance or OTA booking).</span>
                    </label>
                  )}
                </div>
              )}

              {/* Add-ons */}
              {services.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#786A5B] mb-2">Optional Services</label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {services.map((srv) => {
                      const isSelected = selectedServices.includes(srv.id);
                      return (
                        <div
                          key={srv.id}
                          onClick={() => handleServiceToggle(srv.id)}
                          className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-center justify-between ${
                            isSelected
                              ? 'border-[#8D672F] bg-[#8D672F]/5 ring-1 ring-[#8D672F]'
                              : 'border-[#E6D9C5] bg-white hover:bg-[#F8F3E9]/30'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-bold text-[#33271D]">{srv.name}</div>
                            <div className="text-[11px] text-[#8D672F] font-semibold">₹{srv.priceInr.toLocaleString('en-IN')}</div>
                          </div>
                          <div className={`w-5 h-5 rounded-full border flex items-center justify-center ${isSelected ? 'border-[#8D672F] bg-[#8D672F] text-white' : 'border-[#E6D9C5]'}`}>
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Front Desk Notes */}
              <div>
                <label className="block text-xs font-medium text-[#786A5B] mb-1">Front Desk Operational Notes</label>
                <textarea
                  rows={2}
                  value={frontDeskNotes}
                  onChange={(e) => setFrontDeskNotes(e.target.value)}
                  placeholder="e.g. Late departure requested, vegetarian breakfast preference, early morning call at 6 AM."
                  className="w-full p-2.5 rounded-xl border border-[#E6D9C5] bg-[#F8F3E9]/30 text-xs sm:text-sm text-[#33271D] outline-none"
                />
              </div>
            </div>
          </div>

          {/* Right Column: Folio Summary & Payment (4 cols) */}
          <div className="lg:col-span-4 space-y-5">
            <div className="bg-[#21180F] text-[#F8F3E9] rounded-3xl p-4 sm:p-5 shadow-xl border border-[#3a2c1f] space-y-4 md:sticky md:top-20">
              <div className="flex items-center justify-between pb-3 border-b border-[#3a2c1f]">
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-[#B18A4A] font-semibold">
                    {channelMode === 'ota' ? 'OTA Billing' : 'Front Desk'}
                  </div>
                  <h3 className="text-lg font-serif font-bold text-white">
                    {channelMode === 'ota' ? 'OTA Booking Folio' : 'Walk-In Stay Folio'}
                  </h3>
                </div>
                <span className="text-[11px] font-mono bg-white/10 px-2.5 py-0.5 rounded-full text-[#B18A4A]">
                  INR (₹)
                </span>
              </div>

              {/* GST Pricing Mode */}
              <div className="bg-[#2a1d13] p-2.5 rounded-2xl border border-[#3a2c1f] space-y-1.5">
                <div className="text-[11px] text-[#E6D9C5]/80 font-medium px-0.5">
                  GST Mode
                </div>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#1a120b] rounded-xl border border-[#3a2c1f]/60">
                  <button
                    type="button"
                    onClick={() => setPricingMode('gst_exclusive')}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                      pricingMode === 'gst_exclusive'
                        ? 'bg-[#8D672F] text-white shadow-sm'
                        : 'text-[#E6D9C5]/60 hover:text-white'
                    }`}
                  >
                    +5% GST Extra
                  </button>
                  <button
                    type="button"
                    onClick={() => setPricingMode('gst_inclusive')}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                      pricingMode === 'gst_inclusive'
                        ? 'bg-[#8D672F] text-white shadow-sm'
                        : 'text-[#E6D9C5]/60 hover:text-white'
                    }`}
                  >
                    GST Inclusive
                  </button>
                </div>
              </div>

              {/* Breakdown */}
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between items-center text-[#E6D9C5]/80">
                  <span>
                    {channelMode === 'ota'
                      ? 'OTA Tariff'
                      : pricingMode === 'gst_inclusive'
                      ? 'Tariff (Incl.)'
                      : 'Room Charge'}{' '}
                    ({numNights} Night{numNights > 1 ? 's' : ''}
                    {effectiveAssignRoomLater
                      ? ` · ${unassignedRoomsCount}R`
                      : selectedRooms.length > 1
                      ? ` · ${selectedRooms.length}R`
                      : ''}
                    )
                  </span>
                  <span className="font-mono text-white font-semibold">
                    ₹{(channelMode === 'ota' ? otaPriceNum : roomSubtotal).toLocaleString('en-IN')}
                  </span>
                </div>
                {channelMode === 'direct' && !effectiveAssignRoomLater && selectedRooms.length > 1 && (
                  <div className="pl-2 space-y-1 text-[11px] text-[#E6D9C5]/70 border-l border-[#8D672F]/50 my-1 font-mono">
                    {selectedRooms.map((sr) => (
                      <div key={sr.roomNumber} className="flex justify-between">
                        <span>#{sr.roomNumber} ({sr.categoryName})</span>
                        <span>₹{((sr.customRate || sr.basePrice) * numNights).toLocaleString('en-IN')}</span>
                      </div>
                    ))}
                  </div>
                )}

                {servicesSubtotal > 0 && (
                  <div className="flex justify-between items-center text-[#E6D9C5]/80">
                    <span>Add-on Services</span>
                    <span className="font-mono text-white font-semibold">₹{servicesSubtotal.toLocaleString('en-IN')}</span>
                  </div>
                )}

                {channelMode === 'direct' && discountAmount > 0 && (
                  <div className="flex justify-between items-center text-emerald-400">
                    <span>Discount</span>
                    <span className="font-mono font-semibold">-₹{discountAmount.toLocaleString('en-IN')}</span>
                  </div>
                )}

                <div className="flex justify-between items-center text-[#E6D9C5]/80">
                  <span>Subtotal</span>
                  <span className="font-mono text-white font-semibold">₹{taxableSubtotal.toLocaleString('en-IN')}</span>
                </div>

                <div className="flex justify-between items-center text-[#E6D9C5]/80">
                  <span>{pricingMode === 'gst_inclusive' ? 'GST (5% incl.)' : 'GST (5%)'}</span>
                  <span className="font-mono text-white font-semibold">₹{taxesInr.toLocaleString('en-IN')}</span>
                </div>

                <div className="pt-2.5 border-t border-[#3a2c1f] flex justify-between items-baseline">
                  <span className="text-xs font-bold text-white uppercase tracking-wider">Total</span>
                  <span className="text-xl font-bold font-mono text-[#B18A4A]">
                    ₹{totalAmountInr.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              {/* Settlement Section */}
              <div className="pt-3 border-t border-[#3a2c1f] space-y-3.5">
                {!requiresCounterPayment ? (
                  <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 space-y-1 text-xs">
                    <div className="flex items-center gap-2 text-emerald-300 font-bold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Prepaid via OTA</span>
                    </div>
                    <p className="text-[11px] text-[#E6D9C5]/80">
                      ₹0 at desk · ₹{totalAmountInr.toLocaleString('en-IN')} logged to OTA Settlements
                    </p>
                  </div>
                ) : (
                <>
                <div className="text-[11px] font-semibold text-[#B18A4A] uppercase tracking-wider">
                  Payment Method *
                </div>

                {/* Counter Options: CASH, UPI, CARD */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('cash');
                      if (!hasManualAmountPaid) setAmountPaid(totalAmountInr.toString());
                    }}
                    className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                      paymentMethod === 'cash'
                        ? 'bg-[#8D672F] text-white border-[#B18A4A] shadow-md ring-1 ring-amber-400/50'
                        : 'border-[#3a2c1f] bg-white/5 text-[#E6D9C5] hover:bg-white/10'
                    }`}
                  >
                    <Banknote className="w-4 h-4 text-amber-300" />
                    <span>CASH</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('upi');
                      if (!hasManualAmountPaid) setAmountPaid(totalAmountInr.toString());
                    }}
                    className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                      paymentMethod === 'upi'
                        ? 'bg-[#8D672F] text-white border-[#B18A4A] shadow-md ring-1 ring-amber-400/50'
                        : 'border-[#3a2c1f] bg-white/5 text-[#E6D9C5] hover:bg-white/10'
                    }`}
                  >
                    <Smartphone className="w-4 h-4 text-amber-300" />
                    <span>UPI / QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('card');
                      if (!hasManualAmountPaid) setAmountPaid(totalAmountInr.toString());
                    }}
                    className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                      paymentMethod === 'card'
                        ? 'bg-[#8D672F] text-white border-[#B18A4A] shadow-md ring-1 ring-amber-400/50'
                        : 'border-[#3a2c1f] bg-white/5 text-[#E6D9C5] hover:bg-white/10'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 text-amber-300" />
                    <span>CARD (POS)</span>
                  </button>
                </div>

                {/* Amount Collected Input with Advance Split Presets */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-[11px] font-medium text-[#E6D9C5]/80">
                      Amount Collected Now (₹) *
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleResetToFullAmount}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer border ${
                          paidAmountNum === totalAmountInr
                            ? 'bg-[#8D672F] text-white border-[#B18A4A]'
                            : 'bg-white/10 text-amber-200 border-white/10 hover:bg-white/20'
                        }`}
                      >
                        Full (₹{totalAmountInr.toLocaleString('en-IN')})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHasManualAmountPaid(true);
                          const half = Math.round(totalAmountInr / 2 / 100) * 100 || Math.round(totalAmountInr / 2);
                          setAmountPaid(String(half));
                        }}
                        className="px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer bg-white/10 text-amber-200 border border-white/10 hover:bg-white/20"
                      >
                        Partial Advance
                      </button>
                      {(isFutureStay || channelMode === 'ota') && (
                        <button
                          type="button"
                          onClick={() => {
                            setHasManualAmountPaid(true);
                            setAmountPaid('0');
                            setHasManualCashTendered(true);
                            setCashTendered(0);
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer border ${
                            paidAmountNum === 0
                              ? 'bg-[#8D672F] text-white border-[#B18A4A]'
                              : 'bg-white/10 text-amber-200 border-white/10 hover:bg-white/20'
                          }`}
                        >
                          ₹0 (Pay at Check-In)
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    id="walkin-amount-collected-input"
                    type="number"
                    min="0"
                    value={amountPaid}
                    onChange={(e) => {
                      setHasManualAmountPaid(true);
                      setAmountPaid(e.target.value);
                    }}
                    placeholder={totalAmountInr.toString()}
                    className="w-full p-2.5 rounded-xl border border-[#3a2c1f] bg-white/10 text-white font-mono text-sm outline-none focus:border-[#B18A4A]"
                  />

                  <div className="grid grid-cols-3 gap-1.5 p-2 rounded-xl bg-black/30 border border-white/10 text-center text-[10px]">
                    <div>
                      <span className="text-[#E6D9C5]/60 block">Total</span>
                      <strong className="font-mono text-white">₹{totalAmountInr.toLocaleString('en-IN')}</strong>
                    </div>
                    <div className="border-x border-white/10">
                      <span className="text-[#E6D9C5]/60 block">Paid Now</span>
                      <strong className="font-mono text-emerald-400">₹{paidAmountNum.toLocaleString('en-IN')}</strong>
                    </div>
                    <div>
                      <span className="text-[#E6D9C5]/60 block">At Check-In</span>
                      <strong className={`font-mono ${balanceDue > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                        ₹{balanceDue.toLocaleString('en-IN')}
                      </strong>
                    </div>
                  </div>

                  {channelMode === 'direct' &&
                    pricingMode === 'gst_exclusive' &&
                    taxesInr > 0 &&
                    paidAmountNum > 0 &&
                    Math.abs(balanceDue - taxesInr) <= 1 && (
                      <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-100 text-[11px] space-y-1.5">
                        <div className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                          <span>
                            <strong>₹{taxesInr.toLocaleString('en-IN')} GST (5%)</strong> will remain due at Check-Out. If{' '}
                            <strong>₹{paidAmountNum.toLocaleString('en-IN')}</strong> already includes GST, switch to GST Inclusive:
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPricingMode('gst_inclusive');
                            setHasManualAmountPaid(false);
                          }}
                          className="w-full py-1.5 px-2.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/40 text-amber-200 font-bold text-[10px] cursor-pointer transition-colors"
                        >
                          Switch to GST Inclusive (₹{rawSubtotal.toLocaleString('en-IN')} Total · ₹0 Due)
                        </button>
                      </div>
                    )}
                  {excessDeposit > 0 && (
                    <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-400/30 text-[11px] text-emerald-300 flex items-center justify-between">
                      <span>Guest Advance Credit:</span>
                      <span className="font-mono font-bold text-emerald-200">+₹{excessDeposit.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  {paymentMethod === 'cash' && paidAmountNum > 0 && activeCashShiftOpen === false && (
                    <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[10px] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>No active cash shift open (posts to Payments Ledger).</span>
                    </div>
                  )}
                </div>

                {/* CASH DYNAMIC PANEL */}
                {paidAmountNum > 0 && paymentMethod === 'cash' && (
                  <div className="p-3 rounded-xl bg-white/5 border border-amber-400/20 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-300 flex items-center justify-center">
                          <Banknote className="w-3.5 h-3.5" />
                        </div>
                        <h4 className="font-bold text-white text-xs">Cash Drawer Collection</h4>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-300 border border-emerald-400/30">
                        ₹{paidAmountNum.toLocaleString('en-IN')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="text-[10px] font-bold text-[#E6D9C5]/80 uppercase block mb-1">
                          Cash Tendered by Guest (₹)
                        </label>
                        <input
                          type="number"
                          value={cashTendered || ''}
                          onChange={(e) => {
                            setHasManualCashTendered(true);
                            setCashTendered(Number(e.target.value));
                          }}
                          placeholder={`e.g. ${paidAmountNum}`}
                          className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#3a2c1f] bg-black/30 text-white outline-none focus:border-amber-400"
                        />
                        {cashTendered > 0 && cashTendered < paidAmountNum && (
                          <p className="text-[10px] text-amber-400 font-medium mt-1">
                            ⚠️ Tendered amount is less than counter collection.
                          </p>
                        )}
                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                          {Array.from(
                            new Set(
                              paidAmountNum > 0
                                ? [
                                    paidAmountNum,
                                    Math.ceil(paidAmountNum / 500) * 500,
                                    Math.ceil(paidAmountNum / 1000) * 1000,
                                  ]
                                : []
                            )
                          ).map((presetAmt) => (
                            <button
                              key={presetAmt}
                              type="button"
                              onClick={() => {
                                setHasManualCashTendered(true);
                                setCashTendered(presetAmt);
                              }}
                              className="px-2 py-0.5 rounded text-[10px] font-bold bg-white/10 hover:bg-white/20 text-amber-200 cursor-pointer"
                            >
                              {presetAmt === paidAmountNum ? `Exact ₹${presetAmt}` : `₹${presetAmt}`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-black/40 border border-white/10 flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-bold text-[#E6D9C5]/70 uppercase block">Change to Return to Guest:</span>
                          <span className={`text-base font-bold font-mono ${cashTendered >= paidAmountNum ? 'text-emerald-400' : 'text-stone-400'}`}>
                            ₹ {changeToReturn.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <span className="text-[10px] text-emerald-300 flex items-center gap-1 mt-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>Ready to deposit ₹{paidAmountNum.toLocaleString('en-IN')} in cash register</span>
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* UPI DYNAMIC PANEL */}
                {paidAmountNum > 0 && paymentMethod === 'upi' && (
                  <div className="p-3 rounded-xl bg-white/5 border border-amber-400/20 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-300 flex items-center justify-center">
                          <Smartphone className="w-3.5 h-3.5" />
                        </div>
                        <h4 className="font-bold text-white text-xs">UPI &amp; QR Collection</h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowUpiQr(!showUpiQr)}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-white/10 hover:bg-white/20 text-amber-200 border border-white/10 flex items-center gap-1 cursor-pointer"
                      >
                        <QrCode className="w-3 h-3 text-amber-300" />
                        <span>{showUpiQr ? 'Hide QR' : 'Show QR'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      {showUpiQr && (
                        <div className="p-3 rounded-xl bg-black/40 border border-amber-400/30 flex flex-col items-center text-center">
                          <span className="text-[9px] uppercase font-bold text-amber-200/80 tracking-wider mb-1">
                            Scan to Pay ₹{paidAmountNum.toLocaleString('en-IN')}
                          </span>
                          <div className="bg-white p-2 rounded-xl shadow-md">
                            {upiQrDataUrl ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={upiQrDataUrl}
                                alt="Sri Tayi Grand Front Desk UPI QR"
                                className="w-28 h-28 rounded-lg"
                              />
                            ) : (
                              <div className="w-28 h-28 flex items-center justify-center text-stone-500">
                                <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
                              </div>
                            )}
                          </div>
                          <div className="mt-2 flex items-center gap-1.5 text-[10px] font-mono text-amber-200">
                            <span>UPI ID: <strong>sritayigrand@icici</strong></span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText('sritayigrand@icici');
                                setUpiCopied(true);
                                setTimeout(() => setUpiCopied(false), 2000);
                              }}
                              className="p-1 rounded hover:bg-white/20 text-amber-300 transition-colors cursor-pointer"
                              title="Copy UPI ID"
                            >
                              {upiCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-3">
                        <div>
                          <label className="text-[10px] font-bold text-[#E6D9C5]/80 uppercase block mb-1">
                            12-Digit UPI UTR / Transaction ID (Optional)
                          </label>
                          <input
                            type="text"
                            value={upiUtr}
                            onChange={(e) => setUpiUtr(e.target.value)}
                            placeholder="e.g. 412890123456"
                            maxLength={22}
                            className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#3a2c1f] bg-black/30 text-white outline-none focus:border-amber-400"
                          />
                          <span className="text-[10px] text-[#E6D9C5]/60 mt-0.5 block">
                            Verify 12-digit UTR from guest PhonePe / GPay screen
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setUpiConfirmed(!upiConfirmed)}
                          className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                            upiConfirmed
                              ? 'bg-emerald-600 text-white border-emerald-500'
                              : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40 hover:bg-emerald-500/30'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{upiConfirmed ? 'UPI Payment Verified' : 'Mark UPI Verified'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* CARD DYNAMIC PANEL */}
                {paidAmountNum > 0 && paymentMethod === 'card' && (
                  <div className="p-3 rounded-xl bg-white/5 border border-amber-400/20 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-lg bg-blue-500/20 text-blue-300 flex items-center justify-center">
                          <CreditCard className="w-3.5 h-3.5" />
                        </div>
                        <h4 className="font-bold text-white text-xs">POS Card Terminal</h4>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-300 border border-blue-400/30">
                        ₹{paidAmountNum.toLocaleString('en-IN')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <div>
                        <label className="text-[10px] font-bold text-[#E6D9C5]/80 uppercase block mb-1">Card Network *</label>
                        <select
                          value={cardNetwork}
                          onChange={(e) => setCardNetwork(e.target.value)}
                          className="w-full text-xs font-bold p-2.5 rounded-lg border border-[#3a2c1f] bg-black/40 text-white outline-none focus:border-amber-400"
                        >
                          <option value="Visa">Visa Card</option>
                          <option value="Mastercard">Mastercard</option>
                          <option value="RuPay">RuPay (Domestic)</option>
                          <option value="Amex">American Express</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-[#E6D9C5]/80 uppercase block mb-1">Card Last 4 Digits</label>
                        <input
                          type="text"
                          maxLength={4}
                          value={cardLast4}
                          onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, ''))}
                          placeholder="e.g. 4242"
                          className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#3a2c1f] bg-black/40 text-white outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-[#E6D9C5]/80 uppercase block mb-1">POS Approval Auth Code</label>
                        <input
                          type="text"
                          value={cardAuthCode}
                          onChange={(e) => setCardAuthCode(e.target.value)}
                          placeholder="e.g. AUTH-88291"
                          className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#3a2c1f] bg-black/40 text-white outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-white/10">
                      <span className="text-[10px] text-[#E6D9C5]/70">
                        Charge <strong>₹{paidAmountNum.toLocaleString('en-IN')}</strong> on POS
                      </span>
                      <button
                        type="button"
                        onClick={() => setCardConfirmed(!cardConfirmed)}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                          cardConfirmed
                            ? 'bg-blue-600 text-white border-blue-500'
                            : 'bg-blue-500/20 text-blue-300 border-blue-400/40 hover:bg-blue-500/30'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{cardConfirmed ? 'POS Charge Authorized' : 'Mark POS Authorized'}</span>
                      </button>
                    </div>
                  </div>
                )}
                </>
                )}
                {/* Instant Check-In Toggle */}
                <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-start space-x-2.5">
                  <input
                    type="checkbox"
                    id="instantCheckIn"
                    disabled={isFutureStay}
                    checked={!isFutureStay && instantCheckIn}
                    onChange={(e) => setInstantCheckIn(e.target.checked)}
                    className="mt-0.5 accent-[#8D672F] w-4 h-4 cursor-pointer disabled:opacity-50"
                  />
                  <label htmlFor="instantCheckIn" className="text-xs text-[#E6D9C5] cursor-pointer">
                    <span className="font-bold text-white flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {isFutureStay ? `Advance Reservation (${checkInDate})` : 'Check In Immediately'}
                      </span>
                    </span>
                    <span className="text-[11px] text-[#E6D9C5]/75">
                      {isFutureStay
                        ? effectiveAssignRoomLater
                          ? `${unassignedRoomsCount} room(s) held · Assign at check-in`
                          : `Room(s) #${selectedRooms.map((r) => r.roomNumber).join(', #') || selectedRoomNumber || '...'} reserved`
                        : selectedRooms.length > 1
                        ? `Check in ${selectedRooms.length} rooms (#${selectedRooms.map((r) => r.roomNumber).join(', #')}) now`
                        : `Check in Room #${selectedRoomNumber || '...'} now`}
                    </span>
                  </label>
                </div>

                {/* Inline Error directly above Submit CTA so desktop staff never miss failures */}
                <InlineModalError message={error} onDismiss={() => setError(null)} />

                {!effectiveAssignRoomLater && !selectedRoomNumber && selectedRooms.length === 0 && (
                  <p className="text-[11px] text-amber-200/90 bg-amber-950/50 border border-amber-500/30 rounded-xl px-3 py-2 text-center">
                    Select an available clean physical room in the left panel (or choose &quot;Assign Room Later&quot; for future check-in dates).
                  </p>
                )}

                {/* Submit CTA */}
                <button
                  type="submit"
                  disabled={submitting || (!effectiveAssignRoomLater && !selectedRoomNumber && selectedRooms.length === 0)}
                  className="w-full py-4 rounded-full bg-[#8D672F] hover:bg-[#B18A4A] disabled:opacity-50 text-white text-xs uppercase tracking-widest font-bold shadow-xl transition-all flex items-center justify-center space-x-2 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Saving Reservation...</span>
                    </>
                  ) : (
                    <>
                      <span>
                        {channelMode === 'ota'
                          ? !isFutureStay && instantCheckIn
                            ? 'Complete OTA Walk-In & Check-In'
                            : 'Confirm OTA Advance Reservation'
                          : !isFutureStay && instantCheckIn
                          ? 'Complete Walk-In & Check-In'
                          : 'Confirm Advance Reservation'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Sticky Mobile Reception Action Bar (< md) */}
      {!createdReservation && (
        <div className="md:hidden fixed bottom-[calc(3.625rem+env(safe-area-inset-bottom,0px))] left-0 right-0 z-30 bg-[#21180F]/95 backdrop-blur-md border-t border-[#3a2c1f] px-4 py-2.5 shadow-2xl space-y-2">
          {error && (
            <div className="max-w-md mx-auto">
              <InlineModalError message={error} onDismiss={() => setError(null)} className="py-2" />
            </div>
          )}
          <div className="flex items-center justify-between gap-3 max-w-md mx-auto">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#B18A4A] font-semibold">Total Folio</div>
              <div className="text-base font-serif font-bold text-white tabular-nums">
                ₹{totalAmountInr.toLocaleString('en-IN')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const form = document.querySelector('form');
                if (form) form.requestSubmit();
              }}
              disabled={submitting || (!effectiveAssignRoomLater && !selectedRoomNumber && selectedRooms.length === 0)}
              className="px-5 py-2.5 rounded-full bg-[#8D672F] active:bg-[#6D4E21] text-white text-xs font-bold uppercase tracking-wider shadow-md flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <span>
                    {isFutureStay
                      ? effectiveAssignRoomLater
                        ? `Reserve ${unassignedRoomsCount} Room${unassignedRoomsCount > 1 ? 's' : ''}`
                        : `Reserve #${selectedRoomNumber || '...'}`
                      : selectedRooms.length > 1
                      ? `Check In ${selectedRooms.length} Rooms`
                      : `Check In #${selectedRoomNumber || '...'}`}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Reception Standee Generator Modal */}
      <ReceptionStandeeModal
        isOpen={isStandeeModalOpen}
        onClose={() => setIsStandeeModalOpen(false)}
      />

      {/* Assign Room & Key Handover Modal (For live QR queue items) */}
      {selectedQueueItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-[#E6D9C5] space-y-4 max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6D9C5]">
              <h3 className="font-serif font-bold text-base text-[#33271D] flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#8D672F]" />
                <span>Assign Key: {selectedQueueItem.guest_name}</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedQueueItem(null)}
                className="p-1.5 rounded-full hover:bg-stone-100 text-stone-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#F8F3E9] p-3.5 rounded-xl space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-[#786A5B]">Booking Ref:</span>
                <span className="font-mono font-bold text-[#33271D]">{selectedQueueItem.booking_reference}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#786A5B]">Category:</span>
                <span className="font-bold text-[#8D672F]">{selectedQueueItem.category_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#786A5B]">Total Folio:</span>
                <span className="font-bold text-[#33271D]">₹{selectedQueueItem.total_amount?.toLocaleString('en-IN')}</span>
              </div>
            </div>

            {/* PROMINENT GOVERNMENT ID STATUTORY CHECK IN MODAL */}
            <div className="bg-amber-50 rounded-2xl p-3.5 border-2 border-amber-300 space-y-1.5 shadow-sm">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-amber-950 flex items-center gap-1.5 uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4 text-amber-700" />
                  <span>Statutory Government ID Proof ({selectedQueueItem.id_proof_type?.replace(/_/g, ' ').toUpperCase() || 'GOVT ID'})</span>
                </span>
                <span className="text-[10px] bg-amber-300 text-amber-950 font-black px-2 py-0.5 rounded-full uppercase tracking-wider">
                  Mandatory Verification
                </span>
              </div>
              <div className="font-mono font-black text-sm text-[#21180F] tracking-widest bg-white p-2.5 rounded-xl border border-amber-300 flex items-center justify-between">
                <span>{selectedQueueItem.id_proof_number || 'NO ID NUMBER RECORDED'}</span>
                <span className="text-[10px] font-sans font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                  Cross-verify with physical copy
                </span>
              </div>
            </div>

            <form onSubmit={handleAssignAndHandover} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#33271D] mb-1">
                  Select Available Clean Room:
                </label>
                <select
                  value={assignRoomNumber}
                  onChange={(e) => setAssignRoomNumber(e.target.value)}
                  required
                  className="w-full p-2.5 rounded-xl border border-[#E6D9C5] text-xs text-[#33271D] bg-white focus:outline-none focus:ring-1 focus:ring-[#8D672F]"
                >
                  <option value="">-- Choose Physical Room --</option>
                  {physicalRooms
                    .filter((pr) => isRoomCleanAndAvailable(pr, maintenanceTickets))
                    .map((pr) => (
                      <option key={pr.id} value={pr.room_number}>
                        Room {pr.room_number} (Floor {pr.floor_number} - {categories.find((c) => isCategoryMatch(c.id, pr.category_id))?.name || 'AC Room'})
                      </option>
                    ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedQueueItem(null)}
                  className="px-4 py-2 rounded-xl border border-[#E6D9C5] text-xs font-semibold text-[#786A5B] hover:bg-stone-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigningKey || !assignRoomNumber}
                  className="px-5 py-2.5 rounded-xl bg-[#8D672F] hover:bg-[#6D4E21] text-white text-xs font-semibold shadow-md disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{assigningKey ? 'Assigning...' : 'Hand Over Key'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
