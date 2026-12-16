-- Additive performance indexes for Cashbook Drawer lookups and case-insensitive booking resolution.
-- Safe for live production deployments: idempotent IF NOT EXISTS with short lock_timeout.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_bookings_lower_ref
  ON public.bookings (LOWER(booking_reference));

CREATE INDEX IF NOT EXISTS idx_cash_transactions_shift_performed
  ON public.cash_transactions (shift_id, performed_at DESC);

COMMIT;
