const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const CUTOVER_ID = 'CUTOVER-20261201-01';
const repoRoot = path.resolve(__dirname, '..');
const env = {};
fs.readFileSync(path.join(repoRoot, '.env.local'), 'utf8').split('\n').forEach((line) => {
  const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (m) {
    let val = (m[2] || '').trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
    env[m[1]] = val;
  }
});

const cs = (env.DATABASE_URL || env.SUPABASE_DATABASE_URL).replace(
  'db.wercvaimozbbkbwmuoct.supabase.co:5432',
  'aws-0-ap-northeast-1.pooler.supabase.com:6543'
);
const pool = new Pool({ connectionString: cs, ssl: { rejectUnauthorized: false } });

async function verify() {
  const client = await pool.connect();
  const checks = [];
  const addCheck = (name, passed, details) => {
    checks.push({ name, passed: Boolean(passed), details });
    console.log(`${passed ? 'PASS' : 'FAIL'} | ${name}: ${details}`);
  };

  try {
    // 1. Operational tables zero-row checks
    const mustBeZero = [
      'bookings', 'booking_rooms', 'booking_guests', 'booking_status_history', 'booking_holds',
      'ota_bookings', 'ota_settlements', 'stay_extensions', 'room_transfers',
      'invoices', 'payments', 'additional_charges', 'folio_charges', 'refunds',
      'cash_shifts', 'cash_transactions', 'expenses', 'daily_closings',
      'journal_entries', 'journal_lines', 'daily_audit_runs',
      'audit_dispatch_logs', 'audit_delivery_events', 'audit_exceptions',
      'audit_execution_logs', 'audit_report_files', 'audit_report_snapshots',
      'super_admin_notifications', 'notifications',
      'staff_attendance', 'staff_assignments',
      'room_maintenance', 'room_housekeeping', 'room_cleaning_sessions',
      'contact_enquiries', 'hall_enquiries', 'convention_quotes', 'hall_bookings', 'hall_payments',
      'rfid_cards', 'rfid_access_events', 'rfid_tap_history',
    ];
    for (const tbl of mustBeZero) {
      const r = await client.query(`SELECT COUNT(*)::int AS cnt FROM public."${tbl}"`);
      if (r.rows[0].cnt !== 0) {
        addCheck(`zero_${tbl}`, false, `Expected 0 rows, found ${r.rows[0].cnt}`);
      }
    }
    const nonZeroFails = checks.filter((c) => !c.passed).length;
    addCheck('all_operational_tables_zero', nonZeroFails === 0, `${mustBeZero.length} operational tables verified at 0 rows`);

    // 2. Rooms & categories
    const roomsRes = await client.query(`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE operational_status='available' AND housekeeping_status='clean' AND is_active=true)::int AS ready
      FROM public.rooms
    `);
    addCheck('rooms_25_ready', roomsRes.rows[0].total === 25 && roomsRes.rows[0].ready === 25,
      `${roomsRes.rows[0].ready}/${roomsRes.rows[0].total} rooms available & clean`);

    // 3. Retained master config & integrations
    const countsCheck = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM public.hotel_settings) AS hotel_settings,
        (SELECT COUNT(*)::int FROM public.room_categories) AS room_categories,
        (SELECT COUNT(*)::int FROM public.profiles WHERE is_active = true) AS active_profiles,
        (SELECT COUNT(*)::int FROM public.integrations) AS integrations,
        (SELECT COUNT(*)::int FROM public.rfid_devices) AS rfid_devices,
        (SELECT COUNT(*)::int FROM public.reviews) AS reviews,
        (SELECT COUNT(*)::int FROM public.night_audit_recipients) AS audit_recipients,
        (SELECT COUNT(*)::int FROM public.guests) AS guests,
        (SELECT COUNT(*)::int FROM public.audit_logs) AS audit_logs
    `);
    const mc = countsCheck.rows[0];
    addCheck('master_config_preserved',
      mc.hotel_settings === 1 && mc.room_categories === 4 && mc.active_profiles === 3 &&
      mc.integrations === 2 && mc.rfid_devices === 84 && mc.reviews === 46 &&
      mc.audit_recipients === 3 && mc.audit_logs === 1,
      JSON.stringify(mc));

    // 4. Verify no QA test guests remain
    const qaLeft = await client.query(`
      SELECT COUNT(*)::int AS cnt FROM public.guests
      WHERE full_name ILIKE '%antigravity%' OR full_name ILIKE '%test%' OR full_name ILIKE '%qa %'
         OR COALESCE(email,'') ILIKE '%@example.com' OR phone='0000000000'
    `);
    addCheck('no_qa_guests_remaining', qaLeft.rows[0].cnt === 0, `qaLeft=${qaLeft.rows[0].cnt}, retainedRealGuests=${mc.guests}`);

    // 5. Verify Archive schema & counts
    const archRes = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM archive.cutover_runs WHERE cutover_id=$1) AS cutover_runs,
        (SELECT COUNT(*)::int FROM archive.bookings WHERE cutover_id=$1) AS bookings,
        (SELECT COUNT(*)::int FROM archive.payments WHERE cutover_id=$1) AS payments,
        (SELECT COUNT(*)::int FROM archive.invoices WHERE cutover_id=$1) AS invoices,
        (SELECT COUNT(*)::int FROM archive.cash_shifts WHERE cutover_id=$1) AS cash_shifts,
        (SELECT COUNT(*)::int FROM archive.cash_transactions WHERE cutover_id=$1) AS cash_transactions,
        (SELECT COUNT(*)::int FROM archive.ota_bookings WHERE cutover_id=$1) AS ota_bookings,
        (SELECT COUNT(*)::int FROM archive.guests WHERE cutover_id=$1) AS guests,
        (SELECT COUNT(*)::int FROM archive.rooms WHERE cutover_id=$1) AS rooms,
        (SELECT COUNT(*)::int FROM archive.folio_charges WHERE cutover_id=$1) AS folio_charges
    `, [CUTOVER_ID]);
    const ar = archRes.rows[0];
    addCheck('archive_verified',
      ar.cutover_runs === 1 && ar.bookings === 78 && ar.payments === 46 && ar.invoices === 78 &&
      ar.cash_shifts === 1 && ar.cash_transactions === 58 && ar.ota_bookings === 1 &&
      ar.guests === 88 && ar.rooms === 25 && ar.folio_charges === 1,
      JSON.stringify(ar));

    // 6. Verify archive schema non-exposed privileges
    const privRes = await client.query(`
      SELECT has_schema_privilege('anon', 'archive', 'USAGE') AS anon_usage,
             has_schema_privilege('authenticated', 'archive', 'USAGE') AS auth_usage
    `);
    addCheck('archive_schema_protected', !privRes.rows[0].anon_usage && !privRes.rows[0].auth_usage,
      JSON.stringify(privRes.rows[0]));

    // 7. Verify local JSON files sync
    const localExpectZero = ['bookings.json', 'cards.json', 'cash_shifts.json', 'cash_transactions.json', 'payments.json', 'expenses.json', 'folio_charges.json', 'maintenance.json', 'staff_attendance.json'];
    let localSyncOk = true;
    for (const f of localExpectZero) {
      const arr = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data', f), 'utf8'));
      if (!Array.isArray(arr) || arr.length !== 0) localSyncOk = false;
    }
    const localGuests = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data', 'guests.json'), 'utf8'));
    const localAudits = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data', 'audit_logs.json'), 'utf8'));
    addCheck('local_json_synced', localSyncOk && localGuests.length === mc.guests && localAudits.length === 1,
      `guests.json=${localGuests.length}, audit_logs.json=${localAudits.length}`);

    // 8. Verify Backup Manifest exists
    const manifestPath = path.join(repoRoot, 'data', 'backups', 'cutover-2026-12-01', 'backup-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    addCheck('backup_manifest_verified', Object.keys(manifest.dbTables).length === 64,
      `dbTables=${Object.keys(manifest.dbTables).length}, localFiles=${Object.keys(manifest.localJsonFiles).length}`);

    // 9. Rollback-safe transactional live write tests (Manager Shift RPC + Booking + OTA + Cash + Payment + Expense)
    await client.query('BEGIN');
    const shiftStartRes = await client.query(
      `SELECT public.start_manager_shift($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) AS res`,
      [
        '50aba2e5-0000-4fbd-bb89-000000000001',
        'Hari Achari',
        'Hotel Manager',
        5600,
        JSON.stringify({ n500: 11, n100: 1 }),
        'morning',
        'Post-cutover verification probe',
        'Hari Achari',
        `probe-start-${Date.now()}`,
      ]
    );
    const createdShiftId = shiftStartRes.rows[0].res.shift.id;

    // Booking + Payment + Expense + OTA insert test inside ROLLBACK transaction
    const guestId = crypto.randomUUID();
    await client.query(
      `INSERT INTO public.guests (id, full_name, phone) VALUES ($1::uuid, 'Verify Probe', '9999999999')`,
      [guestId]
    );
    const bkId = crypto.randomUUID();
    await client.query(
      `INSERT INTO public.bookings (id, booking_reference, guest_id, check_in_date, check_out_date, adults_count, children_count, rooms_count, status, payment_status, subtotal_amount, tax_amount, total_amount, paid_amount, booking_source)
       VALUES ($1::uuid, 'PROBE-20261201', $2::uuid, '2026-12-01', '2026-12-02', 2, 0, 1, 'confirmed', 'pending', 1714, 86, 1800, 0, 'online')`,
      [bkId, guestId]
    );
    await client.query(
      `INSERT INTO public.payments (id, payment_reference, booking_id, amount, currency, payment_method, status)
       VALUES ($1::uuid, 'PROBE-PAY-1', $2::uuid, 1800, 'INR', 'cash', 'successful')`,
      [crypto.randomUUID(), bkId]
    );
    await client.query(
      `INSERT INTO public.ota_bookings (id, booking_id, booking_reference, hotel_id, ota_platform, ota_platform_name, ota_voucher_id, payment_responsibility, gross_voucher_amount, settlement_status, status)
       VALUES ($1::uuid, $2::uuid, 'PROBE-20261201', 'sri-tayi-grand', 'makemytrip', 'MakeMyTrip', 'MMT-PROBE-1', 'prepaid_by_ota', 1800, 'pending', 'confirmed')`,
      [crypto.randomUUID(), bkId]
    );
    await client.query(
      `SELECT public.end_manager_shift($1,$2,$3::jsonb,$4,$5,$6,$7) AS res`,
      [createdShiftId, 5600, JSON.stringify({ n500: 11, n100: 1 }), 'Probe end', null, 'Hari Achari', `probe-end-${Date.now()}`]
    );
    await client.query('ROLLBACK');
    addCheck('pg_write_path_probe_rollback', true, 'start_manager_shift, booking, payment, ota_bookings, and end_manager_shift succeeded and rolled back cleanly');

    // 10. Persist verification results into archive.cutover_runs
    const allPassed = checks.every((c) => c.passed);
    await client.query(
      `UPDATE archive.cutover_runs SET post_reset_validation = $1::jsonb WHERE cutover_id = $2`,
      [JSON.stringify({ verifiedAt: new Date().toISOString(), allPassed, checks }), CUTOVER_ID]
    );

    if (!allPassed) {
      console.error('SOME CHECKS FAILED');
      process.exit(1);
    }
    console.log('ALL_POST_RESET_CHECKS_PASSED:', checks.length);
  } finally {
    client.release();
    await pool.end();
  }
}

verify().catch((e) => {
  console.error('VERIFY_ERROR:', e);
  process.exit(1);
});
