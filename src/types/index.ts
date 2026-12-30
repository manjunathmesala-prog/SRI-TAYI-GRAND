// ==============================================================================
// SRI TAYI GRAND HOTEL - MASTER TYPE DEFINITIONS
// ==============================================================================

export type OperationalStatus = 
  | 'available' 
  | 'occupied' 
  | 'reserved' 
  | 'cleaning' 
  | 'maintenance' 
  | 'out_of_service';

export type HousekeepingStatus = 'clean' | 'dirty' | 'in_progress' | 'inspected';

export type BookingStatus = 
  | 'pending' 
  | 'confirmed' 
  | 'checked_in' 
  | 'partially_checked_in'
  | 'partially_checked_out'
  | 'checked_out' 
  | 'cancelled' 
  | 'no_show';

export type PaymentStatus = 
  | 'pending' 
  | 'successful' 
  | 'partial'
  | 'failed' 
  | 'refunded' 
  | 'partially_refunded' 
  | 'pay_at_hotel';

export type PaymentMethod = 'online' | 'cash' | 'upi' | 'card' | 'pay_at_hotel';

export type BookingSource =
  | 'online'
  | 'walk_in_qr'
  | 'front_desk_manual'
  | 'makemytrip'
  | 'goibibo'
  | 'booking_com'
  | 'agoda'
  | 'airbnb'
  | 'expedia'
  | 'other_ota'
  | 'ota';

export type OtaPaymentResponsibility = 'prepaid_by_ota' | 'pay_at_hotel';
export type OtaSettlementStatus = 'not_applicable' | 'pending' | 'partially_settled' | 'settled' | 'disputed';

export interface ReceptionKioskToken {
  id: string;
  kiosk_name: string;
  secret_token: string;
  is_active: boolean;
  allow_counter_payment: boolean;
  created_at: string;
}

export type HallEnquiryStatus = 
  | 'new' 
  | 'contacted' 
  | 'quotation_sent' 
  | 'pending_approval' 
  | 'confirmed' 
  | 'completed' 
  | 'cancelled';

export type StaffRole = 
  | 'Super Admin' 
  | 'Hotel Manager' 
  | 'Front Desk' 
  | 'Receptionist' 
  | 'Housekeeping' 
  | 'Accounts' 
  | 'Event Manager';

export interface RoomCategory {
  id: string;
  slug: string;
  name: string;
  short_description: string;
  full_description: string;
  base_price_per_night: number;
  base_tariff_paise?: number;
  included_occupancy?: number;
  max_permitted_occupancy?: number;
  extra_person_tariff_paise?: number;
  extra_person_tariff_rupees?: number;
  air_conditioning?: boolean;
  tariff_source_date?: string;
  max_adults: number;
  max_children: number;
  max_occupancy: number;
  bed_type: string;
  room_size_sqft?: number;
  cover_image_url: string;
  gallery_images?: string[];
  amenities?: string[];
  features?: string[];
  is_active: boolean;
  total_physical_rooms?: number;
  available_physical_rooms?: number;
  walk_in_only?: boolean;
}

export interface PhysicalRoom {
  id: string;
  supabase_id?: string;
  room_number: string;
  category_id: string;
  category_name?: string;
  floor_number: number;
  operational_status: OperationalStatus;
  housekeeping_status: HousekeepingStatus;
  current_booking_ref?: string;
  current_guest_name?: string;
  reserved_today_booking_ref?: string;
  reserved_today_guest_name?: string;
  reserved_today_check_in?: string;
  reserved_today_check_out?: string;
  reserved_today_status?: string;
  overdue_in_house?: boolean;
  active_booking_check_out?: string;
  is_walkin_sellable?: boolean;
  notes?: string;
  is_active: boolean;
  rfid_device_id?: string;
  assigned_housekeeper_id?: string;
  assigned_housekeeper_name?: string;
  turnaround_checklist?: HousekeepingTurnaroundChecklist;
  walk_in_only?: boolean;
}

export type GuestVIPTier = 'regular' | 'silver' | 'gold' | 'vip_platinum';

export interface Guest {
  id: string;
  full_name: string;
  phone: string;
  email: string;
  address?: string;
  city?: string;
  state?: string;
  country: string;
  nationality?: string;
  city_of_origin?: string;
  purpose_of_visit?: string;
  id_type?: string;
  id_number?: string;
  total_stays: number;
  notes?: string;
  created_at: string;
  vip_tier?: GuestVIPTier;
  preferences?: string[];
  is_blacklisted?: boolean;
  blacklist_reason?: string;
  total_spend?: number;
  last_stay_date?: string;
}

