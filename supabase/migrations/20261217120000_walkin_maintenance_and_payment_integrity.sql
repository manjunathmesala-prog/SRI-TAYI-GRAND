-- Additive production-safe migration for Walk-In Desk, Maintenance <-> Room sync, and Payment Booking ID linkage.
-- Uses IF NOT EXISTS and short lock_timeout to prevent blocking active transactions.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_room_maintenance_active_blocked
  ON public.room_maintenance (room_number)
  WHERE room_blocked = true AND COALESCE(status, 'open') NOT IN ('resolved', 'cancelled');

CREATE INDEX IF NOT EXISTS idx_payments_null_booking_id
  ON public.payments (LOWER(booking_reference))
  WHERE booking_id IS NULL;

-- Backfill orphaned historical payments rows whose booking_reference matches an existing booking row
UPDATE public.payments p
SET booking_id = b.id,
    booking_reference = b.booking_reference
FROM public.bookings b
WHERE p.booking_id IS NULL
  AND p.booking_reference IS NOT NULL
  AND LOWER(b.booking_reference) = LOWER(p.booking_reference);

COMMIT;
