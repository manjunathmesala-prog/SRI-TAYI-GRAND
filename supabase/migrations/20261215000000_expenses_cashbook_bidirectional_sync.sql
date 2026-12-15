-- Additive bidirectional sync columns & indexes between expenses and cash_transactions.
-- Safe for live production deployments: all new columns are nullable and paired
-- with runtime 42703 column-fallback handling in supabase-sync.ts.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE IF EXISTS public.expenses
  ADD COLUMN IF NOT EXISTS linked_cash_tx_id TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE IF EXISTS public.cash_transactions
  ADD COLUMN IF NOT EXISTS linked_expense_id TEXT,
  ADD COLUMN IF NOT EXISTS expense_category TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE INDEX IF NOT EXISTS idx_expenses_linked_cash_tx_id
  ON public.expenses (linked_cash_tx_id)
  WHERE linked_cash_tx_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_idempotency_key
  ON public.expenses (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cash_transactions_linked_expense_id
  ON public.cash_transactions (linked_expense_id)
  WHERE linked_expense_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cash_transactions_idempotency_key
  ON public.cash_transactions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Backfill links for historical cash expenses synced via exp-<expense_id>
UPDATE public.cash_transactions ct
SET
  linked_expense_id = e.id,
  expense_category = COALESCE(ct.expense_category, e.category)
FROM public.expenses e
WHERE ct.idempotency_key = ('exp-' || e.id)
  AND (
    ct.linked_expense_id IS DISTINCT FROM e.id
    OR ct.expense_category IS NULL
  );

UPDATE public.expenses e
SET linked_cash_tx_id = ct.id
FROM public.cash_transactions ct
WHERE ct.idempotency_key = ('exp-' || e.id)
  AND e.linked_cash_tx_id IS DISTINCT FROM ct.id;

COMMIT;