export interface BookingRoomItem {
  id?: string;
  room_id?: string;
  room_number?: string;
  category_id: string;
  category_name?: string;
  price_per_night: number;
  status?: 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled';
  checked_in_at?: string;
  checked_out_at?: string;
  assigned_guest_name?: string;
  keycard_uid?: string;
  added_at?: string;
}

export type PricingMode = 'gst_inclusive' | 'gst_exclusive';

export interface RequestedRoomSelection {
  categoryId: string;
  roomNumber?: string;
  roomId?: string;
  customRate?: number;
  adultsCount?: number;
  childrenCount?: number;
}

export interface Booking {
  id: string;
  booking_reference: string;
  guest_id: string;
  guest_name: string;
  guest_phone: string;
  guest_email: string;
  check_in_date: string;
  check_out_date: string;
  category_id: string;
  category_name: string;
  assigned_room_id?: string;
  assigned_room_number?: string;
  assigned_room_numbers?: string[];
  booking_rooms?: BookingRoomItem[];
  room_number?: string;
  adults_count: number;
  children_count: number;
  rooms_count: number;
  status: BookingStatus;
  payment_status: PaymentStatus;
  payment_method: PaymentMethod;
  pricing_mode?: PricingMode;
  subtotal_amount: number;
  room_charges_amount?: number;
  extra_persons_count?: number;
  extra_person_charges_amount?: number;
  tax_amount: number;
  additional_charges_amount: number;
  total_amount: number;
  paid_amount: number;
  tariff_source_date?: string;
  special_requests?: string;
  early_check_in_requested?: boolean;
  late_check_out_requested?: boolean;
  checked_in_at?: string;
  checked_out_at?: string;
  cancelled_at?: string;
  cancellation_reason?: string;
  internal_notes?: string;
  booking_source?: BookingSource;
  walk_in_token?: string;
  pickup_code?: string;
  room_assigned_by?: string;
  keycard_issued_at?: string;
  keycard_uid?: string;
  id_proof_type?: string;
  id_proof_number?: string;
  nationality?: string;
  city_of_origin?: string;
  purpose_of_visit?: string;
  tariff_override_amount?: number;
  tariff_override_reason?: string;
  room_transfers?: RoomTransferRecord[];
  last_room_transfer?: RoomTransferRecord;
  stay_extensions?: StayExtensionRecord[];
  last_stay_extension?: StayExtensionRecord;
  ota_platform?: string;
  ota_platform_name?: string;
  ota_voucher_id?: string;
  ota_external_confirmation_no?: string;
  ota_booking_date?: string;
  ota_payment_responsibility?: OtaPaymentResponsibility;
  ota_payment_reference?: string;
  ota_currency?: string;
  ota_tax_supplied?: boolean;
  ota_settlement_status?: OtaSettlementStatus;
  ota_commission_amount?: number;
  ota_commission_tax?: number;
  ota_adjustments_amount?: number;
  ota_settlement_amount?: number;
  ota_settlement_date?: string;
  ota_settlement_reference?: string;
  ota_settlement_notes?: string;
  ota_reconciled_by?: string;
  ota_reconciled_at?: string;
  idempotency_key?: string;
  room_preference?: string;
  created_at: string;
}

export type RoomTransferReasonCategory =
  | 'ac_issue'
  | 'plumbing_water'
  | 'cleanliness'
  | 'noise'
  | 'upgrade'
  | 'other_technical';

export interface RoomTransferRecord {
  id: string;
  booking_reference: string;
  guest_name?: string;
  from_room_id: string;
  from_room_number: string;
  to_room_id: string;
  to_room_number: string;
  to_category_id?: string;
  to_category_name?: string;
  reason_category: RoomTransferReasonCategory;
  reason_notes: string;
  actor: string;
  old_room_status: 'cleaning' | 'maintenance';
  maintenance_ticket_id?: string;
  transferred_at: string;
  created_at?: string;
}

export interface StayExtensionRecord {
  id: string;
  booking_id?: string;
  booking_reference: string;
  guest_id?: string;
  guest_name: string;
  room_id?: string;
  room_number: string;
  previous_checkout_date: string;
  new_checkout_date: string;
  additional_nights: number;
  daily_room_charge: number;
  additional_room_charge: number;
  tax_rate: number;
  tax_amount: number;
  total_extension_charge: number;
  pricing_mode?: PricingMode;
  paid_now: number;
  payment_method?: PaymentMethod;
  payment_reference?: string;
  status: 'active' | 'cancelled';
  performed_by: string;
  idempotency_key?: string;
  reason?: string;
  created_at: string;
}

