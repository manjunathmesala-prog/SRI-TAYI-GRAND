'use client';

import React from 'react';
import { Globe, AlertTriangle, CheckCircle2, Banknote, CreditCard } from 'lucide-react';
import type { Booking, OtaPaymentResponsibility, OtaPlatformConfig, PricingMode } from '@/types';

interface OtaBookingFieldsProps {
  platforms: OtaPlatformConfig[];
  selectedPlatform: string;
  onPlatformChange: (id: string) => void;
  customPlatformName: string;
  onCustomPlatformNameChange: (val: string) => void;
  otaVoucherId: string;
  onVoucherIdChange: (val: string) => void;
  duplicateBooking: Booking | null;
  checkingVoucher: boolean;
  otaTotalAmount: string;
  onOtaTotalAmountChange: (val: string) => void;
  pricingMode: PricingMode;
  onPricingModeChange: (mode: PricingMode) => void;
  paymentResponsibility: OtaPaymentResponsibility;
  onPaymentResponsibilityChange: (val: OtaPaymentResponsibility) => void;
  otaPaymentReference: string;
  onOtaPaymentReferenceChange: (val: string) => void;
  standardRackEstimate: number;
  variant?: 'light' | 'dark';
}

export function OtaBookingFields({
  platforms,
  selectedPlatform,
  onPlatformChange,
  customPlatformName,
  onCustomPlatformNameChange,
  otaVoucherId,
  onVoucherIdChange,
  duplicateBooking,
  checkingVoucher,
  otaTotalAmount,
  onOtaTotalAmountChange,
  pricingMode,
  onPricingModeChange,
  paymentResponsibility,
  onPaymentResponsibilityChange,
  otaPaymentReference,
  onOtaPaymentReferenceChange,
  standardRackEstimate,
  variant = 'light',
}: OtaBookingFieldsProps) {
  const isDark = variant === 'dark';
  const cardCls = isDark
    ? 'bg-white/5 border border-[#B18A4A]/40 text-[#FAF6EE]'
    : 'bg-[#FAF7F2] border border-[#D8AD56]/40 text-[#241912]';
  const labelCls = isDark
    ? 'text-[10px] font-bold uppercase tracking-wider text-[#E6D9C5]/80 block mb-1'
    : 'text-[10px] font-bold uppercase tracking-wider text-[#786B61] block mb-1';
  const inputCls = isDark
    ? 'w-full text-xs font-medium p-2.5 rounded-xl border border-[#3a2c1f] bg-black/30 text-white outline-none focus:border-[#D8AD56]'
    : 'w-full text-xs font-medium p-2.5 rounded-xl border border-[#EFE3D6] bg-white text-[#241912] outline-none focus:border-[#D8AD56]';

  return (
    <div className={`p-4 rounded-2xl space-y-4 ${cardCls}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D8AD56]/20">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[#D8AD56]" />
          <span className="font-serif font-bold text-sm">
            OTA Aggregator Platform &amp; Pricing
          </span>
        </div>
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#D8AD56]/20 text-[#D8AD56] font-bold">
          Synced with Channel Ledger
        </span>
      </div>

      {/* Platform Grid */}
      <div>
        <label className={labelCls}>Select OTA Platform *</label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {platforms.map((p) => {
            const active = selectedPlatform === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onPlatformChange(p.id)}
                className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${
                  active
                    ? 'border-[#D8AD56] bg-[#382216] text-[#D8AD56] shadow-xs ring-1 ring-[#D8AD56]/40'
                    : isDark
                    ? 'border-[#3a2c1f] bg-white/5 text-[#E6D9C5] hover:bg-white/10'
                    : 'border-[#EFE3D6] bg-white text-[#241912] hover:bg-[#FAF6EE]'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: p.color || '#D8AD56' }}
                />
                <span className="text-[11px] font-bold truncate">{p.name}</span>
              </button>
            );
          })}
        </div>

        {selectedPlatform === 'other_ota' && (
          <div className="mt-2.5">
            <label className={labelCls}>Custom OTA / Travel Agent Name *</label>
            <input
              type="text"
              value={customPlatformName}
              onChange={(e) => onCustomPlatformNameChange(e.target.value)}
              placeholder="e.g. Yatra / EaseMyTrip / Local Agent"
              className={inputCls}
            />
          </div>
        )}
      </div>

      {/* Voucher ID & OTA Pricing */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>
            OTA Booking / Voucher ID {selectedPlatform === 'other_ota' ? '(Optional)' : '*'}
          </label>
          <input
            type="text"
            required={selectedPlatform !== 'other_ota'}
            value={otaVoucherId}
            onChange={(e) => onVoucherIdChange(e.target.value)}
            placeholder={selectedPlatform === 'other_ota' ? 'Optional voucher ref' : 'e.g. MMT-984210567'}
            className={`${inputCls} font-mono`}
          />
          {checkingVoucher && (
            <p className="text-[10px] text-[#D8AD56] mt-1">Checking for duplicate voucher...</p>
          )}
          {duplicateBooking && (
            <div className="mt-1.5 p-2 rounded-lg bg-red-500/15 border border-red-400/50 text-red-700 dark:text-red-300 text-[11px] flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
              <span>
                Duplicate voucher already exists on booking{' '}
                <strong>{duplicateBooking.booking_reference}</strong> ({duplicateBooking.guest_name}).
              </span>
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className={labelCls.replace(' mb-1', '')}>OTA Booking Price (₹) *</label>
            <span className={`text-[10px] font-mono ${isDark ? 'text-[#E6D9C5]/60' : 'text-[#786B61]'}`}>
              Walk-In Rack: ₹{standardRackEstimate.toLocaleString('en-IN')}
            </span>
          </div>
          <div className="relative">
            <span className="absolute left-3 top-2.5 text-xs font-bold text-[#D8AD56]">₹</span>
            <input
              type="number"
              min="1"
              step="1"
              required
              value={otaTotalAmount}
              onChange={(e) => onOtaTotalAmountChange(e.target.value)}
              placeholder={`e.g. ${standardRackEstimate}`}
              className={`${inputCls} pl-7 font-mono font-bold`}
            />
          </div>
          <div className="flex items-center gap-1.5 mt-1.5">
            <button
              type="button"
              onClick={() => onPricingModeChange('gst_inclusive')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer border ${
                pricingMode === 'gst_inclusive'
                  ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56]'
                  : isDark
                  ? 'bg-white/5 text-[#E6D9C5]/70 border-[#3a2c1f]'
                  : 'bg-white text-[#786B61] border-[#EFE3D6]'
              }`}
            >
              Price Includes GST (All-Inc)
            </button>
            <button
              type="button"
              onClick={() => onPricingModeChange('gst_exclusive')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer border ${
                pricingMode === 'gst_exclusive'
                  ? 'bg-[#382216] text-[#D8AD56] border-[#D8AD56]'
                  : isDark
                  ? 'bg-white/5 text-[#E6D9C5]/70 border-[#3a2c1f]'
                  : 'bg-white text-[#786B61] border-[#EFE3D6]'
              }`}
            >
              +5% GST Extra
            </button>
          </div>
        </div>
      </div>

      {/* Payment Responsibility Split */}
      <div>
        <label className={labelCls}>OTA Payment Mode *</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onPaymentResponsibilityChange('prepaid_by_ota')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              paymentResponsibility === 'prepaid_by_ota'
                ? 'bg-emerald-950/90 border-emerald-500 text-white shadow-sm ring-1 ring-emerald-400/50'
                : isDark
                ? 'bg-white/5 border-[#3a2c1f] text-[#E6D9C5] hover:bg-white/10'
                : 'bg-white border-[#EFE3D6] text-[#241912] hover:bg-emerald-50/40'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                <span>Paid Online via OTA Aggregator</span>
              </span>
              {paymentResponsibility === 'prepaid_by_ota' && (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
            </div>
            <p className="text-[10px] opacity-80 mt-1">
              No money entry required at reception. Tracked under OTA Settlements.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onPaymentResponsibilityChange('pay_at_hotel')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              paymentResponsibility === 'pay_at_hotel'
                ? 'bg-[#382216] border-[#D8AD56] text-white shadow-sm ring-1 ring-[#D8AD56]/50'
                : isDark
                ? 'bg-white/5 border-[#3a2c1f] text-[#E6D9C5] hover:bg-white/10'
                : 'bg-white border-[#EFE3D6] text-[#241912] hover:bg-amber-50/40'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <Banknote className="w-3.5 h-3.5 text-[#D8AD56]" />
                <span>Pay at Hotel (Reception Collects)</span>
              </span>
              {paymentResponsibility === 'pay_at_hotel' && (
                <CheckCircle2 className="w-4 h-4 text-[#D8AD56] shrink-0" />
              )}
            </div>
            <p className="text-[10px] opacity-80 mt-1">
              Guest pays the entered OTA booking amount at desk (Cash / UPI / Card).
            </p>
          </button>
        </div>

        {paymentResponsibility === 'prepaid_by_ota' && (
          <div className="mt-2.5 grid grid-cols-1 gap-2">
            <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 text-[11px] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className={isDark ? 'text-emerald-200' : 'text-emerald-900'}>
                <strong>Prepaid Online via OTA:</strong> Reception drawer collection is skipped automatically (`₹0` counter receipt).
              </span>
            </div>
            <div>
              <label className={labelCls}>OTA Online Transaction / Reference ID (Optional)</label>
              <input
                type="text"
                value={otaPaymentReference}
                onChange={(e) => onOtaPaymentReferenceChange(e.target.value)}
                placeholder="Optional OTA payout or reference number"
                className={inputCls}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
