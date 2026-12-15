-- ==============================================================================
-- SRI TAYI GRAND - CUSTOMER & STAFF PARTIAL ADVANCE PAYMENT ORDERS SUPPORT
-- Migration: 20261214000000_customer_advance_payment_orders.sql
-- Safe, additive, zero-downtime migration:
--   1. Creates persistent public.payment_orders table to store server-bound
--      payment intents ('full' | 'advance' | 'balance') so Razorpay verify &
--      webhook endpoints validate custom advances without risking ₹1 tampering.
--   2. Adds partial advance policy configuration columns to public.hotel_settings.
--   3. Applies strict Row Level Security (RLS) matching 20261210000000 hardening.
-- ==============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Create durable public.payment_orders table
CREATE TABLE IF NOT EXISTS public.payment_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_reference VARCHAR(50) NOT NULL,
    booking_id UUID REFERENCES public.bookings(id) ON DELETE CASCADE,
    razorpay_order_id VARCHAR(100) UNIQUE NOT NULL,
    receipt VARCHAR(100) NOT NULL,
    payment_purpose VARCHAR(20) NOT NULL DEFAULT 'full'
        CHECK (payment_purpose IN ('full', 'advance', 'balance')),
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
    amount_rupees NUMERIC(10, 2) NOT NULL CHECK (amount_rupees > 0),
    booking_total_rupees NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'REFUNDED')),
    guest_name VARCHAR(150),
    guest_email VARCHAR(120),
    guest_phone VARCHAR(25),
    notes JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_booking_ref
    ON public.payment_orders (booking_reference);

CREATE INDEX IF NOT EXISTS idx_payment_orders_booking_id
    ON public.payment_orders (booking_id);

CREATE INDEX IF NOT EXISTS idx_payment_orders_created_at
    ON public.payment_orders (created_at DESC);

-- Strict RLS & backend-only privileges
REVOKE ALL ON TABLE public.payment_orders FROM PUBLIC;
REVOKE ALL ON TABLE public.payment_orders FROM anon;
REVOKE ALL ON TABLE public.payment_orders FROM authenticated;
GRANT ALL ON TABLE public.payment_orders TO service_role;

ALTER TABLE public.payment_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access to payment_orders" ON public.payment_orders;
CREATE POLICY "Service role full access to payment_orders"
    ON public.payment_orders
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- 2. Add online partial advance policy configuration columns to hotel_settings
ALTER TABLE public.hotel_settings
    ADD COLUMN IF NOT EXISTS allow_partial_advance BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS min_advance_percentage NUMERIC(5, 2) NOT NULL DEFAULT 20.00,
    ADD COLUMN IF NOT EXISTS min_advance_fixed_rupees NUMERIC(10, 2) NOT NULL DEFAULT 500.00;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'hotel_settings_min_advance_percentage_check'
    ) THEN
        ALTER TABLE public.hotel_settings
            ADD CONSTRAINT hotel_settings_min_advance_percentage_check
            CHECK (min_advance_percentage >= 1 AND min_advance_percentage <= 100);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'hotel_settings_min_advance_fixed_rupees_check'
    ) THEN
        ALTER TABLE public.hotel_settings
            ADD CONSTRAINT hotel_settings_min_advance_fixed_rupees_check
            CHECK (min_advance_fixed_rupees >= 0);
    END IF;
END $$;

COMMIT;
