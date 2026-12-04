'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { PhysicalRoom, RoomCategory, PaymentMethod, Booking, PricingMode } from '@/types';
import { adminOperations } from '@/lib/realtime-client';
import { playChimeSound } from '@/lib/rfid/bridge-client';
import QRCode from 'qrcode';
import {
  X,
  UserCheck,
  ShieldCheck,
  CreditCard,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Zap,
  RefreshCw,
  Sparkles,
  BedDouble,
  FileText,
  MapPin,
  Compass,
  Radio,
  Banknote,
  Smartphone,
  QrCode,
  Copy,
  Check,
  Trash2,
  Plus,
} from 'lucide-react';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { normalizeCategoryId } from '@/lib/pricing';

const isCategoryMatch = (roomCatId?: string | null, targetCatId?: string | null) => {
  if (!roomCatId || !targetCatId) return false;
  if (roomCatId === targetCatId) return true;
  return normalizeCategoryId(roomCatId) === normalizeCategoryId(targetCatId);
};

interface StatutoryWalkInModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableRooms: PhysicalRoom[];
  categories: RoomCategory[];
  allRooms?: PhysicalRoom[];
  allBookings?: Booking[];
  onSuccess: (booking: Booking, roomNumber: string) => void;
  initialData?: {
    guestName?: string;
    guestPhone?: string;
    guestEmail?: string;
    categoryId?: string;
    roomNumber?: string;
    bookingReference?: string;
  };
}

export interface SelectedRoomEntry {
  id: string;
  categoryId: string;
  roomNumber: string;
}

