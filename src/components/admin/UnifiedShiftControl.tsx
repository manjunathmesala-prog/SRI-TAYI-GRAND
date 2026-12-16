'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Wallet,
  Clock,
  UserCheck,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Lock,
  Unlock,
  Printer,
  Calculator,
  ShieldCheck,
  FileText,
  RefreshCw,
  X,
  ChevronDown,
  ChevronUp,
  Sparkles,
  LogOut,
  User,
  ShieldAlert,
} from 'lucide-react';
import { useRealtimeSync } from '@/lib/realtime-client';
import { useAdminLanguage } from '@/i18n/admin/AdminLanguageContext';
import { getAdminHeaders, authStorage } from '@/lib/auth-storage';
import { InlineModalError } from '@/components/admin/InlineModalError';
import { CashShift, CashTransaction, StaffAttendance } from '@/types';

interface DenominationCounts {
  c2000: number;
  c500: number;
  c200: number;
  c100: number;
  c50: number;
  c20: number;
  c10: number;
  c5: number;
  c2: number;
  c1: number;
  coins: number;
}

const EMPTY_DENOMINATIONS: DenominationCounts = {
  c2000: 0,
  c500: 0,
  c200: 0,
  c100: 0,
  c50: 0,
  c20: 0,
  c10: 0,
  c5: 0,
  c2: 0,
  c1: 0,
  coins: 0,
};

function createClientIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function calculateDenominationTotal(d: DenominationCounts): number {
  return (
    (Number(d.c2000) || 0) * 2000 +
    (Number(d.c500) || 0) * 500 +
    (Number(d.c200) || 0) * 200 +
    (Number(d.c100) || 0) * 100 +
    (Number(d.c50) || 0) * 50 +
    (Number(d.c20) || 0) * 20 +
    (Number(d.c10) || 0) * 10 +
    (Number(d.c5) || 0) * 5 +
    (Number(d.c2) || 0) * 2 +
    (Number(d.c1) || 0) * 1 +
    (Number(d.coins) || 0) * 1
  );
}

