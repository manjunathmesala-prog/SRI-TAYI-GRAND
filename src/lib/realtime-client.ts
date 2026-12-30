'use client';

import { useEffect, useState, useRef } from 'react';
import { RealtimeEventType, RealtimeMessage } from '@/types';
import { authStorage } from './auth-storage';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

interface UseRealtimeSyncOptions {
  onEvent?: (event: RealtimeMessage) => void;
  onRefresh?: () => void;
  filterTypes?: RealtimeEventType[];
  enabled?: boolean;
}

// ==============================================================================
// GLOBAL BROWSER SINGLETON REALTIME SSE CLIENT
// Maintains exactly ONE EventSource connection shared across the entire app.
// Eliminates HTTP/1.1 socket exhaustion and makes route navigation instantaneous.
// ==============================================================================

type RealtimeListener = {
  id: string;
  onEvent?: (event: RealtimeMessage) => void;
  onRefresh?: () => void;
  filterTypes?: Set<RealtimeEventType>;
};

let authRedirectScheduled = false;

export function handleExpiredStaffSession(redirectToLogin = true): void {
  if (typeof window === 'undefined') return;
  authStorage.clearSession();
  if (!redirectToLogin || authRedirectScheduled) return;
  if (window.location.pathname.startsWith('/admin/login')) return;
  authRedirectScheduled = true;
  const target = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/admin/login?reason=session_expired&redirect=${target}`);
}

export async function parseAdminResponseError(res: Response, fallbackMessage: string): Promise<string> {
  let msg = fallbackMessage;
  try {
    const data = await res.clone().json();
    if (data?.error) msg = String(data.error);
  } catch {}
  if (res.status === 401 || msg.toLowerCase().includes('valid staff session required')) {
    handleExpiredStaffSession(false);
    return 'Staff session expired. Please sign in again to continue.';
  }
  return msg;
}

class RealtimeSingleton {
  private es: EventSource | null = null;
  private status: ConnectionStatus = 'connecting';
  private listeners: Map<string, RealtimeListener> = new Map();
  private statusListeners: Set<(s: ConnectionStatus) => void> = new Set();
  private processedIds: Set<number> = new Set();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private backoffMs = 1000;
  private lastMessage: RealtimeMessage | null = null;
  private lastEventId = 0;

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getLastMessage(): RealtimeMessage | null {
    return this.lastMessage;
  }

  public getLastEventId(): number {
    return this.lastEventId;
  }

  public subscribeStatus(cb: (s: ConnectionStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => this.statusListeners.delete(cb);
  }

  public subscribe(listener: RealtimeListener): () => void {
    this.listeners.set(listener.id, listener);
    this.ensureConnected();
    return () => {
      this.listeners.delete(listener.id);
    };
  }

  private setStatus(s: ConnectionStatus) {
    if (this.status !== s) {
      this.status = s;
      this.statusListeners.forEach((cb) => {
        try { cb(s); } catch {}
      });
    }
  }

  public ensureConnected() {
    if (typeof window === 'undefined') return;
    if (this.es && (this.es.readyState === EventSource.OPEN || this.es.readyState === EventSource.CONNECTING)) {
      return;
    }

    if (this.es) {
      try { this.es.close(); } catch {}
      this.es = null;
    }

    const storedLastId = parseInt(sessionStorage.getItem('stg_last_event_id') || '0', 10);
    const streamUrl = `/api/realtime/stream?lastEventId=${storedLastId}`;

    this.setStatus(storedLastId > 0 ? 'reconnecting' : 'connecting');

    try {
      const es = new EventSource(streamUrl);
      this.es = es;

      es.onopen = () => {
        this.setStatus('connected');
        this.backoffMs = 1000;
      };

      const handleMsg = (event: MessageEvent, eventType: RealtimeEventType) => {
        try {
          const data: RealtimeMessage = JSON.parse(event.data);
          const evtId = data.eventId || (event.lastEventId ? parseInt(event.lastEventId, 10) : 0);

          if (evtId > 0) {
            if (this.processedIds.has(evtId)) return;
            this.processedIds.add(evtId);
            if (this.processedIds.size > 1000) {
              const first = Array.from(this.processedIds)[0];
              this.processedIds.delete(first);
            }
            this.lastEventId = evtId;
            sessionStorage.setItem('stg_last_event_id', evtId.toString());
          }

          const msgWithAliases: RealtimeMessage = {
            ...data,
            type: data.type || data.eventType || eventType,
            eventType: data.eventType || data.type || eventType,
          };

          this.lastMessage = msgWithAliases;

          // Invalidate client-side full state and cashbook caches on any real-time mutation
          adminOperations.invalidateFullState();
          cashbookClient.invalidate();

          // Notify all registered listeners
          this.listeners.forEach((sub) => {
            if (!sub.filterTypes || sub.filterTypes.has(msgWithAliases.eventType)) {
              if (sub.onEvent) {
                try { sub.onEvent(msgWithAliases); } catch {}
              }
              if (sub.onRefresh) {
                try { sub.onRefresh(); } catch {}
              }
            }
          });
        } catch {}
      };

      const allEventTypes: RealtimeEventType[] = [
        'booking_created',
        'booking_updated',
        'walk_in_created',
        'room_assigned',
        'check_in',
        'check_out',
        'payment_recorded',
        'expense_created',
        'expense_deleted',
        'daily_closing',
        'housekeeping_updated',
        'rfid_event',
        'cash_shift_opened',
        'cash_shift_closed',
        'cash_transaction_created',
        'cash_transaction_deleted',
        'maintenance_ticket_created',
        'maintenance_ticket_updated',
        'maintenance_ticket_deleted',
        'folio_charge_added',
        'folio_charge_deleted',
        'stay_extended',
        'full_sync',
      ];

      allEventTypes.forEach((type) => {
        es.addEventListener(type, (e) => handleMsg(e, type));
      });

      es.onerror = () => {
        this.setStatus('reconnecting');
        try { es.close(); } catch {}
        this.es = null;

        // Probe auth once before infinite SSE reconnect loop if session expired
        fetch('/api/admin/auth', { cache: 'no-store', credentials: 'same-origin' })
          .then((res) => {
            if (res.status === 401) {
              this.setStatus('offline');
              handleExpiredStaffSession(true);
              return;
            }
            const delay = Math.min(this.backoffMs, 10000);
            this.backoffMs *= 1.5;
            if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
              this.ensureConnected();
            }, delay);
          })
          .catch(() => {
            const delay = Math.min(this.backoffMs, 10000);
            this.backoffMs *= 1.5;
            if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
              this.ensureConnected();
            }, delay);
          });
      };
    } catch {
      this.setStatus('offline');
    }
  }

  public reconnect() {
    this.backoffMs = 1000;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.es) {
      try { this.es.close(); } catch {}
      this.es = null;
    }
    this.ensureConnected();
  }
}

// Global browser instance
const realtimeSingleton = new RealtimeSingleton();

export function useRealtimeSync(options: UseRealtimeSyncOptions = {}) {
  const { onEvent, onRefresh, filterTypes, enabled = true } = options;
  const [status, setStatus] = useState<ConnectionStatus>(realtimeSingleton.getStatus());
  const [lastMessage, setLastMessage] = useState<RealtimeMessage | null>(realtimeSingleton.getLastMessage());
  const [lastEventId, setLastEventId] = useState<number>(realtimeSingleton.getLastEventId());

  const listenerIdRef = useRef<string>(Math.random().toString(36).slice(2));

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const filterTypesKey = filterTypes ? filterTypes.join(',') : '';
  const filterSetRef = useRef<Set<RealtimeEventType> | undefined>(
    filterTypes ? new Set(filterTypes) : undefined
  );
  useEffect(() => {
    filterSetRef.current = filterTypes ? new Set(filterTypes) : undefined;
  }, [filterTypesKey, filterTypes]);

  useEffect(() => {
    if (!enabled) return;

    const unsubStatus = realtimeSingleton.subscribeStatus(setStatus);
    const unsubMessage = realtimeSingleton.subscribe({
      id: listenerIdRef.current,
      onEvent: (msg) => {
        setLastMessage(msg);
        setLastEventId(realtimeSingleton.getLastEventId());
        if (onEventRef.current) onEventRef.current(msg);
      },
      onRefresh: () => {
        if (onRefreshRef.current) onRefreshRef.current();
      },
      filterTypes: filterSetRef.current,
    });

    return () => {
      unsubStatus();
      unsubMessage();
    };
  }, [enabled]);

  return {
    status,
    isConnected: status === 'connected',
    lastEventId,
    lastMessage,
    lastEvent: lastMessage,
    reconnect: () => realtimeSingleton.reconnect(),
  };
}

// ==============================================================================
// AUTHORITATIVE ADMIN OPERATIONS CLIENT HELPER (WITH IN-MEMORY SWR CACHE)
// ==============================================================================

export function getAdminHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (typeof window !== 'undefined') {
    const token = authStorage.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }
  return headers;
}

let cachedFullState: any = null;
let cachedFullStateTimestamp = 0;
const FULL_STATE_TTL_MS = 25000; // 25s TTL, invalidated instantly on SSE events or mutations
let pendingFullStatePromise: Promise<any> | null = null;

// Deduplicated Cashbook Client
export interface CashbookStatusSummary {
  balance: number;
  hasActiveShift: boolean;
}

let cachedCashBalance: number | null = null;
let cachedHasActiveShift: boolean | null = null;
let cachedCashBalanceTimestamp = 0;
let pendingCashStatusPromise: Promise<CashbookStatusSummary | null> | null = null;

export const cashbookClient = {
  invalidate() {
    cachedCashBalance = null;
    cachedHasActiveShift = null;
    cachedCashBalanceTimestamp = 0;
  },

  setBalance(bal: number, hasActiveShift?: boolean) {
    cachedCashBalance = typeof bal === 'number' ? bal : 0;
    if (typeof hasActiveShift === 'boolean') {
      cachedHasActiveShift = hasActiveShift;
    }
    cachedCashBalanceTimestamp = Date.now();
  },

  async getStatus(force = false): Promise<CashbookStatusSummary | null> {
    const now = Date.now();
    if (
      !force &&
      cachedCashBalance !== null &&
      cachedHasActiveShift !== null &&
      now - cachedCashBalanceTimestamp < 15000
    ) {
      return {
        balance: cachedCashBalance,
        hasActiveShift: cachedHasActiveShift,
      };
    }

    if (pendingCashStatusPromise && !force) {
      return pendingCashStatusPromise;
    }

    pendingCashStatusPromise = (async (): Promise<CashbookStatusSummary | null> => {
      try {
        const res = await fetch('/api/admin/cashbook', {
          headers: getAdminHeaders(),
        });
        const data = await res.json();
        if (data.success && typeof data.balance === 'number') {
          const resolvedBalance: number = data.balance;
          const resolvedActive = Boolean(data.activeShift);
          cachedCashBalance = resolvedBalance;
          cachedHasActiveShift = resolvedActive;
          cachedCashBalanceTimestamp = Date.now();
          return {
            balance: resolvedBalance,
            hasActiveShift: resolvedActive,
          };
        }
        return cachedCashBalance !== null && cachedHasActiveShift !== null
          ? { balance: cachedCashBalance, hasActiveShift: cachedHasActiveShift }
          : null;
      } catch {
        return cachedCashBalance !== null && cachedHasActiveShift !== null
          ? { balance: cachedCashBalance, hasActiveShift: cachedHasActiveShift }
          : null;
      } finally {
        pendingCashStatusPromise = null;
      }
    })();

    return pendingCashStatusPromise;
  },

  async getBalance(force = false): Promise<number | null> {
    const status = await this.getStatus(force);
    return status ? status.balance : cachedCashBalance;
  },
};

export const adminOperations = {
  invalidateFullState() {
    cachedFullState = null;
    cachedFullStateTimestamp = 0;
  },

  async fetchFullState(force = false) {
    const now = Date.now();
    if (!force && cachedFullState && (now - cachedFullStateTimestamp < FULL_STATE_TTL_MS)) {
      return cachedFullState;
    }

    if (pendingFullStatePromise && !force) {
      return pendingFullStatePromise;
    }

    pendingFullStatePromise = (async () => {
      try {
        const res = await fetch('/api/admin/operations', {
          headers: getAdminHeaders(),
        });
        if (!res.ok) {
          const errMsg = await parseAdminResponseError(res, `HTTP ${res.status}: Failed to fetch authoritative state`);
          throw new Error(errMsg);
        }
        const data = await res.json();
        cachedFullState = data;
        cachedFullStateTimestamp = Date.now();
        return data;
      } finally {
        pendingFullStatePromise = null;
      }
    })();

    return pendingFullStatePromise;
  },

  async checkIn(params: {
    bookingReference: string;
    roomId?: string;
    roomNumber?: string;
    roomNumbers?: string[];
    issueRfid?: boolean;
    staffName?: string;
    idProofType?: string;
    idProofNumber?: string;
    nationality?: string;
    cityOfOrigin?: string;
    purposeOfVisit?: string;
    collectPayment?: boolean;
    paymentAmount?: number;
    paymentMethod?: string;
    paymentReference?: string;
    cardUid?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'check_in', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Check-in failed');
    adminOperations.invalidateFullState();
    if (params.collectPayment) {
      cashbookClient.invalidate();
    }
    return data;
  },

  async checkOut(params: {
    bookingReference: string;
    roomNumbers?: string[];
    additionalCharges?: number;
    chargeDescription?: string;
    settlementMethod?: string;
    settlementAmount?: number;
    settlementRef?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'check_out', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Check-out failed');
    adminOperations.invalidateFullState();
    cashbookClient.invalidate();
    return data;
  },

  async cancelCheckout(params: {
    bookingReference: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'cancel_checkout', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Cancel checkout failed');
    adminOperations.invalidateFullState();
    return data;
  },

  async changeRoom(params: {
    bookingReference: string;
    toRoomIdOrNumber: string;
    reasonCategory: string;
    reasonNotes: string;
    createMaintenanceTicket?: boolean;
    oldRoomAction?: 'maintenance' | 'cleaning';
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'change_room', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Room change failed');
    adminOperations.invalidateFullState();
    return data;
  },

  async assignRoom(params: {
    roomId?: string;
    roomNumbers?: string[];
    bookingReference: string;
    guestName?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'assign_room', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Room allocation failed');
    adminOperations.invalidateFullState();
    return data;
  },

  async addExtraRoom(params: {
    bookingReference: string;
    roomId?: string;
    roomNumber?: string;
    categoryId?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'add_extra_room', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add extra room');
    adminOperations.invalidateFullState();
    return data;
  },

  async removeRoom(params: {
    bookingReference: string;
    roomNumber: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'remove_room', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove room');
    adminOperations.invalidateFullState();
    return data;
  },

  async updateHousekeeping(params: {
    roomId: string;
    housekeepingStatus: string;
    operationalStatus?: string;
    notes?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'housekeeping', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Housekeeping update failed');
    adminOperations.invalidateFullState();
    return data;
  },

  async updateBookingStatus(params: {
    bookingReference: string;
    status: string;
    notes?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'booking_status', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Booking status update failed');
    adminOperations.invalidateFullState();
    return data;
  },

  async recordPayment(params: {
    bookingReference: string;
    guestName: string;
    amount: number;
    paymentMethod: string;
    paymentPurpose?: 'advance' | 'balance' | 'full';
    paymentReference?: string;
    pricingMode?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'record_payment', ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Payment recording failed');
    adminOperations.invalidateFullState();
    cashbookClient.invalidate();
    return data;
  },

  async fetchFolioCharges(bookingIdOrRef: string) {
    const res = await fetch(`/api/admin/bookings/${encodeURIComponent(bookingIdOrRef)}/charges`, {
      headers: getAdminHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch folio charges');
    return data;
  },

  async addFolioCharge(bookingIdOrRef: string, params: {
    category: string;
    description: string;
    amount: number;
    tax_rate?: number;
    posted_by?: string;
  }) {
    const res = await fetch(`/api/admin/bookings/${encodeURIComponent(bookingIdOrRef)}/charges`, {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add folio charge');
    adminOperations.invalidateFullState();
    return data;
  },

  async deleteFolioCharge(bookingIdOrRef: string, chargeId: string) {
    const res = await fetch(`/api/admin/bookings/${encodeURIComponent(bookingIdOrRef)}/charges?chargeId=${encodeURIComponent(chargeId)}`, {
      method: 'DELETE',
      headers: getAdminHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to delete folio charge');
    adminOperations.invalidateFullState();
    return data;
  },

  async deleteBooking(bookingReference: string) {
    const res = await fetch(`/api/admin/bookings?bookingReference=${encodeURIComponent(bookingReference)}`, {
      method: 'DELETE',
      headers: getAdminHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to delete booking');
    adminOperations.invalidateFullState();
    return data;
  },

  async statutoryWalkIn(params: {
    channelMode?: 'direct' | 'ota';
    otaPlatform?: string;
    otaPlatformName?: string;
    otaVoucherId?: string;
    otaExternalConfirmationNo?: string;
    otaPaymentResponsibility?: 'prepaid_by_ota' | 'pay_at_hotel';
    otaPaymentReference?: string;
    otaTotalAmount?: number;
    idempotencyKey?: string;
    guestName: string;
    guestPhone: string;
    guestEmail?: string;
    nationality?: string;
    cityOfOrigin?: string;
    idProofType?: string;
    idProofNumber?: string;
    purposeOfVisit?: string;
    categoryId?: string;
    roomNumber?: string;
    rooms?: Array<{
      categoryId: string;
      roomNumber?: string;
      roomId?: string;
      customRate?: number;
      adultsCount?: number;
      childrenCount?: number;
    }>;
    checkInDate: string;
    checkOutDate: string;
    adultsCount?: number;
    childrenCount?: number;
    baseTariff?: number;
    isTariffOverridden?: boolean;
    tariffOverrideReason?: string;
    discountAmount?: number;
    discountReason?: string;
    confirmFullDiscount?: boolean;
    addOnChargesAmount?: number;
    paymentMethod: string;
    pricingMode?: string;
    amountCollected?: number;
    paymentReference?: string;
    issueKeycard?: boolean;
    instantCheckIn?: boolean;
    cardUid?: string;
    specialRequests?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'statutory_walk_in', ...params }),
    });
    if (!res.ok) {
      const errMsg = await parseAdminResponseError(res, 'Statutory walk-in registration failed');
      throw new Error(errMsg);
    }
    const data = await res.json();
    adminOperations.invalidateFullState();
    cashbookClient.invalidate();
    return data;
  },

  async createBooking(bookingData: any, actor = 'Front Desk') {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'create_booking', bookingData, actor }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create booking');
    adminOperations.invalidateFullState();
    return data;
  },

  async assignHousekeeper(roomId: string, staffId: string, staffName: string) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/housekeeping', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'assign_housekeeper', roomId, staffId, staffName }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to assign housekeeper');
    adminOperations.invalidateFullState();
    return data;
  },

  async completeHousekeepingTurnaround(params: {
    roomId: string;
    checklist: any;
    inspectedBy?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/housekeeping', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'complete_turnaround',
        roomId: params.roomId,
        checklist: params.checklist,
        inspectedBy: params.inspectedBy,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to complete turnaround inspection');
    adminOperations.invalidateFullState();
    return data;
  },

  async checkExtensionAvailability(params: {
    bookingReference: string;
    newCheckOutDate: string;
    targetRoomNumber?: string;
  }) {
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'check_extension_availability',
        ...params,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to check extension availability');
    return data;
  },

  async extendStay(params: {
    bookingReference: string;
    newCheckOutDate: string;
    additionalNights?: number;
    dailyRoomCharge?: number;
    taxRate?: number;
    pricingMode?: string;
    paidNow?: number;
    paymentMethod?: string;
    reason?: string;
    targetRoomNumber?: string;
    idempotencyKey?: string;
    staffName?: string;
  }) {
    adminOperations.invalidateFullState();
    const res = await fetch('/api/admin/operations', {
      method: 'POST',
      headers: getAdminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'extend_stay',
        ...params,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to extend stay');
    adminOperations.invalidateFullState();
    cashbookClient.invalidate();
    return data;
  },
};
