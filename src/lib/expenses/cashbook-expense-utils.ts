import { ExpenseCategory } from '@/types';

export const EXPENSE_LINKED_CASH_CATEGORIES = [
  'expense_payout',
  'vendor_payout',
  'petty_cash',
] as const;

export const SYSTEM_LOCKED_CASH_CATEGORIES = [
  'guest_payment',
  'guest_refund',
  'correction',
] as const;

export const FOLIO_LINKED_CASH_IN_CATEGORIES = [
  'guest_payment',
  'front_desk_advance',
] as const;

export const VALID_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'laundry',
  'maintenance',
  'fnb_supplies',
  'utilities',
  'staff_welfare',
  'repairs',
  'marketing',
  'other',
];

export function isExpenseLinkedCashCategory(category?: string): boolean {
  return (EXPENSE_LINKED_CASH_CATEGORIES as readonly string[]).includes(String(category || ''));
}

export function isSystemLockedCashCategory(category?: string): boolean {
  return (SYSTEM_LOCKED_CASH_CATEGORIES as readonly string[]).includes(String(category || ''));
}

export function isProtectedCashbookLedgerEntry(entry: {
  category?: string;
  idempotency_key?: string;
}): boolean {
  if (isSystemLockedCashCategory(entry.category)) {
    return true;
  }
  return Boolean(entry.idempotency_key && entry.idempotency_key.startsWith('pay-'));
}

export function isFolioLinkedCashInCategory(
  type: 'cash_in' | 'cash_out' | string,
  category?: string
): boolean {
  return (
    type === 'cash_in' &&
    (FOLIO_LINKED_CASH_IN_CATEGORIES as readonly string[]).includes(String(category || ''))
  );
}

/**
 * Infers an operating expense GL category from an explicit override or entry reason keywords.
 */
export function inferExpenseCategory(
  explicitCategory?: string,
  reason?: string
): ExpenseCategory {
  if (
    explicitCategory &&
    (VALID_EXPENSE_CATEGORIES as readonly string[]).includes(explicitCategory)
  ) {
    return explicitCategory as ExpenseCategory;
  }

  const text = String(reason || '').toLowerCase();
  if (/(laundry|linen|dhobi|wash)/.test(text)) return 'laundry';
  if (/(diesel|generator|fuel|electric|power|water|wifi|broadband|utility|bill)/.test(text)) {
    return 'utilities';
  }
  if (/(repair|plumb|carpenter|ac |ac\b|geyser|electrician|weld)/.test(text)) return 'repairs';
  if (/(maint|clean|housekeep|broom|soap|detergent|pest)/.test(text)) return 'maintenance';
  if (/(tea|coffee|milk|kitchen|food|grocery|ration|water bottle|snack)/.test(text)) {
    return 'fnb_supplies';
  }
  if (/(staff|salary|advance|welfare|lunch|dinner|bonus|uniform)/.test(text)) {
    return 'staff_welfare';
  }
  if (/(market|banner|board|ad|print|brochure|promo)/.test(text)) return 'marketing';
  return 'other';
}

export function mapExpenseCategoryToGLCode(category?: string): '5010' | '5020' | '5030' | '5040' {
  if (category === 'laundry') return '5010';
  if (category === 'utilities') return '5020';
  if (category === 'maintenance' || category === 'repairs') return '5030';
  return '5040';
}
