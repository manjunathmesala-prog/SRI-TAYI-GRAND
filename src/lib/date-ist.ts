/**
 * Authoritative Asia/Kolkata (IST) Date Key Utilities
 * Ensures consistent hotel business-day alignment across Vercel (UTC),
 * PostgreSQL DATE/TIMESTAMPTZ columns, APIs, and Client Dashboards.
 */

const IST_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getISTDateKey(input?: string | Date | null): string {
  if (!input) return '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return '';
    return IST_FORMATTER.format(parsed);
  }
  if (Number.isNaN(input.getTime())) return '';
  return IST_FORMATTER.format(input);
}

export function getISTTodayKey(now: Date = new Date()): string {
  return IST_FORMATTER.format(now);
}

export function getISTDaysAgoKey(days: number, now: Date = new Date()): string {
  const target = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return IST_FORMATTER.format(target);
}

export function getISTDayStartUTC(dateKey?: string): Date {
  const key = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : getISTTodayKey();
  return new Date(`${key}T00:00:00+05:30`);
}

export function getISTMonthRangeUTC(year: number, monthIndexZeroBased: number): {
  start: Date;
  end: Date;
  daysInMonth: number;
  label: string;
} {
  const mm = String(monthIndexZeroBased + 1).padStart(2, '0');
  const start = new Date(`${year}-${mm}-01T00:00:00+05:30`);
  const daysInMonth = new Date(Date.UTC(year, monthIndexZeroBased + 1, 0)).getUTCDate();
  const dd = String(daysInMonth).padStart(2, '0');
  const end = new Date(`${year}-${mm}-${dd}T23:59:59.999+05:30`);
  const label = new Date(Date.UTC(year, monthIndexZeroBased, 15)).toLocaleString('en-US', {
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
  return { start, end, daysInMonth, label };
}
