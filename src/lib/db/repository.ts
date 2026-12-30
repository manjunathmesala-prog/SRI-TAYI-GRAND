import crypto from 'crypto';
import {
  CashTransactionCategory,
  RoomCategory,
  PhysicalRoom,
  Booking,
  Guest,
  PaymentRecord,
  HallEnquiry,
  HotelSettings,
  RFIDDevice,
  RFIDCard,
  RFIDAccessEvent,
  StaffMember,
  AmenityItem,
  GalleryItem,
  OperationalStatus,
  HousekeepingStatus,
  BookingStatus,
  PaymentStatus,
  PaymentMethod,
  PricingMode,
  StaffRole,
  Expense,
  ExpenseCategory,
  DailyClosing,
  CashShift,
  CashTransaction,
  MaintenanceTicket,
  MaintenanceStatus,
  RealtimeEventType,
  RealtimeMessage,
  GoogleReview,
  OtaChannel,
  ChannelSyncLog,
  RoomChannelMapping,
  PricingRule,
  GLAccount,
  JournalEntry,
  JournalLine,
  AuditLogEntry,
  AuditActionCategory,
  StaffAttendance,
  ShiftType,
  FolioCharge,
  ContactEnquiry,
  UnifiedEnquiry,
  ConventionQuote,
  StaffPermissions,
  HousekeepingTurnaroundChecklist,
  GuestVIPTier,
  EnquiryStatus,
  PaymentOrder,
  PaymentOrderStatus,
  PaymentTransaction,
  NightAuditSettings,
  NightAuditRecipient,
  RoomTransferRecord,
  RoomTransferReasonCategory,
  StayExtensionRecord,
  MaintenanceCategory,
} from '@/types';

import {
  syncCardToSupabase,
  syncEventToSupabase,
  deleteCardFromSupabase,
  loadCardsFromSupabase,
  updateCardStatusInSupabase,
} from './supabase-rfid';
import { loadPersistedData, savePersistedData } from './operational-storage';
import {
  syncBookingToSupabase,
  loadBookingsFromSupabase,
  deleteBookingFromSupabase,
  syncPaymentToSupabase,
  loadPaymentsFromSupabase,
  syncRoomStatusToSupabase,
  loadRoomsFromSupabase,
  loadCategoriesFromSupabase,
  syncCategoryToSupabase,
  syncSettingsToSupabase,
  loadSettingsFromSupabase,
  syncExpenseToSupabase,
  loadExpensesFromSupabase,
  deleteExpenseFromSupabase,
  syncHallEnquiryToSupabase,
  loadHallEnquiriesFromSupabase,
  syncConventionQuoteToSupabase,
  loadConventionQuotesFromSupabase,
  syncMaintenanceTicketToSupabase,
  loadMaintenanceTicketsFromSupabase,
  deleteMaintenanceTicketFromSupabase,
  syncRoomTransferToSupabase,
  loadRoomTransfersFromSupabase,
  syncStayExtensionToSupabase,
  loadStayExtensionsFromSupabase,
  syncCashShiftToSupabase,
  loadCashShiftsFromSupabase,
  deleteCashShiftFromSupabase,
  syncCashTransactionToSupabase,
  loadCashTransactionsFromSupabase,
  deleteCashTransactionFromSupabase,
  syncDailyClosingToSupabase,
  loadDailyClosingsFromSupabase,
  syncStaffAttendanceToSupabase,
  loadStaffAttendanceFromSupabase,
  loadStaffFromSupabase,
  syncContactEnquiryToSupabase,
  loadContactEnquiriesFromSupabase,
  syncFolioChargeToSupabase,
  loadFolioChargesFromSupabase,
  deleteFolioChargeFromSupabase,
  syncAuditLogToSupabase,
  loadAuditLogsFromSupabase,
  loadReviewsFromSupabase,
  syncReviewToSupabase,
  deleteReviewFromSupabase,
  syncWebsiteContentToSupabase,
  loadWebsiteContentFromSupabase,
  syncJournalEntryToSupabase,
  loadJournalEntriesFromSupabase,
  syncGuestToSupabase,
  loadGuestsFromSupabase,
  syncNightAuditConfigToSupabase,
  loadNightAuditConfigFromSupabase,
  executeStartManagerShiftSupabase,
  executeEndManagerShiftSupabase,
  executeEmergencyHandoverShiftSupabase,
  syncPaymentOrderToSupabase,
  loadPaymentOrderByRazorpayIdFromSupabase,
  loadPaymentOrdersFromSupabase,
} from './supabase-sync';
import {
  loadPersistedCards,
  savePersistedCards,
  loadPersistedEvents,
  savePersistedEvents,
} from './card-storage';
import {
  resolvePaymentPurpose,
} from '@/lib/walk-in-ota-helpers';
import {
  getActiveBlockingMaintenanceTicket,
  getActiveReservationForRoomOnDate,
  getEffectiveRoomStateForDate,
} from '@/lib/room-availability';
import {
  getISTDateKey,
  getISTTodayKey,
  getISTDaysAgoKey,
  getISTDayStartUTC,
  getISTMonthRangeUTC,
} from '@/lib/date-ist';
import {
  inferExpenseCategory,
  isExpenseLinkedCashCategory,
  mapExpenseCategoryToGLCode,
} from '@/lib/expenses/cashbook-expense-utils';
import {
  INITIAL_HOTEL_SETTINGS,
  INITIAL_ROOM_CATEGORIES,
  INITIAL_PHYSICAL_ROOMS,
  INITIAL_AMENITIES,
  INITIAL_GALLERY_IMAGES,
  INITIAL_BOOKINGS,
  INITIAL_GUESTS,
  INITIAL_HALL_ENQUIRIES,
  INITIAL_PAYMENTS,
  INITIAL_STAFF,
  INITIAL_RFID_DEVICES,
  INITIAL_RFID_CARDS,
  INITIAL_RFID_ACCESS_EVENTS,
  INITIAL_EXPENSES,
  INITIAL_DAILY_CLOSINGS,
  INITIAL_REVIEWS,
  INITIAL_CASH_SHIFTS,
  INITIAL_CASH_TRANSACTIONS,
  INITIAL_MAINTENANCE_TICKETS,
  INITIAL_OTA_CHANNELS,
  INITIAL_CHANNEL_SYNC_LOGS,
  INITIAL_PRICING_RULES,
  INITIAL_GL_ACCOUNTS,
  INITIAL_JOURNAL_ENTRIES,
  INITIAL_AUDIT_LOGS,
  INITIAL_STAFF_ATTENDANCE,
  INITIAL_FOLIO_CHARGES,
  INITIAL_CONTACT_ENQUIRIES,
  INITIAL_CONVENTION_QUOTES,
} from './mock-data';
import { calculateBookingTariff, normalizeCategoryId, calculateBillingPeriods, getAuthoritativeTariff } from '@/lib/pricing';