export function UnifiedShiftControl({
  compact = false,
  onShiftStateChange,
}: {
  compact?: boolean;
  onShiftStateChange?: () => void;
}) {
  const { t, formatCurrency, isTelugu } = useAdminLanguage();

  // State
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [hasActiveShift, setHasActiveShift] = useState(false);
  const [activeShift, setActiveShift] = useState<CashShift | null>(null);
  const [activeAttendance, setActiveAttendance] = useState<StaffAttendance | null>(null);
  const [currentBalance, setCurrentBalance] = useState<number>(0);
  const [openingFloat, setOpeningFloat] = useState<number>(0);
  const [totalCashIn, setTotalCashIn] = useState<number>(0);
  const [totalCashOut, setTotalCashOut] = useState<number>(0);
  const [expectedClosingCash, setExpectedClosingCash] = useState<number>(0);
  const [recentTransactions, setRecentTransactions] = useState<CashTransaction[]>([]);
  const [eligibleManagers, setEligibleManagers] = useState<Array<{ id: string; full_name: string; email: string; role: string }>>([]);

  // Modals
  const [isStartModalOpen, setIsStartModalOpen] = useState(false);
  const [isEndModalOpen, setIsEndModalOpen] = useState(false);
  const [isHandoverReceiptOpen, setIsHandoverReceiptOpen] = useState(false);
  const [isEmergencyModalOpen, setIsEmergencyModalOpen] = useState(false);
  const [isCorrectionModalOpen, setIsCorrectionModalOpen] = useState(false);
  const [lastClosedReport, setLastClosedReport] = useState<any>(null);

  // Form states - Start Shift (dynamic zero-initialized; never hardcoded)
  const [selectedManagerId, setSelectedManagerId] = useState('');
  const [shiftType, setShiftType] = useState<'morning' | 'evening' | 'night' | 'general'>('morning');
  const [startNotes, setStartNotes] = useState('');
  const [startDenominations, setStartDenominations] = useState<DenominationCounts>({ ...EMPTY_DENOMINATIONS });
  const [startConfirmed, setStartConfirmed] = useState(false);
  const [startIdempotencyKey, setStartIdempotencyKey] = useState(() => createClientIdempotencyKey('start-shift'));

  // Form states - End Shift
  const [endDenominations, setEndDenominations] = useState<DenominationCounts>({ ...EMPTY_DENOMINATIONS });
  const [handoverNotes, setHandoverNotes] = useState('');
  const [discrepancyReason, setDiscrepancyReason] = useState('');
  const [endConfirmed, setEndConfirmed] = useState(false);
  const [endIdempotencyKey, setEndIdempotencyKey] = useState(() => createClientIdempotencyKey('end-shift'));

  // Form states - Super Admin Emergency Handover & Shift Correction
  const [emergencyDenominations, setEmergencyDenominations] = useState<DenominationCounts>({ ...EMPTY_DENOMINATIONS });
  const [emergencyReason, setEmergencyReason] = useState('');
  const [incomingManagerId, setIncomingManagerId] = useState('');
  const [emergencyConfirmed, setEmergencyConfirmed] = useState(false);
  const [correctionType, setCorrectionType] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [correctionAmount, setCorrectionAmount] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionIdempotencyKey, setCorrectionIdempotencyKey] = useState(() => createClientIdempotencyKey('corr'));

  // Notification feedback
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    setIsSuperAdmin((authStorage.getRole() || '').toLowerCase() === 'super admin');
  }, []);

  const openStartShiftModal = useCallback(() => {
    setModalError(null);
    setStartDenominations({ ...EMPTY_DENOMINATIONS });
    setStartNotes('');
    setStartConfirmed(false);
    setStartIdempotencyKey(createClientIdempotencyKey('start-shift'));
    setIsStartModalOpen(true);
  }, []);

  const openEndShiftModal = useCallback(() => {
    setModalError(null);
    setEndDenominations({ ...EMPTY_DENOMINATIONS });
    setHandoverNotes('');
    setDiscrepancyReason('');
    setEndConfirmed(false);
    setEndIdempotencyKey(createClientIdempotencyKey('end-shift'));
    setIsEndModalOpen(true);
  }, []);

  const openEmergencyModal = useCallback(() => {
    setModalError(null);
    setEmergencyDenominations({ ...EMPTY_DENOMINATIONS });
    setEmergencyReason('');
    setIncomingManagerId('');
    setEmergencyConfirmed(false);
    setIsEmergencyModalOpen(true);
  }, []);

  const openCorrectionModal = useCallback(() => {
    setModalError(null);
    setCorrectionType('cash_in');
    setCorrectionAmount('');
    setCorrectionReason('');
    setCorrectionIdempotencyKey(createClientIdempotencyKey('corr'));
    setIsCorrectionModalOpen(true);
  }, []);

  const showNotification = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  }, []);

  // Fetch Authoritative State
  const fetchShiftState = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/admin/shifts/unified', {
        headers: getAdminHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setHasActiveShift(data.hasActiveShift);
          setActiveShift(data.activeShift);
          setActiveAttendance(data.activeAttendance);
          setCurrentBalance(data.balance || 0);
          setOpeningFloat(data.openingFloat || 0);
          setTotalCashIn(data.totalCashIn || 0);
          setTotalCashOut(data.totalCashOut || 0);
          setExpectedClosingCash(data.expectedClosingCash || 0);
          setRecentTransactions(Array.isArray(data.recentTransactions) ? data.recentTransactions : []);
          setEligibleManagers(data.eligibleManagers || []);

          if (data.eligibleManagers && data.eligibleManagers.length > 0) {
            const roleLower = (authStorage.getRole() || '').toLowerCase();
            const isAdminUser = roleLower === 'super admin';
            setSelectedManagerId((prev) => {
              const userEmail = (authStorage.getUserEmail() || '').toLowerCase();
              const userName = (authStorage.getUserName() || '').toLowerCase();
              const loggedInMatch = data.eligibleManagers.find(
                (m: any) =>
                  (userEmail && m.email.toLowerCase() === userEmail) ||
                  (userName && m.full_name.toLowerCase().includes(userName))
              );
              // Hotel Managers always lock to their own profile; Super Admin can choose
              if (!isAdminUser && loggedInMatch) return loggedInMatch.id;
              if (prev && data.eligibleManagers.some((m: any) => m.id === prev)) return prev;
              if (data.activeAttendance?.staff_id) {
                const activeMatch = data.eligibleManagers.find((m: any) => m.id === data.activeAttendance.staff_id);
                if (activeMatch) return activeMatch.id;
              }
              return loggedInMatch?.id || data.eligibleManagers[0].id;
            });
          }
        }
      }
    } catch (err: any) {
      console.warn('[SHIFT STATE SYNC WARN]', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchShiftState();
  }, [fetchShiftState]);

  // Realtime synchronization listener
  useRealtimeSync({
    onEvent: (event) => {
      if (
        event.eventType === 'cash_shift_opened' ||
        event.eventType === 'cash_shift_closed' ||
        event.eventType === 'manager_clocked_in' ||
        event.eventType === 'manager_clocked_out' ||
        event.eventType === 'attendance_recorded' ||
        event.eventType === 'cash_transaction_created' ||
        event.eventType === 'shift_lifecycle_changed'
      ) {
        fetchShiftState();
        if (onShiftStateChange) onShiftStateChange();
      }
    },
  });

  // Calculate live denomination totals
  const calculatedStartFloat = useMemo(() => calculateDenominationTotal(startDenominations), [startDenominations]);
  const calculatedClosingCash = useMemo(() => calculateDenominationTotal(endDenominations), [endDenominations]);
  const calculatedEmergencyCash = useMemo(() => calculateDenominationTotal(emergencyDenominations), [emergencyDenominations]);
  const liveDiscrepancy = useMemo(() => calculatedClosingCash - expectedClosingCash, [calculatedClosingCash, expectedClosingCash]);
  const emergencyDiscrepancy = useMemo(() => calculatedEmergencyCash - expectedClosingCash, [calculatedEmergencyCash, expectedClosingCash]);

  // Handle Start Shift Submit
  const handleStartShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!selectedManagerId) {
      setModalError('Please select the Duty Manager on shift.');
      return;
    }
    if (!startConfirmed) {
      setModalError('Please physically verify and confirm the cash drawer float.');
      return;
    }

    const mgr = eligibleManagers.find((m) => m.id === selectedManagerId);

    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/shifts/unified', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'start_shift',
          managerId: selectedManagerId,
          managerName: mgr?.full_name || 'Duty Manager',
          openingFloat: calculatedStartFloat,
          openingDenominations: startDenominations,
          shiftType,
          notes: startNotes,
          physicalConfirmed: startConfirmed,
          idempotencyKey: startIdempotencyKey,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to start unified shift.');
      }

      showNotification('success', data.message || 'Shift started successfully!');
      setModalError(null);
      setIsStartModalOpen(false);
      setStartNotes('');
      setStartConfirmed(false);
      setStartDenominations({ ...EMPTY_DENOMINATIONS });
      setStartIdempotencyKey(createClientIdempotencyKey('start-shift'));
      await fetchShiftState();
      if (onShiftStateChange) onShiftStateChange();
    } catch (err: any) {
      setModalError(err?.message || 'Error executing Start Shift.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle End Shift Submit
  const handleEndShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!activeShift) {
      setModalError('No active cash shift found to end.');
      return;
    }
    if (!endConfirmed) {
      setModalError('Please confirm that the counted cash matches your physical denomination count.');
      return;
    }
    if (liveDiscrepancy !== 0 && !discrepancyReason.trim()) {
      setModalError('A written explanation is required for any non-zero cash discrepancy.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/shifts/unified', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'end_shift',
          shiftId: activeShift.id,
          closingCashCounted: calculatedClosingCash,
          closingDenominations: endDenominations,
          handoverNotes,
          discrepancyReason,
          physicalConfirmed: endConfirmed,
          idempotencyKey: endIdempotencyKey,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to end unified shift.');
      }

      showNotification('success', data.message || 'Shift ended and reconciled successfully!');
      setLastClosedReport({
        shift: data.shift,
        attendance: data.attendance,
        financials: data.financials,
        closingDenominations: endDenominations,
        handoverNotes,
        discrepancyReason,
      });

      setModalError(null);
      setIsEndModalOpen(false);
      setIsHandoverReceiptOpen(true);
      setHandoverNotes('');
      setDiscrepancyReason('');
      setEndConfirmed(false);
      setEndDenominations({ ...EMPTY_DENOMINATIONS });
      setEndIdempotencyKey(createClientIdempotencyKey('end-shift'));
      await fetchShiftState();
      if (onShiftStateChange) onShiftStateChange();
    } catch (err: any) {
      setModalError(err?.message || 'Error executing End Shift.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Super Admin Emergency Handover
  const handleEmergencyHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!isSuperAdmin || !activeShift) return;
    if (!emergencyReason.trim()) {
      setModalError('Emergency handover reason is mandatory.');
      return;
    }
    if (!emergencyConfirmed) {
      setModalError('Please confirm Super Admin emergency handover audit verification.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/shifts/unified', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'emergency_handover',
          shiftId: activeShift.id,
          closingCashCounted: calculatedEmergencyCash,
          closingDenominations: emergencyDenominations,
          emergencyReason: emergencyReason.trim(),
          incomingManagerId: incomingManagerId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Emergency handover failed.');
      }

      showNotification('success', data.message || 'Emergency handover executed!');
      setModalError(null);
      setIsEmergencyModalOpen(false);
      setLastClosedReport({
        shift: data.shift,
        attendance: data.attendance,
        financials: data.financials,
        closingDenominations: emergencyDenominations,
        handoverNotes: `SUPER ADMIN EMERGENCY HANDOVER: ${emergencyReason.trim()}`,
        discrepancyReason: emergencyDiscrepancy !== 0 ? emergencyReason.trim() : '',
      });
      setIsHandoverReceiptOpen(true);
      await fetchShiftState();
      if (onShiftStateChange) onShiftStateChange();
    } catch (err: any) {
      setModalError(err?.message || 'Error during emergency handover.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Super Admin Audited Shift Drawer Adjustment
  const handleShiftCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!isSuperAdmin || !activeShift) return;
    const amt = Number(correctionAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setModalError('Adjustment amount must be greater than ₹0.');
      return;
    }
    if (!correctionReason.trim()) {
      setModalError('Written audit reason is required for Super Admin drawer adjustment.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/shifts/unified', {
        method: 'POST',
        headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'authorize_correction',
          shiftId: activeShift.id,
          adjustmentType: correctionType,
          amount: amt,
          reason: correctionReason.trim(),
          idempotencyKey: correctionIdempotencyKey,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to record shift drawer adjustment.');
      }
      showNotification('success', data.message || 'Audit adjustment recorded.');
      setModalError(null);
      setIsCorrectionModalOpen(false);
      setCorrectionAmount('');
      setCorrectionReason('');
      setCorrectionIdempotencyKey(createClientIdempotencyKey('corr'));
      await fetchShiftState();
      if (onShiftStateChange) onShiftStateChange();
    } catch (err: any) {
      setModalError(err?.message || 'Error applying drawer adjustment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={compact ? 'w-auto shrink-0' : 'w-full'}>
      {/* Feedback Toast */}
      {feedback && (
        <div
          className={`fixed top-16 sm:top-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-[100] flex items-center gap-2 px-4 py-3 rounded-xl border shadow-lg transition-all animate-in fade-in slide-in-from-top-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-900/90 border-emerald-500/40 text-emerald-100'
              : 'bg-rose-900/90 border-rose-500/40 text-rose-100'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          )}
          <span className="text-xs sm:text-sm font-medium">{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-2 hover:opacity-75 cursor-pointer text-white/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Bar Display */}
      {compact ? (
        // Compact View (for Header or Toolbar)
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {hasActiveShift && activeShift ? (
            <div className="flex items-center gap-1.5 sm:gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-2 sm:px-2.5 py-1 text-xs shrink-0 whitespace-nowrap shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              <span className="font-semibold text-emerald-900 truncate max-w-[80px] sm:max-w-[120px]">{activeShift.cashier_name}</span>
              <span className="text-emerald-700 font-mono hidden md:inline">({formatCurrency(currentBalance)})</span>
              <button
                type="button"
                onClick={openEndShiftModal}
                className="ml-0.5 sm:ml-1 px-1.5 sm:px-2 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] sm:text-[11px] font-medium transition-all shadow-xs cursor-pointer shrink-0"
              >
                End
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openStartShiftModal}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Unlock className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Start Shift</span>
              <span className="sm:hidden">Shift</span>
            </button>
          )}
        </div>
      ) : (
        // Full Hero Banner View (For Executive Dashboard & Cashbook)
        <div className="w-full bg-[#FAF8F5] border border-[#E6D9C5] rounded-2xl p-4 sm:p-5 shadow-xs mb-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Left: Operational Status */}
            <div className="flex items-start sm:items-center gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border transition-all ${
                  hasActiveShift
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-700'
                }`}
              >
                {hasActiveShift ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm sm:text-base font-serif font-bold text-[#2A1D13]">
                    {hasActiveShift
                      ? `Active Shift: ${activeShift?.cashier_name}`
                      : 'Front Desk Cash Drawer & Duty Manager Session Closed'}
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide border ${
                      hasActiveShift
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        hasActiveShift ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                      }`}
                    />
                    {hasActiveShift ? 'DRAWER OPEN' : 'DRAWER LOCKED'}
                  </span>
                </div>
                <p className="text-xs text-[#786A5B] mt-0.5 font-medium">
                  {hasActiveShift && activeShift
                    ? `Shift #${activeShift.shift_number} opened at ${new Date(activeShift.opened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} with float ${formatCurrency(activeShift.opening_float)}.`
                    : 'A duty manager must count the physical cash drawer and start a unified shift to begin operations.'}
                </p>
              </div>
            </div>

            {/* Middle: Live Financial Telemetry (If active) */}
            {hasActiveShift && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 bg-white border border-[#E6D9C5] rounded-xl p-2.5 text-xs font-mono">
                <div>
                  <span className="block text-[10px] text-[#786A5B] font-sans uppercase">Opening Float</span>
                  <span className="font-bold text-[#2A1D13]">{formatCurrency(openingFloat)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-emerald-600 font-sans uppercase">Cash In</span>
                  <span className="font-bold text-emerald-700">+{formatCurrency(totalCashIn)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-rose-600 font-sans uppercase">Cash Out</span>
                  <span className="font-bold text-rose-700">-{formatCurrency(totalCashOut)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-[#8D672F] font-sans uppercase">Drawer Expected</span>
                  <span className="font-bold text-[#8D672F]">{formatCurrency(expectedClosingCash)}</span>
                </div>
              </div>
            )}

            {/* Right: Primary Action Button */}
            <div className="flex flex-wrap items-center gap-2 self-end lg:self-center shrink-0">
              {hasActiveShift ? (
                <>
                  {isSuperAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={openCorrectionModal}
                        className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold shadow-2xs active:scale-95 transition-all cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Adjust</span>
                      </button>
                      <button
                        type="button"
                        onClick={openEmergencyModal}
                        className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#2A1D13] hover:bg-[#3D2B1D] text-amber-300 text-xs font-semibold shadow-xs active:scale-95 transition-all cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Emergency Handover</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={openEndShiftModal}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs sm:text-sm font-semibold shadow-xs active:scale-95 transition-all cursor-pointer"
                  >
                    <Lock className="w-4 h-4" />
                    <span>End Shift & Reconcile</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={openStartShiftModal}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2A1D13] hover:bg-[#3D2B1D] text-[#EAD8B8] text-xs sm:text-sm font-semibold shadow-xs active:scale-95 transition-all cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>Start Manager Shift</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: START SHIFT & OPEN CASH DRAWER */}
      {isStartModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-[#FAF8F5] border border-[#E6D9C5] rounded-2xl max-w-xl w-full p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 max-h-[90dvh] overflow-y-auto my-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#E6D9C5]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#2A1D13] text-[#EAD8B8] flex items-center justify-center">
                  <Sparkles className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-serif font-bold text-[#2A1D13]">
                    Start Manager Shift & Open Drawer
                  </h3>
                  <p className="text-xs text-[#786A5B]">Sri Tayi Grand Hotel Management System</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsStartModalOpen(false)}
                className="p-1 rounded-lg text-[#786A5B] hover:bg-[#E6D9C5]/50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleStartShift} noValidate className="mt-4 space-y-4">
              <InlineModalError message={modalError} onDismiss={() => setModalError(null)} />
              {activeAttendance && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    activeAttendance.staff_id === selectedManagerId
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    {activeAttendance.staff_id === selectedManagerId ? (
                      <span>
                        <strong>{activeAttendance.staff_name}</strong> is already clocked in since{' '}
                        {activeAttendance.clock_in
                          ? new Date(activeAttendance.clock_in).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                          : '—'}
                        . Starting this shift will link to your active attendance session and open the cash drawer.
                      </span>
                    ) : (
                      <span>
                        <strong>{activeAttendance.staff_name}</strong> is currently clocked in on duty ({activeAttendance.date}). They must clock out before another manager can start a shift.
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Step 1: Manager Selection & Shift Type */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                    Duty Manager <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedManagerId}
                    onChange={(e) => setSelectedManagerId(e.target.value)}
                    disabled={!isSuperAdmin}
                    required
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] text-[#2A1D13] font-medium focus:ring-1 focus:ring-[#8D672F] outline-none disabled:bg-[#F3ECE1] disabled:cursor-not-allowed"
                  >
                    {eligibleManagers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name} ({m.role})
                      </option>
                    ))}
                  </select>
                  {!isSuperAdmin && (
                    <p className="text-[10px] text-[#786A5B] mt-1">Locked to your authenticated Duty Manager identity.</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                    Operating Shift <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={shiftType}
                    onChange={(e) => setShiftType(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] text-[#2A1D13] font-medium focus:ring-1 focus:ring-[#8D672F] outline-none"
                  >
                    <option value="morning">Morning Shift (06:00 - 14:00)</option>
                    <option value="evening">Evening Shift (14:00 - 22:00)</option>
                    <option value="night">Night Shift (22:00 - 06:00)</option>
                    <option value="general">General Duty (Flexible)</option>
                  </select>
                </div>
              </div>

              {/* Step 2: Physical Denomination Breakdown */}
              <div className="border border-[#E6D9C5] rounded-xl p-3.5 bg-white">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-[#8D672F]" />
                    <span className="text-xs font-bold text-[#2A1D13] uppercase tracking-wide">
                      Physical Cash Denomination Count
                    </span>
                  </div>
                  <span className="text-xs font-mono font-bold text-[#8D672F]">
                    Total: {formatCurrency(calculatedStartFloat)}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹500 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c500}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c500: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹200 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c200}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c200: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹100 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c100}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c100: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹50 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c50}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c50: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹20 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c20}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c20: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹10 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c10}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c10: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹5 / ₹2 / ₹1 Coins</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.coins}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, coins: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹2000 (Rare)</label>
                    <input
                      type="number"
                      min="0"
                      value={startDenominations.c2000}
                      onChange={(e) =>
                        setStartDenominations({ ...startDenominations, c2000: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                </div>
              </div>

              {/* Step 3: Opening Remarks */}
              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                  Opening Remarks / Handover Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={startNotes}
                  onChange={(e) => setStartNotes(e.target.value)}
                  placeholder="e.g. Received float from previous shift. Drawer locked and verified."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] text-[#2A1D13] placeholder-[#786A5B]/60 outline-none"
                />
              </div>

              {/* Step 4: Physical Count Confirmation Checkbox */}
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
                <input
                  type="checkbox"
                  id="confirmPhysicalCount"
                  checked={startConfirmed}
                  onChange={(e) => setStartConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-[#E6D9C5] text-[#8D672F] focus:ring-[#8D672F] cursor-pointer"
                />
                <label htmlFor="confirmPhysicalCount" className="text-xs text-[#2A1D13] font-medium cursor-pointer">
                  I confirm that I have physically counted the Indian Rupee cash notes and coins in the reception drawer,
                  totaling <span className="font-bold text-[#8D672F]">{formatCurrency(calculatedStartFloat)}</span>.
                </label>
              </div>

              {/* Submit Button */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6D9C5]">
                <button
                  type="button"
                  onClick={() => setIsStartModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[#786A5B] hover:bg-[#E6D9C5]/40 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    !startConfirmed ||
                    calculatedStartFloat < 0 ||
                    Boolean(activeAttendance && activeAttendance.staff_id !== selectedManagerId)
                  }
                  className="flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#EAD8B8] bg-[#2A1D13] hover:bg-[#3D2B1D] disabled:opacity-50 rounded-xl shadow-xs transition-all cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Committing Atomic Shift...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Clock In & Open Drawer</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: END SHIFT & RECONCILE CASH DRAWER */}
      {isEndModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-[#FAF8F5] border border-[#E6D9C5] rounded-2xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 max-h-[90dvh] overflow-y-auto my-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#E6D9C5]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-700 text-white flex items-center justify-center">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-serif font-bold text-[#2A1D13]">
                    End Shift, Reconcile Drawer & Clock Out
                  </h3>
                  <p className="text-xs text-[#786A5B]">
                    Duty Manager: <span className="font-semibold">{activeShift?.cashier_name}</span> | Shift #
                    {activeShift?.shift_number}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEndModalOpen(false)}
                className="p-1 rounded-lg text-[#786A5B] hover:bg-[#E6D9C5]/50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEndShift} noValidate className="mt-4 space-y-4">
              <InlineModalError message={modalError} onDismiss={() => setModalError(null)} />
              {/* Step 1: Live Financial Ledger Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3.5 rounded-xl bg-white border border-[#E6D9C5] text-xs font-mono">
                <div>
                  <span className="block text-[10px] text-[#786A5B] font-sans uppercase">Opening Float</span>
                  <span className="font-bold text-[#2A1D13]">{formatCurrency(openingFloat)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-emerald-600 font-sans uppercase">+ Cash In</span>
                  <span className="font-bold text-emerald-700">+{formatCurrency(totalCashIn)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-rose-600 font-sans uppercase">- Cash Out</span>
                  <span className="font-bold text-rose-700">-{formatCurrency(totalCashOut)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-[#8D672F] font-sans uppercase">= Expected Drawer</span>
                  <span className="font-bold text-[#8D672F] text-sm">{formatCurrency(expectedClosingCash)}</span>
                </div>
              </div>

              {recentTransactions.length > 0 && (
                <div className="border border-[#E6D9C5] rounded-xl p-3 bg-white">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-bold text-[#2A1D13] uppercase tracking-wide">
                      Shift Cash Drawer Ledger ({recentTransactions.length} entries)
                    </span>
                    <span className="text-[10px] text-[#786A5B]">Cash-only movements</span>
                  </div>
                  <div className="max-h-28 overflow-y-auto divide-y divide-[#F0E8DA] text-[11px]">
                    {recentTransactions.slice(0, 8).map((tx) => (
                      <div key={tx.id} className="py-1 flex items-center justify-between gap-2">
                        <span className="truncate text-[#2A1D13]">{tx.reason}</span>
                        <span
                          className={`font-mono font-semibold shrink-0 ${
                            tx.type === 'cash_in' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {tx.type === 'cash_in' ? '+' : '-'}
                          {formatCurrency(tx.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Step 2: Physical Denomination Count Form */}
              <div className="border border-[#E6D9C5] rounded-xl p-3.5 bg-white">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-[#8D672F]" />
                    <span className="text-xs font-bold text-[#2A1D13] uppercase tracking-wide">
                      Counted Physical Closing Cash
                    </span>
                  </div>
                  <span className="text-xs font-mono font-bold text-[#2A1D13]">
                    Counted: {formatCurrency(calculatedClosingCash)}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹500 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c500}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c500: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹200 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c200}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c200: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹100 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c100}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c100: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹50 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c50}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c50: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹20 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c20}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c20: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹10 Notes</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c10}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c10: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹5 / ₹2 / ₹1 Coins</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.coins}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, coins: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#786A5B] font-mono">₹2000 (Rare)</label>
                    <input
                      type="number"
                      min="0"
                      value={endDenominations.c2000}
                      onChange={(e) =>
                        setEndDenominations({ ...endDenominations, c2000: Math.max(0, parseInt(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                    />
                  </div>
                </div>
              </div>

              {/* Step 3: Reconciliation & Discrepancy Indicator */}
              <div
                className={`p-3.5 rounded-xl border flex items-center justify-between text-xs ${
                  liveDiscrepancy === 0
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : liveDiscrepancy < 0
                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                <div className="flex items-center gap-2">
                  {liveDiscrepancy === 0 ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-rose-600" />
                  )}
                  <div>
                    <span className="font-bold block">
                      {liveDiscrepancy === 0
                        ? 'Drawer Perfectly Reconciled'
                        : liveDiscrepancy < 0
                        ? `Cash Shortage Detected: ${formatCurrency(Math.abs(liveDiscrepancy))}`
                        : `Cash Excess Detected: ${formatCurrency(liveDiscrepancy)}`}
                    </span>
                    <span className="text-[11px] opacity-80">
                      Expected: {formatCurrency(expectedClosingCash)} | Counted: {formatCurrency(calculatedClosingCash)}
                    </span>
                  </div>
                </div>
                <span className="text-sm font-mono font-bold">
                  {liveDiscrepancy > 0 ? `+${formatCurrency(liveDiscrepancy)}` : formatCurrency(liveDiscrepancy)}
                </span>
              </div>

              {/* Discrepancy Explanation Field (Mandatory if discrepancy != 0) */}
              {liveDiscrepancy !== 0 && (
                <div>
                  <label className="block text-xs font-semibold text-rose-800 mb-1">
                    Discrepancy Explanation <span className="text-rose-600">* (Mandatory for audit trail)</span>
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={discrepancyReason}
                    onChange={(e) => setDiscrepancyReason(e.target.value)}
                    placeholder="Provide specific reason for cash difference (e.g., guest change discrepancy, petty cash voucher pending receipt, etc.)"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-rose-300 text-[#2A1D13] focus:ring-1 focus:ring-rose-500 outline-none"
                  />
                </div>
              )}

              {/* Handover Remarks */}
              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                  Handover Remarks for Next Shift
                </label>
                <textarea
                  rows={2}
                  value={handoverNotes}
                  onChange={(e) => setHandoverNotes(e.target.value)}
                  placeholder="Notes for next duty manager (e.g., Room 106 requested early wake-up call, keycard issued, laundry pending)."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] text-[#2A1D13] placeholder-[#786A5B]/60 outline-none"
                />
              </div>

              {/* Confirmation Checkbox */}
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FAF8F5] border border-[#E6D9C5]">
                <input
                  type="checkbox"
                  id="confirmEndShift"
                  checked={endConfirmed}
                  onChange={(e) => setEndConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-[#E6D9C5] text-[#8D672F] focus:ring-[#8D672F] cursor-pointer"
                />
                <label htmlFor="confirmEndShift" className="text-xs text-[#2A1D13] font-medium cursor-pointer">
                  I confirm that I have physically counted the reception drawer, reconciled all transactions, and am
                  ready to lock the cash drawer and clock out of duty.
                </label>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6D9C5]">
                <button
                  type="button"
                  onClick={() => setIsEndModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[#786A5B] hover:bg-[#E6D9C5]/40 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !endConfirmed || (liveDiscrepancy !== 0 && !discrepancyReason.trim())}
                  className="flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-xl shadow-xs transition-all cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Reconciling & Closing...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Close Shift & Clock Out</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: SHIFT HANDOVER THERMAL RECEIPT SLIP */}
      {isHandoverReceiptOpen && lastClosedReport && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white border border-[#E6D9C5] rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6D9C5]">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#8D672F]" />
                <h4 className="text-sm font-serif font-bold text-[#2A1D13]">Shift Handover Slip</h4>
              </div>
              <button
                type="button"
                onClick={() => setIsHandoverReceiptOpen(false)}
                className="p-1 rounded text-[#786A5B] hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Thermal Print Area */}
            <div id="shift-thermal-receipt" className="font-mono text-[11px] space-y-2 py-4 text-[#2A1D13]">
              <div className="text-center border-b pb-2">
                <p className="font-bold text-xs uppercase tracking-wider">SRI TAYI GRAND</p>
                <p className="text-[10px] text-gray-500">Kadiri, Anantapur District, AP</p>
                <p className="font-bold mt-1 text-[11px]">SHIFT CLOSING & HANDOVER SLIP</p>
                <p className="text-[10px] text-gray-500">Shift #{lastClosedReport.shift.shift_number}</p>
              </div>

              <div className="grid grid-cols-2 gap-1 py-1 border-b">
                <span>Duty Manager:</span>
                <span className="font-bold text-right">{lastClosedReport.shift.cashier_name}</span>
                <span>Opened:</span>
                <span className="text-right">{new Date(lastClosedReport.shift.opened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <span>Closed:</span>
                <span className="text-right">{new Date(lastClosedReport.shift.closed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <span>Duration:</span>
                <span className="text-right">{lastClosedReport.financials.workHours || 0} hrs</span>
              </div>

              <div className="space-y-1 py-1 border-b">
                <div className="flex justify-between">
                  <span>Opening Float:</span>
                  <span>{formatCurrency(lastClosedReport.financials.openingFloat)}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Total Cash In:</span>
                  <span>+{formatCurrency(lastClosedReport.financials.totalCashIn)}</span>
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>Total Cash Out:</span>
                  <span>-{formatCurrency(lastClosedReport.financials.totalCashOut)}</span>
                </div>
                <div className="flex justify-between font-bold pt-1 border-t">
                  <span>Expected Cash:</span>
                  <span>{formatCurrency(lastClosedReport.financials.expectedClosingCash)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>Counted Cash:</span>
                  <span>{formatCurrency(lastClosedReport.financials.closingCashCounted)}</span>
                </div>
                <div
                  className={`flex justify-between font-bold ${
                    lastClosedReport.financials.discrepancy === 0
                      ? 'text-emerald-700'
                      : lastClosedReport.financials.discrepancy < 0
                      ? 'text-rose-700'
                      : 'text-amber-700'
                  }`}
                >
                  <span>Discrepancy:</span>
                  <span>
                    {lastClosedReport.financials.discrepancy > 0
                      ? `+${formatCurrency(lastClosedReport.financials.discrepancy)}`
                      : formatCurrency(lastClosedReport.financials.discrepancy)}
                  </span>
                </div>
              </div>

              {lastClosedReport.discrepancyReason && (
                <div className="py-1 border-b text-[10px]">
                  <span className="font-bold">Discrepancy Note:</span>
                  <p className="text-gray-700 mt-0.5">{lastClosedReport.discrepancyReason}</p>
                </div>
              )}

              {lastClosedReport.handoverNotes && (
                <div className="py-1 border-b text-[10px]">
                  <span className="font-bold">Handover Remarks:</span>
                  <p className="text-gray-700 mt-0.5">{lastClosedReport.handoverNotes}</p>
                </div>
              )}

              <div className="pt-4 flex justify-between text-[10px] text-gray-500">
                <span>Manager Signature</span>
                <span>Auditor / Admin</span>
              </div>
            </div>

            {/* Print and Close Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-[#E6D9C5]">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6D9C5] text-xs font-semibold text-[#2A1D13] hover:bg-slate-100 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Thermal Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => setIsHandoverReceiptOpen(false)}
                className="px-4 py-1.5 rounded-xl bg-[#2A1D13] text-[#EAD8B8] text-xs font-semibold hover:bg-[#3D2B1D] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: SUPER ADMIN EMERGENCY HANDOVER */}
      {isEmergencyModalOpen && isSuperAdmin && activeShift && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-[#FAF8F5] border border-amber-300 rounded-2xl max-w-xl w-full p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6D9C5]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#2A1D13] text-amber-300 flex items-center justify-center">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-serif font-bold text-[#2A1D13]">
                    Super Admin Emergency Handover
                  </h3>
                  <p className="text-xs text-[#786A5B]">
                    Force-close Shift #{activeShift.shift_number} ({activeShift.cashier_name}) with full audit log
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEmergencyModalOpen(false)}
                className="p-1 rounded-lg text-[#786A5B] hover:bg-[#E6D9C5]/50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEmergencyHandover} noValidate className="mt-4 space-y-4">
              <InlineModalError message={modalError} onDismiss={() => setModalError(null)} />
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950">
                Expected closing cash in drawer: <strong className="font-mono">{formatCurrency(expectedClosingCash)}</strong>.
                Live discrepancy based on counted cash:{' '}
                <strong className={`font-mono ${emergencyDiscrepancy === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {emergencyDiscrepancy > 0 ? `+${formatCurrency(emergencyDiscrepancy)}` : formatCurrency(emergencyDiscrepancy)}
                </strong>
              </div>

              <div className="border border-[#E6D9C5] rounded-xl p-3.5 bg-white">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-[#2A1D13] uppercase tracking-wide">
                    Verified Closing Cash Count
                  </span>
                  <span className="text-xs font-mono font-bold text-[#8D672F]">
                    Total: {formatCurrency(calculatedEmergencyCash)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {(
                    [
                      ['c500', '₹500 Notes'],
                      ['c200', '₹200 Notes'],
                      ['c100', '₹100 Notes'],
                      ['c50', '₹50 Notes'],
                      ['c20', '₹20 Notes'],
                      ['c10', '₹10 Notes'],
                      ['coins', '₹5/₹2/₹1 Coins'],
                      ['c2000', '₹2000 Notes'],
                    ] as Array<[keyof DenominationCounts, string]>
                  ).map(([key, label]) => (
                    <div key={key}>
                      <label className="block text-[10px] text-[#786A5B] font-mono">{label}</label>
                      <input
                        type="number"
                        min="0"
                        value={emergencyDenominations[key]}
                        onChange={(e) =>
                          setEmergencyDenominations({
                            ...emergencyDenominations,
                            [key]: Math.max(0, parseInt(e.target.value, 10) || 0),
                          })
                        }
                        className="w-full px-2 py-1 border border-[#E6D9C5] rounded-lg text-center font-mono font-bold"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                  Incoming Replacement Manager (Optional)
                </label>
                <select
                  value={incomingManagerId}
                  onChange={(e) => setIncomingManagerId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] text-[#2A1D13] font-medium outline-none"
                >
                  <option value="">Leave drawer closed until next manager starts shift</option>
                  {eligibleManagers
                    .filter((m) => m.id !== activeShift.cashier_id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name} ({m.role})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                  Mandatory Emergency Audit Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={emergencyReason}
                  onChange={(e) => setEmergencyReason(e.target.value)}
                  placeholder="e.g., Duty manager departed unexpectedly for medical emergency; drawer verified by Super Admin."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-amber-300 text-[#2A1D13] outline-none"
                />
              </div>

              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FAF8F5] border border-[#E6D9C5]">
                <input
                  type="checkbox"
                  id="confirmEmergencyHandover"
                  checked={emergencyConfirmed}
                  onChange={(e) => setEmergencyConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-[#E6D9C5] text-[#8D672F] cursor-pointer"
                />
                <label htmlFor="confirmEmergencyHandover" className="text-xs text-[#2A1D13] font-medium cursor-pointer">
                  I authorize this Super Admin emergency handover, drawer closure, and manager clock-out.
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6D9C5]">
                <button
                  type="button"
                  onClick={() => setIsEmergencyModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[#786A5B] hover:bg-[#E6D9C5]/40 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !emergencyConfirmed || !emergencyReason.trim()}
                  className="flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-amber-200 bg-[#2A1D13] hover:bg-[#3D2B1D] disabled:opacity-50 rounded-xl shadow-xs cursor-pointer"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>{submitting ? 'Executing Handover...' : 'Execute Emergency Handover'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: SUPER ADMIN AUDITED DRAWER ADJUSTMENT */}
      {isCorrectionModalOpen && isSuperAdmin && activeShift && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-[#FAF8F5] border border-[#E6D9C5] rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 max-h-[90dvh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6D9C5]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#8D672F]" />
                <h3 className="text-base font-serif font-bold text-[#2A1D13]">
                  Super Admin Drawer Adjustment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCorrectionModalOpen(false)}
                className="p-1 rounded-lg text-[#786A5B] hover:bg-[#E6D9C5]/50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleShiftCorrection} noValidate className="mt-4 space-y-3">
              <InlineModalError message={modalError} onDismiss={() => setModalError(null)} />
              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">Adjustment Type</label>
                <select
                  value={correctionType}
                  onChange={(e) => setCorrectionType(e.target.value as 'cash_in' | 'cash_out')}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] text-[#2A1D13]"
                >
                  <option value="cash_in">Cash In (+ Add to Drawer)</option>
                  <option value="cash_out">Cash Out (- Deduct from Drawer)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">Amount (₹)</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={correctionAmount}
                  onChange={(e) => setCorrectionAmount(e.target.value)}
                  placeholder="Enter amount in ₹"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5] font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2A1D13] mb-1">
                  Mandatory Audit Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="Specify why this drawer balance adjustment is authorized..."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E6D9C5]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6D9C5]">
                <button
                  type="button"
                  onClick={() => setIsCorrectionModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[#786A5B] hover:bg-[#E6D9C5]/40 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold bg-[#2A1D13] text-[#EAD8B8] rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Recording...' : 'Authorize Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