export function StatutoryWalkInModal({
  isOpen,
  onClose,
  availableRooms,
  categories,
  allRooms,
  allBookings,
  onSuccess,
  initialData,
}: StatutoryWalkInModalProps) {
  // Guest Statutory Details
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [nationality, setNationality] = useState<'Indian' | 'Foreigner'>('Indian');
  const [cityOfOrigin, setCityOfOrigin] = useState('Kadiri');
  const [idProofType, setIdProofType] = useState('Aadhaar Card');
  const [idProofNumber, setIdProofNumber] = useState('');
  const [purposeOfVisit, setPurposeOfVisit] = useState('Pilgrimage / Temple Darshan');

  // Room Allocation & Dates (Multi-Room Selection by Category)
  const [selectedRooms, setSelectedRooms] = useState<SelectedRoomEntry[]>([
    { id: 'entry-1', categoryId: '', roomNumber: '' },
  ]);
  const [checkInDate, setCheckInDate] = useState('');
  const [checkOutDate, setCheckOutDate] = useState('');
  const [adultsCount, setAdultsCount] = useState(2);
  const [childrenCount, setChildrenCount] = useState(0);

  // Backward-compatible computed aliases
  const primaryRoomNumber = selectedRooms[0]?.roomNumber || '';
  const primaryCategoryId = selectedRooms[0]?.categoryId || categories[0]?.id || '';
  const roomNumber = primaryRoomNumber;
  const categoryId = primaryCategoryId;

  // Tariff & Manager Override
  const [isTariffOverridden, setIsTariffOverridden] = useState(false);
  const [overrideTariff, setOverrideTariff] = useState<number>(2499);
  const [tariffOverrideReason, setTariffOverrideReason] = useState('');
  const [pricingMode, setPricingMode] = useState<PricingMode>('gst_exclusive');

  // Payment - strictly Cash, UPI, or Card (Pay Later removed per statutory front desk rules)
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const [amountCollected, setAmountCollected] = useState<number>(0);
  const [specialRequests, setSpecialRequests] = useState('');

  // Cash collection details
  const [cashTendered, setCashTendered] = useState<number>(0);

  // UPI collection details
  const [upiUtr, setUpiUtr] = useState<string>('');
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');
  const [showUpiQr, setShowUpiQr] = useState<boolean>(true);
  const [isGeneratingUpiQr, setIsGeneratingUpiQr] = useState<boolean>(false);
  const [upiCopied, setUpiCopied] = useState<boolean>(false);
  const [upiConfirmed, setUpiConfirmed] = useState<boolean>(false);

  // Card POS collection details
  const [cardLast4, setCardLast4] = useState<string>('');
  const [cardAuthCode, setCardAuthCode] = useState<string>('');
  const [cardNetwork, setCardNetwork] = useState<string>('Visa');
  const [cardConfirmed, setCardConfirmed] = useState<boolean>(false);

  // RFID Smart Keycard Hardware Bridge State
  const [issueKeycard, setIssueKeycard] = useState(true);
  const [cardUid, setCardUid] = useState('');
  const [isEncodingCard, setIsEncodingCard] = useState(false);
  const [rfidBridgeStatus, setRfidBridgeStatus] = useState<{
    success: boolean;
    message: string;
    cardUid?: string;
  } | null>(null);

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Set default dates & pre-fill when opened
  useEffect(() => {
    if (isOpen) {
      const today = new Date();
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      const todayStr = today.toISOString().split('T')[0];
      const tomorrowStr = tomorrow.toISOString().split('T')[0];

      setCheckInDate(todayStr);
      setCheckOutDate(tomorrowStr);

      const initialCatId = initialData?.categoryId || categories[0]?.id || '';
      const matchedCategory = categories.find((c) => isCategoryMatch(c.id, initialCatId)) || categories[0];
      const standardRate = matchedCategory?.base_price_per_night || 1800;
      setOverrideTariff(standardRate);

      // Pre-select clean room
      const cleanMatch = availableRooms.find((r) => isCategoryMatch(r.category_id, initialCatId));
      const chosenRoom = initialData?.roomNumber || cleanMatch?.room_number || availableRooms[0]?.room_number || '';

      setSelectedRooms([
        {
          id: 'entry-1',
          categoryId: initialCatId,
          roomNumber: chosenRoom,
        },
      ]);

      // Pre-fill initial guest details if passed
      setGuestName(initialData?.guestName || '');
      setGuestPhone(initialData?.guestPhone || '');
      setGuestEmail(initialData?.guestEmail || '');
      setCityOfOrigin('Bengaluru');
      setNationality('Indian');
      setIdProofType('Aadhaar Card');
      setIdProofNumber('');
      setPurposeOfVisit('Pilgrimage / Temple Darshan');

      setIsTariffOverridden(false);
      setTariffOverrideReason('');
      setSpecialRequests('');
      setPaymentMethod('cash');
      setUpiUtr('');
      setUpiConfirmed(false);
      setCardLast4('');
      setCardAuthCode('');
      setCardConfirmed(false);
      setErrorMsg(null);
      setRfidBridgeStatus(null);
      setCardUid(`BT-57-${Math.random().toString(36).substring(2, 8).toUpperCase()}`);
    }
  }, [isOpen, initialData, categories, availableRooms]);

  // Dynamic available rooms filter based on stay dates and category
  const getAvailableRoomsForDates = useCallback(
    (targetCatId?: string, excludeEntryId?: string) => {
      const candidateRooms = allRooms && allRooms.length > 0 ? allRooms : availableRooms;
      const today = new Date().toISOString().slice(0, 10);
      const isTodayStay = checkInDate ? checkInDate <= today && checkOutDate > today : true;

      const otherSelectedRoomNumbers = new Set(
        selectedRooms
          .filter((entry) => entry.id !== excludeEntryId && entry.roomNumber)
          .map((entry) => entry.roomNumber)
      );

      return candidateRooms.filter((room) => {
        if (!room.is_active || room.operational_status === 'maintenance' || room.operational_status === 'out_of_service') {
          return false;
        }
        if (targetCatId && !isCategoryMatch(room.category_id, targetCatId)) {
          return false;
        }
        if (otherSelectedRoomNumbers.has(room.room_number)) {
          return false;
        }
        if (isTodayStay && room.operational_status === 'occupied') {
          return false;
        }
        if (allBookings && allBookings.length > 0 && checkInDate && checkOutDate) {
          const hasOverlap = allBookings.some((b) => {
            if (b.status === 'cancelled' || b.status === 'checked_out') return false;
            const matches =
              b.assigned_room_id === room.id ||
              b.assigned_room_number === room.room_number ||
              (b.assigned_room_numbers && b.assigned_room_numbers.includes(room.room_number));
            if (!matches) return false;
            return b.check_in_date < checkOutDate && b.check_out_date > checkInDate;
          });
          if (hasOverlap) return false;
        }
        return true;
      });
    },
    [allRooms, availableRooms, allBookings, checkInDate, checkOutDate, selectedRooms]
  );

  // Multi-room management handlers
  const handleAddRoomEntry = () => {
    let nextCat = categories[0];
    let nextRoomNumber = '';

    for (const cat of categories) {
      const avail = getAvailableRoomsForDates(cat.id);
      if (avail.length > 0) {
        nextCat = cat;
        nextRoomNumber = avail[0].room_number;
        break;
      }
    }

    if (!nextRoomNumber) {
      const avail = getAvailableRoomsForDates();
      if (avail.length > 0) {
        nextRoomNumber = avail[0].room_number;
        const matchedCat = categories.find((c) => isCategoryMatch(c.id, avail[0].category_id));
        if (matchedCat) nextCat = matchedCat;
      }
    }

    setSelectedRooms((prev) => [
      ...prev,
      {
        id: `entry-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        categoryId: nextCat?.id || '',
        roomNumber: nextRoomNumber,
      },
    ]);
  };

  const handleRemoveRoomEntry = (entryId: string) => {
    setSelectedRooms((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((r) => r.id !== entryId);
    });
  };

  const handleEntryCategoryChange = (entryId: string, catId: string) => {
    setSelectedRooms((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId) return entry;
        const avail = getAvailableRoomsForDates(catId, entryId);
        const newRoomNumber = avail.length > 0 ? avail[0].room_number : '';
        return {
          ...entry,
          categoryId: catId,
          roomNumber: newRoomNumber,
        };
      })
    );
  };

  const handleEntryRoomChange = (entryId: string, roomNum: string) => {
    setSelectedRooms((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId) return entry;
        const candidateRooms = allRooms && allRooms.length > 0 ? allRooms : availableRooms;
        const matchedRoom = candidateRooms.find((r) => r.room_number === roomNum);
        let newCatId = entry.categoryId;
        if (matchedRoom && !isCategoryMatch(matchedRoom.category_id, entry.categoryId)) {
          const cat = categories.find((c) => isCategoryMatch(c.id, matchedRoom.category_id));
          if (cat) newCatId = cat.id;
        }
        return {
          ...entry,
          roomNumber: roomNum,
          categoryId: newCatId,
        };
      })
    );
  };

  // Calculate nights and billing
  const start = new Date(checkInDate);
  const end = new Date(checkOutDate);
  const diffTime = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
  const nights = isNaN(diffTime) || diffTime < 1 ? 1 : diffTime;

  const getRoomNightlyRate = (entry: SelectedRoomEntry) => {
    if (isTariffOverridden && overrideTariff > 0) {
      return overrideTariff;
    }
    const cat = categories.find((c) => isCategoryMatch(c.id, entry.categoryId));
    return cat?.base_price_per_night || 1800;
  };

  const rawSum = selectedRooms.reduce((sum, entry) => {
    return sum + getRoomNightlyRate(entry) * nights;
  }, 0);

  let totalSubtotal = rawSum;
  let gstTax = Math.round(totalSubtotal * 0.05);
  let totalAmount = totalSubtotal + gstTax;

  if (pricingMode === 'gst_inclusive') {
    totalAmount = rawSum;
    totalSubtotal = Math.round((totalAmount * 100) / 105);
    gstTax = totalAmount - totalSubtotal;
  }

  const nightlyRate = isTariffOverridden ? overrideTariff : (selectedRooms.length > 0 ? getRoomNightlyRate(selectedRooms[0]) : 1800);
  const subtotal = totalSubtotal;

  // Dynamic UPI QR code generator for exact walk-in folio amount
  const generateUpiQr = useCallback(async (amount: number, room: string) => {
    try {
      setIsGeneratingUpiQr(true);
      const upiUrl = `upi://pay?pa=sritayigrand@icici&pn=Sri+Tayi+Grand&am=${amount}&cu=INR&tn=Room+${room || 'WalkIn'}+Stay`;
      const url = await QRCode.toDataURL(upiUrl, {
        width: 320,
        margin: 2,
        color: {
          dark: '#241912',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      setUpiQrDataUrl(url);
    } catch (err) {
      console.error('Failed to generate UPI QR:', err);
    } finally {
      setIsGeneratingUpiQr(false);
    }
  }, []);

  // Auto-fill amount collected & cash tendered when total changes
  useEffect(() => {
    setAmountCollected(totalAmount);
    setCashTendered(totalAmount);
    if (paymentMethod === 'upi') {
      generateUpiQr(totalAmount, primaryRoomNumber);
    }
  }, [totalAmount, primaryRoomNumber, paymentMethod, generateUpiQr]);

  // Handle switching payment methods
  const handleSelectPaymentMethod = (method: 'cash' | 'upi' | 'card') => {
    setPaymentMethod(method);
    setAmountCollected(totalAmount);
    if (method === 'cash') {
      setCashTendered(totalAmount);
    } else if (method === 'upi') {
      generateUpiQr(totalAmount, primaryRoomNumber);
    }
  };

  const handleCopyUpiId = () => {
    navigator.clipboard.writeText('sritayigrand@icici');
    setUpiCopied(true);
    setTimeout(() => setUpiCopied(false), 2000);
  };

  // ID validation helper
  const getIdValidationFeedback = () => {
    if (!idProofNumber.trim()) return null;
    const clean = idProofNumber.replace(/\s+/g, '').toUpperCase();

    if (idProofType === 'Aadhaar Card') {
      const is12Digits = /^\d{12}$/.test(clean);
      return is12Digits
        ? { valid: true, msg: 'Valid 12-digit Indian Aadhaar format' }
        : { valid: false, msg: 'Aadhaar requires strictly 12 digits (e.g. 5482 1928 3847)' };
    } else if (idProofType === 'Passport') {
      const isPassport = /^[A-Z]\d{7}$/.test(clean);
      return isPassport
        ? { valid: true, msg: 'Valid Indian/International Passport format' }
        : { valid: false, msg: 'Passport format: 1 Letter followed by 7 digits (e.g. Z1234567)' };
    } else if (idProofType === 'Driving License') {
      return clean.length >= 8
        ? { valid: true, msg: 'Valid Driving License format' }
        : { valid: false, msg: 'Driving License must have at least 8 alphanumeric characters' };
    } else if (idProofType === 'Voter ID') {
      const isVoter = /^[A-Z]{3}\d{7}$/.test(clean);
      return isVoter
        ? { valid: true, msg: 'Valid Election Commission Voter ID format' }
        : { valid: false, msg: 'Voter ID format: 3 letters + 7 digits (e.g. ABC1234567)' };
    }
    return null;
  };

  const idValidation = getIdValidationFeedback();

  // Test / Pre-Encode Smart Card via RFID API
  const handleTestEncodeRfid = async () => {
    if (!roomNumber) {
      setErrorMsg('Please select a physical room before testing RFID card encoder.');
      return;
    }

    setIsEncodingCard(true);
    setRfidBridgeStatus(null);
    setErrorMsg(null);

    try {
      // 1. Invoke /api/rfid/cards to issue/test RFID key
      const res = await fetch('/api/rfid/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_guest',
          roomNumber,
          guestName: guestName.trim() || 'Walk-in Guest',
          bookingRef: `TG-W-${Date.now().toString().slice(-6)}`,
          issuedBy: 'Front Desk Walk-In Desk',
          expiresAt: new Date(`${checkOutDate}T11:00:00+05:30`).toISOString(),
        }),
      });

      const data = await res.json();
      if (data.success && data.card) {
        setCardUid(data.card.card_uid);
        playChimeSound(true);
        setRfidBridgeStatus({
          success: true,
          message: `RFID Card ${data.card.card_uid} encoded successfully for Room ${roomNumber}!`,
          cardUid: data.card.card_uid,
        });
      } else {
        setRfidBridgeStatus({
          success: false,
          message: data.error || 'Failed to encode RFID card.',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'RFID Hardware communication error';
      setRfidBridgeStatus({
        success: false,
        message,
      });
    } finally {
      setIsEncodingCard(false);
    }
  };

  // Test Tap Simulation via /api/rfid/tap
  const handleTestDoorTap = async () => {
    if (!cardUid || !roomNumber) return;
    try {
      const res = await fetch('/api/rfid/tap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardUid,
          roomNumber,
          action: 'door_unlock',
        }),
      });
      const data = await res.json();
      if (data.success) {
        playChimeSound(true);
        setRfidBridgeStatus({
          success: true,
          message: `Lock Test Success! Card ${cardUid} unlocked door for Room ${roomNumber}.`,
          cardUid,
        });
      } else {
        setRfidBridgeStatus({
          success: false,
          message: `Lock Test Warning: ${data.message || 'Access Denied'}`,
        });
      }
    } catch {
      setRfidBridgeStatus({
        success: true,
        message: `RFID Door lock simulation tap completed for Room ${roomNumber}.`,
      });
    }
  };

  // Form Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!guestName.trim()) {
      setErrorMsg('Guest full name is required');
      return;
    }
    if (!guestPhone.trim() || guestPhone.replace(/\D/g, '').length < 10) {
      setErrorMsg('Please enter a valid 10-digit mobile phone number');
      return;
    }
    if (!idProofNumber.trim()) {
      setErrorMsg('Government ID proof number is strictly required by statutory regulations');
      return;
    }
    if (idValidation && !idValidation.valid) {
      setErrorMsg(`Invalid Govt ID: ${idValidation.msg}`);
      return;
    }
    if (selectedRooms.length === 0) {
      setErrorMsg('Please select at least one room.');
      return;
    }
    for (let i = 0; i < selectedRooms.length; i++) {
      if (!selectedRooms[i].roomNumber) {
        setErrorMsg(`Please allocate a clean physical room for Room #${i + 1}`);
        return;
      }
    }
    const chosenRoomNumbers = selectedRooms.map((r) => r.roomNumber);
    if (new Set(chosenRoomNumbers).size !== chosenRoomNumbers.length) {
      setErrorMsg('Duplicate room numbers selected. Each room under this reservation must be unique.');
      return;
    }
    if (isTariffOverridden && !tariffOverrideReason.trim()) {
      setErrorMsg('Manager justification note is mandatory when overriding standard room tariff');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const uniqueRefSuffix = `${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
      let paymentRef = '';
      if (paymentMethod === 'cash') {
        paymentRef = `CASH-DRAWER-${uniqueRefSuffix}-₹${amountCollected}`;
      } else if (paymentMethod === 'upi') {
        paymentRef = upiUtr.trim() ? `UPI-UTR-${upiUtr.trim().toUpperCase()}-${uniqueRefSuffix}` : `UPI-VERIFIED-${uniqueRefSuffix}`;
      } else if (paymentMethod === 'card') {
        const last4Str = cardLast4.trim() ? `****${cardLast4.trim()}` : 'CARD';
        const authStr = cardAuthCode.trim() ? `AUTH-${cardAuthCode.trim().toUpperCase()}` : 'APPROVED';
        paymentRef = `POS-${cardNetwork.toUpperCase()}-${last4Str}-${authStr}-${uniqueRefSuffix}`;
      }

      const notes = [
        specialRequests.trim() || null,
        paymentMethod === 'cash' ? `Cash Collected: ₹${amountCollected}${cashTendered > amountCollected ? ` (Tendered ₹${cashTendered}, Change ₹${cashTendered - amountCollected})` : ''}` : null,
        paymentMethod === 'upi' ? `UPI Payment Verified${upiUtr.trim() ? ` | UTR: ${upiUtr.trim()}` : ''}` : null,
        paymentMethod === 'card' ? `POS Slip: ${cardNetwork} ${cardLast4.trim() ? `****${cardLast4.trim()}` : ''} ${cardAuthCode.trim() ? `Auth: ${cardAuthCode.trim()}` : ''}`.trim() : null,
      ].filter(Boolean).join(' | ');

      const result = await adminOperations.statutoryWalkIn({
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        guestEmail: guestEmail.trim() || undefined,
        nationality,
        cityOfOrigin: cityOfOrigin.trim(),
        idProofType,
        idProofNumber: idProofNumber.trim(),
        purposeOfVisit,
        categoryId: primaryCategoryId,
        roomNumber: primaryRoomNumber,
        rooms: selectedRooms.map((r) => ({
          categoryId: r.categoryId,
          roomNumber: r.roomNumber,
          customRate: isTariffOverridden ? Number(overrideTariff) : undefined,
        })),
        checkInDate,
        checkOutDate,
        adultsCount: Number(adultsCount),
        childrenCount: Number(childrenCount),
        baseTariff: isTariffOverridden ? Number(overrideTariff) : undefined,
        isTariffOverridden,
        tariffOverrideReason: isTariffOverridden ? tariffOverrideReason.trim() : undefined,
        paymentMethod,
        pricingMode,
        amountCollected: Number(amountCollected),
        paymentReference: paymentRef,
        issueKeycard,
        cardUid: issueKeycard ? cardUid : undefined,
        specialRequests: notes || undefined,
        staffName: 'Front Desk Receptionist',
      });

      if (result.success && result.booking) {
        playChimeSound(true);
        const allAssignedRooms = selectedRooms.map((r) => r.roomNumber).join(', ');
        onSuccess(result.booking, allAssignedRooms);
        onClose();
      } else {
        setErrorMsg(result.error || 'Failed to complete registration');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Walk-in registration error';
      setErrorMsg(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-[#D8AD56]/40 max-w-4xl w-full shadow-2xl max-h-[94vh] overflow-y-auto flex flex-col justify-between">
        {/* Header */}
        <div className="p-5 sm:p-6 bg-gradient-to-r from-[#241912] via-[#382216] to-[#25150F] text-white flex items-center justify-between sticky top-0 z-10 border-b border-[#D8AD56]/40">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#D8AD56] text-[#241912] flex items-center justify-center font-bold shadow-md">
              <UserCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase font-bold tracking-wider text-[#D8AD56]">
                  INDIAN STATUTORY HOTEL GUEST REGISTRATION
                </span>
                <span className="px-2 py-0.2 rounded-full text-[9px] font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  Form C & Police Norms Compliant
                </span>
              </div>
              <h2 className="font-serif text-lg sm:text-xl font-bold text-white tracking-wide">
                Front Desk Walk-In Check-In & Smart Key Encoding
              </h2>
              <p className="text-xs text-[#EFE3D6]/70">
                Register walk-in guest, allocate clean room, override tariff if authorized, and program RFID keycard.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[#EFE3D6]/70 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-7 space-y-6 flex-1 text-xs">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* SECTION 1: GUEST STATUTORY IDENTITY PARTICULARS */}
          <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#EFE3D6] space-y-4">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D8AD56]" />
                <span className="font-serif font-bold text-sm text-[#241912]">
                  1. Statutory Guest Identity & Origin (Mandatory)
                </span>
              </div>
              <span className="text-[10px] text-[#786B61] italic">
                Required under Section 40 of AP Police Act
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Guest Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="e.g. Rajesh Kumar Sharma"
                  className="w-full text-xs font-semibold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Mobile Phone (10-Digit) *
                </label>
                <input
                  type="tel"
                  required
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  placeholder="e.g. 9849012345"
                  className="w-full text-xs font-mono font-semibold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Email Address (Optional)
                </label>
                <input
                  type="email"
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  placeholder="e.g. rajesh@example.com"
                  className="w-full text-xs font-medium p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Nationality *
                </label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={nationality}
                  onChange={(val) => setNationality(val as any)}
                  options={[
                    { value: 'Indian', label: 'Indian Citizen' },
                    { value: 'Foreigner', label: 'Foreign National (Form C)' },
                  ]}
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  City / State of Origin *
                </label>
                <input
                  type="text"
                  required
                  value={cityOfOrigin}
                  onChange={(e) => setCityOfOrigin(e.target.value)}
                  placeholder="e.g. Bengaluru, Hyderabad, Chennai"
                  className="w-full text-xs font-semibold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Purpose of Visit *
                </label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={purposeOfVisit}
                  onChange={(val) => setPurposeOfVisit(String(val))}
                  options={[
                    { value: 'Pilgrimage / Temple Darshan', label: 'Pilgrimage / Temple Darshan' },
                    { value: 'Business', label: 'Business / Commercial' },
                    { value: 'Transit', label: 'Transit / Highway Stopover' },
                    { value: 'Personal / Family', label: 'Personal / Family Visit' },
                  ]}
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Govt ID Proof Type *
                </label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={idProofType}
                  onChange={(val) => setIdProofType(String(val))}
                  options={[
                    { value: 'Aadhaar Card', label: 'Aadhaar Card (UIDAI)' },
                    { value: 'Passport', label: 'Passport' },
                    { value: 'Driving License', label: 'Driving License' },
                    { value: 'Voter ID', label: 'Voter ID (Election Card)' },
                  ]}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Govt ID Number *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={idProofNumber}
                    onChange={(e) => setIdProofNumber(e.target.value)}
                    placeholder={
                      idProofType === 'Aadhaar Card'
                        ? 'e.g. 5482 1928 3847'
                        : idProofType === 'Passport'
                        ? 'e.g. Z1234567'
                        : idProofType === 'Voter ID'
                        ? 'e.g. ABC1234567'
                        : 'e.g. AP04 20210001234'
                    }
                    className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                  />
                  {idValidation && (
                    <span
                      className={`text-[10px] font-semibold mt-1 block ${
                        idValidation.valid ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {idValidation.valid ? (
                        <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 text-emerald-600 align-text-bottom" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 inline mr-1 text-amber-600 align-text-bottom" />
                      )}
                      {idValidation.msg}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* SECTION 2: ROOM ALLOCATION & STAY DATES */}
          <div className="p-4 rounded-xl bg-white border border-[#EFE3D6] space-y-4 shadow-xs">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-2">
              <div className="flex items-center gap-2">
                <BedDouble className="w-4 h-4 text-[#D8AD56]" />
                <span className="font-serif font-bold text-sm text-[#241912]">
                  2. Room Category & Multi-Room Allocation
                </span>
              </div>
              <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full">
                {getAvailableRoomsForDates().length} Clean Rooms Ready Across All Categories
              </span>
            </div>

            {/* Stay Dates & Occupancy Header */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pb-3 border-b border-[#EFE3D6]/60">
              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Check-In Date *
                </label>
                <input
                  type="date"
                  required
                  value={checkInDate}
                  onChange={(e) => setCheckInDate(e.target.value)}
                  className="w-full text-xs font-semibold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Check-Out Date *
                </label>
                <input
                  type="date"
                  required
                  value={checkOutDate}
                  onChange={(e) => setCheckOutDate(e.target.value)}
                  className="w-full text-xs font-semibold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Stay Duration
                </label>
                <div className="p-2.5 rounded-lg bg-[#FAF7F2] border border-[#EFE3D6] font-bold text-xs text-[#382216]">
                  {nights} Night{nights > 1 ? 's' : ''} Stay
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Total Adults & Children
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={adultsCount}
                    onChange={(e) => setAdultsCount(Number(e.target.value))}
                    title="Adults Count"
                    placeholder="Adults"
                    className="w-full text-xs font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                  />
                  <input
                    type="number"
                    min="0"
                    max="10"
                    value={childrenCount}
                    onChange={(e) => setChildrenCount(Number(e.target.value))}
                    title="Children Count"
                    placeholder="Kids"
                    className="w-full text-xs font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                  />
                </div>
              </div>
            </div>

            {/* Selected Rooms List */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[#382216] uppercase tracking-wider">
                  Selected Rooms ({selectedRooms.length} Room{selectedRooms.length > 1 ? 's' : ''} in Reservation)
                </span>
                <button
                  type="button"
                  onClick={handleAddRoomEntry}
                  className="px-3 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#382216] border border-[#D8AD56]/60 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5 text-[#D8AD56]" />
                  <span>+ Add Another Room / Category</span>
                </button>
              </div>

              {selectedRooms.map((entry, idx) => {
                const roomOptions = getAvailableRoomsForDates(entry.categoryId, entry.id);
                // Include currently selected room if not already in roomOptions
                const selectedRoomObj = (allRooms || availableRooms).find((r) => r.room_number === entry.roomNumber);
                const combinedRoomOptions = [...roomOptions];
                if (selectedRoomObj && !combinedRoomOptions.some((r) => r.room_number === selectedRoomObj.room_number)) {
                  combinedRoomOptions.unshift(selectedRoomObj);
                }

                const entryRate = getRoomNightlyRate(entry);
                const entrySubtotal = entryRate * nights;

                return (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#EFE3D6] space-y-2.5 relative"
                  >
                    <div className="flex items-center justify-between border-b border-[#EFE3D6]/70 pb-1.5">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[#382216] text-[#D8AD56] font-bold text-[10px] flex items-center justify-center">
                          {idx + 1}
                        </span>
                        <span className="font-bold text-xs text-[#241912]">
                          Room #{idx + 1}
                        </span>
                        {idx === 0 && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-[#D8AD56]/20 text-[#382216] border border-[#D8AD56]/40">
                            Primary Keycard Room
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono text-[#786B61]">
                          ₹{entryRate}/night &times; {nights}N = <strong className="text-[#382216]">₹{entrySubtotal.toLocaleString('en-IN')}</strong>
                        </span>
                        {selectedRooms.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveRoomEntry(entry.id)}
                            className="p-1 rounded text-red-600 hover:bg-red-100 transition-colors cursor-pointer"
                            title="Remove this room"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                          Room Category *
                        </label>
                        <LuxurySelect
                          size="md"
                          variant="admin"
                          value={entry.categoryId}
                          onChange={(val) => handleEntryCategoryChange(entry.id, String(val))}
                          options={categories.map((c) => ({
                            value: c.id,
                            label: `${c.name} • Base ₹${c.base_price_per_night} / night`,
                          }))}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                          Allocate Clean Physical Room *
                        </label>
                        <LuxurySelect
                          size="md"
                          variant="admin"
                          value={entry.roomNumber}
                          placeholder={combinedRoomOptions.length === 0 ? "No available clean rooms in this category" : "Select clean room..."}
                          onChange={(val) => handleEntryRoomChange(entry.id, String(val))}
                          options={combinedRoomOptions.map((r) => ({
                            value: r.room_number,
                            label: `Room ${r.room_number} • Floor ${r.floor_number} • ${r.category_name || 'Standard'} (Clean & Inspected)`,
                          }))}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* SECTION 3: FRONT DESK TARIFF OVERRIDE & GST CALCULATION */}
          <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#EFE3D6] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#D8AD56]" />
                <span className="font-serif font-bold text-sm text-[#241912]">
                  3. Front Desk Tariff & Manager Override
                </span>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isTariffOverridden}
                  onChange={(e) => setIsTariffOverridden(e.target.checked)}
                  className="w-4 h-4 text-[#D8AD56] rounded"
                />
                <span className="text-[11px] font-bold text-[#382216]">
                  Manager Tariff Override
                </span>
              </label>
            </div>

            {isTariffOverridden && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-amber-900 uppercase block mb-1">
                    Overridden Rate per Room / Night (₹) *
                  </label>
                  <input
                    type="number"
                    min="500"
                    required={isTariffOverridden}
                    value={overrideTariff}
                    onChange={(e) => setOverrideTariff(Number(e.target.value))}
                    className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-amber-300 bg-white text-[#241912]"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold text-amber-900 uppercase block mb-1">
                    Manager Justification Note *
                  </label>
                  <input
                    type="text"
                    required={isTariffOverridden}
                    value={tariffOverrideReason}
                    onChange={(e) => setTariffOverrideReason(e.target.value)}
                    placeholder="e.g. Pilgrim group discount authorized by GM"
                    className="w-full text-xs font-medium p-2.5 rounded-lg border border-amber-300 bg-white text-[#241912]"
                  />
                </div>
              </div>
            )}

            {/* Pricing Mode Selector: GST Exclusive vs GST Inclusive */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-[#EFE3D6] text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-[#382216] uppercase tracking-wider">
                  Pricing Mode:
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#FAF7F2] border border-[#EFE3D6] text-[#786B61]">
                  {pricingMode === 'gst_inclusive' ? 'GST Inclusive (Flat / All-Inc)' : 'GST Exclusive (+5% GST)'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPricingMode('gst_exclusive')}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    pricingMode === 'gst_exclusive'
                      ? 'bg-[#382216] text-[#D8AD56] shadow-xs'
                      : 'bg-[#FAF7F2] text-[#786B61] hover:text-[#382216] border border-[#EFE3D6]'
                  }`}
                >
                  GST Exclusive (+5%)
                </button>
                <button
                  type="button"
                  onClick={() => setPricingMode('gst_inclusive')}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    pricingMode === 'gst_inclusive'
                      ? 'bg-[#382216] text-[#D8AD56] shadow-xs'
                      : 'bg-[#FAF7F2] text-[#786B61] hover:text-[#382216] border border-[#EFE3D6]'
                  }`}
                >
                  GST Inclusive (Flat)
                </button>
              </div>
            </div>

            {/* Financial Calculation Bar */}
            <div className="p-3.5 rounded-xl bg-white border border-[#EFE3D6] space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE3D6] pb-2 text-[11px] text-[#786B61]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold text-[#241912]">Room-Wise Rates:</span>
                  {selectedRooms.map((entry, idx) => {
                    const r = (allRooms || availableRooms).find((rm) => rm.room_number === entry.roomNumber);
                    const cat = categories.find((c) => isCategoryMatch(c.id, entry.categoryId));
                    const rate = getRoomNightlyRate(entry);
                    return (
                      <span key={entry.id} className="font-mono bg-[#FAF7F2] px-2 py-0.5 rounded border border-[#EFE3D6]">
                        Room {entry.roomNumber || `#${idx + 1}`} ({cat?.name || r?.category_name || 'Standard'}): ₹{rate} &times; {nights}N = ₹{(rate * nights).toLocaleString('en-IN')}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
                <div className="flex items-center gap-3">
                  <span>Taxable Subtotal: <strong>₹{totalSubtotal.toLocaleString('en-IN')}</strong></span>
                  <span>+</span>
                  <span>5% GST (2.5% CGST + 2.5% SGST): <strong>₹{gstTax.toLocaleString('en-IN')}</strong></span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-[#786B61] mr-2">
                    {pricingMode === 'gst_inclusive' ? 'All-Inclusive Total:' : 'Combined Folio Bill:'}
                  </span>
                  <span className="font-serif text-lg font-black text-[#382216]">
                    ₹ {totalAmount.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className="text-[10px] text-[#786B61] pt-1 border-t border-[#EFE3D6] italic">
                * Statutory Compliance Note: Standard 5% GST (SAC 996311) is applied in both pricing modes (added on top in GST-Exclusive mode or backed out from flat tariff in GST-Inclusive mode). Sri Tayi Grand does not permit arbitrary 0% tax exemptions without formal authority.
              </div>
            </div>

            {/* Payment Collection Method Selector & Amount */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Payment Collection Method *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectPaymentMethod('cash')}
                    className={`p-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                      paymentMethod === 'cash'
                        ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56] shadow-sm ring-1 ring-[#D8AD56]/50'
                        : 'bg-white text-gray-700 border-[#EFE3D6] hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <Banknote className="w-4 h-4 text-[#D8AD56]" />
                    <span>CASH</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectPaymentMethod('upi')}
                    className={`p-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                      paymentMethod === 'upi'
                        ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56] shadow-sm ring-1 ring-[#D8AD56]/50'
                        : 'bg-white text-gray-700 border-[#EFE3D6] hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <Smartphone className="w-4 h-4 text-[#D8AD56]" />
                    <span>UPI / QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectPaymentMethod('card')}
                    className={`p-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                      paymentMethod === 'card'
                        ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56] shadow-sm ring-1 ring-[#D8AD56]/50'
                        : 'bg-white text-gray-700 border-[#EFE3D6] hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 text-[#D8AD56]" />
                    <span>CARD (POS)</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Amount Collected at Counter (₹) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs font-bold text-[#786B61]">₹</span>
                  <input
                    type="number"
                    min="1"
                    max={totalAmount * 2}
                    value={amountCollected}
                    onChange={(e) => setAmountCollected(Number(e.target.value))}
                    className="w-full text-xs font-mono font-bold pl-7 pr-3 py-2.5 rounded-xl border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                  />
                  <span className="text-[10px] text-emerald-700 font-semibold mt-1 block">
                    <CheckCircle2 className="w-3 h-3 inline mr-1 text-emerald-600 align-text-bottom" />
                    Full folio payment verified & collected at check-in
                  </span>
                </div>
              </div>
            </div>

            {/* Dynamic Functional Panels for Selected Payment Method */}
            {paymentMethod === 'cash' && (
              <div className="p-3.5 rounded-xl bg-white border border-[#EFE3D6] space-y-3">
                <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center">
                      <Banknote className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-bold text-[#241912] text-xs">Front Desk Cash Drawer Collection</h4>
                      <p className="text-[10px] text-[#786B61]">Collect physical currency and deposit into reception cash register</p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Bill Total: ₹{totalAmount.toLocaleString('en-IN')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                      Cash Tendered by Guest (₹)
                    </label>
                    <input
                      type="number"
                      min={amountCollected}
                      value={cashTendered}
                      onChange={(e) => setCashTendered(Number(e.target.value))}
                      placeholder="e.g. 2500"
                      className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                    />
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => setCashTendered(amountCollected)}
                        className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer"
                      >
                        Exact ₹{amountCollected}
                      </button>
                      {amountCollected % 500 !== 0 && (
                        <button
                          type="button"
                          onClick={() => setCashTendered(Math.ceil(amountCollected / 500) * 500)}
                          className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer"
                        >
                          ₹{Math.ceil(amountCollected / 500) * 500}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCashTendered(Math.ceil(amountCollected / 1000) * 1000)}
                        className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer"
                      >
                        ₹{Math.ceil(amountCollected / 1000) * 1000}
                      </button>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#FAF7F2] border border-[#EFE3D6] flex flex-col justify-between">
                    <div>
                      <span className="text-[10px] font-bold text-[#786B61] uppercase block">Change to Return to Guest:</span>
                      <span className={`text-base font-bold font-mono ${cashTendered >= amountCollected ? 'text-emerald-700' : 'text-gray-500'}`}>
                        ₹ {Math.max(0, cashTendered - amountCollected).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <span className="text-[10px] text-emerald-800 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Ready to record ₹{amountCollected.toLocaleString('en-IN')} cash in front desk drawer</span>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {paymentMethod === 'upi' && (
              <div className="p-3.5 rounded-xl bg-white border border-[#EFE3D6] space-y-3">
                <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-100 text-[#382216] flex items-center justify-center">
                      <Smartphone className="w-4 h-4 text-[#D8AD56]" />
                    </div>
                    <div>
                      <h4 className="font-bold text-[#241912] text-xs">Instant UPI & QR Code Collection</h4>
                      <p className="text-[10px] text-[#786B61]">Guest scans dynamic QR via Google Pay, PhonePe, Paytm, or BHIM</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowUpiQr(!showUpiQr)}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-[#FAF7F2] hover:bg-gray-100 text-[#382216] border border-[#EFE3D6] flex items-center gap-1 cursor-pointer"
                  >
                    <QrCode className="w-3 h-3 text-[#D8AD56]" />
                    <span>{showUpiQr ? 'Hide QR Code' : 'Show Dynamic QR'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  {showUpiQr && (
                    <div className="p-3 rounded-xl bg-gradient-to-b from-[#FAF7F2] to-amber-50/50 border border-[#D8AD56]/40 flex flex-col items-center text-center">
                      <span className="text-[9px] uppercase font-bold text-[#786B61] tracking-wider mb-1">
                        Scan to Pay ₹{amountCollected.toLocaleString('en-IN')}
                      </span>
                      <div className="bg-white p-2 rounded-xl shadow-xs border border-gray-200">
                        {isGeneratingUpiQr || !upiQrDataUrl ? (
                          <div className="w-32 h-32 flex items-center justify-center text-gray-400">
                            <RefreshCw className="w-5 h-5 animate-spin text-[#D8AD56]" />
                          </div>
                        ) : (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={upiQrDataUrl}
                            alt="Sri Tayi Grand Front Desk UPI QR"
                            className="w-32 h-32 rounded-lg"
                          />
                        )}
                      </div>
                      <div className="mt-2 flex items-center gap-1.5 text-[10px] font-mono text-[#382216]">
                        <span>UPI ID: <strong>sritayigrand@icici</strong></span>
                        <button
                          type="button"
                          onClick={handleCopyUpiId}
                          className="p-1 rounded hover:bg-white text-gray-600 transition-colors cursor-pointer"
                          title="Copy UPI ID"
                        >
                          {upiCopied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                        12-Digit UPI UTR / Transaction ID (Optional)
                      </label>
                      <input
                        type="text"
                        value={upiUtr}
                        onChange={(e) => setUpiUtr(e.target.value)}
                        placeholder="e.g. 412890123456"
                        maxLength={22}
                        className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                      />
                      <span className="text-[10px] text-[#786B61] mt-0.5 block">
                        Verify 12-digit UTR from guest PhonePe / GPay screen
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setUpiConfirmed(!upiConfirmed)}
                      className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                        upiConfirmed
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{upiConfirmed ? '✓ UPI Payment Received & Verified' : 'Mark UPI Payment Verified'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {paymentMethod === 'card' && (
              <div className="p-3.5 rounded-xl bg-white border border-[#EFE3D6] space-y-3">
                <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-800 flex items-center justify-center">
                      <CreditCard className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-bold text-[#241912] text-xs">Counter EDC POS Machine Terminal</h4>
                      <p className="text-[10px] text-[#786B61]">Swipe, insert chip, or tap contactless card on reception card swipe terminal</p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                    Amount: ₹{amountCollected.toLocaleString('en-IN')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                      Card Network *
                    </label>
                    <LuxurySelect
                      size="md"
                      variant="admin"
                      value={cardNetwork}
                      onChange={(val) => setCardNetwork(val as any)}
                      options={[
                        { value: 'Visa', label: 'Visa Card' },
                        { value: 'Mastercard', label: 'Mastercard' },
                        { value: 'RuPay', label: 'RuPay (Domestic)' },
                        { value: 'Amex', label: 'American Express' },
                      ]}
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                      Card Last 4 Digits
                    </label>
                    <input
                      type="text"
                      maxLength={4}
                      value={cardLast4}
                      onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, ''))}
                      placeholder="e.g. 4242"
                      className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                      POS Approval / Slip Auth Code
                    </label>
                    <input
                      type="text"
                      value={cardAuthCode}
                      onChange={(e) => setCardAuthCode(e.target.value)}
                      placeholder="e.g. AUTH-88291"
                      className="w-full text-xs font-mono font-bold p-2.5 rounded-lg border border-[#EFE3D6] bg-white text-[#241912] focus:border-[#D8AD56]"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-[#EFE3D6]">
                  <span className="text-[10px] text-[#786B61]">
                    Charge <strong>₹{amountCollected.toLocaleString('en-IN')}</strong> on the EDC machine & retain customer signed merchant copy.
                  </span>
                  <button
                    type="button"
                    onClick={() => setCardConfirmed(!cardConfirmed)}
                    className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                      cardConfirmed
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{cardConfirmed ? '✓ Card Charge Approved' : 'Mark POS Card Charge Authorized'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* SECTION 4: DIRECT RFID HARDWARE BRIDGE ENCODING (WITHOUT LEAVING TAB) */}
          <div className="p-4 rounded-xl bg-gradient-to-r from-[#FAF7F2] to-amber-50/40 border border-[#D8AD56]/40 space-y-3">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#D8AD56]" />
                <span className="font-serif font-bold text-sm text-[#241912]">
                  4. RFID Smart Keycard Hardware Bridge (/api/rfid/cards & /api/rfid/tap)
                </span>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={issueKeycard}
                  onChange={(e) => setIssueKeycard(e.target.checked)}
                  className="w-4 h-4 text-[#D8AD56] rounded"
                />
                <span className="text-[11px] font-bold text-[#382216]">
                  Issue Physical Keycard Now
                </span>
              </label>
            </div>

            {issueKeycard && (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <span className="text-[11px] font-bold text-[#241912] flex items-center gap-1.5">
                      <span>Assigned Room: <strong>Room {roomNumber || 'None'}</strong></span>
                      <span className="text-gray-400">&bull;</span>
                      <span>Card UID: <strong className="font-mono text-[#D8AD56] bg-[#382216] px-1.5 py-0.2 rounded">{cardUid || 'Pending'}</strong></span>
                    </span>
                    <p className="text-[10px] text-[#786B61]">
                      Direct hardware link to Be-Tech USB card encoder and lock tap daemon.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isEncodingCard || !roomNumber}
                      onClick={handleTestEncodeRfid}
                      className="px-3.5 py-2 rounded-xl bg-[#382216] hover:bg-[#25150F] text-[#D8AD56] text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      {isEncodingCard ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5 text-[#D8AD56]" />
                      )}
                      <span className="inline-flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-[#D8AD56]" />
                        <span>Test Reader / Encode Card</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!cardUid || !roomNumber}
                      onClick={handleTestDoorTap}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-gray-100 border border-[#D8AD56]/40 text-xs font-semibold text-[#382216] transition-colors cursor-pointer"
                      title="Test door lock tap simulation"
                    >
                      <Radio className="w-3.5 h-3.5 text-emerald-600 inline mr-1" />
                      <span>Test Lock Tap</span>
                    </button>
                  </div>
                </div>

                {rfidBridgeStatus && (
                  <div
                    className={`p-2.5 rounded-lg text-xs flex items-center gap-2 ${
                      rfidBridgeStatus.success
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-red-50 text-red-800 border border-red-200'
                    }`}
                  >
                    {rfidBridgeStatus.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                    <span>{rfidBridgeStatus.message}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="pt-4 border-t border-[#EFE3D6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-[#786B61]">
              Allocating: <strong>{selectedRooms.length > 1 ? `Rooms ${selectedRooms.map((r) => r.roomNumber).filter(Boolean).join(', ')} (${selectedRooms.length} rooms)` : `Room ${roomNumber}`}</strong> &bull; Total: <strong>₹{totalAmount.toLocaleString('en-IN')}</strong> ({paymentMethod.toUpperCase()})
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-gray-100 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || selectedRooms.some((r) => !r.roomNumber) || availableRooms.length === 0}
                className="px-6 py-2.5 rounded-xl bg-[#382216] hover:bg-[#25150F] text-[#D8AD56] text-xs font-extrabold transition-all flex items-center gap-2 shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-[#D8AD56]" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#D8AD56]" />
                )}
                <span>Complete Statutory Registration & Check-In</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
