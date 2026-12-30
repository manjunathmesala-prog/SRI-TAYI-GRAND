-- ==============================================================================
-- SRI TAYI GRAND - ROOM READINESS, RESERVATION OVERLAP & AUDIT GUARDRAILS
-- 100% Additive & Non-Destructive (No live guest booking rows mutated).
--   1. Partial indexes for fast active-booking overlap & room-number lookups.
--   2. security_invoker views (never expose via anon/PUBLIC):
--      - public.v_room_readiness_today
--      - public.v_suspect_discount_bookings
--      - public.v_overdue_and_stale_bookings
-- ==============================================================================

BEGIN;

-- 1. Fast partial index for active category/date overlap checks (Walk-In / OTA / Housekeeping)
CREATE INDEX IF NOT EXISTS idx_bookings_active_cat_dates
  ON public.bookings (category_id, check_in_date, check_out_date)
  WHERE status IN ('pending', 'confirmed', 'checked_in', 'partially_checked_in', 'partially_checked_out');

-- 2. GIN index for fast physical room overlap checks across assigned_room_numbers[]
CREATE INDEX IF NOT EXISTS idx_bookings_open_room_numbers_gin
  ON public.bookings USING GIN (assigned_room_numbers)
  WHERE status IN ('pending', 'confirmed', 'checked_in', 'partially_checked_in', 'partially_checked_out');

-- 3. Authoritative IST-today room readiness view (matches src/lib/room-availability.ts)
CREATE OR REPLACE VIEW public.v_room_readiness_today
WITH (security_invoker = true) AS
WITH today_ist AS (
  SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS d
),
room_state AS (
  SELECT
    r.id,
    r.room_number,
    rc.name AS category_name,
    r.operational_status AS raw_operational_status,
    r.housekeeping_status,
    r.is_active,
    (
      COALESCE(r.is_active, true) = false
      OR r.operational_status IN ('maintenance', 'out_of_service')
      OR EXISTS (
        SELECT 1
        FROM public.room_maintenance m
        WHERE m.room_blocked = true
          AND m.status NOT IN ('resolved', 'cancelled')
          AND (m.room_id = r.id OR m.room_number = r.room_number)
      )
    ) AS maintenance_blocked,
    in_house.booking_reference AS active_in_house_ref,
    in_house.guest_name AS active_in_house_guest,
    in_house.check_out_date AS active_in_house_check_out,
    (in_house.check_out_date IS NOT NULL AND in_house.check_out_date < t.d) AS is_overdue_in_house,
    res_today.booking_reference AS reserved_today_ref,
    res_today.guest_name AS reserved_today_guest,
    res_today.check_in_date AS reserved_today_check_in,
    res_today.check_out_date AS reserved_today_check_out
  FROM public.rooms r
  CROSS JOIN today_ist t
  LEFT JOIN public.room_categories rc ON rc.id = r.category_id
  LEFT JOIN LATERAL (
    SELECT b.booking_reference, g.full_name AS guest_name, b.check_out_date
    FROM public.bookings b
    LEFT JOIN public.guests g ON g.id = b.guest_id
    WHERE b.status IN ('checked_in', 'partially_checked_in', 'partially_checked_out')
      AND (
        b.assigned_room_number = r.room_number
        OR r.room_number = ANY(COALESCE(b.assigned_room_numbers, ARRAY[]::text[]))
      )
    ORDER BY b.check_in_date DESC, b.created_at DESC
    LIMIT 1
  ) in_house ON true
  LEFT JOIN LATERAL (
    SELECT b.booking_reference, g.full_name AS guest_name, b.check_in_date, b.check_out_date
    FROM public.bookings b
    LEFT JOIN public.guests g ON g.id = b.guest_id
    WHERE b.status IN ('pending', 'confirmed', 'partially_checked_in')
      AND b.check_in_date <= t.d
      AND b.check_out_date > t.d
      AND (
        b.assigned_room_number = r.room_number
        OR r.room_number = ANY(COALESCE(b.assigned_room_numbers, ARRAY[]::text[]))
      )
    ORDER BY b.check_in_date ASC, b.created_at ASC
    LIMIT 1
  ) res_today ON true
)
SELECT
  rs.id,
  rs.room_number,
  rs.category_name,
  rs.raw_operational_status,
  rs.housekeeping_status,
  rs.maintenance_blocked,
  rs.active_in_house_ref,
  rs.active_in_house_guest,
  rs.active_in_house_check_out,
  rs.is_overdue_in_house,
  rs.reserved_today_ref,
  rs.reserved_today_guest,
  rs.reserved_today_check_in,
  rs.reserved_today_check_out,
  CASE
    WHEN rs.maintenance_blocked THEN 'maintenance'
    WHEN rs.raw_operational_status = 'occupied' OR rs.active_in_house_ref IS NOT NULL THEN 'occupied'
    WHEN rs.raw_operational_status = 'reserved' OR rs.reserved_today_ref IS NOT NULL THEN 'reserved'
    WHEN rs.raw_operational_status = 'cleaning' OR rs.housekeeping_status NOT IN ('clean', 'inspected') THEN 'cleaning'
    ELSE 'available'
  END AS effective_status,
  (
    NOT rs.maintenance_blocked
    AND rs.raw_operational_status <> 'occupied'
    AND rs.active_in_house_ref IS NULL
    AND rs.raw_operational_status <> 'reserved'
    AND rs.reserved_today_ref IS NULL
    AND rs.raw_operational_status <> 'cleaning'
    AND rs.housekeeping_status IN ('clean', 'inspected')
  ) AS is_walkin_sellable
