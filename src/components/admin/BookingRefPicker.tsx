'use client';

import { useMemo, useRef, useState } from 'react';
import { Booking, PaymentRecord } from '@/types';
import { getBookingAdvanceBreakdown } from '@/lib/walk-in-ota-helpers';
import { ChevronDown, Search, CheckCircle2, AlertTriangle, X } from 'lucide-react';

interface BookingRefPickerProps {
  bookings: Booking[];
  payments?: PaymentRecord[];
  loading?: boolean;
  value: string;
  onChange: (bookingReference: string, matchedBooking?: Booking) => void;
  label?: React.ReactNode;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  allowUnmatchedNotice?: boolean;
}

function getRoomDisplay(b: Booking): string {
  if (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0) {
    return b.assigned_room_numbers.join(', ');
  }
  return b.assigned_room_number || 'Unassigned';
}

export function BookingRefPicker({
  bookings,
  payments,
  loading = false,
  value,
  onChange,
  label = 'Booking Reference *',
  placeholder = 'Search Guest Name, Room # (e.g. 101) or TG-FD-...',
  required = false,
  disabled = false,
  allowUnmatchedNotice = false,
}: BookingRefPickerProps) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const matchedBooking = useMemo(() => {
    const clean = value.trim().toLowerCase();
    if (!clean) return undefined;
    return bookings.find(
      (b) =>
        b.booking_reference?.trim().toLowerCase() === clean ||
        b.id?.trim().toLowerCase() === clean
    );
  }, [bookings, value]);

  const breakdown = useMemo(() => {
    if (!matchedBooking) return null;
    if (payments) {
      return getBookingAdvanceBreakdown(matchedBooking, payments);
    }
    const total = Number(matchedBooking.total_amount || 0);
    const paid = Number(matchedBooking.paid_amount || 0);
    return {
      total,
      paid,
      balanceDue: Math.max(0, total - paid),
    };
  }, [matchedBooking, payments]);

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    const candidates = bookings.filter((b) => b.status !== 'cancelled' && b.status !== 'no_show');
    const filtered = !q
      ? candidates
      : candidates.filter((b) => {
          const roomStr = getRoomDisplay(b).toLowerCase();
          return (
            b.booking_reference?.toLowerCase().includes(q) ||
            b.guest_name?.toLowerCase().includes(q) ||
            b.guest_phone?.toLowerCase().includes(q) ||
            roomStr.includes(q)
          );
        });

    const rank = (status: string) => {
      if (status === 'checked_in') return 0;
      if (status === 'confirmed') return 1;
      if (status === 'pending') return 2;
      return 3;
    };

    return [...filtered]
      .sort((a, b) => {
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return (
          new Date(b.created_at || b.check_in_date || 0).getTime() -
          new Date(a.created_at || a.check_in_date || 0).getTime()
        );
      })
      .slice(0, 8);
  }, [bookings, value]);

  return (
    <div className="space-y-1.5">
      {label && (
        <label className="block font-semibold text-gray-700 text-xs">{label}</label>
      )}

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#8D672F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          required={required}
          disabled={disabled}
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(e) => {
            const nextVal = e.target.value;
            const exact = bookings.find(
              (b) => b.booking_reference?.trim().toLowerCase() === nextVal.trim().toLowerCase()
            );
            onChange(nextVal, exact);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full pl-8 pr-14 py-2 rounded-xl border border-[#EFE3D6] text-xs font-mono text-[#241912] bg-white focus:outline-none focus:ring-2 focus:ring-[#D8AD56]/25 focus:border-[#D8AD56] disabled:opacity-50"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {value && !disabled && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange('', undefined);
                setOpen(true);
                inputRef.current?.focus();
              }}
              className="p-0.5 text-gray-400 hover:text-gray-700 cursor-pointer"
              aria-label="Clear booking selection"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen((prev) => !prev)}
            className="p-0.5 text-[#8D672F] hover:text-[#43001F] cursor-pointer disabled:opacity-40"
            aria-label="Toggle booking suggestions"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && !disabled && (
          <div className="mt-1.5 rounded-xl border border-[#E6D9C5] bg-white shadow-lg max-h-52 overflow-y-auto divide-y divide-[#FAF6EE]">
            {loading ? (
              <div className="px-3 py-2.5 text-[11px] text-[#786A5B]">
                Loading active bookings...
              </div>
            ) : suggestions.length === 0 ? (
              <div className="px-3 py-2.5 text-[11px] text-[#786A5B]">
                No matching active booking found for &ldquo;{value.trim()}&rdquo;.
              </div>
            ) : (
              suggestions.map((b) => {
                const roomNum = getRoomDisplay(b);
                const total = Number(b.total_amount || 0);
                const paid = Number(b.paid_amount || 0);
                const due = Math.max(0, total - paid);
                const isSelected =
                  b.booking_reference?.toLowerCase() === value.trim().toLowerCase();
                return (
                  <button
                    key={b.id || b.booking_reference}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(b.booking_reference, b);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      isSelected ? 'bg-[#FAF6EE]' : 'hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[11px] text-[#241912]">
                          {b.booking_reference}
                        </span>
                        <span className="px-1.5 py-0.2 rounded bg-stone-100 text-[#43001F] font-semibold text-[10px]">
                          Rm {roomNum}
                        </span>
                        <span className="text-[10px] uppercase font-bold text-[#8D672F]">
                          {b.status.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-600 truncate">
                        {b.guest_name}
                        {b.guest_phone ? ` • ${b.guest_phone}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <div className="text-[10px] text-gray-500">
                        Total ₹{total.toLocaleString('en-IN')}
                      </div>
                      <div
                        className={`text-[10px] font-bold ${
                          due > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {due > 0 ? `Due ₹${due.toLocaleString('en-IN')}` : 'Settled'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
      )}

      {/* Live selected booking preview / mismatch guard */}
      {matchedBooking && breakdown ? (
        <div className="p-2.5 rounded-xl bg-[#FAF6EE] border border-[#E6D9C5] text-[11px] text-[#382216] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1 text-emerald-800 truncate">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {matchedBooking.guest_name} (Room {getRoomDisplay(matchedBooking)})
              </span>
            </span>
            <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-white border border-[#E6D9C5]">
              {matchedBooking.status.replace('_', ' ')}
            </span>
          </div>
          <div className="flex items-center justify-between font-mono text-[10px]">
            <span>Total: ₹{breakdown.total.toLocaleString('en-IN')}</span>
            <span className="text-emerald-700">
              Paid: ₹{breakdown.paid.toLocaleString('en-IN')}
            </span>
            <span className="font-bold text-[#43001F]">
              Due: ₹{breakdown.balanceDue.toLocaleString('en-IN')}
            </span>
          </div>
        </div>
      ) : (
        value.trim().length > 0 &&
        !loading &&
        bookings.length > 0 &&
        !allowUnmatchedNotice && (
          <p className="text-[10.5px] text-amber-800 flex items-center gap-1.5 px-1">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              No exact booking match for &ldquo;{value.trim()}&rdquo; — select one from the list above or switch to Pre-Booking Advance.
            </span>
          </p>
        )
      )}
    </div>
  );
}
