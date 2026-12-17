'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  AlertCircle,
  ShieldCheck,
  Printer,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { CheckInBalanceSection } from '@/components/admin/CheckInBalanceSection';
import { getBookingBalanceBreakdown } from '@/lib/walk-in-ota-helpers';
import { normalizeCategoryId } from '@/lib/pricing';
import { adminOperations } from '@/lib/realtime-client';
import { issuePhysicalKeycard, playChimeSound } from '@/lib/rfid/bridge-client';
import { Booking, MaintenanceTicket, PhysicalRoom } from '@/types';
import { getRoomBlockReason, isRoomCleanAndAvailable, isRoomMaintenanceBlocked } from '@/lib/room-availability';

const isCategoryMatch = (c1?: string | null, c2?: string | null) => {
  if (!c1 || !c2) return false;
  if (c1 === c2) return true;
  return normalizeCategoryId(c1) === normalizeCategoryId(c2);
};

const getDatesOverlap = (startA: string, endA: string, startB: string, endB: string): boolean => {
  if (!startA || !endA || !startB || !endB) return false;
  return startA < endB && endA > startB;
};

function findConflictingRoomBooking(
  roomNumber: string,
  target: Booking | null,
  allBookings: Booking[]
): Booking | null {
  if (!target || !roomNumber) return null;
  for (const b of allBookings) {
    if (b.booking_reference === target.booking_reference) continue;
    if (b.status === 'cancelled' || b.status === 'checked_out' || b.status === 'no_show') continue;
    if (!getDatesOverlap(target.check_in_date, target.check_out_date, b.check_in_date, b.check_out_date)) {
      continue;
    }
    const activeAssigned =
      b.booking_rooms && b.booking_rooms.length > 0
        ? b.booking_rooms
            .filter((rm) => rm.status !== 'checked_out' && rm.status !== 'cancelled')
            .map((rm) => rm.room_number)
            .filter(Boolean)
        : b.assigned_room_numbers && b.assigned_room_numbers.length > 0
        ? b.assigned_room_numbers
        : b.assigned_room_number
        ? [b.assigned_room_number]
        : [];
    if (activeAssigned.includes(roomNumber)) {
      return b;
    }
  }
  return null;
}

export interface CheckInModalProps {
  booking: Booking | null;
  rooms: PhysicalRoom[];
  allBookings?: Booking[];
  maintenanceTickets?: MaintenanceTicket[];
  activeCashShiftOpen?: boolean | null;
  staffActorName?: string;
  showStatutoryDetails?: boolean;
  showPrintGrcToggle?: boolean;
  defaultPrintGrc?: boolean;
  isTelugu?: boolean;
  onClose: () => void;
  onSuccess: (result: {
    completedBooking: Booking;
    roomNumbers: string[];
    collectedAmount: number;
    paymentMethod: 'cash' | 'upi' | 'card';
    rfidEncoded: boolean;
    printGrc: boolean;
  }) => void | Promise<void>;
}

/**
 * Shared Guest Arrival Check-In & RFID Keycard Encoding modal used across
 * /admin/front-desk and /admin/bookings.
 */
