'use client';

import React, { useEffect, useState } from 'react';
import { Booking, PaymentRecord } from '@/types';
import { getAdminHeaders } from '@/lib/auth-storage';
import { Printer, X, ShieldCheck, CheckCircle2, BedDouble, Calendar, User, Phone, MapPin } from 'lucide-react';

interface PrintGrcModalProps {
  isOpen: boolean;
  onClose: () => void;
  booking: Booking | null;
  payments?: PaymentRecord[];
}

export function PrintGrcModal({ isOpen, onClose, booking, payments: propPayments }: PrintGrcModalProps) {
  const [fetchedPayments, setFetchedPayments] = useState<PaymentRecord[]>([]);

  useEffect(() => {
    if (!isOpen || !booking?.booking_reference || propPayments) {
      setFetchedPayments([]);
      return;
    }
    let active = true;
    fetch(`/api/admin/payments?bookingReference=${encodeURIComponent(booking.booking_reference)}`, {
      headers: getAdminHeaders(),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.success && Array.isArray(data.payments)) {
          setFetchedPayments(data.payments.filter((p: PaymentRecord) => p.status === 'successful'));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, booking?.booking_reference, propPayments]);

  const itemizedPayments = (propPayments || fetchedPayments).filter(
    (p) => p.status === 'successful' && Number(p.amount) > 0
  );

  if (!isOpen || !booking) return null;

  const handlePrint = () => {
    window.print();
  };

  const todayFormatted = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date());

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start sm:items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
      {/* Screen Container */}
      <div className="bg-white rounded-2xl border border-[#D8AD56]/40 max-w-3xl w-full shadow-2xl max-h-[90dvh] overflow-y-auto my-auto print:m-0 print:p-0 print:border-none print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:w-full">
        {/* Screen Action Bar (Hidden in Print) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-[#241912] text-white border-b border-[#D8AD56]/30 sticky top-0 z-10 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-[#D8AD56] shrink-0" />
            <div className="min-w-0">
              <h3 className="font-serif text-sm font-bold tracking-wide">
                Guest Registration Card (GRC) • Statutory Form C
              </h3>
              <p className="text-[11px] text-[#EFE3D6]/70">
                Official guest check-in declaration & counter signature document
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handlePrint}
              className="px-4 py-2 min-h-[40px] rounded-xl bg-[#D8AD56] hover:bg-[#b58e3e] text-[#241912] text-xs font-bold transition-all flex items-center gap-2 shadow-sm cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print Registration Card</span>
            </button>
            <button
              onClick={onClose}
              aria-label="Close GRC"
              className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable GRC Document Content */}
        <div className="p-4 sm:p-8 bg-white text-[#241912] print:p-4 print:text-black">
          {/* Hotel Letterhead */}
          <div className="border-b-2 border-[#241912] pb-4 mb-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-widest text-[#8D672F] print:text-gray-700">
                  HOTEL MANAGEMENT & STATUTORY GUEST LOG
                </span>
                <h1 className="font-serif text-2xl font-black text-[#241912] tracking-wide print:text-2xl">
                  SRI TAYI GRAND
                </h1>
                <p className="text-xs text-[#5D534A] mt-0.5 print:text-gray-600">
                  Near Clock Tower, Bypass Road, Kadiri, Sri Sathya Sai District, Andhra Pradesh &ndash; 515591
                </p>
                <p className="text-[11px] text-[#5D534A] print:text-gray-600">
                  Phone: <strong>+91 94401 25899</strong> | Email: <strong>stay@sritayigrand.com</strong> | Web: <strong>sritayigrand.com</strong>
                </p>
              </div>
              <div className="text-right">
                <span className="inline-block px-3 py-1 bg-[#FAF6EE] border border-[#D8AD56] text-[#241912] font-serif font-black text-xs uppercase tracking-wider rounded print:border-black print:bg-white">
                  GUEST REGISTRATION CARD (GRC)
                </span>
                <p className="text-[10px] font-mono font-bold text-[#786B61] mt-1">
                  GRC No: {booking.booking_reference}
                </p>
                <p className="text-[10px] text-[#786B61]">
                  Printed: {todayFormatted}
                </p>
              </div>
            </div>
          </div>

          {/* Section 1: Room & Stay Particulars */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 p-3 bg-[#FAF7F2] border border-[#EFE3D6] rounded-lg text-xs print:bg-white print:border-gray-300">
            <div>
              <span className="text-[10px] uppercase font-bold text-[#786B61] block">Assigned Room</span>
              <span className="font-serif font-bold text-base text-[#241912]">
                {booking.assigned_room_numbers && booking.assigned_room_numbers.length > 1
                  ? `Rooms #${booking.assigned_room_numbers.join(', #')} (${booking.assigned_room_numbers.length} Rooms)`
                  : booking.assigned_room_number || booking.room_number
                  ? `Room #${booking.assigned_room_number || booking.room_number}`
                  : 'To Assign at Check-In'}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[#786B61] block">Category</span>
              <span className="font-bold text-[#241912]">{booking.category_name}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[#786B61] block">Check-In Date</span>
              <span className="font-mono font-bold text-[#241912]">{booking.check_in_date} (12:00 PM)</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[#786B61] block">Check-Out Date</span>
              <span className="font-mono font-bold text-[#241912]">{booking.check_out_date} (11:00 AM)</span>
            </div>
          </div>

          {/* Section 2: Statutory Guest Details Table */}
          <div className="mb-4">
            <h4 className="text-[11px] uppercase font-black tracking-wider text-[#8D672F] mb-2 flex items-center gap-1.5 print:text-black">
              <span>1. Guest Particulars (Form C Compliance)</span>
            </h4>
            <div className="border border-[#241912] rounded overflow-x-auto touch-scroll text-xs">
              <table className="w-full min-w-[520px] border-collapse">
                <tbody>
                  <tr className="border-b border-gray-300">
                    <td className="p-2 font-bold bg-[#FAF7F2] w-1/4 border-r border-gray-300 print:bg-gray-100">Full Name</td>
                    <td className="p-2 font-bold text-sm w-1/4 border-r border-gray-300">{booking.guest_name}</td>
                    <td className="p-2 font-bold bg-[#FAF7F2] w-1/4 border-r border-gray-300 print:bg-gray-100">Mobile Phone</td>
                    <td className="p-2 font-mono font-bold w-1/4">{booking.guest_phone}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Email Address</td>
                    <td className="p-2 border-r border-gray-300">{booking.guest_email || 'Not Provided'}</td>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Nationality</td>
                    <td className="p-2 font-bold">{booking.nationality || 'Indian'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Govt ID Type</td>
                    <td className="p-2 font-bold border-r border-gray-300">{booking.id_proof_type || 'Aadhaar Card'}</td>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Govt ID Number</td>
                    <td className="p-2 font-mono font-bold">{booking.id_proof_number || 'To be verified at counter'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">City / State of Origin</td>
                    <td className="p-2 border-r border-gray-300">{booking.city_of_origin || 'Kadiri, Andhra Pradesh'}</td>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Purpose of Visit</td>
                    <td className="p-2">{booking.purpose_of_visit || 'Pilgrimage / Temple Darshan'}</td>
                  </tr>
                  <tr>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">No. of Occupants</td>
                    <td className="p-2 border-r border-gray-300">
                      {booking.adults_count || 1} Adult(s), {booking.children_count || 0} Child(ren)
                    </td>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Keycard SN / UID</td>
                    <td className="p-2 font-mono">{booking.keycard_uid || 'RFID Issued'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Tariff & Settlement Particulars */}
          <div className="mb-4">
            <h4 className="text-[11px] uppercase font-black tracking-wider text-[#8D672F] mb-2 flex items-center gap-1.5 print:text-black">
              <span>2. Tariff & Financial Settlement</span>
            </h4>
            <div className="border border-[#241912] rounded overflow-x-auto touch-scroll text-xs">
              <table className="w-full min-w-[520px] border-collapse">
                <tbody>
                  <tr className="border-b border-gray-300">
                    <td className="p-2 font-bold bg-[#FAF7F2] w-1/4 border-r border-gray-300 print:bg-gray-100">Room Rent Subtotal</td>
                    <td className="p-2 font-mono w-1/4 border-r border-gray-300">₹ {booking.subtotal_amount.toLocaleString('en-IN')}</td>
                    <td className="p-2 font-bold bg-[#FAF7F2] w-1/4 border-r border-gray-300 print:bg-gray-100">GST (5% CGST+SGST)</td>
                    <td className="p-2 font-mono w-1/4">₹ {booking.tax_amount.toLocaleString('en-IN')}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Total Stay Tariff</td>
                    <td className="p-2 font-mono font-bold text-sm border-r border-gray-300">₹ {booking.total_amount.toLocaleString('en-IN')}</td>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Paid / Mode</td>
                    <td className="p-2 font-mono font-bold text-sm text-[#2E7D32]">
                      ₹ {(booking.paid_amount || 0).toLocaleString('en-IN')} (
                      {booking.ota_payment_responsibility === 'prepaid_by_ota'
                        ? 'OTA Prepaid'
                        : booking.payment_method || 'counter'}
                      )
                    </td>
                  </tr>
                  <tr>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Channel / Reference</td>
                    <td className="p-2 border-r border-gray-300">
                      {booking.ota_platform_name
                        ? `${booking.ota_platform_name}${booking.ota_voucher_id ? ` (${booking.ota_voucher_id})` : ''}`
                        : booking.booking_source || 'Direct Counter'}
                    </td>
                    <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Balance Due</td>
                    <td className="p-2 font-mono font-bold text-sm text-[#241912]">
                      {Math.max(0, (booking.total_amount || 0) - (booking.paid_amount || 0)) > 0
                        ? `₹ ${Math.max(0, (booking.total_amount || 0) - (booking.paid_amount || 0)).toLocaleString('en-IN')} (Due at Desk)`
                        : '₹ 0 (Settled)'}
                    </td>
                  </tr>
                  {itemizedPayments.length > 0 && (
                    <tr className="border-t border-gray-300">
                      <td className="p-2 font-bold bg-[#FAF7F2] border-r border-gray-300 print:bg-gray-100">Payment History</td>
                      <td colSpan={3} className="p-2 font-mono text-[11px] space-y-0.5">
                        {itemizedPayments.map((pm, idx) => (
                          <div key={pm.id || idx}>
                            {new Date(pm.paid_at || pm.created_at).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                            })}{' '}
                            &bull; {String(pm.payment_method || 'counter').toUpperCase()}: ₹
                            {Number(pm.amount).toLocaleString('en-IN')}
                            {pm.payment_reference ? ` (${pm.payment_reference})` : ''}
                          </div>
                        ))}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 4: Rules & Guest Declaration */}
          <div className="mb-6 p-3 bg-gray-50 border border-gray-300 rounded text-[10px] text-gray-700 leading-relaxed print:bg-white print:text-black print:border-gray-400">
            <h5 className="font-bold uppercase text-[10px] text-[#241912] mb-1 print:text-black">
              Guest Declaration & Hotel Terms (Sarais Act, 1867 & AP Police Norms):
            </h5>
            <ol className="list-decimal pl-4 space-y-0.5">
              <li>Check-out time is strictly <strong>11:00 AM IST</strong>. Extensions are subject to availability and extra tariff charges.</li>
              <li>Management shall not be held liable for any loss, theft, or damage of jewelry, money, or valuables not deposited in hotel safe.</li>
              <li>Smoking, consumption of alcohol in corridors/public areas, and prohibited illegal substances are strictly forbidden on hotel premises.</li>
              <li>Guests are financially liable for any physical damage or breakage to hotel room inventory, linen, or electronic fixtures.</li>
              <li>I solemnly declare that all personal and identification particulars stated above are true and accurate.</li>
            </ol>
          </div>

          {/* Section 5: Signature Blocks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 sm:gap-8 pt-4 border-t border-gray-300 print:grid-cols-2">
            <div className="text-center pt-8 border-t-2 border-dashed border-gray-400">
              <p className="text-xs font-bold text-[#241912] uppercase tracking-wider">
                Guest Signature
              </p>
              <p className="text-[10px] text-[#786B61] mt-0.5">
                ({booking.guest_name})
              </p>
            </div>
            <div className="text-center pt-8 border-t-2 border-dashed border-gray-400">
              <p className="text-xs font-bold text-[#241912] uppercase tracking-wider">
                Front Desk Executive / Duty Manager
              </p>
              <p className="text-[10px] text-[#786B61] mt-0.5">
                Sri Tayi Grand, Kadiri
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
