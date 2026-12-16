'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Booking,
  PaymentRecord,
  Expense,
  ExpenseCategory,
  PaymentMethod,
  PaymentPurpose,
  OtaPlatformConfig,
  OtaSettlementStatus,
} from '@/types';
import {
  CreditCard,
  Search,
  CheckCircle2,
  ShieldCheck,
  Plus,
  Receipt,
  Trash2,
  Radio,
  X,
  RefreshCw,
  Send,
  RotateCcw,
  Copy,
  ExternalLink,
  MessageSquare,
  AlertCircle,
  Clock,
  TrendingDown,
  Globe,
  Building2,
  Sliders,
} from 'lucide-react';
import { useRealtimeSync, adminOperations, cashbookClient, getAdminHeaders } from '@/lib/realtime-client';
import { getBookingAdvanceBreakdown } from '@/lib/walk-in-ota-helpers';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { BookingRefPicker } from '@/components/admin/BookingRefPicker';
import { InlineModalError } from '@/components/admin/InlineModalError';
import { useAdminLanguage } from '@/i18n/admin/AdminLanguageContext';
import { authStorage } from '@/lib/auth-storage';
import { getISTTodayKey } from '@/lib/date-ist';

interface OtaSettlementItem {
  id: string;
  booking_reference: string;
  ota_platform: string;
  ota_platform_name: string;
  ota_voucher_id: string;
  ota_external_confirmation_no?: string;
  guest_name: string;
  guest_phone: string;
  check_in_date: string;
  check_out_date: string;
  rooms_count?: number;
  status: string;
  ota_payment_responsibility: 'prepaid_by_ota' | 'pay_at_hotel';
  ota_payment_reference?: string;
  gross_booking_amount: number;
  commission_amount?: number | null;
  commission_tax?: number | null;
  adjustments_amount?: number | null;
  settlement_amount?: number | null;
  settlement_date?: string | null;
  settlement_reference?: string | null;
  ota_settlement_status: OtaSettlementStatus;
  notes?: string | null;
}

interface OtaSummaryMetrics {
  totalBookings: number;
  prepaidCount: number;
  payAtHotelCount: number;
  pendingSettlementCount: number;
  pendingSettlementGross: number;
  settledTotal: number;
  totalGrossAmount: number;
}