FROM room_state rs
ORDER BY rs.room_number;

-- 4. Audit view for bookings where Discount may have been misused for advance/due/OTA
CREATE OR REPLACE VIEW public.v_suspect_discount_bookings
WITH (security_invoker = true) AS
SELECT
  b.booking_reference,
  g.full_name AS guest_name,
  g.phone AS guest_phone,
  b.status,
  b.category_name,
  b.rooms_count,
  b.assigned_room_numbers,
  b.check_in_date,
  b.check_out_date,
  b.total_amount,
  b.paid_amount,
  b.payment_status,
  b.special_requests,
  CASE
    WHEN b.special_requests ~* 'discount[^|]*\m(adv|advance|due|bal|balance|pend|pending|part|partial|remain|remaining|deposit|token|installment)\M'
      THEN 'advance_due_in_discount'
    WHEN b.special_requests ~* 'discount[^|]*\m(mmt|makemytrip|booking\.com|goibibo|agoda|oyo|expedia|ota|online payment)\M'
      THEN 'ota_in_discount'
    WHEN b.total_amount = 0 THEN 'zero_total_stay'
    ELSE 'review'
  END AS flag_reason,
  b.created_at
FROM public.bookings b
LEFT JOIN public.guests g ON g.id = b.guest_id
WHERE b.status <> 'cancelled'
  AND (
    b.special_requests ~* 'discount[^|]*\m(adv|advance|due|bal|balance|pend|pending|part|partial|remain|remaining|deposit|token|installment|mmt|makemytrip|booking\.com|goibibo|agoda|oyo|expedia|ota|online payment)\M'
    OR (b.total_amount = 0 AND b.status IN ('confirmed', 'checked_in', 'checked_out'))
  )
ORDER BY b.created_at DESC;

-- 5. Audit view for overdue in-house stays & stale past-due reservations (IST)
CREATE OR REPLACE VIEW public.v_overdue_and_stale_bookings
WITH (security_invoker = true) AS
WITH today_ist AS (
  SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS d
)
SELECT
  b.booking_reference,
  g.full_name AS guest_name,
  b.status,
  b.category_name,
  b.rooms_count,
  b.assigned_room_numbers,
  b.check_in_date,
  b.check_out_date,
  b.total_amount,
  b.paid_amount,
  b.payment_status,
  CASE
    WHEN b.status IN ('checked_in', 'partially_checked_in') AND b.check_out_date < t.d THEN 'overdue_checkout'
    WHEN b.status IN ('pending', 'confirmed') AND b.check_out_date <= t.d THEN 'stale_unfulfilled_reservation'
  END AS issue_type
FROM public.bookings b
CROSS JOIN today_ist t
LEFT JOIN public.guests g ON g.id = b.guest_id
WHERE (
  (b.status IN ('checked_in', 'partially_checked_in') AND b.check_out_date < t.d)
  OR (b.status IN ('pending', 'confirmed') AND b.check_out_date <= t.d)
)
ORDER BY b.check_out_date ASC, b.created_at ASC;

-- Lock down views from anonymous / public access
REVOKE ALL ON public.v_room_readiness_today FROM PUBLIC, anon;
REVOKE ALL ON public.v_suspect_discount_bookings FROM PUBLIC, anon;
REVOKE ALL ON public.v_overdue_and_stale_bookings FROM PUBLIC, anon;

GRANT SELECT ON public.v_room_readiness_today TO authenticated, service_role;
GRANT SELECT ON public.v_suspect_discount_bookings TO authenticated, service_role;
GRANT SELECT ON public.v_overdue_and_stale_bookings TO authenticated, service_role;

COMMIT;
