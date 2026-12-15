/**
 * Registers the active Cloudflare RFID hardware tunnel with Sri Tayi Grand Cloud.
 * Prefers authenticated HTTPS API sync (/api/rfid/bridge) and only uses PostgreSQL
 * if explicit environment variables (DATABASE_URL / SUPABASE_DB_PASSWORD) are provided.
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const tunnelUrl = process.argv[2] ? process.argv[2].trim().replace(/\/+$/, '') : null;

if (!tunnelUrl) {
  console.error('No tunnel URL provided to register-tunnel-supabase.js');
  process.exit(1);
}

function getSyncToken() {
  if (process.env.RFID_TUNNEL_SYNC_TOKEN) return process.env.RFID_TUNNEL_SYNC_TOKEN.trim();
  const keyFile = path.join(__dirname, '..', 'tunnel_sync.token');
  if (fs.existsSync(keyFile)) return fs.readFileSync(keyFile, 'utf8').trim();
  return '';
}

async function registerViaApi(token) {
  const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://sritayigrand.com')
    .trim()
    .replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/rfid/bridge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tunnel-Sync-Token': token,
    },
    body: JSON.stringify({
      action: 'register_tunnel',
      tunnelUrl,
      port: 1,
      readerType: 4,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  console.log(`[OK] Registered tunnel ${tunnelUrl} via ${baseUrl}/api/rfid/bridge`);
}

async function main() {
  const syncToken = getSyncToken();
  if (syncToken) {
    await registerViaApi(syncToken);
    return;
  }

  const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DATABASE_URL || '';
  const dbPassword = process.env.SUPABASE_DB_PASSWORD || process.env.PGPASSWORD || '';
  if (!connectionString && !dbPassword) {
    console.warn(
      '[WARN] Missing RFID_TUNNEL_SYNC_TOKEN (or tunnel_sync.token) and DATABASE_URL. Skipping cloud tunnel sync.'
    );
    return;
  }

  const pool = connectionString
    ? new Pool({ connectionString, ssl: { rejectUnauthorized: true } })
    : new Pool({
        host: process.env.SUPABASE_DB_HOST,
        port: Number(process.env.SUPABASE_DB_PORT) || 6543,
        database: process.env.SUPABASE_DB_NAME || 'postgres',
        user: process.env.SUPABASE_DB_USER,
        password: dbPassword,
        ssl: { rejectUnauthorized: true },
      });

  try {
    const query = `
      INSERT INTO integrations (
        id, service_name, config, is_enabled, health_status, last_health_check_at, updated_at
      ) VALUES (
        'e0000000-0000-0000-0000-000000000001',
        'rfid_bridge',
        $1::jsonb,
        true,
        'online',
        NOW(),
        NOW()
      )
      ON CONFLICT (service_name) DO UPDATE SET
        config = EXCLUDED.config,
        is_enabled = true,
        health_status = 'online',
        last_health_check_at = NOW(),
        updated_at = NOW();
    `;
    const config = JSON.stringify({
      tunnel_url: tunnelUrl,
      mode: 'hardware',
      port: 1,
      reader_type: 4,
      updated_at: new Date().toISOString(),
    });

    await pool.query(query, [config]);
    console.log(`[OK] Synchronized tunnel ${tunnelUrl} into PostgreSQL integrations table.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.warn('[WARN] Cloud tunnel registration failed:', err.message);
  process.exit(1);
});
