import { describe, it, expect } from 'vitest';
import {
  getISTDateString,
  getISTTimeParts,
  getPreviousDateStr,
  getScheduledBusinessDateIST,
} from '@/lib/services/night-audit-service';

describe('Night Audit IST Business Date & Midnight Boundary Resolution', () => {
  it('converts UTC ISO timestamps around midnight IST accurately', () => {
    // 2026-11-30T18:30:00Z is exactly 2026-12-01 00:00:00 IST
    expect(getISTDateString('2026-11-30T18:30:00.000Z')).toBe('2026-12-01');
    // 2026-11-30T18:29:59Z is 2026-11-30 23:59:59 IST
    expect(getISTDateString('2026-11-30T18:29:59.000Z')).toBe('2026-11-30');
  });

  it('preserves YYYY-MM-DD calendar strings unchanged', () => {
    expect(getISTDateString('2026-12-01')).toBe('2026-12-01');
    expect(getISTDateString('2026-11-30')).toBe('2026-11-30');
  });

  it('resolves month and year boundary previous dates accurately', () => {
    expect(getPreviousDateStr('2026-12-01')).toBe('2026-11-30');
    expect(getPreviousDateStr('2027-01-01')).toBe('2026-12-31');
    expect(getPreviousDateStr('2028-03-01')).toBe('2028-02-29'); // leap year
  });

  it('resolves 00:00 IST scheduled cron (18:30 UTC) to the just-ended hotel business day', () => {
    // Vercel cron triggers at 18:30 UTC (00:00 IST on 2026-12-01) -> audits 2026-11-30
    const midnightIST = new Date('2026-11-30T18:30:00.000Z');
    const parts = getISTTimeParts(midnightIST);
    expect(parts.dateStr).toBe('2026-12-01');
    expect(parts.hour).toBe(0);
    expect(parts.minute).toBe(0);
    expect(getScheduledBusinessDateIST(midnightIST)).toBe('2026-11-30');

    // Late Hobby cron window at 00:45 IST on 2026-12-01 -> still audits 2026-11-30
    const lateCronIST = new Date('2026-11-30T19:15:00.000Z');
    expect(getScheduledBusinessDateIST(lateCronIST)).toBe('2026-11-30');

    // Pre-midnight scheduled run at 23:55 IST on 2026-12-01 -> audits 2026-12-01
    const preMidnightIST = new Date('2026-12-01T18:25:00.000Z');
    expect(getScheduledBusinessDateIST(preMidnightIST)).toBe('2026-12-01');
  });
});
