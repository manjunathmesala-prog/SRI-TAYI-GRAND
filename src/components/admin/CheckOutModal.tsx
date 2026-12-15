'use client';

import React, { useState, useEffect } from 'react';
import { X, AlertCircle, RefreshCw, Pencil, RotateCcw } from 'lucide-react';
import { adminOperations } from '@/lib/realtime-client';
import { checkoutPhysicalCard } from '@/lib/rfid/bridge-client';
import { Booking } from '@/types';

export interface CheckOutModalProps {
  booking: Booking | null;
  staffActorName?: string;
  onClose: () => void;
  onSuccess: (result: {
    departedBooking: Booking;
    roomNumbers: string[];
  }) => void | Promise<void>;
}

/**
 * Shared Guest Departure Check-Out, Incidental Settlement & Automatic RFID Keycard
 * Deactivation modal used across /admin/front-desk and /admin/bookings.
 */
export function CheckOutModal({
  booking,
  staffActorName = 'Front Desk Reception',
  onClose,
  onSuccess,
}: CheckOutModalProps) {
  const [selectedRooms, setSelectedRooms] = useState<string[]>([]);
  const [additionalCharges, setAdditionalCharges] = useState<number>(0);
  const [chargeDescription, setChargeDescription] = useState('Extra Mineral Water & Tea');
  const [settlementMethod, setSettlementMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const [settlementRef, setSettlementRef] = useState('');
  const [isEditingSettlement, setIsEditingSettlement] = useState(false);
  const [customSettlementInput, setCustomSettlementInput] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!booking) return;
    setError(null);
    setAdditionalCharges(0);
    setChargeDescription('Extra Mineral Water & Tea');
    setSettlementMethod('cash');
    setSettlementRef('');
    setIsEditingSettlement(false);
    setCustomSettlementInput(null);

    const activeRooms: string[] =
      booking.booking_rooms && booking.booking_rooms.length > 0
        ? (booking.booking_rooms
            .filter((bm) => bm.status !== 'checked_out')
            .map((bm) => bm.room_number || '')
            .filter(Boolean) as string[])
        : booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0
        ? booking.assigned_room_numbers
        : booking.assigned_room_number
        ? [booking.assigned_room_number]
        : booking.room_number
        ? [booking.room_number]
        : [];
    setSelectedRooms(activeRooms);
  }, [booking]);

  useEffect(() => {
    if (!booking) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [booking, submitting, onClose]);

  if (!booking) return null;

  const isMulti = Boolean(
    (booking.assigned_room_numbers && booking.assigned_room_numbers.length > 1) ||
      (booking.booking_rooms && booking.booking_rooms.length > 1)
  );

  const fallbackRooms = booking.assigned_room_number
    ? [booking.assigned_room_number]
    : booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0
    ? [booking.assigned_room_numbers[0]]
    : booking.booking_rooms && booking.booking_rooms[0]?.room_number
    ? [booking.booking_rooms[0].room_number]
    : booking.room_number
    ? [booking.room_number]
    : [];

  const balanceDue = Math.max(
    0,
    Math.round((booking.total_amount + (Number(additionalCharges) || 0) - (booking.paid_amount || 0)) * 100) / 100
  );

  const parsedCustomAmount =
    customSettlementInput !== null && customSettlementInput.trim() !== ''
      ? Number(customSettlementInput)
      : balanceDue;

  const isCustomSettlementInvalid =
    balanceDue > 0 &&
    customSettlementInput !== null &&
    (customSettlementInput.trim() === '' ||
      !Number.isFinite(parsedCustomAmount) ||
      parsedCustomAmount < 0 ||
      parsedCustomAmount > balanceDue + 0.01);

  const effectiveSettlementAmount =
    balanceDue <= 0
      ? 0
      : customSettlementInput !== null && Number.isFinite(parsedCustomAmount)
      ? Math.max(0, Math.min(balanceDue, Math.round(parsedCustomAmount * 100) / 100))
      : balanceDue;

  const remainingAfterSettlement = Math.max(
    0,
    Math.round((balanceDue - effectiveSettlementAmount) * 100) / 100
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const targetRooms = isMulti ? selectedRooms : selectedRooms.length > 0 ? selectedRooms : fallbackRooms;
    if (isMulti && targetRooms.length === 0) {
      setError('Please select at least one physical room number to check out.');
      return;
    }

    if (isCustomSettlementInvalid) {
      setError(`Please enter a valid settlement amount between ₹0 and ₹${balanceDue.toLocaleString('en-IN')}.`);
      return;
    }

    setSubmitting(true);
    try {
      const extraAmt = Math.max(0, Number(additionalCharges) || 0);
      const res = await adminOperations.checkOut({
        bookingReference: booking.booking_reference,
        roomNumbers: targetRooms.length > 0 ? targetRooms : undefined,
        additionalCharges: extraAmt,
        chargeDescription: extraAmt > 0 ? chargeDescription.trim() || 'Incidental Room Charge' : undefined,
        settlementMethod,
        settlementAmount: effectiveSettlementAmount,
        settlementRef: settlementRef.trim() || undefined,
        staffName: staffActorName,
      });

      if (!res?.success) {
        throw new Error(res?.error || 'Check-out failed');
      }

      for (const tr of targetRooms) {
        checkoutPhysicalCard(tr, staffActorName).catch(() => {});
      }

      const fallbackTotal = booking.total_amount + extraAmt;
      const fallbackPaid = Math.min(fallbackTotal, (booking.paid_amount || 0) + effectiveSettlementAmount);
      const fallbackPayStatus =
        fallbackPaid >= fallbackTotal && fallbackTotal > 0
          ? 'successful'
          : fallbackPaid > 0
          ? 'partial'
          : booking.ota_payment_responsibility === 'pay_at_hotel' || booking.payment_status === 'pay_at_hotel'
          ? 'pay_at_hotel'
          : 'pending';

      const departedBooking: Booking = {
        ...booking,
        ...(res?.booking || {}),
        status: res?.booking?.status || 'checked_out',
        total_amount: res?.booking?.total_amount ?? fallbackTotal,
        paid_amount: res?.booking?.paid_amount ?? fallbackPaid,
        payment_status: res?.booking?.payment_status ?? fallbackPayStatus,
      };

      await onSuccess({ departedBooking, roomNumbers: targetRooms });
    } catch (err: any) {
      setError(err?.message || 'Check-out failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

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
              RECEPTION CHECK-OUT &amp; SETTLEMENT
            </span>
            <h3 className="font-serif text-lg font-bold text-[#241912]">
              Checkout{' '}
              {booking.assigned_room_numbers && booking.assigned_room_numbers.length > 1
                ? `Rooms #${booking.assigned_room_numbers.join(', #')}`
                : `Room #${booking.assigned_room_number || booking.room_number || 'Stay'}`}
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
              <p className="font-bold">Checkout could not be completed</p>
              <p className="text-[11px] mt-0.5 leading-relaxed">{error}</p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6D9C5] space-y-1.5">
            <div className="flex justify-between">
              <span>Guest Name:</span>
              <strong>{booking.guest_name}</strong>
            </div>
            <div className="flex justify-between">
              <span>Room Charge:</span>
              <span>₹ {booking.subtotal_amount.toLocaleString('en-IN')}</span>
            </div>
            <div className="flex justify-between">
              <span>GST Taxes (5%):</span>
              <span>₹ {booking.tax_amount.toLocaleString('en-IN')}</span>
            </div>
            <div className="flex justify-between">
              <span>Previously Paid / Covered:</span>
              <span className="text-[#2E7D32] font-semibold">₹ {booking.paid_amount.toLocaleString('en-IN')}</span>
            </div>
            {booking.ota_payment_responsibility === 'prepaid_by_ota' && (
              <div className="mt-1.5 p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 font-semibold">
                Room tariff is PREPAID VIA OTA — do not collect room tariff again. Collect only incidentals if Balance Due &gt; ₹0.
              </div>
            )}
            {(booking.ota_payment_responsibility === 'pay_at_hotel' || booking.payment_status === 'pay_at_hotel') && (
              <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-semibold">
                PAY AT HOTEL — collect remaining folio balance directly from guest.
              </div>
            )}
          </div>

          {booking.assigned_room_numbers && booking.assigned_room_numbers.length > 1 && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-[#33271D]">
                  Select Rooms Checking Out ({booking.assigned_room_numbers.length} Rooms) *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const allActive: string[] = booking.booking_rooms
                      ? (booking.booking_rooms
                          .filter((bm) => bm.status !== 'checked_out')
                          .map((bm) => bm.room_number || '')
                          .filter(Boolean) as string[])
                      : booking.assigned_room_numbers || [];
                    setSelectedRooms((prev) => (prev.length === allActive.length ? [] : [...allActive]));
                  }}
                  className="text-[10px] text-[#8D672F] font-bold hover:underline cursor-pointer"
                >
                  {selectedRooms.length === booking.assigned_room_numbers.length ? 'Deselect All' : 'Select All'}
                </button>
              </div>
              <div className="space-y-1.5 p-2 rounded-2xl bg-[#FAF7F2] border border-[#E6D9C5]">
                {booking.assigned_room_numbers.map((rNum) => {
                  const roomDetail = booking.booking_rooms?.find((bm) => bm.room_number === rNum);
                  const isAlreadyCheckedOut = roomDetail?.status === 'checked_out';
                  const isChecked = selectedRooms.includes(rNum);
                  return (
                    <label
                      key={rNum}
                      className={`flex items-center justify-between p-2 rounded-xl border text-xs cursor-pointer transition-all ${
                        isAlreadyCheckedOut
                          ? 'bg-slate-50 border-slate-200 text-slate-500 opacity-70'
                          : isChecked
                          ? 'bg-white border-[#21180F] shadow-xs'
                          : 'bg-white/60 border-[#E6D9C5] text-gray-600'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={isAlreadyCheckedOut}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedRooms((prev) => [...prev, rNum]);
                            } else {
                              setSelectedRooms((prev) => prev.filter((r) => r !== rNum));
                            }
                          }}
                          className="w-4 h-4 rounded text-[#21180F] focus:ring-[#21180F]"
                        />
                        <span className="font-bold font-mono">Room #{rNum}</span>
                        {roomDetail?.category_name && (
                          <span className="text-[10px] text-[#786A5B]">({roomDetail.category_name})</span>
                        )}
                      </div>
                      <span className="text-[10px] font-semibold text-amber-800">
                        {isAlreadyCheckedOut ? 'Already Checked Out' : isChecked ? 'Will Check Out' : 'Remain In-House'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] uppercase font-semibold text-[#786B61] mb-1">
              Add Incidentals / Minibar / Extra Charges (Optional)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={chargeDescription}
                onChange={(e) => setChargeDescription(e.target.value)}
                placeholder="Description"
                className="flex-1 text-xs p-2.5 sm:p-2 rounded-lg border border-[#EFE3D6]"
              />
              <input
                type="number"
                min="0"
                value={additionalCharges}
                onChange={(e) => setAdditionalCharges(Number(e.target.value) || 0)}
                placeholder="Amount (₹)"
                className="w-full sm:w-28 text-xs p-2.5 sm:p-2 rounded-lg border border-[#EFE3D6] font-mono"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#EFE3D6]/50 border border-[#D8AD56]/30 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#241912]">Net Balance Due at Settlement:</span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-serif text-lg font-bold text-[#382216]">
                  ₹ {balanceDue.toLocaleString('en-IN')}
                </span>
                {balanceDue > 0 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      if (isEditingSettlement) {
                        setIsEditingSettlement(false);
                      } else {
                        if (customSettlementInput === null) {
                          setCustomSettlementInput(String(balanceDue));
                        }
                        setIsEditingSettlement(true);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-[#382216] text-[#382216] hover:text-[#D8AD56] border border-[#D8AD56]/60 text-[11px] font-bold transition-colors shadow-2xs cursor-pointer"
                    title="Edit settlement amount collected at check-out"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{isEditingSettlement ? 'Done' : 'Edit'}</span>
                  </button>
                )}
              </div>
            </div>

            {balanceDue > 0 && (isEditingSettlement || customSettlementInput !== null) && (
              <div className="pt-2.5 border-t border-[#D8AD56]/30 space-y-2">
                {isEditingSettlement && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[11px] uppercase font-semibold text-[#786B61]">
                        Amount Collecting Now (₹)
                      </label>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setCustomSettlementInput(String(balanceDue))}
                          className="text-[10px] font-bold text-[#8D672F] hover:underline cursor-pointer"
                        >
                          Full (₹{balanceDue.toLocaleString('en-IN')})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomSettlementInput('0')}
                          className="text-[10px] font-bold text-amber-800 hover:underline cursor-pointer"
                        >
                          ₹0 (Pay Later)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomSettlementInput(null);
                            setIsEditingSettlement(false);
                          }}
                          className="inline-flex items-center gap-0.5 text-[10px] font-bold text-gray-500 hover:text-black cursor-pointer"
                          title="Reset to full balance"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>Reset</span>
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={balanceDue}
                      step="any"
                      value={customSettlementInput ?? String(balanceDue)}
                      onChange={(e) => setCustomSettlementInput(e.target.value)}
                      placeholder={`0 to ${balanceDue}`}
                      className="w-full p-2.5 sm:p-2 rounded-lg border border-[#D8AD56] bg-white text-sm font-mono font-bold text-[#241912] focus:outline-none focus:ring-1 focus:ring-[#8D672F]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#5C4A3A]">
                    Collecting Now:{' '}
                    <strong className="font-mono text-[#241912]">
                      ₹ {effectiveSettlementAmount.toLocaleString('en-IN')}
                    </strong>
                  </span>
                  <span
                    className={`font-semibold ${
                      remainingAfterSettlement > 0 ? 'text-amber-800' : 'text-emerald-700'
                    }`}
                  >
                    {remainingAfterSettlement > 0
                      ? `Pending After Check-Out: ₹ ${remainingAfterSettlement.toLocaleString('en-IN')}`
                      : 'Full Balance Settled'}
                  </span>
                </div>

                {isCustomSettlementInvalid && (
                  <p className="text-[11px] font-semibold text-red-600">
                    Enter an amount between ₹0 and ₹{balanceDue.toLocaleString('en-IN')}.
                  </p>
                )}

                {!isCustomSettlementInvalid && remainingAfterSettlement > 0 && (
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    <strong>Partial / Pending Settlement:</strong> Guest checks out with{' '}
                    <strong>₹{remainingAfterSettlement.toLocaleString('en-IN')}</strong> remaining due. The pending balance stays collectable across Front Desk, Bookings, Folio &amp; Payments.
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] uppercase font-semibold text-[#786B61] mb-1">
                Settlement Method
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['cash', 'card', 'upi'] as const).map((method) => (
                  <button
                    type="button"
                    key={method}
                    onClick={() => setSettlementMethod(method)}
                    className={`p-2 rounded-lg text-xs font-semibold uppercase border transition-all cursor-pointer ${
                      settlementMethod === method
                        ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56]'
                        : 'bg-white text-gray-700 border-gray-200'
                    }`}
                  >
                    {method}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[11px] uppercase font-semibold text-[#786B61] mb-1">
                Receipt / Ref (Optional)
              </label>
              <input
                type="text"
                value={settlementRef}
                onChange={(e) => setSettlementRef(e.target.value)}
                placeholder="POS-1029 / Cash Counter"
                className="w-full p-2 rounded-lg border border-[#EFE3D6] bg-white text-xs text-[#33271D]"
              />
            </div>
          </div>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-relaxed">
            Checking out releases selected room(s), marks them <b>Vacant Dirty</b> for Housekeeping, and <b>automatically deactivates associated physical RFID keycards</b>.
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
              disabled={submitting || isCustomSettlementInvalid || (isMulti && selectedRooms.length === 0)}
              className="px-5 py-2.5 rounded-xl bg-[#43001F] hover:bg-[#2E0015] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : remainingAfterSettlement > 0 ? (
                <span>
                  {effectiveSettlementAmount > 0
                    ? `Collect ₹${effectiveSettlementAmount.toLocaleString('en-IN')} & Check-Out`
                    : `Complete Check-Out (₹${balanceDue.toLocaleString('en-IN')} Pending)`}
                </span>
              ) : balanceDue === 0 ? (
                <span>Complete Check-Out</span>
              ) : (
                <span>Settle &amp; Complete Check-Out</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
