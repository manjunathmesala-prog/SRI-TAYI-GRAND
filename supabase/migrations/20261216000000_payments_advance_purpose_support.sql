-- ==============================================================================
-- SRI TAYI GRAND - PAYMENTS ADVANCE / BALANCE PURPOSE TRACKING
-- Migration: 20261216000000_payments_advance_purpose_support.sql
-- Safe, additive, idempotent, zero-downtime migration:
--   1. Adds payment_purpose ('advance' | 'balance' | 'full') to public.payments.
--   2. Enforces domain via idempotent DO $$ CHECK constraint.
--   3. Non-destructively classifies historical payments from payment_orders and
--      booking installment sequence without altering any financial amounts.
--   4. Adds lightweight indexes for booking/purpose lookups.
-- ==============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Add column idempotently
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_purpose VARCHAR(24);

-- 2. Add idempotent CHECK constraint matching public.payment_orders
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'payments_payment_purpose_check'
      AND conrelid = 'public.payments'::regclass
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_payment_purpose_check
      CHECK (
        payment_purpose IS NULL
        OR (payment_purpose)::text = ANY (ARRAY['advance', 'balance', 'full']::text[])
      );
  END IF;
END $$;

ALTER TABLE public.payments
  ALTER COLUMN payment_purpose SET DEFAULT 'full';

-- 3A. Backfill from linked Razorpay payment_orders when available
UPDATE public.payments p
SET payment_purpose = po.payment_purpose
FROM public.payment_orders po
WHERE p.payment_purpose IS NULL
  AND p.gateway_order_id IS NOT NULL
  AND po.razorpay_order_id = p.gateway_order_id
  AND po.payment_purpose IN ('advance', 'balance', 'full');

-- 3B. Deterministically classify remaining historical rows from booking payment sequence
WITH ranked_payments AS (
  SELECT
    p.id,
    p.amount,
    p.status,
    b.total_amount AS booking_total,
    b.status AS booking_status,
    ROW_NUMBER() OVER (
      PARTITION BY COALESCE(NULLIF(TRIM(p.booking_reference), ''), p.booking_id::text, p.id::text)
      ORDER BY p.paid_at NULLS LAST, p.created_at NULLS LAST, p.id
    ) AS seq_no,
    COUNT(*) OVER (
      PARTITION BY COALESCE(NULLIF(TRIM(p.booking_reference), ''), p.booking_id::text, p.id::text)
    ) AS total_count,
    COALESCE(
      SUM(CASE WHEN p.status IN ('successful', 'refunded') THEN p.amount ELSE 0 END) OVER (
        PARTITION BY COALESCE(NULLIF(TRIM(p.booking_reference), ''), p.booking_id::text, p.id::text)
        ORDER BY p.paid_at NULLS LAST, p.created_at NULLS LAST, p.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS prior_paid
  FROM public.payments p
  LEFT JOIN public.bookings b
    ON (p.booking_reference IS NOT NULL AND b.booking_reference = p.booking_reference)
    OR b.id = p.booking_id
)
UPDATE public.payments p
SET payment_purpose = CASE
  WHEN rp.prior_paid > 0 THEN 'balance'
  WHEN rp.booking_total IS NOT NULL
    AND rp.booking_total > 0
    AND rp.amount < (rp.booking_total - 0.01)
    AND COALESCE(rp.booking_status, '') <> 'cancelled' THEN 'advance'
  ELSE 'full'
END
FROM ranked_payments rp
WHERE p.id = rp.id
  AND p.payment_purpose IS NULL;

-- 4. Indexes for fast filtering & booking aggregations
CREATE INDEX IF NOT EXISTS idx_payments_booking_ref_created
  ON public.payments (booking_reference, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_purpose
  ON public.payments (payment_purpose);

COMMIT;
