const fs = require('fs');
const { Pool } = require('pg');

const envContent = fs.readFileSync('.env.local', 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) {
    dbUrl = line.split('=')[1].trim().replace(/['"]/g, '');
    break;
  }
}

const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('1. Upgrading night_audit_settings schema columns...');
    await client.query(`
      ALTER TABLE night_audit_settings ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMP WITH TIME ZONE;
      ALTER TABLE night_audit_settings ADD COLUMN IF NOT EXISTS last_failed_at TIMESTAMP WITH TIME ZONE;
      ALTER TABLE night_audit_settings ADD COLUMN IF NOT EXISTS last_error TEXT;
      ALTER TABLE night_audit_settings ADD COLUMN IF NOT EXISTS updated_by TEXT DEFAULT 'System';
    `);

    console.log('2. Enforcing DB-level scheduled audit idempotency unique index...');
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_daily_audit_scheduled_date
      ON public.daily_audit_runs (business_date)
      WHERE (run_type = 'scheduled' AND status IN ('in_progress', 'completed'));
    `);

    console.log('3. Repairing stuck last_status on night_audit_settings from latest completed run...');
    const latestRun = await client.query(`
      SELECT id, status, completed_at, started_at, error_log
      FROM daily_audit_runs
      ORDER BY started_at DESC
      LIMIT 1;
    `);

    if (latestRun.rows.length > 0) {
      const r = latestRun.rows[0];
      await client.query(
        `UPDATE night_audit_settings
         SET last_status = $1,
             last_success_at = CASE WHEN $1 = 'completed' THEN COALESCE($2, NOW()) ELSE last_success_at END,
             last_failed_at = CASE WHEN $1 = 'failed' THEN COALESCE($2, NOW()) ELSE last_failed_at END,
             last_error = $3,
             next_run_at = (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') + INTERVAL '1 day') AT TIME ZONE 'Asia/Kolkata',
             updated_at = NOW()
         WHERE id = 'stg-audit-settings';`,
        [r.status, r.completed_at || r.started_at, r.error_log || null]
      );
    }

    const updatedSettings = await client.query(`SELECT * FROM night_audit_settings WHERE id = 'stg-audit-settings';`);
    console.log('UPDATED NIGHT AUDIT SETTINGS:', updatedSettings.rows[0]);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error('Migration error:', err);
  process.exit(1);
});