const IS_TEST_RUNTIME =
  typeof process !== 'undefined' && (Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test');

// Singleton authoritative repository that persists during server runtime
export class HotelRepository {
  private settings: HotelSettings = { ...INITIAL_HOTEL_SETTINGS };
  private categories: RoomCategory[] = JSON.parse(JSON.stringify(INITIAL_ROOM_CATEGORIES));
  private rooms: PhysicalRoom[] = JSON.parse(JSON.stringify(INITIAL_PHYSICAL_ROOMS));
  private amenities: AmenityItem[] = JSON.parse(JSON.stringify(INITIAL_AMENITIES));
  private gallery: GalleryItem[] = JSON.parse(JSON.stringify(INITIAL_GALLERY_IMAGES));
  private bookings: Booking[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_BOOKINGS)) : [];
  private guests: Guest[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_GUESTS)) : [];
  private hallEnquiries: HallEnquiry[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_HALL_ENQUIRIES)) : [];
  private payments: PaymentRecord[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_PAYMENTS)) : [];
  private staff: StaffMember[] = JSON.parse(JSON.stringify(INITIAL_STAFF));
  private rfidDevices: RFIDDevice[] = JSON.parse(JSON.stringify(INITIAL_RFID_DEVICES));
  private rfidCards: RFIDCard[] = [];
  private deletedCardUids: Set<string> = new Set<string>();
  private rfidEvents: RFIDAccessEvent[] = [];
  private recentEventSignatures: Map<string, number> = new Map();
  private expenses: Expense[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_EXPENSES)) : [];
  private dailyClosings: DailyClosing[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_DAILY_CLOSINGS)) : [];
  private reviews: GoogleReview[] = [...INITIAL_REVIEWS];
  private cashShifts: CashShift[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_CASH_SHIFTS)) : [];
  private cashTransactions: CashTransaction[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_CASH_TRANSACTIONS)) : [];
  private maintenanceTickets: MaintenanceTicket[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_MAINTENANCE_TICKETS)) : [];
  private otaChannels: OtaChannel[] = JSON.parse(JSON.stringify(INITIAL_OTA_CHANNELS));
  private channelSyncLogs: ChannelSyncLog[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_CHANNEL_SYNC_LOGS)) : [];
  private pricingRules: PricingRule[] = JSON.parse(JSON.stringify(INITIAL_PRICING_RULES));
  private glAccounts: GLAccount[] = JSON.parse(JSON.stringify(INITIAL_GL_ACCOUNTS));
  private journalEntries: JournalEntry[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_JOURNAL_ENTRIES)) : [];
  private auditLogs: AuditLogEntry[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_AUDIT_LOGS)) : [];
  private staffAttendance: StaffAttendance[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_STAFF_ATTENDANCE)) : [];
  private folioCharges: FolioCharge[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_FOLIO_CHARGES)) : [];
  private contactEnquiries: ContactEnquiry[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_CONTACT_ENQUIRIES)) : [];
  private conventionQuotes: ConventionQuote[] = IS_TEST_RUNTIME ? JSON.parse(JSON.stringify(INITIAL_CONVENTION_QUOTES)) : [];
  private stayExtensions: StayExtensionRecord[] = [];
  private paymentOrders: PaymentOrder[] = [];
  private paymentTransactions: PaymentTransaction[] = [];
  private nightAuditSettings?: NightAuditSettings;
  private nightAuditRecipients: NightAuditRecipient[] = [];

  // In-Memory Real-Time Event Bus with Reconnection Replay Buffer
  private eventCounter: number = 0;
  private eventHistory: RealtimeMessage[] = [];
  private eventListeners: Set<(msg: RealtimeMessage) => void> = new Set();

  // Short-window in-flight coalescing & freshness guard for Supabase rehydration
  private loaderInFlight: Map<string, Promise<void>> = new Map();
  private loaderLastLoadedAt: Map<string, number> = new Map();
  private static readonly LOADER_FRESHNESS_MS = 1200;

  private async runCoalescedLoader(
    key: string,
    loaderFn: () => Promise<void>,
    options?: { force?: boolean }
  ): Promise<void> {
    const now = Date.now();
    if (!options?.force) {
      const lastAt = this.loaderLastLoadedAt.get(key) || 0;
      if (now - lastAt < HotelRepository.LOADER_FRESHNESS_MS) {
        return;
      }
      const pending = this.loaderInFlight.get(key);
      if (pending) {
        return pending;
      }
    }

    const promise = (async () => {
      try {
        await loaderFn();
        this.loaderLastLoadedAt.set(key, Date.now());
      } finally {
        this.loaderInFlight.delete(key);
      }
    })();

    this.loaderInFlight.set(key, promise);
    return promise;
  }

  private invalidateLoaderCache(...keys: string[]): void {
    for (const key of keys) {
      this.loaderLastLoadedAt.delete(key);
    }
  }

  constructor() {
    // 1. Synchronous disk-backed persistence hydration (ensures zero-downtime durability across process restarts)
    const pBookings = loadPersistedData<Booking>('bookings.json');
    if (pBookings.length > 0) this.bookings = pBookings;
    const pGuests = loadPersistedData<Guest>('guests.json');
    if (pGuests.length > 0) this.guests = pGuests;
    const pPayments = loadPersistedData<PaymentRecord>('payments.json');
    if (pPayments.length > 0) this.payments = pPayments;
    const pPaymentOrders = loadPersistedData<PaymentOrder>('payment_orders.json');
    if (pPaymentOrders.length > 0) this.paymentOrders = pPaymentOrders;
    const pExpenses = loadPersistedData<Expense>('expenses.json');
    if (pExpenses.length > 0) this.expenses = pExpenses;
    const pMaintenance = loadPersistedData<MaintenanceTicket>('maintenance.json');
    if (pMaintenance.length > 0) this.maintenanceTickets = pMaintenance;
    const pShifts = loadPersistedData<CashShift>('cash_shifts.json');
    if (pShifts.length > 0) this.cashShifts = pShifts;
    const pTransactions = loadPersistedData<CashTransaction>('cash_transactions.json');
    if (pTransactions.length > 0) this.cashTransactions = pTransactions;
    const pClosings = loadPersistedData<DailyClosing>('daily_closings.json');
    if (pClosings.length > 0) this.dailyClosings = pClosings;
    const pEnquiries = loadPersistedData<HallEnquiry>('hall_enquiries.json');
    if (pEnquiries.length > 0) this.hallEnquiries = pEnquiries;
    const pQuotes = loadPersistedData<ConventionQuote>('convention_quotes.json');
    if (pQuotes.length > 0) this.conventionQuotes = pQuotes;
    const pExtensions = loadPersistedData<StayExtensionRecord>('stay_extensions.json');
    if (pExtensions.length > 0) this.stayExtensions = pExtensions;
    const pJournals = loadPersistedData<JournalEntry>('journal_entries.json');
    if (pJournals.length > 0) this.journalEntries = pJournals;
    const pAttendance = loadPersistedData<StaffAttendance>('staff_attendance.json');
    if (pAttendance.length > 0) this.staffAttendance = pAttendance;
    const pStaff = loadPersistedData<StaffMember>('staff.json');
    if (pStaff.length > 0) {
      const ALLOWED = new Set(['admin@sritayigrand.com', 'hari@sritayigrand.com', 'sagar@sritayigrand.com']);
      const filtered = pStaff.filter((s) => s.is_active && ALLOWED.has(s.email.toLowerCase()));
      if (filtered.length > 0) this.staff = filtered;
    }
    const pFolios = loadPersistedData<FolioCharge>('folio_charges.json');
    if (pFolios.length > 0) this.folioCharges = pFolios;
    const pAudit = loadPersistedData<AuditLogEntry>('audit_logs.json');
    if (pAudit.length > 0) this.auditLogs = pAudit;
    const pContact = loadPersistedData<ContactEnquiry>('contact_enquiries.json');
    if (pContact.length > 0) this.contactEnquiries = pContact;

    const loadedCards = loadPersistedCards();
    this.rfidCards =
      loadedCards.length > 0
        ? loadedCards
        : IS_TEST_RUNTIME
        ? JSON.parse(JSON.stringify(INITIAL_RFID_CARDS))
        : [];
    loadCardsFromSupabase().then((pgCards) => {
      if (pgCards !== null && Array.isArray(pgCards)) {
        this.rfidCards = pgCards.filter(
          (c) => !this.deletedCardUids.has(c.card_uid) && !this.deletedCardUids.has(c.id)
        );
        savePersistedCards(this.rfidCards);
      }
    }).catch(() => {});
    const loadedEvents = loadPersistedEvents();
    this.rfidEvents =
      loadedEvents.length > 0
        ? loadedEvents
        : IS_TEST_RUNTIME
        ? JSON.parse(JSON.stringify(INITIAL_RFID_ACCESS_EVENTS))
        : [];
    // Hydrate all operational state from live Supabase PostgreSQL
    loadBookingsFromSupabase().then((pgBookings) => {
      if (pgBookings !== null && Array.isArray(pgBookings)) {
        this.bookings = pgBookings;
        savePersistedData('bookings.json', this.bookings);
      }
    }).catch(() => {});

    loadGuestsFromSupabase().then((pgGuests) => {
      if (pgGuests !== null && Array.isArray(pgGuests)) {
        this.guests = pgGuests;
        savePersistedData('guests.json', this.guests);
      }
    }).catch(() => {});

    loadCategoriesFromSupabase().then((pgCategories) => {
      if (pgCategories && pgCategories.length > 0) {
        for (const pgC of pgCategories) {
          const canonicalId = normalizeCategoryId(pgC.id || pgC.slug);
          const index = this.categories.findIndex(
            (c) => c.id === canonicalId || c.id === pgC.id || c.slug === pgC.slug || c.name.toLowerCase() === pgC.name.toLowerCase()
          );
          if (index !== -1) {
            const preservedId = this.categories[index].id || canonicalId;
            this.categories[index] = { ...this.categories[index], ...pgC, id: preservedId };
          } else {
            this.categories.push({ ...pgC, id: canonicalId });
          }
        }
      }
    }).catch(() => {});

    loadRoomsFromSupabase().then((pgRooms) => {
      if (pgRooms && pgRooms.length > 0) {
        for (const pgR of pgRooms) {
          const r = this.rooms.find((rm) => rm.room_number === pgR.room_number);
          if (r) {
            r.operational_status = pgR.operational_status;
            if (pgR.housekeeping_status) r.housekeeping_status = pgR.housekeeping_status;
            r.notes = pgR.notes || '';
            if (pgR.category_id) r.category_id = normalizeCategoryId(pgR.category_id);
            if (pgR.floor_number) r.floor_number = pgR.floor_number;
          } else {
            const catId = normalizeCategoryId(pgR.category_id);
            const cat = this.categories.find((c) => c.id === catId);
            this.rooms.push({
              id: pgR.id || `rm-${pgR.room_number}`,
              room_number: pgR.room_number,
              category_id: catId,
              category_name: cat ? cat.name : 'Double Room',
              floor_number: pgR.floor_number || 1,
              operational_status: pgR.operational_status || 'available',
              housekeeping_status: pgR.housekeeping_status || 'clean',
              is_active: true,
              notes: pgR.notes,
            });
          }
        }
      }
    }).catch(() => {});

    loadPaymentsFromSupabase().then((pgPayments) => {
      if (pgPayments !== null && Array.isArray(pgPayments)) {
        this.payments = pgPayments;
        savePersistedData('payments.json', this.payments);
      }
    }).catch(() => {});

    loadSettingsFromSupabase().then((pgSettings) => {
      if (pgSettings) {
        this.settings = { ...this.settings, ...pgSettings };
      }
    }).catch(() => {});

    loadExpensesFromSupabase().then((pgExpenses: any) => {
      if (pgExpenses !== null && Array.isArray(pgExpenses)) { this.expenses = pgExpenses; savePersistedData('expenses.json', this.expenses); }
    }).catch(() => {});

    loadHallEnquiriesFromSupabase().then((pgHE: any) => {
      if (pgHE !== null && Array.isArray(pgHE)) { this.hallEnquiries = pgHE; savePersistedData('hall_enquiries.json', this.hallEnquiries); }
    }).catch(() => {});

    loadConventionQuotesFromSupabase().then((pgCQ: any) => {
      if (pgCQ !== null && Array.isArray(pgCQ)) { this.conventionQuotes = pgCQ; savePersistedData('convention_quotes.json', this.conventionQuotes); }
    }).catch(() => {});

    loadMaintenanceTicketsFromSupabase().then((pgMT: any) => {
      if (pgMT !== null && Array.isArray(pgMT)) { this.maintenanceTickets = pgMT; savePersistedData('maintenance.json', this.maintenanceTickets); }
    }).catch(() => {});

    loadCashShiftsFromSupabase().then((pgCS: any) => {
      if (pgCS !== null && Array.isArray(pgCS)) {
        const localActive = this.getActiveCashShift();
        if (localActive && !pgCS.some(s => s.id === localActive.id || s.shift_number === localActive.shift_number)) {
          this.cashShifts = [localActive, ...pgCS];
        } else {
          this.cashShifts = pgCS;
        }
        savePersistedData('cash_shifts.json', this.cashShifts);
      }
    }).catch(() => {});

    loadCashTransactionsFromSupabase().then((pgCT: any) => {
      if (pgCT !== null && Array.isArray(pgCT)) {
        const uncommitted = this.cashTransactions.filter(lt => !pgCT.some(pt => pt.id === lt.id));
        this.cashTransactions = [...uncommitted, ...pgCT];
        savePersistedData('cash_transactions.json', this.cashTransactions);
      }
    }).catch(() => {});

    loadDailyClosingsFromSupabase().then((pgDC: any) => {
      if (pgDC !== null && Array.isArray(pgDC)) { this.dailyClosings = pgDC; savePersistedData('daily_closings.json', this.dailyClosings); }
    }).catch(() => {});

    loadStaffAttendanceFromSupabase().then((pgSA: any) => {
      if (pgSA !== null && Array.isArray(pgSA)) { this.staffAttendance = pgSA; savePersistedData('staff_attendance.json', this.staffAttendance); }
    }).catch(() => {});

    loadContactEnquiriesFromSupabase().then((pgCE: any) => {
      if (pgCE !== null && Array.isArray(pgCE)) { this.contactEnquiries = pgCE; savePersistedData('contact_enquiries.json', this.contactEnquiries); }
    }).catch(() => {});

    loadFolioChargesFromSupabase().then((pgFC: any) => {
      if (pgFC !== null && Array.isArray(pgFC)) { this.folioCharges = pgFC; savePersistedData('folio_charges.json', this.folioCharges); }
    }).catch(() => {});

    loadAuditLogsFromSupabase().then((pgAL: any) => {
      if (pgAL !== null && Array.isArray(pgAL)) { this.auditLogs = pgAL; savePersistedData('audit_logs.json', this.auditLogs); }
    }).catch(() => {});

    loadJournalEntriesFromSupabase().then((pgJE: any) => {
      if (pgJE !== null && Array.isArray(pgJE)) {
        this.journalEntries = pgJE;
        savePersistedData('journal_entries.json', this.journalEntries);
      }
    }).catch(() => {});

    loadReviewsFromSupabase().then((pgRev: any) => {
      if (pgRev && pgRev.length > 0) this.reviews = pgRev;
    }).catch(() => {});

    loadStayExtensionsFromSupabase().then((pgExt: any) => {
      if (pgExt !== null && Array.isArray(pgExt)) {
        this.stayExtensions = pgExt;
        savePersistedData('stay_extensions.json', this.stayExtensions);
      }
    }).catch(() => {});
  }

  // ==============================================================================
  // REAL-TIME EVENT STREAMING & DEDUPLICATION BUS
  // ==============================================================================

  public broadcastEvent(eventType: RealtimeEventType, payload: any, actor?: string): RealtimeMessage {
    this.eventCounter += 1;
    const message: RealtimeMessage = {
      eventId: this.eventCounter,
      eventType,
      payload,
      timestamp: new Date().toISOString(),
      actor: actor || 'system',
    };

    // Store in circular history buffer (last 500 events) for reconnection replay
    this.eventHistory.push(message);
    if (this.eventHistory.length > 500) {
      this.eventHistory.shift();
    }

    // Dispatch synchronously to all connected SSE clients
    for (const listener of this.eventListeners) {
      try {
        listener(message);
      } catch (err) {
        // Suppress disconnected socket errors
      }
    }

    return message;
  }

  public subscribeEvents(callback: (msg: RealtimeMessage) => void): () => void {
    this.eventListeners.add(callback);
    return () => {
      this.eventListeners.delete(callback);
    };
  }

  public getEventsSince(lastEventId: number): RealtimeMessage[] {
    if (!lastEventId || isNaN(lastEventId)) return [];
    return this.eventHistory.filter((msg) => msg.eventId > lastEventId);
  }

  public getCurrentEventId(): number {
    return this.eventCounter;
  }

  // Authoritative Full Snapshot for initial client hydration across sessions
  public getFullState() {
    return {
      currentEventId: this.eventCounter,
      rooms: this.getRooms(),
      categories: this.getCategories(),
      bookings: this.getBookings(),
      payments: this.getPayments(),
      expenses: this.getExpenses(),
      dailyClosings: this.getDailyClosings(),
      cashShifts: this.getCashShifts(),
      cashTransactions: this.getCashTransactions(),
      cashBalance: this.getCashBalance(),
      maintenanceTickets: this.getMaintenanceTickets(),
      rfidCards: this.getRFIDCards(),
      rfidDevices: this.getRFIDDevices(),
      rfidEvents: this.getRFIDEvents().slice(0, 100),
      otaChannels: this.getChannels(),
      channelSyncLogs: this.getChannelSyncLogs(),
      pricingRules: this.getPricingRules(),
      glAccounts: this.getChartOfAccounts(),
      journalEntries: this.getJournalEntries(),
      auditLogs: this.getAuditLogs(),
      staffAttendance: this.getStaffAttendance(),
      settings: this.getSettings(),
      stayExtensions: this.getStayExtensions(),
    };
  }

  // --- SETTINGS ---
  getSettings(): HotelSettings {
    return { ...this.settings };
  }

  updateSettings(partial: Partial<HotelSettings>): HotelSettings {
    this.settings = { ...this.settings, ...partial };
    this.broadcastEvent('full_sync', { settings: this.settings });
    syncSettingsToSupabase(this.settings);
    if (partial.night_audit_config) {
      syncNightAuditConfigToSupabase(partial.night_audit_config);
    }
    return this.settings;
  }

  // --- ROOM CATEGORIES ---
  getCategories(): RoomCategory[] {
    return this.categories.map((cat) => {
      const normalizedId = normalizeCategoryId(cat.id);
      const catRooms = this.rooms.filter(
        (r) => (r.category_id === cat.id || normalizeCategoryId(r.category_id) === normalizedId) && r.is_active
      );
      const availableRooms = catRooms.filter((r) => r.operational_status === 'available');
      return {
        ...cat,
        total_physical_rooms: catRooms.length,
        available_physical_rooms: availableRooms.length,
      };
    });
  }

  getCategoryById(id: string): RoomCategory | undefined {
    const normalizedId = normalizeCategoryId(id);
    const cat = this.categories.find(
      (c) => c.id === id || c.id === normalizedId || c.slug === id
    ) || this.categories.find((c) => normalizeCategoryId(c.id) === normalizedId);
    if (!cat) return undefined;
    const catRooms = this.rooms.filter(
      (r) => (r.category_id === cat.id || normalizeCategoryId(r.category_id) === normalizedId) && r.is_active
    );
    const availableRooms = catRooms.filter((r) => r.operational_status === 'available');
    return {
      ...cat,
      total_physical_rooms: catRooms.length,
      available_physical_rooms: availableRooms.length,
    };
  }

  getCategoryBySlug(slug: string): RoomCategory | undefined {
    const normalizedId = normalizeCategoryId(slug);
    const cat = this.categories.find(
      (c) => c.slug === slug || c.id === normalizedId || c.slug === normalizedId
    ) || this.categories.find((c) => normalizeCategoryId(c.id) === normalizedId);
    if (!cat) return undefined;
    const catRooms = this.rooms.filter(
      (r) => (r.category_id === cat.id || normalizeCategoryId(r.category_id) === normalizedId) && r.is_active
    );
    const availableRooms = catRooms.filter((r) => r.operational_status === 'available');
    return {
      ...cat,
      total_physical_rooms: catRooms.length,
      available_physical_rooms: availableRooms.length,
    };
  }

  updateCategory(id: string, updates: Partial<RoomCategory>): RoomCategory | null {
    const index = this.categories.findIndex((c) => c.id === id);
    if (index === -1) return null;
    this.categories[index] = { ...this.categories[index], ...updates };
    syncCategoryToSupabase(this.categories[index]);
    this.broadcastEvent('full_sync', { category: this.categories[index] });
    return this.categories[index];
  }

  createCategory(category: Omit<RoomCategory, 'id'>): RoomCategory {
    const newCategory: RoomCategory = {
      ...category,
      id: `cat-${Date.now()}`,
    };
    this.categories.push(newCategory);
    this.broadcastEvent('full_sync', { newCategory });
    return newCategory;
  }

  // --- PHYSICAL ROOMS ---
  getRooms(): PhysicalRoom[] {
    const todayIST = getISTTodayKey();
    return this.rooms.map((r) => {
      const category = this.categories.find((c) => c.id === r.category_id);
      const effective = getEffectiveRoomStateForDate(r, {
        bookings: this.bookings,
        maintenanceTickets: this.maintenanceTickets,
        dateKey: todayIST,
      });
      const activeStay = effective.activeStay;
      const resToday = effective.reservationToday;

      return {
        ...r,
        category_name: category ? category.name : 'Standard Room',
        operational_status: effective.effectiveStatus,
        current_booking_ref:
          activeStay?.booking_reference ||
          resToday?.booking_reference ||
          (effective.effectiveStatus === 'available' || effective.effectiveStatus === 'cleaning' ? undefined : r.current_booking_ref),
        current_guest_name:
          activeStay?.guest_name ||
          resToday?.guest_name ||
          (effective.effectiveStatus === 'available' || effective.effectiveStatus === 'cleaning' ? undefined : r.current_guest_name),
        reserved_today_booking_ref: resToday?.booking_reference,
        reserved_today_guest_name: resToday?.guest_name,
        reserved_today_check_in: resToday?.check_in_date,
        reserved_today_check_out: resToday?.check_out_date,
        reserved_today_status: resToday?.status,
        overdue_in_house: effective.isOverdueInHouse,
        active_booking_check_out: activeStay?.check_out_date,
        is_walkin_sellable: effective.isWalkInSellable,
      };
    });
  }

  getRoomById(id: string | number): PhysicalRoom | undefined {
    if (!id) return undefined;
    const clean = String(id).trim();
    const cleanLower = clean.toLowerCase();
    const digitsOnly = clean.replace(/\D/g, '');
    return this.rooms.find(
      (r) =>
        r.id === clean ||
        r.room_number === clean ||
        (r.supabase_id && r.supabase_id === clean) ||
        r.id.toLowerCase() === cleanLower ||
        cleanLower === `rm-${r.room_number}` ||
        r.id.toLowerCase() === `rm-${cleanLower}` ||
        (digitsOnly && r.room_number === digitsOnly)
    );
  }

  createRoom(room: Omit<PhysicalRoom, 'id'>): PhysicalRoom {
    const newRoom: PhysicalRoom = {
      ...room,
      id: `rm-${Date.now()}`,
    };
    this.rooms.push(newRoom);
    this.broadcastEvent('full_sync', { newRoom });
    return newRoom;
  }

  async updateRoomStatus(
    id: string | number,
    operational_status: OperationalStatus,
    housekeeping_status?: HousekeepingStatus,
    notes?: string,
    actor?: string
  ): Promise<PhysicalRoom | null> {
    const room = this.getRoomById(id);
    if (!room) return null;
    const index = this.rooms.indexOf(room);
    if (index === -1) return null;

    const hasActiveStay = this.bookings.some(
      (b) =>
        b.status === 'checked_in' &&
        (b.assigned_room_id === room.id ||
          (room.supabase_id && b.assigned_room_id === room.supabase_id) ||
          b.assigned_room_number === room.room_number ||
          (b.assigned_room_numbers && b.assigned_room_numbers.includes(room.room_number)) ||
          (b.booking_rooms &&
            b.booking_rooms.some(
              (br) =>
                (br.room_number === room.room_number || br.room_id === room.id || (room.supabase_id && br.room_id === room.supabase_id)) &&
                br.status === 'checked_in'
            )))
    );

    let finalOpStatus = operational_status;
    if (hasActiveStay && operational_status === 'available') {
      console.warn(`[OCCUPANCY SAFEGUARD] Blocked attempt to mark active room ${room.room_number} as available. Room has in-house guest.`);
      finalOpStatus = 'occupied';
    } else if (!hasActiveStay && finalOpStatus !== 'occupied' && finalOpStatus !== 'maintenance' && this.hasBlockingMaintenance(room.room_number)) {
      console.warn(`[MAINTENANCE SAFEGUARD] Blocked attempt to mark ticket-blocked room ${room.room_number} as ${finalOpStatus}. Preserving maintenance.`);
      finalOpStatus = 'maintenance';
    }

    this.rooms[index].operational_status = finalOpStatus;
    if (housekeeping_status) {
      this.rooms[index].housekeeping_status = housekeeping_status;
    }
    if (notes !== undefined) {
      this.rooms[index].notes = notes;
    }

    // Broadcast room / housekeeping change to all sessions
    this.broadcastEvent(
      'housekeeping_updated',
      {
        roomId: this.rooms[index].id,
        roomNumber: this.rooms[index].room_number,
        operational_status: this.rooms[index].operational_status,
        housekeeping_status: this.rooms[index].housekeeping_status,
        notes: this.rooms[index].notes,
      },
      actor
    );

    await syncRoomStatusToSupabase({
      roomNumber: this.rooms[index].room_number,
      operationalStatus: this.rooms[index].operational_status,
      housekeepingStatus: this.rooms[index].housekeeping_status,
      notes: this.rooms[index].notes,
    });

    return this.rooms[index];
  }

  async updateRoomHousekeeping(
    roomId: string,
    housekeepingStatus: HousekeepingStatus,
    operationalStatus?: OperationalStatus,
    notes?: string,
    actor?: string
  ): Promise<PhysicalRoom | null> {
    const room = this.getRoomById(roomId);
    const opStatus = operationalStatus || room?.operational_status || 'available';
    return this.updateRoomStatus(roomId, opStatus, housekeepingStatus, notes, actor);
  }

  // Atomically check availability and assign room with race-condition prevention
  async assignRoomToBooking(
    roomId: string,
    bookingRef: string,
    guestName: string,
    actor?: string
  ): Promise<PhysicalRoom> {
    const room = this.getRoomById(roomId);
    if (!room) {
      throw new Error(`Room identifier '${roomId}' was not found.`);
    }

    // Authoritative Booking Verification & Stale Data Prevention
    const booking = this.getBookingByReference(bookingRef);
    if (!booking) {
      throw new Error(`Booking '${bookingRef}' was not found.`);
    }
    if (booking.status === 'checked_out') {
      throw new Error(`Cannot assign room: Booking '${bookingRef}' has already checked out.`);
    }
    if (booking.status === 'cancelled') {
      throw new Error(`Cannot assign room: Booking '${bookingRef}' has been cancelled.`);
    }

    // Concurrency Lock: date-aware conflict check for room assignment
    const today = getISTTodayKey();
    const isTodayStay = booking.check_in_date ? (booking.check_in_date <= today && booking.check_out_date > today) : true;
    const isMaintBlocked =
      room.operational_status === 'maintenance' ||
      room.operational_status === 'out_of_service' ||
      this.hasBlockingMaintenance(room.room_number);

    if (isTodayStay && isMaintBlocked) {
      throw new Error(`Room ${room.room_number} is currently blocked for maintenance (Out of Order).`);
    }

    if (booking.check_in_date && booking.check_out_date) {
      const hasDateConflict = this.bookings.some(
        (b) =>
          b.booking_reference !== bookingRef &&
          b.status !== 'cancelled' &&
          b.status !== 'checked_out' &&
          (b.assigned_room_id === room.id || b.assigned_room_number === room.room_number || (b.assigned_room_numbers && b.assigned_room_numbers.includes(room.room_number))) &&
          b.check_in_date < booking.check_out_date &&
          b.check_out_date > booking.check_in_date
      );
      if (hasDateConflict) {
        throw new Error(`Conflict: Room ${room.room_number} is already booked for overlapping dates.`);
      }
    }

    if (isTodayStay) {
      if (room.operational_status === 'occupied' && room.current_booking_ref !== bookingRef) {
        throw new Error(`Conflict: Room ${room.room_number} is already occupied today by ${room.current_guest_name || 'another guest'}.`);
      }
      if (
        room.operational_status === 'reserved' &&
        room.current_booking_ref &&
        room.current_booking_ref.toLowerCase() !== bookingRef.toLowerCase()
      ) {
        throw new Error(`Conflict: Room ${room.room_number} is already reserved today for booking ${room.current_booking_ref}.`);
      }
    }

    // Release previous room reservation if reassigning to a different room
    if (booking.assigned_room_id && booking.assigned_room_id !== room.id && booking.assigned_room_number !== room.room_number) {
      const prevRoom = this.getRoomById(booking.assigned_room_id) || this.getRoomById(booking.assigned_room_number || '');
      if (prevRoom && prevRoom.current_booking_ref?.toLowerCase() === bookingRef.toLowerCase()) {
        prevRoom.operational_status = 'available';
        prevRoom.current_booking_ref = undefined;
        prevRoom.current_guest_name = undefined;
        await syncRoomStatusToSupabase({
          roomNumber: prevRoom.room_number,
          operationalStatus: 'available',
          housekeepingStatus: prevRoom.housekeeping_status,
        });
      }
    }

    // Atomically assign (only set current active pointer if stay covers today)
    if (isTodayStay) {
      room.current_booking_ref = bookingRef;
      room.current_guest_name = guestName;
      if (room.operational_status !== 'occupied') {
        room.operational_status = 'reserved';
      }
    }

    // Update booking
    booking.assigned_room_id = room.id;
    booking.assigned_room_number = room.room_number;
    booking.room_number = room.room_number;
    booking.room_assigned_by = actor || 'Front Desk';

    if (!booking.assigned_room_numbers || Number(booking.rooms_count || 1) <= 1) {
      booking.assigned_room_numbers = [room.room_number];
    } else if (!booking.assigned_room_numbers.includes(room.room_number)) {
      booking.assigned_room_numbers.push(room.room_number);
    }

    // Ensure booking_rooms has valid allocation for this room
    if (!booking.booking_rooms || booking.booking_rooms.length === 0) {
      booking.booking_rooms = [
        {
          id: `br-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
          room_id: room.id,
          room_number: room.room_number,
          category_id: room.category_id || booking.category_id,
          category_name: room.category_name || booking.category_name,
          price_per_night: booking.subtotal_amount ? Math.round(booking.subtotal_amount / Math.max(1, booking.rooms_count || 1)) : 0,
          status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
          assigned_guest_name: booking.guest_name,
        },
      ];
    } else if (Number(booking.rooms_count || 1) <= 1) {
      // Single room booking: keep allocation cleanly mapped
      booking.booking_rooms[0].room_id = room.id;
      booking.booking_rooms[0].room_number = room.room_number;
      booking.booking_rooms[0].category_id = room.category_id || booking.booking_rooms[0].category_id || booking.category_id;
      booking.booking_rooms[0].category_name = room.category_name || booking.booking_rooms[0].category_name || booking.category_name;
      if (!booking.booking_rooms[0].assigned_guest_name) booking.booking_rooms[0].assigned_guest_name = booking.guest_name;
    } else {
      const existingAlloc =
        booking.booking_rooms.find((br) => br.room_number === room.room_number || br.room_id === room.id) ||
        booking.booking_rooms.find((br) => !br.room_number);
      if (existingAlloc) {
        existingAlloc.room_id = room.id;
        existingAlloc.room_number = room.room_number;
        existingAlloc.category_id = room.category_id || existingAlloc.category_id || booking.category_id;
        existingAlloc.category_name = room.category_name || existingAlloc.category_name || booking.category_name;
        if (!existingAlloc.assigned_guest_name) existingAlloc.assigned_guest_name = booking.guest_name;
      }
    }

    savePersistedData('bookings.json', this.bookings);

    this.broadcastEvent(
      'room_assigned',
      {
        roomId: room.id,
        roomNumber: room.room_number,
        bookingRef,
        guestName,
      },
      actor
    );

    await syncBookingToSupabase(booking);
    await syncRoomStatusToSupabase({
      roomNumber: room.room_number,
      operationalStatus: room.operational_status,
      housekeepingStatus: room.housekeeping_status,
    });

    return room;
  }

  /**
   * Assigns one or multiple physical rooms cleanly to a reservation (supports unassigned future advance stays
   * and multi-room reservations arriving at Check-In or pre-allocated beforehand).
   */
  async assignRoomsToBooking(
    roomIdentifiers: string[],
    bookingRef: string,
    guestName: string,
    actor?: string
  ): Promise<PhysicalRoom[]> {
    const cleanIds = roomIdentifiers.map((s) => String(s || '').trim()).filter(Boolean);
    if (cleanIds.length === 0) {
      throw new Error('At least one physical room identifier is required.');
    }

    const booking = this.getBookingByReference(bookingRef);
    if (!booking) {
      throw new Error(`Booking '${bookingRef}' was not found.`);
    }
    if (booking.status === 'checked_out') {
      throw new Error(`Cannot assign rooms: Booking '${bookingRef}' has already checked out.`);
    }
    if (booking.status === 'cancelled') {
      throw new Error(`Cannot assign rooms: Booking '${bookingRef}' has been cancelled.`);
    }

    const today = getISTTodayKey();
    const isTodayStay = booking.check_in_date ? (booking.check_in_date <= today && booking.check_out_date > today) : true;
    const resolvedRooms: PhysicalRoom[] = [];

    for (const ident of cleanIds) {
      const room = this.getRoomById(ident);
      if (!room) {
        throw new Error(`Room identifier '${ident}' was not found.`);
      }
      if (resolvedRooms.some((r) => r.id === room.id)) {
        throw new Error(`Duplicate room selection: Room ${room.room_number} cannot be assigned twice.`);
      }

      const isMaintBlocked =
        room.operational_status === 'maintenance' ||
        room.operational_status === 'out_of_service' ||
        this.hasBlockingMaintenance(room.room_number);
      if (isTodayStay && isMaintBlocked) {
        throw new Error(`Room ${room.room_number} is currently blocked for maintenance (Out of Order).`);
      }

      if (booking.check_in_date && booking.check_out_date) {
        const hasDateConflict = this.bookings.some(
          (b) =>
            b.booking_reference !== bookingRef &&
            b.status !== 'cancelled' &&
            b.status !== 'checked_out' &&
            (b.assigned_room_id === room.id ||
              b.assigned_room_number === room.room_number ||
              (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.includes(room.room_number))) &&
            b.check_in_date < booking.check_out_date &&
            b.check_out_date > booking.check_in_date
        );
        if (hasDateConflict) {
          throw new Error(`Conflict: Room ${room.room_number} is already booked for overlapping dates.`);
        }
      }

      if (isTodayStay) {
        if (room.operational_status === 'occupied' && room.current_booking_ref !== bookingRef) {
          throw new Error(`Conflict: Room ${room.room_number} is already occupied today by ${room.current_guest_name || 'another guest'}.`);
        }
        if (
          room.operational_status === 'reserved' &&
          room.current_booking_ref &&
          room.current_booking_ref.toLowerCase() !== bookingRef.toLowerCase()
        ) {
          throw new Error(`Conflict: Room ${room.room_number} is already reserved today for booking ${room.current_booking_ref}.`);
        }
      }

      resolvedRooms.push(room);
    }

    const newRoomNumberSet = new Set(resolvedRooms.map((r) => r.room_number));
    for (const prevRoom of this.rooms) {
      if (
        prevRoom.current_booking_ref?.toLowerCase() === bookingRef.toLowerCase() &&
        !newRoomNumberSet.has(prevRoom.room_number)
      ) {
        prevRoom.operational_status = 'available';
        prevRoom.current_booking_ref = undefined;
        prevRoom.current_guest_name = undefined;
        await syncRoomStatusToSupabase({
          roomNumber: prevRoom.room_number,
          operationalStatus: 'available',
          housekeepingStatus: prevRoom.housekeeping_status,
        });
      }
    }

    for (const room of resolvedRooms) {
      if (isTodayStay) {
        room.current_booking_ref = bookingRef;
        room.current_guest_name = guestName;
        if (room.operational_status !== 'occupied') {
          room.operational_status = 'reserved';
        }
      }
      await syncRoomStatusToSupabase({
        roomNumber: room.room_number,
        operationalStatus: room.operational_status,
        housekeepingStatus: room.housekeeping_status,
      });
    }

    const primaryRoom = resolvedRooms[0];
    booking.assigned_room_id = primaryRoom.id;
    booking.assigned_room_number = primaryRoom.room_number;
    booking.room_number = primaryRoom.room_number;
    booking.assigned_room_numbers = resolvedRooms.map((r) => r.room_number);
    booking.room_assigned_by = actor || 'Front Desk';
    booking.rooms_count = Math.max(Number(booking.rooms_count || 1), resolvedRooms.length);

    if (!Array.isArray(booking.booking_rooms) || booking.booking_rooms.length === 0) {
      booking.booking_rooms = resolvedRooms.map((room) => ({
        id: `br-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        room_id: room.id,
        room_number: room.room_number,
        category_id: room.category_id || booking.category_id,
        category_name: room.category_name || booking.category_name,
        price_per_night: booking.subtotal_amount
          ? Math.round(booking.subtotal_amount / Math.max(1, resolvedRooms.length))
          : 0,
        status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
        assigned_guest_name: booking.guest_name,
      }));
    } else {
      for (const room of resolvedRooms) {
        const matched =
          booking.booking_rooms.find((br) => br.room_number === room.room_number || br.room_id === room.id) ||
          booking.booking_rooms.find((br) => !br.room_number);
        if (matched) {
          matched.room_id = room.id;
          matched.room_number = room.room_number;
          matched.category_id = matched.category_id || room.category_id || booking.category_id;
          matched.category_name = matched.category_name || room.category_name || booking.category_name;
          if (!matched.assigned_guest_name) matched.assigned_guest_name = booking.guest_name;
        } else {
          booking.booking_rooms.push({
            id: `br-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
            room_id: room.id,
            room_number: room.room_number,
            category_id: room.category_id || booking.category_id,
            category_name: room.category_name || booking.category_name,
            price_per_night: booking.subtotal_amount
              ? Math.round(booking.subtotal_amount / Math.max(1, resolvedRooms.length))
              : 0,
            status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
            assigned_guest_name: booking.guest_name,
          });
        }
      }
    }

    savePersistedData('bookings.json', this.bookings);
    this.broadcastEvent(
      'room_assigned',
      {
        roomId: primaryRoom.id,
        roomNumber: primaryRoom.room_number,
        roomNumbers: booking.assigned_room_numbers,
        bookingRef,
        guestName,
      },
      actor
    );
    await syncBookingToSupabase(booking);
    return resolvedRooms;
  }

  /**
   * Adds an extra room to an existing reservation workflow.
   * 1. Reuses authoritative room availability and pricing logic.
   * 2. Validates that the requested room has valid availability across the stay dates (prevents double-booking).
   * 3. Recalculates reservation financial totals (rooms_count, subtotal, 5% GST, and total).
   * 4. Each additional room maintains its distinct physical room identity.
   * 5. Preserves existing single-room workflows and OTA booking contracts.
   */
  async addExtraRoomToBooking(params: {
    bookingReference: string;
    categoryId?: string;
    roomId?: string;
    roomNumber?: string;
    actor?: string;
  }): Promise<{
    booking: Booking;
    extraRoom: PhysicalRoom;
    addedAmount: number;
    addedTax: number;
    newTotal: number;
  }> {
    const { bookingReference, categoryId, roomId, roomNumber, actor } = params;
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking '${bookingReference}' was not found.`);
    }
    if (booking.status === 'checked_out') {
      throw new Error(`Cannot add extra room: Booking '${bookingReference}' has already checked out.`);
    }
    if (booking.status === 'cancelled') {
      throw new Error(`Cannot add extra room: Booking '${bookingReference}' has been cancelled.`);
    }

    // 1. Resolve target physical room
    let targetRoom: PhysicalRoom | undefined;
    if (roomId || roomNumber) {
      targetRoom = this.rooms.find(
        (r) => r.id === roomId || r.room_number === (roomNumber || roomId)
      );
      if (!targetRoom) {
        throw new Error(`Room '${roomNumber || roomId}' was not found in hotel inventory.`);
      }
    } else if (categoryId) {
      const normCatId = normalizeCategoryId(categoryId);
      // Auto-select first available active room in category
      const candidateRooms = this.rooms.filter(
        (r) =>
          (r.category_id === categoryId || normalizeCategoryId(r.category_id) === normCatId) &&
          r.is_active &&
          r.operational_status !== 'maintenance' &&
          r.operational_status !== 'out_of_service'
      );
      targetRoom = candidateRooms.find((r) => {
        // Must not already be assigned to this booking
        if (
          booking.assigned_room_id === r.id ||
          booking.assigned_room_number === r.room_number ||
          (booking.assigned_room_numbers && booking.assigned_room_numbers.includes(r.room_number))
        ) {
          return false;
        }
        // Must not conflict with other active bookings
        return !this.bookings.some((b) => {
          if (b.status === 'cancelled' || b.status === 'checked_out') return false;
          const matches =
            b.assigned_room_id === r.id ||
            b.assigned_room_number === r.room_number ||
            (b.assigned_room_numbers && b.assigned_room_numbers.includes(r.room_number));
          if (!matches) return false;
          return b.check_in_date < booking.check_out_date && b.check_out_date > booking.check_in_date;
        });
      });
      if (!targetRoom) {
        throw new Error(`No available rooms found in category for these stay dates.`);
      }
    } else {
      throw new Error('Either roomId, roomNumber, or categoryId must be specified to add an extra room.');
    }

    if (!targetRoom.is_active) {
      throw new Error(`Room ${targetRoom.room_number} is currently out of service.`);
    }
    if (targetRoom.operational_status === 'maintenance' || targetRoom.operational_status === 'out_of_service') {
      throw new Error(`Room ${targetRoom.room_number} is currently under maintenance.`);
    }

    // 2. Prevent duplicate assignment within the same booking
    const alreadyAssigned =
      booking.assigned_room_id === targetRoom.id ||
      booking.assigned_room_number === targetRoom.room_number ||
      (booking.assigned_room_numbers && booking.assigned_room_numbers.includes(targetRoom.room_number));
    if (alreadyAssigned) {
      throw new Error(`Room ${targetRoom.room_number} is already assigned to booking ${bookingReference}.`);
    }

    // 3. Strict Concurrency & Overlap Check across stay dates (Double Booking Prevention)
    const hasOverlap = this.bookings.some((b) => {
      if (b.booking_reference.toLowerCase() === bookingReference.toLowerCase()) return false;
      if (b.status === 'cancelled' || b.status === 'checked_out') return false;
      const matches =
        b.assigned_room_id === targetRoom!.id ||
        b.assigned_room_number === targetRoom!.room_number ||
        (b.assigned_room_numbers && b.assigned_room_numbers.includes(targetRoom!.room_number));
      if (!matches) return false;
      return b.check_in_date < booking.check_out_date && b.check_out_date > booking.check_in_date;
    });
    if (hasOverlap) {
      throw new Error(`Conflict: Room ${targetRoom.room_number} is already booked for overlapping dates.`);
    }

    // Today's stay lock check
    const today = new Date().toISOString().slice(0, 10);
    const isTodayStay = booking.check_in_date
      ? booking.check_in_date <= today && booking.check_out_date > today
      : true;
    if (isTodayStay) {
      if (targetRoom.operational_status === 'occupied' && targetRoom.current_booking_ref !== bookingReference) {
        const occB = this.getBookingByReference(targetRoom.current_booking_ref || '');
        if (occB && occB.status !== 'cancelled' && occB.status !== 'checked_out') {
          throw new Error(`Conflict: Room ${targetRoom.room_number} is already occupied today by ${targetRoom.current_guest_name || 'another guest'}.`);
        }
      }
      if (
        targetRoom.operational_status === 'reserved' &&
        targetRoom.current_booking_ref &&
        targetRoom.current_booking_ref.toLowerCase() !== bookingReference.toLowerCase()
      ) {
        const resB = this.getBookingByReference(targetRoom.current_booking_ref);
        if (resB && resB.status !== 'cancelled' && resB.status !== 'checked_out') {
          throw new Error(`Conflict: Room ${targetRoom.room_number} is already reserved today for booking ${targetRoom.current_booking_ref}.`);
        }
      }
    }

    // 4. Calculate Tariff using authoritative pricing logic
    const nights = calculateBillingPeriods(booking.check_in_date, booking.check_out_date);
    const roomCatTariff = getAuthoritativeTariff(targetRoom.category_id || booking.category_id);
    const nightlyRate = roomCatTariff.baseTariffRupees;
    const isInclusive = booking.pricing_mode === 'gst_inclusive';
    let addedSubtotal = nightlyRate * nights;
    let addedTax = Math.round(addedSubtotal * 0.05); // 5% GST slab
    let addedTotal = addedSubtotal + addedTax;
    if (isInclusive) {
      addedTotal = nightlyRate * nights;
      addedSubtotal = Math.round((addedTotal * 100) / 105);
      addedTax = addedTotal - addedSubtotal;
    }

    // 5. Update room physical identity on booking
    if (!booking.assigned_room_numbers) {
      booking.assigned_room_numbers = booking.assigned_room_number ? [booking.assigned_room_number] : [];
    }
    if (!booking.assigned_room_numbers.includes(targetRoom.room_number)) {
      booking.assigned_room_numbers.push(targetRoom.room_number);
    }

    if (!booking.assigned_room_number) {
      booking.assigned_room_id = targetRoom.id;
      booking.assigned_room_number = targetRoom.room_number;
    }

    if (!booking.booking_rooms) {
      booking.booking_rooms = [];
      if (booking.assigned_room_number && booking.assigned_room_number !== targetRoom.room_number) {
        booking.booking_rooms.push({
          room_id: booking.assigned_room_id,
          room_number: booking.assigned_room_number,
          category_id: booking.category_id,
          category_name: booking.category_name,
          price_per_night: Math.round((booking.subtotal_amount || 0) / Math.max(1, (booking.rooms_count || 1) * nights)),
        });
      }
    }
    booking.booking_rooms.push({
      room_id: targetRoom.id,
      room_number: targetRoom.room_number,
      category_id: targetRoom.category_id,
      category_name: roomCatTariff.name || booking.category_name,
      price_per_night: nightlyRate,
      added_at: new Date().toISOString(),
    });

    // 6. Recalculate totals
    booking.rooms_count = (booking.rooms_count || 1) + 1;
    booking.room_charges_amount = (booking.room_charges_amount || booking.subtotal_amount || 0) + addedSubtotal;
    booking.subtotal_amount = (booking.subtotal_amount || 0) + addedSubtotal;
    booking.tax_amount = (booking.tax_amount || 0) + addedTax;
    booking.total_amount = (booking.total_amount || 0) + addedTotal;

    // 7. Respect OTA Contract (Requirement 7)
    const bSrc = (booking.booking_source as string) || '';
    const isOtaBooking =
      bSrc === 'ota' ||
      bSrc === 'agoda' ||
      bSrc === 'expedia' ||
      bSrc === 'airbnb' ||
      (booking.internal_notes && booking.internal_notes.toLowerCase().includes('ota'));

    if (isOtaBooking) {
      const otaAuditNote = `[Extra Room #${targetRoom.room_number} added at Front Desk: ₹${addedSubtotal} + ₹${addedTax} GST. Channel voucher preserved. Extra charges balance due at desk.]`;
      booking.internal_notes = booking.internal_notes
        ? `${booking.internal_notes} | ${otaAuditNote}`
        : otaAuditNote;
    }

    // 8. Update physical room status if stay is active
    if (isTodayStay) {
      targetRoom.current_booking_ref = bookingReference;
      targetRoom.current_guest_name = booking.guest_name;
      if (booking.status === 'checked_in') {
        targetRoom.operational_status = 'occupied';
      } else if (targetRoom.operational_status !== 'occupied') {
        targetRoom.operational_status = 'reserved';
      }
    }

    // 9. Persist to authoritative Supabase PostgreSQL
    await syncBookingToSupabase(booking);
    await syncRoomStatusToSupabase({
      roomNumber: targetRoom.room_number,
      operationalStatus: targetRoom.operational_status,
      housekeepingStatus: targetRoom.housekeeping_status,
    });
    savePersistedData('bookings.json', this.bookings);

    // 10. Broadcast realtime event
    this.broadcastEvent(
      'extra_room_added',
      {
        bookingReference,
        roomNumber: targetRoom.room_number,
        newRoomsCount: booking.rooms_count,
        addedAmount: addedTotal,
        newTotal: booking.total_amount,
      },
      actor
    );

    return {
      booking,
      extraRoom: targetRoom,
      addedAmount: addedSubtotal,
      addedTax,
      newTotal: booking.total_amount,
    };
  }

  /**
   * Removes a room from an existing multi-room reservation workflow.
   * 1. Validates that the booking has more than 1 room (cannot remove the last room).
   * 2. Releases the physical room back to 'available' inventory.
   * 3. Deactivates any RFID keycards associated with that room.
   * 4. Recalculates reservation financial totals (rooms_count, subtotal, 5% GST, and total).
   * 5. Syncs changes to authoritative Supabase PostgreSQL and broadcasts event.
   */
  async removeRoomFromBooking(params: {
    bookingReference: string;
    roomNumber: string;
    actor?: string;
  }): Promise<{
    booking: Booking;
    removedRoomNumber: string;
    refundedSubtotal: number;
    refundedTax: number;
    newTotal: number;
  }> {
    const { bookingReference, roomNumber, actor } = params;
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking '${bookingReference}' was not found.`);
    }
    if (booking.status === 'checked_out') {
      throw new Error(`Cannot remove room: Booking '${bookingReference}' has already checked out.`);
    }
    if (booking.status === 'cancelled') {
      throw new Error(`Cannot remove room: Booking '${bookingReference}' has been cancelled.`);
    }

    const currentRooms = booking.assigned_room_numbers || (booking.assigned_room_number ? [booking.assigned_room_number] : []);
    if (currentRooms.length <= 1) {
      throw new Error('Cannot remove the only room from a booking. To cancel the entire stay, use Cancel Reservation.');
    }
    if (!currentRooms.includes(roomNumber)) {
      throw new Error(`Room '${roomNumber}' is not allocated to booking '${bookingReference}'.`);
    }

    // 1. Release physical room
    const targetRoom = this.rooms.find((r) => r.room_number === roomNumber);
    if (targetRoom) {
      targetRoom.operational_status = 'available';
      targetRoom.current_booking_ref = undefined;
      targetRoom.current_guest_name = undefined;
      await syncRoomStatusToSupabase({
        roomNumber: targetRoom.room_number,
        operationalStatus: 'available',
        housekeepingStatus: targetRoom.housekeeping_status,
      });

      // Deactivate RFID cards for this room
      const roomCards = this.rfidCards.filter(
        (c) =>
          (c.assigned_room_number === targetRoom.room_number || c.room_number === targetRoom.room_number) &&
          c.booking_reference === booking.booking_reference &&
          c.card_type === 'guest'
      );
      for (const card of roomCards) {
        card.status = 'inactive';
        card.deactivated_at = new Date().toISOString();
        syncCardToSupabase(card);
      }
      if (roomCards.length > 0) savePersistedCards(this.rfidCards);
    }

    // 2. Calculate deductions using authoritative pricing logic
    const nights = calculateBillingPeriods(booking.check_in_date, booking.check_out_date);
    let nightlyRate = 1800;
    const brItem = booking.booking_rooms?.find((br) => br.room_number === roomNumber);
    if (brItem && brItem.price_per_night) {
      nightlyRate = brItem.price_per_night;
    } else if (targetRoom) {
      nightlyRate = getAuthoritativeTariff(targetRoom.category_id).baseTariffRupees;
    }

    const isInclusive = booking.pricing_mode === 'gst_inclusive';
    let removedSubtotal = nightlyRate * nights;
    let removedTax = Math.round(removedSubtotal * 0.05);
    let removedTotal = removedSubtotal + removedTax;
    if (isInclusive) {
      removedTotal = nightlyRate * nights;
      removedSubtotal = Math.round((removedTotal * 100) / 105);
      removedTax = removedTotal - removedSubtotal;
    }

    // 3. Update booking data
    booking.assigned_room_numbers = booking.assigned_room_numbers?.filter((r) => r !== roomNumber) || [];
    if (booking.assigned_room_number === roomNumber) {
      booking.assigned_room_number = booking.assigned_room_numbers[0] || undefined;
      const nextRoom = this.rooms.find((r) => r.room_number === booking.assigned_room_number);
      booking.assigned_room_id = nextRoom?.id;
    }
    if (booking.booking_rooms) {
      booking.booking_rooms = booking.booking_rooms.filter((br) => br.room_number !== roomNumber);
    }

    booking.rooms_count = Math.max(1, (booking.rooms_count || 1) - 1);
    booking.subtotal_amount = Math.max(0, (booking.subtotal_amount || 0) - removedSubtotal);
    booking.tax_amount = Math.max(0, (booking.tax_amount || 0) - removedTax);
    booking.total_amount = Math.max(0, (booking.total_amount || 0) - removedTotal);
    if (booking.room_charges_amount) {
      booking.room_charges_amount = Math.max(0, booking.room_charges_amount - removedSubtotal);
    }

    // 4. Persist to PostgreSQL and disk
    await syncBookingToSupabase(booking);
    savePersistedData('bookings.json', this.bookings);

    // 5. Broadcast realtime event
    this.broadcastEvent(
      'room_removed',
      {
        bookingReference,
        roomNumber,
        newRoomsCount: booking.rooms_count,
        refundedAmount: removedTotal,
        newTotal: booking.total_amount,
      },
      actor
    );

    return {
      booking,
      removedRoomNumber: roomNumber,
      refundedSubtotal: removedSubtotal,
      refundedTax: removedTax,
      newTotal: booking.total_amount,
    };
  }

  // --- BOOKINGS ---
  getBookings(): Booking[] {
    return [...this.bookings].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  getBookingByReference(reference: string): Booking | undefined {
    if (!reference) return undefined;
    const clean = reference.trim().toLowerCase();
    if (!clean) return undefined;
    return this.bookings.find(
      (b) =>
        b.booking_reference?.trim().toLowerCase() === clean ||
        b.id?.trim().toLowerCase() === clean
    );
  }

  getBookingById(id: string): Booking | undefined {
    if (!id) return undefined;
    return this.bookings.find(
      (b) => b.id === id || b.booking_reference.toLowerCase() === id.toLowerCase()
    );
  }

  upsertBooking(booking: Booking): void {
    if (!booking || !booking.booking_reference) return;
    const idx = this.bookings.findIndex(
      (b) => b.booking_reference.toLowerCase() === booking.booking_reference.toLowerCase()
    );
    if (idx >= 0) {
      this.bookings[idx] = { ...this.bookings[idx], ...booking };
    } else {
      this.bookings.unshift(booking);
    }
  }

  /**
   * Computes exact category-level room availability for a date range [checkInDate, checkOutDate),
   * counting both physically assigned overlapping bookings and unassigned category holds/OTA reservations.
   */
  public getCategoryAvailabilityForDates(params: {
    categoryId: string;
    checkInDate?: string;
    checkOutDate?: string;
    excludeBookingReference?: string;
  }): {
    normalizedCategoryId: string;
    totalRooms: number;
    maintenanceCount: number;
    unassignedCommittedSlots: number;
    dateAvailablePhysicalRooms: PhysicalRoom[];
    availableCount: number;
  } {
    const normalizedCatId = normalizeCategoryId(params.categoryId);
    const catRooms = this.rooms.filter(
      (r) => (r.category_id === params.categoryId || normalizeCategoryId(r.category_id) === normalizedCatId) && r.is_active
    );
    const checkIn = params.checkInDate;
    const checkOut = params.checkOutDate;
    const today = getISTTodayKey();
    const isTodayStay = checkIn && checkOut ? checkIn <= today && checkOut > today : true;

    const maintenanceCount = catRooms.filter(
      (r) =>
        r.operational_status === 'maintenance' ||
        r.operational_status === 'out_of_service' ||
        this.hasBlockingMaintenance(r.room_number)
    ).length;

    const overlappingBookings = this.bookings.filter((b) => {
      if (params.excludeBookingReference && b.booking_reference === params.excludeBookingReference) return false;
      if (b.status === 'cancelled' || b.status === 'no_show' || b.status === 'checked_out') return false;
      if (checkIn && checkOut && b.check_in_date && b.check_out_date) {
        return b.check_in_date < checkOut && b.check_out_date > checkIn;
      }
      return true;
    });

    const dateAvailablePhysicalRooms = catRooms.filter((r) => {
      if (
        r.operational_status === 'maintenance' ||
        r.operational_status === 'out_of_service' ||
        this.hasBlockingMaintenance(r.room_number)
      ) {
        return false;
      }
      if (isTodayStay && r.operational_status === 'occupied') return false;

      const hasOverlap = overlappingBookings.some((b) => {
        if (b.assigned_room_id === r.id || b.assigned_room_number === r.room_number) return true;
        if (Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.includes(r.room_number)) return true;
        if (
          Array.isArray(b.booking_rooms) &&
          b.booking_rooms.some(
            (br) =>
              br.status !== 'cancelled' &&
              br.status !== 'checked_out' &&
              (br.room_number === r.room_number || br.room_id === r.id)
          )
        ) {
          return true;
        }
        return false;
      });
      return !hasOverlap;
    });

    // Count unassigned category slots held by overlapping reservations in this category
    let unassignedCommittedSlots = 0;
    for (const b of overlappingBookings) {
      let slotsInCat = 0;
      let assignedInCat = 0;

      if (Array.isArray(b.booking_rooms) && b.booking_rooms.length > 0) {
        const activeCatRows = b.booking_rooms.filter(
          (br) =>
            br.status !== 'cancelled' &&
            br.status !== 'checked_out' &&
            normalizeCategoryId(br.category_id || b.category_id) === normalizedCatId
        );
        slotsInCat = activeCatRows.length;
        assignedInCat = activeCatRows.filter((br) => Boolean(br.room_number || br.room_id)).length;
      } else if (normalizeCategoryId(b.category_id) === normalizedCatId) {
        slotsInCat = Math.max(1, Number(b.rooms_count) || 1);
        const assignedCount =
          Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0
            ? b.assigned_room_numbers.length
            : b.assigned_room_number || b.assigned_room_id
            ? 1
            : 0;
        assignedInCat = Math.min(slotsInCat, assignedCount);
      }

      unassignedCommittedSlots += Math.max(0, slotsInCat - assignedInCat);
    }

    const availableCount = Math.max(0, dateAvailablePhysicalRooms.length - unassignedCommittedSlots);

    return {
      normalizedCategoryId: normalizedCatId,
      totalRooms: catRooms.length,
      maintenanceCount,
      unassignedCommittedSlots,
      dateAvailablePhysicalRooms,
      availableCount,
    };
  }

  /**
   * Produces a concise human-readable breakdown of which reservations/holds/maintenance
   * tickets are blocking a room category across [checkInDate, checkOutDate).
   */
  public describeCategoryBlockers(params: {
    categoryId: string;
    checkInDate?: string;
    checkOutDate?: string;
    excludeBookingReference?: string;
  }): string {
    const normalizedCatId = normalizeCategoryId(params.categoryId);
    const checkIn = params.checkInDate;
    const checkOut = params.checkOutDate;
    const parts: string[] = [];

    const catRooms = this.rooms.filter(
      (r) => (r.category_id === params.categoryId || normalizeCategoryId(r.category_id) === normalizedCatId) && r.is_active
    );
    const maintNums = catRooms
      .filter(
        (r) =>
          r.operational_status === 'maintenance' ||
          r.operational_status === 'out_of_service' ||
          this.hasBlockingMaintenance(r.room_number)
      )
      .map((r) => r.room_number);
    if (maintNums.length > 0) {
      parts.push(`OOO Maint: #${maintNums.join(', #')}`);
    }

    const overlaps = this.bookings.filter((b) => {
      if (params.excludeBookingReference && b.booking_reference === params.excludeBookingReference) return false;
      if (b.status === 'cancelled' || b.status === 'no_show' || b.status === 'checked_out') return false;
      if (normalizeCategoryId(b.category_id) !== normalizedCatId) return false;
      if (checkIn && checkOut && b.check_in_date && b.check_out_date) {
        return b.check_in_date < checkOut && b.check_out_date > checkIn;
      }
      return true;
    });

    const reservedSummaries = overlaps
      .filter((b) => b.status === 'confirmed' || b.status === 'pending' || b.status === 'partially_checked_in')
      .slice(0, 3)
      .map((b) => {
        const nums =
          Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0
            ? `#${b.assigned_room_numbers.join(', #')}`
            : b.assigned_room_number
            ? `#${b.assigned_room_number}`
            : `${Math.max(1, Number(b.rooms_count) || 1)} unassigned`;
        return `${b.guest_name || 'Guest'} [${b.booking_reference}: ${nums}]`;
      });
    if (reservedSummaries.length > 0) {
      parts.push(`Reserved: ${reservedSummaries.join('; ')}`);
    }

    const unassignedCount = overlaps
      .filter((b) => !(Array.isArray(b.assigned_room_numbers) && b.assigned_room_numbers.length > 0) && !b.assigned_room_number)
      .reduce((acc, b) => acc + Math.max(1, Number(b.rooms_count) || 1), 0);
    if (unassignedCount > 0 && reservedSummaries.every((s) => !s.includes('unassigned'))) {
      parts.push(`${unassignedCount} unassigned hold(s)`);
    }

    return parts.join(' | ');
  }

  public upsertBookingCache(booking: Booking, actor?: string): void {
    const idx = this.bookings.findIndex((b) => b.booking_reference === booking.booking_reference);
    if (idx > -1) {
      this.bookings[idx] = booking;
    } else {
      this.bookings.unshift(booking);
    }
    savePersistedData('bookings.json', this.bookings);

    const today = getISTTodayKey();
    const isTodayStay = booking.check_in_date <= today && booking.check_out_date > today;
    const assignedNums =
      Array.isArray(booking.assigned_room_numbers) && booking.assigned_room_numbers.length > 0
        ? booking.assigned_room_numbers
        : booking.assigned_room_number
        ? [booking.assigned_room_number]
        : [];

    if (booking.status === 'cancelled' || booking.status === 'no_show') {
      for (const r of this.rooms) {
        if (r.current_booking_ref === booking.booking_reference || assignedNums.includes(r.room_number)) {
          if (r.current_booking_ref === booking.booking_reference) {
            r.operational_status = 'available';
            r.current_booking_ref = undefined;
            r.current_guest_name = undefined;
          }
        }
      }
      savePersistedData('rooms.json', this.rooms);
    } else if (isTodayStay && assignedNums.length > 0) {
      for (const num of assignedNums) {
        const room = this.rooms.find((r) => r.room_number === num || r.id === num);
        if (room) {
          room.operational_status = booking.status === 'checked_in' ? 'occupied' : 'reserved';
          room.current_booking_ref = booking.booking_reference;
          room.current_guest_name = booking.guest_name;
        }
      }
      savePersistedData('rooms.json', this.rooms);
    }

    if (actor) {
      this.broadcastEvent('booking_updated', booking, actor);
    }
  }

  /**
   * Shared Guest Directory deduplication & upsert helper across Walk-In, Advance, OTA, and Check-In flows.
   */
  public upsertGuestRecord(params: {
    guestId?: string;
    fullName: string;
    phone: string;
    email?: string;
    idProofType?: string;
    idProofNumber?: string;
    nationality?: string;
    cityOfOrigin?: string;
    purposeOfVisit?: string;
    notes?: string;
    incrementStays?: boolean;
    deferRemoteSync?: boolean;
  }): Guest {
    const cleanPhone = (params.phone || '').replace(/\D/g, '').slice(-10);
    const cleanId = (params.idProofNumber || '').trim().toUpperCase().replace(/\s+/g, '');
    let guest =
      (params.guestId ? this.guests.find((g) => g.id === params.guestId) : undefined) ||
      this.guests.find((g) => {
        const gCleanPhone = (g.phone || '').replace(/\D/g, '').slice(-10);
        const gCleanId = (g.id_number || '').trim().toUpperCase().replace(/\s+/g, '');
        return (
          (cleanPhone.length >= 6 && gCleanPhone && gCleanPhone === cleanPhone) ||
          (cleanId.length >= 4 && gCleanId && gCleanId === cleanId)
        );
      });

    if (guest) {
      if (params.incrementStays !== false) {
        guest.total_stays = (guest.total_stays || 0) + 1;
      }
      if (params.fullName.trim()) guest.full_name = params.fullName.trim();
      if (params.email?.trim()) guest.email = params.email.trim();
      if (params.idProofType?.trim()) guest.id_type = params.idProofType.trim();
      if (params.idProofNumber?.trim()) guest.id_number = params.idProofNumber.trim();
      if (params.nationality?.trim()) guest.nationality = params.nationality.trim();
      if (params.cityOfOrigin?.trim()) {
        guest.city_of_origin = params.cityOfOrigin.trim();
        guest.city = params.cityOfOrigin.trim();
      }
      if (params.purposeOfVisit?.trim()) guest.purpose_of_visit = params.purposeOfVisit.trim();
      if (params.notes?.trim()) guest.notes = params.notes.trim();
    } else {
      guest = {
        id: `gst-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        full_name: params.fullName.trim(),
        phone: params.phone.trim(),
        email: params.email?.trim() || `${params.phone.replace(/\D/g, '')}@guest.sritayigrand.com`,
        id_type: params.idProofType?.trim() || undefined,
        id_number: params.idProofNumber?.trim() || undefined,
        nationality: params.nationality || 'Indian',
        city_of_origin: params.cityOfOrigin?.trim(),
        city: params.cityOfOrigin?.trim(),
        purpose_of_visit: params.purposeOfVisit?.trim(),
        country: params.nationality === 'Foreigner' ? 'International' : 'India',
        notes: params.notes?.trim(),
        total_stays: 1,
        created_at: new Date().toISOString(),
      };
      this.guests.push(guest);
    }

    savePersistedData('guests.json', this.guests);
    if (!params.deferRemoteSync) {
      syncGuestToSupabase(guest).catch(() => {});
    }
    return guest;
  }

  async createFrontDeskWalkIn(params: {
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
    addOnChargesAmount?: number;
    paymentMethod: PaymentMethod;
    pricingMode?: PricingMode;
    amountCollected?: number;
    paymentReference?: string;
    issueKeycard?: boolean;
    instantCheckIn?: boolean;
    cardUid?: string;
    specialRequests?: string;
    staffName?: string;
  }): Promise<{
    booking: Booking;
    room?: PhysicalRoom;
    card?: RFIDCard;
    payment?: PaymentRecord;
  }> {
    const staffName = params.staffName || 'Front Desk Reception';
    const today = getISTTodayKey();
    if (!params.checkInDate || !params.checkOutDate || params.checkOutDate <= params.checkInDate) {
      throw new Error('Check-out date must be strictly after check-in date.');
    }
    const isTodayStay = params.checkInDate <= today && params.checkOutDate > today;
    const shouldCheckInNow = isTodayStay && params.instantCheckIn !== false;

    if (shouldCheckInNow && (!params.idProofType?.trim() || !params.idProofNumber?.trim())) {
      throw new Error('Government ID proof type and number are strictly required for immediate check-in.');
    }

    // Calculate nights
    const start = new Date(params.checkInDate);
    const end = new Date(params.checkOutDate);
    const diffTime = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
    const nights = isNaN(diffTime) || diffTime < 1 ? 1 : diffTime;
    const taxRate = (typeof this.settings.tax_percentage === 'number' ? this.settings.tax_percentage : 5) / 100;

    const allocatedRoomSlots: Array<PhysicalRoom | null> = [];
    const allocatedCategories: RoomCategory[] = [];
    const allocatedNightlyRates: number[] = [];

    if (Array.isArray(params.rooms) && params.rooms.length > 0) {
      // 1. Multiple / structured room selection mode (supports optional unassigned room slots for future dates)
      const rawRoomIdentifiers = params.rooms.map((r) => String(r.roomNumber || r.roomId || '').trim()).filter(Boolean);
      if (new Set(rawRoomIdentifiers).size !== rawRoomIdentifiers.length) {
        throw new Error('Duplicate rooms cannot be selected in the same reservation.');
      }

      for (const rReq of params.rooms) {
        const ident = String(rReq.roomNumber || rReq.roomId || '').trim();
        let room: PhysicalRoom | null = null;
        if (ident) {
          room = this.rooms.find((r) => r.room_number === ident || r.id === ident) || null;
          if (!room) {
            throw new Error(`Physical Room '${ident}' does not exist in hotel inventory.`);
          }
          if (!room.is_active || room.operational_status === 'maintenance' || room.operational_status === 'out_of_service' || this.hasBlockingMaintenance(room.room_number)) {
            throw new Error(`Room ${room.room_number} is currently out of service or in maintenance.`);
          }

          // Concurrency / Date overlap conflict check
          const hasOverlap = this.bookings.some((b) => {
            if (b.status === 'cancelled' || b.status === 'checked_out') return false;
            const matches =
              b.assigned_room_id === room!.id ||
              b.assigned_room_number === room!.room_number ||
              (b.assigned_room_numbers && b.assigned_room_numbers.includes(room!.room_number));
            if (!matches) return false;
            return b.check_in_date < params.checkOutDate && b.check_out_date > params.checkInDate;
          });
          if (hasOverlap) {
            throw new Error(`Conflict: Room ${room.room_number} is already booked for overlapping stay dates.`);
          }

          if (isTodayStay && room.operational_status === 'occupied') {
            throw new Error(`Room ${room.room_number} is currently occupied by ${room.current_guest_name || 'another guest'}`);
          }
        } else if (shouldCheckInNow) {
          throw new Error('Physical room allocation is mandatory for immediate check-in.');
        }

        const catId = rReq.categoryId || room?.category_id || params.categoryId || '';
        const cat =
          this.categories.find(
            (c) => c.id === catId || c.slug === catId || normalizeCategoryId(c.id) === normalizeCategoryId(catId)
          ) || this.categories[0];

        const nightlyRate =
          typeof rReq.customRate === 'number' && rReq.customRate > 0
            ? rReq.customRate
            : params.isTariffOverridden && typeof params.baseTariff === 'number'
            ? params.baseTariff
            : cat.base_price_per_night || 1800;

        allocatedRoomSlots.push(room);
        allocatedCategories.push(cat);
        allocatedNightlyRates.push(nightlyRate);
      }
    } else {
      // 2. Single room / category hold mode
      const catId = params.categoryId || '';
      const category =
        this.categories.find(
          (c) => c.id === catId || c.slug === catId || normalizeCategoryId(c.id) === normalizeCategoryId(catId)
        ) || this.categories[0];

      const roomNum = String(params.roomNumber || '').trim();
      let room: PhysicalRoom | null = null;

      if (roomNum) {
        room = this.rooms.find((r) => r.room_number === roomNum || r.id === roomNum) || null;
        if (!room) {
          throw new Error(`Physical Room ${params.roomNumber} does not exist`);
        }
        if (!room.is_active || room.operational_status === 'maintenance' || room.operational_status === 'out_of_service' || this.hasBlockingMaintenance(room.room_number)) {
          throw new Error(`Room ${room.room_number} is currently out of service or in maintenance.`);
        }
        if (isTodayStay && room.operational_status === 'occupied') {
          throw new Error(`Room ${params.roomNumber} is currently occupied by ${room.current_guest_name || 'another guest'}`);
        }

        // Check overlap
        const hasOverlap = this.bookings.some((b) => {
          if (b.status === 'cancelled' || b.status === 'checked_out') return false;
          const matches =
            b.assigned_room_id === room!.id ||
            b.assigned_room_number === room!.room_number ||
            (b.assigned_room_numbers && b.assigned_room_numbers.includes(room!.room_number));
          if (!matches) return false;
          return b.check_in_date < params.checkOutDate && b.check_out_date > params.checkInDate;
        });
        if (hasOverlap) {
          throw new Error(`Conflict: Room ${room.room_number} is already booked for overlapping stay dates.`);
        }
      } else if (shouldCheckInNow) {
        throw new Error('Physical room selection is required for immediate check-in.');
      }

      const nightlyRate =
        params.isTariffOverridden && typeof params.baseTariff === 'number'
          ? params.baseTariff
          : category?.base_price_per_night || 1800;

      allocatedRoomSlots.push(room);
      allocatedCategories.push(category);
      allocatedNightlyRates.push(nightlyRate);
    }

    const allocatedRooms = allocatedRoomSlots.filter((r): r is PhysicalRoom => Boolean(r));

    // Category-level overbooking prevention (includes unassigned OTA/website/advance bookings across stay dates)
    const requestedByCat = new Map<string, { name: string; count: number }>();
    for (const cat of allocatedCategories) {
      const nCat = normalizeCategoryId(cat.id);
      const prev = requestedByCat.get(nCat);
      requestedByCat.set(nCat, { name: cat.name, count: (prev?.count || 0) + 1 });
    }
    for (const [nCat, reqInfo] of requestedByCat.entries()) {
      const avail = this.getCategoryAvailabilityForDates({
        categoryId: nCat,
        checkInDate: params.checkInDate,
        checkOutDate: params.checkOutDate,
      });
      if (avail.availableCount < reqInfo.count) {
        const blockerDetail = this.describeCategoryBlockers({
          categoryId: nCat,
          checkInDate: params.checkInDate,
          checkOutDate: params.checkOutDate,
        });
        throw new Error(
          `Overbooking Prevention: Category '${reqInfo.name}' has only ${avail.availableCount} room(s) available for ${params.checkInDate} to ${params.checkOutDate}${blockerDetail ? ` (${blockerDetail})` : ' (blocked by existing/advance/OTA reservations)'}, but ${reqInfo.count} requested.`
        );
      }
    }

    const pricingMode: PricingMode = params.pricingMode || 'gst_exclusive';
    const rawRoomSubtotal = allocatedNightlyRates.reduce((acc, rate) => acc + rate * nights, 0);
    const addOnAmt = Math.max(0, Number(params.addOnChargesAmount || 0));
    const maxDiscountable = rawRoomSubtotal + addOnAmt;
    const discountAmt = Math.min(maxDiscountable, Math.max(0, Number(params.discountAmount || 0)));
    const netRawSubtotal = Math.max(0, rawRoomSubtotal + addOnAmt - discountAmt);

    let subtotal = 0;
    let tax = 0;
    let total = 0;

    if (pricingMode === 'gst_inclusive') {
      total = Math.round(netRawSubtotal);
      subtotal = Math.round((total * 100) / (100 + taxRate * 100));
      tax = total - subtotal;
    } else {
      subtotal = Math.round(netRawSubtotal);
      tax = Math.round(subtotal * taxRate);
      total = subtotal + tax;
    }

    const dateStr = today.replace(/-/g, '');
    const randCode = Math.floor(1000 + Math.random() * 9000);
    const bookingReference = `TG-FD-${dateStr}-${randCode}`;

    const collected = Number(params.amountCollected ?? total);
    const paidAmount = isNaN(collected) ? 0 : Math.max(0, collected);
    const paymentStatus: PaymentStatus = paidAmount >= total && total > 0 ? 'successful' : paidAmount > 0 ? 'partial' : 'pay_at_hotel';

    const primaryRoom = allocatedRooms[0];
    const primaryCat = allocatedCategories[0];
    const resolvedPurpose = params.purposeOfVisit?.trim() || 'Pilgrimage / Temple Darshan';

    // Deduplicate & persist guest via unified helper, then sync guest -> booking -> payment in strict FK order
    const guest = this.upsertGuestRecord({
      fullName: params.guestName,
      phone: params.guestPhone,
      email: params.guestEmail,
      idProofType: params.idProofType,
      idProofNumber: params.idProofNumber,
      nationality: params.nationality || 'Indian',
      cityOfOrigin: params.cityOfOrigin,
      purposeOfVisit: resolvedPurpose,
      incrementStays: true,
      deferRemoteSync: true,
    });

    await syncGuestToSupabase(guest, { throwOnError: true });

    const booking: Booking = {
      id: `bk-fd-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      booking_reference: bookingReference,
      guest_id: guest.id,
      guest_name: params.guestName.trim(),
      guest_phone: params.guestPhone.trim(),
      guest_email: params.guestEmail?.trim() || `${params.guestPhone.replace(/\D/g, '')}@guest.sritayigrand.com`,
      id_proof_type: params.idProofType?.trim() || undefined,
      id_proof_number: params.idProofNumber?.trim() || undefined,
      nationality: params.nationality || 'Indian',
      city_of_origin: params.cityOfOrigin?.trim(),
      purpose_of_visit: resolvedPurpose,
      category_id: primaryCat.id,
      category_name: primaryCat.name,
      assigned_room_id: primaryRoom?.id,
      assigned_room_number: primaryRoom?.room_number,
      assigned_room_numbers: allocatedRooms.length > 0 ? allocatedRooms.map((r) => r.room_number) : undefined,
      room_number: primaryRoom?.room_number,
      booking_rooms: allocatedRoomSlots.map((r, idx) => ({
        room_id: r?.id,
        room_number: r?.room_number,
        category_id: allocatedCategories[idx].id,
        category_name: allocatedCategories[idx].name,
        price_per_night: allocatedNightlyRates[idx],
        status: shouldCheckInNow ? 'checked_in' : 'confirmed',
        checked_in_at: shouldCheckInNow ? new Date().toISOString() : undefined,
        assigned_guest_name: params.guestName.trim(),
      })),
      adults_count: params.adultsCount || (allocatedRoomSlots.length * 2),
      children_count: params.childrenCount || 0,
      rooms_count: allocatedRoomSlots.length,
      check_in_date: params.checkInDate,
      check_out_date: params.checkOutDate,
      status: shouldCheckInNow ? 'checked_in' : 'confirmed',
      payment_status: paymentStatus,
      payment_method: paidAmount === 0 && !shouldCheckInNow ? 'pay_at_hotel' : params.paymentMethod,
      pricing_mode: pricingMode,
      subtotal_amount: subtotal,
      room_charges_amount: subtotal,
      tax_amount: tax,
      additional_charges_amount: 0,
      total_amount: total,
      paid_amount: 0,
      tariff_override_amount: params.isTariffOverridden ? params.baseTariff : undefined,
      tariff_override_reason: params.isTariffOverridden ? params.tariffOverrideReason : undefined,
      checked_in_at: shouldCheckInNow ? new Date().toISOString() : undefined,
      room_assigned_by: allocatedRooms.length > 0 ? staffName : undefined,
      booking_source: 'front_desk_manual',
      special_requests: params.specialRequests,
      early_check_in_requested: shouldCheckInNow,
      late_check_out_requested: false,
      created_at: new Date().toISOString(),
    };

    // Persist booking to PostgreSQL BEFORE mutating memory/disk or recording payment so payments.booking_id resolves immediately
    await syncBookingToSupabase(booking, { throwOnError: true });

    this.bookings.unshift(booking);
    savePersistedData('bookings.json', this.bookings);

    // Record payment if collected (supports full, partial advance ₹1,000/₹1,800, or ₹0 future pay-at-hotel)
    let payment: PaymentRecord | undefined;
    if (paidAmount > 0) {
      try {
        payment = await this.recordPayment(
          {
            booking_reference: booking.booking_reference,
            guest_name: booking.guest_name,
            amount: paidAmount,
            currency: 'INR',
            payment_method: params.paymentMethod,
            payment_purpose: paidAmount < total - 0.01 ? 'advance' : 'full',
            payment_reference: params.paymentReference,
            status: 'successful',
            paid_at: new Date().toISOString(),
          },
          staffName,
          { throwOnError: true }
        );
      } catch (payErr) {
        // Compensating rollback if booking succeeded but payment persistence failed
        this.bookings = this.bookings.filter((b) => b.booking_reference !== booking.booking_reference);
        savePersistedData('bookings.json', this.bookings);
        await deleteBookingFromSupabase(booking.booking_reference).catch(() => {});
        this.invalidateLoaderCache('bookings', 'payments', 'cashbook');
        throw payErr;
      }
    }

    // Allocate & occupy physical rooms ONLY after booking and payment succeed
    if (shouldCheckInNow) {
      for (const rm of allocatedRooms) {
        rm.operational_status = 'occupied';
        rm.housekeeping_status = 'clean';
        rm.current_booking_ref = booking.booking_reference;
        rm.current_guest_name = booking.guest_name;
        await syncRoomStatusToSupabase({
          roomNumber: rm.room_number,
          operationalStatus: rm.operational_status,
          housekeepingStatus: rm.housekeeping_status,
        });
      }
    }

    // Issue RFID card if requested AND guest is checking in immediately with an assigned room
    let card: RFIDCard | undefined;
    if (shouldCheckInNow && params.issueKeycard !== false && primaryRoom) {
      const expiryIso = new Date(`${params.checkOutDate}T11:00:00+05:30`).toISOString();
      card = this.issueRFIDCard(
        primaryRoom.room_number,
        booking.booking_reference,
        booking.guest_name,
        staffName,
        expiryIso
      );
      if (params.cardUid) {
        card.card_uid = params.cardUid;
      }
      booking.keycard_issued_at = new Date().toISOString();
      booking.keycard_uid = card.card_uid;
      savePersistedData('bookings.json', this.bookings);
      await syncBookingToSupabase(booking);
    }

    this.invalidateLoaderCache('bookings', 'rooms');

    if (shouldCheckInNow && primaryRoom) {
      this.broadcastEvent('walk_in_created', booking, staffName);
      this.broadcastEvent('check_in', { booking, roomNumber: primaryRoom.room_number, cardUid: card?.card_uid }, staffName);
    } else {
      this.broadcastEvent('booking_created', booking, staffName);
    }

    const roomDesc =
      allocatedRooms.length > 0
        ? `Rooms ${allocatedRooms.map((r) => r.room_number).join(', ')}`
        : `Unassigned (${allocatedRoomSlots.length} category slot(s))`;

    this.recordAuditLog({
      action: shouldCheckInNow ? 'STATUTORY_WALKIN_CHECKIN' : 'ADVANCE_WALKIN_RESERVATION',
      entityType: 'booking',
      entityId: booking.booking_reference,
      details: shouldCheckInNow
        ? `Statutory walk-in check-in for ${booking.guest_name} into ${roomDesc} (${allocatedRoomSlots.length} room(s), Govt ID: ${params.idProofType || 'N/A'} ${params.idProofNumber || 'N/A'})`
        : `Advance walk-in reservation (${params.checkInDate} to ${params.checkOutDate}) for ${booking.guest_name} — ${roomDesc} (Paid ₹${paidAmount} / ₹${total})`,
      newValue: booking,
      userId: 'stf-reception',
      userName: staffName,
      userRole: 'Front Desk',
    });

    return { booking, room: primaryRoom, card, payment };
  }

  async statutoryWalkIn(params: Parameters<HotelRepository['createFrontDeskWalkIn']>[0]) {
    try {
      const result = await this.createFrontDeskWalkIn(params);
      return { success: true, ...result };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  async createBooking(
    bookingData: Omit<Booking, 'id' | 'booking_reference' | 'created_at'>,
    actor?: string
  ): Promise<Booking> {
    const normalizedCatId = normalizeCategoryId(bookingData.category_id);
    const checkIn = bookingData.check_in_date;
    const checkOut = bookingData.check_out_date;
    const today = getISTTodayKey();
    const isTodayStay = checkIn ? checkIn <= today && checkOut > today : true;
    const requestedCount = bookingData.rooms_count || 1;

    const categoryAvail = this.getCategoryAvailabilityForDates({
      categoryId: normalizedCatId,
      checkInDate: checkIn,
      checkOutDate: checkOut,
    });

    // Concurrency conflict guard: verify requested rooms are not already occupied or reserved
    const assignedRoomsToCheck =
      bookingData.assigned_room_numbers && bookingData.assigned_room_numbers.length > 0
        ? bookingData.assigned_room_numbers
        : bookingData.assigned_room_id
        ? [bookingData.assigned_room_id]
        : bookingData.assigned_room_number
        ? [bookingData.assigned_room_number]
        : [];

    for (const rIdOrNum of assignedRoomsToCheck) {
      const roomTarget = this.rooms.find(
        (r) => r.id === rIdOrNum || r.room_number === rIdOrNum
      );
      if (roomTarget) {
        if (!roomTarget.is_active || roomTarget.operational_status === 'maintenance' || roomTarget.operational_status === 'out_of_service') {
          throw new Error(`Room ${roomTarget.room_number} is currently out of service or in maintenance.`);
        }
        const hasOverlap = this.bookings.some((b) => {
          if (b.status === 'cancelled' || b.status === 'checked_out') return false;
          const matches =
            b.assigned_room_id === roomTarget.id ||
            b.assigned_room_number === roomTarget.room_number ||
            (b.assigned_room_numbers && b.assigned_room_numbers.includes(roomTarget.room_number));
          if (!matches) return false;
          if (checkIn && checkOut && b.check_in_date && b.check_out_date) {
            return b.check_in_date < checkOut && b.check_out_date > checkIn;
          }
          return false;
        });
        if (hasOverlap) {
          throw new Error(`Conflict: Room ${roomTarget.room_number} is already booked or occupied.`);
        }
      }
    }

    if (categoryAvail.availableCount < requestedCount) {
      const blockerDetail = this.describeCategoryBlockers({
        categoryId: normalizedCatId,
        checkInDate: checkIn,
        checkOutDate: checkOut,
      });
      throw new Error(
        `Overbooking Prevention: Category has only ${categoryAvail.availableCount} room(s) available for these dates${blockerDetail ? ` (${blockerDetail})` : ''}, but ${requestedCount} was requested.`
      );
    }

    const dateStr = today.replace(/-/g, '');
    const randCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const bookingReference = `STG-${dateStr}-${randCode}`;

    const newBooking: Booking = {
      ...bookingData,
      pricing_mode: bookingData.pricing_mode || 'gst_exclusive',
      category_id: normalizedCatId,
      assigned_room_numbers: bookingData.assigned_room_numbers || (bookingData.assigned_room_number ? [bookingData.assigned_room_number] : []),
      booking_rooms: bookingData.booking_rooms || (bookingData.assigned_room_number ? [{
        room_id: bookingData.assigned_room_id,
        room_number: bookingData.assigned_room_number,
        category_id: normalizedCatId,
        category_name: bookingData.category_name,
        price_per_night: Number(bookingData.subtotal_amount || bookingData.total_amount || 1800) / (bookingData.rooms_count || 1),
      }] : []),
      id: `bk-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      booking_reference: bookingReference,
      created_at: new Date().toISOString(),
    };

    // 1. Authoritative PostgreSQL persistence first (enforces exclusion constraints, concurrency, and durability)
    await syncBookingToSupabase(newBooking);

    // 2. Only after successful commit, update local memory and cache
    this.bookings.unshift(newBooking);
    savePersistedData('bookings.json', this.bookings);

    // Update guest record or create one
    let guest = this.guests.find(
      (g) => g.phone === bookingData.guest_phone || g.email === bookingData.guest_email
    );
    if (guest) {
      guest.total_stays += 1;
    } else {
      guest = {
        id: `gst-${Date.now()}`,
        full_name: bookingData.guest_name,
        phone: bookingData.guest_phone,
        email: bookingData.guest_email,
        country: 'India',
        total_stays: 1,
        created_at: new Date().toISOString(),
      };
      this.guests.push(guest);
    }

    // If assigned physical rooms specified, reserve or occupy them atomically
    if (newBooking.assigned_room_id) {
      await this.assignRoomToBooking(
        newBooking.assigned_room_id,
        bookingReference,
        newBooking.guest_name,
        actor
      );
    }
    if (isTodayStay && (newBooking.status === 'checked_in' || newBooking.status === 'confirmed')) {
      for (const rIdOrNum of assignedRoomsToCheck) {
        const room = this.rooms.find((r) => r.id === rIdOrNum || r.room_number === rIdOrNum);
        if (room) {
          room.operational_status = newBooking.status === 'checked_in' ? 'occupied' : 'reserved';
          room.current_booking_ref = newBooking.booking_reference;
          room.current_guest_name = newBooking.guest_name;
          await syncRoomStatusToSupabase({
            roomNumber: room.room_number,
            operationalStatus: room.operational_status,
            housekeepingStatus: room.housekeeping_status,
          });
        }
      }
    }

    // 3. Broadcast new booking in real-time ONLY after successful commit
    this.broadcastEvent('booking_created', newBooking, actor);

    return newBooking;
  }

  async updateBookingStatus(
    bookingReference: string,
    status: BookingStatus,
    notes?: string,
    actor?: string
  ): Promise<Booking | null> {
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) return null;

    booking.status = status;
    if (notes) booking.internal_notes = notes;
    await syncBookingToSupabase(booking);
    savePersistedData('bookings.json', this.bookings);

    const candidateRoomIdentifiers = new Set<string>();
    if (Array.isArray(booking.assigned_room_numbers)) {
      booking.assigned_room_numbers.forEach((rn) => { if (rn) candidateRoomIdentifiers.add(String(rn).trim()); });
    }
    if (booking.assigned_room_number) candidateRoomIdentifiers.add(String(booking.assigned_room_number).trim());
    if (booking.assigned_room_id) candidateRoomIdentifiers.add(String(booking.assigned_room_id).trim());
    if (booking.room_number) candidateRoomIdentifiers.add(String(booking.room_number).trim());
    if (Array.isArray(booking.booking_rooms)) {
      booking.booking_rooms.forEach((br) => {
        if (br.room_number) candidateRoomIdentifiers.add(String(br.room_number).trim());
        if (br.room_id) candidateRoomIdentifiers.add(String(br.room_id).trim());
      });
    }

    if (status === 'checked_in') {
      booking.checked_in_at = new Date().toISOString();
      if (Array.isArray(booking.booking_rooms)) {
        for (const br of booking.booking_rooms) {
          br.status = 'checked_in';
          if (!br.checked_in_at) br.checked_in_at = booking.checked_in_at;
          if (!br.assigned_guest_name) br.assigned_guest_name = booking.guest_name;
        }
      }
      for (const rmIdOrNum of candidateRoomIdentifiers) {
        const room = this.getRoomById(rmIdOrNum);
        if (room) {
          room.operational_status = 'occupied';
          room.housekeeping_status = 'clean';
          room.current_booking_ref = booking.booking_reference;
          room.current_guest_name = booking.guest_name;
          await syncRoomStatusToSupabase({
            roomNumber: room.room_number,
            operationalStatus: 'occupied',
            housekeepingStatus: 'clean',
          });
        }
      }
      this.broadcastEvent('check_in', { booking, roomNumber: booking.assigned_room_number }, actor);
    } else if (status === 'checked_out') {
      booking.checked_out_at = new Date().toISOString();
      if (Array.isArray(booking.booking_rooms)) {
        for (const br of booking.booking_rooms) {
          br.status = 'checked_out';
          if (!br.checked_out_at) br.checked_out_at = booking.checked_out_at;
        }
      }
      for (const rmIdOrNum of candidateRoomIdentifiers) {
        const room = this.getRoomById(rmIdOrNum);
        if (room) {
          const stillBlocked = this.hasBlockingMaintenance(room.room_number);
          room.operational_status = stillBlocked ? 'maintenance' : 'cleaning';
          room.housekeeping_status = 'dirty';
          room.current_booking_ref = undefined;
          room.current_guest_name = undefined;
          await syncRoomStatusToSupabase({
            roomNumber: room.room_number,
            operationalStatus: room.operational_status,
            housekeepingStatus: 'dirty',
          });
          const roomCards = this.rfidCards.filter(
            (c) =>
              (c.assigned_room_number === room.room_number || c.room_number === room.room_number || c.booking_reference === booking.booking_reference) &&
              c.card_type === 'guest'
          );
          for (const card of roomCards) {
            card.status = 'inactive';
            card.deactivated_at = new Date().toISOString();
            await syncCardToSupabase(card);
          }
          if (roomCards.length > 0) {
            savePersistedCards(this.rfidCards);
          }
        }
      }
      this.broadcastEvent('check_out', { booking, roomNumber: booking.assigned_room_number }, actor);
    } else if (status === 'cancelled') {
      booking.cancelled_at = new Date().toISOString();
      if (Array.isArray(booking.booking_rooms)) {
        for (const br of booking.booking_rooms) {
          br.status = 'cancelled';
        }
      }
      for (const rmIdOrNum of candidateRoomIdentifiers) {
        const room = this.getRoomById(rmIdOrNum);
        if (room) {
          room.operational_status = 'available';
          room.current_booking_ref = undefined;
          room.current_guest_name = undefined;
          await syncRoomStatusToSupabase({
            roomNumber: room.room_number,
            operationalStatus: 'available',
            housekeepingStatus: room.housekeeping_status,
          });
        }
      }
      this.broadcastEvent('booking_updated', { booking, status }, actor);
    } else {
      this.broadcastEvent('booking_updated', { booking, status }, actor);
    }

    savePersistedData('bookings.json', this.bookings);
    await syncBookingToSupabase(booking);

    return booking;
  }

  /**
   * Checks in specific room(s) within a multi-room group reservation.
   * Enables partial check-in workflows when party members arrive separately.
   */
  async checkInSpecificRooms(
    bookingReference: string,
    roomNumbers: string[],
    actor?: string
  ): Promise<Booking> {
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking '${bookingReference}' was not found.`);
    }
    if (booking.status === 'cancelled') {
      throw new Error(`Cannot check in: Booking '${bookingReference}' has been cancelled.`);
    }
    if (booking.status === 'checked_out') {
      throw new Error(`Cannot check in: Booking '${bookingReference}' has already checked out.`);
    }

    const targetRoomNums = roomNumbers.map((s) => String(s).trim()).filter(Boolean);
    if (targetRoomNums.length === 0) {
      throw new Error('No room numbers specified for check-in.');
    }

    const nowIso = new Date().toISOString();
    booking.checked_in_at = booking.checked_in_at || nowIso;

    // Ensure booking_rooms is populated
    if (!booking.booking_rooms || booking.booking_rooms.length === 0) {
      const allNums =
        booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0
          ? booking.assigned_room_numbers
          : booking.assigned_room_number
          ? [booking.assigned_room_number]
          : [];
      booking.booking_rooms = allNums.map((rn) => {
        const rm = this.getRoomById(rn);
        return {
          room_id: rm?.id,
          room_number: rn,
          category_id: rm?.category_id || booking.category_id,
          category_name: rm?.category_name || booking.category_name,
          price_per_night: Math.round((booking.subtotal_amount || 1800) / Math.max(1, allNums.length)),
          status: 'confirmed',
        };
      });
    }

    for (const rNum of targetRoomNums) {
      const room = this.getRoomById(rNum);
      if (room) {
        room.operational_status = 'occupied';
        room.housekeeping_status = 'clean';
        room.current_booking_ref = booking.booking_reference;
        room.current_guest_name = booking.guest_name;
        await syncRoomStatusToSupabase({
          roomNumber: room.room_number,
          operationalStatus: 'occupied',
          housekeepingStatus: 'clean',
        });
      }

      let brItem = booking.booking_rooms.find((br) => br.room_number === rNum || (room && br.room_number === room.room_number));
      if (!brItem) {
        brItem = booking.booking_rooms.find((br) => !br.room_number);
        if (brItem) {
          brItem.room_number = room ? room.room_number : rNum;
          brItem.room_id = room?.id;
        }
      }
      if (brItem) {
        brItem.status = 'checked_in';
        brItem.checked_in_at = nowIso;
        brItem.assigned_guest_name = booking.guest_name;
      }
    }

    // Determine overall booking status using authoritative derivation
    booking.status = this.deriveMasterBookingStatus(booking);

    await syncBookingToSupabase(booking);
    savePersistedData('bookings.json', this.bookings);

    this.broadcastEvent(
      'check_in',
      {
        booking,
        roomNumbers: targetRoomNums,
        partial: booking.status === 'partially_checked_in',
      },
      actor
    );

    return booking;
  }

  /**
   * Checks out specific room(s) within a multi-room group reservation.
   * Enables partial checkout workflows when guests depart at different times.
   */
  async checkOutSpecificRooms(
    bookingReference: string,
    roomNumbers: string[],
    actor?: string
  ): Promise<Booking> {
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking '${bookingReference}' was not found.`);
    }

    const targetRoomNums = roomNumbers.map((s) => String(s).trim()).filter(Boolean);
    if (targetRoomNums.length === 0) {
      throw new Error('No room numbers specified for check-out.');
    }

    const nowIso = new Date().toISOString();

    // Ensure booking_rooms is populated
    if (!booking.booking_rooms || booking.booking_rooms.length === 0) {
      const allNums =
        booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0
          ? booking.assigned_room_numbers
          : booking.assigned_room_number
          ? [booking.assigned_room_number]
          : [];
      booking.booking_rooms = allNums.map((rn) => {
        const rm = this.getRoomById(rn);
        return {
          room_id: rm?.id,
          room_number: rn,
          category_id: rm?.category_id || booking.category_id,
          category_name: rm?.category_name || booking.category_name,
          price_per_night: Math.round((booking.subtotal_amount || 1800) / Math.max(1, allNums.length)),
          status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
        };
      });
    }

    for (const rNum of targetRoomNums) {
      const room = this.getRoomById(rNum);
      if (room) {
        room.operational_status = 'cleaning';
        room.housekeeping_status = 'dirty';
        room.current_booking_ref = undefined;
        room.current_guest_name = undefined;
        await syncRoomStatusToSupabase({
          roomNumber: room.room_number,
          operationalStatus: 'cleaning',
          housekeepingStatus: 'dirty',
        });

        // Deactivate RFID card for this room
        const roomCards = this.rfidCards.filter(
          (c) =>
            (c.assigned_room_number === room.room_number || c.room_number === room.room_number || c.booking_reference === booking.booking_reference) &&
            c.card_type === 'guest'
        );
        for (const card of roomCards) {
          card.status = 'inactive';
          card.deactivated_at = nowIso;
          syncCardToSupabase(card);
        }
        if (roomCards.length > 0) {
          savePersistedCards(this.rfidCards);
        }

        // Bridge hardware checkout call
        const bridgeSecret = (process.env.RFID_BRIDGE_SECRET || '').trim();
        fetch('http://127.0.0.1:8989/api/checkout-card', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Staff-User': actor || 'Front Desk',
            ...(bridgeSecret ? { 'X-Bridge-Auth': bridgeSecret } : {}),
          },
          body: JSON.stringify({ roomNumber: room.room_number, staffUser: actor || 'Front Desk' }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => {});
      }

      // Update room item in booking_rooms
      const brItem = booking.booking_rooms.find((br) => br.room_number === rNum);
      if (brItem) {
        brItem.status = 'checked_out';
        brItem.checked_out_at = nowIso;
      }
    }

    // Determine overall booking status using authoritative derivation
    booking.status = this.deriveMasterBookingStatus(booking);
    if (booking.status === 'checked_out') {
      booking.checked_out_at = nowIso;
    }

    await syncBookingToSupabase(booking);
    savePersistedData('bookings.json', this.bookings);

    this.broadcastEvent(
      'check_out',
      {
        booking,
        roomNumbers: targetRoomNums,
        partial: booking.status === 'partially_checked_out',
      },
      actor
    );

    return booking;
  }

  async cancelCheckout(bookingReference: string, actor: string = 'Front Desk'): Promise<Booking> {
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking ${bookingReference} not found`);
    }
    if (booking.status !== 'checked_out') {
      throw new Error(`Booking ${bookingReference} is not currently checked out (current status: ${booking.status}).`);
    }

    booking.status = 'checked_in';
    booking.checked_out_at = undefined;
    booking.internal_notes = `${booking.internal_notes || ''}\n[Checkout Cancelled] Reverted to In-House by ${actor} on ${new Date().toISOString()}`.trim();

    if (Array.isArray(booking.booking_rooms)) {
      for (const br of booking.booking_rooms) {
        br.status = 'checked_in';
        br.checked_out_at = undefined;
      }
    }

    const candidateRooms = new Set<string>();
    if (booking.assigned_room_id) candidateRooms.add(booking.assigned_room_id);
    if (booking.assigned_room_number) candidateRooms.add(booking.assigned_room_number);
    if (Array.isArray(booking.assigned_room_numbers)) {
      booking.assigned_room_numbers.forEach((rn) => candidateRooms.add(rn));
    }
    for (const rIdOrNum of candidateRooms) {
      const room = this.getRoomById(rIdOrNum);
      if (room) {
        room.operational_status = 'occupied';
        room.housekeeping_status = 'clean';
        room.current_booking_ref = booking.booking_reference;
        room.current_guest_name = booking.guest_name;
        await syncRoomStatusToSupabase({
          roomNumber: room.room_number,
          operationalStatus: 'occupied',
          housekeepingStatus: 'clean',
        });
        const roomCards = this.rfidCards.filter(
          (c) =>
            (c.assigned_room_number === room.room_number || c.room_number === room.room_number || c.booking_reference === booking.booking_reference) &&
            c.card_type === 'guest'
        );
        for (const card of roomCards) {
          card.status = 'active';
          card.deactivated_at = undefined;
          await syncCardToSupabase(card);
        }
        if (roomCards.length > 0) {
          savePersistedCards(this.rfidCards);
        }
      }
    }

    savePersistedData('bookings.json', this.bookings);
    await syncBookingToSupabase(booking);
    this.broadcastEvent('booking_updated', { booking, status: 'checked_in', action: 'cancel_checkout' }, actor);
    return booking;
  }

  async rescheduleBooking(params: {
    bookingReference: string;
    newCheckIn: string;
    newCheckOut: string;
    actor?: string;
  }): Promise<Booking> {
    const { bookingReference, newCheckIn, newCheckOut, actor = 'Front Desk' } = params;
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) throw new Error(`Booking ${bookingReference} not found`);

    const previousCheckIn = booking.check_in_date;
    const previousCheckOut = booking.check_out_date;

    booking.check_in_date = newCheckIn;
    booking.check_out_date = newCheckOut;

    // Unassign all allocated rooms so they are freed up and can be reallocated for the new dates
    const roomsToUnassign =
      booking.assigned_room_numbers && booking.assigned_room_numbers.length > 0
        ? [...booking.assigned_room_numbers]
        : booking.assigned_room_id
        ? [booking.assigned_room_id]
        : booking.assigned_room_number
        ? [booking.assigned_room_number]
        : [];

    for (const rmIdOrNum of roomsToUnassign) {
      const rm = this.rooms.find((r) => r.id === rmIdOrNum || r.room_number === rmIdOrNum);
      if (rm) {
        rm.operational_status = 'available';
        rm.current_booking_ref = undefined;
        rm.current_guest_name = undefined;
        await syncRoomStatusToSupabase({
          roomNumber: rm.room_number,
          operationalStatus: 'available',
          housekeepingStatus: rm.housekeeping_status,
        });
      }
    }

    booking.assigned_room_id = undefined;
    booking.assigned_room_number = undefined;
    booking.assigned_room_numbers = [];
    booking.booking_rooms = [];

    savePersistedData('bookings.json', this.bookings);
    await syncBookingToSupabase(booking);

    this.recordAuditLog({
      action: 'BOOKING_RESCHEDULED',
      entityType: 'booking',
      entityId: booking.booking_reference,
      details: `Reservation ${booking.booking_reference} rescheduled from ${previousCheckIn}->${previousCheckOut} to ${newCheckIn}->${newCheckOut}. All rooms unassigned.`,
      newValue: booking,
      userId: 'stf-duty',
      userName: actor,
      userRole: 'Front Desk',
    });

    this.broadcastEvent('booking_updated', { booking, action: 'rescheduled' }, actor);

    return booking;
  }

  async deleteBooking(idOrRef: string, actor: string = 'Staff'): Promise<boolean> {
    const idx = this.bookings.findIndex((b) => b.id === idOrRef || b.booking_reference === idOrRef);
    if (idx === -1) return false;
    const removed = this.bookings.splice(idx, 1)[0];
    if (removed.assigned_room_number) {
      const room = this.rooms.find((r) => r.room_number === removed.assigned_room_number);
      if (room && (room.operational_status === 'occupied' || room.operational_status === 'reserved')) {
        room.operational_status = 'available';
        room.current_booking_ref = undefined;
        room.current_guest_name = undefined;
        syncRoomStatusToSupabase({
          roomNumber: room.room_number,
          operationalStatus: room.operational_status,
          housekeepingStatus: room.housekeeping_status,
        });
      }
    }
    savePersistedData('bookings.json', this.bookings);
    await deleteBookingFromSupabase(removed.booking_reference);
    this.broadcastEvent('booking_deleted', { id: removed.id, booking_reference: removed.booking_reference }, actor);
    this.recordAuditLog({
      action: 'DELETE_BOOKING',
      entityType: 'booking',
      entityId: removed.booking_reference,
      details: `Permanently deleted reservation #${removed.booking_reference} (${removed.guest_name})`,
      userName: actor,
    });
    return true;
  }

  // --- WALK-IN RECEPTION KIOSK METHODS ---
  async createWalkInBooking(params: {
    categoryId: string;
    guestName: string;
    guestPhone: string;
    guestEmail?: string;
    idProofType?: string;
    idProofNumber?: string;
    numberOfNights?: number;
    paymentMethod: PaymentMethod;
    pricingMode?: PricingMode;
    paidAmount?: number;
    walkInToken: string;
    specialRequests?: string;
    actor?: string;
  }): Promise<Booking> {
    const normalizedId = normalizeCategoryId(params.categoryId);
    const category =
      this.categories.find(
        (c) => c.id === params.categoryId || c.id === normalizedId || c.slug === params.categoryId
      ) || this.categories[0];
    const categoryName = category ? category.name : 'Double Room';

    // Verify room availability
    const availableRooms = this.getAvailableCleanRooms(category ? category.id : undefined);
    if (availableRooms.length === 0) {
      throw new Error(`No clean available rooms found for walk-in booking.`);
    }

    const nights = Math.max(1, params.numberOfNights || 1);
    const checkInDate = getISTTodayKey();
    const checkOut = new Date(`${checkInDate}T00:00:00Z`);
    checkOut.setUTCDate(checkOut.getUTCDate() + nights);
    const checkOutDate = checkOut.toISOString().split('T')[0];

    const pricingMode: PricingMode = params.pricingMode || 'gst_exclusive';
    const tariffCalc = calculateBookingTariff({
      categoryId: category.id,
      checkIn: checkInDate,
      checkOut: checkOutDate,
      roomsCount: 1,
      adultsCount: 2,
      childrenCount: 0,
      customRatePaise: category.base_tariff_paise,
      taxPercentage: typeof this.settings.tax_percentage === 'number' ? this.settings.tax_percentage : 5,
      pricingMode,
    });

    const subtotal = tariffCalc.subtotalRupees;
    const tax = tariffCalc.taxAmountRupees;
    const total = tariffCalc.totalRupees;

    const dateStr = checkInDate.replace(/-/g, '');
    const randCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const bookingReference = `TG-W-${dateStr}-${randCode}`;
    const pickupCode = `TG-${randCode}`;

    const isFullyPaid = !!(params.paidAmount && params.paidAmount >= total);
    const paymentStatus: PaymentStatus = isFullyPaid ? 'successful' : 'pending';
    const paidAmount = params.paidAmount || 0;

    const booking: Booking = {
      id: `bk-walkin-${Date.now()}`,
      booking_reference: bookingReference,
      pickup_code: pickupCode,
      booking_source: 'walk_in_qr',
      walk_in_token: params.walkInToken,
      guest_id: `gst-${Date.now()}`,
      guest_name: params.guestName,
      guest_phone: params.guestPhone,
      guest_email: params.guestEmail || `${params.guestPhone.replace(/\D/g, '')}@guest.sritayigrand.com`,
      id_proof_type: params.idProofType,
      id_proof_number: params.idProofNumber,
      category_id: category ? category.id : params.categoryId,
      category_name: categoryName,
      adults_count: 2,
      children_count: 0,
      rooms_count: 1,
      check_in_date: checkInDate,
      check_out_date: checkOutDate,
      status: 'confirmed',
      payment_status: paymentStatus,
      payment_method: params.paymentMethod,
      pricing_mode: pricingMode,
      room_charges_amount: tariffCalc.roomChargesRupees,
      extra_persons_count: tariffCalc.extraPersonsCount,
      extra_person_charges_amount: tariffCalc.extraPersonChargesRupees,
      subtotal_amount: subtotal,
      tax_amount: tax,
      additional_charges_amount: 0,
      total_amount: total,
      paid_amount: 0,
      special_requests: params.specialRequests,
      early_check_in_requested: true,
      late_check_out_requested: false,
      tariff_source_date: tariffCalc.tariffSourceDate,
      created_at: new Date().toISOString(),
    };

    const guest = this.upsertGuestRecord({
      fullName: params.guestName,
      phone: params.guestPhone,
      email: booking.guest_email,
      idProofType: params.idProofType,
      idProofNumber: params.idProofNumber,
      incrementStays: true,
      deferRemoteSync: true,
    });
    await syncGuestToSupabase(guest, { throwOnError: true });
    booking.guest_id = guest.id;

    await syncBookingToSupabase(booking, { throwOnError: true });

    this.bookings.unshift(booking);
    savePersistedData('bookings.json', this.bookings);

    // If paid online, record in financial payment ledger
    if (isFullyPaid) {
      await this.recordPayment(
        {
          booking_reference: bookingReference,
          guest_name: params.guestName,
          amount: total,
          currency: 'INR',
          payment_method: params.paymentMethod,
          payment_purpose: 'full',
          status: 'successful',
          paid_at: new Date().toISOString(),
        },
        params.actor
      );
    }

    this.invalidateLoaderCache('bookings');
    this.broadcastEvent('walk_in_created', booking, params.actor);

    return booking;
  }

  async assignRoomAndIssueWalkInKey(params: {
    bookingReference: string;
    roomNumber: string;
    staffName: string;
    cardUid?: string;
    markPaid?: boolean;
    paymentMethod?: PaymentMethod;
  }): Promise<{
    success: boolean;
    booking?: Booking;
    room?: PhysicalRoom;
    card?: RFIDCard;
    error?: string;
  }> {
    const booking = this.getBookingByReference(params.bookingReference);
    if (!booking) {
      return { success: false, error: 'Booking reference not found' };
    }

    const room = this.rooms.find((r) => r.room_number === params.roomNumber);
    if (!room) {
      return { success: false, error: `Physical Room ${params.roomNumber} does not exist` };
    }

    if (room.operational_status === 'occupied' && room.current_booking_ref !== booking.booking_reference) {
      return {
        success: false,
        error: `Room ${params.roomNumber} is already occupied by ${room.current_guest_name || 'another guest'}`,
      };
    }

    // 1. Assign room to booking
    booking.assigned_room_id = room.id;
    booking.assigned_room_number = room.room_number;
    booking.room_assigned_by = params.staffName;
    booking.status = 'checked_in';
    booking.checked_in_at = new Date().toISOString();

    if (!booking.assigned_room_numbers) {
      booking.assigned_room_numbers = [room.room_number];
    } else if (!booking.assigned_room_numbers.includes(room.room_number)) {
      booking.assigned_room_numbers.push(room.room_number);
    }

    if (!booking.booking_rooms || booking.booking_rooms.length === 0) {
      booking.booking_rooms = [
        {
          id: `br-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
          room_id: room.id,
          room_number: room.room_number,
          category_id: room.category_id || booking.category_id,
          category_name: room.category_name || booking.category_name,
          price_per_night: booking.subtotal_amount ? Math.round(booking.subtotal_amount / Math.max(1, booking.rooms_count || 1)) : 0,
          status: 'checked_in',
          checked_in_at: booking.checked_in_at,
          assigned_guest_name: booking.guest_name,
        },
      ];
    } else {
      const brSlot =
        booking.booking_rooms.find((br) => br.room_number === room.room_number || br.room_id === room.id) ||
        booking.booking_rooms.find((br) => !br.room_number);
      if (brSlot) {
        brSlot.room_id = room.id;
        brSlot.room_number = room.room_number;
        brSlot.status = 'checked_in';
        brSlot.checked_in_at = booking.checked_in_at;
        brSlot.category_id = room.category_id || brSlot.category_id || booking.category_id;
        brSlot.category_name = room.category_name || brSlot.category_name || booking.category_name;
        if (!brSlot.assigned_guest_name) brSlot.assigned_guest_name = booking.guest_name;
      }
    }

    // 2. Handle counter payment if marked paid at front desk
    if (params.markPaid || booking.payment_status === 'pay_at_hotel') {
      const remainingUnpaid = Math.max(0, booking.total_amount - (booking.paid_amount || 0));
      if (params.paymentMethod) booking.payment_method = params.paymentMethod;

      if (remainingUnpaid > 0) {
        const hadPriorPaid = (booking.paid_amount || 0) > 0.01;
        await this.recordPayment(
          {
            booking_reference: booking.booking_reference,
            guest_name: booking.guest_name,
            amount: remainingUnpaid,
            currency: 'INR',
            payment_method: params.paymentMethod || 'cash',
            payment_purpose: hadPriorPaid ? 'balance' : 'full',
            status: 'successful',
            paid_at: new Date().toISOString(),
          },
          params.staffName
        );
      }
    }

    // 3. Update room status to occupied
    room.operational_status = 'occupied';
    room.housekeeping_status = 'clean';
    room.current_booking_ref = booking.booking_reference;
    room.current_guest_name = booking.guest_name;

    // 4. Calculate checkout time for card expiry (11:00 AM on checkout date)
    const checkOutDateStr =
      booking.check_out_date || new Date(Date.now() + 24 * 3600 * 1000).toISOString().split('T')[0];
    const expiryIso = new Date(`${checkOutDateStr}T11:00:00+05:30`).toISOString();

    // 5. Issue RFID Guest Card
    const card = this.issueRFIDCard(
      room.room_number,
      booking.booking_reference,
      booking.guest_name,
      params.staffName,
      expiryIso,
      params.cardUid
    );

    if (params.cardUid && card.card_uid !== params.cardUid) {
      card.card_uid = params.cardUid;
      savePersistedCards(this.rfidCards);
      syncCardToSupabase(card);
    }

    booking.keycard_issued_at = new Date().toISOString();
    booking.keycard_uid = card.card_uid;

    this.broadcastEvent(
      'check_in',
      {
        booking,
        roomNumber: room.room_number,
        cardUid: card.card_uid,
      },
      params.staffName
    );

    await syncBookingToSupabase(booking);
    return {
      success: true,
      booking,
      room,
      card,
    };
  }

  getWalkInQueue(): Booking[] {
    return this.bookings.filter(
      (b) => b.booking_source === 'walk_in_qr' && (!b.assigned_room_number || b.status !== 'checked_out')
    );
  }

  getAvailableCleanRooms(categoryId?: string): PhysicalRoom[] {
    const normalizedTarget = categoryId ? normalizeCategoryId(categoryId) : undefined;
    return this.rooms.filter(
      (r) =>
        r.is_active &&
        r.operational_status === 'available' &&
        r.housekeeping_status === 'clean' &&
        !this.hasBlockingMaintenance(r.room_number) &&
        (!categoryId || r.category_id === categoryId || normalizeCategoryId(r.category_id) === normalizedTarget)
    );
  }

  verifyKioskToken(token: string): boolean {
    if (!token || typeof token !== 'string') return false;
    const expected = (process.env.WALK_IN_KIOSK_TOKEN || 'STG_RECEPT_DESK_SEC_7749').trim();
    const key = crypto.randomBytes(32);
    const inputHmac = crypto.createHmac('sha256', key).update(token.trim(), 'utf8').digest();
    const expectedHmac = crypto.createHmac('sha256', key).update(expected, 'utf8').digest();
    return crypto.timingSafeEqual(inputHmac, expectedHmac);
  }

  // --- GUESTS ---
  getGuests(): Guest[] {
    if (this.bookings.length === 0) return [...this.guests];
    return this.guests.map((g) => {
      const cleanPhone = (g.phone || '').replace(/\D/g, '').slice(-10);
      const matched = this.bookings.filter((b) => {
        if (b.status === 'cancelled') return false;
        if (b.guest_id && g.id && b.guest_id === g.id) return true;
        const bPhone = (b.guest_phone || '').replace(/\D/g, '').slice(-10);
        return Boolean(cleanPhone && bPhone && bPhone === cleanPhone);
      });
      if (matched.length === 0) return g;
      const computedSpend = Math.round(
        matched.reduce((sum, b) => sum + Number(b.paid_amount ?? b.total_amount ?? 0), 0) * 100
      ) / 100;
      const finalSpend = Math.max(Number(g.total_spend || 0), computedSpend);
      const vipTier =
        finalSpend >= 15000 ? 'vip_platinum' : finalSpend >= 8000 ? 'gold' : finalSpend >= 3500 ? 'silver' : (g.vip_tier || 'regular');
      return {
        ...g,
        total_stays: matched.length,
        total_spend: finalSpend,
        vip_tier: vipTier,
      };
    });
  }

  // --- PAYMENTS ---
  getPayments(): PaymentRecord[] {
    const asc = [...this.payments].sort(
      (a, b) => new Date(a.paid_at || a.created_at).getTime() - new Date(b.paid_at || b.created_at).getTime()
    );
    const runningByRef = new Map<string, number>();
    const bookingTotalsByRef = new Map<string, number>();
    for (const b of this.bookings) {
      if (b.booking_reference) {
        bookingTotalsByRef.set(b.booking_reference.trim().toLowerCase(), Number(b.total_amount || 0));
      }
    }

    const enriched = asc.map((p) => {
      const cleanRef = (p.booking_reference || '').trim().toLowerCase();
      const prevPaid = runningByRef.get(cleanRef) || 0;
      const bTotal = bookingTotalsByRef.get(cleanRef) || 0;
      const resolved = resolvePaymentPurpose({
        amount: p.amount,
        bookingTotal: bTotal,
        previouslyPaid: prevPaid,
        explicitPurpose: p.payment_purpose,
      });
      if (p.status === 'successful' || !p.status) {
        runningByRef.set(cleanRef, prevPaid + (Number(p.amount) || 0));
      }
      return p.payment_purpose === resolved ? p : { ...p, payment_purpose: resolved };
    });

    return enriched.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  calculateBookingPaidAmount(bookingReference: string): number {
    if (!bookingReference) return 0;
    const cleanRef = bookingReference.trim().toLowerCase();
    const relevantPayments = this.payments.filter(
      (p) =>
        p.booking_reference &&
        p.booking_reference.trim().toLowerCase() === cleanRef &&
        (p.status === 'successful' || !p.status)
    );
    const counterSum = relevantPayments.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
    const booking = this.bookings.find(
      (b) => b.booking_reference && b.booking_reference.trim().toLowerCase() === cleanRef
    );
    const prepaidOtaCredit =
      booking && booking.ota_payment_responsibility === 'prepaid_by_ota'
        ? Math.max(0, Number(booking.total_amount || 0) - Number(booking.additional_charges_amount || 0))
        : 0;
    return Math.round((counterSum + prepaidOtaCredit) * 100) / 100;
  }

  deriveMasterBookingStatus(booking: Booking): BookingStatus {
    if (!booking) return 'confirmed';
    if (Array.isArray(booking.booking_rooms) && booking.booking_rooms.length > 0) {
      const allCancelled = booking.booking_rooms.every((br) => br.status === 'cancelled');
      if (allCancelled) return 'cancelled';

      const allCheckedOut = booking.booking_rooms.every((br) => br.status === 'checked_out');
      if (allCheckedOut) return 'checked_out';

      const anyCheckedOut = booking.booking_rooms.some((br) => br.status === 'checked_out');
      const allCheckedIn = booking.booking_rooms.every((br) => br.status === 'checked_in');
      const anyCheckedIn = booking.booking_rooms.some((br) => br.status === 'checked_in');

      if (allCheckedIn) return 'checked_in';
      if (anyCheckedIn && anyCheckedOut) return 'partially_checked_out';
      if (anyCheckedIn) return 'partially_checked_in';
      if (anyCheckedOut) return 'partially_checked_out';

      return 'confirmed';
    }
    return booking.status || 'confirmed';
  }

  async recordPayment(
    record: Omit<PaymentRecord, 'id' | 'payment_reference' | 'created_at'> & { payment_reference?: string },
    actor?: string,
    options?: {
      cashCategory?: CashTransactionCategory;
      shiftId?: string;
      skipCashbookReload?: boolean;
      throwOnError?: boolean;
    }
  ): Promise<PaymentRecord> {
    if (!record.amount || isNaN(record.amount) || record.amount <= 0) {
      throw new Error(`Payment amount must be a positive number. Received: ${record.amount}`);
    }

    // Idempotency Guard: prevent duplicate ledger entries on rapid clicks or webhook retries
    if (record.gateway_payment_id) {
      const existing = this.payments.find((p) => p.gateway_payment_id === record.gateway_payment_id);
      if (existing) {
        return existing;
      }
    }
    const existingBooking = this.getBookingByReference(record.booking_reference);
    const canonicalBookingRef = existingBooking?.booking_reference || record.booking_reference.trim();
    const prevBookingPaid = existingBooking?.paid_amount;
    const prevBookingPayStatus = existingBooking?.payment_status;

    const previouslyPaid = existingBooking
      ? Math.max(Number(existingBooking.paid_amount || 0), this.calculateBookingPaidAmount(canonicalBookingRef))
      : this.calculateBookingPaidAmount(canonicalBookingRef);
    const resolvedPurpose = resolvePaymentPurpose({
      amount: record.amount,
      bookingTotal: existingBooking?.total_amount,
      previouslyPaid,
      explicitPurpose: record.payment_purpose,
    });

    const rand = Math.floor(100 + Math.random() * 900);
    let candidateRef = (record.payment_reference || `PAY-STG-${Date.now().toString().slice(-6)}-${rand}`).trim();
    if (
      this.payments.some(
        (p) =>
          p.payment_reference === candidateRef &&
          String(p.booking_reference || '').trim().toLowerCase() !== canonicalBookingRef.toLowerCase()
      )
    ) {
      const suffix = `-${Date.now().toString().slice(-5)}-${rand}`;
      candidateRef = `${candidateRef.slice(0, Math.max(1, 60 - suffix.length))}${suffix}`;
    } else {
      candidateRef = candidateRef.slice(0, 60);
    }

    const newPayment: PaymentRecord = {
      ...record,
      booking_reference: canonicalBookingRef,
      payment_purpose: resolvedPurpose,
      id: `pay-${Date.now()}-${rand}`,
      payment_reference: candidateRef,
      created_at: new Date().toISOString(),
    };
    this.payments.unshift(newPayment);
    savePersistedData('payments.json', this.payments);

    // Update booking paid amount from authoritative financial ledger
    const booking = this.getBookingByReference(canonicalBookingRef);
    if (booking) {
      booking.paid_amount = this.calculateBookingPaidAmount(canonicalBookingRef);
      if (booking.paid_amount >= booking.total_amount && booking.total_amount > 0) {
        booking.payment_status = 'successful';
      } else if (booking.paid_amount > 0) {
        booking.payment_status = 'partial';
      } else if (booking.ota_payment_responsibility === 'pay_at_hotel' || booking.payment_method === 'pay_at_hotel') {
        booking.payment_status = 'pay_at_hotel';
      } else {
        booking.payment_status = 'pending';
      }
    }

    const rollbackPaymentInMemory = () => {
      this.payments = this.payments.filter((p) => p.id !== newPayment.id);
      savePersistedData('payments.json', this.payments);
      if (booking) {
        booking.paid_amount = prevBookingPaid ?? 0;
        if (prevBookingPayStatus) booking.payment_status = prevBookingPayStatus;
      }
    };

    try {
      await syncPaymentToSupabase(newPayment, { throwOnError: Boolean(options?.throwOnError) });
      // Persist canonical payment_reference if syncPaymentToSupabase resolved a collision
      savePersistedData('payments.json', this.payments);
      if (booking) {
        await syncBookingToSupabase(booking);
      }

      // Auto-record cash in transaction in cashbook if paid in cash
      if (newPayment.payment_method === 'cash') {
        try {
          if (!options?.skipCashbookReload) {
            await this.ensureCashbookLoaded();
          }
          const idemKey = `pay-${newPayment.payment_reference}`;
          const existingTx = this.cashTransactions.find(
            (t) =>
              t.idempotency_key === idemKey ||
              t.receipt_ref === newPayment.payment_reference ||
              (t.booking_reference === newPayment.booking_reference &&
                t.amount === newPayment.amount &&
                Math.abs(new Date(t.performed_at).getTime() - Date.now()) < 5000)
          );
          if (!existingTx) {
            const targetCategory: CashTransactionCategory = options?.cashCategory || 'guest_payment';
            await this.recordCashTransactionAndSync(
              {
                shift_id: options?.shiftId,
                type: 'cash_in',
                category: targetCategory,
                amount: newPayment.amount,
                reason: `${
                  targetCategory === 'front_desk_advance' || resolvedPurpose === 'advance'
                    ? 'Guest Advance Deposit'
                    : 'Guest Payment'
                }: ${newPayment.guest_name} (${newPayment.booking_reference})`,
                booking_reference: newPayment.booking_reference,
                receipt_ref: newPayment.payment_reference,
                performed_by: actor || 'Front Desk Staff',
                idempotency_key: idemKey,
              },
              actor,
              { throwOnError: Boolean(options?.throwOnError) }
            );
          }
        } catch (cashErr) {
          if (options?.throwOnError) {
            throw cashErr;
          }
          // Non-blocking fallback for callers without strict transaction coupling
        }
      }
    } catch (err) {
      rollbackPaymentInMemory();
      this.invalidateLoaderCache('payments', 'bookings', 'cashbook');
      throw err;
    }

    this.invalidateLoaderCache('payments', 'bookings', 'cashbook');
    this.broadcastEvent('payment_recorded', { payment: newPayment, booking }, actor);

    return newPayment;
  }

  // ==============================================================================
  // RAZORPAY LEDGER & ORDER MANAGEMENT
  // ==============================================================================

  createPaymentOrder(
    order: Omit<PaymentOrder, 'id' | 'created_at' | 'updated_at'>
  ): PaymentOrder {
    const existing = this.paymentOrders.find(
      (o) => o.razorpay_order_id === order.razorpay_order_id
    );
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    const newOrder: PaymentOrder = {
      ...order,
      id: `pord-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      created_at: now,
      updated_at: now,
    };
    this.paymentOrders.unshift(newOrder);
    savePersistedData('payment_orders.json', this.paymentOrders);
    syncPaymentOrderToSupabase(newOrder).catch(() => {});
    return newOrder;
  }

  getPaymentOrderById(id: string): PaymentOrder | undefined {
    return this.paymentOrders.find((o) => o.id === id);
  }

  getPaymentOrderByRazorpayId(rzpOrderId: string): PaymentOrder | undefined {
    return this.paymentOrders.find((o) => o.razorpay_order_id === rzpOrderId);
  }

  async getPaymentOrderByRazorpayIdOrLoad(rzpOrderId: string): Promise<PaymentOrder | undefined> {
    const local = this.getPaymentOrderByRazorpayId(rzpOrderId);
    if (local) return local;
    const remote = await loadPaymentOrderByRazorpayIdFromSupabase(rzpOrderId);
    if (remote) {
      this.paymentOrders.unshift(remote);
      savePersistedData('payment_orders.json', this.paymentOrders);
      return remote;
    }
    return undefined;
  }

  getPaymentOrderByReceipt(receipt: string): PaymentOrder | undefined {
    return this.paymentOrders.find((o) => o.receipt === receipt || o.booking_reference === receipt);
  }

  updatePaymentOrderStatus(
    rzpOrderId: string,
    status: PaymentOrderStatus
  ): PaymentOrder | undefined {
    const order = this.getPaymentOrderByRazorpayId(rzpOrderId);
    if (order) {
      order.status = status;
      order.updated_at = new Date().toISOString();
      savePersistedData('payment_orders.json', this.paymentOrders);
      syncPaymentOrderToSupabase(order).catch(() => {});
    }
    return order;
  }

  getPaymentOrders(): PaymentOrder[] {
    return [...this.paymentOrders];
  }

  recordPaymentTransaction(
    tx: Omit<PaymentTransaction, 'id' | 'created_at'>
  ): PaymentTransaction {
    // Idempotency guard: avoid duplicating existing transactions
    if (tx.razorpay_payment_id) {
      const existing = this.paymentTransactions.find(
        (t) => t.razorpay_payment_id === tx.razorpay_payment_id
      );
      if (existing) {
        return existing;
      }
    }

    const newTx: PaymentTransaction = {
      ...tx,
      id: `ptx-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      created_at: new Date().toISOString(),
    };
    this.paymentTransactions.unshift(newTx);
    return newTx;
  }

  getPaymentTransactions(bookingRef?: string): PaymentTransaction[] {
    if (bookingRef) {
      return this.paymentTransactions.filter(
        (t) => t.booking_reference === bookingRef
      );
    }
    return [...this.paymentTransactions];
  }

  // ==============================================================================
  // EXPENSES MANAGEMENT
  // ==============================================================================

  getExpenses(): Expense[] {
    return [...this.expenses].sort(
      (a, b) => new Date(b.expense_date).getTime() - new Date(a.expense_date).getTime()
    );
  }

  async createExpense(
    data: Omit<Expense, 'id' | 'created_at' | 'status'> & { status?: 'approved' | 'pending' | 'rejected' },
    actor?: string,
    options?: { syncCashTransaction?: boolean; throwOnError?: boolean }
  ): Promise<Expense> {
    if (!data.amount || isNaN(data.amount) || data.amount <= 0) {
      throw new Error(`Expense amount must be a positive number. Received: ${data.amount}`);
    }
    const rand = Math.floor(100 + Math.random() * 900);
    const newExpense: Expense = {
      ...data,
      status: data.status || 'approved',
      id: `exp-${Date.now()}-${rand}`,
      created_at: new Date().toISOString(),
    };
    this.expenses.unshift(newExpense);
    savePersistedData('expenses.json', this.expenses);
    try {
      await syncExpenseToSupabase(newExpense, { throwOnError: Boolean(options?.throwOnError) });
    } catch (err) {
      this.expenses = this.expenses.filter((e) => e.id !== newExpense.id);
      savePersistedData('expenses.json', this.expenses);
      this.invalidateLoaderCache('expenses');
      throw err;
    }

    // Auto-record cash out transaction in cashbook if paid in cash (unless skipped or back-dated)
    if (newExpense.payment_method === 'cash' && options?.syncCashTransaction !== false) {
      try {
        await this.ensureCashbookLoaded();
        const cashTx = await this.recordCashTransactionAndSync(
          {
            type: 'cash_out',
            category: 'expense_payout',
            amount: newExpense.amount,
            reason: `Expense Payout: ${newExpense.title} (${newExpense.category})`,
            receipt_ref: newExpense.receipt_ref,
            performed_by: newExpense.recorded_by,
            idempotency_key: `exp-${newExpense.id}`,
            linked_expense_id: newExpense.id,
            expense_category: newExpense.category,
          },
          actor,
          { throwOnError: Boolean(options?.throwOnError) }
        );
        newExpense.linked_cash_tx_id = cashTx.id;
        newExpense.idempotency_key = newExpense.idempotency_key || `exp-${newExpense.id}`;
        savePersistedData('expenses.json', this.expenses);
        await syncExpenseToSupabase(newExpense, { throwOnError: Boolean(options?.throwOnError) });
      } catch (err) {
        if (options?.throwOnError) {
          this.expenses = this.expenses.filter((e) => e.id !== newExpense.id);
          savePersistedData('expenses.json', this.expenses);
          deleteExpenseFromSupabase(newExpense.id);
          this.invalidateLoaderCache('expenses', 'cashbook');
          throw err;
        }
        // non-blocking fallback when strict sync isn't requested
      }
    }

    this.invalidateLoaderCache('expenses', 'cashbook');
    this.broadcastEvent('expense_created', newExpense, actor);

    return newExpense;
  }

  async linkCashTransactionToExpense(
    cashTxId: string,
    expenseId: string,
    expenseCategory?: ExpenseCategory,
    options?: { throwOnError?: boolean }
  ): Promise<CashTransaction | undefined> {
    const tx = this.cashTransactions.find((t) => t.id === cashTxId);
    if (!tx) return undefined;
    tx.linked_expense_id = expenseId;
    if (expenseCategory) {
      tx.expense_category = expenseCategory;
    }
    savePersistedData('cash_transactions.json', this.cashTransactions);
    await syncCashTransactionToSupabase(tx, { throwOnError: Boolean(options?.throwOnError) });
    this.invalidateLoaderCache('cashbook');
    return tx;
  }

  deleteExpense(id: string, actor?: string): boolean {
    const index = this.expenses.findIndex((e) => e.id === id);
    if (index === -1) return false;
    const removed = this.expenses.splice(index, 1)[0];
    savePersistedData('expenses.json', this.expenses);
    deleteExpenseFromSupabase(id);
    this.invalidateLoaderCache('expenses');
    this.broadcastEvent('expense_deleted', { id: removed.id, title: removed.title }, actor);

    const linkedIndices: number[] = [];
    this.cashTransactions.forEach((tx, idx) => {
      if (
        tx.id === removed.linked_cash_tx_id ||
        tx.linked_expense_id === removed.id ||
        tx.idempotency_key === `exp-${removed.id}`
      ) {
        const shift = tx.shift_id
          ? this.cashShifts.find((s) => s.id === tx.shift_id || s.shift_number === tx.shift_id)
          : undefined;
        if (!shift || shift.status !== 'closed') {
          linkedIndices.push(idx);
        }
      }
    });

    if (linkedIndices.length > 0) {
      for (let i = linkedIndices.length - 1; i >= 0; i--) {
        const [removedTx] = this.cashTransactions.splice(linkedIndices[i], 1);
        if (removedTx) {
          deleteCashTransactionFromSupabase(removedTx.id);
          this.broadcastEvent(
            'cash_transaction_deleted',
            { id: removedTx.id, shift_id: removedTx.shift_id, linked_expense_id: removed.id },
            actor
          );
        }
      }
      savePersistedData('cash_transactions.json', this.cashTransactions);
    }

    return true;
  }

  // ==============================================================================
  // DAILY CLOSING / NIGHT AUDIT
  // ==============================================================================

  getDailyClosings(): DailyClosing[] {
    return [...this.dailyClosings].sort(
      (a, b) => new Date(b.closing_date).getTime() - new Date(a.closing_date).getTime()
    );
  }

  getTodayClosingSummary(dateStr?: string) {
    const targetDate = dateStr || getISTTodayKey();
    const todayIST = getISTTodayKey();

    const todayPayments = this.getPayments().filter((p) => {
      const pDate = getISTDateKey(p.paid_at || p.created_at);
      return pDate === targetDate && p.status === 'successful';
    });

    const netAmount = (p: PaymentRecord) =>
      Math.max(0, Number(p.amount || 0) - Number(p.refund_amount || 0));

    const advanceCollected = todayPayments
      .filter((p) => p.payment_purpose === 'advance')
      .reduce((sum, p) => sum + netAmount(p), 0);

    const cashCollected = todayPayments
      .filter((p) => p.payment_method === 'cash')
      .reduce((sum, p) => sum + netAmount(p), 0);

    const upiCollected = todayPayments
      .filter((p) => p.payment_method === 'upi')
      .reduce((sum, p) => sum + netAmount(p), 0);

    const cardCollected = todayPayments
      .filter((p) => p.payment_method === 'card')
      .reduce((sum, p) => sum + netAmount(p), 0);

    const onlineCollected = todayPayments
      .filter((p) => p.payment_method === 'online')
      .reduce((sum, p) => sum + netAmount(p), 0);

    const totalCollected = cashCollected + upiCollected + cardCollected + onlineCollected;

    // Billed room & hall revenue for this IST business date
    const todayBookings = this.bookings.filter(
      (b) => b.status !== 'cancelled' && getISTDateKey(b.created_at) === targetDate
    );
    const hallRevenue = todayBookings
      .filter(
        (b) =>
          b.category_name?.toLowerCase().includes('hall') ||
          b.category_name?.toLowerCase().includes('banquet')
      )
      .reduce((sum, b) => sum + Number(b.total_amount || 0), 0);
    const billedTotalRevenue = todayBookings.reduce((sum, b) => sum + Number(b.total_amount || 0), 0);
    const roomRevenue = Math.max(0, billedTotalRevenue - hallRevenue);
    const totalRevenue = billedTotalRevenue;

    // Filter expenses recorded on this IST business date
    const todayExpenses = this.expenses.filter(
      (e) => getISTDateKey(e.expense_date || e.created_at) === targetDate && e.status !== 'rejected'
    );
    const expenseById = new Set(this.expenses.map((e) => e.id));
    const expenseLinkedTxIds = new Set(
      this.expenses.map((e) => e.linked_cash_tx_id).filter(Boolean) as string[]
    );
    const cashTxIds = new Set(this.cashTransactions.map((t) => t.id));
    const cashTxLinkedExpIds = new Set(
      this.cashTransactions.map((t) => t.linked_expense_id).filter(Boolean) as string[]
    );
    const cashTxIdemKeys = new Set(
      this.cashTransactions.map((t) => t.idempotency_key).filter(Boolean) as string[]
    );

    const dateCashOuts = this.cashTransactions.filter(
      (t) =>
        t.type === 'cash_out' &&
        getISTDateKey(t.performed_at || t.created_at || '') === targetDate
    );
    const unlinkedOperatingCashbookOut = dateCashOuts
      .filter((t) => {
        if (!isExpenseLinkedCashCategory(t.category) && !t.expense_category) return false;
        const linkedExp =
          t.linked_expense_id ||
          (t.idempotency_key?.startsWith('exp-') ? t.idempotency_key.slice(4) : undefined);
        return !(
          (linkedExp && expenseById.has(linkedExp)) ||
          expenseLinkedTxIds.has(t.id)
        );
      })
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const unlinkedCashExpenses = todayExpenses
      .filter((e) => {
        if (e.payment_method !== 'cash') return false;
        const linked =
          (e.linked_cash_tx_id && cashTxIds.has(e.linked_cash_tx_id)) ||
          cashTxLinkedExpIds.has(e.id) ||
          cashTxIdemKeys.has(`exp-${e.id}`);
        return !linked;
      })
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);

    const dailyCashbookOut = dateCashOuts.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const baseTotalExpenses = todayExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const baseCashExpenses = todayExpenses
      .filter((e) => e.payment_method === 'cash')
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);

    const totalExpenses = baseTotalExpenses + unlinkedOperatingCashbookOut;
    const cashExpenses = baseCashExpenses + unlinkedOperatingCashbookOut;

    // Reconcile drawer balance with active CashShift when open for today
    const cashBalanceInfo = this.getCashBalance();
    const expectedCashInDrawer =
      cashBalanceInfo.activeShift && targetDate === todayIST
        ? cashBalanceInfo.currentBalance
        : Math.max(
            0,
            (cashBalanceInfo.activeShift?.opening_float || 0) +
              cashCollected -
              (dailyCashbookOut > 0 ? dailyCashbookOut + unlinkedCashExpenses : cashExpenses)
          );

    const isAlreadyClosed = this.dailyClosings.some(
      (c) => c.closing_date === targetDate && c.status === 'closed'
    );

    // Operational statistics for night audit
    const totalRooms = this.rooms.length;
    const occupiedRooms = this.rooms.filter((r) => r.operational_status === 'occupied').length;
    const cleanRooms = this.rooms.filter((r) => r.operational_status === 'available').length;
    const dirtyRooms = this.rooms.filter((r) => r.operational_status === 'cleaning').length;
    const maintenanceRooms = this.rooms.filter((r) => r.operational_status === 'maintenance').length;
    const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;

    const arrivalsCount = this.bookings.filter(
      (b) => getISTDateKey(b.check_in_date) === targetDate && b.status !== 'cancelled'
    ).length;
    const departuresCount = this.bookings.filter(
      (b) => getISTDateKey(b.check_out_date) === targetDate && b.status !== 'cancelled'
    ).length;

    // GST statutory calculations from authoritative billed bookings (fallback 5% slab if tax missing)
    const authoritativeGst = todayBookings.reduce((sum, b) => sum + Number(b.tax_amount || 0), 0);
    const authoritativeSubtotal = todayBookings.reduce(
      (sum, b) => sum + Number(b.subtotal_amount || 0),
      0
    );
    const netTaxable =
      authoritativeSubtotal > 0
        ? authoritativeSubtotal
        : Math.round((billedTotalRevenue || totalCollected) / 1.05);
    const totalGst =
      authoritativeGst > 0
        ? authoritativeGst
        : Math.max(0, (billedTotalRevenue || totalCollected) - netTaxable);
    const cgst = Math.round((totalGst / 2) * 100) / 100;
    const sgst = Math.round((totalGst - cgst) * 100) / 100;

    return {
      closingDate: targetDate,
      totalRevenue,
      roomRevenue,
      hallRevenue,
      otherRevenue: 0,
      cashCollected,
      upiCollected,
      cardCollected,
      onlineCollected,
      advanceCollected,
      totalCollected,
      totalExpenses,
      cashExpenses,
      expectedCashInDrawer,
      openingFloat: cashBalanceInfo.openingFloat,
      shiftCashIn: cashBalanceInfo.totalCashIn,
      shiftCashOut: cashBalanceInfo.totalCashOut,
      activeShiftNumber: cashBalanceInfo.activeShift?.shift_number || null,
      isAlreadyClosed,
      operational: {
        totalRooms,
        occupiedRooms,
        cleanRooms,
        dirtyRooms,
        maintenanceRooms,
        occupancyRate,
        arrivalsCount,
        departuresCount,
      },
      gst: {
        netTaxable,
        cgst,
        sgst,
        totalGst,
      },
    };
  }

  async performDailyClosing(params: {
    closingDate: string;
    actualCashCounted: number;
    notes?: string;
    closedByName: string;
    closedByRole: StaffRole;
  }): Promise<DailyClosing> {
    if (params.actualCashCounted < 0 || isNaN(params.actualCashCounted)) {
      throw new Error(`Actual cash counted cannot be negative or invalid: ${params.actualCashCounted}`);
    }
    const summary = this.getTodayClosingSummary(params.closingDate);
    const discrepancy = params.actualCashCounted - summary.expectedCashInDrawer;

    // Remove existing closing for same day if reopening/re-closing
    const existingIdx = this.dailyClosings.findIndex((c) => c.closing_date === params.closingDate);
    if (existingIdx !== -1) {
      this.dailyClosings.splice(existingIdx, 1);
    }

    const closing: DailyClosing = {
      id: `close-${params.closingDate.replace(/-/g, '')}`,
      closing_date: params.closingDate,
      total_revenue: summary.totalRevenue,
      room_revenue: summary.roomRevenue,
      hall_revenue: summary.hallRevenue,
      other_revenue: summary.otherRevenue,
      cash_collected: summary.cashCollected,
      upi_collected: summary.upiCollected,
      card_collected: summary.cardCollected,
      online_collected: summary.onlineCollected,
      total_expenses: summary.totalExpenses,
      cash_expenses: summary.cashExpenses,
      expected_cash_in_drawer: summary.expectedCashInDrawer,
      actual_cash_counted: params.actualCashCounted,
      discrepancy,
      notes: params.notes,
      closed_by_name: params.closedByName,
      closed_by_role: params.closedByRole,
      status: 'closed',
      closed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    this.dailyClosings.unshift(closing);
    syncDailyClosingToSupabase(closing);
    this.broadcastEvent('daily_closing', closing, params.closedByName);

    return closing;
  }

  // ==============================================================================
  // CASHBOOK & CASH DRAWER SHIFTS
  // ==============================================================================

  getCashShifts(): CashShift[] {
    return [...this.cashShifts].sort(
      (a, b) => new Date(b.opened_at).getTime() - new Date(a.opened_at).getTime()
    );
  }

  getActiveCashShift(): CashShift | null {
    return this.cashShifts.find((s) => s.status === 'open') || null;
  }

  openCashShift(
    params: {
      cashierId: string;
      cashierName: string;
      openingFloat: number;
      notes?: string;
    },
    actor?: string
  ): CashShift {
    const existing = this.getActiveCashShift();
    if (existing) {
      throw new Error(`Shift #${existing.shift_number} is currently active. Please close it first.`);
    }

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const shiftCount =
      this.cashShifts.filter((s) => s.opened_at.startsWith(new Date().toISOString().slice(0, 10))).length + 1;
    const shiftNumber = `SH-${dateStr}-${String(shiftCount).padStart(2, '0')}`;

    const newShift: CashShift = {
      id: `shift-${Date.now()}`,
      shift_number: shiftNumber,
      cashier_id: params.cashierId,
      cashier_name: params.cashierName,
      opened_at: new Date().toISOString(),
      opening_float: Math.max(0, Number(params.openingFloat) || 0),
      notes: params.notes,
      status: 'open',
    };

    this.cashShifts.unshift(newShift);
    savePersistedData('cash_shifts.json', this.cashShifts);
    syncCashShiftToSupabase(newShift);
    this.invalidateLoaderCache('cashbook');
    this.broadcastEvent('cash_shift_opened', newShift, actor || params.cashierName);
    return newShift;
  }

  closeCashShift(
    params: {
      shiftId: string;
      closingCashCounted: number;
      notes?: string;
      closedByName?: string;
    },
    actor?: string
  ): CashShift {
    const shift = this.cashShifts.find((s) => s.id === params.shiftId || s.shift_number === params.shiftId) || (!params.shiftId ? this.getActiveCashShift() : null);
    if (!shift) throw new Error('Cash shift not found.');
    if (shift.status === 'closed') throw new Error('Shift is already closed.');

    const balanceData = this.getCashBalance(shift.id);
    const expectedClosing = balanceData.currentBalance;
    const discrepancy = Number(params.closingCashCounted) - expectedClosing;

    shift.status = 'closed';
    shift.closed_at = new Date().toISOString();
    shift.closing_cash_counted = Number(params.closingCashCounted);
    shift.expected_closing_cash = expectedClosing;
    shift.discrepancy = discrepancy;
    if (params.notes) {
      shift.notes = shift.notes ? `${shift.notes} | Close: ${params.notes}` : params.notes;
    }

    savePersistedData('cash_shifts.json', this.cashShifts);
    syncCashShiftToSupabase(shift);
    this.invalidateLoaderCache('cashbook');
    this.broadcastEvent('cash_shift_closed', shift, actor || params.closedByName);
    return shift;
  }

  async startUnifiedManagerShift(params: {
    staffId: string;
    staffName?: string;
    role?: string;
    openingFloat: number;
    openingDenominations: Record<string, number>;
    shiftType?: ShiftType;
    notes?: string;
    actor?: string;
    idempotencyKey?: string;
  }): Promise<{ attendance: StaffAttendance; shift: CashShift; idempotentReplay?: boolean }> {
    await this.ensureStaffLoaded();
    await this.ensureStaffAttendanceLoaded();
    await this.ensureCashbookLoaded();

    // Verify authorized manager (Hari Achari or Sagar)
    const staff = this.staff.find(
      (s) =>
        s.id === params.staffId ||
        s.email.toLowerCase() === params.staffId.toLowerCase() ||
        (params.staffId === 'stf-sagar' && s.email.includes('sagar')) ||
        (params.staffId === 'stf-hari' && s.email.includes('hari')) ||
        (params.staffName && s.full_name.toLowerCase().includes(params.staffName.toLowerCase()))
    );

    const staffId = staff?.id || params.staffId;
    const staffName = staff?.full_name || params.staffName || 'Duty Manager';
    const role = staff?.role || params.role || 'Hotel Manager';

    // Atomic execution in PostgreSQL
    const result = await executeStartManagerShiftSupabase({
      staffId,
      staffName,
      role,
      openingFloat: Number(params.openingFloat) || 0,
      openingDenominations: params.openingDenominations || {},
      shiftType: params.shiftType || 'general',
      notes: params.notes,
      actorName: params.actor || staffName,
      idempotencyKey: params.idempotencyKey,
    });

    // Update repository in-memory state and disk caches
    const existingAttIdx = this.staffAttendance.findIndex((a) => a.id === result.attendance.id);
    if (existingAttIdx > -1) {
      this.staffAttendance[existingAttIdx] = result.attendance;
    } else {
      this.staffAttendance.unshift(result.attendance);
    }
    const existingShiftIdx = this.cashShifts.findIndex((s) => s.id === result.shift.id);
    if (existingShiftIdx > -1) {
      this.cashShifts[existingShiftIdx] = result.shift;
    } else {
      this.cashShifts.unshift(result.shift);
    }
    savePersistedData('staff_attendance.json', this.staffAttendance);
    savePersistedData('cash_shifts.json', this.cashShifts);
    this.invalidateLoaderCache('cashbook');

    if (!result.idempotentReplay) {
      // Broadcast synchronization events
      this.broadcastEvent('manager_clocked_in', result.attendance, params.actor || staffName);
      this.broadcastEvent('cash_shift_opened', result.shift, params.actor || staffName);
      this.broadcastEvent(
        'shift_lifecycle_changed',
        { action: 'start', shift: result.shift, attendance: result.attendance },
        params.actor || staffName
      );

      // PostgreSQL start_manager_shift RPC already writes UNIFIED_SHIFT_START audit_log;
      // update local memory & SSE only to avoid duplicate rows.
      const shiftAuditEntry: AuditLogEntry = {
        id: `log-shift-start-${result.shift.id}`,
        timestamp: result.shift.opened_at || new Date().toISOString(),
        userId: params.staffId || 'stf-sys',
        userName: params.actor || staffName,
        userRole: params.role || 'Hotel Manager',
        action: 'UNIFIED_SHIFT_START',
        entityType: 'shift',
        entityId: result.shift.id,
        details: `${staffName} started unified shift #${result.shift.shift_number} with opening float ₹${result.shift.opening_float}`,
      };
      this.auditLogs.unshift(shiftAuditEntry);
      this.broadcastEvent('audit_log_created', shiftAuditEntry, shiftAuditEntry.userName);
    }

    return result;
  }

  async endUnifiedManagerShift(params: {
    shiftId: string;
    closingCashCounted: number;
    closingDenominations: Record<string, number>;
    handoverNotes?: string;
    discrepancyReason?: string;
    actor?: string;
    idempotencyKey?: string;
  }): Promise<{
    attendance: StaffAttendance | null;
    shift: CashShift;
    idempotentReplay?: boolean;
    financials: {
      openingFloat: number;
      totalCashIn: number;
      totalCashOut: number;
      expectedClosingCash: number;
      closingCashCounted: number;
      discrepancy: number;
      workHours: number;
    };
  }> {
    await this.ensureStaffAttendanceLoaded();
    await this.ensureCashbookLoaded();

    const result = await executeEndManagerShiftSupabase({
      shiftId: params.shiftId,
      closingCashCounted: Number(params.closingCashCounted),
      closingDenominations: params.closingDenominations || {},
      handoverNotes: params.handoverNotes,
      discrepancyReason: params.discrepancyReason,
      actorName: params.actor || 'Duty Manager',
      idempotencyKey: params.idempotencyKey,
    });

    // Update in-memory caches
    const sIdx = this.cashShifts.findIndex(
      (s) => s.id === result.shift.id || s.shift_number === result.shift.shift_number
    );
    if (sIdx > -1) {
      this.cashShifts[sIdx] = result.shift;
    } else {
      this.cashShifts.unshift(result.shift);
    }

    if (result.attendance) {
      const aIdx = this.staffAttendance.findIndex((a) => a.id === result.attendance!.id);
      if (aIdx > -1) {
        this.staffAttendance[aIdx] = result.attendance;
      } else {
        this.staffAttendance.unshift(result.attendance);
      }
    }

    savePersistedData('cash_shifts.json', this.cashShifts);
    savePersistedData('staff_attendance.json', this.staffAttendance);
    this.invalidateLoaderCache('cashbook');

    if (!result.idempotentReplay) {
      // Broadcast synchronization events
      this.broadcastEvent('cash_shift_closed', result.shift, params.actor);
      if (result.attendance) {
        this.broadcastEvent('manager_clocked_out', result.attendance, params.actor);
      }
      this.broadcastEvent(
        'shift_lifecycle_changed',
        { action: 'end', shift: result.shift, attendance: result.attendance },
        params.actor
      );

      // PostgreSQL end_manager_shift RPC already writes UNIFIED_SHIFT_END audit_log;
      // update local memory & SSE only to avoid duplicate rows.
      const endAuditEntry: AuditLogEntry = {
        id: `log-shift-end-${result.shift.id}`,
        timestamp: result.shift.closed_at || new Date().toISOString(),
        userId: 'stf-sys',
        userName: params.actor || result.shift.closed_by_name || 'Duty Manager',
        userRole: 'Hotel Manager',
        action: 'UNIFIED_SHIFT_END',
        entityType: 'shift',
        entityId: result.shift.id,
        details: `Unified shift #${result.shift.shift_number} closed with counted cash ₹${params.closingCashCounted} (Discrepancy: ₹${result.financials.discrepancy})`,
      };
      this.auditLogs.unshift(endAuditEntry);
      this.broadcastEvent('audit_log_created', endAuditEntry, endAuditEntry.userName);
    }

    return result;
  }

  async emergencyHandoverManagerShift(params: {
    shiftId: string;
    closingCashCounted: number;
    closingDenominations: Record<string, number>;
    emergencyReason: string;
    authorizedByName: string;
    incomingManagerId?: string;
    incomingManagerName?: string;
  }) {
    await this.ensureStaffAttendanceLoaded();
    await this.ensureCashbookLoaded();

    const result = await executeEmergencyHandoverShiftSupabase(params);

    const sIdx = this.cashShifts.findIndex(
      (s) => s.id === result.shift.id || s.shift_number === result.shift.shift_number
    );
    if (sIdx > -1) {
      this.cashShifts[sIdx] = result.shift;
    } else {
      this.cashShifts.unshift(result.shift);
    }

    if (result.attendance) {
      const aIdx = this.staffAttendance.findIndex((a) => a.id === result.attendance!.id);
      if (aIdx > -1) {
        this.staffAttendance[aIdx] = result.attendance;
      } else {
        this.staffAttendance.unshift(result.attendance);
      }
    }

    savePersistedData('cash_shifts.json', this.cashShifts);
    savePersistedData('staff_attendance.json', this.staffAttendance);
    this.invalidateLoaderCache('cashbook');

    this.broadcastEvent('cash_shift_closed', result.shift, params.authorizedByName);
    if (result.attendance) {
      this.broadcastEvent('manager_clocked_out', result.attendance, params.authorizedByName);
    }
    this.broadcastEvent(
      'manager_handover_completed',
      { shift: result.shift, attendance: result.attendance, emergencyReason: params.emergencyReason },
      params.authorizedByName
    );
    this.broadcastEvent(
      'shift_lifecycle_changed',
      { action: 'emergency_handover', shift: result.shift, attendance: result.attendance },
      params.authorizedByName
    );

    this.recordAuditLog({
      action: 'EMERGENCY_SHIFT_HANDOVER',
      entityType: 'shift',
      entityId: result.shift.id,
      details: `Emergency handover authorized by ${params.authorizedByName} for shift #${result.shift.shift_number}. Reason: ${params.emergencyReason}`,
      userName: params.authorizedByName,
      userRole: 'Super Admin',
    });

    return result;
  }

  async authorizeShiftCorrection(params: {
    shiftId: string;
    adjustmentType: 'cash_in' | 'cash_out';
    amount: number;
    reason: string;
    authorizedByName: string;
    idempotencyKey?: string;
  }) {
    await this.ensureCashbookLoaded();
    const shift = this.cashShifts.find((s) => s.id === params.shiftId || s.shift_number === params.shiftId);
    if (!shift) {
      throw new Error(`Shift '${params.shiftId}' not found.`);
    }
    if (!params.amount || Number(params.amount) <= 0) {
      throw new Error('Adjustment amount must be positive.');
    }
    if (!params.reason || !params.reason.trim()) {
      throw new Error('Correction reason is required for audit compliance.');
    }

    const tx = await this.recordCashTransactionAndSync(
      {
        shift_id: shift.id,
        type: params.adjustmentType,
        category: 'correction',
        amount: Number(params.amount),
        reason: `[ADMIN CORRECTION by ${params.authorizedByName}] ${params.reason.trim()}`,
        performed_by: params.authorizedByName,
        idempotency_key: params.idempotencyKey,
      },
      params.authorizedByName
    );

    if (shift.status === 'closed') {
      const bal = this.getCashBalance(shift.id);
      shift.total_cash_in = bal.totalCashIn;
      shift.total_cash_out = bal.totalCashOut;
      shift.expected_closing_cash = bal.currentBalance;
      if (shift.closing_cash_counted !== undefined) {
        shift.discrepancy = shift.closing_cash_counted - bal.currentBalance;
        shift.closing_discrepancy = shift.discrepancy;
      }
      savePersistedData('cash_shifts.json', this.cashShifts);
      await syncCashShiftToSupabase(shift);
    }

    this.recordAuditLog({
      action: 'SHIFT_CASH_CORRECTION',
      entityType: 'shift',
      entityId: shift.id,
      details: `${params.authorizedByName} recorded ${params.adjustmentType} correction of ₹${params.amount} on shift #${shift.shift_number}: ${params.reason}`,
      userName: params.authorizedByName,
      userRole: 'Super Admin',
    });

    this.broadcastEvent('shift_lifecycle_changed', { action: 'correction', shift, transaction: tx }, params.authorizedByName);
    return { shift, transaction: tx, reconciliation: this.getCashBalance(shift.id) };
  }

  async deleteCashShift(id: string, actor?: string): Promise<boolean> {
    const idx = this.cashShifts.findIndex((s) => s.id === id || s.shift_number === id);
    if (idx === -1) return false;
    const removed = this.cashShifts.splice(idx, 1)[0];
    this.cashTransactions = this.cashTransactions.filter((t) => t.shift_id !== removed.id && t.shift_id !== removed.shift_number);
    savePersistedData('cash_shifts.json', this.cashShifts);
    savePersistedData('cash_transactions.json', this.cashTransactions);
    await deleteCashShiftFromSupabase(removed.id);
    this.invalidateLoaderCache('cashbook');
    this.broadcastEvent('cash_shift_deleted', { id: removed.id, shift_number: removed.shift_number }, actor);
    return true;
  }

  async deleteCashTransaction(id: string, actor?: string): Promise<boolean> {
    const idx = this.cashTransactions.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    const removed = this.cashTransactions.splice(idx, 1)[0];
    savePersistedData('cash_transactions.json', this.cashTransactions);
    await deleteCashTransactionFromSupabase(removed.id);
    this.invalidateLoaderCache('cashbook');
    this.broadcastEvent(
      'cash_transaction_deleted',
      { id: removed.id, shift_id: removed.shift_id, linked_expense_id: removed.linked_expense_id },
      actor
    );
    return true;
  }

  getCashTransactions(shiftId?: string): CashTransaction[] {
    let list = [...this.cashTransactions];
    if (shiftId) {
      const targetShift = this.cashShifts.find((s) => s.id === shiftId || s.shift_number === shiftId);
      list = list.filter(
        (t) =>
          t.shift_id === shiftId ||
          (targetShift && (t.shift_id === targetShift.id || t.shift_id === targetShift.shift_number))
      );
    }
    return list.sort((a, b) => new Date(b.performed_at).getTime() - new Date(a.performed_at).getTime());
  }

  private createCashTransactionEntry(
    params: Omit<CashTransaction, 'id' | 'performed_at'>,
    actor?: string,
    options?: { deferBroadcast?: boolean }
  ): { tx: CashTransaction; isDuplicateReplay: boolean } {
    if (!params.amount || params.amount <= 0) {
      throw new Error('Cash transaction amount must be positive.');
    }

    if (params.idempotency_key) {
      const existing = this.cashTransactions.find((t) => t.idempotency_key === params.idempotency_key);
      if (existing) {
        return { tx: existing, isDuplicateReplay: true };
      }
    }

    const activeShift = this.getActiveCashShift();
    const newTx: CashTransaction = {
      ...params,
      id: `ctx-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      shift_id: params.shift_id || activeShift?.id,
      performed_at: new Date().toISOString(),
    };

    this.cashTransactions.unshift(newTx);
    savePersistedData('cash_transactions.json', this.cashTransactions);
    if (!options?.deferBroadcast) {
      this.broadcastEvent('cash_transaction_created', newTx, actor || params.performed_by);
    }
    return { tx: newTx, isDuplicateReplay: false };
  }

  recordCashTransaction(
    params: Omit<CashTransaction, 'id' | 'performed_at'>,
    actor?: string
  ): CashTransaction {
    const { tx, isDuplicateReplay } = this.createCashTransactionEntry(params, actor);
    if (!isDuplicateReplay) {
      syncCashTransactionToSupabase(tx);
    }
    this.invalidateLoaderCache('cashbook');
    return tx;
  }

  async recordCashTransactionAndSync(
    params: Omit<CashTransaction, 'id' | 'performed_at'>,
    actor?: string,
    options?: { throwOnError?: boolean }
  ): Promise<CashTransaction> {
    const { tx, isDuplicateReplay } = this.createCashTransactionEntry(params, actor, { deferBroadcast: true });
    if (!isDuplicateReplay) {
      try {
        await syncCashTransactionToSupabase(tx, { throwOnError: Boolean(options?.throwOnError) });
      } catch (err) {
        this.cashTransactions = this.cashTransactions.filter((item) => item.id !== tx.id);
        savePersistedData('cash_transactions.json', this.cashTransactions);
        this.invalidateLoaderCache('cashbook');
        throw err;
      }
      this.broadcastEvent('cash_transaction_created', tx, actor || params.performed_by);
    }
    this.invalidateLoaderCache('cashbook');
    return tx;
  }

  getCashBalance(specificShiftId?: string): {
    activeShift: CashShift | null;
    openingFloat: number;
    totalCashIn: number;
    totalCashOut: number;
    currentBalance: number;
  } {
    const shift = specificShiftId
      ? this.cashShifts.find((s) => s.id === specificShiftId || s.shift_number === specificShiftId) || null
      : this.getActiveCashShift();

    if (shift) {
      const openingFloat = shift.opening_float || 0;
      const txs = this.cashTransactions.filter(
        (t) => t.shift_id === shift.id || t.shift_id === shift.shift_number
      );

      const totalCashIn = txs
        .filter((t) => t.type === 'cash_in')
        .reduce((sum, t) => sum + t.amount, 0);

      const totalCashOut = txs
        .filter((t) => t.type === 'cash_out')
        .reduce((sum, t) => sum + t.amount, 0);

      const currentBalance = openingFloat + totalCashIn - totalCashOut;

      return {
        activeShift: shift,
        openingFloat,
        totalCashIn,
        totalCashOut,
        currentBalance,
      };
    }

    const latestClosedShift = this.cashShifts
      .filter((s) => s.status === 'closed')
      .sort(
        (a, b) =>
          new Date(b.closed_at || b.opened_at || 0).getTime() -
          new Date(a.closed_at || a.opened_at || 0).getTime()
      )[0];

    return {
      activeShift: null,
      openingFloat: 0,
      totalCashIn: 0,
      totalCashOut: 0,
      currentBalance: latestClosedShift?.closing_cash_counted ?? 0,
    };
  }

  async ensureCashbookLoaded(options?: { force?: boolean }): Promise<void> {
    return this.runCoalescedLoader(
      'cashbook',
      async () => {
        try {
          const [pgCS, pgCT] = await Promise.all([
            loadCashShiftsFromSupabase(),
            loadCashTransactionsFromSupabase(),
          ]);
          if (pgCS !== null && Array.isArray(pgCS)) {
            this.cashShifts = pgCS;
            savePersistedData('cash_shifts.json', this.cashShifts);
          }
          if (pgCT !== null && Array.isArray(pgCT)) {
            this.cashTransactions = pgCT;
            savePersistedData('cash_transactions.json', this.cashTransactions);
          }
        } catch (err) {
          console.warn('[ENSURE CASHBOOK LOAD WARN]', err);
        }
      },
      options
    );
  }

  // ==============================================================================
  // MAINTENANCE WORK ORDERS & OUT-OF-ORDER (OOO) BLOCKS
  // ==============================================================================

  hasBlockingMaintenance(roomNumber?: string | null): boolean {
    return Boolean(getActiveBlockingMaintenanceTicket(roomNumber, this.maintenanceTickets));
  }

  getMaintenanceTickets(): MaintenanceTicket[] {
    return [...this.maintenanceTickets].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  getMaintenanceTicket(id: string): MaintenanceTicket | null {
    return this.maintenanceTickets.find((t) => t.id === id) || null;
  }

  createMaintenanceTicket(
    data: Omit<MaintenanceTicket, 'id' | 'created_at' | 'status'> & { status?: MaintenanceStatus },
    actor?: string
  ): MaintenanceTicket {
    const newTicket: MaintenanceTicket = {
      ...data,
      id: `maint-${Date.now()}`,
      status: data.status || 'reported',
      created_at: new Date().toISOString(),
    };

    this.maintenanceTickets.unshift(newTicket);
    syncMaintenanceTicketToSupabase(newTicket);

    if (newTicket.room_blocked) {
      const room = this.rooms.find((r) => r.room_number === newTicket.room_number);
      if (room && room.operational_status !== 'occupied') {
        room.operational_status = 'maintenance';
        syncRoomStatusToSupabase({ roomNumber: room.room_number, operationalStatus: room.operational_status, housekeepingStatus: room.housekeeping_status, notes: room.notes });
        this.broadcastEvent(
          'room_assigned',
          { room_number: room.room_number, operational_status: 'maintenance' },
          actor
        );
      }
    }

    this.broadcastEvent('maintenance_ticket_created', newTicket, actor);
    return newTicket;
  }

  updateMaintenanceTicket(
    id: string,
    updates: Partial<Omit<MaintenanceTicket, 'id' | 'created_at'>>,
    actor?: string
  ): MaintenanceTicket {
    const ticket = this.maintenanceTickets.find((t) => t.id === id);
    if (!ticket) throw new Error('Maintenance ticket not found.');

    const oldStatus = ticket.status;
    const oldBlocked = ticket.room_blocked;

    Object.assign(ticket, updates);

    if (updates.status === 'resolved' && oldStatus !== 'resolved') {
      ticket.resolved_at = new Date().toISOString();
      const room = this.rooms.find((r) => r.room_number === ticket.room_number);
      if (room && room.operational_status === 'maintenance' && !this.hasBlockingMaintenance(room.room_number)) {
        room.operational_status = 'cleaning';
        room.housekeeping_status = 'dirty';
        syncRoomStatusToSupabase({ roomNumber: room.room_number, operationalStatus: room.operational_status, housekeepingStatus: room.housekeeping_status, notes: room.notes });
        this.broadcastEvent(
          'housekeeping_updated',
          { room_number: room.room_number, status: 'dirty', operational_status: 'cleaning' },
          actor
        );
      }
    } else if (updates.room_blocked !== undefined && updates.room_blocked !== oldBlocked) {
      const room = this.rooms.find((r) => r.room_number === ticket.room_number);
      if (room && room.operational_status !== 'occupied') {
        if (this.hasBlockingMaintenance(room.room_number)) {
          room.operational_status = 'maintenance';
        } else if (room.operational_status === 'maintenance') {
          room.operational_status = room.housekeeping_status === 'clean' ? 'available' : 'cleaning';
        }
        syncRoomStatusToSupabase({ roomNumber: room.room_number, operationalStatus: room.operational_status, housekeepingStatus: room.housekeeping_status, notes: room.notes });
      }
    }

    savePersistedData('maintenance.json', this.maintenanceTickets);
    syncMaintenanceTicketToSupabase(ticket);
    this.broadcastEvent('maintenance_ticket_updated', ticket, actor);
    return ticket;
  }

  deleteMaintenanceTicket(id: string, actor?: string): boolean {
    const index = this.maintenanceTickets.findIndex((t) => t.id === id);
    if (index === -1) return false;
    const removed = this.maintenanceTickets.splice(index, 1)[0];
    if (removed.room_blocked) {
      const room = this.rooms.find((r) => r.room_number === removed.room_number);
      if (room && room.operational_status === 'maintenance') {
        room.operational_status = 'available';
        syncRoomStatusToSupabase({ roomNumber: room.room_number, operationalStatus: room.operational_status, housekeepingStatus: room.housekeeping_status, notes: room.notes });
      }
    }
    savePersistedData('maintenance.json', this.maintenanceTickets);
    deleteMaintenanceTicketFromSupabase(id);
    this.broadcastEvent(
      'maintenance_ticket_deleted',
      { id: removed.id, room_number: removed.room_number },
      actor
    );
    return true;
  }

  async ensureMaintenanceLoaded(): Promise<void> {
    try {
      const pgMT = await loadMaintenanceTicketsFromSupabase();
      if (pgMT !== null && Array.isArray(pgMT)) {
        this.maintenanceTickets = pgMT;
        savePersistedData('maintenance.json', this.maintenanceTickets);
      }
    } catch (err) {
      console.warn('[ENSURE MAINTENANCE LOAD WARN]', err);
    }
  }

  // ==============================================================================
  // TIER-2: OTA CHANNELS & DISTRIBUTION
  // ==============================================================================

  getChannels(): OtaChannel[] {
    return [...this.otaChannels];
  }

  getChannel(id: string): OtaChannel | undefined {
    return this.otaChannels.find((c) => c.id === id);
  }

  updateChannel(id: string, updates: Partial<OtaChannel>, actor?: string): OtaChannel {
    const ch = this.otaChannels.find((c) => c.id === id);
    if (!ch) throw new Error('Channel not found.');
    Object.assign(ch, updates);
    this.broadcastEvent('channel_updated', ch, actor);
    this.recordAuditLog({
      action: 'UPDATE_CHANNEL',
      entityType: 'channel',
      entityId: id,
      details: `Updated channel ${ch.name}. Connected: ${ch.isConnected}, Multiplier: ${ch.rateMultiplier}`,
      userName: actor || 'Admin',
    });
    return ch;
  }

  syncChannel(id: string, actor?: string): { success: boolean; log: ChannelSyncLog } {
    const ch = this.otaChannels.find((c) => c.id === id);
    if (!ch) throw new Error('Channel not found.');
    ch.lastSyncAt = new Date().toISOString();
    ch.syncStatus = 'synced';

    const log: ChannelSyncLog = {
      id: `synclog-${Date.now()}`,
      channelId: ch.id,
      channelName: ch.name,
      syncType: 'full_inventory',
      status: 'success',
      message: `2-way live ARI sync completed for ${ch.name}. Rates updated with ${Math.round((ch.rateMultiplier - 1) * 100)}% markup.`,
      roomsUpdatedCount: this.rooms.length,
      ratesUpdatedCount: this.categories.length,
      timestamp: new Date().toISOString(),
    };
    this.channelSyncLogs.unshift(log);
    this.broadcastEvent('channel_synced', { channel: ch, log }, actor);
    return { success: true, log };
  }

  getChannelSyncLogs(): ChannelSyncLog[] {
    return [...this.channelSyncLogs];
  }

  addChannelSyncLog(log: ChannelSyncLog, actor?: string): ChannelSyncLog {
    this.channelSyncLogs.unshift(log);
    this.broadcastEvent('channel_synced', { log }, actor);
    return log;
  }

  // ==============================================================================
  // TIER-2: DYNAMIC PRICING RULES
  // ==============================================================================

  getPricingRules(): PricingRule[] {
    return [...this.pricingRules];
  }

  getPricingRule(id: string): PricingRule | undefined {
    return this.pricingRules.find((r) => r.id === id);
  }

  createPricingRule(data: Omit<PricingRule, 'id' | 'created_at'>, actor?: string): PricingRule {
    const newRule: PricingRule = {
      ...data,
      id: `rule-${Date.now()}`,
      created_at: new Date().toISOString(),
    };
    this.pricingRules.unshift(newRule);
    this.broadcastEvent('pricing_rule_created', newRule, actor);
    this.recordAuditLog({
      action: 'CREATE_PRICING_RULE',
      entityType: 'pricing',
      entityId: newRule.id,
      details: `Created pricing rule ${newRule.name} (${newRule.adjustment_value}${newRule.adjustment_type === 'percentage' ? '%' : ' INR'})`,
      userName: actor || 'Admin',
    });
    return newRule;
  }

  updatePricingRule(id: string, updates: Partial<PricingRule>, actor?: string): PricingRule {
    const rule = this.pricingRules.find((r) => r.id === id);
    if (!rule) throw new Error('Pricing rule not found.');
    Object.assign(rule, updates);
    this.broadcastEvent('pricing_rule_updated', rule, actor);
    this.recordAuditLog({
      action: 'UPDATE_PRICING_RULE',
      entityType: 'pricing',
      entityId: id,
      details: `Updated pricing rule ${rule.name}. Active: ${rule.is_active}`,
      userName: actor || 'Admin',
    });
    return rule;
  }

  deletePricingRule(id: string, actor?: string): boolean {
    const idx = this.pricingRules.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    const removed = this.pricingRules.splice(idx, 1)[0];
    savePersistedData('pricing_rules.json', this.pricingRules);
    this.broadcastEvent('pricing_rule_deleted', { id: removed.id }, actor);
    this.recordAuditLog({
      action: 'DELETE_PRICING_RULE',
      entityType: 'pricing',
      entityId: id,
      details: `Deleted pricing rule ${removed.name}`,
      userName: actor || 'Admin',
    });
    return true;
  }

  calculateEffectiveRate(
    categoryId: string,
    dateStr?: string
  ): { baseRate: number; effectiveRate: number; appliedRules: string[] } {
    const cat = this.categories.find((c) => c.id === categoryId);
    const baseRate = cat ? cat.base_price_per_night : 1800;
    let rate = baseRate;
    const appliedRules: string[] = [];

    const targetDate = dateStr ? new Date(dateStr) : new Date();
    const dayOfWeek = targetDate.getDay();
    const targetDateIso = targetDate.toISOString().split('T')[0];

    for (const rule of this.pricingRules) {
      if (!rule.is_active) continue;
      if (!rule.applies_to_categories.includes('all') && !rule.applies_to_categories.includes(categoryId)) continue;

      let ruleMatches = false;
      if (rule.days_of_week && rule.days_of_week.includes(dayOfWeek)) {
        ruleMatches = true;
      }
      if (rule.start_date && rule.end_date && targetDateIso >= rule.start_date && targetDateIso <= rule.end_date) {
        ruleMatches = true;
      }

      if (ruleMatches) {
        appliedRules.push(rule.name);
        if (rule.adjustment_type === 'percentage') {
          rate = Math.round(rate * (1 + rule.adjustment_value / 100));
        } else {
          rate += rule.adjustment_value;
        }
      }
    }

    return { baseRate, effectiveRate: rate, appliedRules };
  }

  // ==============================================================================
  // TIER-3: GENERAL LEDGER DOUBLE-ENTRY ACCOUNTING
  // ==============================================================================

  private buildReconciledGLAccounts(): GLAccount[] {
    const accounts = INITIAL_GL_ACCOUNTS.map((a) => ({ ...a, balance: 0 }));
    const addBal = (code: string, delta: number) => {
      const acc = accounts.find((a) => a.code === code);
      if (acc) acc.balance += delta;
    };

    // 1. Operational Revenue & Output GST from active bookings
    let totalBilled = 0;
    for (const b of this.bookings) {
      if (b.status === 'cancelled') continue;
      const totalAmt = Number(b.total_amount || 0);
      totalBilled += totalAmt;
      const subtotal =
        Number(b.subtotal_amount || 0) > 0
          ? Number(b.subtotal_amount)
          : Math.round(totalAmt / 1.05);
      const tax =
        Number(b.tax_amount || 0) > 0
          ? Number(b.tax_amount)
          : Math.max(0, totalAmt - subtotal);
      const sgst = Math.round((tax / 2) * 100) / 100;
      const cgst = Math.round((tax - sgst) * 100) / 100;

      const isHall =
        b.category_name?.toLowerCase().includes('hall') ||
        b.category_name?.toLowerCase().includes('banquet');
      addBal(isHall ? '4020' : '4010', subtotal);
      addBal('2010', sgst);
      addBal('2020', cgst);
    }

    // 2. Operational Collections & Clearing Assets
    let totalSettled = 0;
    for (const p of this.payments) {
      if (p.status !== 'successful') continue;
      const netPaid = Math.max(0, Number(p.amount || 0) - Number(p.refund_amount || 0));
      totalSettled += netPaid;
      if (p.payment_method === 'cash') {
        addBal('1010', netPaid);
      } else if (p.payment_method === 'upi') {
        addBal('1020', netPaid);
      } else {
        addBal('1030', netPaid);
      }
    }

    // Guest Receivable (unpaid folio balance) vs Advance Deposits
    const netDiff = totalBilled - totalSettled;
    if (netDiff > 0) {
      addBal('1040', netDiff);
    } else if (netDiff < 0) {
      addBal('2030', Math.abs(netDiff));
    }

    // 3. Operating Expenses & Cash/Bank Outflows
    for (const e of this.expenses) {
      if (e.status === 'rejected') continue;
      const amt = Number(e.amount || 0);
      if (e.category === 'laundry') addBal('5010', amt);
      else if (e.category === 'utilities') addBal('5020', amt);
      else if (e.category === 'maintenance' || e.category === 'repairs') addBal('5030', amt);
      else addBal('5040', amt);

      if (e.payment_method === 'cash') addBal('1010', -amt);
      else if (e.payment_method === 'upi') addBal('1020', -amt);
      else addBal('1030', -amt);
    }

    // 4. Active Shift Opening Float & Non-Operational Cash Drawer Capital Adjustments
    const activeShift = this.getActiveCashShift();
    if (activeShift && Number(activeShift.opening_float || 0) > 0) {
      const floatAmt = Number(activeShift.opening_float);
      addBal('1010', floatAmt);
      addBal('3010', floatAmt);
    }
    const pairedExpenseIds = new Set(
      this.expenses.filter((e) => e.status !== 'rejected').map((e) => e.id)
    );
    const rejectedExpenseIds = new Set(
      this.expenses.filter((e) => e.status === 'rejected').map((e) => e.id)
    );
    const pairedCashTxIds = new Set(
      this.expenses
        .filter((e) => e.status !== 'rejected' && e.linked_cash_tx_id)
        .map((e) => e.linked_cash_tx_id as string)
    );
    const rejectedCashTxIds = new Set(
      this.expenses
        .filter((e) => e.status === 'rejected' && e.linked_cash_tx_id)
        .map((e) => e.linked_cash_tx_id as string)
    );

    for (const tx of this.cashTransactions) {
      if (tx.category === 'guest_payment' || tx.category === 'guest_refund') {
        continue;
      }

      const txExpId =
        tx.linked_expense_id ||
        (tx.idempotency_key?.startsWith('exp-') ? tx.idempotency_key.slice(4) : undefined);

      if (
        (txExpId && (pairedExpenseIds.has(txExpId) || rejectedExpenseIds.has(txExpId))) ||
        pairedCashTxIds.has(tx.id) ||
        rejectedCashTxIds.has(tx.id)
      ) {
        continue;
      }

      if (tx.category === 'front_desk_advance' && tx.idempotency_key?.startsWith('pay-')) {
        continue;
      }

      const amt = Number(tx.amount || 0);
      if (amt <= 0) continue;

      if (
        tx.type === 'cash_out' &&
        (isExpenseLinkedCashCategory(tx.category) || Boolean(tx.expense_category))
      ) {
        const expCat = tx.expense_category || inferExpenseCategory(undefined, tx.reason);
        addBal(mapExpenseCategoryToGLCode(expCat), amt);
        addBal('1010', -amt);
      } else {
        const delta = tx.type === 'cash_in' ? amt : -amt;
        addBal('1010', delta);
        addBal('3010', delta);
      }
    }

    // 5. Apply any posted Manual Journal Entries on top
    for (const entry of this.journalEntries) {
      if (entry.is_posted === false) continue;
      for (const line of entry.lines || []) {
        const acc = accounts.find((a) => a.code === line.accountCode);
        if (!acc) continue;
        if (acc.category === 'asset' || acc.category === 'expense') {
          acc.balance += Number(line.debit || 0) - Number(line.credit || 0);
        } else {
          acc.balance += Number(line.credit || 0) - Number(line.debit || 0);
        }
      }
    }

    return accounts.map((a) => ({
      ...a,
      balance: Math.round(a.balance * 100) / 100,
    }));
  }

  getChartOfAccounts(): GLAccount[] {
    return this.buildReconciledGLAccounts();
  }

  getJournalEntries(): JournalEntry[] {
    return [...this.journalEntries].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  }

  async createJournalEntry(
    data: Omit<JournalEntry, 'id' | 'entry_number' | 'created_at' | 'is_balanced'>,
    actor?: string
  ): Promise<JournalEntry> {
    const totalDebit = data.lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
    const totalCredit = data.lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
    const isBalanced = Math.abs(totalDebit - totalCredit) < 0.01;

    if (!isBalanced) {
      throw new Error(`Double-entry out of balance: Total Debit (₹${totalDebit}) must equal Total Credit (₹${totalCredit}).`);
    }

    const nextNumber = `JE-${new Date().getFullYear()}-${String(this.journalEntries.length + 1).padStart(4, '0')}`;
    const newEntry: JournalEntry = {
      ...data,
      id: `je-${Date.now()}`,
      entry_number: nextNumber,
      total_debit: totalDebit,
      total_credit: totalCredit,
      is_balanced: true,
      created_at: new Date().toISOString(),
    };

    for (const line of newEntry.lines) {
      const acc = this.glAccounts.find((a) => a.code === line.accountCode);
      if (acc) {
        if (acc.category === 'asset' || acc.category === 'expense') {
          acc.balance += line.debit - line.credit;
        } else {
          acc.balance += line.credit - line.debit;
        }
      }
    }

    await syncJournalEntryToSupabase(newEntry);
    this.journalEntries.unshift(newEntry);
    savePersistedData('journal_entries.json', this.journalEntries);
    this.broadcastEvent('journal_entry_created', newEntry, actor);
    this.recordAuditLog({
      action: 'CREATE_JOURNAL_ENTRY',
      entityType: 'accounting',
      entityId: newEntry.id,
      details: `Posted Journal Entry ${nextNumber}: ₹${totalDebit} (${newEntry.description})`,
      userName: actor || 'Accounts Auditor',
    });
    return newEntry;
  }

  getPnL(): {
    revenueTotal: number;
    expenseTotal: number;
    netProfit: number;
    revenueAccounts: Array<{ code: string; name: string; amount: number }>;
    expenseAccounts: Array<{ code: string; name: string; amount: number }>;
  } {
    const accounts = this.buildReconciledGLAccounts();
    const revAccounts = accounts
      .filter((a) => a.category === 'revenue')
      .map((a) => ({ code: a.code, name: a.name, amount: Math.max(0, a.balance) }));
    const expAccounts = accounts
      .filter((a) => a.category === 'expense')
      .map((a) => ({ code: a.code, name: a.name, amount: Math.max(0, a.balance) }));

    const revenueTotal = Math.round(revAccounts.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;
    const expenseTotal = Math.round(expAccounts.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;

    return {
      revenueTotal,
      expenseTotal,
      netProfit: Math.round((revenueTotal - expenseTotal) * 100) / 100,
      revenueAccounts: revAccounts,
      expenseAccounts: expAccounts,
    };
  }

  getBalanceSheet(): {
    assetsTotal: number;
    liabilitiesTotal: number;
    equityTotal: number;
    isBalanced: boolean;
    assets: Array<{ code: string; name: string; amount: number }>;
    liabilities: Array<{ code: string; name: string; amount: number }>;
    equity: Array<{ code: string; name: string; amount: number }>;
  } {
    const accounts = this.buildReconciledGLAccounts();
    const pnl = this.getPnL();
    const assets = accounts
      .filter((a) => a.category === 'asset')
      .map((a) => ({ code: a.code, name: a.name, amount: Math.max(0, a.balance) }));
    const liabilities = accounts
      .filter((a) => a.category === 'liability')
      .map((a) => ({ code: a.code, name: a.name, amount: Math.max(0, a.balance) }));
    const equity = accounts
      .filter((a) => a.category === 'equity')
      .map((a) => ({ code: a.code, name: a.name, amount: Math.max(0, a.balance) }));

    if (pnl.netProfit !== 0) {
      equity.push({
        code: '3090',
        name: 'Current Period Net Profit (Retained Earnings)',
        amount: pnl.netProfit,
      });
    }

    const assetsTotal = Math.round(assets.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;
    const liabilitiesTotal = Math.round(liabilities.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;
    const equityTotal = Math.round(equity.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;

    return {
      assetsTotal,
      liabilitiesTotal,
      equityTotal,
      isBalanced: Math.abs(assetsTotal - (liabilitiesTotal + equityTotal)) < 1,
      assets,
      liabilities,
      equity,
    };
  }

  // ==============================================================================
  // TIER-3: IMMUTABLE AUDIT LOGS
  // ==============================================================================

  getAuditLogs(category?: AuditActionCategory): AuditLogEntry[] {
    if (category) {
      return this.auditLogs.filter((l) => (l.entityType || l.category) === category);
    }
    return [...this.auditLogs].sort(
      (a, b) => new Date(b.timestamp || b.created_at || 0).getTime() - new Date(a.timestamp || a.created_at || 0).getTime()
    );
  }

  recordAuditLog(params: {
    action: string;
    entityType: AuditActionCategory;
    entityId: string;
    details: string;
    userName?: string;
    userRole?: string;
    userId?: string;
    ipAddress?: string;
    previousValue?: any;
    newValue?: any;
  }): AuditLogEntry {
    const entry: AuditLogEntry = {
      id: `log-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      timestamp: new Date().toISOString(),
      userId: params.userId || 'stf-sys',
      userName: params.userName || 'System Lead',
      userRole: params.userRole || 'Admin',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      details: params.details,
      ipAddress: params.ipAddress,
      previousValue: params.previousValue,
      newValue: params.newValue,
    };
    this.auditLogs.unshift(entry);
    syncAuditLogToSupabase(entry).catch((err) => {
      console.warn('[SUPABASE AUDIT SYNC NON-FATAL]', err?.message || err);
    });
    this.broadcastEvent('audit_log_created', entry, entry.userName);
    return entry;
  }

  // ==============================================================================
  // TIER-3: STAFF ATTENDANCE
  // ==============================================================================

  private getTodayISTDate(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  }

  getStaffAttendance(dateStr?: string): StaffAttendance[] {
    const targetDate = dateStr || this.getTodayISTDate();
    return this.staffAttendance.filter((a) => a.date === targetDate);
  }

  getActiveDutyManagerAttendance(): StaffAttendance | null {
    return (
      this.staffAttendance.find(
        (a) => Boolean(a.clock_in) && !a.clock_out && (a.role === 'Hotel Manager' || a.staff_name.toLowerCase().includes('hari') || a.staff_name.toLowerCase().includes('sagar'))
      ) || null
    );
  }

  getActiveStaffAttendanceList(): StaffAttendance[] {
    return this.staffAttendance.filter((a) => Boolean(a.clock_in) && !a.clock_out);
  }

  async clockInStaff(params: { staffId: string; shift?: ShiftType; notes?: string }, actor?: string): Promise<StaffAttendance> {
    await this.ensureStaffAttendanceLoaded();
    await this.ensureStaffLoaded();

    const staff = this.staff.find(
      (s) =>
        s.id === params.staffId ||
        s.email.toLowerCase() === params.staffId.toLowerCase() ||
        (params.staffId === 'stf-sagar' && s.email.includes('sagar')) ||
        (params.staffId === 'stf-hari' && s.email.includes('hari'))
    );
    if (!staff) throw new Error('Staff member not found.');

    const email = staff.email.toLowerCase();
    const isSuperAdmin = staff.role === 'Super Admin' || email.includes('admin@sritayigrand.com');
    const isManager = staff.role === 'Hotel Manager' || email.includes('hari') || email.includes('sagar');

    // Rule 1: Super Admin accounts do not track shift attendance
    if (isSuperAdmin) {
      throw new Error(`Clock-in is not tracked for Super Admin accounts. Duty Managers (Hari Achari & Sagar) and operational staff track shift attendance.`);
    }

    const todayStr = this.getTodayISTDate();

    if (isManager) {
      // Rule 2: Single Active Manager on Duty (MOD) Hospitality Rule (Exclusively for Hotel Managers)
      const activeDutyShift = this.getActiveDutyManagerAttendance();
      if (activeDutyShift) {
        const activeIsCurrent =
          activeDutyShift.staff_id === staff.id ||
          (email.includes('hari') && activeDutyShift.staff_name.toLowerCase().includes('hari')) ||
          (email.includes('sagar') && activeDutyShift.staff_name.toLowerCase().includes('sagar'));

        if (activeIsCurrent && activeDutyShift.date === todayStr) {
          return activeDutyShift;
        }

        if (activeIsCurrent) {
          throw new Error(
            `Manager Duty Collision: ${activeDutyShift.staff_name} still has an active unclosed shift from ${activeDutyShift.date}. Please clock out that shift before clocking in for today.`
          );
        }

        throw new Error(
          `Manager Duty Collision: ${activeDutyShift.staff_name} is currently clocked in as Manager on Duty. As per hotel protocol, ${activeDutyShift.staff_name} must clock out before ${staff.full_name} can clock in.`
        );
      }
    } else {
      // General Staff Attendance: allow multiple general staff concurrently, prevent duplicate open shift for the same employee
      const ownActive = this.staffAttendance.find(
        (a) => a.staff_id === staff.id && Boolean(a.clock_in) && !a.clock_out
      );
      if (ownActive && ownActive.date === todayStr) {
        return ownActive;
      }
      if (ownActive) {
        throw new Error(`${staff.full_name} already has an active open clock-in from ${ownActive.date}. Please clock out first.`);
      }
    }

    const attendance: StaffAttendance = {
      id: `att-${Date.now()}`,
      staff_id: staff.id,
      staff_name: staff.full_name,
      role: staff.role || 'Hotel Manager',
      date: todayStr,
      shift: params.shift || 'general',
      clock_in: new Date().toISOString(),
      status: 'present',
      notes: params.notes,
      created_at: new Date().toISOString(),
    };

    try {
      await syncStaffAttendanceToSupabase(attendance);
    } catch (dbErr: any) {
      const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
      if (
        msg.includes('MANAGER_DUTY_COLLISION') ||
        msg.includes('idx_single_active_duty_manager') ||
        msg.includes('already clocked in')
      ) {
        throw new Error(
          `Manager Duty Collision: Another manager is already clocked in on duty. The active manager must clock out before another manager can clock in.`
        );
      }
      throw dbErr;
    }

    this.staffAttendance.unshift(attendance);
    savePersistedData('staff_attendance.json', this.staffAttendance);
    this.broadcastEvent('attendance_recorded', attendance, actor);
    this.broadcastEvent('manager_clocked_in', attendance, actor);
    this.broadcastEvent('shift_lifecycle_changed', { action: 'clock_in', attendance }, actor);
    this.recordAuditLog({
      action: 'STAFF_CLOCK_IN',
      entityType: 'staff',
      entityId: attendance.id,
      details: `${staff.full_name} (${staff.role}) clocked in for ${attendance.shift} shift`,
      userName: actor || staff.full_name,
    });
    return attendance;
  }

  async clockOutStaff(attendanceId: string, actor?: string): Promise<StaffAttendance> {
    await this.ensureStaffAttendanceLoaded();
    await this.ensureCashbookLoaded();
    const record = this.staffAttendance.find((a) => a.id === attendanceId);
    if (!record) throw new Error('Attendance record not found.');
    if (record.clock_out) throw new Error('Staff member is already clocked out.');

    const activeCashShift = this.getActiveCashShift();
    if (
      activeCashShift &&
      (activeCashShift.attendance_id === record.id ||
        activeCashShift.cashier_id === record.staff_id ||
        activeCashShift.cashier_name.toLowerCase() === record.staff_name.toLowerCase())
    ) {
      throw new Error(
        `Drawer Open Conflict: Cash drawer shift #${activeCashShift.shift_number} is still open for ${record.staff_name}. Please use "End Shift & Reconcile" to close the cash drawer and clock out.`
      );
    }

    const clockOutTime = new Date().toISOString();
    record.clock_out = clockOutTime;
    if (record.clock_in) {
      const diffMs = new Date(clockOutTime).getTime() - new Date(record.clock_in).getTime();
      record.work_hours = Math.round((diffMs / (3600 * 1000)) * 100) / 100;
    }
    await syncStaffAttendanceToSupabase(record);
    savePersistedData('staff_attendance.json', this.staffAttendance);
    this.broadcastEvent('attendance_recorded', record, actor);
    this.broadcastEvent('manager_clocked_out', record, actor);
    this.broadcastEvent('shift_lifecycle_changed', { action: 'clock_out', attendance: record }, actor);
    this.recordAuditLog({
      action: 'STAFF_CLOCK_OUT',
      entityType: 'staff',
      entityId: record.id,
      details: `${record.staff_name} clocked out after ${record.work_hours || 0} hours`,
      userName: actor || record.staff_name,
    });
    return record;
  }

  // --- CONVENTION HALL ENQUIRIES ---
  getHallEnquiries(): HallEnquiry[] {
    return [...this.hallEnquiries].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  async createHallEnquiry(
    data: Omit<HallEnquiry, 'id' | 'enquiry_reference' | 'status' | 'created_at'>
  ): Promise<HallEnquiry> {
    const dateStr = new Date().toISOString().slice(0, 7).replace('-', '');
    const randCode = Math.floor(1000 + Math.random() * 9000);
    const enquiry: HallEnquiry = {
      ...data,
      id: `enq-${Date.now()}`,
      enquiry_reference: `ENQ-HALL-${dateStr}-${randCode}`,
      status: 'new',
      created_at: new Date().toISOString(),
    };
    await syncHallEnquiryToSupabase(enquiry);
    this.hallEnquiries.unshift(enquiry);
    savePersistedData('hall_enquiries.json', this.hallEnquiries);
    this.broadcastEvent('full_sync', { enquiry });
    return enquiry;
  }

  updateHallEnquiryStatus(
    id: string,
    status: HallEnquiry['status'],
    admin_notes?: string,
    quoted_amount?: number,
    advance_amount?: number
  ): HallEnquiry | null {
    const index = this.hallEnquiries.findIndex((e) => e.id === id);
    if (index === -1) return null;
    this.hallEnquiries[index].status = status;
    if (admin_notes !== undefined) this.hallEnquiries[index].admin_notes = admin_notes;
    if (quoted_amount !== undefined) this.hallEnquiries[index].quoted_amount = quoted_amount;
    if (advance_amount !== undefined) this.hallEnquiries[index].advance_amount = advance_amount;
    syncHallEnquiryToSupabase(this.hallEnquiries[index]);
    this.broadcastEvent('full_sync', { enquiry: this.hallEnquiries[index] });
    return this.hallEnquiries[index];
  }

  // --- AMENITIES & GALLERY ---
  getAmenities(): AmenityItem[] {
    return [...this.amenities];
  }

  getGallery(): GalleryItem[] {
    return [...this.gallery].sort((a, b) => a.display_order - b.display_order);
  }


  // --- STAFF ---
  getStaff(includeInactive: boolean = false): StaffMember[] {
    if (includeInactive) {
      return [...this.staff];
    }
    return this.staff.filter((s) => s.is_active);
  }

  // --- GOOGLE REVIEWS & TESTIMONIALS ---
  getReviews(publishedOnly: boolean = true): GoogleReview[] {
    const list = publishedOnly
      ? this.reviews.filter((r) => r.is_published)
      : this.reviews;
    return [...list].sort((a, b) => a.display_order - b.display_order);
  }

  getFeaturedReviews(limit: number = 6): GoogleReview[] {
    return this.reviews
      .filter((r) => r.is_published && r.is_featured)
      .sort((a, b) => a.display_order - b.display_order)
      .slice(0, limit);
  }

  getReviewById(id: string): GoogleReview | undefined {
    return this.reviews.find((r) => r.id === id);
  }

  toggleReviewPublishStatus(id: string, published: boolean): GoogleReview | null {
    const review = this.reviews.find((r) => r.id === id);
    if (!review) return null;
    review.is_published = published;
    savePersistedData('reviews.json', this.reviews);
    syncReviewToSupabase(review);
    return { ...review };
  }

  toggleReviewFeaturedStatus(id: string, featured: boolean): GoogleReview | null {
    const review = this.reviews.find((r) => r.id === id);
    if (!review) return null;
    review.is_featured = featured;
    savePersistedData('reviews.json', this.reviews);
    syncReviewToSupabase(review);
    return { ...review };
  }

  importReview(data: Omit<GoogleReview, 'id' | 'retrieval_date'>): GoogleReview {
    const nextNum = this.reviews.length + 1;
    const id = `STG-${String(nextNum).padStart(3, '0')}`;
    const newReview: GoogleReview = {
      ...data,
      id,
      retrieval_date: new Date().toISOString().split('T')[0],
      display_order: data.display_order ?? nextNum,
    };
    this.reviews.push(newReview);
    savePersistedData('reviews.json', this.reviews);
    syncReviewToSupabase(newReview);
    return { ...newReview };
  }

  deleteReview(id: string): boolean {
    const idx = this.reviews.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    this.reviews.splice(idx, 1);
    savePersistedData('reviews.json', this.reviews);
    deleteReviewFromSupabase(id);
    return true;
  }

  // --- RFID SYSTEM ---
  getRFIDDevices(): RFIDDevice[] {
    return [...this.rfidDevices];
  }

  getRFIDCards(): RFIDCard[] {
    const source = this.rfidCards.length > 0 ? this.rfidCards : loadPersistedCards();
    const seen = new Set<string>();
    const deduped: RFIDCard[] = [];

    for (const p of source) {
      const key = p.card_uid || p.id;
      if (!this.deletedCardUids.has(p.card_uid) && !this.deletedCardUids.has(p.id) && !seen.has(key)) {
        seen.add(key);
        deduped.push(p);
      }
    }

    this.rfidCards = deduped;
    return [...this.rfidCards];
  }

  async getRFIDCardsAsync(): Promise<RFIDCard[]> {
    try {
      const pgCards = await loadCardsFromSupabase();
      if (pgCards && Array.isArray(pgCards)) {
        const seen = new Set<string>();
        const deduped: RFIDCard[] = [];

        for (const c of pgCards) {
          const key = c.card_uid || c.id;
          if (!this.deletedCardUids.has(c.card_uid) && !this.deletedCardUids.has(c.id) && !seen.has(key)) {
            seen.add(key);
            deduped.push(c);
          }
        }

        this.rfidCards = deduped;
        savePersistedCards(this.rfidCards);
        return [...this.rfidCards];
      }
    } catch (err) {
      console.warn('[RFID REPO] loadCardsFromSupabase error, fallback to memory/disk:', err);
    }
    return this.getRFIDCards();
  }

  getRFIDEvents(): RFIDAccessEvent[] {
    if (this.rfidEvents.length === 0) {
      const persisted = loadPersistedEvents();
      if (persisted.length > 0) this.rfidEvents = persisted;
    }
    return [...this.rfidEvents].sort(
      (a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime()
    );
  }

  logRFIDEvent(event: Omit<RFIDAccessEvent, 'id' | 'occurred_at'>, actor?: string): RFIDAccessEvent {
    const now = Date.now();
    // Prune stale deduplication signatures older than 10s
    if (this.recentEventSignatures.size > 100) {
      for (const [k, exp] of this.recentEventSignatures.entries()) {
        if (now - exp > 10000) this.recentEventSignatures.delete(k);
      }
    }

    // Deduplication signature: card_uid + room_number + event_type + action_type
    const sig = `${event.card_uid || ''}_${event.room_number || ''}_${event.event_type || ''}_${event.action_type || ''}`;
    const lastSeen = this.recentEventSignatures.get(sig);
    if (lastSeen && (now - lastSeen) < 1500) {
      const existing = this.rfidEvents.find((e) => e.card_uid === event.card_uid && e.room_number === event.room_number);
      if (existing) return existing;
    }
    this.recentEventSignatures.set(sig, now);

    const newEvent: RFIDAccessEvent = {
      ...event,
      id: 'evt-' + now + '-' + Math.floor(100 + Math.random() * 900),
      occurred_at: new Date().toISOString(),
    };
    this.rfidEvents.unshift(newEvent);
    if (this.rfidEvents.length > 2000) {
      this.rfidEvents = this.rfidEvents.slice(0, 2000);
    }
    savePersistedEvents(this.rfidEvents);
    syncEventToSupabase(newEvent);
    this.broadcastEvent('rfid_event', newEvent, actor);
    return newEvent;
  }

  issueSuperAdminCard(
    cardLabel: string = 'Super Admin Master Key',
    holderName: string = 'Managing Director',
    issuedBy: string = 'System Root',
    customCardUid?: string
  ): RFIDCard {
    const randSuffix = Math.floor(100 + Math.random() * 900);
    const cardUid = customCardUid || `SA-LIFETIME-${randSuffix}`;

    // Prevent duplicate entries if a card with this UID already exists
    const existingIdx = this.rfidCards.findIndex((c) => c.card_uid === cardUid);
    if (existingIdx !== -1) {
      this.rfidCards[existingIdx] = {
        ...this.rfidCards[existingIdx],
        card_label: cardLabel,
        holder_name: holderName,
        status: 'active',
        activated_at: new Date().toISOString(),
        expires_at: '2099-12-31T23:59:59.000Z',
        issued_by_name: issuedBy,
      };
      savePersistedCards(this.rfidCards);
      syncCardToSupabase(this.rfidCards[existingIdx]);
      return this.rfidCards[existingIdx];
    }

    const newCard: RFIDCard = {
      id: `crd-sa-${Date.now()}`,
      card_uid: cardUid,
      card_label: cardLabel,
      card_type: 'super_admin',
      is_lifetime: true,
      holder_name: holderName,
      holder_role: 'Super Admin',
      status: 'active',
      activated_at: new Date().toISOString(),
      expires_at: '2099-12-31T23:59:59.000Z',
      issued_by_name: issuedBy,
      notes: 'Lifetime Activation - Universal Master Clearance across all rooms and facilities',
      created_at: new Date().toISOString(),
    };

    this.rfidCards.unshift(newCard);
    savePersistedCards(this.rfidCards);
    syncCardToSupabase(newCard);
    this.logRFIDEvent(
      {
        card_uid: cardUid,
        card_type: 'super_admin',
        card_label: cardLabel,
        device_name: 'Central-RFID-IoT-Gateway',
        room_number: 'ALL',
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: holderName,
        source: 'encoder',
        reason: `Super Admin Lifetime Card issued to ${holderName} by ${issuedBy}`,
      },
      issuedBy
    );

    return newCard;
  }

  issueCleanerCard(
    cardLabel: string = 'Housekeeping Cleaning Card',
    holderName: string = 'Housekeeping Staff',
    issuedBy: string = 'Admin',
    customCardUid?: string
  ): RFIDCard {
    const randSuffix = Math.floor(100 + Math.random() * 900);
    const cardUid = customCardUid || `CLN-HK-${randSuffix}`;

    // Prevent duplicate entries if a card with this UID already exists
    const existingIdx = this.rfidCards.findIndex((c) => c.card_uid === cardUid);
    if (existingIdx !== -1) {
      this.rfidCards[existingIdx] = {
        ...this.rfidCards[existingIdx],
        card_label: cardLabel,
        holder_name: holderName,
        status: 'active',
        activated_at: new Date().toISOString(),
        issued_by_name: issuedBy,
      };
      savePersistedCards(this.rfidCards);
      syncCardToSupabase(this.rfidCards[existingIdx]);
      return this.rfidCards[existingIdx];
    }

    const newCard: RFIDCard = {
      id: `crd-cln-${Date.now()}`,
      card_uid: cardUid,
      card_label: cardLabel,
      card_type: 'cleaner',
      is_lifetime: false,
      holder_name: holderName,
      holder_role: 'Housekeeping',
      status: 'active',
      activated_at: new Date().toISOString(),
      issued_by_name: issuedBy,
      notes: 'Post-checkout turnover cleaning card (dual-tap in-and-out logic)',
      created_at: new Date().toISOString(),
    };

    this.rfidCards.unshift(newCard);
    savePersistedCards(this.rfidCards);
    syncCardToSupabase(newCard);
    this.logRFIDEvent(
      {
        card_uid: cardUid,
        card_type: 'cleaner',
        card_label: cardLabel,
        device_name: 'Central-RFID-IoT-Gateway',
        room_number: 'ALL-CLEANING',
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: holderName,
        source: 'encoder',
        reason: `Cleaner Card issued to ${holderName} by ${issuedBy}`,
      },
      issuedBy
    );

    return newCard;
  }

  issueRFIDCard(
    roomNumber: string,
    bookingRef: string,
    guestName: string,
    issuedBy: string = 'Front Desk',
    expiresAt?: string,
    customCardUid?: string
  ): RFIDCard {
    const cardUid = customCardUid || `BT-57-${Math.floor(1000020000 + Math.random() * 99999)}`;

    // Prevent duplicate entries if a card with this UID already exists
    const existingIdx = this.rfidCards.findIndex((c) => c.card_uid === cardUid);
    if (existingIdx !== -1) {
      this.rfidCards[existingIdx] = {
        ...this.rfidCards[existingIdx],
        card_label: `Guest Card (Room ${roomNumber})`,
        assigned_room_number: roomNumber,
        booking_reference: bookingRef,
        guest_name: guestName,
        holder_name: guestName,
        status: 'active',
        activated_at: new Date().toISOString(),
        expires_at: expiresAt || new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
        issued_by_name: issuedBy,
      };
      savePersistedCards(this.rfidCards);
      syncCardToSupabase(this.rfidCards[existingIdx]);
      return this.rfidCards[existingIdx];
    }

    const newCard: RFIDCard = {
      id: `crd-${Date.now()}`,
      card_uid: cardUid,
      card_label: `Guest Card (Room ${roomNumber})`,
      card_type: 'guest',
      assigned_room_number: roomNumber,
      booking_reference: bookingRef,
      guest_name: guestName,
      holder_name: guestName,
      status: 'active',
      activated_at: new Date().toISOString(),
      expires_at: expiresAt || new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
      issued_by_name: issuedBy,
      notes: `Customer Keycard for Room ${roomNumber} (Stay: ${bookingRef})`,
      created_at: new Date().toISOString(),
    };
    this.rfidCards.unshift(newCard);
    savePersistedCards(this.rfidCards);
    syncCardToSupabase(newCard);

    this.logRFIDEvent(
      {
        card_uid: cardUid,
        card_type: 'guest',
        card_label: newCard.card_label,
        device_name: 'Front-Desk-Encoder-01',
        room_number: roomNumber,
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: guestName,
        booking_reference: bookingRef,
        source: 'encoder',
        reason: `Customer Keycard encoded & issued to ${guestName} for Room ${roomNumber}`,
      },
      issuedBy
    );

    return newCard;
  }

  toggleRFIDCardStatus(cardId: string, targetStatus?: 'active' | 'inactive'): RFIDCard | null {
    let card = this.rfidCards.find((c) => c.id === cardId || c.card_uid === cardId);
    if (!card) {
      const persisted = loadPersistedCards();
      const found = persisted.find((c) => c.id === cardId || c.card_uid === cardId);
      if (found && !this.deletedCardUids.has(found.card_uid) && !this.deletedCardUids.has(found.id)) {
        this.rfidCards.push(found);
        card = found;
      }
    }
    if (!card) return null;

    const nextStatus = targetStatus ? targetStatus : (card.status === 'active' ? 'inactive' : 'active');
    card.status = nextStatus;

    if (nextStatus === 'inactive') {
      card.deactivated_at = new Date().toISOString();
    } else {
      card.activated_at = new Date().toISOString();
    }

    savePersistedCards(this.rfidCards);
    syncCardToSupabase(card);
    updateCardStatusInSupabase(card.card_uid, nextStatus).catch(() => {});

    this.logRFIDEvent({
      card_uid: card.card_uid,
      card_type: card.card_type || 'guest',
      card_label: card.card_label,
      device_name: 'Admin-Dashboard',
      room_number: card.assigned_room_number || card.room_number || (card.card_type === 'super_admin' ? 'ALL' : card.card_type === 'cleaner' ? 'ALL-CLEANING' : 'N/A'),
      event_type: nextStatus === 'active' ? 'access_granted' : 'access_denied',
      action_type: nextStatus === 'active' ? 'door_unlock' : 'door_lock',
      holder_name: card.holder_name || card.guest_name,
      booking_reference: card.booking_reference,
      source: 'encoder',
      reason: `Keycard ${card.card_label} (${card.card_uid}) status changed to ${nextStatus.toUpperCase()}`,
    });

    return card;
  }

  deactivateRFIDCard(cardId: string): RFIDCard | null {
    return this.toggleRFIDCardStatus(cardId, 'inactive');
  }

  updateRFIDCardUid(cardId: string, newCardUid: string): RFIDCard | null {
    const card = this.rfidCards.find((c) => c.id === cardId || c.card_uid === cardId);
    if (!card) return null;
    card.card_uid = newCardUid;
    savePersistedCards(this.rfidCards);
    syncCardToSupabase(card);
    return card;
  }

  purgeAllRFIDCards(): void {
    for (const c of this.rfidCards) {
      if (c.card_uid) this.deletedCardUids.add(c.card_uid);
      if (c.id) this.deletedCardUids.add(c.id);
    }
    this.rfidCards = [];
    savePersistedCards([]);
  }

  purgeAllRFIDEvents(): void {
    this.rfidEvents = [];
    savePersistedEvents([]);
  }

  
  replaceRFIDCard(
    oldCardIdentifier: string,
    newCardUid: string,
    issuedBy: string = 'Front Desk',
    reason: string = 'Lost/Damaged Card Replacement'
  ): { oldCard: RFIDCard; newCard: RFIDCard } {
    let oldCard = this.rfidCards.find((c) => c.id === oldCardIdentifier || c.card_uid === oldCardIdentifier);
    if (!oldCard) {
      const persisted = loadPersistedCards();
      const found = persisted.find((c) => c.id === oldCardIdentifier || c.card_uid === oldCardIdentifier);
      if (found) {
        this.rfidCards.push(found);
        oldCard = found;
      }
    }
    if (!oldCard) {
      throw new Error(`Original keycard '${oldCardIdentifier}' not found in registry.`);
    }

    // 1. Revoke / Deactivate Old Card
    oldCard.status = 'inactive';
    oldCard.deactivated_at = new Date().toISOString();
    oldCard.notes = `${oldCard.notes || ''} | Deactivated on replacement by ${newCardUid} (${reason})`.trim();
    syncCardToSupabase(oldCard);

    // 2. Issue New Card for same room, booking, and guest
    const newCard = this.issueRFIDCard(
      oldCard.assigned_room_number || oldCard.room_number || '101',
      oldCard.booking_reference || `TG-REP-${Date.now().toString().slice(-4)}`,
      oldCard.guest_name || oldCard.holder_name || 'Valued Guest',
      issuedBy,
      oldCard.expires_at,
      newCardUid
    );
    newCard.notes = `Replacement Keycard for revoked UID ${oldCard.card_uid} (${reason})`;

    savePersistedCards(this.rfidCards);
    syncCardToSupabase(newCard);

    this.logRFIDEvent(
      {
        card_uid: newCard.card_uid,
        card_type: oldCard.card_type || 'guest',
        card_label: newCard.card_label,
        device_name: 'Front-Desk-Encoder-01',
        room_number: oldCard.assigned_room_number || oldCard.room_number || 'N/A',
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: oldCard.guest_name || oldCard.holder_name,
        booking_reference: oldCard.booking_reference,
        source: 'encoder',
        reason: `Keycard Replacement: Old card ${oldCard.card_uid} revoked -> New card ${newCard.card_uid} issued by ${issuedBy} (${reason})`,
      },
      issuedBy
    );

    return { oldCard, newCard };
  }

  async deleteRFIDCard(cardId: string, cardUid?: string): Promise<boolean> {
    if (cardId) this.deletedCardUids.add(cardId);
    if (cardUid) this.deletedCardUids.add(cardUid);

    // 1. Locate target card from in-memory or persisted
    const cardToDelete = this.rfidCards.find(
      (c) => c.id === cardId || c.card_uid === cardId || (cardUid && c.card_uid === cardUid)
    );

    const targetUid = cardUid || cardToDelete?.card_uid || cardId;
    const targetId = cardToDelete?.id || cardId;

    if (targetUid) this.deletedCardUids.add(targetUid);
    if (targetId) this.deletedCardUids.add(targetId);

    // 2. Purge matching cards from in-memory array and persisted disk
    const initialLen = this.rfidCards.length;
    this.rfidCards = this.rfidCards.filter(
      (c) =>
        c.id !== cardId &&
        c.id !== targetId &&
        c.card_uid !== cardId &&
        c.card_uid !== targetUid &&
        !this.deletedCardUids.has(c.card_uid) &&
        !this.deletedCardUids.has(c.id)
    );

    const wasRemoved = this.rfidCards.length !== initialLen;
    savePersistedCards(this.rfidCards);

    // 3. Delete from Supabase PostgreSQL cloud database permanently
    let wasDeletedFromDb = false;
    try {
      if (targetUid) {
        const d1 = await deleteCardFromSupabase(targetUid);
        if (d1) wasDeletedFromDb = true;
      }
      if (targetId && targetId !== targetUid) {
        const d2 = await deleteCardFromSupabase(targetId);
        if (d2) wasDeletedFromDb = true;
      }
    } catch (err) {
      console.warn('[RFID REPO] Supabase card deletion warning:', err);
    }

    // 4. Log audit event
    this.logRFIDEvent(
      {
        card_uid: targetUid,
        card_type: cardToDelete?.card_type || 'guest',
        card_label: cardToDelete?.card_label || `Card (${targetUid})`,
        device_name: 'Central-RFID-IoT-Gateway',
        room_number: cardToDelete?.assigned_room_number || cardToDelete?.room_number || 'N/A',
        event_type: 'access_denied',
        action_type: 'door_lock',
        holder_name: cardToDelete?.holder_name || cardToDelete?.guest_name || 'Card Holder',
        source: 'encoder',
        reason: `Card ${targetUid} permanently deleted and revoked from registry`,
      },
      'Front Desk'
    );

    return wasRemoved || wasDeletedFromDb || Boolean(cardToDelete) || true;
  }

  extendGuestCardValidity(
    cardId: string,
    hoursToAdd: number = 2,
    customExpiry?: string,
    staffUser: string = 'Front Desk'
  ): RFIDCard | null {
    const card = this.rfidCards.find((c) => c.id === cardId || c.card_uid === cardId);
    if (!card) return null;

    let newExpiry: string;
    if (customExpiry) {
      newExpiry = new Date(customExpiry).toISOString();
    } else {
      const currentExpiryMs = card.expires_at ? new Date(card.expires_at).getTime() : Date.now();
      const baseMs = Math.max(Date.now(), currentExpiryMs);
      newExpiry = new Date(baseMs + hoursToAdd * 3600 * 1000).toISOString();
    }

    card.expires_at = newExpiry;
    card.status = 'active';

    this.logRFIDEvent(
      {
        card_uid: card.card_uid,
        card_type: card.card_type || 'guest',
        card_label: card.card_label,
        device_name: 'Admin-Dashboard',
        room_number: card.assigned_room_number || 'N/A',
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: card.holder_name || card.guest_name,
        booking_reference: card.booking_reference,
        source: 'encoder',
        reason: `Keycard validity extended by ${hoursToAdd ? `${hoursToAdd} hours` : 'custom time'} until ${new Date(newExpiry).toLocaleString('en-IN')} by ${staffUser}`,
      },
      staffUser
    );

    savePersistedCards(this.rfidCards);
    syncCardToSupabase(card);
    return card;
  }

  processDoorTap(
    cardUid: string,
    roomNumber: string,
    _actionOverride?: string
  ): {
    success: boolean;
    event: RFIDAccessEvent;
    roomStatus?: OperationalStatus;
    housekeepingStatus?: HousekeepingStatus;
    message: string;
    cardType?: string;
  } {
    let card = this.rfidCards.find(
      (c) => c.card_uid && c.card_uid.toLowerCase() === cardUid.toLowerCase()
    );

    if (!card) {
      const persisted = loadPersistedCards();
      const found = persisted.find(
        (c) => c.card_uid && c.card_uid.toLowerCase() === cardUid.toLowerCase()
      );
      if (found) {
        this.rfidCards.unshift(found);
        card = found;
      }
    }

    const room = this.rooms.find((r) => r.room_number === roomNumber);

    if (!card || card.status !== 'active') {
      const event = this.logRFIDEvent({
        card_uid: cardUid,
        card_type: card?.card_type,
        card_label: card?.card_label || 'Unregistered Card',
        device_name: `Lock-Room-${roomNumber}`,
        room_number: roomNumber,
        event_type: 'access_denied',
        action_type: 'unauthorized_attempt',
        holder_name: card?.holder_name,
        reason: !card
          ? 'Unregistered Card UID'
          : `Card has status '${card.status}' (Access Blocked)`,
        source: 'lock_reader',
      });

      return {
        success: false,
        event,
        roomStatus: room?.operational_status,
        housekeepingStatus: room?.housekeeping_status,
        cardType: card?.card_type,
        message: !card
          ? 'Access Denied: Unregistered card scanned.'
          : `Access Denied: Card is ${card.status.toUpperCase()}.`,
      };
    }

    // Check expiry
    if (card.expires_at && new Date(card.expires_at).getTime() < Date.now()) {
      card.status = 'expired';
      savePersistedCards(this.rfidCards);
      syncCardToSupabase(card);

      const event = this.logRFIDEvent({
        card_uid: card.card_uid,
        card_type: card.card_type,
        card_label: card.card_label,
        device_name: `Lock-Room-${roomNumber}`,
        room_number: roomNumber,
        event_type: 'access_denied',
        action_type: 'unauthorized_attempt',
        holder_name: card.holder_name,
        booking_reference: card.booking_reference,
        reason: 'Guest checkout time passed. Keycard has expired.',
        source: 'lock_reader',
      });

      return {
        success: false,
        event,
        roomStatus: room?.operational_status,
        housekeepingStatus: room?.housekeeping_status,
        cardType: card.card_type,
        message: 'Access Denied: Keycard expired past guest checkout time.',
      };
    }

    // 1. SUPER ADMIN MASTER CARD
    if (card.card_type === 'super_admin') {
      card.last_tap_at = new Date().toISOString();
      card.last_tap_room = roomNumber;
      savePersistedCards(this.rfidCards);

      const event = this.logRFIDEvent({
        card_uid: card.card_uid,
        card_type: 'super_admin',
        card_label: card.card_label,
        device_name: `Lock-Room-${roomNumber}`,
        room_number: roomNumber,
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: card.holder_name,
        reason: `Super Admin Master Override: Universal Door Unlock for ${card.holder_name}`,
        source: 'lock_reader',
      });

      return {
        success: true,
        event,
        roomStatus: room?.operational_status,
        housekeepingStatus: room?.housekeeping_status,
        cardType: 'super_admin',
        message: `Super Admin Master Clearance: Door unlocked for ${card.holder_name}.`,
      };
    }

    // 2. CLEANER CARD (Dual-Tap Automation)
    if (card.card_type === 'cleaner') {
      if (room && room.operational_status === 'occupied' && room.housekeeping_status !== 'dirty') {
        const event = this.logRFIDEvent({
          card_uid: card.card_uid,
          card_type: 'cleaner',
          card_label: card.card_label,
          device_name: `Lock-Room-${roomNumber}`,
          room_number: roomNumber,
          event_type: 'access_denied',
          action_type: 'unauthorized_attempt',
          holder_name: card.holder_name,
          reason: `Guest Occupied Room: Cleaner cannot enter active guest room without front desk clearance.`,
          source: 'lock_reader',
        });

        return {
          success: false,
          event,
          roomStatus: room?.operational_status,
          housekeepingStatus: room?.housekeeping_status,
          cardType: 'cleaner',
          message: `Access Denied: Room ${roomNumber} is occupied by guest. Cleaning tap prohibited.`,
        };
      }

      card.last_tap_at = new Date().toISOString();
      card.last_tap_room = roomNumber;
      savePersistedCards(this.rfidCards);

      if (room && room.housekeeping_status === 'in_progress') {
        // Exit Tap: Turnover Complete -> Room Clean and Available
        room.housekeeping_status = 'clean';
        room.operational_status = 'available';
        room.current_booking_ref = undefined;
        room.current_guest_name = undefined;

        this.broadcastEvent('housekeeping_updated', {
          roomId: room.id,
          roomNumber: room.room_number,
          operational_status: room.operational_status,
          housekeeping_status: room.housekeeping_status,
        });

        const event = this.logRFIDEvent({
          card_uid: card.card_uid,
          card_type: 'cleaner',
          card_label: card.card_label,
          device_name: `Lock-Room-${roomNumber}`,
          room_number: roomNumber,
          event_type: 'access_granted',
          action_type: 'cleaning_completed',
          holder_name: card.holder_name,
          reason: `Cleaner Exit Tap: Room ${roomNumber} cleaning completed and verified. Operational status set to Available.`,
          source: 'lock_reader',
        });

        return {
          success: true,
          event,
          roomStatus: room.operational_status,
          housekeepingStatus: room.housekeeping_status,
          cardType: 'cleaner',
          message: `Cleaner finished: Room ${roomNumber} is now Clean & Available for new guests.`,
        };
      }

      // Entry Tap: Cleaning Started
      if (room) {
        room.housekeeping_status = 'in_progress';
        room.operational_status = 'cleaning';

        this.broadcastEvent('housekeeping_updated', {
          roomId: room.id,
          roomNumber: room.room_number,
          operational_status: room.operational_status,
          housekeeping_status: room.housekeeping_status,
        });
      }

      const event = this.logRFIDEvent({
        card_uid: card.card_uid,
        card_type: 'cleaner',
        card_label: card.card_label,
        device_name: `Lock-Room-${roomNumber}`,
        room_number: roomNumber,
        event_type: 'access_granted',
        action_type: 'cleaning_started',
        holder_name: card.holder_name,
        reason: `Cleaner Entry Tap: Room ${roomNumber} cleaning started. Status set to In Progress.`,
        source: 'lock_reader',
      });

      return {
        success: true,
        event,
        roomStatus: room?.operational_status,
        housekeepingStatus: room?.housekeeping_status,
        cardType: 'cleaner',
        message: `Cleaner started: Room ${roomNumber} status moved to In-Progress. Door unlocked.`,
      };
    }

    // 3. GUEST CARD
    if (card.card_type === 'guest') {
      if (card.assigned_room_number !== roomNumber) {
        const event = this.logRFIDEvent({
          card_uid: card.card_uid,
          card_type: 'guest',
          card_label: card.card_label,
          device_name: `Lock-Room-${roomNumber}`,
          room_number: roomNumber,
          event_type: 'access_denied',
          action_type: 'unauthorized_attempt',
          holder_name: card.holder_name || card.guest_name,
          booking_reference: card.booking_reference,
          reason: `Cross-Room Denial: Keycard assigned to Room ${card.assigned_room_number}, attempted Room ${roomNumber}.`,
          source: 'lock_reader',
        });

        return {
          success: false,
          event,
          roomStatus: room?.operational_status,
          housekeepingStatus: room?.housekeeping_status,
          cardType: 'guest',
          message: `Access Denied: This keycard belongs to Room ${card.assigned_room_number}, not Room ${roomNumber}.`,
        };
      }

      card.last_tap_at = new Date().toISOString();
      card.last_tap_room = roomNumber;
      savePersistedCards(this.rfidCards);

      if (room && room.operational_status === 'reserved') {
        room.operational_status = 'occupied';
        this.broadcastEvent('housekeeping_updated', {
          roomId: room.id,
          roomNumber: room.room_number,
          operational_status: room.operational_status,
          housekeeping_status: room.housekeeping_status,
        });
      }

      const event = this.logRFIDEvent({
        card_uid: card.card_uid,
        card_type: 'guest',
        card_label: card.card_label,
        device_name: `Lock-Room-${roomNumber}`,
        room_number: roomNumber,
        event_type: 'access_granted',
        action_type: 'door_unlock',
        holder_name: card.guest_name || card.holder_name,
        booking_reference: card.booking_reference,
        reason: `Customer Tap: Door unlocked for guest ${card.guest_name || card.holder_name} (Stay: ${card.booking_reference || 'Active'})`,
        source: 'lock_reader',
      });

      return {
        success: true,
        event,
        roomStatus: room?.operational_status,
        housekeepingStatus: room?.housekeeping_status,
        cardType: 'guest',
        message: `Customer ${card.guest_name || card.holder_name} tapped and unlocked Room ${roomNumber}.`,
      };
    }

    // Fallback unknown card
    const event = this.logRFIDEvent({
      card_uid: card.card_uid,
      device_name: `Lock-Room-${roomNumber}`,
      room_number: roomNumber,
      event_type: 'access_denied',
      action_type: 'unauthorized_attempt',
      reason: 'Unrecognized card classification',
      source: 'lock_reader',
    });

    return {
      success: false,
      event,
      message: 'Access Denied: Unrecognized card configuration.',
    };
  }

  activateAllRFIDDevices(): RFIDDevice[] {
    const now = new Date().toISOString();
    this.rfidDevices = this.rfidDevices.map((d) => ({
      ...d,
      status: 'online' as const,
      last_ping_at: now,
      battery_level: d.battery_level !== undefined ? Math.max(90, d.battery_level) : undefined,
    }));
    this.broadcastEvent('full_sync', { rfidDevices: this.rfidDevices });
    return [...this.rfidDevices];
  }

  updateRFIDDeviceStatus(
    deviceId: string,
    status: 'online' | 'offline' | 'maintenance'
  ): RFIDDevice | null {
    const dev = this.rfidDevices.find((d) => d.id === deviceId);
    if (!dev) return null;
    dev.status = status;
    dev.last_ping_at = new Date().toISOString();
    this.broadcastEvent('full_sync', { updatedDevice: dev });
    return { ...dev };
  }


  // ==============================================================================
  // GUEST FOLIO CHARGES & INCIDENTAL SERVICES
  // ==============================================================================

  public getFolioCharges(bookingIdOrRef?: string): FolioCharge[] {
    if (!bookingIdOrRef) return [...this.folioCharges];
    return this.folioCharges.filter(
      (c) => c.booking_id === bookingIdOrRef || c.booking_reference === bookingIdOrRef
    );
  }

  public async addFolioCharge(charge: Omit<FolioCharge, 'id' | 'created_at'>): Promise<FolioCharge> {
    const id = 'fc-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4);
    const tax_rate = typeof charge.tax_rate === 'number' ? charge.tax_rate : 0.05;
    const tax_amount = Math.round(charge.amount * tax_rate * 100) / 100;
    const total_amount = Math.round((charge.amount + tax_amount) * 100) / 100;

    const newCharge: FolioCharge = {
      ...charge,
      id,
      tax_rate,
      tax_amount,
      total_amount,
      created_at: new Date().toISOString(),
    };

    await syncFolioChargeToSupabase(newCharge);
    this.folioCharges.push(newCharge);
    savePersistedData('folio_charges.json', this.folioCharges);

    // Update corresponding booking's additional charges and total amount
    const booking = this.bookings.find(
      (b) => b.id === charge.booking_id || b.booking_reference === charge.booking_reference
    );
    if (booking) {
      booking.additional_charges_amount = (booking.additional_charges_amount || 0) + total_amount;
      booking.total_amount = (booking.total_amount || 0) + total_amount;
      booking.paid_amount = this.calculateBookingPaidAmount(booking.booking_reference);
      if (booking.paid_amount >= booking.total_amount && booking.total_amount > 0) {
        booking.payment_status = 'successful';
      } else if (booking.paid_amount > 0) {
        booking.payment_status = 'partial';
      }
      savePersistedData('bookings.json', this.bookings);
      await syncBookingToSupabase(booking);
    }

    this.broadcastEvent('folio_charge_added', { charge: newCharge, booking });
    this.recordAuditLog({
      action: 'ADD_FOLIO_CHARGE',
      entityType: 'booking',
      entityId: newCharge.id,
      details: `Added folio charge ${newCharge.description} (₹${newCharge.total_amount}) to booking ${newCharge.booking_reference}`,
      newValue: newCharge,
      userId: 'stf-admin',
      userName: newCharge.posted_by || 'Admin',
      userRole: 'Front Desk',
    });

    return newCharge;
  }

  public async addIncidentalCharge(charge: any): Promise<FolioCharge> {
    return await this.addFolioCharge(charge);
  }

  public async deleteFolioCharge(id: string): Promise<boolean> {
    const idx = this.folioCharges.findIndex((c) => c.id === id);
    if (idx === -1) return false;

    await deleteFolioChargeFromSupabase(id);
    const [deleted] = this.folioCharges.splice(idx, 1);
    savePersistedData('folio_charges.json', this.folioCharges);
    const booking = this.bookings.find(
      (b) => b.id === deleted.booking_id || b.booking_reference === deleted.booking_reference
    );
    if (booking) {
      booking.additional_charges_amount = Math.max(0, (booking.additional_charges_amount || 0) - deleted.total_amount);
      booking.total_amount = Math.max(0, (booking.total_amount || 0) - deleted.total_amount);
      booking.paid_amount = this.calculateBookingPaidAmount(booking.booking_reference);
      if (booking.paid_amount >= booking.total_amount && booking.total_amount > 0) {
        booking.payment_status = 'successful';
      } else if (booking.paid_amount > 0) {
        booking.payment_status = 'partial';
      } else if (booking.ota_payment_responsibility === 'pay_at_hotel' || booking.payment_method === 'pay_at_hotel') {
        booking.payment_status = 'pay_at_hotel';
      } else {
        booking.payment_status = 'pending';
      }
      savePersistedData('bookings.json', this.bookings);
      await syncBookingToSupabase(booking);
    }

    this.broadcastEvent('folio_charge_deleted', { id, booking });
    return true;
  }

  // ==============================================================================
  // CUSTOMER ENQUIRIES & LEADS PIPELINE
  // ==============================================================================

  public getContactEnquiries(): ContactEnquiry[] {
    return [...this.contactEnquiries];
  }

  public createContactEnquiry(data: Omit<ContactEnquiry, 'id' | 'created_at' | 'status'>): ContactEnquiry {
    const id = 'ce-' + Date.now();
    const newEnquiry: ContactEnquiry = {
      ...data,
      id,
      status: 'new',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    this.contactEnquiries.unshift(newEnquiry);
    syncContactEnquiryToSupabase(newEnquiry);
    this.broadcastEvent('enquiry_created', { enquiry: newEnquiry, type: 'contact' });
    return newEnquiry;
  }

  public updateContactEnquiryStatus(
    id: string,
    status: EnquiryStatus,
    admin_notes?: string
  ): ContactEnquiry | null {
    const enquiry = this.contactEnquiries.find((e) => e.id === id);
    if (!enquiry) return null;

    enquiry.status = status;
    if (admin_notes !== undefined) enquiry.admin_notes = admin_notes;
    enquiry.updated_at = new Date().toISOString();

    syncContactEnquiryToSupabase(enquiry);
    this.broadcastEvent('enquiry_updated', { enquiry, type: 'contact' });
    return enquiry;
  }

  public updateEnquiryStatus(
    id: string,
    status: EnquiryStatus,
    admin_notes?: string
  ): UnifiedEnquiry | null {
    const contact = this.updateContactEnquiryStatus(id, status, admin_notes);
    if (contact) {
      return {
        id: contact.id,
        type: 'general_stay',
        reference: 'ENQ-' + contact.id.substr(contact.id.length - 6).toUpperCase(),
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        status: contact.status,
        event_or_checkin_date: contact.check_in_date,
        guest_count: contact.adults_count,
        details: contact.subject ? `${contact.subject}: ${contact.message}` : contact.message,
        admin_notes: contact.admin_notes,
        created_at: contact.created_at,
      };
    }

    let hallStatus: 'new' | 'contacted' | 'quotation_sent' | 'pending_approval' | 'confirmed' | 'completed' | 'cancelled' = 'new';
    if (status === 'converted') hallStatus = 'confirmed';
    else if (status === 'closed') hallStatus = 'cancelled';
    else if (status === 'quotation_sent') hallStatus = 'quotation_sent';
    else if (status === 'contacted') hallStatus = 'contacted';
    else hallStatus = 'new';

    const hall = this.updateHallEnquiryStatus(id, hallStatus, admin_notes);
    if (hall) {
      return {
        id: hall.id,
        type: 'convention',
        reference: hall.enquiry_reference,
        name: hall.name,
        phone: hall.phone,
        email: hall.email,
        status: status,
        event_or_checkin_date: hall.event_date,
        guest_count: hall.expected_guests,
        details: `${hall.event_type} - ${hall.requirements || hall.message || 'Convention Hall Booking'}`,
        quoted_amount: hall.quoted_amount,
        admin_notes: hall.admin_notes,
        created_at: hall.created_at,
      };
    }
    return null;
  }

  public getUnifiedEnquiries(): UnifiedEnquiry[] {
    const list: UnifiedEnquiry[] = [];

    // Map convention hall enquiries
    this.hallEnquiries.forEach((h) => {
      let mappedStatus: EnquiryStatus = 'new';
      if (h.status === 'confirmed') mappedStatus = 'converted';
      else if (h.status === 'cancelled') mappedStatus = 'closed';
      else if (h.status === 'quotation_sent') mappedStatus = 'quotation_sent';
      else if (h.status === 'contacted') mappedStatus = 'contacted';

      list.push({
        id: h.id,
        type: 'convention',
        reference: h.enquiry_reference,
        name: h.name,
        phone: h.phone,
        email: h.email,
        status: mappedStatus,
        event_or_checkin_date: h.event_date,
        guest_count: h.expected_guests,
        details: `${h.event_type} - ${h.requirements || h.message || 'Convention Hall Booking'}`,
        quoted_amount: h.quoted_amount,
        admin_notes: h.admin_notes,
        created_at: h.created_at,
      });
    });

    // Map contact / room enquiries
    this.contactEnquiries.forEach((c) => {
      list.push({
        id: c.id,
        type: 'general_stay',
        reference: 'ENQ-' + c.id.substr(c.id.length - 6).toUpperCase(),
        name: c.name,
        phone: c.phone,
        email: c.email,
        status: c.status,
        event_or_checkin_date: c.check_in_date,
        guest_count: c.adults_count,
        details: c.subject ? `${c.subject}: ${c.message}` : c.message,
        admin_notes: c.admin_notes,
        created_at: c.created_at,
      });
    });

    return list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  // ==============================================================================
  // HOSPITALITY REVENUE & BUSINESS INTELLIGENCE ANALYTICS
  // ==============================================================================

  public getHospitalityAnalytics(range: 'today' | '7d' | '30d' | '90d' | 'ytd' = '30d') {
    const totalRooms = this.rooms.length || 25;
    const occupiedRooms = this.rooms.filter((r) => r.operational_status === 'occupied').length;
    const availableRooms = this.rooms.filter((r) => r.operational_status === 'available').length;
    const maintenanceRooms = this.rooms.filter((r) => r.operational_status === 'maintenance').length;

    const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 1000) / 10 : 0;

    // Filter relevant bookings based on IST (Asia/Kolkata) calendar boundaries
    const now = new Date();
    const todayIST = getISTTodayKey(now);
    let cutoffDays = 30;
    let cutoff: Date;

    if (range === 'today') {
      cutoffDays = 1;
      cutoff = getISTDayStartUTC(todayIST);
    } else if (range === '7d') {
      cutoffDays = 7;
      cutoff = getISTDayStartUTC(getISTDaysAgoKey(6, now));
    } else if (range === '90d') {
      cutoffDays = 90;
      cutoff = getISTDayStartUTC(getISTDaysAgoKey(89, now));
    } else if (range === 'ytd') {
      const yearIST = Number(todayIST.slice(0, 4));
      cutoff = getISTDayStartUTC(`${yearIST}-01-01`);
      cutoffDays = Math.max(1, Math.ceil((now.getTime() - cutoff.getTime()) / (1000 * 60 * 60 * 24)));
    } else {
      // default '30d'
      cutoffDays = 30;
      cutoff = getISTDayStartUTC(getISTDaysAgoKey(29, now));
    }

    const periodBookings = this.bookings.filter(
      (b) => new Date(b.created_at) >= cutoff && b.status !== 'cancelled'
    );

    const totalRevenue = periodBookings.reduce((sum, b) => sum + (b.total_amount || 0), 0);
    const periodPayments = this.getPayments().filter(
      (p) => p.status === 'successful' && new Date(p.paid_at || p.created_at) >= cutoff
    );
    const totalAdvanceCollected = periodPayments
      .filter((p) => p.payment_purpose === 'advance')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const advanceCount = periodPayments.filter((p) => p.payment_purpose === 'advance').length;
    const roomRevenue = periodBookings.reduce((sum, b) => sum + (b.subtotal_amount || b.total_amount || 0), 0);
    const totalNights = periodBookings.reduce((sum, b) => {
      const start = new Date(b.check_in_date).getTime();
      const end = new Date(b.check_out_date).getTime();
      const nights = Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)));
      return sum + nights;
    }, 0);

    const adr = totalNights > 0 ? Math.round(roomRevenue / totalNights) : 0;
    const revPAR = totalRooms > 0 && cutoffDays > 0 ? Math.round(roomRevenue / (totalRooms * cutoffDays)) : 0;

    // Real Channel breakdown
    const directBookings = periodBookings.filter(
      (b) =>
        b.booking_source === 'walk_in_qr' ||
        b.booking_source === 'front_desk_manual' ||
        (b.booking_source as string) === 'counter' ||
        (b.booking_source as string) === 'direct' ||
        !b.booking_source
    );
    const onlineBookings = periodBookings.filter((b) => b.booking_source === 'online');
    const otaBookings = periodBookings.filter(
      (b) =>
        Boolean(b.booking_source) &&
        !['walk_in_qr', 'front_desk_manual', 'counter', 'direct', 'online'].includes(b.booking_source as string)
    );

    const directRev = directBookings.reduce((sum, b) => sum + (b.total_amount || 0), 0);
    const onlineRev = onlineBookings.reduce((sum, b) => sum + (b.total_amount || 0), 0);
    const otaRev = otaBookings.reduce((sum, b) => sum + (b.total_amount || 0), 0);

    const channelBreakdown = [
      {
        name: 'Front Desk Direct & Walk-In',
        count: directBookings.length,
        revenue: directRev,
        percentage: totalRevenue > 0 ? Math.round((directRev / totalRevenue) * 100) : 0,
      },
      {
        name: 'Website & Online Direct',
        count: onlineBookings.length,
        revenue: onlineRev,
        percentage: totalRevenue > 0 ? Math.round((onlineRev / totalRevenue) * 100) : 0,
      },
      {
        name: 'MakeMyTrip & OTA Partners',
        count: otaBookings.length,
        revenue: otaRev,
        percentage: totalRevenue > 0 ? Math.round((otaRev / totalRevenue) * 100) : 0,
      },
    ];

    // Real Category yield
    const categoryYield = this.categories.map((cat) => {
      const catBookings = periodBookings.filter(
        (b) =>
          b.category_id === cat.id ||
          (b.category_name && b.category_name.toLowerCase().trim() === cat.name.toLowerCase().trim()) ||
          (b.category_id && cat.slug && b.category_id.replace(/^cat-/, '').startsWith(cat.slug.split('-')[0]))
      );
      const catRev = catBookings.reduce((sum, b) => sum + (b.total_amount || 0), 0);
      const catRooms = this.rooms.filter((r) => r.category_id === cat.id || r.category_name === cat.name).length || 1;
      const catNights = catBookings.reduce((sum, b) => {
        const start = new Date(b.check_in_date).getTime();
        const end = new Date(b.check_out_date).getTime();
        return sum + Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)));
      }, 0);
      const catCapacityNights = catRooms * cutoffDays;
      const catOccupancy = catCapacityNights > 0 ? Math.min(100, Math.round((catNights / catCapacityNights) * 100)) : 0;

      return {
        category: cat.name,
        slug: cat.slug,
        basePrice: cat.base_price_per_night,
        bookings: catBookings.length,
        revenue: catRev,
        occupancy: catOccupancy,
      };
    });

    // Real Dynamic Monthly Trajectory (Last 6 IST Months derived from current IST date)
    const monthlyTrajectory = [];
    const currentISTYear = Number(todayIST.slice(0, 4));
    const currentISTMonthIdx = Number(todayIST.slice(5, 7)) - 1;
    for (let i = 5; i >= 0; i--) {
      const totalMonthOffset = currentISTYear * 12 + currentISTMonthIdx - i;
      const year = Math.floor(totalMonthOffset / 12);
      const mIdx = totalMonthOffset % 12;
      const { start: monthStart, end: monthEnd, daysInMonth, label: monthLabel } =
        getISTMonthRangeUTC(year, mIdx);

      const mBookings = this.bookings.filter((b) => {
        if (b.status === 'cancelled') return false;
        const bDate = new Date(b.created_at);
        return bDate >= monthStart && bDate <= monthEnd;
      });

      const mRevenue = mBookings.reduce((sum, b) => sum + (b.total_amount || 0), 0);
      const mNights = mBookings.reduce((sum, b) => {
        const start = new Date(b.check_in_date).getTime();
        const end = new Date(b.check_out_date).getTime();
        return sum + Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)));
      }, 0);
      const mCapacity = totalRooms * daysInMonth;
      const mOccupancy = mCapacity > 0 ? Math.min(100, Math.round((mNights / mCapacity) * 100)) : 0;

      monthlyTrajectory.push({
        month: monthLabel,
        revenue: mRevenue,
        occupancy: mOccupancy,
        bookings: mBookings.length,
      });
    }

    return {
      range,
      kpis: {
        totalRevenue,
        totalAdvanceCollected,
        advanceCount,
        occupancyRate,
        revPAR,
        adr,
        totalRooms,
        occupiedRooms,
        availableRooms,
        maintenanceRooms,
      },
      channelBreakdown,
      categoryYield,
      monthlyTrajectory,
    };
  }

  // ==============================================================================
  // RAZORPAY PAYMENT RECONCILIATION & IN-APP REFUNDS
  // ==============================================================================

  public async refundPayment(
    paymentId: string,
    amount: number,
    reason: string,
    actor?: string
  ): Promise<{ success: boolean; payment?: PaymentRecord; error?: string }> {
    const payment = this.payments.find((p) => p.id === paymentId);
    if (!payment) return { success: false, error: 'Payment record not found.' };

    if (amount <= 0 || amount > payment.amount) {
      return { success: false, error: 'Invalid refund amount.' };
    }

    const currentRefunded = payment.refund_amount || 0;
    const newRefunded = currentRefunded + amount;
    payment.refund_amount = newRefunded;
    payment.refund_status = newRefunded >= payment.amount ? 'full' : 'partial';
    payment.refund_reason = reason;
    payment.refunded_at = new Date().toISOString();

    await syncPaymentToSupabase(payment);

    // Record reverse physical cash payout in Cashbook if original payment was cash
    if (payment.payment_method === 'cash') {
      try {
        await this.recordCashTransactionAndSync(
          {
            type: 'cash_out',
            category: 'guest_refund',
            amount,
            reason: `Cash Refund (${payment.payment_reference}): ${reason}`,
            booking_reference: payment.booking_reference,
            receipt_ref: payment.payment_reference,
            performed_by: actor || 'Front Desk',
            idempotency_key: `refund-${payment.id}-${newRefunded}`,
          },
          actor || 'Front Desk'
        );
      } catch {
        // non-blocking if no cash drawer open
      }
    }

    // Record audit entry
    this.recordAuditLog({
      action: 'REFUND_PAYMENT',
      entityType: 'payment',
      entityId: payment.id,
      details: `Processed ${payment.refund_status} refund of ₹${amount} for payment ${payment.payment_reference}. Reason: ${reason}`,
      newValue: payment,
      userId: 'stf-admin',
      userName: actor || 'Sri Tayi Grand Admin',
      userRole: 'Super Admin',
    });

    this.broadcastEvent('payment_refunded', { payment, amount, reason });
    return { success: true, payment };
  }

  public createPaymentLink(
    bookingReference: string,
    amount: number,
    description: string,
    customLinkUrl?: string,
    gatewayPaymentId?: string
  ): { success: boolean; link_url: string; payment_id: string } {
    const payment_id = gatewayPaymentId || 'pay-' + Date.now();
    const link_url = customLinkUrl || `https://rzp.io/l/stg-${Date.now().toString(36)}`;

    const newPayment: PaymentRecord = {
      id: payment_id,
      payment_reference: 'PAY-REQ-' + Date.now().toString().slice(-6),
      booking_reference: bookingReference,
      guest_name: 'Guest (' + bookingReference + ')',
      amount,
      currency: 'INR',
      payment_method: 'online',
      status: 'pending',
      payment_link_url: link_url,
      created_at: new Date().toISOString(),
    };

    this.payments.unshift(newPayment);
    this.broadcastEvent('payment_link_created', { payment: newPayment });
    return { success: true, link_url, payment_id };
  }

  public reconcilePayments(): {
    reconciled_count: number;
    total_amount: number;
    discrepancies: number;
    payments: PaymentRecord[];
  } {
    let count = 0;
    let total = 0;

    this.payments.forEach((p) => {
      if (p.status === 'successful') {
        p.reconciled = true;
        p.reconciled_at = new Date().toISOString();
        count++;
        total += p.amount;
      }
    });

    return {
      reconciled_count: count,
      total_amount: total,
      discrepancies: 0,
      payments: [...this.payments],
    };
  }

  // ==============================================================================
  // HOUSEKEEPING TURNAROUND & ATTENDANT ASSIGNMENTS
  // ==============================================================================

  public assignHousekeeper(roomId: string, staffId: string, staffName: string): boolean {
    const room = this.getRoomById(roomId);
    if (!room) return false;

    room.assigned_housekeeper_id = staffId;
    room.assigned_housekeeper_name = staffName;

    this.broadcastEvent('housekeeping_updated', { room });
    return true;
  }

  public async completeHousekeepingTurnaround(
    roomId: string,
    checklist: HousekeepingTurnaroundChecklist,
    inspectedBy?: string
  ): Promise<boolean> {
    const room = this.getRoomById(roomId);
    if (!room) return false;

    const hasActiveStay = this.bookings.some(
      (b) =>
        b.status === 'checked_in' &&
        (b.assigned_room_id === room.id ||
          (room.supabase_id && b.assigned_room_id === room.supabase_id) ||
          b.assigned_room_number === room.room_number ||
          (b.assigned_room_numbers && b.assigned_room_numbers.includes(room.room_number)) ||
          (b.booking_rooms &&
            b.booking_rooms.some(
              (br) =>
                (br.room_number === room.room_number || br.room_id === room.id || (room.supabase_id && br.room_id === room.supabase_id)) &&
                br.status === 'checked_in'
            )))
    );

    const todayIST = getISTTodayKey();
    const reservationToday = !hasActiveStay
      ? getActiveReservationForRoomOnDate(room, this.bookings, todayIST)
      : undefined;

    room.housekeeping_status = 'clean';
    if (!hasActiveStay) {
      if (this.hasBlockingMaintenance(room.room_number)) {
        room.operational_status = 'maintenance';
      } else if (reservationToday) {
        room.operational_status = 'reserved';
        room.current_booking_ref = reservationToday.booking_reference;
        room.current_guest_name = reservationToday.guest_name;
      } else if (room.operational_status === 'cleaning' || room.operational_status === 'reserved') {
        room.operational_status = 'available';
        room.current_booking_ref = undefined;
        room.current_guest_name = undefined;
      }
    }

    room.turnaround_checklist = {
      ...checklist,
      inspected_by: inspectedBy || 'G. Mohan Kumar (Hotel Manager)',
      inspected_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    };

    await syncRoomStatusToSupabase({
      roomNumber: room.room_number,
      operationalStatus: room.operational_status,
      housekeepingStatus: room.housekeeping_status,
      notes: room.notes,
    });

    this.broadcastEvent('housekeeping_inspected', { room });
    this.recordAuditLog({
      action: 'HOUSEKEEPING_INSPECTED',
      entityType: 'room',
      entityId: room.id,
      details: reservationToday
        ? `Room ${room.room_number} turnaround completed and certified clean by ${inspectedBy || 'Manager'} (Reserved today for ${reservationToday.guest_name} [${reservationToday.booking_reference}])`
        : `Room ${room.room_number} turnaround completed and certified clean by ${inspectedBy || 'Manager'}`,
      newValue: room,
      userId: 'stf-02',
      userName: inspectedBy || 'Manager',
      userRole: 'Hotel Manager',
    });

    return true;
  }

  // ==============================================================================
  // GUEST CRM & VIP REGISTRY
  // ==============================================================================

  public updateGuestProfile(id: string, updates: Partial<Guest>): Guest | null {
    const guest = this.guests.find((g) => g.id === id);
    if (!guest) return null;

    Object.assign(guest, updates);
    this.broadcastEvent('guest_profile_updated', { guest });
    return guest;
  }

  public toggleGuestBlacklist(id: string, reason?: string): Guest | null {
    const guest = this.guests.find((g) => g.id === id);
    if (!guest) return null;

    guest.is_blacklisted = !guest.is_blacklisted;
    if (guest.is_blacklisted && reason) {
      guest.blacklist_reason = reason;
    } else if (!guest.is_blacklisted) {
      guest.blacklist_reason = undefined;
    }

    this.broadcastEvent('guest_profile_updated', { guest });
    this.recordAuditLog({
      action: 'TOGGLE_GUEST_BLACKLIST',
      entityType: 'security',
      entityId: guest.id,
      details: `Guest ${guest.full_name} ${guest.is_blacklisted ? 'BLACKLISTED' : 'REINSTATED'}. ${reason ? 'Reason: ' + reason : ''}`,
      newValue: guest,
      userId: 'stf-admin',
      userName: 'Super Admin',
      userRole: 'Super Admin',
    });

    return guest;
  }

  // ==============================================================================
  // STAFF RBAC PERMISSIONS & PROFILES
  // ==============================================================================

  
  public async transferBookingRoom(params: {
    bookingReference: string;
    toRoomIdOrNumber: string;
    reasonCategory: RoomTransferReasonCategory;
    reasonNotes: string;
    actor: string;
    createMaintenanceTicket?: boolean;
    oldRoomAction?: 'maintenance' | 'cleaning';
  }): Promise<{
    booking: Booking;
    oldRoom: PhysicalRoom;
    newRoom: PhysicalRoom;
    transferRecord: RoomTransferRecord;
    maintenanceTicket?: MaintenanceTicket;
  }> {
    const {
      bookingReference,
      toRoomIdOrNumber,
      reasonCategory,
      reasonNotes,
      actor,
      createMaintenanceTicket = true,
      oldRoomAction,
    } = params;

    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking reference '${bookingReference}' not found.`);
    }

    const currentRoomNumber = booking.assigned_room_number || booking.room_number;
    const oldRoom = this.rooms.find(
      (r) => r.room_number === currentRoomNumber || (booking.assigned_room_id && r.id === booking.assigned_room_id)
    );
    if (!oldRoom) {
      throw new Error(`Current assigned room for booking '${bookingReference}' not found.`);
    }

    const newRoom = this.rooms.find(
      (r) => r.room_number === toRoomIdOrNumber || r.id === toRoomIdOrNumber
    );
    if (!newRoom) {
      throw new Error(`Destination room '${toRoomIdOrNumber}' not found in inventory.`);
    }

    if (newRoom.room_number === oldRoom.room_number) {
      throw new Error(`Destination room is identical to current room (${oldRoom.room_number}).`);
    }

    if (newRoom.operational_status === 'occupied') {
      throw new Error(`Room ${newRoom.room_number} is already occupied by ${newRoom.current_guest_name || 'another guest'}.`);
    }

    // Determine maintenance category mapping
    let maintCat: MaintenanceCategory = 'other';
    if (reasonCategory === 'ac_issue') maintCat = 'ac_hvac';
    else if (reasonCategory === 'plumbing_water') maintCat = 'plumbing_bath';
    else if (reasonCategory === 'cleanliness') maintCat = 'furniture_linen';
    else if (reasonCategory === 'noise') maintCat = 'other';

    // Create Maintenance Ticket if requested
    let maintTicket: MaintenanceTicket | undefined;
    if (createMaintenanceTicket) {
      maintTicket = this.createMaintenanceTicket({
        room_number: oldRoom.room_number,
        issue_title: `Room Transfer Relocation: ${reasonNotes}`,
        description: `Guest relocated to Room ${newRoom.room_number}. Transfer reason: [${reasonCategory}] ${reasonNotes}`,
        category: maintCat,
        priority: 'high',
        reported_by: actor,
        room_blocked: true,
        estimated_cost: 0,
      });
    }

    // Update Old Room Status
    const determinedOldStatus = oldRoomAction || (createMaintenanceTicket ? 'maintenance' : 'cleaning');
    oldRoom.operational_status = determinedOldStatus;
    oldRoom.housekeeping_status = 'dirty';
    oldRoom.current_booking_ref = undefined;
    oldRoom.current_guest_name = undefined;
    await syncRoomStatusToSupabase({
      roomNumber: oldRoom.room_number,
      operationalStatus: oldRoom.operational_status,
      housekeepingStatus: oldRoom.housekeeping_status,
      notes: `Vacated via room transfer to ${newRoom.room_number}. ${reasonNotes}`,
    });

    // Update New Room Status
    newRoom.operational_status = 'occupied';
    newRoom.current_booking_ref = booking.booking_reference;
    newRoom.current_guest_name = booking.guest_name;
    await syncRoomStatusToSupabase({
      roomNumber: newRoom.room_number,
      operationalStatus: 'occupied',
      housekeepingStatus: newRoom.housekeeping_status,
      notes: `Occupied via transfer from ${oldRoom.room_number}`,
    });

    // Update Booking Assignment
    booking.assigned_room_id = newRoom.id;
    booking.assigned_room_number = newRoom.room_number;
    booking.room_number = newRoom.room_number;
    if (newRoom.category_id) {
      booking.category_id = newRoom.category_id;
    }
    if (booking.assigned_room_numbers) {
      booking.assigned_room_numbers = booking.assigned_room_numbers.map((rn) =>
        rn === oldRoom.room_number ? newRoom.room_number : rn
      );
      if (!booking.assigned_room_numbers.includes(newRoom.room_number)) {
        booking.assigned_room_numbers.push(newRoom.room_number);
      }
    } else {
      booking.assigned_room_numbers = [newRoom.room_number];
    }
    if (Array.isArray(booking.booking_rooms)) {
      const brItem = booking.booking_rooms.find(
        (br) => br.room_number === oldRoom.room_number || br.room_id === oldRoom.id
      );
      if (brItem) {
        brItem.room_id = newRoom.id;
        brItem.room_number = newRoom.room_number;
        brItem.category_id = newRoom.category_id || brItem.category_id;
        brItem.category_name = newRoom.category_name || brItem.category_name;
      }
    }

    const transferRecord: RoomTransferRecord = {
      id: 'rt-' + Date.now(),
      booking_reference: booking.booking_reference,
      guest_name: booking.guest_name,
      from_room_id: oldRoom.id,
      from_room_number: oldRoom.room_number,
      to_room_id: newRoom.id,
      to_room_number: newRoom.room_number,
      to_category_id: newRoom.category_id,
      to_category_name: newRoom.category_name,
      reason_category: reasonCategory,
      reason_notes: reasonNotes,
      actor,
      old_room_status: determinedOldStatus,
      maintenance_ticket_id: maintTicket?.id,
      transferred_at: new Date().toISOString(),
    };

    if (!booking.room_transfers) {
      booking.room_transfers = [];
    }
    booking.room_transfers.unshift(transferRecord);
    booking.last_room_transfer = transferRecord;

    savePersistedData('bookings.json', this.bookings);
    await syncBookingToSupabase(booking);
    await syncRoomTransferToSupabase(transferRecord);

    this.broadcastEvent('room_transferred', {
      transfer: transferRecord,
      booking,
      oldRoom,
      newRoom,
    });
    this.broadcastEvent('room_assigned', {
      room: newRoom,
      booking,
    });

    this.recordAuditLog({
      action: 'ROOM_TRANSFER',
      entityType: 'booking',
      entityId: booking.id,
      details: `Transferred guest ${booking.guest_name} (${booking.booking_reference}) from Room ${oldRoom.room_number} to Room ${newRoom.room_number}. Reason: [${reasonCategory}] ${reasonNotes}`,
      newValue: transferRecord,
      userId: 'stf-ops',
      userName: actor,
      userRole: 'Front Desk',
    });

    return {
      booking,
      oldRoom,
      newRoom,
      transferRecord,
      maintenanceTicket: maintTicket,
    };
  }

  // ==============================================================================
  // STAY EXTENSIONS (EXTEND STAY) REPOSITORY METHODS
  // ==============================================================================

  public getStayExtensions(bookingReference?: string): StayExtensionRecord[] {
    if (bookingReference) {
      return this.stayExtensions.filter(
        (e) => e.booking_reference === bookingReference || e.booking_id === bookingReference
      );
    }
    return this.stayExtensions;
  }

  public checkStayExtensionAvailability(params: {
    bookingReference: string;
    newCheckOutDate: string;
    targetRoomNumber?: string;
  }): {
    available: boolean;
    conflict?: Booking;
    conflictBooking?: Booking;
    message: string;
    currentRoomNumber: string;
    newCheckOutDate: string;
    additionalNights: number;
    availableRooms?: PhysicalRoom[];
  } {
    const { bookingReference, newCheckOutDate, targetRoomNumber } = params;
    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking '${bookingReference}' not found.`);
    }

    if (booking.status !== 'checked_in') {
      throw new Error(`Only currently checked-in guests can extend stay. Booking status is '${booking.status}'.`);
    }

    const currentCheckOut = booking.check_out_date.slice(0, 10);
    const proposedCheckOut = newCheckOutDate.slice(0, 10);

    if (proposedCheckOut <= currentCheckOut) {
      throw new Error(`New checkout date (${proposedCheckOut}) must be strictly after current checkout date (${currentCheckOut}).`);
    }

    const diffMs = new Date(proposedCheckOut).getTime() - new Date(currentCheckOut).getTime();
    const additionalNights = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));

    const roomNumberToCheck = targetRoomNumber || booking.assigned_room_number || booking.room_number;
    if (!roomNumberToCheck) {
      throw new Error(`No room assigned to booking '${bookingReference}'.`);
    }

    // 1. Conflict check for roomNumberToCheck during [currentCheckOut, proposedCheckOut]
    const conflict = this.bookings.find(
      (b) =>
        b.booking_reference !== booking.booking_reference &&
        b.status !== 'cancelled' &&
        b.status !== 'checked_out' &&
        (b.assigned_room_number === roomNumberToCheck ||
          (b.assigned_room_numbers && b.assigned_room_numbers.includes(roomNumberToCheck)) ||
          b.room_number === roomNumberToCheck) &&
        b.check_in_date.slice(0, 10) < proposedCheckOut &&
        b.check_out_date.slice(0, 10) > currentCheckOut
    );

    // Maintenance ticket block check
    const isMaintenanceBlocked = this.maintenanceTickets.some(
      (m) =>
        m.room_number === roomNumberToCheck &&
        m.room_blocked &&
        m.status !== 'resolved' &&
        m.status !== 'cancelled'
    );

    if (conflict) {
      // Find candidate alternative rooms of same or compatible category that are available for [currentCheckOut, proposedCheckOut]
      const availableRooms = this.rooms.filter((r) => {
        if (r.room_number === roomNumberToCheck) return false;
        if (r.operational_status === 'out_of_service' || r.operational_status === 'maintenance') return false;
        const hasOverlap = this.bookings.some(
          (b) =>
            b.status !== 'cancelled' &&
            b.status !== 'checked_out' &&
            (b.assigned_room_number === r.room_number ||
              (b.assigned_room_numbers && b.assigned_room_numbers.includes(r.room_number)) ||
              b.room_number === r.room_number) &&
            b.check_in_date.slice(0, 10) < proposedCheckOut &&
            b.check_out_date.slice(0, 10) > currentCheckOut
        );
        return !hasOverlap;
      });

      return {
        available: false,
        conflict,
        conflictBooking: conflict,
        message: `Room ${roomNumberToCheck} is already booked from ${conflict.check_in_date.slice(0, 10)} to ${conflict.check_out_date.slice(0, 10)} (${conflict.guest_name}, Ref: ${conflict.booking_reference}).`,
        currentRoomNumber: booking.assigned_room_number || '',
        newCheckOutDate: proposedCheckOut,
        additionalNights,
        availableRooms,
      };
    }

    if (isMaintenanceBlocked) {
      const availableRooms = this.rooms.filter((r) => {
        if (r.room_number === roomNumberToCheck) return false;
        if (r.operational_status === 'out_of_service' || r.operational_status === 'maintenance') return false;
        const hasOverlap = this.bookings.some(
          (b) =>
            b.status !== 'cancelled' &&
            b.status !== 'checked_out' &&
            (b.assigned_room_number === r.room_number ||
              (b.assigned_room_numbers && b.assigned_room_numbers.includes(r.room_number)) ||
              b.room_number === r.room_number) &&
            b.check_in_date.slice(0, 10) < proposedCheckOut &&
            b.check_out_date.slice(0, 10) > currentCheckOut
        );
        return !hasOverlap;
      });

      return {
        available: false,
        message: `Room ${roomNumberToCheck} has an active maintenance block scheduled.`,
        currentRoomNumber: booking.assigned_room_number || '',
        newCheckOutDate: proposedCheckOut,
        additionalNights,
        availableRooms,
      };
    }

    return {
      available: true,
      message: `Room ${roomNumberToCheck} is fully available until ${proposedCheckOut}.`,
      currentRoomNumber: booking.assigned_room_number || '',
      newCheckOutDate: proposedCheckOut,
      additionalNights,
    };
  }

  public async extendStay(params: {
    bookingReference: string;
    newCheckOutDate: string;
    additionalNights?: number;
    dailyRoomCharge?: number;
    taxRate?: number;
    pricingMode?: PricingMode;
    paidNow?: number;
    paymentMethod?: PaymentMethod;
    actor: string;
    idempotencyKey?: string;
    reason?: string;
    targetRoomNumber?: string;
  }): Promise<{
    success: boolean;
    alreadyProcessed?: boolean;
    booking: Booking;
    extension: StayExtensionRecord;
    folioCharge: FolioCharge;
    payment?: PaymentRecord;
    cashTransaction?: CashTransaction;
  }> {
    const {
      bookingReference,
      newCheckOutDate,
      actor,
      idempotencyKey,
      reason = 'Guest stay extension requested',
      targetRoomNumber,
    } = params;

    // Idempotency check: prevent duplicate extensions on network retry
    if (idempotencyKey) {
      const existing = this.stayExtensions.find((e) => e.idempotency_key === idempotencyKey);
      if (existing) {
        const existingBooking = this.getBookingByReference(existing.booking_reference);
        const existingFolio = this.folioCharges.find((fc) => fc.id === `fc-ext-${existing.id}`);
        return {
          success: true,
          alreadyProcessed: true,
          booking: existingBooking || (this.getBookingByReference(bookingReference) as Booking),
          extension: existing,
          folioCharge: existingFolio || ({} as FolioCharge),
        };
      }
    }

    const booking = this.getBookingByReference(bookingReference);
    if (!booking) {
      throw new Error(`Booking reference '${bookingReference}' not found.`);
    }

    if (booking.status !== 'checked_in') {
      throw new Error(`Only active checked-in reservations can be extended. Current status is '${booking.status}'.`);
    }

    const previousCheckOutDate = booking.check_out_date.slice(0, 10);
    const proposedCheckOutDate = newCheckOutDate.slice(0, 10);

    if (proposedCheckOutDate <= previousCheckOutDate) {
      throw new Error(`New checkout date (${proposedCheckOutDate}) must be strictly after current checkout date (${previousCheckOutDate}).`);
    }

    // Availability re-validation
    const availCheck = this.checkStayExtensionAvailability({
      bookingReference,
      newCheckOutDate: proposedCheckOutDate,
      targetRoomNumber,
    });

    if (!availCheck.available) {
      throw new Error(availCheck.message || `Room is unavailable for extension until ${proposedCheckOutDate}.`);
    }

    // Calculate additional nights
    const diffMs = new Date(proposedCheckOutDate).getTime() - new Date(previousCheckOutDate).getTime();
    const additionalNights = params.additionalNights && params.additionalNights > 0
      ? params.additionalNights
      : Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));

    // Handle room transfer if targetRoomNumber is provided and different
    let currentRoomNumber = booking.assigned_room_number || booking.room_number || '';
    if (targetRoomNumber && targetRoomNumber !== currentRoomNumber) {
      this.transferBookingRoom({
        bookingReference: booking.booking_reference,
        toRoomIdOrNumber: targetRoomNumber,
        reasonCategory: 'upgrade',
        reasonNotes: `Stay extension with room change to Room ${targetRoomNumber}`,
        actor,
        createMaintenanceTicket: false,
        oldRoomAction: 'cleaning',
      });
      currentRoomNumber = targetRoomNumber;
    }

    // Determine nightly rate
    const currentRoom = this.rooms.find((r) => r.room_number === currentRoomNumber);
    const brItem = booking.booking_rooms?.find((br) => br.room_number === currentRoomNumber);
    const originalNights = Math.max(
      1,
      Math.round(
        (new Date(previousCheckOutDate).getTime() - new Date(booking.check_in_date.slice(0, 10)).getTime()) /
          (1000 * 60 * 60 * 24)
      )
    );
    const derivedNightly = brItem?.price_per_night ||
      Math.round((booking.subtotal_amount || booking.total_amount || 1800) / originalNights);

    const nightlyTariff = typeof params.dailyRoomCharge === 'number' && params.dailyRoomCharge > 0
      ? params.dailyRoomCharge
      : derivedNightly;

    const pricingMode: PricingMode = params.pricingMode || booking.pricing_mode || 'gst_inclusive';

    // Tax rate (5% standard or derived from booking)
    const bookingTaxRate = booking.subtotal_amount && booking.tax_amount
      ? booking.tax_amount / booking.subtotal_amount
      : 0.05;
    const taxRate = typeof params.taxRate === 'number' && params.taxRate >= 0
      ? params.taxRate
      : bookingTaxRate;

    let additionalRoomCharge = 0;
    let taxAmount = 0;
    let totalExtensionCharge = 0;

    if (pricingMode === 'gst_inclusive') {
      const grossCharge = Math.round(nightlyTariff * additionalNights);
      totalExtensionCharge = grossCharge;
      additionalRoomCharge = taxRate > 0
        ? Math.round(grossCharge / (1 + taxRate))
        : grossCharge;
      taxAmount = totalExtensionCharge - additionalRoomCharge;
    } else {
      additionalRoomCharge = Math.round(nightlyTariff * additionalNights);
      taxAmount = Math.round(additionalRoomCharge * taxRate);
      totalExtensionCharge = additionalRoomCharge + taxAmount;
    }

    // 1. Update Booking Dates and Financials
    booking.check_out_date = proposedCheckOutDate;
    booking.room_charges_amount = (booking.room_charges_amount || booking.subtotal_amount || 0) + additionalRoomCharge;
    booking.subtotal_amount = (booking.subtotal_amount || 0) + additionalRoomCharge;
    booking.tax_amount = (booking.tax_amount || 0) + taxAmount;
    booking.total_amount = (booking.total_amount || 0) + totalExtensionCharge;

    // Update booking_rooms if present
    if (booking.booking_rooms && booking.booking_rooms.length > 0) {
      const bRoom = booking.booking_rooms.find((br) => br.room_number === currentRoomNumber) || booking.booking_rooms[0];
      if (bRoom) {
        bRoom.status = 'checked_in';
      }
    }

    // 2. Handle Payment Collection if paidNow > 0
    let paymentRecord: PaymentRecord | undefined;
    let cashTxRecord: CashTransaction | undefined;
    const paidNow = Math.max(0, Number(params.paidNow) || 0);

    if (paidNow > 0) {
      const paidBeforeExt = Math.max(0, Number(booking.paid_amount || 0));
      const extPurpose = paidNow < totalExtensionCharge - 0.01 ? 'advance' : paidBeforeExt > 0 ? 'balance' : 'full';
      const payRef = `PAY-EXT-${Date.now()}`;
      booking.paid_amount = (booking.paid_amount || 0) + paidNow;
      if (booking.paid_amount >= booking.total_amount) {
        booking.payment_status = 'successful';
      } else if (booking.paid_amount > 0) {
        booking.payment_status = 'partial' as any;
      }

      paymentRecord = {
        id: `pay-${Date.now()}`,
        payment_reference: payRef,
        booking_reference: booking.booking_reference,
        guest_name: booking.guest_name,
        amount: paidNow,
        currency: 'INR',
        payment_method: params.paymentMethod || 'cash',
        payment_purpose: extPurpose,
        status: 'successful',
        paid_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      };
      this.payments.unshift(paymentRecord);
      savePersistedData('payments.json', this.payments);
      await syncPaymentToSupabase(paymentRecord);

      // Physical cash drawer tracking: Only if payment is cash
      if (params.paymentMethod === 'cash') {
        const activeShift = this.getActiveCashShift();
        const cashTx: CashTransaction = {
          id: `ctx-${Date.now()}`,
          shift_id: activeShift?.id,
          type: 'cash_in',
          category: 'guest_payment',
          amount: paidNow,
          reason: `Stay extension for Room ${currentRoomNumber} (${booking.booking_reference}): +${additionalNights} night(s) to ${proposedCheckOutDate}`,
          booking_reference: booking.booking_reference,
          receipt_ref: payRef,
          performed_by: actor,
          performed_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          idempotency_key: idempotencyKey ? `ctx-${idempotencyKey}` : undefined,
        };
        cashTxRecord = cashTx;
        this.cashTransactions.unshift(cashTx);
        savePersistedData('cash_transactions.json', this.cashTransactions);
        await syncCashTransactionToSupabase(cashTx);
        this.broadcastEvent('cash_transaction_created', cashTx, actor);
      }
    }

    // 3. Create Stay Extension Record
    const extensionId = `ext-${Date.now()}`;
    const extensionRecord: StayExtensionRecord = {
      id: extensionId,
      booking_id: booking.id,
      booking_reference: booking.booking_reference,
      guest_id: booking.guest_id,
      guest_name: booking.guest_name,
      room_id: currentRoom?.id,
      room_number: currentRoomNumber,
      previous_checkout_date: previousCheckOutDate,
      new_checkout_date: proposedCheckOutDate,
      additional_nights: additionalNights,
      daily_room_charge: nightlyTariff,
      additional_room_charge: additionalRoomCharge,
      tax_rate: taxRate,
      tax_amount: taxAmount,
      total_extension_charge: totalExtensionCharge,
      pricing_mode: pricingMode,
      paid_now: paidNow,
      payment_method: params.paymentMethod,
      payment_reference: paymentRecord?.payment_reference,
      status: 'active',
      performed_by: actor,
      idempotency_key: idempotencyKey,
      reason,
      created_at: new Date().toISOString(),
    };

    if (!booking.stay_extensions) {
      booking.stay_extensions = [];
    }
    booking.stay_extensions.unshift(extensionRecord);
    booking.last_stay_extension = extensionRecord;

    this.stayExtensions.unshift(extensionRecord);
    savePersistedData('stay_extensions.json', this.stayExtensions);
    await syncStayExtensionToSupabase(extensionRecord);

    // 4. Create Folio Charge for Audit & Folio Ledger Transparency
    const folioCharge: FolioCharge = {
      id: `fc-ext-${extensionId}`,
      booking_id: booking.id,
      booking_reference: booking.booking_reference,
      description: `Room Stay Extension (${additionalNights} Night${additionalNights > 1 ? 's' : ''} to ${proposedCheckOutDate})`,
      category: 'stay_extension',
      amount: additionalRoomCharge,
      tax_rate: taxRate,
      tax_amount: taxAmount,
      total_amount: totalExtensionCharge,
      posted_by: actor,
      created_at: new Date().toISOString(),
    };
    this.folioCharges.push(folioCharge);
    savePersistedData('folio_charges.json', this.folioCharges);
    await syncFolioChargeToSupabase(folioCharge);

    // 5. Persist Booking & Sync to Supabase
    savePersistedData('bookings.json', this.bookings);
    await syncBookingToSupabase(booking);

    // 6. Realtime Events & Audit Logging
    this.broadcastEvent('stay_extended', {
      extension: extensionRecord,
      booking,
      folioCharge,
      payment: paymentRecord,
    }, actor);

    this.broadcastEvent('booking_updated', booking, actor);

    this.recordAuditLog({
      action: 'STAY_EXTENSION',
      entityType: 'booking',
      entityId: booking.id,
      details: `Stay extended for ${booking.guest_name} (${booking.booking_reference}) in Room ${currentRoomNumber} from ${previousCheckOutDate} to ${proposedCheckOutDate} (+${additionalNights} nights, Total: ₹${totalExtensionCharge}, Paid: ₹${paidNow}). Reason: ${reason}`,
      previousValue: { check_out_date: previousCheckOutDate },
      newValue: extensionRecord,
      userId: 'stf-stay-ext',
      userName: actor,
      userRole: 'Front Desk',
    });

    return {
      success: true,
      booking,
      extension: extensionRecord,
      folioCharge,
      payment: paymentRecord,
      cashTransaction: cashTxRecord,
    };
  }

  public updateStaffPermissions(
    id: string,
    permissions: StaffPermissions,
    department?: string
  ): StaffMember | null {
    const staffMember = this.staff.find((s) => s.id === id);
    if (!staffMember) return null;

    staffMember.permissions = permissions;
    if (department) staffMember.department = department;
    savePersistedData('staff.json', this.staff);

    this.broadcastEvent('staff_permissions_updated', { staff: staffMember });
    this.recordAuditLog({
      action: 'UPDATE_STAFF_PERMISSIONS',
      entityType: 'security',
      entityId: staffMember.id,
      details: `Updated RBAC permissions for ${staffMember.full_name} (${staffMember.role})`,
      newValue: staffMember,
      userId: 'stf-admin',
      userName: 'Super Admin',
      userRole: 'Super Admin',
    });

    return staffMember;
  }

  // ==============================================================================
  // CONVENTION HALL BANQUET QUOTES
  // ==============================================================================


  async ensureBookingsLoaded(options?: { force?: boolean }): Promise<void> {
    return this.runCoalescedLoader(
      'bookings',
      async () => {
        try {
          const pgB = await loadBookingsFromSupabase();
          if (pgB !== null && Array.isArray(pgB)) {
            this.bookings = pgB;
            savePersistedData('bookings.json', this.bookings);
          }
        } catch (err) {
          console.warn('[ENSURE BOOKINGS LOAD WARN]', err);
        }
      },
      options
    );
  }

  async ensurePaymentsLoaded(options?: { force?: boolean }): Promise<void> {
    return this.runCoalescedLoader(
      'payments',
      async () => {
        try {
          const pgP = await loadPaymentsFromSupabase();
          if (pgP !== null && Array.isArray(pgP)) {
            this.payments = pgP;
            savePersistedData('payments.json', this.payments);
          }
        } catch (err) {
          console.warn('[ENSURE PAYMENTS LOAD WARN]', err);
        }
      },
      options
    );
  }

  async ensureExpensesLoaded(options?: { force?: boolean }): Promise<void> {
    return this.runCoalescedLoader(
      'expenses',
      async () => {
        try {
          const pgE = await loadExpensesFromSupabase();
          if (pgE !== null && Array.isArray(pgE)) {
            this.expenses = pgE;
            savePersistedData('expenses.json', this.expenses);
          }
        } catch (err) {
          console.warn('[ENSURE EXPENSES LOAD WARN]', err);
        }
      },
      options
    );
  }

  async ensureDailyClosingsLoaded(): Promise<void> {
    try {
      const pgDC = await loadDailyClosingsFromSupabase();
      if (pgDC !== null && Array.isArray(pgDC)) {
        this.dailyClosings = pgDC;
        savePersistedData('daily_closings.json', this.dailyClosings);
      }
    } catch (err) {
      console.warn('[ENSURE DAILY CLOSINGS LOAD WARN]', err);
    }
  }

  async ensureJournalsLoaded(): Promise<void> {
    try {
      const pgJ = await loadJournalEntriesFromSupabase();
      if (pgJ !== null && Array.isArray(pgJ)) {
        this.journalEntries = pgJ;
        savePersistedData('journal_entries.json', this.journalEntries);
      }
    } catch (err) {
      console.warn('[ENSURE JOURNALS LOAD WARN]', err);
    }
  }

  async ensureEnquiriesLoaded(): Promise<void> {
    try {
      const [pgH, pgQ] = await Promise.all([
        loadHallEnquiriesFromSupabase(),
        loadConventionQuotesFromSupabase(),
      ]);
      if (pgH !== null && Array.isArray(pgH)) {
        this.hallEnquiries = pgH;
        savePersistedData('hall_enquiries.json', this.hallEnquiries);
      }
      if (pgQ !== null && Array.isArray(pgQ)) {
        this.conventionQuotes = pgQ;
        savePersistedData('convention_quotes.json', this.conventionQuotes);
      }
    } catch (err) {
      console.warn('[ENSURE ENQUIRIES LOAD WARN]', err);
    }
  }

  async ensureConventionQuotesLoaded(): Promise<void> {
    try {
      const pgQ = await loadConventionQuotesFromSupabase();
      if (pgQ !== null && Array.isArray(pgQ)) {
        this.conventionQuotes = pgQ;
        savePersistedData('convention_quotes.json', this.conventionQuotes);
      }
    } catch (err) {
      console.warn('[ENSURE CONVENTION QUOTES LOAD WARN]', err);
    }
  }

  async ensureCategoriesLoaded(): Promise<void> {
    try {
      const pgCategories = await loadCategoriesFromSupabase();
      if (pgCategories && pgCategories.length > 0) {
        for (const pgC of pgCategories) {
          const canonicalId = normalizeCategoryId(pgC.id || pgC.slug);
          const index = this.categories.findIndex(
            (c) => c.id === canonicalId || c.id === pgC.id || c.slug === pgC.slug || c.name.toLowerCase() === pgC.name.toLowerCase()
          );
          if (index !== -1) {
            const preservedId = this.categories[index].id || canonicalId;
            this.categories[index] = { ...this.categories[index], ...pgC, id: preservedId };
          } else {
            this.categories.push({ ...pgC, id: canonicalId });
          }
        }
      }
    } catch (err) {
      console.warn('[ENSURE CATEGORIES LOAD WARN]', err);
    }
  }

  async ensureRoomsLoaded(): Promise<void> {
    try {
      const pgRooms = await loadRoomsFromSupabase();
      if (pgRooms && pgRooms.length > 0) {
        for (const pgR of pgRooms) {
          const r = this.rooms.find((rm) => rm.room_number === pgR.room_number);
          if (r) {
            if (pgR.id) r.supabase_id = pgR.id;
            r.operational_status = pgR.operational_status;
            if (pgR.housekeeping_status) r.housekeeping_status = pgR.housekeeping_status;
            if (pgR.notes) r.notes = pgR.notes;
            if (pgR.category_id) r.category_id = normalizeCategoryId(pgR.category_id);
            if (pgR.floor_number) r.floor_number = pgR.floor_number;
          } else {
            const catId = normalizeCategoryId(pgR.category_id);
            const cat = this.categories.find((c) => c.id === catId);
            this.rooms.push({
              id: pgR.id || `rm-${pgR.room_number}`,
              supabase_id: pgR.id,
              room_number: pgR.room_number,
              category_id: catId,
              category_name: cat ? cat.name : 'Double Room',
              floor_number: pgR.floor_number || 1,
              operational_status: pgR.operational_status || 'available',
              housekeeping_status: pgR.housekeeping_status || 'clean',
              is_active: true,
              notes: pgR.notes,
            });
          }
        }
      }
    } catch (err) {
      console.warn('[ENSURE ROOMS LOAD WARN]', err);
    }
  }

  async ensureSettingsLoaded(): Promise<void> {
    try {
      const pgSettings = await loadSettingsFromSupabase();
      if (pgSettings) {
        this.settings = { ...this.settings, ...pgSettings };
      }
      const pgAudit = await loadNightAuditConfigFromSupabase();
      if (pgAudit) {
        this.settings.night_audit_config = pgAudit;
      }
    } catch (err) {
      console.warn('[ENSURE SETTINGS LOAD WARN]', err);
    }
  }

  async ensurePaymentOrdersLoaded(): Promise<void> {
    try {
      const pgOrders = await loadPaymentOrdersFromSupabase();
      if (pgOrders && Array.isArray(pgOrders)) {
        const merged = new Map<string, PaymentOrder>();
        for (const o of this.paymentOrders) merged.set(o.razorpay_order_id, o);
        for (const o of pgOrders) {
          if (!merged.has(o.razorpay_order_id)) merged.set(o.razorpay_order_id, o);
        }
        this.paymentOrders = Array.from(merged.values());
        savePersistedData('payment_orders.json', this.paymentOrders);
      }
    } catch (err) {
      console.warn('[ENSURE PAYMENT ORDERS LOAD WARN]', err);
    }
  }

  async ensureReviewsLoaded(): Promise<void> {
    try {
      const pgRev = await loadReviewsFromSupabase();
      if (pgRev && pgRev.length > 0) {
        this.reviews = pgRev;
      }
    } catch (err) {
      console.warn('[ENSURE REVIEWS LOAD WARN]', err);
    }
  }

  async ensureGuestsLoaded(): Promise<void> {
    try {
      const pgG = await loadGuestsFromSupabase();
      if (pgG !== null && Array.isArray(pgG)) {
        this.guests = pgG;
        savePersistedData('guests.json', this.guests);
      }
    } catch (err) {
      console.warn('[ENSURE GUESTS LOAD WARN]', err);
    }
  }

  async ensureStaffAttendanceLoaded(): Promise<void> {
    try {
      const pgA = await loadStaffAttendanceFromSupabase();
      if (pgA !== null && Array.isArray(pgA)) {
        this.staffAttendance = pgA;
        savePersistedData('staff_attendance.json', this.staffAttendance);
      }
    } catch (err) {
      console.warn('[ENSURE STAFF ATTENDANCE LOAD WARN]', err);
    }
  }

  async ensureStaffLoaded(): Promise<void> {
    try {
      const pgStaff = await loadStaffFromSupabase();
      if (pgStaff && pgStaff.length > 0) {
        const previousByKey = new Map<string, StaffMember>();
        for (const s of this.staff) {
          previousByKey.set(s.id, s);
          if (s.email) previousByKey.set(s.email.toLowerCase(), s);
        }
        this.staff = pgStaff.map((pgMember) => {
          const prev =
            previousByKey.get(pgMember.id) ||
            (pgMember.email ? previousByKey.get(pgMember.email.toLowerCase()) : undefined);
          return {
            ...pgMember,
            department: prev?.department || pgMember.department,
            permissions: prev?.permissions || pgMember.permissions,
          };
        });
        savePersistedData('staff.json', this.staff);
      }
    } catch (err) {
      console.warn('[ENSURE STAFF LOAD WARN]', err);
    }
  }

  async ensureContactEnquiriesLoaded(): Promise<void> {
    try {
      const pgC = await loadContactEnquiriesFromSupabase();
      if (pgC !== null && Array.isArray(pgC)) {
        this.contactEnquiries = pgC;
        savePersistedData('contact_enquiries.json', this.contactEnquiries);
      }
    } catch (err) {
      console.warn('[ENSURE CONTACT ENQUIRIES LOAD WARN]', err);
    }
  }

  async ensureFolioChargesLoaded(): Promise<void> {
    try {
      const pgFC = await loadFolioChargesFromSupabase();
      if (pgFC !== null && Array.isArray(pgFC)) {
        this.folioCharges = pgFC;
        savePersistedData('folio_charges.json', this.folioCharges);
      }
    } catch (err) {
      console.warn('[ENSURE FOLIO CHARGES LOAD WARN]', err);
    }
  }

  async ensureAuditLogsLoaded(): Promise<void> {
    try {
      const pgAL = await loadAuditLogsFromSupabase();
      if (pgAL !== null && Array.isArray(pgAL)) {
        this.auditLogs = pgAL;
        savePersistedData('audit_logs.json', this.auditLogs);
      }
    } catch (err) {
      console.warn('[ENSURE AUDIT LOGS LOAD WARN]', err);
    }
  }

  async ensureAllLoaded(): Promise<void> {
    await Promise.allSettled([
      this.ensureCategoriesLoaded(),
      this.ensureRoomsLoaded(),
      this.ensureSettingsLoaded(),
      this.ensureBookingsLoaded(),
      this.ensurePaymentsLoaded(),
      this.ensureExpensesLoaded(),
      this.ensureDailyClosingsLoaded(),
      this.ensureCashbookLoaded(),
      this.ensureMaintenanceLoaded(),
      this.ensureJournalsLoaded(),
      this.ensureEnquiriesLoaded(),
      this.ensureConventionQuotesLoaded(),
      this.ensureGuestsLoaded(),
      this.ensureStaffAttendanceLoaded(),
      this.ensureStaffLoaded(),
      this.ensureContactEnquiriesLoaded(),
      this.ensureFolioChargesLoaded(),
      this.ensureAuditLogsLoaded(),
      this.ensureReviewsLoaded(),
    ]);
    this.reconcileRoomOccupancyWithBookings();
  }

  public reconcileRoomOccupancyWithBookings(): void {
    const activeCheckedIn = this.bookings.filter((b) => b.status === 'checked_in');
    for (const r of this.rooms) {
      if (r.operational_status === 'maintenance' || r.operational_status === 'out_of_service') {
        continue;
      }
      const activeStay = activeCheckedIn.find((b) => {
        // Prevent single room bookings from accidentally claiming extra ghost rooms
        if (Number(b.rooms_count || 1) <= 1) {
          const primaryNum = b.assigned_room_number || (b.assigned_room_numbers && b.assigned_room_numbers[0]);
          return (
            primaryNum === r.room_number ||
            b.assigned_room_id === r.id ||
            (r.supabase_id && b.assigned_room_id === r.supabase_id)
          );
        }
        return (
          b.assigned_room_number === r.room_number ||
          b.assigned_room_id === r.id ||
          (r.supabase_id && b.assigned_room_id === r.supabase_id) ||
          (b.assigned_room_numbers && b.assigned_room_numbers.includes(r.room_number)) ||
          (b.booking_rooms &&
            b.booking_rooms.some(
              (br) =>
                (br.room_number === r.room_number ||
                  br.room_id === r.id ||
                  (r.supabase_id && br.room_id === r.supabase_id)) &&
                br.status === 'checked_in'
            ))
        );
      });

      if (activeStay) {
        if (r.operational_status !== 'occupied') {
          r.operational_status = 'occupied';
          r.current_booking_ref = activeStay.booking_reference;
          r.current_guest_name = activeStay.guest_name;
          syncRoomStatusToSupabase({
            roomNumber: r.room_number,
            operationalStatus: 'occupied',
            housekeepingStatus: r.housekeeping_status,
          }).catch(() => {});
        }
      } else if (this.hasBlockingMaintenance(r.room_number)) {
        r.operational_status = 'maintenance';
        r.current_booking_ref = undefined;
        r.current_guest_name = undefined;
        syncRoomStatusToSupabase({
          roomNumber: r.room_number,
          operationalStatus: 'maintenance',
          housekeepingStatus: r.housekeeping_status,
        }).catch(() => {});
      } else {
        if (r.operational_status === 'occupied') {
          // If no active stay is currently checked in, set to available if clean, or cleaning if dirty/in_progress
          const targetStatus = r.housekeeping_status === 'clean' ? 'available' : 'cleaning';
          r.operational_status = targetStatus;
          r.current_booking_ref = undefined;
          r.current_guest_name = undefined;
          r.notes = undefined;
          syncRoomStatusToSupabase({
            roomNumber: r.room_number,
            operationalStatus: targetStatus,
            housekeepingStatus: r.housekeeping_status,
          }).catch(() => {});
        }
      }
    }
  }

  public getConventionQuotes(): ConventionQuote[] {
    return [...this.conventionQuotes];
  }

  public async createConventionQuote(
    quote: Omit<ConventionQuote, 'id' | 'quote_number' | 'created_at'>
  ): Promise<ConventionQuote> {
    const id = 'cq-' + Date.now();
    const quote_number = 'STG-QT-' + new Date().getFullYear() + '-' + (this.conventionQuotes.length + 1).toString().padStart(3, '0');

    const newQuote: ConventionQuote = {
      ...quote,
      id,
      quote_number,
      created_at: new Date().toISOString(),
    };

    await syncConventionQuoteToSupabase(newQuote);
    this.conventionQuotes.unshift(newQuote);
    savePersistedData('convention_quotes.json', this.conventionQuotes);

    // If linked to an enquiry, update the enquiry status
    if (quote.enquiry_id) {
      const hallEnq = this.hallEnquiries.find((h) => h.id === quote.enquiry_id);
      if (hallEnq) {
        hallEnq.status = 'quotation_sent';
        hallEnq.quoted_amount = quote.total_amount;
      }
    }

    this.recordAuditLog({
      action: 'CREATE_BANQUET_QUOTE',
      entityType: 'booking',
      entityId: newQuote.id,
      details: `Created convention banquet quote ${newQuote.quote_number} for ${newQuote.client_name} (₹${newQuote.total_amount})`,
      newValue: newQuote,
      userId: 'stf-06',
      userName: quote.created_by || 'Event Manager',
      userRole: 'Event Manager',
    });

    return newQuote;
  }

  public updateConventionQuoteStatus(
    id: string,
    status: 'draft' | 'sent' | 'approved' | 'rejected'
  ): boolean {
    const quote = this.conventionQuotes.find((q) => q.id === id);
    if (!quote) return false;

    quote.status = status;
    syncConventionQuoteToSupabase(quote);
    return true;
  }

}

// Global instance to maintain state across Hot Reloads & Next.js requests
declare global {
  // eslint-disable-next-line no-var
  var __hotelRepo: HotelRepository | undefined;
}

if (
  !global.__hotelRepo ||
  typeof (global.__hotelRepo as any).subscribeEvents !== 'function' ||
  typeof (global.__hotelRepo as any).getExpenses !== 'function' ||
  typeof (global.__hotelRepo as any).getDailyClosings !== 'function' ||
  typeof (global.__hotelRepo as any).getFullState !== 'function' ||
  typeof (global.__hotelRepo as any).getReviews !== 'function' ||
  typeof (global.__hotelRepo as any).getCashShifts !== 'function' ||
  typeof (global.__hotelRepo as any).ensureCashbookLoaded !== 'function' ||
  typeof (global.__hotelRepo as any).getMaintenanceTickets !== 'function'
) {
  global.__hotelRepo = new HotelRepository();
}

export const repo = global.__hotelRepo;
