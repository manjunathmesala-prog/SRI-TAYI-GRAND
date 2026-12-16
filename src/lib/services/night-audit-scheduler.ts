import {
  NightAuditService,
  getISTTimeParts,
  getPreviousDateStr,
} from './night-audit-service';
import { loadNightAuditConfigFromSupabase } from '../db/supabase-sync';

declare global {
  var __stgNightAuditSchedulerTimer: ReturnType<typeof setInterval> | undefined;
  var __stgNightAuditSchedulerRunning: boolean | undefined;
  var __stgNightAuditCompletedKey: string | undefined;
}

/**
 * In-Process Night Audit Scheduler
 * Runs alongside Railway Cron (native backup trigger) on persistent Node/Docker/Railway
 * or local reception terminals, honoring persisted Supabase night_audit_settings.
 * DB advisory lock + uq_daily_audit_scheduled_date prevent any duplicate runs.
 */
export function startNightAuditScheduler(): void {
  if (typeof window !== 'undefined') return;
  if (global.__stgNightAuditSchedulerTimer) return;

  const auditService = new NightAuditService();

  const tick = async () => {
    if (global.__stgNightAuditSchedulerRunning) return;
    global.__stgNightAuditSchedulerRunning = true;

    try {
      const config = await loadNightAuditConfigFromSupabase();
      if (!config || !config.enabled) return;

      const [execHStr, execMStr] = String(config.execution_time || '00:00').split(':');
      const execHour = Math.min(23, Math.max(0, Number(execHStr) || 0));
      const execMinute = Math.min(59, Math.max(0, Number(execMStr) || 0));
      const execTotalMinutes = execHour * 60 + execMinute;

      const { dateStr: todayIST, totalMinutes: nowMinutes } = getISTTimeParts(new Date());

      // Determine whether nowMinutes is within the scheduled trigger window [execTotalMinutes, execTotalMinutes + 180]
      if (nowMinutes < execTotalMinutes || nowMinutes > execTotalMinutes + 180) {
        return;
      }

      // Post-midnight runs (00:00 - 05:59 IST) audit the just-ended hotel business day (yesterdayIST)
      const targetBusinessDate = execHour < 6 ? getPreviousDateStr(todayIST) : todayIST;
      const runKey = `${targetBusinessDate}|${config.execution_time || '00:00'}`;
      if (global.__stgNightAuditCompletedKey === runKey) {
        return;
      }

      const result = await auditService.runNightAudit({
        businessDate: targetBusinessDate,
        runType: 'scheduled',
        triggeredBy: `Automated Scheduler (${config.execution_time || '00:00'} IST)`,
      });

      if (result.success && !result.skipped) {
        global.__stgNightAuditCompletedKey = runKey;
      }

      if (!result.isIdempotentReplay && !result.skipped) {
        console.log(`[NIGHT AUDIT SCHEDULER] Completed scheduled audit ${result.auditId} for ${targetBusinessDate}`);
      }
    } catch (err: any) {
      console.warn('[NIGHT AUDIT SCHEDULER WARN]', err?.message || err);
    } finally {
      global.__stgNightAuditSchedulerRunning = false;
    }
  };

  // Run check every 60 seconds (lightweight query to night_audit_settings)
  global.__stgNightAuditSchedulerTimer = setInterval(tick, 60 * 1000);
  if (typeof global.__stgNightAuditSchedulerTimer.unref === 'function') {
    global.__stgNightAuditSchedulerTimer.unref();
  }
  console.log('[NIGHT AUDIT SCHEDULER] Registered 60s IST schedule watcher.');
}