export default function PaymentsAdminPage() {
  const { t, formatCurrency, formatDate, translateStatus, isTelugu } = useAdminLanguage();
  const [activeTab, setActiveTab] = useState<'payments' | 'pending_settlements' | 'expenses' | 'ota_settlements'>('payments');
  const [searchQuery, setSearchQuery] = useState('');
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [otaBookings, setOtaBookings] = useState<OtaSettlementItem[]>([]);
  const [otaSummary, setOtaSummary] = useState<OtaSummaryMetrics>({
    totalBookings: 0,
    prepaidCount: 0,
    payAtHotelCount: 0,
    pendingSettlementCount: 0,
    pendingSettlementGross: 0,
    settledTotal: 0,
    totalGrossAmount: 0,
  });
  const [otaPlatforms, setOtaPlatforms] = useState<OtaPlatformConfig[]>([]);
  const [otaStatusFilter, setOtaStatusFilter] = useState<'all' | 'pending' | 'partially_settled' | 'settled' | 'disputed'>('all');
  const [loading, setLoading] = useState(true);

  // Modals
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showPaymentLinkModal, setShowPaymentLinkModal] = useState(false);
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [selectedPaymentForRefund, setSelectedPaymentForRefund] = useState<PaymentRecord | null>(null);
  const [reconcileOtaTarget, setReconcileOtaTarget] = useState<OtaSettlementItem | null>(null);
  const [showPlatformConfigModal, setShowPlatformConfigModal] = useState(false);

  // OTA Settlement Reconciliation Form
  const [recGrossAmount, setRecGrossAmount] = useState<string>('');
  const [recCommissionAmount, setRecCommissionAmount] = useState<string>('0');
  const [recCommissionTax, setRecCommissionTax] = useState<string>('0');
  const [recAdjustmentsAmount, setRecAdjustmentsAmount] = useState<string>('0');
  const [recSettlementAmount, setRecSettlementAmount] = useState<string>('');
  const [recSettlementDate, setRecSettlementDate] = useState<string>(
    () => getISTTodayKey()
  );
  const [recSettlementReference, setRecSettlementReference] = useState<string>('');
  const [recStatus, setRecStatus] = useState<'partially_settled' | 'settled' | 'disputed'>('settled');
  const [recNotes, setRecNotes] = useState<string>('');
  const [savingOtaReconcile, setSavingOtaReconcile] = useState(false);
  const [savingPlatforms, setSavingPlatforms] = useState(false);
  const [paymentModalError, setPaymentModalError] = useState<string | null>(null);
  const [otaModalError, setOtaModalError] = useState<string | null>(null);
  const [platformModalError, setPlatformModalError] = useState<string | null>(null);

  // Reconciliation state
  const [isReconciling, setIsReconciling] = useState(false);
  const [reconcileFeedback, setReconcileFeedback] = useState<string | null>(null);

  // New Payment Form
  const [paymentBookingRef, setPaymentBookingRef] = useState('');
  const [paymentGuestName, setPaymentGuestName] = useState('');
  const [paymentAmount, setPaymentAmount] = useState<number>(2000);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentPurposeInput, setPaymentPurposeInput] = useState<PaymentPurpose>('advance');
  const [paymentPurposeFilter, setPaymentPurposeFilter] = useState<'all' | PaymentPurpose>('all');

  // Send Payment Link Form
  const [linkBookingRef, setLinkBookingRef] = useState('');
  const [linkAmount, setLinkAmount] = useState<number>(3500);
  const [linkDescription, setLinkDescription] = useState('Room Booking Advance');
  const [generatedLinkUrl, setGeneratedLinkUrl] = useState<string | null>(null);
  const [linkCopySuccess, setLinkCopySuccess] = useState(false);
  const [isGeneratingLink, setIsGeneratingLink] = useState(false);
  const [linkBookingSummary, setLinkBookingSummary] = useState<{
    guestName: string;
    totalAmount: number;
    paidAmount: number;
    remainingDue: number;
  } | null>(null);

  // Refund Form
  const [refundType, setRefundType] = useState<'full' | 'partial'>('full');
  const [refundAmount, setRefundAmount] = useState<number>(0);
  const [refundReason, setRefundReason] = useState('Cancellation');
  const [customRefundReason, setCustomRefundReason] = useState('');
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchFinancials = useCallback(async () => {
    try {
      const headers = getAdminHeaders();
      const [payRes, expRes, otaRes, bkRes] = await Promise.all([
        fetch('/api/admin/payments', { headers }).catch(() => null),
        fetch('/api/admin/expenses', { headers }).catch(() => null),
        fetch('/api/admin/reservations/ota', { headers }).catch(() => null),
        fetch('/api/admin/bookings', { headers }).catch(() => null),
      ]);

      if (payRes?.ok) {
        const data = await payRes.json();
        if (data.payments) setPayments(data.payments);
      } else {
        const stateData = await adminOperations.fetchFullState();
        if (stateData.success && stateData.payments) {
          setPayments(stateData.payments);
        }
      }

      if (expRes?.ok) {
        const expData = await expRes.json();
        if (expData.expenses) setExpenses(expData.expenses);
      }

      if (otaRes?.ok) {
        const otaData = await otaRes.json();
        if (otaData.success) {
          setOtaBookings(otaData.otaBookings || []);
          if (otaData.summary) setOtaSummary(otaData.summary);
          if (Array.isArray(otaData.platforms)) setOtaPlatforms(otaData.platforms);
        }
      }

      if (bkRes?.ok) {
        const bkData = await bkRes.json();
        if (bkData.success && Array.isArray(bkData.bookings)) {
          setBookings(bkData.bookings);
        }
      }
    } catch {
      // Fallback
      const stateData = await adminOperations.fetchFullState();
      if (stateData.success) {
        setPayments(stateData.payments || []);
        setExpenses(stateData.expenses || []);
        setBookings(stateData.bookings || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const handleOpenOtaReconcile = (item: OtaSettlementItem) => {
    setOtaModalError(null);
    setReconcileOtaTarget(item);
    setRecGrossAmount(String(item.gross_booking_amount ?? 0));
    setRecCommissionAmount(String(item.commission_amount ?? 0));
    setRecCommissionTax(String(item.commission_tax ?? 0));
    setRecAdjustmentsAmount(String(item.adjustments_amount ?? 0));
    setRecSettlementAmount(
      item.settlement_amount != null
        ? String(item.settlement_amount)
        : String(item.gross_booking_amount ?? 0)
    );
    setRecSettlementDate(item.settlement_date || getISTTodayKey());
    setRecSettlementReference(item.settlement_reference || '');
    setRecStatus(
      item.ota_settlement_status === 'partially_settled' ||
        item.ota_settlement_status === 'disputed' ||
        item.ota_settlement_status === 'settled'
        ? item.ota_settlement_status
        : 'settled'
    );
    setRecNotes(item.notes || '');
  };

  const handleSubmitOtaReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileOtaTarget) return;
    setOtaModalError(null);
    if (!recSettlementReference.trim()) {
      setOtaModalError('Bank UTR / OTA payout reference is required to reconcile.');
      return;
    }

    setSavingOtaReconcile(true);
    try {
      const res = await fetch('/api/admin/reservations/ota', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'reconcile_settlement',
          bookingReference: reconcileOtaTarget.booking_reference,
          grossBookingAmount: Number(recGrossAmount) || 0,
          commissionAmount: Number(recCommissionAmount) || 0,
          commissionTax: Number(recCommissionTax) || 0,
          adjustmentsAmount: Number(recAdjustmentsAmount) || 0,
          settlementAmount: Number(recSettlementAmount) || 0,
          settlementDate: recSettlementDate,
          settlementReference: recSettlementReference.trim(),
          reconciliationStatus: recStatus,
          notes: recNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save OTA settlement reconciliation');
      }
      showToast('success', `OTA settlement reconciled for ${reconcileOtaTarget.booking_reference}.`);
      setOtaModalError(null);
      setReconcileOtaTarget(null);
      await fetchFinancials();
    } catch (err: any) {
      setOtaModalError(err.message || 'Error reconciling OTA settlement');
    } finally {
      setSavingOtaReconcile(false);
    }
  };

  const handleSaveOtaPlatforms = async () => {
    setPlatformModalError(null);
    setSavingPlatforms(true);
    try {
      const res = await fetch('/api/admin/reservations/ota', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'update_platforms',
          platforms: otaPlatforms,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update OTA platforms');
      }
      if (Array.isArray(data.platforms)) setOtaPlatforms(data.platforms);
      showToast('success', 'Supported OTA platforms updated.');
      setPlatformModalError(null);
      setShowPlatformConfigModal(false);
    } catch (err: any) {
      setPlatformModalError(err.message || 'Super Admin privileges required to modify OTA platforms');
    } finally {
      setSavingPlatforms(false);
    }
  };

  useEffect(() => {
    fetchFinancials();
  }, [fetchFinancials]);

  // Real-time synchronization
  const { isConnected, status } = useRealtimeSync({
    onRefresh: fetchFinancials,
  });

  // Reconciliation Metrics
  const totalReceived = payments
    .filter((p) => p.status === 'successful')
    .reduce((sum, p) => sum + p.amount, 0);

  const advancePayments = payments.filter(
    (p) => p.status === 'successful' && p.payment_purpose === 'advance'
  );
  const totalAdvanceCollected = advancePayments.reduce(
    (sum, p) => sum + Math.max(0, (p.amount || 0) - (p.refund_amount || 0)),
    0
  );

  const reconciledCount = payments.filter((p) => p.reconciled).length;
  const pendingGatewayCount = payments.filter(
    (p) => p.payment_method !== 'cash' && (p.status === 'pending' || !p.reconciled)
  ).length;
  const pendingCount = payments.filter((p) => p.status === 'pending' || !p.reconciled).length;
  const totalRefunded = payments.reduce((sum, p) => sum + (p.refund_amount || 0), 0);

  const totalExpenses = expenses
    .filter((e) => e.status !== 'rejected')
    .reduce((sum, e) => sum + e.amount, 0);

  const netBalance = totalReceived - totalExpenses;

  // Reconcile payments handler
  const handleReconcilePayments = async () => {
    setIsReconciling(true);
    setReconcileFeedback(null);
    try {
      const res = await fetch('/api/admin/payments/reconciliation', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reconcile payments');

      setReconcileFeedback(`Reconciliation complete: ${data.reconciled_count} payments verified (₹${data.total_amount.toLocaleString('en-IN')})`);
      showToast('success', `Reconciliation complete: ${data.reconciled_count} payments verified.`);
      await fetchFinancials();
      setTimeout(() => setReconcileFeedback(null), 6000);
    } catch (err: any) {
      showToast('error', err.message || 'Error reconciling payments');
    } finally {
      setIsReconciling(false);
    }
  };

  // Open Refund Modal
  const handleOpenRefund = (payment: PaymentRecord) => {
    setSelectedPaymentForRefund(payment);
    const maxRefund = payment.amount - (payment.refund_amount || 0);
    setRefundType('full');
    setRefundAmount(maxRefund);
    setRefundReason('Cancellation');
    setCustomRefundReason('');
    setRefundError(null);
    setShowRefundModal(true);
  };

  // Process Refund Submit
  const handleProcessRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPaymentForRefund) return;

    const maxRefund = selectedPaymentForRefund.amount - (selectedPaymentForRefund.refund_amount || 0);
    const finalAmount = refundType === 'full' ? maxRefund : refundAmount;

    if (finalAmount <= 0 || finalAmount > maxRefund) {
      setRefundError(`Refund amount must be between ₹1 and ₹${maxRefund.toLocaleString('en-IN')}`);
      return;
    }

    const finalReason = refundReason === 'Other' ? (customRefundReason || 'Customer Request') : refundReason;

    setIsProcessingRefund(true);
    setRefundError(null);
    try {
      const res = await fetch(`/api/admin/payments/${selectedPaymentForRefund.id}/refund`, {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          amount: finalAmount,
          reason: finalReason,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to process refund');
      }

      setShowRefundModal(false);
      setSelectedPaymentForRefund(null);
      await fetchFinancials();
    } catch (err: any) {
      setRefundError(err.message || 'Refund processing failed');
    } finally {
      setIsProcessingRefund(false);
    }
  };

  // Auto-lookup remaining booking due when staff enters a booking reference in Payment Link modal
  useEffect(() => {
    const cleanRef = linkBookingRef.trim();
    if (!showPaymentLinkModal || cleanRef.length < 8) {
      setLinkBookingSummary(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/bookings/verify?reference=${encodeURIComponent(cleanRef)}`, {
          headers: getAdminHeaders(),
        });
        const data = await res.json();
        if (res.ok && data.success && data.booking) {
          const total = Number(data.booking.total_amount || 0);
          const paid = Number(data.booking.paid_amount || 0);
          const due = Math.max(0, Math.round((total - paid) * 100) / 100);
          setLinkBookingSummary({
            guestName: data.booking.guest_name || 'Guest',
            totalAmount: total,
            paidAmount: paid,
            remainingDue: due,
          });
          if (due > 0) {
            setLinkAmount(due);
            setLinkDescription(paid > 0 ? 'Remaining Balance Settlement' : 'Room Booking Advance');
          }
        } else {
          setLinkBookingSummary(null);
        }
      } catch {
        setLinkBookingSummary(null);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [linkBookingRef, showPaymentLinkModal]);

  // Create Payment Link Submit
  const handleGeneratePaymentLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkBookingRef || linkAmount <= 0) return;

    setIsGeneratingLink(true);
    try {
      const res = await fetch('/api/admin/payments/create-request', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          bookingReference: linkBookingRef,
          amount: Number(linkAmount),
          description: linkDescription,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate payment link');
      }

      setGeneratedLinkUrl(data.link_url);
      showToast('success', 'Payment link generated successfully.');
      await fetchFinancials();
    } catch (err: any) {
      showToast('error', err.message || 'Failed to create payment link');
    } finally {
      setIsGeneratingLink(false);
    }
  };

  // Create Manual Payment Submit
  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentModalError(null);
    if (!paymentBookingRef.trim()) {
      setPaymentModalError('Please enter or select a Booking Reference.');
      return;
    }
    if (!Number.isFinite(Number(paymentAmount)) || Number(paymentAmount) <= 0) {
      setPaymentModalError('Please enter a positive payment amount.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/payments', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          bookingReference: paymentBookingRef.trim(),
          guestName: paymentGuestName.trim() || 'Hotel Guest',
          amount: Number(paymentAmount),
          paymentMethod,
          paymentPurpose: paymentPurposeInput,
          status: 'successful',
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to record payment');

      setShowPaymentModal(false);
      setPaymentModalError(null);
      setPaymentBookingRef('');
      setPaymentGuestName('');
      setPaymentAmount(2000);
      setPaymentPurposeInput('advance');
      showToast('success', `Payment of ₹${Number(paymentAmount).toLocaleString('en-IN')} recorded successfully.`);
      await fetchFinancials();
    } catch (err: any) {
      setPaymentModalError(err.message || 'Failed to record payment');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    if (!confirm('Are you sure you want to remove this expense record?')) return;
    try {
      const res = await fetch(`/api/admin/expenses?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAdminHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete expense');
      cashbookClient.invalidate();
      showToast('success', data.message || 'Expense record removed successfully.');
      await fetchFinancials();
    } catch (err: any) {
      showToast('error', err.message || 'Failed to delete expense');
    }
  };

  const bookingsByRef = useMemo(() => {
    const map = new Map<string, Booking>();
    bookings.forEach((b) => {
      if (b.booking_reference) {
        map.set(b.booking_reference.trim().toLowerCase(), b);
      }
    });
    return map;
  }, [bookings]);

  const paymentPurposeCounts = useMemo(() => {
    let advance = 0;
    let balance = 0;
    let full = 0;
    for (const p of payments) {
      const purpose = p.payment_purpose || 'full';
      if (purpose === 'advance') advance += 1;
      else if (purpose === 'balance') balance += 1;
      else full += 1;
    }
    return { all: payments.length, advance, balance, full };
  }, [payments]);

  const filteredPayments = payments.filter((p) => {
    const purpose = p.payment_purpose || 'full';
    if (paymentPurposeFilter !== 'all' && purpose !== paymentPurposeFilter) {
      return false;
    }
    const q = searchQuery.toLowerCase();
    return (
      p.payment_reference.toLowerCase().includes(q) ||
      p.booking_reference.toLowerCase().includes(q) ||
      p.guest_name.toLowerCase().includes(q) ||
      (p.gateway_payment_id && p.gateway_payment_id.toLowerCase().includes(q))
    );
  });

  const modalMatchedBooking = useMemo(() => {
    const key = paymentBookingRef.trim().toLowerCase();
    if (!key) return undefined;
    return bookingsByRef.get(key);
  }, [bookingsByRef, paymentBookingRef]);

  const modalBookingBreakdown = useMemo(
    () => (modalMatchedBooking ? getBookingAdvanceBreakdown(modalMatchedBooking, payments) : null),
    [modalMatchedBooking, payments]
  );

  const filteredExpenses = expenses.filter((e) =>
    e.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    e.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (e.description && e.description.toLowerCase().includes(searchQuery.toLowerCase())) ||
    (e.receipt_ref && e.receipt_ref.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const filteredOtaBookings = otaBookings.filter((o) => {
    if (otaStatusFilter !== 'all' && o.ota_settlement_status !== otaStatusFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        o.booking_reference.toLowerCase().includes(q) ||
        (o.ota_voucher_id || '').toLowerCase().includes(q) ||
        (o.ota_platform_name || '').toLowerCase().includes(q) ||
        (o.guest_name || '').toLowerCase().includes(q) ||
        (o.settlement_reference || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pendingGuestSettlements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookings
      .filter((b) => {
        if (b.status === 'cancelled' || b.status === 'no_show') return false;
        const bal = getBookingAdvanceBreakdown(b, payments);
        if (bal.balanceDue <= 0) return false;
        if (bal.isPrepaidOta && Number(b.additional_charges_amount || 0) <= 0) return false;
        if (!q) return true;
        return (
          b.booking_reference.toLowerCase().includes(q) ||
          b.guest_name.toLowerCase().includes(q) ||
          b.guest_phone.includes(searchQuery.trim()) ||
          (b.assigned_room_number || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Checked-out stays with pending balances appear first
        const aOut = a.status === 'checked_out' ? 0 : 1;
        const bOut = b.status === 'checked_out' ? 0 : 1;
        if (aOut !== bOut) return aOut - bOut;
        return new Date(b.checked_out_at || b.check_out_date).getTime() - new Date(a.checked_out_at || a.check_out_date).getTime();
      });
  }, [bookings, payments, searchQuery]);

  const checkedOutPendingCount = useMemo(
    () => pendingGuestSettlements.filter((b) => b.status === 'checked_out').length,
    [pendingGuestSettlements]
  );

  const openCollectForBooking = (b: Booking, dueAmount: number) => {
    const bal = getBookingAdvanceBreakdown(b, payments);
    setPaymentModalError(null);
    setPaymentBookingRef(b.booking_reference);
    setPaymentGuestName(b.guest_name);
    setPaymentAmount(dueAmount);
    setPaymentMethod('cash');
    setPaymentPurposeInput(
      bal.paid > 0 ? 'balance' : dueAmount >= bal.total ? 'full' : 'advance'
    );
    setShowPaymentModal(true);
  };

  const previewMessage = `Namaste! Sri Tayi Grand booking payment request for reference #${linkBookingRef || 'STG-BOOKING'}. Please complete your payment of ₹${Number(linkAmount || 0).toLocaleString('en-IN')} via: ${generatedLinkUrl || 'https://rzp.io/l/stg-preview'}. Thank you for choosing Sri Tayi Grand, Kadiri.`;

  return (
    <div className="space-y-8 max-w-7xl mx-auto w-full min-w-0">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-16 sm:top-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-[100] px-4 py-3 rounded-xl shadow-lg border flex items-center gap-3 transition-all animate-in slide-in-from-top-2 ${
            toast.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <span className="text-sm font-medium">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs opacity-70 hover:opacity-100 font-bold ml-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6D9C5]/80">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span
              className={`text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
                isConnected ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              <Radio className="w-2.5 h-2.5" />
              {isConnected ? 'Live Sync Active' : `Sync: ${status}`}
            </span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] flex items-center gap-2.5">
            <CreditCard className="w-6 h-6 text-[#8D672F]" />
            <span>Payments &amp; Ledger</span>
          </h1>
        </div>

        {/* Action Buttons & Search */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-60">
            <Search className="w-4 h-4 text-[#786A5B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search reference, guest..."
              className="w-full text-xs font-medium pl-9 pr-3 py-2.5 rounded-xl border border-[#E6D9C5] bg-white text-[#2A1D13] focus:border-[#8D672F] focus:outline-none shadow-xs placeholder-[#A39587]"
            />
          </div>

          <button
            onClick={() => {
              setLinkBookingRef('');
              setLinkAmount(3500);
              setLinkDescription('Room Booking Advance');
              setGeneratedLinkUrl(null);
              setLinkCopySuccess(false);
              setLinkBookingSummary(null);
              setShowPaymentLinkModal(true);
            }}
            className="px-3.5 py-2.5 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-[#8D672F] text-xs font-semibold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Payment Link</span>
          </button>

          <Link
            href="/admin/expenses"
            className="px-3.5 py-2.5 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-[#2A1D13] text-xs font-semibold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Receipt className="w-3.5 h-3.5 text-[#8D672F]" />
            <span>{isTelugu ? 'ఖర్చుల నిర్వహణ' : 'Record Expense'}</span>
            <ExternalLink className="w-3 h-3 text-[#786A5B]" />
          </Link>

          <button
            onClick={() => {
              setPaymentModalError(null);
              setShowPaymentModal(true);
            }}
            className="px-4 py-2.5 rounded-xl bg-[#2A1D13] hover:bg-black text-[#FAF6EE] text-xs font-semibold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#B18A4A]" />
            <span>+ Record Collection</span>
          </button>
        </div>
      </div>

      {/* Reconciliation Feedback Alert */}
      {reconcileFeedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span className="font-semibold">{reconcileFeedback}</span>
          </div>
          <button onClick={() => setReconcileFeedback(null)} className="text-emerald-700 hover:text-emerald-900 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* LUXURY KPI CARDS: Reconciliation & Financial Metrics */}
      <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Total Received */}
        <div className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-5 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Total Collections</span>
            <div className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] mt-1">
              ₹{totalReceived.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
            <span className="text-[10px] text-emerald-700 font-medium block">
              {payments.filter((p) => p.status === 'successful').length} successful transactions
            </span>
            <span className="text-[10px] text-amber-800 font-semibold block mt-0.5">
              Advances: ₹{totalAdvanceCollected.toLocaleString('en-IN', { maximumFractionDigits: 0 })} ({advancePayments.length})
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/60 flex items-center justify-center font-bold">
            <CreditCard className="w-5 h-5" />
          </div>
        </div>

        {/* Reconciled Count */}
        <div className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-5 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Reconciled Payments</span>
            <div className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] mt-1">
              {reconciledCount} / {payments.length}
            </div>
            <span className="text-[10px] text-[#8D672F] font-medium">Bank &amp; Gateway verified</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center font-bold">
            <ShieldCheck className="w-5 h-5" />
          </div>
        </div>

        {/* Pending Count */}
        <div className="min-w-0 bg-white rounded-2xl border border-[#E6D9C5]/80 p-5 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
          <div className="min-w-0">
            <span className="text-[10px] font-semibold text-[#786A5B] block">Unreconciled Audit</span>
            <div className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] mt-1">
              {pendingGatewayCount}
            </div>
            <span className="text-[10px] text-amber-700 font-medium block truncate">
              Digital pending &bull; {pendingCount - pendingGatewayCount} counter cash
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200/60 flex items-center justify-center font-bold shrink-0">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        {/* Reconciliation Action & Net Balance */}
        <div className="bg-[#FAF8F5] rounded-2xl border border-[#E6D9C5]/80 p-5 shadow-[0_4px_20px_rgba(33,24,15,0.02)] flex flex-col justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[#786A5B] block">Net Operating Balance</span>
            <div className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] mt-1">
              ₹{netBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
          </div>
          <button
            onClick={handleReconcilePayments}
            disabled={isReconciling}
            className="mt-3 w-full py-2 px-3 rounded-xl bg-[#2A1D13] hover:bg-black text-[#FAF6EE] text-xs font-semibold transition-all flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`} />
            <span>{isReconciling ? 'Reconciling...' : 'Reconcile Ledger'}</span>
          </button>
        </div>
      </div>

      {/* View Switcher Tabs & OTA Admin Config */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 bg-[#FAF6EE] p-1.5 rounded-2xl overflow-x-auto no-scrollbar max-w-full w-full sm:w-fit border border-[#E6D9C5]/60">
          <button
            onClick={() => setActiveTab('payments')}
            className={`px-3.5 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeTab === 'payments'
                ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs'
                : 'text-[#786A5B] hover:text-[#2A1D13]'
            }`}
          >
            Customer Collections ({payments.length})
          </button>
          <button
            onClick={() => setActiveTab('pending_settlements')}
            className={`px-3.5 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'pending_settlements'
                ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs'
                : 'text-[#786A5B] hover:text-[#2A1D13]'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-[#B18A4A]" />
            <span>Pending Settlements ({pendingGuestSettlements.length})</span>
            {checkedOutPendingCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                {checkedOutPendingCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('expenses')}
            className={`px-3.5 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeTab === 'expenses'
                ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs'
                : 'text-[#786A5B] hover:text-[#2A1D13]'
            }`}
          >
            Operating Expenses ({expenses.length})
          </button>
          <button
            onClick={() => setActiveTab('ota_settlements')}
            className={`px-3.5 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'ota_settlements'
                ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs'
                : 'text-[#786A5B] hover:text-[#2A1D13]'
            }`}
          >
            <Globe className="w-3.5 h-3.5 text-[#B18A4A]" />
            <span>OTA Settlements ({otaBookings.length})</span>
            {otaSummary.pendingSettlementCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                {otaSummary.pendingSettlementCount}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowPlatformConfigModal(true)}
          className="px-3.5 py-2 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-[#6D4E21] text-xs font-semibold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
        >
          <Sliders className="w-3.5 h-3.5 text-[#8D672F]" />
          <span>Manage OTA Platforms</span>
        </button>
      </div>

      {/* Main Table */}
      {activeTab === 'payments' ? (
        <div className="space-y-3">
          {/* Payment Purpose Filter Strip */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${paymentPurposeCounts.all})` },
                { id: 'advance', label: `Advances (${paymentPurposeCounts.advance})` },
                { id: 'balance', label: `Balance Settlements (${paymentPurposeCounts.balance})` },
                { id: 'full', label: `Full Payments (${paymentPurposeCounts.full})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setPaymentPurposeFilter(pill.id)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-all cursor-pointer border ${
                  paymentPurposeFilter === pill.id
                    ? 'bg-[#382216] text-[#FAF6EE] border-[#382216] shadow-2xs'
                    : 'bg-white text-[#786A5B] border-[#E6D9C5]/80 hover:bg-[#FAF6EE] hover:text-[#2A1D13]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Mobile Payments Card View */}
          <div className="md:hidden space-y-2.5">
            {filteredPayments.length === 0 ? (
              <div className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-8 text-center text-[#786B61] shadow-2xs">
                <CreditCard className="w-8 h-8 text-stone-300 mx-auto mb-2" />
                <span className="font-semibold text-sm text-[#241912] block">No Payment Transactions Found</span>
                <p className="text-xs text-[#786B61] mt-1">
                  {searchQuery
                    ? 'No payment records match your search filter.'
                    : 'No guest payments have been recorded yet.'}
                </p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="mt-3 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Clear Search
                  </button>
                )}
              </div>
            ) : (
              filteredPayments.map((p) => {
                const isFullyRefunded = p.refund_status === 'full' || (p.refund_amount !== undefined && p.refund_amount >= p.amount);
                const canRefund = p.status === 'successful' && !isFullyRefunded;
                const purpose = p.payment_purpose || 'full';
                const matchedBooking = p.booking_reference
                  ? bookingsByRef.get(p.booking_reference.trim().toLowerCase())
                  : undefined;
                const bookingAdv = matchedBooking
                  ? getBookingAdvanceBreakdown(matchedBooking, payments)
                  : null;

                return (
                  <div
                    key={p.id}
                    className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-4 shadow-2xs space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-xs text-[#382216] block truncate">
                          {p.payment_reference}
                        </span>
                        <span className="font-mono text-[10px] text-[#786B61]">
                          Booking: {p.booking_reference}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-serif font-bold text-sm text-[#241912] block">
                          ₹ {p.amount.toLocaleString('en-IN')}
                        </span>
                        {purpose === 'advance' ? (
                          <span className="text-[10px] font-bold text-amber-800 block">
                            Advance: ₹ {p.amount.toLocaleString('en-IN')}
                          </span>
                        ) : bookingAdv && bookingAdv.advancePaid > 0 ? (
                          <span className="text-[10px] font-medium text-[#786B61] block">
                            Booking Adv: ₹ {bookingAdv.advancePaid.toLocaleString('en-IN')}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-stone-700 font-medium">
                      <span>{p.guest_name || matchedBooking?.guest_name || 'Hotel Guest'}</span>
                      <span className="text-[10px] text-[#786B61] font-mono">
                        {new Date(p.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-gray-100 text-gray-800">
                        {p.payment_method}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                          purpose === 'advance'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : purpose === 'balance'
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : 'bg-stone-100 text-stone-700 border-stone-200'
                        }`}
                      >
                        {purpose}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          p.status === 'successful'
                            ? 'bg-[#E8F5E9] text-[#2E7D32]'
                            : p.status === 'pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {p.status}
                      </span>
                      {p.reconciled ? (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-0.5">
                          <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
                          <span>Reconciled</span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-0.5">
                          <Clock className="w-2.5 h-2.5 text-amber-600" />
                          <span>Unreconciled</span>
                        </span>
                      )}
                      {p.refund_status && p.refund_status !== 'none' && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                          {p.refund_status === 'full' ? 'Full Refund' : `Refund: ₹${p.refund_amount}`}
                        </span>
                      )}
                    </div>

                    {(p.payment_link_url || canRefund) && (
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6D9C5]/40">
                        {p.payment_link_url && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(p.payment_link_url || '');
                              showToast('success', 'Payment link copied to clipboard!');
                            }}
                            className="px-2.5 py-1 rounded-lg border border-[#E6D9C5] text-blue-600 hover:bg-blue-50 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copy Link</span>
                          </button>
                        )}
                        {canRefund && (
                          <button
                            type="button"
                            onClick={() => handleOpenRefund(p)}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold border border-rose-200 flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Refund</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block bg-white rounded-2xl border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F5] text-[#786A5B] font-semibold text-[11px] border-b border-[#E6D9C5]/80">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Payment Ref</th>
                    <th className="py-3.5 px-4 font-semibold">Booking</th>
                    <th className="py-3.5 px-4 font-semibold">Guest</th>
                    <th className="py-3.5 px-4 font-semibold">Method</th>
                    <th className="py-3.5 px-4 font-semibold">Advance</th>
                    <th className="py-3.5 px-4 font-semibold">Amount</th>
                    <th className="py-3.5 px-4 font-semibold">Verification</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 font-semibold">Date</th>
                    <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D9C5]/60 text-[#2A1D13]">
                  {filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-[#786B61]">
                        <div className="flex flex-col items-center justify-center space-y-2">
                          <CreditCard className="w-8 h-8 text-stone-300" />
                          <span className="font-semibold text-sm text-[#241912]">No Payment Transactions Found</span>
                          <p className="text-xs text-[#786B61] max-w-sm">
                            {searchQuery
                              ? 'No payment records match your search filter.'
                              : 'No guest payments have been recorded yet.'}
                          </p>
                          {searchQuery && (
                            <button
                              type="button"
                              onClick={() => setSearchQuery('')}
                              className="mt-2 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold cursor-pointer transition-colors"
                            >
                              Clear Search
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((p) => {
                      const isFullyRefunded = p.refund_status === 'full' || (p.refund_amount !== undefined && p.refund_amount >= p.amount);
                      const canRefund = p.status === 'successful' && !isFullyRefunded;
                      const purpose = p.payment_purpose || 'full';
                      const matchedBooking = p.booking_reference
                        ? bookingsByRef.get(p.booking_reference.trim().toLowerCase())
                        : undefined;
                      const bookingAdv = matchedBooking
                        ? getBookingAdvanceBreakdown(matchedBooking, payments)
                        : null;

                      return (
                        <tr key={p.id} className="hover:bg-[#FAF7F2]/60 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="font-mono font-bold text-[#382216]">{p.payment_reference}</div>
                            {p.gateway_payment_id && (
                              <span className="font-mono text-[10px] text-[#786B61] block">{p.gateway_payment_id}</span>
                            )}
                            {p.gateway_refund_id && (
                              <span className="font-mono text-[10px] text-red-600 block">Refund: {p.gateway_refund_id}</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-mono font-medium text-[#786B61]">
                            {p.booking_reference}
                          </td>
                          <td className="py-3.5 px-4 font-semibold">{p.guest_name || matchedBooking?.guest_name || 'Hotel Guest'}</td>
                          <td className="py-3.5 px-4">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-gray-100 text-gray-800">
                              {p.payment_method}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex flex-col items-start gap-1">
                              {purpose === 'advance' ? (
                                <span className="font-mono font-bold text-xs text-amber-800">
                                  ₹ {p.amount.toLocaleString('en-IN')}
                                </span>
                              ) : bookingAdv && bookingAdv.advancePaid > 0 ? (
                                <span className="font-mono font-medium text-xs text-[#786B61]" title="Advance paid on this booking">
                                  ₹ {bookingAdv.advancePaid.toLocaleString('en-IN')}{' '}
                                  <span className="text-[9px] font-sans text-[#A39587]">(Adv)</span>
                                </span>
                              ) : (
                                <span className="text-xs text-[#A39587]">—</span>
                              )}
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${
                                  purpose === 'advance'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : purpose === 'balance'
                                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                                    : 'bg-stone-100 text-stone-700 border-stone-200'
                                }`}
                              >
                                {purpose === 'advance' ? 'ADVANCE' : purpose === 'balance' ? 'BALANCE' : 'FULL'}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-bold text-sm text-[#241912]">
                            ₹ {p.amount.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-4">
                            {p.reconciled ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                <span>Reconciled</span>
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                                <Clock className="w-3 h-3 text-amber-600" />
                                <span>Unreconciled</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex flex-col gap-1 items-start">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  p.status === 'successful'
                                    ? 'bg-[#E8F5E9] text-[#2E7D32]'
                                    : p.status === 'pending'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-red-100 text-red-800'
                                }`}
                              >
                                {p.status}
                              </span>
                              {p.refund_status && p.refund_status !== 'none' && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                  {p.refund_status === 'full' ? 'Full Refund' : `Refund: ₹${p.refund_amount}`}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-[#786B61]">
                            {new Date(p.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {p.payment_link_url && (
                                <button
                                  onClick={() => {
                                    navigator.clipboard.writeText(p.payment_link_url || '');
                                    showToast('success', 'Payment link copied to clipboard!');
                                  }}
                                  className="p-1 rounded text-blue-600 hover:bg-blue-50 cursor-pointer"
                                  title="Copy Payment Link"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canRefund && (
                                <button
                                  onClick={() => handleOpenRefund(p)}
                                  className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold border border-rose-200 flex items-center gap-1 cursor-pointer transition-colors"
                                  title="Process Refund"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Refund</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeTab === 'expenses' ? (
        <div className="space-y-3">
          {/* Mobile Expenses Card View */}
          <div className="md:hidden space-y-2.5">
            {filteredExpenses.length === 0 ? (
              <div className="bg-white rounded-2xl border border-[#D8AD56]/30 p-8 text-center text-[#786B61] shadow-2xs">
                <TrendingDown className="w-8 h-8 text-stone-300 mx-auto mb-2" />
                <span className="font-semibold text-sm text-[#241912] block">No Expenses Logged</span>
                <p className="text-xs text-[#786B61] mt-1">
                  {searchQuery
                    ? 'No operational expenses match your search query.'
                    : 'No operating expenses logged yet.'}
                </p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="mt-3 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Clear Search
                  </button>
                )}
              </div>
            ) : (
              filteredExpenses.map((e) => (
                <div
                  key={e.id}
                  className="bg-white rounded-2xl border border-[#D8AD56]/30 p-4 shadow-2xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="block text-xs text-[#241912] font-semibold truncate">{e.title}</strong>
                    <span className="font-mono font-bold text-sm text-red-600 shrink-0">
                      ₹ {e.amount.toLocaleString('en-IN')}
                    </span>
                  </div>

                  {e.description && (
                    <p className="text-[11px] text-[#786B61] line-clamp-2">{e.description}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFE3D6] text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                        {e.category.replace(/_/g, ' ')}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-gray-100 text-gray-800">
                        {e.payment_method}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      <span className="text-[#786B61] text-[10px]">{e.expense_date}</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteExpense(e.id)}
                        className="p-1 rounded text-red-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                        title="Delete Expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Expenses Table View */}
          <div className="hidden md:block bg-white rounded-2xl border border-[#D8AD56]/30 shadow-luxury overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF7F2] text-[#786B61] uppercase tracking-wider text-[10px] border-b border-[#EFE3D6]">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Title & Description</th>
                    <th className="py-3.5 px-4 font-semibold">Category</th>
                    <th className="py-3.5 px-4 font-semibold">Method</th>
                    <th className="py-3.5 px-4 font-semibold">Receipt Ref</th>
                    <th className="py-3.5 px-4 font-semibold">Amount</th>
                    <th className="py-3.5 px-4 font-semibold">Recorded By</th>
                    <th className="py-3.5 px-4 font-semibold">Date</th>
                    <th className="py-3.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE3D6] text-[#241912]">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#786B61]">
                        <div className="flex flex-col items-center justify-center space-y-2">
                          <TrendingDown className="w-8 h-8 text-stone-300" />
                          <span className="font-semibold text-sm text-[#241912]">No Expenses Logged</span>
                          <p className="text-xs text-[#786B61] max-w-sm">
                            {searchQuery
                              ? 'No operational expenses match your search query.'
                              : 'No operating expenses logged yet.'}
                          </p>
                          {searchQuery && (
                            <button
                              type="button"
                              onClick={() => setSearchQuery('')}
                              className="mt-2 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold cursor-pointer transition-colors"
                            >
                              Clear Search
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((e) => (
                      <tr key={e.id} className="hover:bg-[#FAF7F2]/60 transition-colors">
                        <td className="py-3.5 px-4">
                          <strong className="block text-[#241912]">{e.title}</strong>
                          {e.description && (
                            <span className="text-[11px] text-[#786B61] block">{e.description}</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                            {e.category.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-gray-100 text-gray-800">
                            {e.payment_method}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-[#786B61]">
                          {e.receipt_ref || 'N/A'}
                        </td>
                        <td className="py-3.5 px-4 font-bold text-sm text-red-600">
                          ₹ {e.amount.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3.5 px-4 text-[#786B61] text-[11px]">
                          {e.recorded_by}
                        </td>
                        <td className="py-3.5 px-4 text-[#786B61]">
                          {e.expense_date}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            onClick={() => handleDeleteExpense(e.id)}
                            className="p-1 rounded text-red-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                            title="Delete Expense"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeTab === 'pending_settlements' ? (
        <div className="space-y-3">
          {/* Mobile Pending Settlements Card View */}
          <div className="md:hidden space-y-2.5">
            {pendingGuestSettlements.length === 0 ? (
              <div className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-8 text-center text-[#786B61] shadow-2xs">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                <span className="font-semibold text-sm text-[#241912] block">All Guest Folios Settled</span>
                <p className="text-xs text-[#786B61] mt-1">
                  There are no pending checkout or stay settlement balances right now.
                </p>
              </div>
            ) : (
              pendingGuestSettlements.map((b) => {
                const bal = getBookingAdvanceBreakdown(b, payments);
                return (
                  <div
                    key={b.id}
                    className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-3.5 shadow-2xs space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-xs text-[#8D672F] block truncate">
                          {b.booking_reference}
                        </span>
                        <span className="font-semibold text-sm text-[#241912] block truncate">
                          {b.guest_name}
                        </span>
                        <span className="text-[11px] text-[#786B61]">
                          Room #{b.assigned_room_number || b.room_number || 'Unassigned'} &bull;{' '}
                          {b.status === 'checked_out' ? 'Checked Out (Settlement Pending)' : b.status}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-base text-amber-800 shrink-0">
                        ₹ {bal.balanceDue.toLocaleString('en-IN')}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F3EBE0] text-xs">
                      <span className="text-[11px] text-[#5C4A3A]">
                        Total ₹{bal.total.toLocaleString('en-IN')} &bull; Adv ₹{bal.advancePaid.toLocaleString('en-IN')} &bull; Paid ₹{bal.paid.toLocaleString('en-IN')}
                      </span>
                      <button
                        type="button"
                        onClick={() => openCollectForBooking(b, bal.balanceDue)}
                        className="px-3 py-2 min-h-[38px] rounded-xl bg-[#382216] text-[#D8AD56] text-xs font-bold cursor-pointer"
                      >
                        + Collect Balance
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Pending Settlements Table */}
          <div className="hidden md:block bg-white rounded-2xl border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F5] text-[#786A5B] uppercase tracking-wider text-[10px] border-b border-[#E6D9C5]/60">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Booking Ref</th>
                    <th className="py-3.5 px-4 font-semibold">Guest Details</th>
                    <th className="py-3.5 px-4 font-semibold">Room &amp; Dates</th>
                    <th className="py-3.5 px-4 font-semibold">Stay Status</th>
                    <th className="py-3.5 px-4 font-semibold">Total Bill</th>
                    <th className="py-3.5 px-4 font-semibold">Advance Paid</th>
                    <th className="py-3.5 px-4 font-semibold">Paid So Far</th>
                    <th className="py-3.5 px-4 font-semibold">Pending Balance</th>
                    <th className="py-3.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE3D6] text-[#33271D]">
                  {pendingGuestSettlements.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-[#786B61]">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                        <span className="font-semibold text-sm text-[#241912] block">All Guest Folios Settled</span>
                        <span className="text-xs text-[#786B61]">
                          No checked-out or active guest folios have pending balances due.
                        </span>
                      </td>
                    </tr>
                  ) : (
                    pendingGuestSettlements.map((b) => {
                      const bal = getBookingAdvanceBreakdown(b, payments);
                      return (
                        <tr key={b.id} className="hover:bg-[#FAF7F2]/60 transition-colors">
                          <td className="py-3.5 px-4 font-mono font-bold text-[#8D672F]">
                            {b.booking_reference}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#241912]">{b.guest_name}</div>
                            <div className="text-[11px] text-[#786A5B]">{b.guest_phone}</div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold">
                              Room #{b.assigned_room_number || b.room_number || 'Unassigned'}
                            </div>
                            <div className="text-[11px] text-[#786A5B]">
                              {b.check_in_date} &rarr; {b.check_out_date}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                b.status === 'checked_out'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-sky-50 text-sky-800 border border-sky-200'
                              }`}
                            >
                              {b.status === 'checked_out' ? 'Checked Out · Due' : translateStatus(b.status)}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono font-semibold">
                            ₹{bal.total.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-amber-800 font-semibold">
                            ₹{bal.advancePaid.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-emerald-700 font-semibold">
                            ₹{bal.paid.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-4 font-mono font-bold text-sm text-amber-800">
                            ₹{bal.balanceDue.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openCollectForBooking(b, bal.balanceDue)}
                              className="px-3 py-1.5 rounded-lg bg-[#382216] hover:bg-[#25150F] text-[#D8AD56] text-[11px] font-bold transition-all shadow-xs cursor-pointer"
                            >
                              + Collect Balance
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* OTA Settlement Metrics Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-[#E6D9C5]/80 p-4 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#786A5B]">
                Prepaid OTA Vouchers
              </span>
              <div className="font-serif text-xl font-bold text-[#2A1D13] mt-1">
                {otaSummary.prepaidCount} Bookings
              </div>
              <span className="text-[10px] text-[#786A5B]">
                Pay at Hotel: {otaSummary.payAtHotelCount} bookings
              </span>
            </div>

            <div className="bg-amber-50/70 rounded-2xl border border-amber-300 p-4 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900">
                Settlement Pending
              </span>
              <div className="font-serif text-xl font-bold text-amber-900 mt-1">
                ₹{otaSummary.pendingSettlementGross.toLocaleString('en-IN')}
              </div>
              <span className="text-[10px] text-amber-800">
                {otaSummary.pendingSettlementCount} voucher(s) awaiting bank payout
              </span>
            </div>

            <div className="bg-emerald-50/70 rounded-2xl border border-emerald-300 p-4 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-900">
                Bank Settled Net Total
              </span>
              <div className="font-serif text-xl font-bold text-emerald-800 mt-1">
                ₹{otaSummary.settledTotal.toLocaleString('en-IN')}
              </div>
              <span className="text-[10px] text-emerald-800">
                Verified from actual OTA payout statements
              </span>
            </div>

            <div className="bg-[#FAF8F5] rounded-2xl border border-[#E6D9C5] p-4 shadow-2xs flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#786A5B]">
                Total Gross OTA Volume
              </span>
              <div className="font-serif text-xl font-bold text-[#2A1D13] mt-1">
                ₹{otaSummary.totalGrossAmount.toLocaleString('en-IN')}
              </div>
              <span className="text-[10px] text-[#8D672F]">
                Commission deducted only on statement reconciliation
              </span>
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All OTA Records' },
                { id: 'pending', label: 'Settlement Pending' },
                { id: 'partially_settled', label: 'Partially Settled' },
                { id: 'settled', label: 'Settled' },
                { id: 'disputed', label: 'Disputed' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setOtaStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  otaStatusFilter === f.id
                    ? 'bg-[#2A1D13] text-[#FAF6EE] border-[#2A1D13]'
                    : 'bg-white text-[#786A5B] border-[#E6D9C5] hover:bg-[#FAF6EE]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* OTA Reconciliation Table */}
          <div className="bg-white rounded-2xl border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F5] text-[#786A5B] font-semibold text-[11px] border-b border-[#E6D9C5]/80">
                  <tr>
                    <th className="py-3.5 px-4">Booking &amp; OTA Voucher</th>
                    <th className="py-3.5 px-4">Platform &amp; Guest</th>
                    <th className="py-3.5 px-4">Stay Dates</th>
                    <th className="py-3.5 px-4">Responsibility</th>
                    <th className="py-3.5 px-4">Gross Voucher</th>
                    <th className="py-3.5 px-4">Commission &amp; Bank Net</th>
                    <th className="py-3.5 px-4">Settlement Status</th>
                    <th className="py-3.5 px-4 text-right">Reconciliation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D9C5]/60 text-[#2A1D13]">
                  {filteredOtaBookings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#786B61]">
                        <Building2 className="w-8 h-8 text-stone-300 mx-auto mb-2" />
                        <span className="font-semibold text-sm text-[#241912] block">
                          No OTA Records Found
                        </span>
                        <p className="text-xs text-[#786B61] mt-1">
                          OTA reservations recorded at Front Desk will appear here for bank statement reconciliation.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredOtaBookings.map((o) => {
                      const isPrepaid = o.ota_payment_responsibility === 'prepaid_by_ota';
                      const settlementStatus = o.ota_settlement_status || 'pending';
                      return (
                        <tr key={o.id || o.booking_reference} className="hover:bg-[#FAF7F2]/60 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="font-mono font-bold text-[#382216]">{o.booking_reference}</div>
                            <div className="font-mono text-[10px] text-[#8D672F] font-semibold">
                              Voucher: {o.ota_voucher_id || '—'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-[#2A1D13]">{o.ota_platform_name || o.ota_platform}</div>
                            <div className="text-[11px] text-[#786A5B]">{o.guest_name}</div>
                          </td>
                          <td className="py-3.5 px-4 text-[#786A5B]">
                            <div>{o.check_in_date} &rarr; {o.check_out_date}</div>
                            <div className="text-[10px] capitalize">{o.status}</div>
                          </td>
                          <td className="py-3.5 px-4">
                            {isPrepaid ? (
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-300 text-[10px] font-bold uppercase">
                                Prepaid by OTA
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 text-[10px] font-bold uppercase">
                                Pay at Hotel
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-mono font-bold">
                            ₹{Number(o.gross_booking_amount || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="py-3.5 px-4 text-[11px]">
                            {o.settlement_amount != null ? (
                              <div>
                                <div className="font-mono font-bold text-emerald-800">
                                  Net: ₹{Number(o.settlement_amount).toLocaleString('en-IN')}
                                </div>
                                <div className="text-[10px] text-[#786A5B]">
                                  Comm: ₹{Number(o.commission_amount || 0).toLocaleString('en-IN')}
                                  {Number(o.commission_tax || 0) > 0
                                    ? ` + Tax ₹${Number(o.commission_tax).toLocaleString('en-IN')}`
                                    : ''}
                                </div>
                                {o.settlement_reference && (
                                  <div className="font-mono text-[10px] text-[#8D672F]">
                                    UTR: {o.settlement_reference}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[#786A5B] italic">Awaiting bank statement</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                settlementStatus === 'settled'
                                  ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                  : settlementStatus === 'partially_settled'
                                  ? 'bg-sky-50 text-sky-800 border border-sky-300'
                                  : settlementStatus === 'disputed'
                                  ? 'bg-rose-50 text-rose-800 border border-rose-300'
                                  : settlementStatus === 'not_applicable'
                                  ? 'bg-stone-100 text-stone-700 border border-stone-200'
                                  : 'bg-amber-50 text-amber-900 border border-amber-300'
                              }`}
                            >
                              {settlementStatus.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {isPrepaid && o.status !== 'cancelled' ? (
                              <button
                                type="button"
                                onClick={() => handleOpenOtaReconcile(o)}
                                className="px-3 py-1.5 rounded-xl bg-[#2A1D13] hover:bg-black text-[#FAF6EE] text-[11px] font-semibold cursor-pointer"
                              >
                                {settlementStatus === 'settled' ? 'Update Statement' : 'Reconcile Statement'}
                              </button>
                            ) : (
                              <span className="text-[10px] text-[#786A5B]">
                                {o.status === 'cancelled' ? 'Cancelled' : 'Collected at Hotel'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: SEND PAYMENT LINK */}
      {showPaymentLinkModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 p-5 sm:p-6 max-w-lg w-full shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <div className="flex items-center gap-2">
                <Send className="w-5 h-5 text-[#1E3A8A]" />
                <h3 className="font-serif text-lg font-bold text-[#241912]">Generate & Send Payment Link</h3>
              </div>
              <button
                onClick={() => setShowPaymentLinkModal(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleGeneratePaymentLink} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                  Booking Reference *
                </label>
                <input
                  type="text"
                  required
                  value={linkBookingRef}
                  onChange={(e) => setLinkBookingRef(e.target.value)}
                  placeholder="e.g. STG-20261109-8812"
                  className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] font-mono focus:border-[#D8AD56] focus:outline-none"
                />
                {linkBookingSummary && (
                  <div className="mt-1.5 p-2 rounded-lg bg-[#FAF7F2] border border-[#E6D9C5] text-[11px] flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#2A1D13]">{linkBookingSummary.guestName}</span>
                    <span className="font-mono text-[#786B61]">
                      Total ₹{linkBookingSummary.totalAmount.toLocaleString('en-IN')} · Paid ₹{linkBookingSummary.paidAmount.toLocaleString('en-IN')} ·{' '}
                      <strong className="text-amber-800">Due ₹{linkBookingSummary.remainingDue.toLocaleString('en-IN')}</strong>
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={linkAmount}
                    onChange={(e) => setLinkAmount(Number(e.target.value))}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] font-bold focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Description / Purpose
                  </label>
                  <input
                    type="text"
                    value={linkDescription}
                    onChange={(e) => setLinkDescription(e.target.value)}
                    placeholder="e.g. 50% Advance Booking"
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isGeneratingLink}
                className="w-full py-2.5 rounded-xl bg-[#1E3A8A] text-white text-xs font-bold hover:bg-[#1E40AF] transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isGeneratingLink ? 'Creating Secure Payment Link...' : 'Generate Razorpay Payment Link'}</span>
              </button>
            </form>

            {/* Generated Link & Message Preview */}
            {generatedLinkUrl && (
              <div className="mt-4 p-4 rounded-xl bg-blue-50 border border-blue-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase text-blue-900 tracking-wider">
                    Generated Link
                  </span>
                  <a
                    href={generatedLinkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-blue-700 hover:text-blue-900 font-bold flex items-center gap-1"
                  >
                    <span>Test Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="p-2 bg-white rounded border border-blue-200 font-mono text-xs text-blue-900 break-all select-all">
                  {generatedLinkUrl}
                </div>

                {/* SMS / WhatsApp Preview Box */}
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#786B61] mb-1">
                    SMS / WhatsApp Preview
                  </label>
                  <div className="p-3 bg-white rounded-lg border border-gray-200 text-xs text-[#241912] font-sans leading-relaxed">
                    {previewMessage}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(previewMessage);
                      setLinkCopySuccess(true);
                      setTimeout(() => setLinkCopySuccess(false), 3000);
                    }}
                    className="flex-1 py-2 px-3 rounded-lg bg-white border border-gray-300 hover:bg-gray-50 text-xs font-bold text-gray-800 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Copy className="w-3.5 h-3.5 text-gray-600" />
                    <span>{linkCopySuccess ? 'Message Copied!' : 'Copy SMS / WhatsApp Text'}</span>
                  </button>

                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(previewMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Share on WhatsApp</span>
                  </a>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-[#EFE3D6]">
              <button
                type="button"
                onClick={() => setShowPaymentLinkModal(false)}
                className="px-4 py-2 rounded-lg border border-gray-300 text-xs font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PROCESS IN-APP REFUND */}
      {showRefundModal && selectedPaymentForRefund && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 pb-20 sm:p-4 overflow-y-auto">
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl border border-rose-300 p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 max-h-[85dvh] sm:max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <div className="flex items-center gap-2 text-rose-700">
                <RotateCcw className="w-5 h-5" />
                <h3 className="font-serif text-lg font-bold text-[#241912]">Process In-App Refund</h3>
              </div>
              <button
                onClick={() => setShowRefundModal(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Payment Summary Info */}
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[#786B61]">Payment Reference:</span>
                <span className="font-mono font-bold text-[#241912]">{selectedPaymentForRefund.payment_reference}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#786B61]">Booking Ref:</span>
                <span className="font-mono text-[#241912]">{selectedPaymentForRefund.booking_reference}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#786B61]">Guest Name:</span>
                <span className="font-bold text-[#241912]">{selectedPaymentForRefund.guest_name}</span>
              </div>
              <div className="flex justify-between border-t border-gray-200 pt-1.5">
                <span className="text-[#786B61]">Original Paid Amount:</span>
                <span className="font-bold text-[#241912]">₹ {selectedPaymentForRefund.amount.toLocaleString('en-IN')}</span>
              </div>
              {selectedPaymentForRefund.refund_amount ? (
                <div className="flex justify-between text-rose-700">
                  <span>Already Refunded:</span>
                  <span className="font-bold">-₹ {selectedPaymentForRefund.refund_amount.toLocaleString('en-IN')}</span>
                </div>
              ) : null}
              <div className="flex justify-between text-emerald-800 font-bold border-t border-gray-200 pt-1">
                <span>Eligible Max Refund:</span>
                <span>₹ {(selectedPaymentForRefund.amount - (selectedPaymentForRefund.refund_amount || 0)).toLocaleString('en-IN')}</span>
              </div>
            </div>

            {refundError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{refundError}</span>
              </div>
            )}

            <form onSubmit={handleProcessRefund} className="space-y-4">
              {/* Full or Partial Refund Selector */}
              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1.5">
                  Refund Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRefundType('full');
                      setRefundAmount(selectedPaymentForRefund.amount - (selectedPaymentForRefund.refund_amount || 0));
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                      refundType === 'full'
                        ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    Full Refund (₹{(selectedPaymentForRefund.amount - (selectedPaymentForRefund.refund_amount || 0)).toLocaleString('en-IN')})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRefundType('partial')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                      refundType === 'partial'
                        ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    Partial Refund
                  </button>
                </div>
              </div>

              {/* Partial Amount Input */}
              {refundType === 'partial' && (
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Partial Refund Amount (₹) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={selectedPaymentForRefund.amount - (selectedPaymentForRefund.refund_amount || 0)}
                    required
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(Number(e.target.value))}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] font-bold focus:border-rose-500 focus:outline-none"
                  />
                </div>
              )}

              {/* Refund Reason */}
              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                  Reason for Refund *
                </label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={refundReason}
                  onChange={(val) => setRefundReason(String(val))}
                  className="mb-2"
                  options={[
                    { value: 'Cancellation', label: 'Booking Cancellation' },
                    { value: 'Overcharge', label: 'Billing Overcharge / Dual Debit' },
                    { value: 'Booking adjustment', label: 'Booking Date Adjustment / Downgrade' },
                    { value: 'Service complaint', label: 'Service Complaint / Room Issue' },
                    { value: 'Other', label: 'Other Reason' },
                  ]}
                />

                {refundReason === 'Other' && (
                  <input
                    type="text"
                    required
                    value={customRefundReason}
                    onChange={(e) => setCustomRefundReason(e.target.value)}
                    placeholder="Enter detailed refund reason..."
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] focus:border-rose-500 focus:outline-none"
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={() => setShowRefundModal(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isProcessingRefund}
                  className="px-5 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isProcessingRefund ? 'Processing Refund...' : 'Authorize Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECORD PAYMENT MODAL */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 pb-20 sm:p-4 overflow-y-auto">
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl border border-[#D8AD56]/40 p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 max-h-[85dvh] sm:max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <h3 className="font-serif text-lg font-bold text-[#241912]">Record Customer Payment</h3>
              <button onClick={() => setShowPaymentModal(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreatePayment} noValidate className="space-y-3.5">
              <InlineModalError
                message={paymentModalError}
                onDismiss={() => setPaymentModalError(null)}
              />

              <BookingRefPicker
                bookings={bookings}
                payments={payments}
                value={paymentBookingRef}
                required
                allowUnmatchedNotice
                label={
                  <span className="text-[11px] font-bold text-[#786B61] uppercase">
                    Booking Reference *
                  </span>
                }
                placeholder="Search Guest Name, Room # or TG-FD-..."
                onChange={(ref, matched) => {
                  setPaymentModalError(null);
                  setPaymentBookingRef(ref);
                  if (matched) {
                    setPaymentGuestName(matched.guest_name);
                    const bal = getBookingAdvanceBreakdown(matched, payments);
                    if (bal.balanceDue > 0) {
                      setPaymentAmount(bal.balanceDue);
                      setPaymentPurposeInput(bal.paid > 0 ? 'balance' : 'advance');
                    }
                  }
                }}
              />

              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                  Guest Name
                </label>
                <input
                  type="text"
                  value={paymentGuestName}
                  onChange={(e) => setPaymentGuestName(e.target.value)}
                  placeholder="Guest Full Name"
                  className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                  Payment Type *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'advance', label: 'Advance Deposit' },
                      { id: 'balance', label: 'Balance Settlement' },
                      { id: 'full', label: 'Full Payment' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentPurposeInput(opt.id)}
                      className={`py-2 px-2 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        paymentPurposeInput === opt.id
                          ? 'bg-[#382216] text-[#FAF6EE] border-[#382216]'
                          : 'bg-[#FAF8F5] text-[#5C4A3A] border-[#EFE3D6] hover:border-[#8D672F]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(Number(e.target.value))}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Method *
                  </label>
                  <LuxurySelect
                    size="md"
                    variant="admin"
                    value={paymentMethod}
                    onChange={(val) => setPaymentMethod(val as any)}
                    options={[
                      { value: 'cash', label: 'Cash' },
                      { value: 'upi', label: 'UPI' },
                      { value: 'card', label: 'Card' },
                      { value: 'online', label: 'Online' },
                    ]}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-lg bg-[#43001F] text-white text-xs font-bold hover:bg-[#2E0015] cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Recording...' : 'Commit Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RECONCILE OTA BANK STATEMENT SETTLEMENT */}
      {reconcileOtaTarget && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 pb-20 sm:p-4 overflow-y-auto">
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl border border-[#D8AD56]/40 p-5 sm:p-6 max-w-lg w-full shadow-2xl space-y-4 max-h-[85dvh] sm:max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-[#8D672F] font-bold">
                  Financial Statement Reconciliation
                </span>
                <h3 className="font-serif text-lg font-bold text-[#241912]">
                  {reconcileOtaTarget.ota_platform_name} &bull; {reconcileOtaTarget.booking_reference}
                </h3>
                <p className="text-[11px] text-[#786B61] font-mono">
                  Voucher: {reconcileOtaTarget.ota_voucher_id} &bull; Guest: {reconcileOtaTarget.guest_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReconcileOtaTarget(null)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitOtaReconcile} noValidate className="space-y-3 text-xs">
              <InlineModalError message={otaModalError} onDismiss={() => setOtaModalError(null)} />
              <div className="p-3 rounded-xl bg-[#FAF6EE] border border-[#E6D9C5] text-[11px] text-[#6D4E21]">
                Enter the exact figures from the OTA payout / bank credit statement. No assumed commission percentage is applied automatically.
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Gross Booking Amount (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={recGrossAmount}
                    onChange={(e) => setRecGrossAmount(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6] font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Actual OTA Commission (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={recCommissionAmount}
                    onChange={(e) => setRecCommissionAmount(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Commission Tax / TCS (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={recCommissionTax}
                    onChange={(e) => setRecCommissionTax(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Adjustments / Penalties (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={recAdjustmentsAmount}
                    onChange={(e) => setRecAdjustmentsAmount(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6] font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#241912] uppercase mb-1">
                    Net Bank Settlement Received (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={recSettlementAmount}
                    onChange={(e) => setRecSettlementAmount(e.target.value)}
                    className="w-full p-2.5 rounded-lg border-2 border-[#D8AD56] font-mono font-bold text-[#241912]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Bank Settlement Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={recSettlementDate}
                    onChange={(e) => setRecSettlementDate(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6]"
                  />
                </div>
              </div>

              {(() => {
                const expectedNet =
                  Math.round(
                    ((Number(recGrossAmount) || 0) -
                      (Number(recCommissionAmount) || 0) -
                      (Number(recCommissionTax) || 0) -
                      (Number(recAdjustmentsAmount) || 0)) *
                      100
                  ) / 100;
                const diff =
                  Math.round(((Number(recSettlementAmount) || 0) - expectedNet) * 100) / 100;
                return (
                  <div className="p-2.5 rounded-lg bg-[#FAF8F5] border border-[#E6D9C5] flex items-center justify-between text-[11px]">
                    <span className="text-[#786B61]">
                      Computed Net (Gross - Comm - Tax - Adj):{' '}
                      <strong className="font-mono text-[#241912]">₹{expectedNet.toLocaleString('en-IN')}</strong>
                    </span>
                    {Math.abs(diff) > 0.01 ? (
                      <span className="font-mono font-bold text-amber-800">
                        Variance: {diff > 0 ? '+' : ''}₹{diff.toLocaleString('en-IN')}
                      </span>
                    ) : (
                      <span className="font-bold text-emerald-700">Exact Match</span>
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Bank UTR / Payout Reference *
                  </label>
                  <input
                    type="text"
                    required
                    value={recSettlementReference}
                    onChange={(e) => setRecSettlementReference(e.target.value)}
                    placeholder="e.g. NEFT-MMT-20261201-889"
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                    Reconciliation Status *
                  </label>
                  <select
                    value={recStatus}
                    onChange={(e) => setRecStatus(e.target.value as any)}
                    className="w-full p-2.5 rounded-lg border border-[#EFE3D6] bg-white font-semibold"
                  >
                    <option value="settled">Settled (Bank Verified)</option>
                    <option value="partially_settled">Partially Settled</option>
                    <option value="disputed">Disputed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                  Accounts Notes (Optional)
                </label>
                <input
                  type="text"
                  value={recNotes}
                  onChange={(e) => setRecNotes(e.target.value)}
                  placeholder="Optional payout batch or discrepancy notes"
                  className="w-full p-2.5 rounded-lg border border-[#EFE3D6]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={() => setReconcileOtaTarget(null)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOtaReconcile}
                  className="px-5 py-2 rounded-lg bg-[#2A1D13] text-[#FAF6EE] text-xs font-bold hover:bg-black cursor-pointer disabled:opacity-50"
                >
                  {savingOtaReconcile ? 'Saving...' : 'Save Statement Reconciliation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: SUPER ADMIN MANAGE SUPPORTED OTA PLATFORMS */}
      {showPlatformConfigModal && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 pb-20 sm:p-4 overflow-y-auto">
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl border border-[#D8AD56]/40 p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 max-h-[85dvh] sm:max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-[#8D672F] font-bold">
                  Super Admin Configuration
                </span>
                <h3 className="font-serif text-lg font-bold text-[#241912]">Supported OTA Platforms</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPlatformConfigModal(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <InlineModalError
              message={platformModalError}
              onDismiss={() => setPlatformModalError(null)}
            />

            <p className="text-xs text-[#786B61]">
              Enable or disable OTA platforms shown to Front Desk staff when recording OTA vouchers. Historical records for disabled platforms remain intact.
            </p>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {otaPlatforms.map((platform) => (
                <label
                  key={platform.id}
                  className="flex items-center justify-between p-2.5 rounded-xl border border-[#E6D9C5] bg-[#FAF8F5] text-xs cursor-pointer"
                >
                  <div>
                    <div className="font-bold text-[#241912]">{platform.name}</div>
                    <div className="font-mono text-[10px] text-[#786B61]">{platform.id}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={platform.isEnabled}
                    onChange={(e) =>
                      setOtaPlatforms((prev) =>
                        prev.map((p) => (p.id === platform.id ? { ...p, isEnabled: e.target.checked } : p))
                      )
                    }
                    className="w-4 h-4 accent-[#8D672F]"
                  />
                </label>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#EFE3D6]">
              <button
                type="button"
                onClick={() => setShowPlatformConfigModal(false)}
                className="px-4 py-2 rounded-lg border border-gray-300 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPlatforms}
                onClick={handleSaveOtaPlatforms}
                className="px-5 py-2 rounded-lg bg-[#2A1D13] text-[#FAF6EE] text-xs font-bold hover:bg-black cursor-pointer disabled:opacity-50"
              >
                {savingPlatforms ? 'Saving...' : 'Save Platform List'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
