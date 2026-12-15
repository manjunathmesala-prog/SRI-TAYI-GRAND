-- ==============================================================================
-- SRI TAYI GRAND - UNIFIED OTA WALK-IN & PARTIAL ADVANCE BOOKING SUPPORT
-- Migration: 20261213000000_partial_advance_and_unified_ota_support.sql
-- Safe, additive, zero-downtime migration:
--   1. Adds 'partial' to public.bookings payment_status check constraint so
--      split advance deposits (e.g. ₹1,000 advance + ₹800 check-in balance) persist natively.
--   2. Ensures pricing_mode, nationality, city_of_origin, and purpose_of_visit columns
--      exist on public.bookings for unified OTA walk-in & future advance Form-C metadata.
--   3. Backfills active bookings with 0 < paid_amount < total_amount to 'partial'.
-- ==============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Expand bookings.payment_status CHECK constraint to allow 'partial'
ALTER TABLE public.bookings
  DROP CONSTRAINT IF EXISTS bookings_payment_status_check;

ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_payment_status_check
  CHECK (
    (payment_status)::text = ANY (
      ARRAY[
        'pending',
        'partial',
        'successful',
        'failed',
        'refunded',
        'partially_refunded',
        'pay_at_hotel'
      ]::text[]
    )
  );

-- 2. Add missing statutory & pricing metadata columns idempotently
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS pricing_mode VARCHAR(24) DEFAULT 'gst_exclusive',
  ADD COLUMN IF NOT EXISTS nationality VARCHAR(48),
  ADD COLUMN IF NOT EXISTS city_of_origin VARCHAR(120),
  ADD COLUMN IF NOT EXISTS purpose_of_visit VARCHAR(120),
  ADD COLUMN IF NOT EXISTS room_preference TEXT;

-- 3. Safely normalize any historical split-paid active bookings stuck as 'pending'
UPDATE public.bookings
SET payment_status = 'partial',
    updated_at = NOW()
WHERE status NOT IN ('cancelled')
  AND payment_status = 'pending'
  AND COALESCE(paid_amount, 0) > 0
  AND COALESCE(paid_amount, 0) < COALESCE(total_amount, 0)
  AND COALESCE(ota_payment_responsibility, '') <> 'prepaid_by_ota';

COMMIT;
