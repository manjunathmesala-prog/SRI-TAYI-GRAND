'use client';

import React from 'react';
import { Banknote, CheckCircle2, AlertTriangle, Globe } from 'lucide-react';
import type { Booking } from '@/types';
import { getBookingBalanceBreakdown } from '@/lib/walk-in-ota-helpers';

interface CheckInBalanceSectionProps {
  booking: Booking;
  collectPayment: boolean;
  onCollectPaymentChange: (checked: boolean) => void;
  paymentAmount: number;
  onPaymentAmountChange: (amount: number) => void;
  paymentMethod: 'cash' | 'upi' | 'card';
  onPaymentMethodChange: (method: 'cash' | 'upi' | 'card') => void;
  paymentReference: string;
  onPaymentReferenceChange: (ref: string) => void;
  activeCashShiftOpen?: boolean | null;
}

export function CheckInBalanceSection({
  booking,
  collectPayment,
  onCollectPaymentChange,
  paymentAmount,
  onPaymentAmountChange,
  paymentMethod,
  onPaymentMethodChange,
  paymentReference,
  onPaymentReferenceChange,
  activeCashShiftOpen,
}: CheckInBalanceSectionProps) {
  const { total, paid, balanceDue, isPrepaidOta, isPayAtHotelOta, isPartiallyPaid } =
    getBookingBalanceBreakdown(booking);

  return (
    <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E6D9C5] space-y-2.5 text-xs">
      {/* Financial Breakdown Header */}
      <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-white border border-[#EFE3D6] text-center">
        <div>
          <span className="text-[10px] uppercase font-semibold text-[#786A5B] block">Total Bill</span>
          <strong className="font-mono text-sm text-[#241912]">₹{total.toLocaleString('en-IN')}</strong>
        </div>
        <div className="border-x border-[#EFE3D6]">
          <span className="text-[10px] uppercase font-semibold text-[#786A5B] block">
            {isPrepaidOta ? 'OTA Prepaid' : 'Advance Paid'}
          </span>
          <strong className="font-mono text-sm text-emerald-700">₹{paid.toLocaleString('en-IN')}</strong>
        </div>
        <div>
          <span className="text-[10px] uppercase font-semibold text-[#786A5B] block">Balance Due</span>
          <strong className={`font-mono text-sm ${balanceDue > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            ₹{balanceDue.toLocaleString('en-IN')}
          </strong>
        </div>
      </div>

      {/* Status Notice */}
      {isPrepaidOta && balanceDue <= 0 && (
        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] flex items-center gap-2 font-semibold">
          <Globe className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            PREPAID VIA {booking.ota_platform_name || 'OTA'} — Do not collect room tariff from guest.
          </span>
        </div>
      )}

      {isPayAtHotelOta && balanceDue > 0 && (
        <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
          OTA Pay-at-Hotel Booking ({booking.ota_platform_name || 'OTA'}): Collect remaining ₹
          {balanceDue.toLocaleString('en-IN')} at reception.
        </div>
      )}

      {isPartiallyPaid && !isPayAtHotelOta && (
        <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
          Advance deposit ₹{paid.toLocaleString('en-IN')} received earlier — collect remaining ₹
          {balanceDue.toLocaleString('en-IN')} on check-in.
        </div>
      )}

      {!isPrepaidOta && balanceDue === 0 && (
        <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] flex items-center gap-1.5 font-semibold">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>Full folio payment settled (₹0 balance remaining).</span>
        </div>
      )}

      {/* Balance Collection Form */}
      {balanceDue > 0 && (
        <>
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-[#8D672F]">
              <Banknote className="w-3.5 h-3.5 text-[#D8AD56]" />
              <span>Collect Remaining Balance at Check-In</span>
            </div>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={collectPayment}
                onChange={(e) => {
                  onCollectPaymentChange(e.target.checked);
                  if (e.target.checked && paymentAmount <= 0) {
                    onPaymentAmountChange(balanceDue);
                  }
                }}
                className="w-4 h-4 text-[#D8AD56] rounded"
              />
              <span className="text-xs font-semibold text-[#241912]">Collect Now</span>
            </label>
          </div>

          {collectPayment && (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                    Amount to Collect (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={balanceDue}
                    value={paymentAmount}
                    onChange={(e) => onPaymentAmountChange(Math.max(0, Number(e.target.value)))}
                    className="w-full p-2 text-xs font-mono font-bold rounded-xl border border-[#EFE3D6] bg-white text-[#241912]"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                    Payment Method
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {(['cash', 'upi', 'card'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onPaymentMethodChange(m)}
                        className={`py-2 px-1.5 rounded-lg text-[11px] font-bold uppercase border cursor-pointer transition-all ${
                          paymentMethod === m
                            ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56]'
                            : 'bg-white text-[#5C4A3A] border-[#EFE3D6] hover:bg-[#FAF6EE]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#786B61] uppercase block mb-1">
                  Receipt / UTR / POS Ref (Optional)
                </label>
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => onPaymentReferenceChange(e.target.value)}
                  placeholder="Optional UTR number, POS auth code, or drawer note"
                  className="w-full p-2 text-xs rounded-xl border border-[#EFE3D6] bg-white text-[#241912]"
                />
              </div>

              {paymentMethod === 'cash' && activeCashShiftOpen === false && (
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[10px] flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    No active Duty Manager cash shift is currently open. Cash payment will post to Payments Ledger; open a Cash Shift in Cashbook for drawer reconciliation.
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
