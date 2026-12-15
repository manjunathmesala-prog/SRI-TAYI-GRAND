import { RFIDCard, RFIDAccessEvent } from '@/types';

// Browser-safe server detection
function isServerEnvironment(): boolean {
  return typeof window === 'undefined' && typeof process !== 'undefined';
}

// Lazy-initialized PostgreSQL pool for direct Supabase cloud persistence
let pgPoolInstance: any = null;

function getPgPool() {
  if (!isServerEnvironment() || process.env.VITEST || process.env.NODE_ENV === 'test') return null;
  if (pgPoolInstance) return pgPoolInstance;

  try {
    // Dynamic require so Webpack client bundles never attempt to package pg
    const { Pool } = require('pg');
    const host = process.env.SUPABASE_DB_HOST || process.env.PGHOST;
    const user = process.env.SUPABASE_DB_USER || process.env.PGUSER;
    const password = process.env.SUPABASE_DB_PASSWORD || process.env.PGPASSWORD;
    const database = process.env.SUPABASE_DB_NAME || process.env.PGDATABASE || 'postgres';
    const port = Number(process.env.SUPABASE_DB_PORT || process.env.PGPORT) || 6543;

    if (!host || !user || !password) {
      return null;
    }

    const { getPostgresSslConfig } = require('./supabase-tls');
    pgPoolInstance = new Pool({
      host,
      port,
      database,
      user,
      password,
      ssl: getPostgresSslConfig(),
      max: 3,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 8000,
    });

    pgPoolInstance.on('error', (err: any) => {
      console.warn('[SUPABASE PG POOL WARN]', err.message);
    });

    return pgPoolInstance;
  } catch (err: any) {
    console.warn('[SUPABASE PG POOL INIT WARN]', err.message);
    return null;
  }
}

/**
 * Production Live Supabase Sync for RFID Cards
 * Persists cards directly to Supabase rfid_cards table in PostgreSQL
 */
export async function syncCardToSupabase(card: RFIDCard): Promise<void> {
  if (!isServerEnvironment() || !card) return;

  const pool = getPgPool();
  if (!pool) return;

  try {
    const query = `
      INSERT INTO rfid_cards (
        card_uid, card_label, card_type, is_lifetime, holder_name, holder_role, status, activated_at, expires_at, deactivated_at, last_tap_room, last_tap_at, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      ON CONFLICT (card_uid) DO UPDATE SET
        card_label = EXCLUDED.card_label,
        card_type = EXCLUDED.card_type,
        is_lifetime = EXCLUDED.is_lifetime,
        holder_name = EXCLUDED.holder_name,
        holder_role = EXCLUDED.holder_role,
        status = EXCLUDED.status,
        activated_at = EXCLUDED.activated_at,
        expires_at = EXCLUDED.expires_at,
        deactivated_at = EXCLUDED.deactivated_at,
        last_tap_room = EXCLUDED.last_tap_room,
        last_tap_at = EXCLUDED.last_tap_at,
        notes = EXCLUDED.notes,
        updated_at = NOW();
    `;

    const values = [
      card.card_uid,
      card.card_label || `Card (${card.card_uid})`,
      card.card_type || 'guest',
      Boolean(card.is_lifetime),
      card.holder_name || card.guest_name || 'Guest',
      card.holder_role || (card.card_type === 'super_admin' ? 'Super Admin' : card.card_type === 'cleaner' ? 'Housekeeping' : 'Guest'),
      card.status || 'active',
      card.activated_at ? new Date(card.activated_at) : null,
      card.expires_at ? new Date(card.expires_at) : null,
      card.deactivated_at ? new Date(card.deactivated_at) : null,
      card.last_tap_room || card.assigned_room_number || card.room_number || null,
      card.last_tap_at ? new Date(card.last_tap_at) : null,
      card.notes || null,
    ];

    await pool.query(query, values);
    console.log(`[SUPABASE CLOUD SYNC] Card ${card.card_uid} (${card.status}) recorded in Supabase`);
  } catch (err: any) {
    console.warn('[SUPABASE RFID CARD SYNC WARN]', err.message);
  }
}

