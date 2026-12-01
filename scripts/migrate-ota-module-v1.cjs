const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const repoRoot = path.resolve(__dirname, '..');
const envPath = path.join(repoRoot, '.env.local');
const envFile = fs.readFileSync(envPath, 'utf8');
const env = {};
envFile.split('\n').forEach((line) => {
  const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (match) {
    let val = (match[2] || '').trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    env[match[1]] = val;
  }
});

let connectionString = env.DATABASE_URL || env.SUPABASE_DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL not found in .env.local');
  process.exit(1);
}
connectionString = connectionString.replace(
  'db.wercvaimozbbkbwmuoct.supabase.co:5432',
  'aws-0-ap-northeast-1.pooler.supabase.com:6543'
);

const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

const DEFAULT_OTA_PLATFORMS = [
  { id: 'makemytrip', name: 'MakeMyTrip', badge: 'MMT', color: '#E41D2E', bg: '#FDF2F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'goibibo', name: 'Goibibo', badge: 'Goibibo', color: '#EC5B24', bg: '#FFF5F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'booking_com', name: 'Booking.com', badge: 'Booking.com', color: '#003580', bg: '#F0F4FA', isEnabled: true, mode: 'manual_voucher' },
  { id: 'agoda', name: 'Agoda', badge: 'Agoda', color: '#10B981', bg: '#F0FDF4', isEnabled: true, mode: 'manual_voucher' },
  { id: 'airbnb', name: 'Airbnb', badge: 'Airbnb', color: '#FF5A5F', bg: '#FFF1F2', isEnabled: true, mode: 'manual_voucher' },
  { id: 'expedia', name: 'Expedia', badge: 'Expedia', color: '#D97706', bg: '#FFFBEB', isEnabled: true, mode: 'manual_voucher' },
  { id: 'other_ota', name: 'Other OTA / Travel Agent', badge: 'OTA', color: '#7C3AED', bg: '#F5F3FF', isEnabled: true, mode: 'manual_voucher' },
];

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('--- Starting Safe OTA Booking Module Migration v1 ---');
    await client.query('BEGIN');

    // 1. Add backward-compatible OTA columns on bookings
    await client.query(`
      ALTER TABLE public.bookings
        ADD COLUMN IF NOT EXISTS ota_platform VARCHAR(64),
        ADD COLUMN IF NOT EXISTS ota_platform_name VARCHAR(128),
        ADD COLUMN IF NOT EXISTS ota_voucher_id VARCHAR(128),
        ADD COLUMN IF NOT EXISTS ota_external_confirmation_no VARCHAR(128),
        ADD COLUMN IF NOT EXISTS ota_booking_date DATE,
        ADD COLUMN IF NOT EXISTS ota_payment_responsibility VARCHAR(32),
        ADD COLUMN IF NOT EXISTS ota_payment_reference VARCHAR(128),
        ADD COLUMN IF NOT EXISTS ota_currency VARCHAR(12) DEFAULT 'INR',
        ADD COLUMN IF NOT EXISTS ota_tax_supplied BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS ota_settlement_status VARCHAR(32) DEFAULT 'not_applicable',
        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128),
        ADD COLUMN IF NOT EXISTS room_preference TEXT;
    `);

    // Add check constraints safely if absent
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_ota_payment_responsibility_check') THEN
          ALTER TABLE public.bookings
            ADD CONSTRAINT bookings_ota_payment_responsibility_check
            CHECK (ota_payment_responsibility IS NULL OR ota_payment_responsibility IN ('prepaid_by_ota', 'pay_at_hotel'));
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_ota_settlement_status_check') THEN
          ALTER TABLE public.bookings
            ADD CONSTRAINT bookings_ota_settlement_status_check
            CHECK (ota_settlement_status IS NULL OR ota_settlement_status IN ('not_applicable', 'pending', 'partially_settled', 'settled', 'disputed'));
        END IF;
      END $$;
    `);
    console.log('✓ Step 1: bookings OTA extension columns verified.');

    // 2. Create normalized public.ota_bookings table
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.ota_bookings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID UNIQUE NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
        booking_reference VARCHAR(64) NOT NULL,
        hotel_id VARCHAR(64) NOT NULL DEFAULT 'sri-tayi-grand',
        ota_platform VARCHAR(64) NOT NULL,
        ota_platform_name VARCHAR(128) NOT NULL,
        ota_voucher_id VARCHAR(128) NOT NULL,
        external_confirmation_no VARCHAR(128),
        ota_booking_date DATE,
        payment_responsibility VARCHAR(32) NOT NULL CHECK (payment_responsibility IN ('prepaid_by_ota', 'pay_at_hotel')),
        ota_payment_reference VARCHAR(128),
        currency VARCHAR(12) NOT NULL DEFAULT 'INR',
        gross_voucher_amount NUMERIC(12,2) NOT NULL CHECK (gross_voucher_amount >= 0),
        tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        tax_supplied BOOLEAN NOT NULL DEFAULT false,
        settlement_status VARCHAR(32) NOT NULL DEFAULT 'not_applicable' CHECK (settlement_status IN ('not_applicable', 'pending', 'partially_settled', 'settled', 'disputed')),
        commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        commission_tax NUMERIC(12,2) NOT NULL DEFAULT 0,
        adjustments_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        settlement_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        settlement_date DATE,
        settlement_reference VARCHAR(128),
        settlement_notes TEXT,
        reconciled_by VARCHAR(128),
        reconciled_at TIMESTAMPTZ,
        status VARCHAR(32) NOT NULL DEFAULT 'confirmed',
        idempotency_key VARCHAR(128),
        modification_history JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✓ Step 2: ota_bookings table created/verified.');

    // 3. Create public.ota_settlements audit ledger table
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.ota_settlements (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ota_booking_id UUID NOT NULL REFERENCES public.ota_bookings(id) ON DELETE CASCADE,
        booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
        booking_reference VARCHAR(64) NOT NULL,
        ota_platform VARCHAR(64) NOT NULL,
        ota_voucher_id VARCHAR(128) NOT NULL,
        gross_booking_amount NUMERIC(12,2) NOT NULL CHECK (gross_booking_amount >= 0),
        commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
        commission_tax NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_tax >= 0),
        adjustments_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        settlement_amount NUMERIC(12,2) NOT NULL CHECK (settlement_amount >= 0),
        settlement_date DATE NOT NULL,
        settlement_reference VARCHAR(128) NOT NULL,
        reconciliation_status VARCHAR(32) NOT NULL CHECK (reconciliation_status IN ('partially_settled', 'settled', 'disputed')),
        notes TEXT,
        recorded_by VARCHAR(128) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✓ Step 3: ota_settlements table created/verified.');

    // 4. Scoped duplicate voucher protection, idempotency, and performance indexes
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ota_bookings_unique_voucher
        ON public.ota_bookings (hotel_id, LOWER(ota_platform), LOWER(TRIM(ota_voucher_id)))
        WHERE status <> 'cancelled';

      CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_idempotency_key
        ON public.bookings (idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_ota_bookings_idempotency_key
        ON public.ota_bookings (idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_ota_bookings_settlement
        ON public.ota_bookings (settlement_status, ota_platform);

      CREATE INDEX IF NOT EXISTS idx_bookings_date_range_status
        ON public.bookings (category_id, check_in_date, check_out_date)
        WHERE status NOT IN ('cancelled', 'no_show', 'checked_out');

      CREATE INDEX IF NOT EXISTS idx_booking_rooms_booking_id
        ON public.booking_rooms (booking_id, category_id);
    `);
    console.log('✓ Step 4: Unique voucher, idempotency, and overlap indexes verified.');

    // 5. Row-Level Security policies matching Sri Tayi Grand model
    await client.query(`
      ALTER TABLE public.ota_bookings ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ota_settlements ENABLE ROW LEVEL SECURITY;

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ota_bookings' AND policyname = 'Staff full access to ota_bookings') THEN
          CREATE POLICY "Staff full access to ota_bookings" ON public.ota_bookings
            FOR ALL TO authenticated USING (true) WITH CHECK (true);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ota_settlements' AND policyname = 'Staff full access to ota_settlements') THEN
          CREATE POLICY "Staff full access to ota_settlements" ON public.ota_settlements
            FOR ALL TO authenticated USING (true) WITH CHECK (true);
        END IF;
      END $$;
    `);
    console.log('✓ Step 5: RLS enabled with authenticated staff policies.');

    // 6. Seed Super Admin configurable OTA platform config in integrations (if absent)
    const intCheck = await client.query(`SELECT id FROM public.integrations WHERE service_name = 'ota_platforms' LIMIT 1;`);
    if (intCheck.rows.length === 0) {
      await client.query(
        `INSERT INTO public.integrations (service_name, config, is_enabled, health_status, updated_at)
         VALUES ('ota_platforms', $1::jsonb, true, 'manual_configured', NOW());`,
        [JSON.stringify({ platforms: DEFAULT_OTA_PLATFORMS })]
      );
      console.log('✓ Step 6: Seeded ota_platforms config into integrations.');
    } else {
      console.log('✓ Step 6: Existing ota_platforms config preserved.');
    }

    // 7. Non-destructive backfill of any existing OTA bookings into ota_bookings (keeps existing financial numbers untouched)
    const existingOtas = await client.query(`
      SELECT id, booking_reference, booking_source, status, payment_status, total_amount, tax_amount, created_at
      FROM public.bookings
      WHERE LOWER(COALESCE(booking_source, '')) IN ('makemytrip', 'goibibo', 'booking_com', 'agoda', 'airbnb', 'expedia', 'ota', 'other_ota');
    `);

    let backfilled = 0;
    for (const row of existingOtas.rows) {
      const src = String(row.booking_source || 'ota').toLowerCase();
      const platformMeta = DEFAULT_OTA_PLATFORMS.find((p) => p.id === src) || DEFAULT_OTA_PLATFORMS[DEFAULT_OTA_PLATFORMS.length - 1];
      const isPayAtHotel = row.payment_status === 'pay_at_hotel' || row.payment_status === 'pending';
      const resp = isPayAtHotel ? 'pay_at_hotel' : 'prepaid_by_ota';
      const settleStatus = resp === 'prepaid_by_ota' ? 'pending' : 'not_applicable';

      await client.query(
        `UPDATE public.bookings
         SET ota_platform = COALESCE(ota_platform, $2),
             ota_platform_name = COALESCE(ota_platform_name, $3),
             ota_voucher_id = COALESCE(ota_voucher_id, $4),
             ota_payment_responsibility = COALESCE(ota_payment_responsibility, $5),
             ota_settlement_status = CASE WHEN ota_settlement_status IS NULL OR ota_settlement_status = 'not_applicable' THEN $6 ELSE ota_settlement_status END
         WHERE id = $1;`,
        [row.id, src, platformMeta.name, row.booking_reference, resp, settleStatus]
      );

      const ins = await client.query(
        `INSERT INTO public.ota_bookings (
           booking_id, booking_reference, hotel_id, ota_platform, ota_platform_name, ota_voucher_id,
           payment_responsibility, currency, gross_voucher_amount, tax_amount, tax_supplied,
           settlement_status, status, created_at, updated_at
         ) VALUES ($1, $2, 'sri-tayi-grand', $3, $4, $5, $6, 'INR', $7, $8, $9, $10, $11, $12, NOW())
         ON CONFLICT (booking_id) DO NOTHING
         RETURNING id;`,
        [
          row.id,
          row.booking_reference,
          src,
          platformMeta.name,
          row.booking_reference,
          resp,
          Number(row.total_amount) || 0,
          Number(row.tax_amount) || 0,
          Number(row.tax_amount) > 0,
          settleStatus,
          row.status || 'confirmed',
          row.created_at || new Date().toISOString(),
        ]
      );
      if (ins.rows.length > 0) backfilled++;
    }
    console.log(`✓ Step 7: Backfilled ${backfilled} historical OTA booking(s) cleanly without altering existing amounts.`);

    await client.query('COMMIT');
    console.log('--- Migration Completed Successfully ---');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Migration failed and rolled back:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
