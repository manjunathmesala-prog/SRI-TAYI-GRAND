'use client';

import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { use, useState, useEffect } from 'react';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Booking } from '@/types';
import {
  CheckCircle2,
  Printer,
  ArrowRight,
  Building,
  Calendar,
  XCircle,
  AlertCircle,
  X,
  RefreshCw,
  CreditCard,
} from 'lucide-react';

declare global {
  interface Window {
    Razorpay: any;
  }
}

interface ConfirmationPageProps {
  params: Promise<{ reference: string }>;
}

export default function ConfirmationPage({ params }: ConfirmationPageProps) {
  const resolvedParams = use(params);
  const reference = resolvedParams.reference;

  const [booking, setBooking] = useState<(Booking & { guestVerified?: boolean }) | null>(null);
  const [guestVerified, setGuestVerified] = useState<boolean>(true);
  const [verifyContact, setVerifyContact] = useState('');
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!booking && reference) {
      fetch(`/api/bookings/verify?reference=${encodeURIComponent(reference)}`, {
        credentials: 'same-origin',
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.success && data.booking) {
            setBooking(data.booking);
            setGuestVerified(data.guestVerified !== false && data.booking.guestVerified !== false);
          }
        })
        .catch(() => {})
        .finally(() => setIsLoading(false));
    }
  }, [booking, reference]);

  const handleVerifyContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyContact.trim()) return;
    setVerifyLoading(true);
    setVerifyError(null);
    try {
      const res = await fetch(
        `/api/bookings/verify?reference=${encodeURIComponent(reference)}&verifyContact=${encodeURIComponent(verifyContact.trim())}`,
        { credentials: 'same-origin' }
      );
      const data = await res.json();
      if (data.success && data.booking && data.guestVerified) {
        setBooking(data.booking);
        setGuestVerified(true);
      } else {
        setVerifyError('Phone number or email does not match this reservation.');
      }
    } catch {
      setVerifyError('Unable to verify reservation right now.');
    } finally {
      setVerifyLoading(false);
    }
  };

  // Modals state
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('Change of travel plans');
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [newCheckIn, setNewCheckIn] = useState(booking?.check_in_date || '');
  const [newCheckOut, setNewCheckOut] = useState(booking?.check_out_date || '');
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  const [payingBalance, setPayingBalance] = useState(false);
  const [balancePayError, setBalancePayError] = useState<string | null>(null);
  const [balancePaySuccess, setBalancePaySuccess] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || window.Razorpay) return;
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    document.body.appendChild(script);
    return () => {
      if (document.body.contains(script)) {
        document.body.removeChild(script);
      }
    };
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center">
        <RefreshCw className="w-6 h-6 animate-spin text-[#D8AD56]" />
      </div>
    );
  }


  if (!booking) {
    notFound();
  }

  const handlePrint = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  const handleCancelBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setCancelLoading(true);
    setCancelError(null);
    try {
      const contactValue = verifyContact.trim();
      const res = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          bookingReference: booking.booking_reference,
          reason: cancelReason,
          ...(contactValue.includes('@') ? { guestEmail: contactValue } : contactValue ? { guestPhone: contactValue } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to cancel booking');
      }
      setBooking((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
      setShowCancelModal(false);
    } catch (err: any) {
      setCancelError(err.message || 'Error processing cancellation');
    } finally {
      setCancelLoading(false);
    }
  };

  const handleRescheduleBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setRescheduleLoading(true);
    setRescheduleError(null);
    try {
      const contactValue = verifyContact.trim();
      const res = await fetch('/api/bookings/reschedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          bookingReference: booking.booking_reference,
          newCheckInDate: newCheckIn,
          newCheckOutDate: newCheckOut,
          ...(contactValue.includes('@') ? { guestEmail: contactValue } : contactValue ? { guestPhone: contactValue } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to reschedule dates');
      }
      if (data.booking) {
        setBooking(data.booking);
      }
      setShowRescheduleModal(false);
    } catch (err: any) {
      setRescheduleError(err.message || 'Error processing reschedule');
    } finally {
      setRescheduleLoading(false);
    }
  };

  const isCancelled = booking.status === 'cancelled';
  const isConfirmed = booking.status === 'confirmed';
  const totalAmount = Number(booking.total_amount || 0);
  const paidAmount = Number(booking.paid_amount || 0);
  const remainingBalance = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);

  const handlePayRemainingBalance = async () => {
    if (!booking || remainingBalance <= 0) return;
    setPayingBalance(true);
    setBalancePayError(null);
    setBalancePaySuccess(null);

    try {
      const orderRes = await fetch('/api/razorpay/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingReference: booking.booking_reference,
          paymentPlan: 'balance',
        }),
      });
      const orderData = await orderRes.json();
      if (!orderRes.ok || !orderData.success || !orderData.orderId) {
        throw new Error(orderData.error || 'Could not initiate balance payment.');
      }
      const activeKey = orderData.keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '';
      if (!activeKey || typeof window.Razorpay !== 'function') {
        throw new Error('Razorpay payment window is unavailable right now.');
      }

      const rzp = new window.Razorpay({
        key: activeKey,
        amount: orderData.amount,
        currency: orderData.currency || 'INR',
        name: 'SRI TAYI GRAND',
        description: `Balance Payment • Booking #${booking.booking_reference}`,
        order_id: orderData.orderId,
        image: '/images/hotel/tayi-grand-logo.png',
        prefill: {
          name: booking.guest_name,
          email: booking.guest_email,
          contact: booking.guest_phone ? booking.guest_phone.replace(/\D/g, '').slice(-10) : undefined,
        },
        theme: { color: '#43001F' },
        handler: async (resp: any) => {
          try {
            const verifyRes = await fetch('/api/bookings/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                bookingReference: booking.booking_reference,
                razorpayOrderId: resp.razorpay_order_id || orderData.orderId,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              }),
            });
            const verifyData = await verifyRes.json();
            if (!verifyRes.ok || !verifyData.success) {
              throw new Error(verifyData.error || 'Payment verification failed.');
            }
            if (verifyData.booking) {
              setBooking(verifyData.booking);
            } else {
              setBooking((prev) =>
                prev
                  ? {
                      ...prev,
                      paid_amount: totalAmount,
                      payment_status: 'successful',
                      payment_method: 'online',
                    }
                  : prev
              );
            }
            setBalancePaySuccess('Remaining balance settled cleanly!');
          } catch (vErr: any) {
            setBalancePayError(vErr?.message || 'Verification failed. Contact front desk.');
          } finally {
            setPayingBalance(false);
          }
        },
        modal: {
          ondismiss: () => setPayingBalance(false),
        },
      });
      rzp.on('payment.failed', (resp: any) => {
        setBalancePayError(resp.error?.description || 'Payment failed. Please try again.');
        setPayingBalance(false);
      });
      rzp.open();
    } catch (err: any) {
      setBalancePayError(err?.message || 'Unable to start balance payment.');
      setPayingBalance(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-[#F8F1E9]">
      <Header transparentInitially={false} />

      <main className="flex-grow pt-28 sm:pt-32 pb-24 print:pt-4 print:pb-4">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Confirmation Card */}
          <div className="bg-white rounded-3xl border border-[#D8AD56]/30 shadow-luxury overflow-hidden">
            {/* Header Success / Cancel Banner */}
            <div
              className={`p-8 sm:p-10 text-center relative overflow-hidden text-white ${
                isCancelled ? 'bg-[#3A1414]' : 'bg-[#20120B]'
              }`}
            >
              <div
                className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4 ${
                  isCancelled
                    ? 'bg-red-500/20 border border-red-400 text-red-300'
                    : 'bg-[#D8AD56]/20 border border-[#D8AD56] text-[#D8AD56]'
                }`}
              >
                {isCancelled ? <XCircle className="w-8 h-8" /> : <CheckCircle2 className="w-8 h-8" />}
              </div>
              <span
                className={`text-[11px] uppercase tracking-[0.25em] font-semibold block mb-1 ${
                  isCancelled ? 'text-red-300' : 'text-[#D8AD56]'
                }`}
              >
                {isCancelled ? 'Reservation Cancelled' : 'Reservation Confirmed'}
              </span>
              <h1 className="font-serif text-2xl sm:text-3xl font-normal text-white">
                {isCancelled ? `Booking Cancelled, ${booking.guest_name}` : `We Await Your Arrival, ${booking.guest_name}`}
              </h1>
              <p className="text-xs text-[#EFE3D6]/75 mt-2 max-w-sm mx-auto font-light">
                {isCancelled
                  ? 'This reservation is cancelled. Any eligible refund will be credited per hotel policy.'
                  : 'Your reservation at Sri Tayi Grand is confirmed. A copy of details has been dispatched to your mobile.'}
              </p>

              {/* Reference Badge */}
              <div className="mt-6 inline-block bg-[#2A180E] border border-[#D8AD56]/40 rounded-full px-6 py-2">
                <span className="text-[9px] uppercase tracking-[0.2em] text-[#D8AD56] block font-medium">
                  Reference Code
                </span>
                <span className="font-mono text-sm sm:text-base font-semibold text-white tracking-widest">
                  {booking.booking_reference}
                </span>
              </div>
            </div>

              {/* Stay Details */}
            <div className="p-7 sm:p-9 space-y-6">
              {!guestVerified && (
                <form
                  onSubmit={handleVerifyContact}
                  className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#D8AD56]/50 space-y-2.5 print:hidden"
                >
                  <p className="text-xs font-medium text-[#241912]">
                    Verify your registered phone number or email to unlock full guest details and booking modifications:
                  </p>
                  {verifyError && (
                    <p className="text-[11px] text-red-700 font-medium">{verifyError}</p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={verifyContact}
                      onChange={(e) => setVerifyContact(e.target.value)}
                      placeholder="10-digit mobile number or email"
                      className="flex-1 px-3 py-2 rounded-xl border border-[#EFE3D6] bg-white text-xs text-[#241912]"
                    />
                    <button
                      type="submit"
                      disabled={verifyLoading}
                      className="px-4 py-2 rounded-xl bg-[#43001F] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {verifyLoading ? 'Verifying...' : 'Verify'}
                    </button>
                  </div>
                </form>
              )}

              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-5 border-b border-[#F8F1E9]">
                <div>
                  <h2 className="font-serif text-xl font-medium text-[#241912]">
                    {booking.category_name}
                  </h2>
                  <div className="flex items-center gap-1.5 text-xs text-[#786B61] mt-1 font-light">
                    <Building className="w-3.5 h-3.5 text-[#D8AD56]" />
                    <span>Sri Tayi Grand • Kadiri, Andhra Pradesh</span>
                  </div>
                </div>

                <span
                  className={`text-xs font-semibold px-3 py-1 rounded-full uppercase tracking-wider ${
                    isCancelled
                      ? 'text-red-800 bg-red-100'
                      : 'text-[#2E7D32] bg-[#E8F5E9]'
                  }`}
                >
                  {booking.status}
                </span>
              </div>

              {/* Check-in & Check-out */}
              <div className="grid grid-cols-2 gap-4 bg-[#FAF7F2] p-5 rounded-2xl border border-[#EFE3D6]/70">
                <div>
                  <span className="text-[10px] uppercase tracking-[0.2em] font-semibold text-[#8C7A6B] block">
                    Check-In
                  </span>
                  <span className="font-serif text-base text-[#241912] block mt-1">
                    {booking.check_in_date}
                  </span>
                  <span className="text-xs text-[#786B61] font-light">From 2:00 PM</span>
                </div>

                <div>
                  <span className="text-[10px] uppercase tracking-[0.2em] font-semibold text-[#8C7A6B] block">
                    Check-Out
                  </span>
                  <span className="font-serif text-base text-[#241912] block mt-1">
                    {booking.check_out_date}
                  </span>
                  <span className="text-xs text-[#786B61] font-light">Until 11:00 AM</span>
                </div>
              </div>

              {/* Guest & Payment Summary */}
              <div className="space-y-3 text-xs text-[#786B61] font-light">
                <div className="flex justify-between">
                  <span>Primary Guest</span>
                  <span className="text-[#241912] font-medium">{booking.guest_name}</span>
                </div>
                <div className="flex justify-between">
                  <span>Occupancy</span>
                  <span className="text-[#241912] font-medium">{booking.adults_count} Guests</span>
                </div>
                <div className="flex justify-between">
                  <span>Payment Method</span>
                  <span className="text-[#241912] font-medium">
                    {booking.payment_status === 'partial'
                      ? 'Partial Advance Paid (Online)'
                      : booking.payment_method === 'pay_at_hotel'
                      ? 'Pay upon arrival'
                      : 'Online Paid'}
                  </span>
                </div>
                <div className="pt-3 border-t border-[#F8F1E9] flex justify-between text-base font-medium text-[#241912]">
                  <span>Total Amount</span>
                  <span className="font-serif text-lg">₹{totalAmount.toLocaleString('en-IN')}</span>
                </div>
                {(paidAmount > 0 || remainingBalance > 0) && (
                  <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#EFE3D6] space-y-1.5">
                    <div className="flex justify-between text-xs font-medium">
                      <span className="text-[#786B61]">Advance Paid</span>
                      <span className="text-emerald-700 font-bold">₹{paidAmount.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-xs font-medium">
                      <span className="text-[#786B61]">Remaining Balance Due at Check-In</span>
                      <span className={`font-bold ${remainingBalance > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
                        {remainingBalance > 0 ? `₹${remainingBalance.toLocaleString('en-IN')}` : '₹0 (Settled)'}
                      </span>
                    </div>
                  </div>
                )}

                {balancePaySuccess && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
                    {balancePaySuccess}
                  </div>
                )}
                {balancePayError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                    {balancePayError}
                  </div>
                )}

                {!isCancelled && booking.status !== 'checked_out' && remainingBalance > 0 && (
                  <div className="pt-1 print:hidden">
                    <button
                      type="button"
                      onClick={handlePayRemainingBalance}
                      disabled={payingBalance}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#20120B] hover:bg-[#382216] text-[#D8AD56] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>
                        {payingBalance
                          ? 'Opening Payment Gateway...'
                          : `Pay Remaining Balance (₹${remainingBalance.toLocaleString('en-IN')}) Online`}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-6 border-t border-[#F8F1E9] flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="flex items-center gap-2">
                  <button
                    onClick={handlePrint}
                    className="px-4 py-2 rounded-full border border-[#D8AD56]/60 text-[#241912] text-xs font-medium uppercase tracking-wider hover:bg-[#FAF7F2] transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#D8AD56]" />
                    <span>Print Receipt</span>
                  </button>

                  {isConfirmed && (
                    <>
                      <button
                        onClick={() => setShowRescheduleModal(true)}
                        className="px-4 py-2 rounded-full border border-[#B18A4A] text-[#43001F] text-xs font-semibold uppercase tracking-wider hover:bg-[#FAF7F2] transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5 text-[#B18A4A]" />
                        <span>Reschedule</span>
                      </button>

                      <button
                        onClick={() => setShowCancelModal(true)}
                        className="px-4 py-2 rounded-full border border-red-300 text-red-700 text-xs font-semibold uppercase tracking-wider hover:bg-red-50 transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5 text-red-600" />
                        <span>Cancel</span>
                      </button>
                    </>
                  )}
                </div>

                <NextLink
                  href="/"
                  className="px-6 py-2.5 rounded-full bg-[#43001F] hover:bg-[#2E0015] text-white text-xs font-medium uppercase tracking-wider transition-all duration-300 shadow-sm hover:shadow-lg flex items-center gap-1.5"
                >
                  <span>Return Home</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </NextLink>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* RESCHEDULE MODAL */}
      {showRescheduleModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <div>
                <span className="text-[10px] uppercase font-semibold text-[#D8AD56]">RESERVATION MODIFICATION</span>
                <h3 className="font-serif text-lg font-bold text-[#241912]">Reschedule Stay Dates</h3>
              </div>
              <button onClick={() => setShowRescheduleModal(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {rescheduleError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{rescheduleError}</span>
              </div>
            )}

            <form onSubmit={handleRescheduleBooking} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-[#382216] mb-1">New Check-In Date *</label>
                <input
                  type="date"
                  required
                  value={newCheckIn}
                  onChange={(e) => setNewCheckIn(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#EFE3D6] bg-[#FAF7F2] text-[#241912] focus:border-[#D8AD56] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#382216] mb-1">New Check-Out Date *</label>
                <input
                  type="date"
                  required
                  value={newCheckOut}
                  onChange={(e) => setNewCheckOut(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#EFE3D6] bg-[#FAF7F2] text-[#241912] focus:border-[#D8AD56] focus:outline-none"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={() => setShowRescheduleModal(false)}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rescheduleLoading}
                  className="px-5 py-2 rounded-xl bg-[#382216] text-[#D8AD56] font-semibold hover:bg-[#25150F] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rescheduleLoading ? 'animate-spin' : ''}`} />
                  <span>{rescheduleLoading ? 'Checking Availability...' : 'Confirm Reschedule'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CANCEL RESERVATION MODAL */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-red-300 p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <div>
                <span className="text-[10px] uppercase font-semibold text-red-600">CONFIRM CANCELLATION</span>
                <h3 className="font-serif text-lg font-bold text-[#241912]">Cancel Reservation?</h3>
              </div>
              <button onClick={() => setShowCancelModal(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {cancelError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{cancelError}</span>
              </div>
            )}

            <p className="text-xs text-[#786B61] leading-relaxed">
              Are you sure you want to cancel booking <strong>{booking.booking_reference}</strong>? 
              This action will immediately release your reserved room.
              {paidAmount > 0 && remainingBalance > 0 && (
                <span className="block mt-2 text-amber-800 font-medium">
                  Advance paid so far: ₹{paidAmount.toLocaleString('en-IN')} (balance ₹{remainingBalance.toLocaleString('en-IN')} unpaid). Any eligible refund is based strictly on ₹{paidAmount.toLocaleString('en-IN')}.
                </span>
              )}
            </p>

            <form onSubmit={handleCancelBooking} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-[#382216] mb-1">Reason for Cancellation</label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={cancelReason}
                  onChange={(val) => setCancelReason(String(val))}
                  options={[
                    { value: 'Change of travel plans', label: 'Change of travel plans' },
                    { value: 'Emergency or personal reasons', label: 'Emergency or personal reasons' },
                    { value: 'Booking dates entered incorrectly', label: 'Booking dates entered incorrectly' },
                    { value: 'Alternative accommodation arranged', label: 'Alternative accommodation arranged' },
                    { value: 'Other', label: 'Other' },
                  ]}
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={() => setShowCancelModal(false)}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Keep Reservation
                </button>
                <button
                  type="submit"
                  disabled={cancelLoading}
                  className="px-5 py-2 rounded-xl bg-red-700 text-white font-semibold hover:bg-red-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <XCircle className={`w-3.5 h-3.5 ${cancelLoading ? 'animate-spin' : ''}`} />
                  <span>{cancelLoading ? 'Cancelling...' : 'Confirm Cancellation'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}