/**
 * Production Live Supabase Sync for RFID Access Tap Events
 * Persists tap audits directly to Supabase rfid_access_events table
 */
export async function syncEventToSupabase(event: RFIDAccessEvent): Promise<void> {
  if (!isServerEnvironment() || !event) return;

  const pool = getPgPool();
  if (!pool) return;

  try {
    const query = `
      INSERT INTO rfid_access_events (
        room_number, device_name, event_type, action_type, card_type, holder_name, booking_reference, reason, source, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10);
    `;

    const values = [
      event.room_number || 'N/A',
      event.device_name || 'Be-Tech-BIS-57-USB-Encoder',
      event.event_type || 'access_granted',
      event.action_type || 'door_unlock',
      event.card_type || 'guest',
      event.holder_name || 'Front Desk',
      event.booking_reference || null,
      event.reason || null,
      event.source || 'encoder',
      event.occurred_at ? new Date(event.occurred_at) : new Date(),
    ];

    await pool.query(query, values);
    console.log(`[SUPABASE CLOUD SYNC] Tap event for Room ${event.room_number} (${event.event_type}) recorded in Supabase`);
  } catch (err: any) {
    console.warn('[SUPABASE RFID EVENT SYNC WARN]', err.message);
  }
}

/**
 * Production Live Supabase Sync for Deleting Cards
 */
export async function deleteCardFromSupabase(cardIdentifier: string): Promise<boolean> {
  if (!isServerEnvironment() || !cardIdentifier) return false;

  const pool = getPgPool();
  if (!pool) return false;

  try {
    const res = await pool.query(
      'DELETE FROM rfid_cards WHERE card_uid = $1 OR id::text = $1;',
      [cardIdentifier]
    );
    console.log(`[SUPABASE CLOUD SYNC] Card ${cardIdentifier} deleted from Supabase (${res.rowCount} row(s) removed)`);
    return true;
  } catch (err: any) {
    console.warn('[SUPABASE RFID DELETE WARN]', err.message);
    return false;
  }
}

/**
 * Production Live Supabase Hydration for RFID Cards
 * Fetches all registered cards from Supabase PostgreSQL
 */
export async function loadCardsFromSupabase(): Promise<RFIDCard[]> {
  if (!isServerEnvironment()) return [];
  const pool = getPgPool();
  if (!pool) return [];

  try {
    const res = await pool.query(`
      SELECT 
        id, card_uid, card_label, card_type, is_lifetime,
        holder_name, holder_role, status, activated_at, expires_at,
        deactivated_at, last_tap_room, last_tap_at, notes,
        created_at
      FROM rfid_cards
      ORDER BY created_at DESC;
    `);

    return res.rows.map((r: any) => ({
      id: String(r.id),
      card_uid: r.card_uid,
      card_label: r.card_label || `Card (${r.card_uid})`,
      card_type: r.card_type || 'guest',
      is_lifetime: Boolean(r.is_lifetime),
      holder_name: r.holder_name,
      holder_role: r.holder_role,
      status: r.status || 'active',
      activated_at: r.activated_at ? new Date(r.activated_at).toISOString() : undefined,
      expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : undefined,
      deactivated_at: r.deactivated_at ? new Date(r.deactivated_at).toISOString() : undefined,
      assigned_room_number: r.last_tap_room || undefined,
      room_number: r.last_tap_room || undefined,
      last_tap_room: r.last_tap_room || undefined,
      last_tap_at: r.last_tap_at ? new Date(r.last_tap_at).toISOString() : undefined,
      notes: r.notes || undefined,
      created_at: r.created_at ? new Date(r.created_at).toISOString() : undefined,
    }));
  } catch (err: any) {
    console.warn('[SUPABASE LOAD CARDS WARN]', err.message);
    return [];
  }
}

/**
 * Update card status directly in Supabase PostgreSQL
 */