export type PaymentPurpose = 'full' | 'advance' | 'balance';

export interface PaymentRecord {
  id: string;
  payment_reference: string;
  booking_reference: string;
  guest_name: string;
  amount: number;
  currency: string;
  payment_method: PaymentMethod;
  payment_purpose?: PaymentPurpose;
  notes?: string;
  gateway_order_id?: string;
  gateway_payment_id?: string;
  status: PaymentStatus;
  paid_at?: string;
  created_at: string;
  refund_status?: 'none' | 'partial' | 'full';
  refund_amount?: number;
  refund_reason?: string;
  refunded_at?: string;
  gateway_refund_id?: string;
  payment_link_url?: string;
  reconciled?: boolean;
  reconciled_at?: string;
}

export type PaymentOrderStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export interface PaymentOrder {
  id: string;
  booking_reference: string;
  user_id?: string;
  guest_name?: string;
  guest_email?: string;
  guest_phone?: string;
  payment_purpose?: 'full' | 'advance' | 'balance';
  booking_total_rupees?: number;
  amount_paise: number;
  amount_rupees: number;
  currency: string;
  status: PaymentOrderStatus;
  razorpay_order_id: string;
  receipt: string;
  notes?: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export interface PaymentTransaction {
  id: string;
  order_id?: string;
  booking_reference: string;
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature?: string;
  status: 'captured' | 'failed' | 'refunded';
  amount_paise: number;
  amount_rupees: number;
  currency: string;
  method?: string; // card, upi, netbanking, wallet
  bank?: string;
  wallet?: string;
  vpa?: string;
  fee_paise?: number;
  tax_paise?: number;
  error_code?: string;
  error_description?: string;
  notes?: Record<string, string>;
  raw_webhook_payload?: string;
  created_at: string;
}

export interface HallEnquiry {
  id: string;
  enquiry_reference: string;
  name: string;
  phone: string;
  email: string;
  event_type: string;
  event_date: string;
  expected_guests: number;
  requirements?: string;
  message?: string;
  status: HallEnquiryStatus;
  quoted_amount?: number;
  advance_amount?: number;
  admin_notes?: string;
  created_at: string;
}

export interface AmenityItem {
  id: string;
  code: string;
  name: string;
  icon_name: string;
  description: string;
  is_featured: boolean;
  is_active: boolean;
}

export interface GalleryItem {
  id: string;
  title: string;
  category: 'all' | 'exterior' | 'rooms' | 'convention_hall' | 'reception' | 'amenities';
  image_url: string;
  display_order: number;
}

export interface HotelSettings {
  hotel_name: string;
  tagline: string;
  address: string;
  road: string;
  phone: string;
  whatsapp: string;
  email: string;
  currency: string;
  timezone: string;
  check_in_time: string;
  check_out_time: string;
  tax_percentage: number;
  allow_pay_at_hotel: boolean;
  allow_partial_advance?: boolean;
  require_advance_payment: boolean;
  advance_percentage: number;
  min_advance_percentage?: number;
  min_advance_fixed_rupees?: number;
  hold_timeout_minutes: number;
  billing_unit?: 'night' | 'day' | '24_hour';
  extra_person_tariff_paise?: number;
  tariff_source_date?: string;
  tariff_source_label?: string;
  night_audit_config?: NightAuditConfig;
}

export interface NightAuditConfig {
  enabled: boolean;
  execution_time: string; // e.g. "00:00"
  timezone: string; // "Asia/Kolkata"
  email_enabled: boolean;
  whatsapp_enabled: boolean;
  recipients: NightAuditRecipient[];
  last_run_at?: string | null;
  last_success_at?: string | null;
  last_failed_at?: string | null;
  last_error?: string | null;
  last_status?: string | null;
  next_run_at?: string | null;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface RFIDDevice {
  id: string;
  device_name: string;
  device_type: 'door_lock' | 'card_encoder' | 'gateway';
  room_number?: string;
  ip_address: string;
  mac_address: string;
  status: 'online' | 'offline' | 'error' | 'maintenance';
  battery_level?: number;
  firmware_version: string;
  last_ping_at: string;
}

export type RFIDCardType = 'super_admin' | 'cleaner' | 'guest';

export interface RFIDCard {
  id: string;
  card_uid: string;
  card_label: string;
  card_type: RFIDCardType;
  is_lifetime?: boolean;
  holder_name?: string;
  holder_role?: string;
  staff_id?: string;
  assigned_room_number?: string;
  room_number?: string;
  booking_reference?: string;
  guest_name?: string;
  status: 'active' | 'inactive' | 'lost' | 'damaged' | 'expired';
  activated_at?: string;
  expires_at?: string;
  deactivated_at?: string;
  last_tap_room?: string;
  last_tap_at?: string;
  issued_by_name?: string;
  notes?: string;
  created_at: string;
}

export type RFIDActionType =
  | 'door_unlock'
  | 'door_lock'
  | 'cleaning_started'
  | 'cleaning_completed'
  | 'unauthorized_attempt';

export interface RFIDAccessEvent {
  id: string;
  card_uid?: string;
  card_type?: RFIDCardType;
  card_label?: string;
  device_name: string;
  room_number: string;
  event_type: 'access_granted' | 'access_denied' | 'door_ajar' | 'battery_low';
  action_type?: RFIDActionType;
  holder_name?: string;
  booking_reference?: string;
  reason?: string;
  source: 'lock_reader' | 'encoder' | 'manual_simulation' | 'gateway';
  occurred_at: string;
}

export interface CleaningSession {
  id: string;
  room_number: string;
  cleaner_card_id: string;
  cleaner_name: string;
  started_at: string;
  completed_at?: string;
  duration_minutes?: number;
  status: 'in_progress' | 'completed' | 'aborted';
}

export interface StaffPermissions {
  can_override_rates: boolean;
  can_process_refunds: boolean;
  can_view_accounting: boolean;
  can_encode_rfid: boolean;
  can_run_night_audit: boolean;
  can_manage_inventory: boolean;
}

export interface StaffMember {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  role: StaffRole;
  is_active: boolean;
  last_login?: string;
  department?: string;
  permissions?: StaffPermissions;
  shift?: ShiftType;
  emergency_contact?: string;
  monthly_salary?: number;
  created_at?: string;
}


// ==============================================================================
// EXPENSES & NIGHT AUDIT / DAILY CLOSING
// ==============================================================================

export type ExpenseCategory = 
  | 'laundry' 
  | 'maintenance' 
  | 'fnb_supplies' 
  | 'utilities' 
  | 'staff_welfare' 
  | 'repairs' 
  | 'marketing' 
  | 'other';

export interface Expense {
  id: string;
  category: ExpenseCategory;
  title: string;
  description?: string;
  amount: number;
  payment_method: PaymentMethod;
  recorded_by: string;
  expense_date: string;
  receipt_ref?: string;
  status?: 'approved' | 'pending' | 'rejected';
  linked_cash_tx_id?: string;
  idempotency_key?: string;
  created_at: string;
}

export interface DailyClosing {
  id: string;
  closing_date: string;
  total_revenue: number;
  room_revenue: number;
  hall_revenue: number;
  other_revenue: number;
  cash_collected: number;
  upi_collected: number;
  card_collected: number;
  online_collected: number;
  total_expenses: number;
  cash_expenses: number;
  expected_cash_in_drawer: number;
  actual_cash_counted: number;
  discrepancy: number;
  notes?: string;
  closed_by_name: string;
  closed_by_role: StaffRole;
  status: 'closed' | 'reopened';
  closed_at: string;
  created_at: string;
}

// ==============================================================================
// CASHBOOK & CASH DRAWER SHIFTS
// ==============================================================================

export interface CashShift {
  id: string;
  shift_number: string;
  cashier_id: string;
  cashier_name: string;
  opened_at: string;
  closed_at?: string;
  opening_float: number;
  closing_cash_counted?: number;
  expected_closing_cash?: number;
  discrepancy?: number;
  notes?: string;
  status: 'open' | 'closed';
  attendance_id?: string;
  opening_denominations?: Record<string, number>;
  closing_denominations?: Record<string, number>;
  handover_notes?: string;
  discrepancy_reason?: string;
  opened_by_name?: string;
  opened_by_role?: string;
  closed_by_name?: string;
  closed_by_role?: string;
  total_cash_in?: number;
  total_cash_out?: number;
  closing_balance_counted?: number;
  closing_discrepancy?: number;
  idempotency_key?: string;
  close_idempotency_key?: string;
  is_emergency_handover?: boolean;
  emergency_reason?: string;
  authorized_by_name?: string;
}

export type CashTransactionCategory =
  | 'guest_payment'
  | 'guest_refund'
  | 'front_desk_advance'
  | 'petty_cash'
  | 'vendor_payout'
  | 'change_replenishment'
  | 'expense_payout'
  | 'correction'
  | 'other';

export interface CashTransaction {
  id: string;
  shift_id?: string;
  type: 'cash_in' | 'cash_out';
  category: CashTransactionCategory;
  amount: number;
  reason: string;
  booking_reference?: string;
  receipt_ref?: string;
  performed_by: string;
  performed_at: string;
  created_at?: string;
  idempotency_key?: string;
  linked_expense_id?: string;
  expense_category?: ExpenseCategory;
}

// ==============================================================================
// MAINTENANCE WORK ORDERS & OUT-OF-ORDER (OOO) BLOCKS
// ==============================================================================

export type MaintenancePriority = 'low' | 'normal' | 'high' | 'urgent';
export type MaintenanceStatus = 'reported' | 'in_progress' | 'resolved' | 'cancelled';
export type MaintenanceCategory =
  | 'ac_climate'
  | 'ac_hvac'
  | 'plumbing_bath'
  | 'electrical_lighting'
  | 'smart_lock'
  | 'tv_wifi'
  | 'furniture_linen'
  | 'other';

export interface MaintenanceTicket {
  id: string;
  room_number: string;
  issue_title: string;
  description: string;
  category: MaintenanceCategory;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  reported_by: string;
  assigned_to?: string;
  estimated_cost: number;
  actual_cost?: number;
  room_blocked: boolean;
  created_at: string;
  resolved_at?: string;
  resolution_notes?: string;
}

// ==============================================================================
// REAL-TIME EVENT BUS DEFINITIONS
// ==============================================================================

export type RealtimeEventType = 
  | 'booking_created' 
  | 'booking_updated' 
  | 'extra_room_added'
  | 'room_removed'
  | 'booking_status_updated'
  | 'booking_deleted'
  | 'walk_in_created'
  | 'room_assigned' 
  | 'room_transferred'
  | 'check_in' 
  | 'check_out' 
  | 'payment_recorded' 
  | 'payment_received'
  | 'expense_created' 
  | 'expense_deleted'
  | 'daily_closing' 
  | 'housekeeping_updated' 
  | 'rfid_event'
  | 'rfid_scan'
  | 'room_status_changed'
  | 'room_status_updated'
  | 'cash_shift_opened'
  | 'cash_shift_closed'
  | 'cash_shift_deleted'
  | 'cash_transaction_created'
  | 'cash_transaction_deleted'
  | 'manager_clocked_in'
  | 'manager_clocked_out'
  | 'shift_lifecycle_changed'
  | 'manager_handover_completed'
  | 'cash_discrepancy_recorded'
  | 'maintenance_ticket_created'
  | 'maintenance_ticket_updated'
  | 'maintenance_ticket_deleted'
  | 'channel_synced'
  | 'channel_updated'
  | 'pricing_rule_created'
  | 'pricing_rule_updated'
  | 'pricing_rule_deleted'
  | 'journal_entry_created'
  | 'audit_log_created'
  | 'attendance_recorded'
  | 'enquiry_created'
  | 'enquiry_updated'
  | 'folio_charge_added'
  | 'folio_charge_deleted'
  | 'payment_refunded'
  | 'payment_link_created'
  | 'housekeeping_inspected'
  | 'guest_profile_updated'
  | 'staff_permissions_updated'
  | 'stay_extended'
  | 'ota_booking_created'
  | 'ota_booking_updated'
  | 'ota_settlement_updated'
  | 'full_sync';

export interface RealtimeMessage {
  eventId: number;
  eventType: RealtimeEventType;
  type?: RealtimeEventType;
  payload: any;
  timestamp: string;
  actor?: string;
}

// ==============================================================================
// GOOGLE REVIEWS & TESTIMONIALS DEFINITIONS
// ==============================================================================

export interface GoogleReview {
  id: string; // e.g. 'STG-001'
  hotel_name: string; // 'SRI TAYI GRAND'
  reviewer_name: string;
  rating: number; // strictly 5
  rating_label: string; // '5 stars'
  review_date_display: string; // e.g. 'a month ago'
  retrieval_date: string; // '2026-11-06'
  excerpt: string; // verbatim excerpt <= 20 words (or empty string for rating-only)
  full_text?: string;
  is_rating_only: boolean;
  is_translated?: boolean;
  source_platform: string; // 'Google' or 'Tripadvisor'
  source_url: string; // 'https://www.google.com/travel/search?q=sri%20tayi%20grand%20kadiri&ap=ugEHcmV2aWV3cw'
  is_featured: boolean; // default true for first 6 written reviews
  is_published: boolean; // default true
  display_order: number;
}

// ==============================================================================
// TIER-2: OTA CHANNEL MANAGER & DISTRIBUTION
// ==============================================================================

export interface OtaChannel {
  id: string; // 'makemytrip' | 'goibibo' | 'booking_com' | 'agoda'
  name: string;
  category: 'ota' | 'metasearch' | 'direct';
  logoText: string;
  badgeBg: string;
  badgeTextColor: string;
  isConnected: boolean;
  rateMultiplier: number; // e.g. 1.15 (+15% to cover OTA commission)
  lastSyncAt?: string;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  lastError?: string;
}

export interface ChannelSyncLog {
  id: string;
  channelId: string;
  channelName: string;
  syncType: 'full_inventory' | 'rates_only' | 'reservation_push' | 'heartbeat';
  status: 'success' | 'warning' | 'failed';
  message: string;
  roomsUpdatedCount: number;
  ratesUpdatedCount: number;
  timestamp: string;
}

export interface RoomChannelMapping {
  id: string;
  category_id: string;
  category_name: string;
  channelId: string;
  channelName: string;
  otaRoomCode: string;
  otaRatePlanCode: string;
  isSyncEnabled: boolean;
  baseRate: number;
  channelRate: number;
  updatedAt: string;
}

export interface OtaPlatformConfig {
  id: string;
  name: string;
  badge: string;
  color: string;
  bg: string;
  isEnabled: boolean;
  mode?: 'manual_voucher' | 'api_integrated';
}

export interface OtaBookingRecord {
  id: string;
  booking_id: string;
  booking_reference: string;
  hotel_id: string;
  ota_platform: string;
  ota_platform_name: string;
  ota_voucher_id: string;
  external_confirmation_no?: string;
  ota_booking_date?: string;
  payment_responsibility: OtaPaymentResponsibility;
  ota_payment_reference?: string;
  currency: string;
  gross_voucher_amount: number;
  tax_amount: number;
  tax_supplied: boolean;
  settlement_status: OtaSettlementStatus;
  commission_amount: number;
  commission_tax: number;
  adjustments_amount: number;
  settlement_amount: number;
  settlement_date?: string;
  settlement_reference?: string;
  settlement_notes?: string;
  reconciled_by?: string;
  reconciled_at?: string;
  status: string;
  idempotency_key?: string;
  created_at: string;
  updated_at: string;
}

export interface OtaSettlementRecord {
  id: string;
  ota_booking_id: string;
  booking_id: string;
  booking_reference: string;
  ota_platform: string;
  ota_voucher_id: string;
  gross_booking_amount: number;
  commission_amount: number;
  commission_tax: number;
  adjustments_amount: number;
  settlement_amount: number;
  settlement_date: string;
  settlement_reference: string;
  reconciliation_status: 'partially_settled' | 'settled' | 'disputed';
  notes?: string;
  recorded_by: string;
  created_at: string;
}

// ==============================================================================
// TIER-2: DYNAMIC TARIFF & PRICING RULES
// ==============================================================================

export type PricingRuleType = 'weekend_surge' | 'seasonal_surge' | 'festival_surge' | 'special_discount' | 'extra_bed';

export interface PricingRule {
  id: string;
  name: string;
  description: string;
  rule_type: PricingRuleType;
  adjustment_type: 'percentage' | 'fixed_amount';
  adjustment_value: number; // e.g. +15 for 15% or +500 for fixed ₹500
  applies_to_categories: string[]; // ['all'] or array of category_ids
  start_date?: string; // YYYY-MM-DD
  end_date?: string; // YYYY-MM-DD
  days_of_week?: number[]; // [5, 6] for Fri, Sat
  is_active: boolean;
  created_at: string;
}

// ==============================================================================
// TIER-3: GENERAL LEDGER DOUBLE-ENTRY ACCOUNTING
// ==============================================================================

export type AccountCategory = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface GLAccount {
  code: string; // e.g. '1010'
  name: string;
  category: AccountCategory;
  description?: string;
  balance: number;
  currency: string;
  is_active: boolean;
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description?: string;
}

export interface JournalEntry {
  id: string;
  entry_number: string; // e.g. 'JE-2026-0001'
  date: string; // YYYY-MM-DD
  reference: string; // e.g. Booking ref, Shift id, or Invoice
  description: string;
  lines: JournalLine[];
  total_debit: number;
  total_credit: number;
  is_balanced: boolean;
  is_posted: boolean;
  created_by: string;
  created_at: string;
}

export interface NightAuditSettings {
  id: string;
  hotel_id: string;
  enabled: boolean;
  execution_time: string; // '00:00'
  timezone: string; // 'Asia/Kolkata'
  email_enabled: boolean;
  whatsapp_enabled: boolean;
  updated_at: string;
}

export interface NightAuditRecipient {
  id: string;
  channel: 'email' | 'whatsapp';
  is_active: boolean;
  role?: string;
  created_by?: string;

  // PMS / UI shorthand fields
  name?: string;
  address?: string;

  // DB schema fields
  recipient_name?: string;
  recipient_address?: string; // email address or phone number
  hotel_id?: string;
  consent_status?: 'pending' | 'granted' | 'revoked';
  created_at?: string;
  updated_at?: string;
}

export type NightAuditStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'exception';

export interface NightAuditRun {
  id: string;
  hotel_id: string;
  business_date: string;
  status: NightAuditStatus;
  started_at: string;
  completed_at?: string;
  error_details?: string;
  report_version: string;
}

export interface NightAuditReport {
  id: string;
  audit_run_id: string;
  report_data: any; // Financial/Occupancy JSON snapshot
  pdf_storage_path: string;
  generated_at: string;
  finalized_at: string;
}

export interface NightAuditDelivery {
  id: string;
  audit_run_id: string;
  recipient_id: string;
  channel: 'email' | 'whatsapp';
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  provider_message_id?: string;
  last_error?: string;
  sent_at?: string;
  delivered_at?: string;
}

export interface NightAuditExecutionLog {
  id: string;
  audit_run_id: string;
  event_type: string;
  event_details: string;
  created_at: string;
}

export type AuditActionCategory = 
  | 'booking'
  | 'room'
  | 'payment'
  | 'housekeeping'
  | 'rfid'
  | 'staff'
  | 'shift'
  | 'system'
  | 'finance'
  | 'cashbook'
  | 'accounting'
  | 'pricing'
  | 'maintenance'
  | 'security'
  | 'channel';

export interface AuditLogEntry {
  id: string;
  action: string;

  // CamelCase fields (PMS / Repository)
  timestamp?: string;
  userId?: string;
  userName?: string;
  userRole?: string;
  entityType?: AuditActionCategory;
  entityId?: string;
  details?: string;
  previousValue?: any;
  newValue?: any;
  ipAddress?: string;

  // Snake_case aliases (PostgreSQL / Audit API)
  user_id?: string;
  user_name?: string;
  role?: string;
  category?: AuditActionCategory;
  entity_type?: string;
  entity_id?: string;
  previous_value?: any;
  new_value?: any;
  ip_address?: string;
  created_at?: string;
}

// ==============================================================================
// TIER-3: STAFF ATTENDANCE & SHIFT ROSTER
// ==============================================================================

export type ShiftType = 'morning' | 'evening' | 'night' | 'general';
export type AttendanceStatus = 'present' | 'late' | 'half_day' | 'absent' | 'on_duty';

export interface StaffAttendance {
  id: string;
  staff_id: string;
  staff_name: string;
  role: StaffRole;
  date: string; // YYYY-MM-DD
  shift: ShiftType;
  clock_in?: string; // ISO
  clock_out?: string; // ISO
  status: AttendanceStatus;
  work_hours?: number;
  notes?: string;
  created_at: string;
}

// ==============================================================================
// GUEST FOLIO BILLING & INCIDENTAL CHARGES
// ==============================================================================

export type FolioChargeCategory = 
  | 'extra_bed' 
  | 'laundry' 
  | 'room_service' 
  | 'late_checkout' 
  | 'early_checkin'
  | 'minibar' 
  | 'damage' 
  | 'misc'
  | 'stay_extension';

export interface FolioCharge {
  id: string;
  booking_id: string;
  booking_reference: string;
  description: string;
  category: FolioChargeCategory;
  amount: number;
  tax_rate: number; // e.g. 0.05 (5% GST)
  tax_amount: number;
  total_amount: number;
  posted_by: string;
  created_at: string;
}

// ==============================================================================
// HOUSEKEEPING TURNAROUND & INSPECTION CHECKLISTS
// ==============================================================================

export interface HousekeepingTurnaroundChecklist {
  linen_changed: boolean;
  towels_replaced: boolean;
  bathroom_sanitized: boolean;
  toiletries_restocked: boolean;
  ac_geyser_checked: boolean;
  dustbin_emptied: boolean;
  floor_mopped: boolean;
  assigned_staff_id?: string;
  assigned_staff_name?: string;
  inspection_notes?: string;
  inspected_by?: string;
  inspected_at?: string;
  completed_at?: string;
}

// ==============================================================================
// UNIFIED CUSTOMER ENQUIRIES & LEADS PIPELINE
// ==============================================================================

export type EnquiryType = 'convention' | 'general_stay';
export type EnquiryStatus = 'new' | 'contacted' | 'quotation_sent' | 'converted' | 'closed';

export interface ContactEnquiry {
  id: string;
  name: string;
  phone: string;
  email?: string;
  subject?: string;
  message: string;
  check_in_date?: string;
  check_out_date?: string;
  room_type?: string;
  adults_count?: number;
  status: EnquiryStatus;
  source: 'website_contact' | 'room_enquiry' | 'direct_phone' | 'walk_in';
  admin_notes?: string;
  created_at: string;
  updated_at?: string;
}

export interface UnifiedEnquiry {
  id: string;
  type: EnquiryType;
  reference: string;
  name: string;
  phone: string;
  email?: string;
  status: EnquiryStatus;
  event_or_checkin_date?: string;
  guest_count?: number;
  details?: string;
  quoted_amount?: number;
  admin_notes?: string;
  created_at: string;
}

// ==============================================================================
// CONVENTION HALL BANQUET QUOTE & EVENT PLANNING
// ==============================================================================

export type SeatingLayoutType = 'theater' | 'cluster' | 'classroom' | 'ushape';
export type CateringPackageType = 'veg_thali' | 'deluxe_buffet' | 'royal_feast' | 'high_tea' | 'none';

export interface ConventionQuote {
  id: string;
  quote_number: string;
  enquiry_id?: string;
  client_name: string;
  client_phone: string;
  client_email?: string;
  event_name: string;
  event_date: string;
  seating_layout: SeatingLayoutType;
  guest_count: number;
  catering_package: CateringPackageType;
  catering_rate_per_plate: number;
  hall_rental_charge: number;
  av_sound_lighting: number;
  stage_decoration: number;
  generator_diesel: number;
  subtotal: number;
  gst_rate: number; // 0.05 for banquet / services
  gst_amount: number;
  total_amount: number;
  status: 'draft' | 'sent' | 'approved' | 'rejected';
  created_by: string;
  created_at: string;
  valid_until: string;
}

export * from './rfid-history';

// ==============================================================================
// OFFLINE SYNCHRONIZATION & LOCAL DATABASE TYPES
// ==============================================================================

export type SyncOperationStatus =
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'failed_retryable'
  | 'conflict'
  | 'rejected'
  | 'needs_review';

export type SyncEntityType =
  | 'booking'
  | 'walk_in'
  | 'room_status'
  | 'housekeeping'
  | 'maintenance'
  | 'payment'
  | 'cash_shift'
  | 'expense'
  | 'attendance'
  | 'guest_form'
  | 'convention_enquiry';

export type SyncOperationType = 'create' | 'update' | 'delete';

export interface SyncOperation {
  operation_id: string; // Idempotency key
  user_id: string;
  device_id: string;
  entity_type: SyncEntityType;
  entity_id: string;
  operation_type: SyncOperationType;
  timestamp: string;
  payload: any;
  retry_count: number;
  sync_status: SyncOperationStatus;
  server_ack?: {
    acked_at: string;
    server_entity_id?: string;
    message?: string;
    response?: any;
  };
  error_message?: string;
  conflict_details?: {
    server_version?: any;
    resolution_strategy?: 'server_wins' | 'client_wins' | 'manual_review';
    resolved_at?: string;
  };
}

export interface OfflineBookingDraft {
  draft_id: string;
  created_at: string;
  updated_at: string;
  data: any;
  is_pending_sync: boolean;
  notes?: string;
}