export function CheckInModal({
  booking,
  rooms,
  allBookings = [],
  maintenanceTickets = [],
  activeCashShiftOpen = null,
  staffActorName = 'Front Desk Reception',
  showStatutoryDetails = true,
  showPrintGrcToggle = false,
  defaultPrintGrc = false,
  isTelugu = false,
  onClose,
  onSuccess,
}: CheckInModalProps) {
  const [selectedRoomNumber, setSelectedRoomNumber] = useState('');
  const [checkInSelectedRooms, setCheckInSelectedRooms] = useState<string[]>([]);
  const [checkInAssignRooms, setCheckInAssignRooms] = useState<string[]>([]);
  const [idType, setIdType] = useState('Aadhaar Card');
  const [idNumber, setIdNumber] = useState('');
  const [nationality, setNationality] = useState<'Indian' | 'Foreigner'>('Indian');
  const [cityOfOrigin, setCityOfOrigin] = useState('Kadiri');
  const [purposeOfVisit, setPurposeOfVisit] = useState('Pilgrimage / Temple Darshan');
  const [collectPayment, setCollectPayment] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [issueRfid, setIssueRfid] = useState(true);
  const [printGrc, setPrintGrc] = useState(defaultPrintGrc);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectableRooms = useMemo(() => {
    return rooms.filter((r) => {
      if (isRoomMaintenanceBlocked(r, maintenanceTickets)) return false;
      if (r.housekeeping_status !== 'clean') return false;
      if (r.operational_status === 'available') return true;
      if (
        booking &&
        (r.id === booking.assigned_room_id ||
          r.room_number === booking.assigned_room_number ||
          (r.current_booking_ref &&
            r.current_booking_ref.toLowerCase() === booking.booking_reference.toLowerCase()))
      ) {
        return true;
      }
      return false;
    });
  }, [rooms, booking, maintenanceTickets]);

  useEffect(() => {
    if (!booking) return;
    setError(null);
    const allRooms =
      booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0
        ? booking.assigned_room_numbers
        : booking.assigned_room_number
        ? [booking.assigned_room_number]
        : [];
    const pendingRooms: string[] =
      booking.booking_rooms && booking.booking_rooms.length > 0
        ? (booking.booking_rooms
            .filter((bm) => bm.status !== 'checked_in' && bm.status !== 'checked_out')
            .map((bm) => bm.room_number || '')
            .filter(Boolean) as string[])
        : allRooms;

    const expectedCount = Math.max(1, Number(booking.rooms_count || 1), booking.booking_rooms?.length || 0);
    setCheckInSelectedRooms(pendingRooms.length > 0 ? pendingRooms : allRooms);
    setCheckInAssignRooms(
      allRooms.length === 0 ? Array.from({ length: expectedCount }, () => '') : []
    );

    const preAssigned = rooms.find(
      (r) =>
        (booking.assigned_room_id && r.id === booking.assigned_room_id) ||
        (booking.assigned_room_number && r.room_number === booking.assigned_room_number) ||
        (r.current_booking_ref &&
          r.current_booking_ref.toLowerCase() === booking.booking_reference.toLowerCase())
    );
    const defaultRoom =
      pendingRooms[0] ||
      allRooms[0] ||
      (preAssigned && preAssigned.housekeeping_status === 'clean' && !isRoomMaintenanceBlocked(preAssigned, maintenanceTickets)
        ? preAssigned.room_number
        : '') ||
      rooms.find(
        (r) =>
          isCategoryMatch(r.category_id, booking.category_id) &&
          isRoomCleanAndAvailable(r, maintenanceTickets)
      )?.room_number ||
      rooms.find((r) => isRoomCleanAndAvailable(r, maintenanceTickets))?.room_number ||
      '';

    setSelectedRoomNumber(defaultRoom);
    const rawIdType = (booking.id_proof_type || '').toLowerCase();
    const normalizedIdType =
      rawIdType === 'aadhaar' || rawIdType === 'aadhaar card'
        ? 'Aadhaar Card'
        : rawIdType === 'passport'
        ? 'Passport'
        : rawIdType === 'driving_license' || rawIdType === 'driving license'
        ? 'Driving License'
        : rawIdType === 'voter_id' || rawIdType === 'voter id'
        ? 'Voter ID'
        : booking.id_proof_type || 'Aadhaar Card';
    setIdType(normalizedIdType);
    setIdNumber(booking.id_proof_number || '');
    setNationality((booking.nationality as 'Indian' | 'Foreigner') || 'Indian');
    setCityOfOrigin(booking.city_of_origin || 'Kadiri');
    setPurposeOfVisit(booking.purpose_of_visit || 'Pilgrimage / Temple Darshan');
    setIssueRfid(true);
    setPrintGrc(defaultPrintGrc);

    const { balanceDue, isPrepaidOta } = getBookingBalanceBreakdown(booking);
    const shouldPromptCollect = balanceDue > 0 && !isPrepaidOta;
    setCollectPayment(shouldPromptCollect);
    setPaymentAmount(shouldPromptCollect ? balanceDue : 0);
    setPaymentMethod('cash');
    setPaymentReference('');
  }, [booking, rooms, defaultPrintGrc, maintenanceTickets]);

  useEffect(() => {
    if (!booking) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [booking, submitting, onClose]);

  if (!booking) return null;

  const expectedCount = Math.max(1, Number(booking.rooms_count || 1), booking.booking_rooms?.length || 0);
  const hasAssignedMulti = Boolean(booking.assigned_room_numbers && booking.assigned_room_numbers.length > 1);
  const isUnassignedMulti = !hasAssignedMulti && expectedCount > 1;
  const { isPrepaidOta, balanceDue } = getBookingBalanceBreakdown(booking);

  const singleRoomPool = (() => {
    if (allBookings.length > 0) {
      const matched = rooms.filter(
        (pr) =>
          !booking.category_id ||
          isCategoryMatch(pr.category_id, booking.category_id) ||
          pr.room_number === booking.assigned_room_number
      );
      return matched.length > 0 ? matched : rooms;
    }
    return selectableRooms;
  })();

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    if (!idNumber.trim() || idNumber.trim().length < 6) {
      setError('Guest Government ID Number (min 6 characters) is mandatory per Indian statutory hotel compliance norms.');
      return;
    }

    const resolvedRoomNumbers = hasAssignedMulti
      ? checkInSelectedRooms.length > 0
        ? checkInSelectedRooms
        : booking.assigned_room_numbers || []
      : isUnassignedMulti
      ? checkInAssignRooms.map((r) => r.trim()).filter(Boolean)
      : selectedRoomNumber
      ? [selectedRoomNumber]
      : booking.assigned_room_number
      ? [booking.assigned_room_number]
      : [];

    if (resolvedRoomNumbers.length === 0 || (isUnassignedMulti && resolvedRoomNumbers.length < expectedCount)) {
      setError(
        isUnassignedMulti
          ? `Please select all ${expectedCount} clean physical rooms before confirming check-in.`
          : 'Please select a clean physical room to allocate before confirming check-in.'
      );
      return;
    }

    if (new Set(resolvedRoomNumbers).size !== resolvedRoomNumbers.length) {
      setError('Duplicate physical rooms selected. Each room in a multi-room stay must be unique.');
      return;
    }

    const primaryRoomObj = rooms.find((r) => r.room_number === resolvedRoomNumbers[0] || r.id === resolvedRoomNumbers[0]);
    const normalizedNumbers = resolvedRoomNumbers.map((rn) => {
      const rm = rooms.find((r) => r.id === rn || r.room_number === rn);
      return rm ? rm.room_number : rn;
    });

    const shouldCollectNow = !isPrepaidOta && balanceDue > 0 && collectPayment && paymentAmount > 0;
    setSubmitting(true);

    try {
      const res = await adminOperations.checkIn({
        bookingReference: booking.booking_reference,
        roomId: primaryRoomObj?.id,
        roomNumber: normalizedNumbers[0],
        roomNumbers: normalizedNumbers,
        issueRfid,
        idProofType: idType,
        idProofNumber: idNumber.trim(),
        ...(showStatutoryDetails
          ? {
              nationality,
              cityOfOrigin: cityOfOrigin.trim() || undefined,
              purposeOfVisit,
            }
          : {}),
        staffName: staffActorName,
        collectPayment: shouldCollectNow,
        paymentAmount: shouldCollectNow ? paymentAmount : 0,
        paymentMethod,
        paymentReference: shouldCollectNow && paymentReference.trim() ? paymentReference.trim() : undefined,
      });

      if (!res?.success) {
        throw new Error(res?.error || 'Check-in failed. Please verify room status and permissions.');
      }

      if (issueRfid) {
        for (const rNum of normalizedNumbers) {
          try {
            await issuePhysicalKeycard({
              roomNumber: rNum,
              guestName: booking.guest_name,
              staffUser: staffActorName,
              bookingRef: booking.booking_reference,
            });
          } catch {
            // Non-blocking hardware notice
          }
        }
      }

      try {
        playChimeSound(true);
      } catch {}

      const newPaid = (booking.paid_amount || 0) + (shouldCollectNow ? paymentAmount : 0);
      const completedBooking: Booking = {
        ...booking,
        ...(res?.booking || {}),
        status: res?.booking?.status || 'checked_in',
        assigned_room_id: primaryRoomObj?.id || booking.assigned_room_id,
        assigned_room_number: normalizedNumbers[0],
        assigned_room_numbers: normalizedNumbers,
        id_proof_type: idType,
        id_proof_number: idNumber.trim(),
        nationality,
        city_of_origin: cityOfOrigin.trim(),
        purpose_of_visit: purposeOfVisit,
        paid_amount: res?.booking?.paid_amount ?? newPaid,
        payment_status:
          res?.booking?.payment_status ??
          (newPaid >= booking.total_amount ? 'successful' : newPaid > 0 ? 'partial' : booking.payment_status),
      };

      await onSuccess({
        completedBooking,
        roomNumbers: normalizedNumbers,
        collectedAmount: shouldCollectNow ? paymentAmount : 0,
        paymentMethod,
        rfidEncoded: issueRfid,
        printGrc,
      });
    } catch (err: any) {
      setError(err?.message || 'Check-in failed. Please verify room status and permissions.');
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    !submitting &&
    idNumber.trim().length >= 6 &&
    (hasAssignedMulti
      ? checkInSelectedRooms.length > 0
      : isUnassignedMulti
      ? checkInAssignRooms.every((rn) => Boolean(rn)) && new Set(checkInAssignRooms).size === checkInAssignRooms.length
      : Boolean(selectedRoomNumber));

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="bg-white rounded-3xl border border-[#D8AD56]/40 p-5 sm:p-6 max-w-lg w-full shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto my-auto">
        <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
          <div>
            <span className="text-[10px] uppercase tracking-widest text-[#D8AD56] font-bold">
              RECEPTION CHECK-IN
            </span>
            <h3 className="font-serif text-lg font-bold text-[#241912]">
              Check In: {booking.guest_name}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2 shadow-xs">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">Check-in could not be completed</p>
              <p className="text-[11px] mt-0.5 leading-relaxed">{error}</p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6D9C5] space-y-1">
            <div>Ref: <strong>{booking.booking_reference}</strong></div>
            <div>Category: <strong>{booking.category_name}</strong></div>
            <div>Dates: <strong>{booking.check_in_date} to {booking.check_out_date}</strong></div>
          </div>

          {hasAssignedMulti ? (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-[#33271D]">
                  Select Rooms to Check In ({booking.assigned_room_numbers!.length} Rooms Allocated) *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (checkInSelectedRooms.length === booking.assigned_room_numbers!.length) {
                      setCheckInSelectedRooms([]);
                    } else {
                      setCheckInSelectedRooms([...booking.assigned_room_numbers!]);
                    }
                  }}
                  className="text-[10px] text-[#8D672F] font-bold hover:underline cursor-pointer"
                >
                  {checkInSelectedRooms.length === booking.assigned_room_numbers!.length ? 'Deselect All' : 'Select All'}
                </button>
              </div>
              <div className="space-y-1.5 p-2 rounded-2xl bg-[#FAF7F2] border border-[#E6D9C5]">
                {booking.assigned_room_numbers!.map((rNum) => {
                  const roomDetail = booking.booking_rooms?.find((bm) => bm.room_number === rNum);
                  const isAlreadyIn = roomDetail?.status === 'checked_in';
                  const isChecked = checkInSelectedRooms.includes(rNum);
                  return (
                    <label
                      key={rNum}
                      className={`flex items-center justify-between p-2 rounded-xl border text-xs cursor-pointer transition-all ${
                        isAlreadyIn
                          ? 'bg-emerald-50/50 border-emerald-200 text-emerald-800 opacity-80'
                          : isChecked
                          ? 'bg-white border-[#8D672F] shadow-xs'
                          : 'bg-white/60 border-[#E6D9C5] text-gray-600'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={isAlreadyIn}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCheckInSelectedRooms((prev) => [...prev, rNum]);
                            } else {
                              setCheckInSelectedRooms((prev) => prev.filter((r) => r !== rNum));
                            }
                          }}
                          className="w-4 h-4 rounded text-[#8D672F] focus:ring-[#8D672F]"
                        />
                        <span className="font-bold font-mono">Room #{rNum}</span>
                        {roomDetail?.category_name && (
                          <span className="text-[10px] text-[#786A5B]">({roomDetail.category_name})</span>
                        )}
                      </div>
                      <span className="text-[10px] font-semibold text-[#8D672F]">
                        {isAlreadyIn ? 'Already In-House' : isChecked ? 'Ready to Check In' : 'Pending'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : isUnassignedMulti ? (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#33271D]">
                Assign {expectedCount} Clean Physical Rooms *
              </label>
              {Array.from({ length: expectedCount }).map((_, slotIdx) => {
                const slotRoomMeta = booking.booking_rooms?.[slotIdx];
                const slotCatId = slotRoomMeta?.category_id || booking.category_id;
                const matched = rooms.filter((pr) => !slotCatId || isCategoryMatch(pr.category_id, slotCatId));
                const roomList = matched.length > 0 ? matched : rooms;
                return (
                  <div key={slotIdx} className="space-y-1">
                    <span className="text-[10px] font-bold uppercase text-[#786A5B]">
                      Room Slot #{slotIdx + 1} ({slotRoomMeta?.category_name || booking.category_name})
                    </span>
                    <LuxurySelect<string>
                      value={checkInAssignRooms[slotIdx] || ''}
                      onChange={(val) => {
                        setCheckInAssignRooms((prev) => {
                          const next = [...prev];
                          next[slotIdx] = String(val);
                          return next;
                        });
                        setError(null);
                      }}
                      placeholder="-- Choose Clean Physical Room --"
                      options={[
                        { value: '', label: '-- Choose Clean Physical Room --' },
                        ...roomList.map((pr) => {
                          const conflict = allBookings.length > 0 ? findConflictingRoomBooking(pr.room_number, booking, allBookings) : null;
                          const maintBlocked = isRoomMaintenanceBlocked(pr, maintenanceTickets);
                          return {
                            value: pr.room_number,
                            label: `Room #${pr.room_number} (Floor ${pr.floor_number}) — ${
                              maintBlocked
                                ? 'Blocked (Maintenance OOO)'
                                : conflict
                                ? `Blocked (${conflict.booking_reference})`
                                : pr.operational_status === 'available'
                                ? pr.housekeeping_status === 'clean'
                                  ? 'Available Clean'
                                  : `Dirty (${pr.housekeeping_status})`
                                : pr.operational_status
                            }`,
                          };
                        }),
                      ]}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div>
              <label className="block text-[11px] uppercase font-semibold text-[#786B61] mb-1">
                Allocate Physical Room (Clean &amp; Ready) *
              </label>
              <LuxurySelect<string>
                size="md"
                variant="admin"
                value={selectedRoomNumber}
                placeholder="Select a ready clean room..."
                onChange={(val) => {
                  setSelectedRoomNumber(String(val));
                  setError(null);
                }}
                options={[
                  { value: '', label: '-- Choose Clean Physical Room --' },
                  ...singleRoomPool.map((pr) => {
                    const conflict = allBookings.length > 0 ? findConflictingRoomBooking(pr.room_number, booking, allBookings) : null;
                    const blockReason = getRoomBlockReason(pr, {
                      maintenanceTickets,
                      bookings: allBookings,
                      checkInDate: booking.check_in_date,
                      checkOutDate: booking.check_out_date,
                      ignoreBookingRef: booking.booking_reference,
                    });
                    const isPreAssigned =
                      pr.id === booking.assigned_room_id ||
                      pr.room_number === booking.assigned_room_number ||
                      (pr.current_booking_ref &&
                        pr.current_booking_ref.toLowerCase() === booking.booking_reference.toLowerCase());
                    return {
                      value: pr.room_number,
                      label: `Room #${pr.room_number} (Floor ${pr.floor_number} - ${pr.category_name})${
                        blockReason.reasonCode === 'maintenance'
                          ? ' — Maintenance (OOO)'
                          : isPreAssigned
                          ? ' • Pre-Assigned'
                          : conflict
                          ? ` — Blocked (${conflict.booking_reference})`
                          : pr.operational_status === 'available' && pr.housekeeping_status === 'clean'
                          ? ' — Clean'
                          : ` — ${pr.operational_status === 'available' ? pr.housekeeping_status : pr.operational_status}`
                      }`,
                    };
                  }),
                ]}
              />
            </div>
          )}

          {/* Statutory Guest Identity Verification */}
          <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#EFE3D6] space-y-2.5">
            <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-[#D8AD56]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Indian Statutory Identity Verification</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-0.5">Govt ID Type *</label>
                <LuxurySelect<string>
                  size="sm"
                  variant="admin"
                  value={idType}
                  onChange={(val) => setIdType(String(val))}
                  options={[
                    { value: 'Aadhaar Card', label: 'Aadhaar Card' },
                    { value: 'Passport', label: 'Passport' },
                    { value: 'Driving License', label: 'Driving License' },
                    { value: 'Voter ID', label: 'Voter ID' },
                  ]}
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-0.5">Govt ID Number (Min 6) *</label>
                <input
                  type="text"
                  required
                  value={idNumber}
                  onChange={(e) => setIdNumber(e.target.value.toUpperCase())}
                  placeholder="e.g. 5482 1928 3847"
                  className="w-full p-2 text-xs font-mono font-bold rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                />
              </div>

              {showStatutoryDetails && (
                <>
                  <div>
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-0.5">Nationality</label>
                    <LuxurySelect<'Indian' | 'Foreigner'>
                      size="sm"
                      variant="admin"
                      value={nationality}
                      onChange={(val) => setNationality(val)}
                      options={[
                        { value: 'Indian', label: 'Indian Citizen' },
                        { value: 'Foreigner', label: 'Foreign National' },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-0.5">City of Origin</label>
                    <input
                      type="text"
                      value={cityOfOrigin}
                      onChange={(e) => setCityOfOrigin(e.target.value)}
                      placeholder="e.g. Bengaluru"
                      className="w-full p-2 text-xs rounded-lg border border-[#EFE3D6] bg-white text-[#241912]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-0.5">Purpose of Visit</label>
                    <LuxurySelect<string>
                      size="sm"
                      variant="admin"
                      value={purposeOfVisit}
                      onChange={(val) => setPurposeOfVisit(String(val))}
                      options={[
                        { value: 'Pilgrimage / Temple Darshan', label: 'Pilgrimage / Temple Darshan' },
                        { value: 'Business', label: 'Business' },
                        { value: 'Transit', label: 'Transit' },
                        { value: 'Personal / Family', label: 'Personal / Family' },
                      ]}
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          <CheckInBalanceSection
            booking={booking}
            collectPayment={collectPayment}
            onCollectPaymentChange={setCollectPayment}
            paymentAmount={paymentAmount}
            onPaymentAmountChange={setPaymentAmount}
            paymentMethod={paymentMethod}
            onPaymentMethodChange={setPaymentMethod}
            paymentReference={paymentReference}
            onPaymentReferenceChange={setPaymentReference}
            activeCashShiftOpen={activeCashShiftOpen}
          />

          {showPrintGrcToggle && (
            <div className="p-3 rounded-lg border border-[#EFE3D6] flex items-center justify-between bg-white">
              <div className="flex items-center gap-2 text-xs">
                <Printer className="w-4 h-4 text-[#D8AD56]" />
                <span>{isTelugu ? 'చెక్-ఇన్ పూర్తయ్యాక GRC ప్రింట్ చేయండి' : 'Auto-Print Guest Registration Card (GRC)'}</span>
              </div>
              <input
                type="checkbox"
                checked={printGrc}
                onChange={(e) => setPrintGrc(e.target.checked)}
                className="w-4 h-4 text-[#D8AD56] rounded cursor-pointer"
              />
            </div>
          )}

          <div className="p-3 rounded-xl bg-[#FAF5EB] border border-[#E2D5BE] flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs">
              <KeyRound className="w-4 h-4 text-[#9b7a3e]" />
              <div>
                <div className="font-bold text-[#8a6a2a]">Encode &amp; Activate RFID Keycard</div>
                <div className="text-[10px] text-[#786A5B]">Auto-deactivates upon guest check-out</div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={issueRfid}
              onChange={(e) => setIssueRfid(e.target.checked)}
              className="w-4 h-4 text-[#8D672F] rounded cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#EFE3D6]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-gray-300 text-xs text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="px-5 py-2.5 rounded-xl bg-[#43001F] hover:bg-[#2E0015] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Checking In...</span>
                </>
              ) : (
                <span>Confirm Arrival &amp; Check In</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
