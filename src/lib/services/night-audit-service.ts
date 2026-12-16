import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { repo } from '../db/repository';
import { Booking, PaymentRecord, Expense, FolioCharge, GoogleReview, NightAuditRecipient } from '@/types';
import { parseISO, isSameDay } from 'date-fns';
import { PdfGenerationService } from './pdf-service';
import { EmailDeliveryService, EmailSendResult } from './email-service';
import { WhatsAppDeliveryService, WhatsAppSendResult } from './whatsapp-service';
import {
  recordDailyAuditRunToSupabase,
  updateDailyAuditRunInSupabase,
  recordAuditDispatchLogToSupabase,
  loadNightAuditConfigFromSupabase,
  recordAuditReportSnapshotToSupabase,
  recordAuditReportFileToSupabase,
  recordAuditExceptionToSupabase,
  recordAuditExecutionLogToSupabase,
  loadDailyAuditRunsFromSupabase,
  getSupabasePgPool,
} from '../db/supabase-sync';

export function getISTDateString(input: Date | string = new Date()): string {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  const d = typeof input === 'string' ? new Date(input) : input;
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function getISTTimeParts(now: Date = new Date()): { dateStr: string; hour: number; minute: number; totalMinutes: number } {
  const dateStr = getISTDateString(now);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return { dateStr, hour, minute, totalMinutes: hour * 60 + minute };
}

export function getPreviousDateStr(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Resolves the authoritative hotel business date in Asia/Kolkata (IST) for scheduled runs.
 * Post-midnight runs (00:00 - 05:59 IST) close the just-ended hotel business day (yesterday IST).
 */
export function getScheduledBusinessDateIST(now: Date = new Date()): string {
  const { dateStr, hour } = getISTTimeParts(now);
  if (hour < 6) {
    return getPreviousDateStr(dateStr);
  }
  return dateStr;
}

export interface AuditReportData {
  businessDate: string;
  auditId?: string;
  generatedAt?: string;
  cutoffTime?: string;
  hotelName?: string;
  isTest?: boolean;
  reconciled?: boolean;
  reconciliationWarnings?: string[];
  unavailableIntegrations?: string[];
  outstandingBalancesList?: Array<{
    bookingId: string;
    bookingReference?: string;
    guestName: string;
    roomNumber?: string;
    totalAmount: number;
    paidAmount: number;
    balance: number;
  }>;

  // Section A: Overview & Occupancy
  occupancy: {
    totalRooms: number;
    occupiedRooms: number;
    availableRooms: number;
    cleanRooms?: number;
    dirtyRooms?: number;
    maintenanceRooms?: number;
    occupancyRate: number;
  };
  overview?: {
    totalRooms: number;
    occupiedRooms: number;
    availableRooms: number;
    cleanRooms: number;
    dirtyRooms: number;
    maintenanceRooms: number;
    occupancyRate: number;
  };

  // Section B: Booking Summary
  bookingSummary?: {
    totalReservations: number;
    walkInBookings: number;
    websiteBookings: number;
    otaBookings: number;
    confirmedBookings: number;
    cancelledBookings: number;
    checkIns: number;
    checkouts: number;
  };
  otaSummary?: {
    activeOtaCount: number;
    prepaidOtaCount: number;
    prepaidOtaVoucherTotal: number;
    payAtHotelOtaCount: number;
    pendingSettlementCount: number;
    pendingSettlementAmount: number;
    settledAmount: number;
  };

  // Section C: Revenue Summary
  revenue: {
    roomRevenue: number;
    hallRevenue: number;
    extraCharges: number;
    totalRevenue: number;
    grossRevenue?: number;
    netRevenue?: number;
    cgst?: number;
    sgst?: number;
    totalGst?: number;
    discounts?: number;
  };

  // Section D: Payment Reconciliation
  collections: {
    cash: number;
    upi: number;
    card: number;
    online?: number;
    total: number;
    totalCollections?: number;
    advanceCollections?: number;
    advanceCount?: number;
    refunds?: number;
    pendingPayments?: number;
    outstandingBalance?: number;
  };
  outstanding: number;

  // Section E: Cash Register Status
  cashRegister?: {
    activeShiftManager: string;
    shiftStatus?: 'open' | 'closed' | 'none';
    openingBalance: number;
    cashCollections: number;
    cashExpenses: number;
    expectedCashInDrawer: number;
    actualCashCounted: number;
    discrepancy: number;
    isClosed: boolean;
  };

  // Section F: Hall Utilization & Revenue
  hallSummary?: {
    totalHalls: number;
    hallBookingsCount: number;
    hallEnquiriesCount: number;
    hallRevenue: number;
  };

  // Section G: Expenses & Discrepancies
  expenses: {
    dailyTotal: number;
    cashExpenses?: number;
    onlineExpenses?: number;
    pendingExpenses?: number;
    categoryBreakdown?: Array<{ category: string; amount: number }>;
    itemized?: Array<{ description: string; category: string; amount: number; paymentMethod: string }>;
  };

  // Section H: Manager & Operational Audit
  operationalAudit?: {
    activeManagerOnDuty: string;
    clockedInStaff: string[];
    handoverEnforced: boolean;
    auditLogsRecordedToday: number;
  };

  // Section I: Exceptional Events & Reviews
  exceptionalEvents?: string[];
  featuredReviews: GoogleReview[];
}

export interface NightAuditDeliveryStatus {
  address: string;
  recipientName?: string;
  channel: 'email' | 'whatsapp';
  status: 'sent' | 'failed' | 'disabled' | 'configuration_required';
  error?: string;
  messageId?: string;
  provider?: string;
}

export interface RunNightAuditOptions {
  businessDate: string;
  runType?: 'scheduled' | 'manual' | 'test';
  overrideRecipients?: Partial<NightAuditRecipient>[];
  triggeredBy?: string;
  forceReaudit?: boolean;
  isTest?: boolean;
}

export interface NightAuditRunResult {
  success: boolean;
  businessDate: string;
  auditId: string;
  data: AuditReportData;
  deliveries: NightAuditDeliveryStatus[];
  pdfPath?: string;
  pdfFilename?: string;
  sha256?: string;
  isIdempotentReplay?: boolean;
  skipped?: boolean;
  skipReason?: string;
}

export class NightAuditService {
  private pdfService = new PdfGenerationService();
  private emailService = new EmailDeliveryService();
  private waService = new WhatsAppDeliveryService();

  public async generateAuditData(businessDate: string, auditId?: string, isTest?: boolean): Promise<AuditReportData> {
    // Hydrate ALL authoritative operational & financial records directly from live Supabase PostgreSQL
    await repo.ensureAllLoaded();

    const normalizedBusinessDate = getISTDateString(businessDate) || getISTDateString(new Date());
    const todayIST = getISTDateString(new Date());
    const targetDate = parseISO(normalizedBusinessDate);

    const bookings = repo.getBookings();
    const payments = repo.getPayments();
    const expenses = repo.getExpenses();
    const rooms = repo.getRooms();
    const folioCharges = repo.getFolioCharges();
    const allReviews = repo.getReviews(true);
    const staffAttendance = repo.getStaffAttendance();
    const dailyClosings = repo.getDailyClosings();
    const cashShifts = repo.getCashShifts();
    const cashTransactions = repo.getCashTransactions();
    const auditLogs = repo.getAuditLogs();
    const hallEnquiries = repo.getHallEnquiries();
    const conventionQuotes = repo.getConventionQuotes();

    // --- Section A: Room Occupancy & Operational State ---
    const totalRooms = rooms.length;
    const occupiedRooms = rooms.filter((r) => r.operational_status === 'occupied').length;
    const maintenanceRooms = rooms.filter(
      (r) => r.operational_status === 'maintenance' || r.operational_status === 'out_of_service'
    ).length;
    const dirtyRooms = rooms.filter(
      (r) =>
        r.operational_status === 'cleaning' ||
        (r.operational_status === 'available' && r.housekeeping_status === 'dirty')
    ).length;
    const cleanRooms = rooms.filter(
      (r) => r.operational_status === 'available' && r.housekeeping_status !== 'dirty'
    ).length;
    // Policy: Do not count maintenance or dirty/uncleaned rooms as ready-for-sale available inventory
    const availableRooms = cleanRooms;
    const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 1000) / 10 : 0;

    // --- Section B: Booking & Reservation Summary ---
    // 1. Night-stay bookings (used for nightly tariff accrual without double-counting checkout day)
    const stayNightBookings = bookings.filter((b) => {
      if (b.status === 'cancelled' || b.status === 'no_show') return false;
      const inStr = getISTDateString(b.check_in_date);
      const outStr = getISTDateString(b.check_out_date);
      if (!inStr || !outStr) return false;
      return (inStr <= normalizedBusinessDate && outStr > normalizedBusinessDate) ||
        (inStr === normalizedBusinessDate && outStr === normalizedBusinessDate);
    });

    // 2. Active / In-house reservations (includes current checked-in stays on live todayIST even prior to checkout)
    const activeReservations = bookings.filter((b) => {
      if (b.status === 'cancelled' || b.status === 'no_show') return false;
      const inStr = getISTDateString(b.check_in_date);
      const outStr = getISTDateString(b.check_out_date);
      if (!inStr || !outStr) return false;
      if (inStr <= normalizedBusinessDate && outStr > normalizedBusinessDate) return true;
      if (normalizedBusinessDate === todayIST && b.status === 'checked_in' && inStr <= normalizedBusinessDate) return true;
      return false;
    });

    const classifySource = (b: Booking): 'walk_in' | 'website' | 'ota' => {
      const src = String(b.booking_source || (b as any).source || '').toLowerCase();
      if (src === 'front_desk_manual' || src === 'walk_in_qr' || src === 'walk_in' || src === 'walk-in') {
        return 'walk_in';
      }
      if (src === 'online' || src === 'website' || src === 'direct') {
        return 'website';
      }
      return 'ota';
    };

    const walkInBookings = activeReservations.filter((b) => classifySource(b) === 'walk_in').length;
    const websiteBookings = activeReservations.filter((b) => classifySource(b) === 'website').length;
    const otaBookings = activeReservations.filter((b) => classifySource(b) === 'ota').length;

    const checkIns = bookings.filter(
      (b) => getISTDateString(b.check_in_date) === normalizedBusinessDate && b.status !== 'cancelled'
    ).length;
    const checkouts = bookings.filter(
      (b) => getISTDateString(b.check_out_date) === normalizedBusinessDate && b.status !== 'cancelled'
    ).length;
    const cancelledBookings = bookings.filter(
      (b) =>
        b.status === 'cancelled' &&
        (getISTDateString(b.cancelled_at || '') === normalizedBusinessDate ||
          getISTDateString(b.created_at || '') === normalizedBusinessDate)
    ).length;

    // --- Section C: Revenue Summary ---
    let roomGrossRevenue = 0;
    let roomTaxableRevenue = 0;
    let roomGstTotal = 0;
    let totalDiscounts = 0;

    for (const b of stayNightBookings) {
      const inStr = getISTDateString(b.check_in_date);
      const outStr = getISTDateString(b.check_out_date);
      const nights = Math.max(
        1,
        Math.round((parseISO(outStr).getTime() - parseISO(inStr).getTime()) / (1000 * 60 * 60 * 24))
      );
      const totalAmt = Number(b.total_amount) || 0;
      const subAmt = Number(b.subtotal_amount) || 0;
      const taxAmt = Number(b.tax_amount) || 0;

      const grossPerNight = totalAmt > 0 ? totalAmt / nights : (subAmt + taxAmt) / nights;
      const netPerNight = subAmt > 0 ? subAmt / nights : Math.round(grossPerNight / 1.05);
      const taxPerNight = taxAmt > 0 ? taxAmt / nights : Math.max(0, grossPerNight - netPerNight);

      roomGrossRevenue += grossPerNight;
      roomTaxableRevenue += netPerNight;
      roomGstTotal += taxPerNight;
      const discountMatch = String(b.special_requests || '').match(/Discount\s*[₹Rs.\s]*(\d+(?:\.\d+)?)/i);
      const bDiscount = Number((b as any).discount_amount || (discountMatch ? discountMatch[1] : 0));
      totalDiscounts += bDiscount / nights;
    }

    roomGrossRevenue = Math.round(roomGrossRevenue);
    roomTaxableRevenue = Math.round(roomTaxableRevenue);
    roomGstTotal = Math.round(roomGstTotal);
    totalDiscounts = Math.round(totalDiscounts);

    const acceptedHallQuotes = (conventionQuotes || []).filter(
      (q) =>
        q.status === 'approved' &&
        getISTDateString(q.event_date || q.created_at) === normalizedBusinessDate
    );
    const hallRevenue = acceptedHallQuotes.reduce((sum, q) => sum + (Number(q.total_amount) || 0), 0);

    const extraCharges = (folioCharges || [])
      .filter((f) => {
        if (!f || !f.created_at) return false;
        return getISTDateString(f.created_at) === normalizedBusinessDate;
      })
      .reduce((sum, f) => sum + (Number(f.amount) || 0), 0);

    const grossRevenue = Math.round(roomGrossRevenue + hallRevenue + extraCharges);
    const extraChargesTaxable = Math.round(extraCharges / 1.05);
    const extraChargesGst = extraCharges - extraChargesTaxable;
    const netTaxableRevenue = roomTaxableRevenue + hallRevenue + extraChargesTaxable;
    const totalGst = roomGstTotal + extraChargesGst;
    const cgst = Math.round(totalGst / 2);
    const sgst = totalGst - cgst;

    // --- Section D: Collections & Payment Reconciliation ---
    const isSuccessfulPayment = (status?: string) =>
      status === 'successful' || status === 'paid' || status === 'completed';

    const dailyPayments = (payments || []).filter((p) => {
      const pDate = getISTDateString(p.paid_at || p.created_at);
      return pDate === normalizedBusinessDate && isSuccessfulPayment(p.status);
    });

    const cashCollections = dailyPayments
      .filter((p) => p.payment_method === 'cash')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const upiCollections = dailyPayments
      .filter((p) => p.payment_method === 'upi')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const cardCollections = dailyPayments
      .filter((p) => (p.payment_method as string) === 'card')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const onlineCollections = dailyPayments
      .filter((p) => (p.payment_method as string) === 'online' || (p.payment_method as string) === 'razorpay')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const totalCollections = cashCollections + upiCollections + cardCollections + onlineCollections;
    const advanceCollections = dailyPayments
      .filter((p) => p.payment_purpose === 'advance')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const advanceCount = dailyPayments.filter((p) => p.payment_purpose === 'advance').length;

    const refunds = payments
      .filter((p) => p.refunded_at && getISTDateString(p.refunded_at) === normalizedBusinessDate)
      .reduce((sum, p) => sum + (Number(p.refund_amount) || 0), 0);

    const outstandingBookings = bookings
      .filter((b) => b.status !== 'cancelled' && b.status !== 'checked_out')
      .map((b) => {
        const total = Number(b.total_amount) || 0;
        const paid = Number(b.paid_amount) || 0;
        const bal = Math.max(0, total - paid);
        return {
          bookingId: b.id,
          bookingReference: b.booking_reference,
          guestName: b.guest_name || 'Guest',
          roomNumber:
            b.assigned_room_number ||
            (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0
              ? b.assigned_room_numbers.join(', ')
              : 'Unassigned'),
          totalAmount: total,
          paidAmount: paid,
          balance: bal,
        };
      })
      .filter((b) => b.balance > 0);

    const outstanding = outstandingBookings.reduce((sum, b) => sum + b.balance, 0);

    // --- Section E & G: Expenses, Cashbook & Cash Register ---
    const dailyExpensesAll = (expenses || []).filter((e) => {
      if (e.status === 'rejected') return false;
      const dateVal = e.expense_date || e.created_at;
      if (!dateVal) return false;
      return getISTDateString(dateVal) === normalizedBusinessDate;
    });

    const approvedExpenses = dailyExpensesAll.filter(
      (e) => e.status !== 'pending' && e.status !== 'rejected'
    );
    const pendingExpensesTotal = dailyExpensesAll
      .filter((e) => e.status === 'pending')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const allExpenseIds = new Set(expenses.map((e) => e.id));
    const allExpenseLinkedTxIds = new Set(
      expenses.map((e) => e.linked_cash_tx_id).filter(Boolean) as string[]
    );
    const allCashTxIds = new Set(cashTransactions.map((tx) => tx.id));
    const allCashTxLinkedExpIds = new Set(
      cashTransactions.map((tx) => tx.linked_expense_id).filter(Boolean) as string[]
    );
    const allCashTxIdemKeys = new Set(
      cashTransactions.map((tx) => tx.idempotency_key).filter(Boolean) as string[]
    );

    const dailyCashOutTxs = cashTransactions.filter(
      (tx) =>
        tx.type === 'cash_out' &&
        getISTDateString(tx.performed_at || tx.created_at || '') === normalizedBusinessDate
    );

    const unlinkedOperatingCashOutTxs = dailyCashOutTxs.filter((tx) => {
      const cat = String(tx.category || '');
      const isOp =
        cat === 'expense_payout' ||
        cat === 'vendor_payout' ||
        cat === 'petty_cash' ||
        Boolean(tx.expense_category);
      if (!isOp) return false;
      const linkedExp =
        tx.linked_expense_id ||
        (tx.idempotency_key?.startsWith('exp-') ? tx.idempotency_key.slice(4) : undefined);
      return !(
        (linkedExp && allExpenseIds.has(linkedExp)) ||
        allExpenseLinkedTxIds.has(tx.id)
      );
    });

    const synthesizedCashExpenses = unlinkedOperatingCashOutTxs.map((tx) => ({
      id: tx.id,
      category: tx.expense_category || 'other',
      title: tx.reason || `Cashbook ${tx.category}`,
      amount: Number(tx.amount) || 0,
      payment_method: 'cash' as const,
      status: 'approved' as const,
    }));

    const combinedApprovedExpenses = [...approvedExpenses, ...synthesizedCashExpenses];

    const expenseTotal = combinedApprovedExpenses.reduce(
      (sum, e) => sum + (Number(e.amount) || 0),
      0
    );
    const cashExpenses = combinedApprovedExpenses
      .filter((e) => e.payment_method === 'cash')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const onlineExpenses = expenseTotal - cashExpenses;

    // Locate authoritative shift(s) for businessDate
    const shiftsForDate = cashShifts.filter(
      (s) =>
        getISTDateString(s.opened_at) === normalizedBusinessDate ||
        (s.closed_at && getISTDateString(s.closed_at) === normalizedBusinessDate) ||
        (normalizedBusinessDate === todayIST && s.status === 'open')
    );
    const primaryShift = shiftsForDate.find((s) => s.status === 'open') || shiftsForDate[0] || null;

    const dailyCashbookIn = cashTransactions
      .filter((tx) => tx.type === 'cash_in' && getISTDateString(tx.performed_at || tx.created_at || '') === normalizedBusinessDate)
      .reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
    const dailyCashbookOut = dailyCashOutTxs.reduce(
      (sum, tx) => sum + (Number(tx.amount) || 0),
      0
    );

    const unlinkedCashExpenses = approvedExpenses
      .filter((e) => {
        if (e.payment_method !== 'cash') return false;
        const linked =
          (e.linked_cash_tx_id && allCashTxIds.has(e.linked_cash_tx_id)) ||
          allCashTxLinkedExpIds.has(e.id) ||
          allCashTxIdemKeys.has(`exp-${e.id}`);
        return !linked;
      })
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const openingDrawerFloat = primaryShift ? Number(primaryShift.opening_float) || 0 : 0;
    const effectiveCashIn = Math.max(cashCollections, dailyCashbookIn);
    const effectiveCashOut = dailyCashbookOut + unlinkedCashExpenses;
    const expectedCashInDrawer = openingDrawerFloat + effectiveCashIn - effectiveCashOut;

    const existingClosing = dailyClosings.find((c) => getISTDateString(c.closing_date) === normalizedBusinessDate);
    const shiftCounted = primaryShift?.closing_cash_counted ?? primaryShift?.closing_balance_counted;
    const actualCashCounted = existingClosing
      ? Number(existingClosing.actual_cash_counted ?? expectedCashInDrawer)
      : primaryShift && primaryShift.status === 'closed' && shiftCounted !== undefined
      ? Number(shiftCounted)
      : expectedCashInDrawer;
    const cashDiscrepancy = actualCashCounted - expectedCashInDrawer;

    // --- Section F: Convention Hall Summary ---
    const hallEnquiriesCount = (hallEnquiries || []).filter(
      (h: any) => getISTDateString(h.created_at || '') === normalizedBusinessDate
    ).length;

    // --- Section G: Expenses Breakdown ---
    const byCategory: Record<string, number> = {};
    for (const exp of combinedApprovedExpenses) {
      const cat = exp.category || 'General Operations';
      byCategory[cat] = (byCategory[cat] || 0) + (Number(exp.amount) || 0);
    }
    const categoryBreakdown = Object.entries(byCategory).map(([category, amount]) => ({ category, amount }));
    const itemizedExpenses = combinedApprovedExpenses.slice(0, 10).map((e) => ({
      description: e.title || e.category || 'Expense voucher',
      category: e.category,
      amount: Number(e.amount) || 0,
      paymentMethod: e.payment_method || 'cash',
    }));

    // --- Section H: Operational Audit & MOD ---
    const attendanceToday = staffAttendance.filter(
      (s) => getISTDateString(s.date || s.clock_in) === normalizedBusinessDate
    );
    const dutyManagers = attendanceToday.filter((s) => s.role === 'Hotel Manager' && !s.clock_out);
    const activeMODName =
      primaryShift?.cashier_name ||
      (dutyManagers.length > 0 ? dutyManagers[0].staff_name : null) ||
      (attendanceToday.length > 0 ? attendanceToday[0].staff_name : null) ||
      'No Active Manager Clocked In';
    const clockedInStaff = Array.from(new Set(attendanceToday.map((s) => s.staff_name).filter(Boolean)));
    const todayLogsCount = auditLogs.filter(
      (l) => getISTDateString(l.timestamp || (l as any).created_at || '') === normalizedBusinessDate
    ).length;

    // --- Section I: Financial Integrity & Exception Checks ---
    const reconciliationWarnings: string[] = [];
    const exceptionalEvents: string[] = [];

    // Check 1: Cash drawer physical vs expected variance
    if (cashDiscrepancy !== 0) {
      const msg = `Cash drawer variance of Rs. ${Math.abs(cashDiscrepancy).toLocaleString('en-IN')} (${cashDiscrepancy > 0 ? 'overage' : 'shortage'}) detected.`;
      reconciliationWarnings.push(msg);
      exceptionalEvents.push(msg);
    }

    // Check 2: Bookings paid_amount vs posted payments table reconciliation
    for (const b of bookings) {
      if (b.status === 'cancelled') continue;
      if (getISTDateString(b.created_at) !== normalizedBusinessDate && getISTDateString(b.check_in_date) !== normalizedBusinessDate) {
        continue;
      }
      const isOtaPrepaid =
        b.ota_payment_responsibility === 'prepaid_by_ota' ||
        (classifySource(b) === 'ota' && b.payment_method === 'online' && b.payment_status === 'successful');
      const folioPaid = Number(b.paid_amount) || 0;
      const voucherCovered = isOtaPrepaid
        ? Math.max(0, Number(b.total_amount || 0) - Number(b.additional_charges_amount || 0))
        : 0;
      const counterPaidPortion = Math.max(0, folioPaid - voucherCovered);

      if (counterPaidPortion > 0) {
        const postedSum = payments
          .filter((p) => p.booking_reference === b.booking_reference && isSuccessfulPayment(p.status))
          .reduce((s, p) => s + (Number(p.amount) || 0), 0);
        if (Math.abs(counterPaidPortion - postedSum) > 0.5) {
          const warnMsg = `Unreconciled ledger mismatch for ${b.booking_reference} (Room ${b.assigned_room_number || 'N/A'}): Booking folio shows Rs. ${counterPaidPortion.toLocaleString('en-IN')} counter-paid, but payments ledger has Rs. ${postedSum.toLocaleString('en-IN')} posted.`;
          reconciliationWarnings.push(warnMsg);
          exceptionalEvents.push(warnMsg);
        }
      }
    }

    // OTA Financial Summary for the audit date / active OTA settlements
    const activeOtaList = activeReservations.filter((b) => classifySource(b) === 'ota');
    const prepaidOtas = activeOtaList.filter(
      (b) => b.ota_payment_responsibility === 'prepaid_by_ota' || (b.payment_method === 'online' && b.payment_status === 'successful')
    );
    const pendingOtas = prepaidOtas.filter(
      (b) => !b.ota_settlement_status || b.ota_settlement_status === 'pending' || b.ota_settlement_status === 'partially_settled'
    );
    const settledOtas = prepaidOtas.filter((b) => b.ota_settlement_status === 'settled');

    if (pendingOtas.length > 0) {
      exceptionalEvents.push(
        `${pendingOtas.length} Prepaid OTA stay(s) totaling Rs. ${pendingOtas.reduce((s, b) => s + Number(b.total_amount || 0), 0).toLocaleString('en-IN')} awaiting OTA bank statement settlement.`
      );
    }

    // Check 3: Cash payments vs cashbook cash_in parity
    if (Math.abs(cashCollections - dailyCashbookIn) > 0.5) {
      const cashbookWarn = `Cash ledger parity discrepancy on ${normalizedBusinessDate}: Payments table cash = Rs. ${cashCollections.toLocaleString('en-IN')} vs Cashbook cash_in = Rs. ${dailyCashbookIn.toLocaleString('en-IN')}.`;
      reconciliationWarnings.push(cashbookWarn);
      exceptionalEvents.push(cashbookWarn);
    }

    if (maintenanceRooms > 0) {
      exceptionalEvents.push(`${maintenanceRooms} room(s) under scheduled maintenance / out of service.`);
    }
    if (dirtyRooms > 0) {
      exceptionalEvents.push(`${dirtyRooms} room(s) awaiting housekeeping inspection/cleaning.`);
    }
    if (pendingExpensesTotal > 0) {
      exceptionalEvents.push(`Rs. ${pendingExpensesTotal.toLocaleString('en-IN')} in pending (unapproved) expense vouchers excluded from settled cash.`);
    }

    const isReconciled = reconciliationWarnings.length === 0;
    if (exceptionalEvents.length === 0) {
      exceptionalEvents.push('All operational, room, folio, and cash drawer ledgers balanced with zero anomalies.');
    }

    const unavailableIntegrations: string[] = [];
    if (this.emailService.getServiceHealth() !== 'operational') {
      unavailableIntegrations.push('Email Delivery (Configuration Required)');
    }
    if (this.waService.getServiceHealth() !== 'operational') {
      unavailableIntegrations.push('WhatsApp Business Cloud API (Configuration Required)');
    }

    const featuredReviews = (allReviews || []).filter((r) => r && r.is_featured).slice(0, 3);

    return {
      businessDate: normalizedBusinessDate,
      auditId: auditId || `STG-AUDIT-${normalizedBusinessDate.replace(/-/g, '')}`,
      generatedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      cutoffTime: '23:59:59 IST',
      hotelName: 'Sri Tayi Grand',
      isTest: Boolean(isTest),
      reconciled: isReconciled,
      reconciliationWarnings,
      unavailableIntegrations,
      outstandingBalancesList: outstandingBookings,
      occupancy: {
        totalRooms,
        occupiedRooms,
        availableRooms,
        cleanRooms,
        dirtyRooms,
        maintenanceRooms,
        occupancyRate,
      },
      overview: {
        totalRooms,
        occupiedRooms,
        availableRooms,
        cleanRooms,
        dirtyRooms,
        maintenanceRooms,
        occupancyRate,
      },
      bookingSummary: {
        totalReservations: activeReservations.length,
        walkInBookings,
        websiteBookings,
        otaBookings,
        confirmedBookings: activeReservations.filter((b) => b.status === 'confirmed').length,
        cancelledBookings,
        checkIns,
        checkouts,
      },
      otaSummary: {
        activeOtaCount: activeOtaList.length,
        prepaidOtaCount: prepaidOtas.length,
        prepaidOtaVoucherTotal: prepaidOtas.reduce((s, b) => s + Number(b.total_amount || 0), 0),
        payAtHotelOtaCount: activeOtaList.length - prepaidOtas.length,
        pendingSettlementCount: pendingOtas.length,
        pendingSettlementAmount: pendingOtas.reduce((s, b) => s + Number(b.total_amount || 0), 0),
        settledAmount: settledOtas.reduce((s, b) => s + Number(b.ota_settlement_amount || 0), 0),
      },
      revenue: {
        roomRevenue: roomGrossRevenue,
        hallRevenue,
        extraCharges,
        totalRevenue: grossRevenue,
        grossRevenue,
        netRevenue: netTaxableRevenue,
        cgst,
        sgst,
        totalGst,
        discounts: totalDiscounts,
      },
      collections: {
        cash: cashCollections,
        upi: upiCollections,
        card: cardCollections,
        online: onlineCollections,
        total: totalCollections,
        totalCollections,
        advanceCollections,
        advanceCount,
        refunds,
        pendingPayments: outstanding,
        outstandingBalance: outstanding,
      },
      outstanding,
      cashRegister: {
        activeShiftManager: activeMODName,
        shiftStatus: primaryShift ? primaryShift.status : 'none',
        openingBalance: openingDrawerFloat,
        cashCollections: effectiveCashIn,
        cashExpenses: effectiveCashOut,
        expectedCashInDrawer,
        actualCashCounted,
        discrepancy: cashDiscrepancy,
        isClosed: Boolean(existingClosing || (primaryShift && primaryShift.status === 'closed')),
      },
      hallSummary: {
        totalHalls: 2,
        hallBookingsCount: acceptedHallQuotes.length,
        hallEnquiriesCount,
        hallRevenue,
      },
      expenses: {
        dailyTotal: expenseTotal,
        cashExpenses,
        onlineExpenses,
        pendingExpenses: pendingExpensesTotal,
        categoryBreakdown,
        itemized: itemizedExpenses,
      },
      operationalAudit: {
        activeManagerOnDuty: activeMODName,
        clockedInStaff,
        handoverEnforced: Boolean(primaryShift || dutyManagers.length > 0),
        auditLogsRecordedToday: todayLogsCount,
      },
      exceptionalEvents,
      featuredReviews,
    };
  }

  public async runNightAudit(
    arg: string | RunNightAuditOptions,
    legacyOverrideRecipients?: Partial<NightAuditRecipient>[],
    legacyTriggeredBy?: string
  ): Promise<NightAuditRunResult> {
    const options: RunNightAuditOptions =
      typeof arg === 'string'
        ? {
            businessDate: arg,
            overrideRecipients: legacyOverrideRecipients,
            triggeredBy: legacyTriggeredBy || 'system',
            runType: legacyOverrideRecipients ? 'manual' : 'scheduled',
          }
        : arg;

    const businessDate = getISTDateString(options.businessDate) || getISTDateString(new Date());
    const runType = options.runType || (options.overrideRecipients ? 'manual' : 'scheduled');
    const triggeredBy = options.triggeredBy || 'system';
    const forceReaudit = Boolean(options.forceReaudit);
    const isTest = options.isTest !== undefined ? options.isTest : runType === 'test';

    await repo.ensureSettingsLoaded();
    const settings = repo.getSettings();
    let config = settings.night_audit_config;

    // Load latest recipients & settings from Supabase if available
    try {
      const pgConfig = await loadNightAuditConfigFromSupabase();
      if (pgConfig) {
        config = pgConfig;
        settings.night_audit_config = pgConfig;
      }
    } catch {}

    // Respect persisted scheduler enabled switch on scheduled executions
    if (runType === 'scheduled' && !forceReaudit && config && config.enabled === false) {
      console.log(`[NIGHT AUDIT] Scheduled run skipped because automation is paused in settings (${businessDate}).`);
      const previewData = await this.generateAuditData(businessDate);
      return {
        success: true,
        businessDate,
        auditId: `SKIPPED-${businessDate}`,
        data: previewData,
        deliveries: [],
        skipped: true,
        skipReason: 'Automated Night Audit is disabled in scheduler settings.',
      };
    }

    const typePrefix = runType === 'test' ? 'TEST' : runType === 'manual' ? 'MANUAL' : 'AUDIT';
    const auditId = `STG-${typePrefix}-${businessDate.replace(/-/g, '')}-${Date.now().toString().slice(-4)}`;

    // Database-backed idempotency & atomic lock for scheduled executions
    const pool = getSupabasePgPool();
    let pgLockClient: any = null;
    const lockKey = 89012345; // Dedicated advisory lock ID for Sri Tayi Grand Night Audit

    const releaseLock = async () => {
      if (pgLockClient) {
        try {
          if (runType === 'scheduled') {
            await pgLockClient.query(`SELECT pg_advisory_unlock($1);`, [lockKey]).catch(() => {});
          }
          pgLockClient.release();
        } catch {}
        pgLockClient = null;
      }
    };

    if (pool) {
      try {
        pgLockClient = await pool.connect();
        if (runType === 'scheduled') {
          const lockRes = await pgLockClient.query(`SELECT pg_try_advisory_lock($1) as acquired;`, [lockKey]);
          if (!lockRes.rows[0]?.acquired) {
            pgLockClient.release();
            pgLockClient = null;
            throw new Error(`Another scheduled Night Audit execution is currently in progress.`);
          }

          // Mark stale in_progress runs (>10 min old from crashed serverless invocations) as failed so they never deadlock future runs
          await pgLockClient.query(
            `UPDATE daily_audit_runs
             SET status = 'failed',
                 error_log = COALESCE(error_log, 'Execution timed out or terminated before completion'),
                 completed_at = NOW()
             WHERE run_type = 'scheduled'
               AND status = 'in_progress'
               AND started_at < NOW() - INTERVAL '10 minutes';`
          );
        }

        if (runType === 'scheduled' && !forceReaudit) {
          const directCheck = await pgLockClient.query(
            `SELECT id, business_date::text as b_date, pdf_path, pdf_filename, status, run_type, summary_json
             FROM daily_audit_runs
             WHERE business_date = $1::date AND run_type = 'scheduled' AND status IN ('completed', 'in_progress')
             ORDER BY started_at DESC LIMIT 1`,
            [businessDate]
          );
          if (directCheck.rows.length > 0) {
            const existing = directCheck.rows[0];
            console.log(`[NIGHT AUDIT] Idempotent guard: Scheduled audit for ${businessDate} already ${existing.status} (${existing.id}).`);
            await releaseLock();
            return {
              success: true,
              businessDate,
              auditId: existing.id,
              data: existing.summary_json && Object.keys(existing.summary_json).length > 0
                ? existing.summary_json
                : await this.generateAuditData(businessDate),
              deliveries: [],
              pdfPath: existing.pdf_path,
              pdfFilename: existing.pdf_filename,
              sha256: existing.summary_json?.sha256 || '',
              isIdempotentReplay: true,
            };
          }
        } else if (runType === 'scheduled' && forceReaudit) {
          // If authorized rerun requested, clear old scheduled index conflict safely by marking prior run archived/manual
          await pgLockClient.query(
            `UPDATE daily_audit_runs SET run_type = 'manual' WHERE business_date = $1::date AND run_type = 'scheduled' AND status IN ('completed', 'in_progress');`,
            [businessDate]
          );
        }
      } catch (lockErr: any) {
        await releaseLock();
        if (lockErr.message.includes('currently in progress')) {
          const recentRuns = await loadDailyAuditRunsFromSupabase(5).catch(() => []);
          const existingRun = recentRuns.find((r) => r.business_date === businessDate && r.run_type === 'scheduled');
          if (existingRun) {
            return {
              success: true,
              businessDate,
              auditId: existingRun.id,
              data: existingRun.summary_json || (await this.generateAuditData(businessDate)),
              deliveries: (existingRun.deliveries as any) || [],
              pdfPath: existingRun.pdf_path,
              pdfFilename: existingRun.pdf_filename,
              isIdempotentReplay: true,
            };
          }
          return {
            success: true,
            businessDate,
            auditId: `IN-PROGRESS-${businessDate}`,
            data: await this.generateAuditData(businessDate),
            deliveries: [],
            skipped: true,
            skipReason: `Another scheduled Night Audit execution for ${businessDate} is already in progress.`,
            isIdempotentReplay: true,
          };
        }
        console.warn('[NIGHT AUDIT LOCK WARN]', lockErr.message);
      }
    }

    try {
      // 1. Record run as in_progress in Supabase
      await recordDailyAuditRunToSupabase({
        id: auditId,
        business_date: businessDate,
        run_type: runType,
        status: 'in_progress',
        triggered_by: triggeredBy,
        started_at: new Date().toISOString(),
      });

      await recordAuditExecutionLogToSupabase({
        audit_run_id: auditId,
        event_type: 'AUDIT_INITIATED',
        event_details: `Execution started for businessDate ${businessDate} (type: ${runType}, triggeredBy: ${triggeredBy}).`,
      });

      // 2. Calculate Real-Time Authoritative Audit Data
      const data = await this.generateAuditData(businessDate, auditId, isTest);

      await recordAuditExecutionLogToSupabase({
        audit_run_id: auditId,
        event_type: 'DATA_EXTRACTED',
        event_details: `Extracted live PMS metrics: ${data.bookingSummary?.totalReservations || 0} active bookings, ${data.occupancy?.occupiedRooms || 0}/${data.occupancy?.totalRooms || 0} occupied, Rs. ${(data.revenue?.grossRevenue || 0).toLocaleString('en-IN')} gross rev, Rs. ${(data.collections?.totalCollections || 0).toLocaleString('en-IN')} collected, reconciled=${data.reconciled}.`,
      });

      // 3. Generate Official Multi-Page PDF
      const pdfBuffer = await this.pdfService.generateReportPdf(data);
      const sha256Checksum = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

      // 4. Save PDF to disk safely (/tmp fallback for Vercel Serverless read-only FS)
      const pdfFilename = `Sri_Tayi_Grand_Night_Audit_${businessDate}_${auditId}.pdf`;
      let savedDiskPath: string | null = null;

      const candidateDirs = [
        path.join(os.tmpdir(), 'reports', 'night-audit'),
        path.join(process.cwd(), 'public', 'reports', 'night-audit'),
      ];

      for (const dir of candidateDirs) {
        try {
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          const fullPath = path.join(dir, pdfFilename);
          fs.writeFileSync(fullPath, pdfBuffer);
          savedDiskPath = fullPath;
          break;
        } catch (dirErr: any) {
          console.warn(`[NIGHT AUDIT DISK WRITE NOTICE] Directory ${dir} not writable (${dirErr.code || dirErr.message}).`);
        }
      }

      const publicPdfUrl = `/api/admin/night-audit/download?filename=${encodeURIComponent(pdfFilename)}`;

      await recordAuditExecutionLogToSupabase({
        audit_run_id: auditId,
        event_type: 'PDF_GENERATED',
        event_details: `Generated PDF (${pdfFilename}, ${pdfBuffer.length} bytes, SHA-256: ${sha256Checksum.slice(0, 12)}..., diskSaved: ${Boolean(savedDiskPath)}).`,
      });

      // 5. Persist immutable Report Snapshot & File metadata in Supabase
      await recordAuditReportSnapshotToSupabase({
        audit_run_id: auditId,
        business_date: businessDate,
        snapshot_json: data,
        cutoff_timestamp: new Date().toISOString(),
      });

      await recordAuditReportFileToSupabase({
        audit_run_id: auditId,
        filename: pdfFilename,
        file_path: publicPdfUrl,
        file_size_bytes: pdfBuffer.length,
        mime_type: 'application/pdf',
        sha256_checksum: sha256Checksum,
      });

      // 6. Record exceptions if any discrepancy or warning exists
      const isReconciled = data.reconciled !== false && (data.cashRegister?.discrepancy || 0) === 0;
      if (!isReconciled) {
        const errMessages = (data.reconciliationWarnings || []).join(' | ') || `Cash register variance of Rs. ${data.cashRegister?.discrepancy} noted during audit.`;
        await recordAuditExceptionToSupabase({
          audit_run_id: auditId,
          severity: 'warning',
          exception_type: 'reconciliation_discrepancy',
          message: errMessages,
        });
      }
      if ((data.occupancy?.maintenanceRooms || 0) > 0) {
        await recordAuditExceptionToSupabase({
          audit_run_id: auditId,
          severity: 'info',
          exception_type: 'maintenance_hold',
          message: `${data.occupancy.maintenanceRooms} room(s) under maintenance hold.`,
        });
      }

      // 7. Determine Active Recipients
      const deliveries: NightAuditDeliveryStatus[] = [];
      const activeRecipients: Partial<NightAuditRecipient>[] =
        options.overrideRecipients ||
        (config?.recipients?.filter((r) => r.is_active) ?? [
          { channel: 'email', address: 'byvaynex@gmail.com', name: 'Technical Admin (Vaynex)', role: 'Technical Admin' },
          { channel: 'email', address: 'contact@sritayigrand.com', name: 'Sri Tayi Grand Official', role: 'Official' },
        ]);

      const isEmailEnabled = config ? config.email_enabled : true;
      const isWhatsappEnabled = config ? config.whatsapp_enabled : false;

      // 8. Deliver to Each Recipient
      for (const r of activeRecipients) {
        const dest = (r.address || r.recipient_address || '').trim();
        const rName = r.name || r.recipient_name || 'Recipient';
        if (!dest) continue;

        if (r.channel === 'email') {
          if (!isEmailEnabled && !options.overrideRecipients) {
            deliveries.push({ address: dest, recipientName: rName, channel: 'email', status: 'disabled' });
            await recordAuditDispatchLogToSupabase({
              audit_run_id: auditId,
              recipient_id: r.id,
              recipient_name: rName,
              channel: 'email',
              destination: dest,
              status: 'disabled',
            });
            continue;
          }

          const sendResult: EmailSendResult = await this.emailService.sendReport(dest, data, pdfBuffer);
          const finalStatus: 'sent' | 'failed' | 'configuration_required' = sendResult.success
            ? 'sent'
            : sendResult.status === 'configuration_required'
            ? 'configuration_required'
            : 'failed';
          const dispatchStatus: 'delivered' | 'failed' | 'configuration_required' = sendResult.success
            ? 'delivered'
            : sendResult.status === 'configuration_required'
            ? 'configuration_required'
            : 'failed';

          deliveries.push({
            address: dest,
            recipientName: rName,
            channel: 'email',
            status: finalStatus,
            ...(sendResult.error ? { error: sendResult.error } : {}),
            ...(sendResult.messageId ? { messageId: sendResult.messageId } : {}),
            provider: sendResult.provider,
          });

          await recordAuditDispatchLogToSupabase({
            audit_run_id: auditId,
            recipient_id: r.id,
            recipient_name: rName,
            channel: 'email',
            destination: dest,
            status: dispatchStatus,
            provider: sendResult.provider,
            provider_message_id: sendResult.messageId,
            error_message: sendResult.error,
          });
        } else if (r.channel === 'whatsapp') {
          if (!isWhatsappEnabled && !options.overrideRecipients) {
            deliveries.push({ address: dest, recipientName: rName, channel: 'whatsapp', status: 'disabled' });
            await recordAuditDispatchLogToSupabase({
              audit_run_id: auditId,
              recipient_id: r.id,
              recipient_name: rName,
              channel: 'whatsapp',
              destination: dest,
              status: 'disabled',
            });
            continue;
          }

          const waResult: WhatsAppSendResult = await this.waService.sendSummary(dest, data);
          const finalStatus: 'sent' | 'failed' | 'configuration_required' = waResult.success
            ? 'sent'
            : waResult.status === 'configuration_required'
            ? 'configuration_required'
            : 'failed';
          const waDispatchStatus: 'delivered' | 'failed' | 'configuration_required' = waResult.success
            ? 'delivered'
            : waResult.status === 'configuration_required'
            ? 'configuration_required'
            : 'failed';

          deliveries.push({
            address: dest,
            recipientName: rName,
            channel: 'whatsapp',
            status: finalStatus,
            ...(waResult.error ? { error: waResult.error } : {}),
            ...(waResult.messageId ? { messageId: waResult.messageId } : {}),
            provider: 'whatsapp_cloud',
          });

          await recordAuditDispatchLogToSupabase({
            audit_run_id: auditId,
            recipient_id: r.id,
            recipient_name: rName,
            channel: 'whatsapp',
            destination: dest,
            status: waDispatchStatus,
            provider: 'whatsapp_cloud',
            provider_message_id: waResult.messageId,
            error_message: waResult.error,
          });
        }
      }

      // 9. Update Audit Run Status in Supabase
      await updateDailyAuditRunInSupabase(auditId, {
        status: 'completed',
        summary_json: data,
        pdf_path: publicPdfUrl,
        pdf_filename: pdfFilename,
        reconciled: isReconciled,
        discrepancy_amount: Math.abs(data.cashRegister?.discrepancy || 0),
        completed_at: new Date().toISOString(),
      });

      await recordAuditExecutionLogToSupabase({
        audit_run_id: auditId,
        event_type: 'AUDIT_COMPLETED',
        event_details: `Completed in-full. Reconciled=${isReconciled}. Delivered to ${deliveries.length} recipient(s).`,
      });

      // 10. Record in System Audit Trail
      repo.recordAuditLog({
        action: 'EXECUTE_NIGHT_AUDIT',
        entityType: 'system',
        entityId: auditId,
        details: `Night Audit (${runType}) executed for ${businessDate}. PDF generated (${pdfFilename}). Dispatched to ${deliveries.length} recipient(s).`,
        userName: triggeredBy === 'system' ? 'Automated Cron Engine' : triggeredBy,
        userRole: 'System',
        userId: 'stf-sys-audit',
      });

      return {
        success: true,
        businessDate,
        auditId,
        data,
        deliveries,
        pdfPath: publicPdfUrl,
        pdfFilename,
        sha256: sha256Checksum,
      };
    } catch (err: any) {
      console.error('[NIGHT AUDIT EXECUTION ERROR]', err);
      await updateDailyAuditRunInSupabase(auditId, {
        status: 'failed',
        error_log: err.message || 'Night audit execution failure',
        completed_at: new Date().toISOString(),
      });
      await recordAuditExecutionLogToSupabase({
        audit_run_id: auditId,
        event_type: 'AUDIT_FAILED',
        event_details: `Execution failed: ${err.message}`,
      });
      throw err;
    } finally {
      if (pgLockClient) {
        try {
          if (runType === 'scheduled') {
            await pgLockClient.query(`SELECT pg_advisory_unlock($1);`, [lockKey]).catch(() => {});
          }
          pgLockClient.release();
        } catch {}
      }
    }
  }

  public getChannelHealth() {
    return {
      email: this.emailService.getServiceHealth(),
      whatsapp: this.waService.getServiceHealth(),
    };
  }
}
