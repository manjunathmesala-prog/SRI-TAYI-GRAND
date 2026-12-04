export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startNightAuditScheduler } = await import('@/lib/services/night-audit-scheduler');
    startNightAuditScheduler();
  }
}
