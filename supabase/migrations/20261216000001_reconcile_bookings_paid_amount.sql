-- Reconcile raw public.bookings.paid_amount and payment_status against authoritative public.payments rows
-- Ensures bookings where balance settlement was recorded (e.g., on checkout) are synced cleanly
-- without modifying any payment ledger amounts or booking totals.

BEGIN;

UPDATE public.bookings b
SET
  paid_amount = ledger.paid_sum,
  payment_status = CASE
    WHEN ledger.paid_sum >= b.total_amount AND b.total_amount > 0 THEN 'successful'
    WHEN ledger.paid_sum > 0 THEN 'partial'
    ELSE b.payment_status
  END,
  updated_at = NOW()
FROM (
  SELECT
    b2.id,
    COALESCE(SUM(p.amount), 0) AS paid_sum
  FROM public.bookings b2
  JOIN public.payments p
    ON (p.booking_id = b2.id OR p.booking_reference = b2.booking_reference)
   AND (p.status = 'successful' OR p.status IS NULL)
  WHERE b2.status != 'cancelled'
  GROUP BY b2.id
) ledger
WHERE b.id = ledger.id
  AND (
    ABS(COALESCE(b.paid_amount, 0) - ledger.paid_sum) > 0.01
    OR (ledger.paid_sum >= b.total_amount AND b.total_amount > 0 AND b.payment_status != 'successful')
    OR (ledger.paid_sum > 0 AND ledger.paid_sum < b.total_amount AND b.payment_status != 'partial')
  );

COMMIT;
