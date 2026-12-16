'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Booking, CashShift, CashTransaction, CashTransactionCategory, ExpenseCategory } from '@/types';
import {
  inferExpenseCategory,
  isExpenseLinkedCashCategory,
  isFolioLinkedCashInCategory,
  isProtectedCashbookLedgerEntry,
} from '@/lib/expenses/cashbook-expense-utils';
import { useRealtimeSync, cashbookClient } from '@/lib/realtime-client';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { useAdminLanguage } from '@/i18n/admin/AdminLanguageContext';
import { authStorage } from '@/lib/auth-storage';
import { UnifiedShiftControl } from '@/components/admin/UnifiedShiftControl';
import { InlineModalError } from '@/components/admin/InlineModalError';
import { BookingRefPicker } from '@/components/admin/BookingRefPicker';
import { getISTTodayKey } from '@/lib/date-ist';
import {
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  Plus,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  Receipt,
  X,
  Printer,
  Download,
  FileSpreadsheet,
  Trash2,
} from 'lucide-react';

export default function AdminCashbookPage() {
  const { t, formatCurrency, isTelugu } = useAdminLanguage();
  const [activeShift, setActiveShift] = useState<CashShift | null>(null);
  const [balance, setBalance] = useState<number>(0);
  const [openingFloat, setOpeningFloat] = useState<number>(0);
  const [totalCashIn, setTotalCashIn] = useState<number>(0);
  const [totalCashOut, setTotalCashOut] = useState<number>(0);
  const [shifts, setShifts] = useState<CashShift[]>([]);
  const [transactions, setTransactions] = useState<CashTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'cash_in' | 'cash_out'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals (Shift opening & closing handled solely by UnifiedShiftControl)
  const [isAddTxModalOpen, setIsAddTxModalOpen] = useState(false);
  const [selectedShiftForPrint, setSelectedShiftForPrint] = useState<CashShift | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [staffRole, setStaffRole] = useState<string | null>(null);

  // Booking lookup cache for Cash Entry picker
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const sseRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Transaction form states
  const [txType, setTxType] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [txCategory, setTxCategory] = useState<CashTransactionCategory>('guest_payment');
  const [txExpenseCategory, setTxExpenseCategory] = useState<ExpenseCategory>('other');
  const [txAmount, setTxAmount] = useState<string>('');
  const [txReason, setTxReason] = useState('');
  const [txBookingRef, setTxBookingRef] = useState('');
  const [txGuestName, setTxGuestName] = useState('');
  const [isUnlinkedAdvance, setIsUnlinkedAdvance] = useState(false);
  const [txReceiptRef, setTxReceiptRef] = useState('');

  // Latest closed shift summary (shown clearly on KPI cards when drawer is locked)
  const lastClosedShift = useMemo(
    () =>
      shifts
        .filter((s) => s.status === 'closed')
        .sort(
          (a, b) =>
            new Date(b.closed_at || b.opened_at || 0).getTime() -
            new Date(a.closed_at || a.opened_at || 0).getTime()
        )[0] || null,
    [shifts]
  );

  // Helper to build headers with active auth token
  const getAuthHeaders = useCallback((extra: Record<string, string> = {}) => {
    const token = authStorage.getToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    };
  }, []);

  const showNotification = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  const fetchBookingsForPicker = useCallback(async () => {
    try {
      setBookingsLoading(true);
      const res = await fetch('/api/admin/bookings', {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.bookings)) {
          setBookings(data.bookings);
        }
      }
    } catch {
      // Non-fatal: manual entry remains available
    } finally {
      setBookingsLoading(false);
    }
  }, [getAuthHeaders]);

  const fetchCashbook = useCallback(
    async (options?: { silent?: boolean }) => {
      try {
        if (!options?.silent) {
          setLoading(true);
        }
        const res = await fetch('/api/admin/cashbook', {
          headers: getAuthHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          setActiveShift(data.activeShift);
          const resolvedBalance = typeof data.balance === 'number' ? data.balance : 0;
          setBalance(resolvedBalance);
          cashbookClient.setBalance(resolvedBalance, Boolean(data.activeShift));
          setOpeningFloat(data.openingFloat || 0);
          setTotalCashIn(data.totalCashIn || 0);
          setTotalCashOut(data.totalCashOut || 0);
          setShifts(data.shifts || []);
          setTransactions(data.transactions || []);
        } else if (!options?.silent) {
          showNotification('error', 'Failed to synchronize front desk cashbook.');
        }
      } catch {
        if (!options?.silent) {
          showNotification('error', 'Network error connecting to cash drawer API.');
        }
      } finally {
        if (!options?.silent) {
          setLoading(false);
        }
      }
    },
    [getAuthHeaders, showNotification]
  );

  // Reactive wakeup on realtime cash events (debounced & silent so UI never locks/flashes)
  useRealtimeSync({
    onEvent: (event) => {
      if (
        event.eventType === 'cash_shift_opened' ||
        event.eventType === 'cash_shift_closed' ||
        event.eventType === 'cash_transaction_created' ||
        event.eventType === 'cash_transaction_deleted' ||
        event.eventType === 'expense_created' ||
        event.eventType === 'expense_deleted' ||
        event.eventType === 'payment_recorded' ||
        event.eventType === 'manager_clocked_in' ||
        event.eventType === 'manager_clocked_out' ||
        event.eventType === 'attendance_recorded' ||
        event.eventType === 'shift_lifecycle_changed'
      ) {
        cashbookClient.invalidate();
        if (sseRefreshTimerRef.current) {
          clearTimeout(sseRefreshTimerRef.current);
        }
        sseRefreshTimerRef.current = setTimeout(() => {
          fetchCashbook({ silent: true });
        }, 250);
      }
    },
  });

  useEffect(() => {
    setStaffRole(authStorage.getRole());
    cashbookClient.invalidate();
    fetchCashbook();
    return () => {
      if (sseRefreshTimerRef.current) {
        clearTimeout(sseRefreshTimerRef.current);
      }
    };
  }, [fetchCashbook]);

  const openAddTxModal = () => {
    setModalError(null);
    setIsAddTxModalOpen(true);
    fetchBookingsForPicker();
  };

  const closeAddTxModal = () => {
    setIsAddTxModalOpen(false);
    setModalError(null);
  };

  const handleRecordTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const numericAmt = Number(txAmount);
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setModalError('Please enter a valid positive cash amount greater than ₹0.');
      return;
    }

    if (!txReason.trim()) {
      setModalError('Please specify a description / reason.');
      return;
    }

    const isPreBookingAdvance =
      txType === 'cash_in' && txCategory === 'front_desk_advance' && isUnlinkedAdvance;

    if (isFolioLinkedCashInCategory(txType, txCategory)) {
      if (staffRole === 'Receptionist') {
        setModalError(
          'Receptionist login cannot post folio-linked Cash-In entries in Cashbook. Please use Front Desk / Hotel Manager login or Payments Ledger.'
        );
        return;
      }
      if (!isPreBookingAdvance && !txBookingRef.trim()) {
        setModalError(
          'Select an existing booking from Search / Dropdown, or switch to Pre-Booking Advance.'
        );
        return;
      }
      if (isPreBookingAdvance && !txGuestName.trim()) {
        setModalError('Please enter the Guest Name for this Pre-Booking Advance deposit.');
        return;
      }
    }

    if (txReceiptRef.trim().length > 55) {
      setModalError('Receipt / Voucher reference cannot exceed 55 characters.');
      return;
    }

    try {
      setSubmitting(true);
      const staffName = authStorage.getUserName() || 'Front Desk Staff';
      const isOpCashOut = txType === 'cash_out' && isExpenseLinkedCashCategory(txCategory);
      const res = await fetch('/api/admin/cashbook', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: 'record_transaction',
          shiftId: activeShift?.id,
          type: txType,
          category: txCategory,
          amount: numericAmt,
          reason: txReason.trim(),
          bookingReference: isPreBookingAdvance ? undefined : txBookingRef.trim() || undefined,
          unlinkedAdvance: isPreBookingAdvance,
          guestName: txGuestName.trim() || undefined,
          receiptRef: txReceiptRef.trim() || undefined,
          expenseCategory: isOpCashOut ? txExpenseCategory : undefined,
          performedBy: staffName,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        cashbookClient.invalidate();
        showNotification('success', data.message);
        setIsAddTxModalOpen(false);
        setModalError(null);
        setTxAmount('');
        setTxReason('');
        setTxBookingRef('');
        setTxGuestName('');
        setIsUnlinkedAdvance(false);
        setTxReceiptRef('');
        setTxExpenseCategory('other');
        fetchCashbook({ silent: true });
      } else {
        setModalError(data.error || 'Failed to record transaction.');
      }
    } catch {
      setModalError('Network error recording transaction. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteShift = async (shiftId: string, shiftNumber: string) => {
    if (!window.confirm(`Permanently delete shift #${shiftNumber} and its linked transactions?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/admin/cashbook?shiftId=${encodeURIComponent(shiftId)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showNotification('success', data.message || `Shift #${shiftNumber} deleted.`);
        fetchCashbook();
      } else {
        showNotification('error', data.error || 'Failed to delete shift.');
      }
    } catch {
      showNotification('error', 'Network error deleting shift.');
    }
  };

  const handleDeleteTransaction = async (txId: string, reason: string) => {
    if (!window.confirm(`Permanently remove transaction "${reason}" from the cash register?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/admin/cashbook?txId=${encodeURIComponent(txId)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showNotification('success', data.message || 'Transaction removed.');
        fetchCashbook();
      } else {
        showNotification('error', data.error || 'Failed to delete transaction.');
      }
    } catch {
      showNotification('error', 'Network error deleting transaction.');
    }
  };

  const filteredTransactions = useMemo(() => {
    return transactions.filter((t) => {
      const matchesSearch =
        t.reason.toLowerCase().includes(searchQuery.toLowerCase()) ||
        t.performed_by.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (t.booking_reference && t.booking_reference.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (t.receipt_ref && t.receipt_ref.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesType = typeFilter === 'all' || t.type === typeFilter;
      const matchesCategory = categoryFilter === 'all' || t.category === categoryFilter;

      return matchesSearch && matchesType && matchesCategory;
    });
  }, [transactions, searchQuery, typeFilter, categoryFilter]);

  // Export transactions ledger as CSV
  const handleExportCSV = () => {
    if (filteredTransactions.length === 0) return;
    const headers = ['Time', 'Type', 'Category', 'Description / Reason', 'Reference', 'Staff', 'Amount (INR)'];
    const rows = filteredTransactions.map((tx) => [
      `"${new Date(tx.performed_at || tx.created_at || Date.now()).toLocaleString('en-IN')}"`,
      `"${tx.type.toUpperCase()}"`,
      `"${tx.category.replace(/_/g, ' ')}"`,
      `"${tx.reason.replace(/"/g, '""')}"`,
      `"${tx.booking_reference || tx.receipt_ref || '-'}"`,
      `"${tx.performed_by}"`,
      tx.type === 'cash_in' ? tx.amount : -tx.amount,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `SriTayiGrand_Cashbook_Ledger_${getISTTodayKey()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full min-w-0">
      {/* Toast Notification */}
      {feedback && (
        <div
          role="alert"
          aria-live="assertive"
          className={`p-4 rounded-xl border flex items-center justify-between shadow-lg text-xs sm:text-sm transition-all animate-fadeIn ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span className="font-medium">{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="text-gray-400 hover:text-gray-600 p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6D9C5]/80">
        <div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-[#2A1D13] flex items-center gap-2.5">
            <Wallet className="w-6 h-6 text-[#8D672F]" />
            <span>{isTelugu ? 'క్యాష్‌బుక్ & డ్రాయర్ షిఫ్ట్‌లు' : 'Cash Drawer & Shifts'}</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => fetchCashbook()}
            disabled={loading}
            className="px-3.5 py-2.5 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-xs font-semibold text-[#2A1D13] flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#8D672F] ${loading ? 'animate-spin' : ''}`} />
            <span>{isTelugu ? 'రీఫ్రెష్' : 'Refresh'}</span>
          </button>

          {activeShift && (
            <>
              <button
                onClick={openAddTxModal}
                className="px-4 py-2.5 rounded-xl bg-[#2A1D13] hover:bg-black text-[#FAF6EE] text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#B18A4A]" />
                <span>{isTelugu ? 'నగదు నమోదు' : 'Cash Entry'}</span>
              </button>
              <button
                onClick={() => setSelectedShiftForPrint(activeShift)}
                className="px-3.5 py-2.5 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-[#2A1D13] text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                title="Print Shift Handover Summary"
              >
                <Printer className="w-3.5 h-3.5 text-[#8D672F]" />
                <span className="hidden sm:inline">{isTelugu ? 'రసీదు' : 'Print Slip'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Unified Manager Shift & Shared Cash Drawer Hero Controller */}
      <UnifiedShiftControl onShiftStateChange={fetchCashbook} />

      {/* 4 LUXURY FINANCIAL METRIC CARDS */}
      {(() => {
        const displayBalance = activeShift
          ? balance
          : lastClosedShift?.closing_cash_counted ?? balance;
        const displayFloat = activeShift
          ? openingFloat
          : lastClosedShift?.opening_float ?? 0;
        const displayCashIn = activeShift
          ? totalCashIn
          : lastClosedShift?.total_cash_in ?? 0;
        const displayCashOut = activeShift
          ? totalCashOut
          : lastClosedShift?.total_cash_out ?? 0;

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* Drawer Current Cash Balance / Last Closed Drawer */}
            <div className="bg-white rounded-2xl p-5 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
              <div>
                <span className="text-[10px] font-semibold text-[#786A5B] block">
                  {activeShift
                    ? isTelugu
                      ? 'కౌంటర్ వద్ద నగదు'
                      : 'Drawer Expected Balance'
                    : isTelugu
                    ? 'చివరి ముగింపు నగదు'
                    : 'Last Closed Drawer Count'}
                </span>
                <div className="text-2xl sm:text-3xl font-serif font-bold text-[#2A1D13] mt-1">
                  ₹{displayBalance.toLocaleString('en-IN')}
                </div>
                <span className={`text-[10px] font-medium ${activeShift ? 'text-emerald-700' : 'text-stone-500'}`}>
                  {activeShift
                    ? isTelugu
                      ? `షిఫ్ట్ #${activeShift.shift_number} చురుకుగా ఉంది`
                      : `Shift #${activeShift.shift_number} Active`
                    : lastClosedShift
                    ? `Shift #${lastClosedShift.shift_number} Closed`
                    : isTelugu
                    ? 'షిఫ్ట్ ముగిసింది'
                    : 'Shift Closed'}
                </span>
              </div>
              <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center font-bold">
                <Wallet className="w-5 h-5" />
              </div>
            </div>

            {/* Opening Float */}
            <div className="bg-white rounded-2xl p-5 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
              <div>
                <span className="text-[10px] font-semibold text-[#786A5B] block">
                  {activeShift
                    ? isTelugu
                      ? 'ప్రారంభ ఫ్లోట్'
                      : 'Opening Float'
                    : 'Last Shift Opening Float'}
                </span>
                <div className="text-2xl sm:text-3xl font-serif font-bold text-[#2A1D13] mt-1">
                  ₹{displayFloat.toLocaleString('en-IN')}
                </div>
                <span className="text-[10px] text-[#786A5B] font-medium">
                  {activeShift
                    ? 'Float at shift start'
                    : lastClosedShift
                    ? `By ${lastClosedShift.cashier_name}`
                    : 'No shift started'}
                </span>
              </div>
              <div className="w-10 h-10 rounded-xl bg-[#FAF6EE] text-[#8D672F] border border-[#E6D9C5]/60 flex items-center justify-center font-bold">
                <Clock className="w-5 h-5" />
              </div>
            </div>

            {/* Total Cash In */}
            <div className="bg-white rounded-2xl p-5 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
              <div>
                <span className="text-[10px] font-semibold text-[#786A5B] block">
                  {activeShift
                    ? isTelugu
                      ? 'మొత్తం నగదు జమ'
                      : 'Total Cash In'
                    : 'Last Shift Cash In'}
                </span>
                <div className="text-2xl sm:text-3xl font-serif font-bold text-emerald-700 mt-1">
                  +₹{displayCashIn.toLocaleString('en-IN')}
                </div>
                <span className="text-[10px] text-emerald-700 font-medium">
                  {activeShift ? 'Walk-ins & collections' : 'Closed shift collections'}
                </span>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/60 flex items-center justify-center font-bold">
                <ArrowDownLeft className="w-5 h-5" />
              </div>
            </div>

            {/* Total Cash Out */}
            <div className="bg-white rounded-2xl p-5 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] flex items-center justify-between">
              <div>
                <span className="text-[10px] font-semibold text-[#786A5B] block">
                  {activeShift
                    ? isTelugu
                      ? 'మొత్తం నగదు ఖర్చు'
                      : 'Total Cash Out'
                    : 'Last Shift Cash Out'}
                </span>
                <div className="text-2xl sm:text-3xl font-serif font-bold text-rose-700 mt-1">
                  -₹{displayCashOut.toLocaleString('en-IN')}
                </div>
                <span className="text-[10px] text-rose-700 font-medium">
                  {activeShift ? 'Disbursements & payouts' : 'Closed shift payouts'}
                </span>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 border border-rose-200/60 flex items-center justify-center font-bold">
                <ArrowUpRight className="w-5 h-5" />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Transactions Section */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-serif font-bold text-lg text-[#2A1D13] flex items-center gap-2">
            <Receipt className="w-5 h-5 text-[#8D672F]" />
            <span>{isTelugu ? 'లావాదేవీల రికార్డు' : 'Transactions Ledger'}</span>
          </h2>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Search Input */}
            <div className="relative flex-1 sm:flex-initial w-full sm:w-auto">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#786A5B]" />
              <input
                type="text"
                placeholder={isTelugu ? 'శోధించండి...' : 'Search ledger...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full sm:min-w-[200px] pl-8 pr-3 py-1.5 rounded-xl border border-[#E6D9C5] text-xs text-[#2A1D13] focus:outline-none focus:border-[#8D672F]"
              />
            </div>

            {/* Type Filter Buttons */}
            <div className="flex items-center rounded-xl border border-[#E6D9C5]/60 p-0.5 bg-[#FAF6EE] text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTypeFilter('all')}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                  typeFilter === 'all' ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs' : 'text-[#786A5B] hover:text-[#2A1D13]'
                }`}
              >
                {isTelugu ? 'అన్నీ' : 'All'}
              </button>
              <button
                type="button"
                onClick={() => setTypeFilter('cash_in')}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                  typeFilter === 'cash_in' ? 'bg-emerald-700 text-white shadow-xs' : 'text-[#786A5B] hover:text-emerald-700'
                }`}
              >
                {isTelugu ? 'జమ' : 'Cash In'}
              </button>
              <button
                type="button"
                onClick={() => setTypeFilter('cash_out')}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                  typeFilter === 'cash_out' ? 'bg-rose-700 text-white shadow-xs' : 'text-[#786A5B] hover:text-rose-700'
                }`}
              >
                {isTelugu ? 'ఖర్చు' : 'Cash Out'}
              </button>
            </div>

            {/* Export CSV button */}
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredTransactions.length === 0}
              className="px-3 py-1.5 rounded-xl border border-[#E6D9C5] bg-white hover:bg-[#FAF6EE] text-xs font-semibold text-[#2A1D13] flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 shadow-xs"
              title="Export Ledger to CSV"
            >
              <Download className="w-3.5 h-3.5 text-[#8D672F]" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          </div>
        </div>

        {/* Mobile Transactions Card View */}
        <div className="md:hidden space-y-2.5">
          {filteredTransactions.length === 0 ? (
            <div className="py-8 text-center text-gray-400 text-xs">
              {isTelugu ? 'లావాదేవీలు ఏవీ లేవు.' : 'No cash transactions recorded for this criteria.'}
            </div>
          ) : (
            filteredTransactions.map((tx) => (
              <div
                key={tx.id}
                className="p-3.5 rounded-xl border border-[#E6D9C5]/80 bg-white shadow-2xs space-y-2 hover:border-[#8D672F]/40 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        tx.type === 'cash_in'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-rose-100 text-rose-800 border border-rose-200'
                      }`}
                    >
                      {tx.type === 'cash_in' ? <ArrowDownLeft className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                      <span>{tx.type === 'cash_in' ? 'Cash In' : 'Cash Out'}</span>
                    </span>
                    <span className="text-[11px] text-gray-500 font-mono">
                      {new Date(tx.performed_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <span className={`font-mono font-bold text-sm ${tx.type === 'cash_in' ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {tx.type === 'cash_in' ? '+' : '-'}₹{tx.amount.toLocaleString('en-IN')}
                  </span>
                </div>

                <div className="text-xs font-semibold text-[#241912] leading-snug">
                  {tx.reason}
                </div>

                <div className="flex flex-wrap items-center justify-between text-[11px] text-[#786A5B] pt-1.5 border-t border-[#E6D9C5]/40 gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6D9C5]/60 capitalize text-[10px] font-medium text-gray-700">
                      {tx.category.replace(/_/g, ' ')}
                    </span>
                    {tx.linked_expense_id && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                        Linked Expense{tx.expense_category ? ` • ${tx.expense_category.replace(/_/g, ' ')}` : ''}
                      </span>
                    )}
                    {(tx.booking_reference || tx.receipt_ref) && (
                      <span className="font-mono text-[10px] text-gray-500">
                        {tx.booking_reference || tx.receipt_ref}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    <span className="text-gray-600 text-[10px]">{tx.performed_by}</span>
                    {(() => {
                      const txShift = tx.shift_id
                        ? shifts.find((s) => s.id === tx.shift_id || s.shift_number === tx.shift_id)
                        : undefined;
                      const locked =
                        txShift?.status === 'closed' || isProtectedCashbookLedgerEntry(tx);
                      return locked ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-stone-100 text-stone-500 border border-stone-200">
                          Locked
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDeleteTransaction(tx.id, tx.reason)}
                          className="p-1.5 rounded-md text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          title={isTelugu ? 'లావాదేవీ తొలగించు' : 'Delete Transaction'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      );
                    })()}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E6D9C5]/80 bg-[#FAF8F5] text-[#786A5B] font-semibold text-[11px]">
                <th className="py-3 px-3">{isTelugu ? 'సమయం' : 'Time'}</th>
                <th className="py-3 px-3">{isTelugu ? 'రకం' : 'Type'}</th>
                <th className="py-3 px-3">{isTelugu ? 'వర్గం' : 'Category'}</th>
                <th className="py-3 px-3">{isTelugu ? 'వివరణ' : 'Description'}</th>
                <th className="py-3 px-3">{isTelugu ? 'రిఫరెన్స్' : 'Ref'}</th>
                <th className="py-3 px-3">{isTelugu ? 'సిబ్బంది' : 'Staff'}</th>
                <th className="py-3 px-3 text-right">{isTelugu ? 'మొత్తం' : 'Amount'}</th>
                <th className="py-3 px-3 text-right">{isTelugu ? 'చర్య' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6D9C5]/60 text-[#2A1D13]">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-gray-400">
                    {isTelugu ? 'లావాదేవీలు ఏవీ లేవు.' : 'No cash transactions recorded for this criteria.'}
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#FAF7F2] transition-colors">
                    <td className="py-3 px-3 text-gray-500 font-mono text-[11px]">
                      {new Date(tx.performed_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          tx.type === 'cash_in'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-100 text-rose-800 border border-rose-200'
                        }`}
                      >
                        {tx.type === 'cash_in' ? <ArrowDownLeft className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                        <span>{tx.type === 'cash_in' ? 'Cash In' : 'Cash Out'}</span>
                      </span>
                    </td>
                    <td className="py-3 px-3 font-medium capitalize text-gray-700">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{tx.category.replace(/_/g, ' ')}</span>
                        {tx.linked_expense_id && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 normal-case">
                            Linked Expense{tx.expense_category ? ` • ${tx.expense_category.replace(/_/g, ' ')}` : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-semibold text-[#241912]">{tx.reason}</td>
                    <td className="py-3 px-3 text-gray-500 font-mono text-[11px]">
                      {tx.booking_reference || tx.receipt_ref || '—'}
                    </td>
                    <td className="py-3 px-3 text-gray-600">{tx.performed_by}</td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-sm">
                      <span className={tx.type === 'cash_in' ? 'text-emerald-700' : 'text-rose-700'}>
                        {tx.type === 'cash_in' ? '+' : '-'}₹{tx.amount.toLocaleString('en-IN')}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      {(() => {
                        const txShift = tx.shift_id
                          ? shifts.find((s) => s.id === tx.shift_id || s.shift_number === tx.shift_id)
                          : undefined;
                        const locked =
                          txShift?.status === 'closed' || isProtectedCashbookLedgerEntry(tx);
                        return locked ? (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-stone-100 text-stone-500 border border-stone-200"
                            title={
                              txShift?.status === 'closed'
                                ? 'Closed shift audit entry (use Authorize Shift Correction)'
                                : 'System-linked folio entry (reverse via Bookings / Payments)'
                            }
                          >
                            Locked
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDeleteTransaction(tx.id, tx.reason)}
                            className="p-1 rounded text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            title={isTelugu ? 'లావాదేవీ తొలగించు' : 'Delete Transaction'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Historical Shifts Section */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#EFE3D6] shadow-sm space-y-4">
        <h2 className="font-serif font-bold text-lg text-[#241912] flex items-center gap-2">
          <Clock className="w-5 h-5 text-[#D8AD56]" />
          <span>{isTelugu ? 'గత షిఫ్ట్‌లు & ఆడిట్ రికార్డులు' : 'Shift History & Drawer Audits'}</span>
        </h2>

        {/* Mobile Shift History Card View */}
        <div className="md:hidden space-y-2.5">
          {shifts.length === 0 ? (
            <div className="py-8 text-center text-gray-400 text-xs">
              {isTelugu ? 'గత షిఫ్ట్ రికార్డులు ఏవీ లేవు.' : 'No cash shift records found in database.'}
            </div>
          ) : (
            shifts.map((s) => (
              <div
                key={s.id}
                className="p-3.5 rounded-xl border border-[#EFE3D6] bg-white shadow-2xs space-y-2"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs text-[#241912]">Shift #{s.shift_number}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                        s.status === 'open'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-gray-100 text-gray-700 border border-gray-200'
                      }`}
                    >
                      {s.status === 'open' ? 'Active' : 'Closed'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedShiftForPrint(s)}
                      className="p-1.5 rounded-lg hover:bg-stone-100 text-[#43001F] transition-colors cursor-pointer"
                      title="Print Handover Report"
                    >
                      <Printer className="w-4 h-4 text-[#D8AD56]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteShift(s.id, s.shift_number)}
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-500 hover:text-rose-700 transition-colors cursor-pointer"
                      title="Delete Shift Record"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                  <div>
                    <span className="text-gray-400 block text-[10px]">Cashier</span>
                    <span className="font-semibold text-gray-700">{s.cashier_name}</span>
                  </div>
                  <div>
                    <span className="text-gray-400 block text-[10px]">Opened</span>
                    <span className="font-mono text-gray-600">
                      {new Date(s.opened_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div>
                    <span className="text-gray-400 block text-[10px]">Float / Count</span>
                    <span className="font-mono text-gray-700">
                      ₹{s.opening_float.toLocaleString('en-IN')} / {s.closing_cash_counted !== undefined ? `₹${s.closing_cash_counted.toLocaleString('en-IN')}` : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-gray-400 block text-[10px]">Discrepancy</span>
                    <span className="font-mono font-bold text-[11px]">
                      {s.discrepancy === undefined ? (
                        <span className="text-gray-400">—</span>
                      ) : s.discrepancy === 0 ? (
                        <span className="text-emerald-700">Balanced (₹0)</span>
                      ) : s.discrepancy > 0 ? (
                        <span className="text-blue-700">+₹{s.discrepancy} (Over)</span>
                      ) : (
                        <span className="text-rose-700">₹{s.discrepancy} (Short)</span>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Shift Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#EFE3D6] text-[#786B61] uppercase tracking-wider text-[10px]">
                <th className="py-2.5 px-3">{isTelugu ? 'షిఫ్ట్ నంబర్' : 'Shift Number'}</th>
                <th className="py-2.5 px-3">{isTelugu ? 'క్యాషియర్' : 'Cashier'}</th>
                <th className="py-2.5 px-3">{isTelugu ? 'ప్రారంభం' : 'Opened'}</th>
                <th className="py-2.5 px-3">{isTelugu ? 'ముగింపు' : 'Closed'}</th>
                <th className="py-2.5 px-3 text-right">{isTelugu ? 'ప్రారంభ ఫ్లోట్' : 'Opening Float'}</th>
                <th className="py-2.5 px-3 text-right">{isTelugu ? 'లెక్కింపు నగదు' : 'Physical Count'}</th>
                <th className="py-2.5 px-3 text-right">{isTelugu ? 'తేడా' : 'Discrepancy'}</th>
                <th className="py-2.5 px-3">{isTelugu ? 'స్థితి' : 'Status'}</th>
                <th className="py-2.5 px-3 text-center">{isTelugu ? 'చర్య' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE3D6]/60">
              {shifts.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-gray-400">
                    {isTelugu ? 'గత షిఫ్ట్ రికార్డులు ఏవీ లేవు.' : 'No cash shift records found in database.'}
                  </td>
                </tr>
              ) : (
                shifts.map((s) => (
                  <tr key={s.id} className="hover:bg-[#FAF7F2] transition-colors">
                    <td className="py-3 px-3 font-mono font-bold text-[#241912]">{s.shift_number}</td>
                    <td className="py-3 px-3 font-semibold text-gray-700">{s.cashier_name}</td>
                    <td className="py-3 px-3 text-gray-500 font-mono text-[11px]">
                      {new Date(s.opened_at).toLocaleDateString('en-IN')} {new Date(s.opened_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-3 px-3 text-gray-500 font-mono text-[11px]">
                      {s.closed_at ? `${new Date(s.closed_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold">
                      ₹{s.opening_float.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-[#241912]">
                      {s.closing_cash_counted !== undefined ? `₹${s.closing_cash_counted.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold">
                      {s.discrepancy === undefined ? (
                        <span className="text-gray-400">—</span>
                      ) : s.discrepancy === 0 ? (
                        <span className="text-emerald-700">Balanced (₹0)</span>
                      ) : s.discrepancy > 0 ? (
                        <span className="text-blue-700">+₹{s.discrepancy} (Over)</span>
                      ) : (
                        <span className="text-rose-700">₹{s.discrepancy} (Short)</span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          s.status === 'open'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-gray-100 text-gray-700 border border-gray-200'
                        }`}
                      >
                        {s.status === 'open' ? 'Active' : 'Closed'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedShiftForPrint(s)}
                          className="p-1.5 rounded-lg hover:bg-stone-100 text-[#43001F] transition-colors cursor-pointer"
                          title="Print Handover Report"
                        >
                          <Printer className="w-4 h-4 text-[#D8AD56]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteShift(s.id, s.shift_number)}
                          className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-500 hover:text-rose-700 transition-colors cursor-pointer"
                          title="Delete Shift Record"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL: Record Transaction */}
      {isAddTxModalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 pb-20 sm:p-4 overflow-y-auto">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-[#EFE3D6] animate-scaleUp max-h-[85dvh] sm:max-h-[90dvh] overflow-y-auto my-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE3D6]">
              <h3 className="font-serif font-bold text-lg text-[#241912] flex items-center gap-2">
                <Plus className="w-5 h-5 text-[#D8AD56]" />
                <span>{isTelugu ? 'నగదు లావాదేవీ నమోదు' : 'Record Cash Flow'}</span>
              </h3>
              <button
                type="button"
                onClick={closeAddTxModal}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRecordTransaction} noValidate className="space-y-3.5 text-xs">
              <InlineModalError message={modalError} onDismiss={() => setModalError(null)} />

              {/* Type toggle */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    setTxType('cash_in');
                    setTxCategory('guest_payment');
                    setIsUnlinkedAdvance(false);
                  }}
                  className={`py-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    txType === 'cash_in'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <ArrowDownLeft className="w-4 h-4" />
                  <span>{isTelugu ? 'నగదు జమ (Receipt)' : 'Cash In (Receipt)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    setTxType('cash_out');
                    setTxCategory('vendor_payout');
                    setIsUnlinkedAdvance(false);
                  }}
                  className={`py-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    txType === 'cash_out'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>{isTelugu ? 'నగదు ఖర్చు (Payout)' : 'Cash Out (Payout)'}</span>
                </button>
              </div>

              <div>
                <label className="block font-bold text-[#241912] mb-1">
                  {isTelugu ? 'వర్గం' : 'Category'}
                </label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={txCategory}
                  onChange={(val) => {
                    const nextCat = val as CashTransactionCategory;
                    setModalError(null);
                    setTxCategory(nextCat);
                    if (nextCat !== 'front_desk_advance') {
                      setIsUnlinkedAdvance(false);
                    }
                    if (txType === 'cash_out' && isExpenseLinkedCashCategory(nextCat)) {
                      setTxExpenseCategory(inferExpenseCategory(undefined, txReason));
                    }
                  }}
                  options={
                    txType === 'cash_in'
                      ? [
                          { value: 'guest_payment', label: 'Guest Stay Folio Payment' },
                          { value: 'front_desk_advance', label: 'Advance Room Deposit' },
                          { value: 'change_replenishment', label: 'Float / Change Replenishment' },
                          { value: 'other', label: 'Other Cash Inflow' },
                        ]
                      : [
                          { value: 'petty_cash', label: 'Petty Cash Disbursement' },
                          { value: 'vendor_payout', label: 'Vendor / Supply Payout' },
                          { value: 'expense_payout', label: 'Hotel Operating Expense' },
                          { value: 'other', label: 'Other Cash Outflow' },
                        ]
                  }
                />
              </div>

              {txType === 'cash_out' && isExpenseLinkedCashCategory(txCategory) && (
                <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2">
                  <div>
                    <label className="block font-bold text-[#382216] mb-1 text-[11px]">
                      Expense Cost Center (Operating P&amp;L Sync)
                    </label>
                    <LuxurySelect
                      size="sm"
                      variant="admin"
                      value={txExpenseCategory}
                      onChange={(val) => {
                        setModalError(null);
                        setTxExpenseCategory(val as ExpenseCategory);
                      }}
                      options={[
                        { value: 'laundry', label: 'Linen & Laundry' },
                        { value: 'maintenance', label: 'Housekeeping & Maintenance' },
                        { value: 'fnb_supplies', label: 'F&B & Guest Amenity Supplies' },
                        { value: 'utilities', label: 'Electricity, Water & Wifi' },
                        { value: 'staff_welfare', label: 'Staff Welfare & Salaries' },
                        { value: 'repairs', label: 'Plumbing, AC & Electrical Repairs' },
                        { value: 'marketing', label: 'Local Marketing & Signboards' },
                        { value: 'other', label: 'Miscellaneous Expenses' },
                      ]}
                    />
                  </div>
                  <p className="text-[10px] text-amber-800 font-medium">
                    Auto-records a synced voucher in Operating Expenses &amp; General Ledger.
                  </p>
                </div>
              )}

              {isFolioLinkedCashInCategory(txType, txCategory) && (
                <div className="space-y-2.5">
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[10.5px] text-emerald-800 font-medium">
                    {txCategory === 'front_desk_advance'
                      ? 'Records an Advance Deposit in Guest Folio / Payments Ledger & updates Cash Drawer.'
                      : 'Credits the guest\u2019s Booking Folio, Payments Ledger, and Cash Drawer together.'}
                  </div>

                  {staffRole === 'Receptionist' && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[10.5px] text-amber-900 font-medium">
                      Receptionist login cannot submit Guest Payment / Advance entries here. Use Front Desk or Manager login, or record in Payments Ledger.
                    </div>
                  )}

                  {txCategory === 'front_desk_advance' && (
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FAF6EE] border border-[#E6D9C5]">
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setIsUnlinkedAdvance(false);
                        }}
                        className={`py-1.5 px-2 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                          !isUnlinkedAdvance
                            ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs'
                            : 'text-[#6D4E21] hover:bg-white/60'
                        }`}
                      >
                        Link to Booking
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setIsUnlinkedAdvance(true);
                          setTxBookingRef('');
                        }}
                        className={`py-1.5 px-2 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                          isUnlinkedAdvance
                            ? 'bg-[#2A1D13] text-[#FAF6EE] shadow-xs'
                            : 'text-[#6D4E21] hover:bg-white/60'
                        }`}
                      >
                        Pre-Booking Advance
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Booking Search / Selector OR Pre-Booking Guest Name */}
              {isFolioLinkedCashInCategory(txType, txCategory) &&
              txCategory === 'front_desk_advance' &&
              isUnlinkedAdvance ? (
                <div>
                  <label className="block font-bold text-[#241912] mb-1">
                    Guest / Payer Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ramesh Kumar (Advance before booking confirmation)"
                    value={txGuestName}
                    onChange={(e) => {
                      setModalError(null);
                      setTxGuestName(e.target.value);
                    }}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#EFE3D6] text-xs text-[#241912] focus:outline-none focus:ring-1 focus:ring-[#D8AD56]"
                  />
                  <p className="text-[10px] text-stone-500 mt-1">
                    Auto-assigns an <span className="font-mono font-semibold">ADV-...</span> reference in Payments Ledger &amp; Cashbook Drawer.
                  </p>
                </div>
              ) : (
                <BookingRefPicker
                  bookings={bookings}
                  loading={bookingsLoading}
                  value={txBookingRef}
                  required={isFolioLinkedCashInCategory(txType, txCategory)}
                  allowUnmatchedNotice={!isFolioLinkedCashInCategory(txType, txCategory)}
                  label={
                    isFolioLinkedCashInCategory(txType, txCategory)
                      ? 'Booking (Search Guest Name, Room # or TG-FD-...) *'
                      : isTelugu
                      ? 'బుకింగ్ రిఫరెన్స్ (ఐచ్ఛికం)'
                      : 'Booking Ref (Optional)'
                  }
                  onChange={(ref, matched) => {
                    setModalError(null);
                    setTxBookingRef(ref);
                    if (matched) {
                      setTxGuestName(matched.guest_name);
                      if (!txReason.trim()) {
                        const roomStr =
                          matched.assigned_room_number ||
                          (matched.assigned_room_numbers && matched.assigned_room_numbers[0]) ||
                          '';
                        const tag =
                          txCategory === 'front_desk_advance' ? 'Advance deposit' : 'Stay payment';
                        setTxReason(
                          `${tag}${roomStr ? ` - Room ${roomStr}` : ''} (${matched.guest_name})`
                        );
                      }
                    }
                  }}
                />
              )}

              <div>
                <label className="block font-bold text-[#241912] mb-1">
                  {isTelugu ? 'మొత్తం (₹)' : 'Amount (₹)'}
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  placeholder="Enter amount in ₹ (e.g. 1000)"
                  value={txAmount}
                  onChange={(e) => {
                    setModalError(null);
                    setTxAmount(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#EFE3D6] text-base font-mono font-bold text-[#241912] focus:outline-none focus:ring-2 focus:ring-[#D8AD56]/20 focus:border-[#D8AD56]"
                />
              </div>

              <div>
                <label className="block font-bold text-[#241912] mb-1">
                  {isTelugu ? 'కారణం / వివరణ' : 'Reason / Description'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={
                    isTelugu
                      ? 'ఉదా: రూమ్ 102 వాక్-ఇన్ అడ్వాన్స్ లేదా లాండ్రీ చెల్లింపు'
                      : txType === 'cash_in'
                      ? 'e.g. Room 102 advance deposit, balance stay settlement'
                      : 'e.g. Linen laundry batch payout, generator diesel 20L'
                  }
                  value={txReason}
                  onChange={(e) => {
                    setModalError(null);
                    setTxReason(e.target.value);
                  }}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EFE3D6] text-xs text-[#241912] focus:outline-none focus:ring-1 focus:ring-[#D8AD56]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-600 mb-1">
                  {isTelugu ? 'రసీదు / వోచర్ #' : 'Receipt # / Voucher (Optional)'}
                </label>
                <input
                  type="text"
                  maxLength={55}
                  placeholder="e.g. REC-9821"
                  value={txReceiptRef}
                  onChange={(e) => {
                    setModalError(null);
                    setTxReceiptRef(e.target.value);
                  }}
                  className="w-full px-3 py-1.5 rounded-xl border border-[#EFE3D6] text-xs font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={closeAddTxModal}
                  className="px-4 py-2 rounded-xl border border-[#EFE3D6] font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
                >
                  {isTelugu ? 'రద్దు' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-[#43001F] hover:bg-[#2E0015] text-white font-bold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Recording...' : isTelugu ? 'నమోదు చేయండి' : 'Record Transaction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PRINTABLE SLIP MODAL: Shift Handover Report */}
      {selectedShiftForPrint && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-[#EFE3D6] animate-scaleUp max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE3D6]">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-[#D8AD56]" />
                <h3 className="font-serif font-bold text-lg text-[#241912]">
                  Shift Handover Audit Slip
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedShiftForPrint(null)}
                className="text-gray-400 hover:text-gray-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Printable Receipt Card */}
            <div id="shift-print-area" className="p-5 bg-[#FAF7F2] rounded-2xl border border-[#EFE3D6] space-y-3 font-mono text-xs">
              <div className="text-center pb-2 border-b border-dashed border-stone-300">
                <h4 className="font-serif font-bold text-base text-[#241912] tracking-wider">
                  SRI TAYI GRAND
                </h4>
                <p className="text-[10px] text-stone-500 uppercase">
                  Reception Cash Drawer Reconciliation
                </p>
                <p className="text-[10px] text-stone-500">Kadiri, Andhra Pradesh</p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] pb-2 border-b border-dashed border-stone-300">
                <div>
                  <span className="text-stone-500 block">Shift Number:</span>
                  <span className="font-bold text-[#241912]">{selectedShiftForPrint.shift_number}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">Cashier:</span>
                  <span className="font-bold text-[#241912]">{selectedShiftForPrint.cashier_name}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">Opened:</span>
                  <span>{new Date(selectedShiftForPrint.opened_at).toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">Closed:</span>
                  <span>
                    {selectedShiftForPrint.closed_at
                      ? new Date(selectedShiftForPrint.closed_at).toLocaleString('en-IN')
                      : 'Active / In Progress'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 text-[11px] pb-2 border-b border-dashed border-stone-300">
                <div className="flex justify-between">
                  <span>Opening Float:</span>
                  <span className="font-bold">₹{selectedShiftForPrint.opening_float.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Total Cash Collected (+):</span>
                  <span>+₹{totalCashIn.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>Total Cash Outflows (-):</span>
                  <span>-₹{totalCashOut.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between font-bold text-[#241912] pt-1 border-t border-stone-200">
                  <span>Expected Drawer Cash:</span>
                  <span>₹{balance.toLocaleString('en-IN')}</span>
                </div>
                {selectedShiftForPrint.closing_cash_counted !== undefined && (
                  <div className="flex justify-between text-[#43001F] font-bold">
                    <span>Physical Cash Counted:</span>
                    <span>₹{selectedShiftForPrint.closing_cash_counted.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {selectedShiftForPrint.discrepancy !== undefined && (
                  <div className="flex justify-between font-bold">
                    <span>Audit Discrepancy:</span>
                    <span
                      className={
                        selectedShiftForPrint.discrepancy === 0
                          ? 'text-emerald-700'
                          : selectedShiftForPrint.discrepancy > 0
                          ? 'text-blue-700'
                          : 'text-rose-700'
                      }
                    >
                      {selectedShiftForPrint.discrepancy === 0
                        ? 'Balanced (₹0)'
                        : selectedShiftForPrint.discrepancy > 0
                        ? `+₹${selectedShiftForPrint.discrepancy} (Over)`
                        : `₹${selectedShiftForPrint.discrepancy} (Short)`}
                    </span>
                  </div>
                )}
              </div>

              {selectedShiftForPrint.notes && (
                <div className="text-[10px] text-stone-600 italic">
                  Remarks: {selectedShiftForPrint.notes}
                </div>
              )}

              <div className="pt-4 grid grid-cols-2 gap-4 text-center text-[10px] text-stone-500">
                <div className="border-t border-stone-400 pt-1">
                  Cashier Signature
                </div>
                <div className="border-t border-stone-400 pt-1">
                  Duty Manager Signature
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE3D6]">
              <button
                type="button"
                onClick={() => setSelectedShiftForPrint(null)}
                className="px-4 py-2 rounded-xl border border-[#EFE3D6] font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-5 py-2 rounded-xl bg-[#43001F] hover:bg-[#2E0015] text-white font-bold flex items-center gap-1.5 shadow-md cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#D8AD56]" />
                <span>Print Document</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