export async function updateCardStatusInSupabase(cardIdentifier: string, status: string): Promise<boolean> {
  if (!isServerEnvironment() || !cardIdentifier) return false;
  const pool = getPgPool();
  if (!pool) return false;

  try {
    await pool.query(
      `UPDATE rfid_cards 
       SET status = $1, 
           deactivated_at = CASE WHEN $1 = 'inactive' THEN NOW() ELSE deactivated_at END,
           updated_at = NOW()
       WHERE card_uid = $2 OR id::text = $2;`,
      [status, cardIdentifier]
    );
    return true;
  } catch (err: any) {
    console.warn('[SUPABASE CARD STATUS UPDATE WARN]', err.message);
    return false;
  }
}

/**
 * Production Live Supabase Sync for RFID Tap History (Door sensor / lock taps)
 * Persists directly to Supabase rfid_tap_history table
 */
export async function syncTapHistoryToSupabase(record: {
  id: string;
  card_uid: string;
  card_type: string;
  room_number: string;
  booking_id?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  access_result: string;
  door_status: string;
  reason?: string | null;
  metadata?: any;
  tapped_at?: string | Date;
}): Promise<void> {
  if (!isServerEnvironment() || !record) return;

  const pool = getPgPool();
  if (!pool) return;

  try {
    const query = `
      INSERT INTO rfid_tap_history (
        id, card_uid, card_type, room_number, booking_id, customer_id, customer_name,
        access_result, door_status, reason, metadata, tapped_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT (id) DO UPDATE SET
        access_result = EXCLUDED.access_result,
        door_status = EXCLUDED.door_status,
        reason = EXCLUDED.reason;
    `;

    const values = [
      record.id,
      record.card_uid,
      record.card_type,
      record.room_number,
      record.booking_id || null,
      record.customer_id || null,
      record.customer_name || null,
      record.access_result,
      record.door_status,
      record.reason || null,
      JSON.stringify(record.metadata || {}),
      record.tapped_at ? new Date(record.tapped_at) : new Date(),
    ];

    await pool.query(query, values);
    console.log(`[SUPABASE CLOUD SYNC] Tap history ${record.id} for Room ${record.room_number} recorded in Supabase`);
  } catch (err: any) {
    console.warn('[SUPABASE TAP HISTORY SYNC WARN]', err.message);
  }
}

/**
 * Production Live Supabase Sync for RFID Bridge Tunnel Configuration
 * Persists the active Cloudflare / HTTPS tunnel URL to Supabase integrations table
 */
export async function saveRegisteredBridgeTunnelUrl(tunnelUrl: string): Promise<boolean> {
  if (!isServerEnvironment() || !tunnelUrl) return false;
  const pool = getPgPool();
  if (!pool) return false;
  try {
    const cleanUrl = tunnelUrl.trim().replace(/\/+$/, '');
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
      tunnel_url: cleanUrl,
      mode: 'hardware',
      port: 1,
      reader_type: 4,
      updated_at: new Date().toISOString(),
    });
    await pool.query(query, [config]);
    console.log(`[SUPABASE CLOUD SYNC] Registered RFID hardware bridge tunnel: ${cleanUrl}`);
    return true;
  } catch (err: any) {
    console.warn('[SUPABASE RFID BRIDGE SAVE WARN]', err.message);
    return false;
  }
}

/**
 * Fetch the active production bridge tunnel URL from Supabase integrations table
 */
export async function getRegisteredBridgeTunnelUrl(): Promise<string | null> {
  if (!isServerEnvironment()) return null;
  const pool = getPgPool();
  if (!pool) return null;
  try {
    const res = await pool.query(`
      SELECT config FROM integrations WHERE service_name = 'rfid_bridge' LIMIT 1
    `);
    if (res.rows.length > 0 && res.rows[0].config?.tunnel_url) {
      const url = String(res.rows[0].config.tunnel_url).trim().replace(/\/+$/, '');
      if (url.startsWith('https://') || url.startsWith('http://')) {
        return url;
      }
    }
  } catch (err: any) {
    console.warn('[SUPABASE RFID BRIDGE GET WARN]', err.message);
  }
  return null;
}


