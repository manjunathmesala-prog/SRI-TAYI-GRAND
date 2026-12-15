-- ==============================================================================
-- SRI TAYI GRAND - SECURITY HARDENING MIGRATION (RLS, PRIVILEGES & VIEWS)
-- Fixes:
--   1. Drops unauthenticated "Public full access to rfid_tap_history".
--   2. Enables RLS & revokes excessive anon/authenticated grants on 10 audit/stay tables.
--   3. Replaces permissive `TO authenticated USING (true)` policies with verified
--      staff / super-admin predicates backed by app_metadata or profiles table.
--   4. Enables `security_invoker = true` on security-sensitive views.
--   5. Preserves full access for `service_role` and `postgres` backend roles.
-- ==============================================================================

BEGIN;

-- 1. Role Verification Helpers (never reads spoofable user_metadata)
CREATE OR REPLACE FUNCTION public.is_hotel_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    (select auth.role()) = 'service_role'
    OR (
      (select auth.role()) = 'authenticated'
      AND (
        COALESCE(((select auth.jwt()) -> 'app_metadata' ->> 'staff_role'), '') IN (
          'Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist', 'Accounts', 'Housekeeping', 'Event Manager'
        )
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = (select auth.uid())
            AND COALESCE(p.is_active, true) = true
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_hotel_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    (select auth.role()) = 'service_role'
    OR (
      (select auth.role()) = 'authenticated'
      AND (
        COALESCE(((select auth.jwt()) -> 'app_metadata' ->> 'staff_role'), '') = 'Super Admin'
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          JOIN public.roles r ON r.id = p.role_id
          WHERE p.id = (select auth.uid())
            AND COALESCE(p.is_active, true) = true
            AND r.name IN ('Super Admin', 'SUPER_ADMIN')
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.is_hotel_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_hotel_staff() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_hotel_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_hotel_super_admin() TO authenticated, service_role;

-- 2. Enable RLS on all operational, financial, and audit tables that lacked RLS
DO $$
DECLARE
  tbl text;
  rls_tables text[] := ARRAY[
    'audit_delivery_events',
    'audit_dispatch_logs',
    'audit_exceptions',
    'audit_execution_logs',
    'audit_report_files',
    'audit_report_snapshots',
    'daily_audit_runs',
    'night_audit_recipients',
    'night_audit_settings',
    'stay_extensions',
    'rfid_tap_history'
  ];
BEGIN
  FOREACH tbl IN ARRAY rls_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    END IF;
  END LOOP;
END $$;

-- 3. Drop dangerous public/anon policy on rfid_tap_history & revoke direct anon grants
DROP POLICY IF EXISTS "Public full access to rfid_tap_history" ON public.rfid_tap_history;
DROP POLICY IF EXISTS "Authenticated users access to super_admin_notifications" ON public.super_admin_notifications;

DO $$
DECLARE
  tbl text;
  restricted_tables text[] := ARRAY[
    'additional_charges',
    'audit_delivery_events',
    'audit_dispatch_logs',
    'audit_exceptions',
    'audit_execution_logs',
    'audit_logs',
    'audit_report_files',
    'audit_report_snapshots',
    'booking_holds',
    'booking_status_history',
    'bookings',
    'cash_shifts',
    'cash_transactions',
    'convention_quotes',
    'daily_audit_runs',
    'daily_closings',
    'expenses',
    'guests',
    'hall_bookings',
    'hall_payments',
    'integrations',
    'invoices',
    'journal_entries',
    'journal_lines',
    'night_audit_recipients',
    'night_audit_settings',
    'notifications',
    'ota_bookings',
    'ota_settlements',
    'payments',
    'permissions',
    'profiles',
    'reception_kiosk_tokens',
    'refunds',
    'rfid_access_events',
    'rfid_cards',
    'rfid_devices',
    'rfid_tap_history',
    'role_permissions',
    'roles',
    'room_cleaning_sessions',
    'room_housekeeping',
    'room_maintenance',
    'room_transfers',
    'rooms',
    'staff_assignments',
    'staff_attendance',
    'stay_extensions',
    'super_admin_notifications'
  ];
BEGIN
  FOREACH tbl IN ARRAY restricted_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl);
      EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Service role full access to ' || tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        'Service role full access to ' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- Public catalog / enquiry tables: revoke write/truncate grants from anon except enquiry INSERT
DO $$
DECLARE
  tbl text;
  public_read_tables text[] := ARRAY[
    'amenities',
    'cancellation_policies',
    'convention_halls',
    'gallery_images',
    'hotel_settings',
    'reviews',
    'room_amenities',
    'room_categories',
    'room_images',
    'website_content'
  ];
BEGIN
  FOREACH tbl IN ARRAY public_read_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM anon', tbl);
      EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', tbl);
    END IF;
  END LOOP;
END $$;

-- 4. Replace overly broad `TO authenticated USING (true)` policies
-- A. Super Admin / Sensitive Security & Audit Tables
DO $$
DECLARE
  tbl text;
  super_admin_tables text[] := ARRAY[
    'audit_logs',
    'integrations',
    'reception_kiosk_tokens',
    'roles',
    'permissions',
    'role_permissions',
    'super_admin_notifications',
    'audit_delivery_events',
    'audit_dispatch_logs',
    'audit_exceptions',
    'audit_execution_logs',
    'audit_report_files',
    'audit_report_snapshots',
    'daily_audit_runs',
    'night_audit_recipients',
    'night_audit_settings'
  ];
BEGIN
  FOREACH tbl IN ARRAY super_admin_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff view ' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff can view ' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff full access to ' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Super Admin full access to ' || tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_hotel_super_admin()) WITH CHECK (public.is_hotel_super_admin())',
        'Super Admin full access to ' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- B. Operational Staff Tables
DO $$
DECLARE
  tbl text;
  staff_tables text[] := ARRAY[
    'additional_charges',
    'booking_holds',
    'booking_status_history',
    'bookings',
    'cash_shifts',
    'cash_transactions',
    'contact_enquiries',
    'convention_quotes',
    'daily_closings',
    'expenses',
    'guests',
    'hall_bookings',
    'hall_payments',
    'invoices',
    'ota_bookings',
    'ota_settlements',
    'payments',
    'refunds',
    'reviews',
    'rfid_access_events',
    'rfid_cards',
    'rfid_devices',
    'rfid_tap_history',
    'room_categories',
    'room_cleaning_sessions',
    'room_housekeeping',
    'room_maintenance',
    'room_transfers',
    'rooms',
    'staff_assignments',
    'staff_attendance',
    'stay_extensions'
  ];
BEGIN
  FOREACH tbl IN ARRAY staff_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff full access to ' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff full access to categories', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Verified staff access to ' || tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_hotel_staff()) WITH CHECK (public.is_hotel_staff())',
        'Verified staff access to ' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- Special read-only tables previously granted SELECT USING (true) to authenticated
DROP POLICY IF EXISTS "Staff read access to journal_entries" ON public.journal_entries;
CREATE POLICY "Verified staff read access to journal_entries"
  ON public.journal_entries FOR SELECT TO authenticated USING (public.is_hotel_staff());

DROP POLICY IF EXISTS "Staff read access to journal_lines" ON public.journal_lines;
CREATE POLICY "Verified staff read access to journal_lines"
  ON public.journal_lines FOR SELECT TO authenticated USING (public.is_hotel_staff());

DROP POLICY IF EXISTS "Staff view notifications" ON public.notifications;
CREATE POLICY "Verified staff view notifications"
  ON public.notifications FOR SELECT TO authenticated USING (public.is_hotel_staff());

DROP POLICY IF EXISTS "Staff view profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users view own profile or super admin" ON public.profiles;
CREATE POLICY "Users view own profile or super admin"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = (select auth.uid()) OR public.is_hotel_super_admin());

DROP POLICY IF EXISTS "Public can view reviews" ON public.reviews;
CREATE POLICY "Public can view reviews"
  ON public.reviews FOR SELECT TO public
  USING (COALESCE(is_published, true) = true);

-- 5. Enforce security_invoker = true on reporting/audit views
DO $$
BEGIN
  IF to_regclass('public.audit_recipients') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.audit_recipients SET (security_invoker = true)';
  END IF;
  IF to_regclass('public.audit_scheduler_settings') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.audit_scheduler_settings SET (security_invoker = true)';
  END IF;
END $$;

COMMIT;
