const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const repo = path.resolve(__dirname, '..');
const envFile = fs.readFileSync(path.join(repo, '.env.local'), 'utf8');
const env = {};
envFile.split('\n').forEach(line => {
  const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (match) {
    let value = (match[2] || '').trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    env[match[1]] = value;
  }
});

let connectionString = (env.DATABASE_URL || env.SUPABASE_DATABASE_URL).replace('db.wercvaimozbbkbwmuoct.supabase.co:5432', 'aws-0-ap-northeast-1.pooler.supabase.com:6543');
const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    console.log('1. Adding idempotency and emergency handover columns to cash_shifts...');
    await client.query(`
      ALTER TABLE public.cash_shifts
      ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(150),
      ADD COLUMN IF NOT EXISTS close_idempotency_key VARCHAR(150),
      ADD COLUMN IF NOT EXISTS is_emergency_handover BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS emergency_reason TEXT,
      ADD COLUMN IF NOT EXISTS authorized_by_name TEXT;
    `);

    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_shifts_start_idempotency
      ON public.cash_shifts (idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    `);

    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_shifts_close_idempotency
      ON public.cash_shifts (close_idempotency_key)
      WHERE close_idempotency_key IS NOT NULL;
    `);

    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_single_open_cash_shift
      ON public.cash_shifts USING btree ((1))
      WHERE (status = 'open');
    `);

    console.log('2. Ensuring idempotency_key exists on cash_transactions...');
    await client.query(`
      ALTER TABLE public.cash_transactions
      ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(150);
    `);

    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_tx_idempotency
      ON public.cash_transactions (idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    `);

    console.log('3. Scoping idx_single_active_duty_manager strictly to Hotel Manager role...');
    await client.query(`DROP INDEX IF EXISTS public.idx_single_active_duty_manager;`);
    await client.query(`
      CREATE UNIQUE INDEX idx_single_active_duty_manager
      ON public.staff_attendance USING btree ((1))
      WHERE (clock_out IS NULL AND role = 'Hotel Manager');
    `);

    console.log('4. Updating fn_enforce_single_active_manager_shift trigger function...');
    await client.query(`
      CREATE OR REPLACE FUNCTION public.fn_enforce_single_active_manager_shift()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $function$
      DECLARE
          v_active_manager TEXT;
      BEGIN
          IF NEW.clock_in IS NOT NULL AND NEW.clock_out IS NULL THEN
              -- Super Admin never clocks in as staff or duty manager
              IF NEW.role = 'Super Admin' THEN
                  RAISE EXCEPTION 'ATTENDANCE_NOT_PERMITTED: Clock-in is not tracked for Super Admin accounts.';
              END IF;

              -- Enforce single active Manager on Duty exclusively for Hotel Manager role
              IF NEW.role = 'Hotel Manager' THEN
                  SELECT staff_name INTO v_active_manager
                  FROM public.staff_attendance
                  WHERE clock_in IS NOT NULL
                    AND clock_out IS NULL
                    AND role = 'Hotel Manager'
                    AND id <> NEW.id
                    AND staff_id <> NEW.staff_id
                  LIMIT 1;

                  IF v_active_manager IS NOT NULL THEN
                      RAISE EXCEPTION 'MANAGER_DUTY_COLLISION: % is currently clocked in as Manager on Duty. % must clock out before another manager can clock in.', v_active_manager, v_active_manager;
                  END IF;
              END IF;
          END IF;

          RETURN NEW;
      END;
      $function$;
    `);

    console.log('5. Upgrading public.start_manager_shift with idempotency_key support...');
    // Drop old 8-arg signature if exists so we don't have ambiguous overload
    await client.query(`DROP FUNCTION IF EXISTS public.start_manager_shift(character varying, character varying, character varying, numeric, jsonb, character varying, text, character varying);`);
    await client.query(`
      CREATE OR REPLACE FUNCTION public.start_manager_shift(
        p_staff_id character varying,
        p_staff_name character varying,
        p_role character varying,
        p_opening_float numeric,
        p_opening_denominations jsonb,
        p_shift_type character varying DEFAULT 'general'::character varying,
        p_notes text DEFAULT NULL::text,
        p_actor_name character varying DEFAULT 'Duty Manager'::character varying,
        p_idempotency_key character varying DEFAULT NULL::character varying
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      AS $function$
      DECLARE
        v_existing_idem RECORD;
        v_existing_att RECORD;
        v_existing_shift RECORD;
        v_att_id VARCHAR;
        v_shift_id VARCHAR;
        v_shift_number VARCHAR;
        v_now TIMESTAMPTZ := CLOCK_TIMESTAMP();
        v_today_date DATE := (v_now AT TIME ZONE 'Asia/Kolkata')::DATE;
        v_date_str VARCHAR;
        v_shift_count INT;
        v_created_att JSONB;
        v_created_shift JSONB;
      BEGIN
        -- Idempotency Replay Check
        IF p_idempotency_key IS NOT NULL AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN
          SELECT * INTO v_existing_idem
          FROM public.cash_shifts
          WHERE idempotency_key = p_idempotency_key
          LIMIT 1;

          IF FOUND THEN
            SELECT row_to_json(s) INTO v_created_shift FROM public.cash_shifts s WHERE s.id = v_existing_idem.id;
            IF v_existing_idem.attendance_id IS NOT NULL THEN
              SELECT row_to_json(a) INTO v_created_att FROM public.staff_attendance a WHERE a.id = v_existing_idem.attendance_id;
            END IF;
            RETURN jsonb_build_object(
              'success', true,
              'idempotentReplay', true,
              'attendance', v_created_att,
              'shift', v_created_shift
            );
          END IF;
        END IF;

        -- Validate shift type
        IF COALESCE(p_shift_type, 'general') NOT IN ('morning', 'evening', 'night', 'general') THEN
          RAISE EXCEPTION 'Invalid shift type: %', p_shift_type;
        END IF;

        IF COALESCE(p_opening_float, 0) < 0 THEN
          RAISE EXCEPTION 'Opening cash float cannot be negative.';
        END IF;

        -- Concurrency Check 1: Lock and check active manager attendance
        SELECT id, staff_id, staff_name, clock_in INTO v_existing_att
        FROM public.staff_attendance
        WHERE clock_out IS NULL AND role = 'Hotel Manager'
        LIMIT 1
        FOR UPDATE;

        IF FOUND THEN
          IF v_existing_att.staff_id = p_staff_id OR LOWER(v_existing_att.staff_name) = LOWER(p_staff_name) THEN
            v_att_id := v_existing_att.id;
            IF p_notes IS NOT NULL AND LENGTH(TRIM(p_notes)) > 0 THEN
              UPDATE public.staff_attendance
              SET notes = CASE WHEN notes IS NOT NULL AND LENGTH(TRIM(notes)) > 0 THEN notes || ' | ' || p_notes ELSE p_notes END,
                  updated_at = v_now
              WHERE id = v_att_id;
            END IF;
          ELSE
            RAISE EXCEPTION 'Manager Duty Collision: % is already clocked in on duty since %. They must clock out and close their shift before % can start a shift.',
              v_existing_att.staff_name, v_existing_att.clock_in, p_staff_name;
          END IF;
        END IF;

        -- Concurrency Check 2: Lock and verify shared cash drawer is closed
        SELECT id, shift_number, cashier_name, opened_at INTO v_existing_shift
        FROM public.cash_shifts
        WHERE status = 'open'
        LIMIT 1
        FOR UPDATE;

        IF FOUND THEN
          RAISE EXCEPTION 'Drawer Collision: Cash shift #% opened by % at % is still open. It must be closed before opening a new shift.',
            v_existing_shift.shift_number, v_existing_shift.cashier_name, v_existing_shift.opened_at;
        END IF;

        v_shift_id := 'shift-' || EXTRACT(EPOCH FROM v_now)::BIGINT || '-' || FLOOR(100 + RANDOM() * 900)::INT;
        v_date_str := TO_CHAR(v_now AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD');

        SELECT COUNT(*) + 1 INTO v_shift_count
        FROM public.cash_shifts
        WHERE TO_CHAR(opened_at AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD') = v_date_str;

        v_shift_number := 'SH-' || v_date_str || '-' || LPAD(v_shift_count::TEXT, 2, '0');

        -- 1. Insert Attendance Record if not already clocked in
        IF v_att_id IS NULL THEN
          v_att_id := 'att-' || EXTRACT(EPOCH FROM v_now)::BIGINT || '-' || FLOOR(100 + RANDOM() * 900)::INT;
          INSERT INTO public.staff_attendance (
            id, staff_id, staff_name, role, date, shift, clock_in, status, notes, created_at, updated_at
          ) VALUES (
            v_att_id,
            p_staff_id,
            p_staff_name,
            COALESCE(p_role, 'Hotel Manager'),
            v_today_date,
            COALESCE(p_shift_type, 'general'),
            v_now,
            'present',
            p_notes,
            v_now,
            v_now
          );
        END IF;

        -- 2. Insert Cash Shift Record linked to attendance
        INSERT INTO public.cash_shifts (
          id,
          shift_number,
          cashier_id,
          cashier_name,
          opened_at,
          opening_float,
          status,
          attendance_id,
          opening_denominations,
          notes,
          opened_by_name,
          opened_by_role,
          idempotency_key,
          created_at
        ) VALUES (
          v_shift_id,
          v_shift_number,
          p_staff_id,
          p_staff_name,
          v_now,
          GREATEST(0, COALESCE(p_opening_float, 0)),
          'open',
          v_att_id,
          p_opening_denominations,
          p_notes,
          p_actor_name,
          COALESCE(p_role, 'Hotel Manager'),
          NULLIF(TRIM(COALESCE(p_idempotency_key, '')), ''),
          v_now
        );

        -- 3. Write Audit Log
        INSERT INTO public.audit_logs (
          id,
          action,
          entity_name,
          entity_id,
          user_name,
          user_role,
          category,
          details,
          created_at
        ) VALUES (
          gen_random_uuid(),
          'UNIFIED_SHIFT_START',
          'shift',
          v_shift_id,
          p_actor_name,
          COALESCE(p_role, 'Hotel Manager'),
          'operations',
          'Unified shift started: ' || p_staff_name || ' clocked in for ' || COALESCE(p_shift_type, 'general') || ' shift. Cash drawer shift #' || v_shift_number || ' opened with float ' || COALESCE(p_opening_float, 0)::TEXT,
          v_now
        );

        SELECT row_to_json(a) INTO v_created_att FROM public.staff_attendance a WHERE a.id = v_att_id;
        SELECT row_to_json(s) INTO v_created_shift FROM public.cash_shifts s WHERE s.id = v_shift_id;

        RETURN jsonb_build_object(
          'success', true,
          'idempotentReplay', false,
          'attendance', v_created_att,
          'shift', v_created_shift
        );
      END;
      $function$;
    `);

    console.log('6. Upgrading public.end_manager_shift with idempotency_key & strict discrepancy check...');
    await client.query(`DROP FUNCTION IF EXISTS public.end_manager_shift(character varying, numeric, jsonb, text, text, character varying);`);
    await client.query(`
      CREATE OR REPLACE FUNCTION public.end_manager_shift(
        p_shift_id character varying,
        p_closing_cash_counted numeric,
        p_closing_denominations jsonb,
        p_handover_notes text DEFAULT NULL::text,
        p_discrepancy_reason text DEFAULT NULL::text,
        p_actor_name character varying DEFAULT 'Duty Manager'::character varying,
        p_idempotency_key character varying DEFAULT NULL::character varying
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      AS $function$
      DECLARE
        v_existing_idem RECORD;
        v_shift RECORD;
        v_att RECORD;
        v_total_cash_in NUMERIC := 0;
        v_total_cash_out NUMERIC := 0;
        v_expected_closing NUMERIC := 0;
        v_discrepancy NUMERIC := 0;
        v_work_hours NUMERIC := 0;
        v_now TIMESTAMPTZ := CLOCK_TIMESTAMP();
        v_diff_seconds NUMERIC;
        v_updated_shift JSONB;
        v_updated_att JSONB;
      BEGIN
        -- Idempotency Replay Check
        IF p_idempotency_key IS NOT NULL AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN
          SELECT * INTO v_existing_idem
          FROM public.cash_shifts
          WHERE close_idempotency_key = p_idempotency_key
          LIMIT 1;

          IF FOUND THEN
            SELECT row_to_json(s) INTO v_updated_shift FROM public.cash_shifts s WHERE s.id = v_existing_idem.id;
            IF v_existing_idem.attendance_id IS NOT NULL THEN
              SELECT row_to_json(a) INTO v_updated_att FROM public.staff_attendance a WHERE a.id = v_existing_idem.attendance_id;
              IF v_updated_att IS NOT NULL THEN
                v_work_hours := COALESCE((v_updated_att->>'work_hours')::NUMERIC, 0);
              END IF;
            END IF;
            RETURN jsonb_build_object(
              'success', true,
              'idempotentReplay', true,
              'shift', v_updated_shift,
              'attendance', v_updated_att,
              'financials', jsonb_build_object(
                'openingFloat', COALESCE(v_existing_idem.opening_float, 0),
                'totalCashIn', COALESCE(v_existing_idem.total_cash_in, 0),
                'totalCashOut', COALESCE(v_existing_idem.total_cash_out, 0),
                'expectedClosingCash', COALESCE(v_existing_idem.expected_closing_cash, 0),
                'closingCashCounted', COALESCE(v_existing_idem.closing_cash_counted, 0),
                'discrepancy', COALESCE(v_existing_idem.discrepancy, 0),
                'workHours', v_work_hours
              )
            );
          END IF;
        END IF;

        IF COALESCE(p_closing_cash_counted, -1) < 0 THEN
          RAISE EXCEPTION 'Counted physical cash cannot be negative.';
        END IF;

        -- Step 1: Lock and verify open cash shift
        SELECT * INTO v_shift
        FROM public.cash_shifts
        WHERE (id = p_shift_id OR shift_number = p_shift_id) AND status = 'open'
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Active cash shift not found or already closed (ID: %).', p_shift_id;
        END IF;

        -- Step 2: Lock and verify linked attendance record
        IF v_shift.attendance_id IS NOT NULL THEN
          SELECT * INTO v_att
          FROM public.staff_attendance
          WHERE id = v_shift.attendance_id AND clock_out IS NULL
          FOR UPDATE;
        ELSE
          SELECT * INTO v_att
          FROM public.staff_attendance
          WHERE (staff_id = v_shift.cashier_id OR staff_name = v_shift.cashier_name)
            AND role = 'Hotel Manager'
            AND clock_out IS NULL
          ORDER BY clock_in DESC
          LIMIT 1
          FOR UPDATE;
        END IF;

        -- Step 3: Compute total physical cash collections and payouts from cash_transactions
        SELECT COALESCE(SUM(amount), 0) INTO v_total_cash_in
        FROM public.cash_transactions
        WHERE (shift_id = v_shift.id OR shift_id = v_shift.shift_number)
          AND type = 'cash_in';

        SELECT COALESCE(SUM(amount), 0) INTO v_total_cash_out
        FROM public.cash_transactions
        WHERE (shift_id = v_shift.id OR shift_id = v_shift.shift_number)
          AND type = 'cash_out';

        -- Step 4: Calculate Expected Closing Cash and Discrepancy
        v_expected_closing := COALESCE(v_shift.opening_float, 0) + v_total_cash_in - v_total_cash_out;
        v_discrepancy := COALESCE(p_closing_cash_counted, 0) - v_expected_closing;

        IF v_discrepancy <> 0 AND (p_discrepancy_reason IS NULL OR LENGTH(TRIM(p_discrepancy_reason)) = 0) THEN
          RAISE EXCEPTION 'Discrepancy explanation is required for non-zero cash discrepancy (%).', v_discrepancy;
        END IF;

        -- Step 5: Close Cash Shift
        UPDATE public.cash_shifts
        SET
          status = 'closed',
          closed_at = v_now,
          closing_cash_counted = p_closing_cash_counted,
          closing_balance_counted = p_closing_cash_counted,
          expected_closing_cash = v_expected_closing,
          discrepancy = v_discrepancy,
          closing_discrepancy = v_discrepancy,
          total_cash_in = v_total_cash_in,
          total_cash_out = v_total_cash_out,
          closing_denominations = p_closing_denominations,
          handover_notes = p_handover_notes,
          discrepancy_reason = p_discrepancy_reason,
          closed_by_name = p_actor_name,
          closed_by_role = 'Hotel Manager',
          close_idempotency_key = NULLIF(TRIM(COALESCE(p_idempotency_key, '')), ''),
          notes = CASE 
            WHEN p_handover_notes IS NOT NULL AND notes IS NOT NULL THEN notes || ' | Close: ' || p_handover_notes
            WHEN p_handover_notes IS NOT NULL THEN p_handover_notes
            ELSE notes
          END
        WHERE id = v_shift.id;

        -- Step 6: Clock out attendance if active
        IF v_att.id IS NOT NULL THEN
          v_diff_seconds := EXTRACT(EPOCH FROM (v_now - v_att.clock_in));
          v_work_hours := ROUND((v_diff_seconds / 3600.0)::NUMERIC, 2);

          UPDATE public.staff_attendance
          SET
            clock_out = v_now,
            work_hours = v_work_hours,
            notes = CASE 
              WHEN p_handover_notes IS NOT NULL AND notes IS NOT NULL THEN notes || ' | ' || p_handover_notes
              WHEN p_handover_notes IS NOT NULL THEN p_handover_notes
              ELSE notes
            END,
            updated_at = v_now
          WHERE id = v_att.id;
        END IF;

        -- Step 7: Record Audit Log
        INSERT INTO public.audit_logs (
          id,
          action,
          entity_name,
          entity_id,
          user_name,
          user_role,
          category,
          details,
          created_at
        ) VALUES (
          gen_random_uuid(),
          'UNIFIED_SHIFT_END',
          'shift',
          v_shift.id,
          p_actor_name,
          'Hotel Manager',
          'operations',
          'Unified shift ended: Cash drawer shift #' || v_shift.shift_number || ' closed. Expected: ' || v_expected_closing::TEXT || ', Counted: ' || p_closing_cash_counted::TEXT || ', Discrepancy: ' || v_discrepancy::TEXT || '. Attendance clocked out (' || v_work_hours::TEXT || ' hrs).',
          v_now
        );

        SELECT row_to_json(s) INTO v_updated_shift FROM public.cash_shifts s WHERE s.id = v_shift.id;
        IF v_att.id IS NOT NULL THEN
          SELECT row_to_json(a) INTO v_updated_att FROM public.staff_attendance a WHERE a.id = v_att.id;
        ELSE
          v_updated_att := NULL;
        END IF;

        RETURN jsonb_build_object(
          'success', true,
          'idempotentReplay', false,
          'shift', v_updated_shift,
          'attendance', v_updated_att,
          'financials', jsonb_build_object(
            'openingFloat', COALESCE(v_shift.opening_float, 0),
            'totalCashIn', v_total_cash_in,
            'totalCashOut', v_total_cash_out,
            'expectedClosingCash', v_expected_closing,
            'closingCashCounted', p_closing_cash_counted,
            'discrepancy', v_discrepancy,
            'workHours', v_work_hours
          )
        );
      END;
      $function$;
    `);

    console.log('7. Creating public.emergency_handover_manager_shift function...');
    await client.query(`
      CREATE OR REPLACE FUNCTION public.emergency_handover_manager_shift(
        p_shift_id character varying,
        p_closing_cash_counted numeric,
        p_closing_denominations jsonb,
        p_emergency_reason text,
        p_authorized_by_name character varying,
        p_incoming_manager_id character varying DEFAULT NULL::character varying,
        p_incoming_manager_name character varying DEFAULT NULL::character varying
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      AS $function$
      DECLARE
        v_shift RECORD;
        v_att RECORD;
        v_total_cash_in NUMERIC := 0;
        v_total_cash_out NUMERIC := 0;
        v_expected_closing NUMERIC := 0;
        v_discrepancy NUMERIC := 0;
        v_work_hours NUMERIC := 0;
        v_now TIMESTAMPTZ := CLOCK_TIMESTAMP();
        v_diff_seconds NUMERIC;
        v_updated_shift JSONB;
        v_updated_att JSONB;
      BEGIN
        IF p_emergency_reason IS NULL OR LENGTH(TRIM(p_emergency_reason)) = 0 THEN
          RAISE EXCEPTION 'Emergency handover reason is strictly mandatory.';
        END IF;

        SELECT * INTO v_shift
        FROM public.cash_shifts
        WHERE (id = p_shift_id OR shift_number = p_shift_id) AND status = 'open'
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'No active open cash shift found for emergency handover (ID: %).', p_shift_id;
        END IF;

        SELECT * INTO v_att
        FROM public.staff_attendance
        WHERE (id = v_shift.attendance_id OR (staff_id = v_shift.cashier_id AND role = 'Hotel Manager'))
          AND clock_out IS NULL
        ORDER BY clock_in DESC
        LIMIT 1
        FOR UPDATE;

        SELECT COALESCE(SUM(amount), 0) INTO v_total_cash_in
        FROM public.cash_transactions
        WHERE (shift_id = v_shift.id OR shift_id = v_shift.shift_number) AND type = 'cash_in';

        SELECT COALESCE(SUM(amount), 0) INTO v_total_cash_out
        FROM public.cash_transactions
        WHERE (shift_id = v_shift.id OR shift_id = v_shift.shift_number) AND type = 'cash_out';

        v_expected_closing := COALESCE(v_shift.opening_float, 0) + v_total_cash_in - v_total_cash_out;
        v_discrepancy := COALESCE(p_closing_cash_counted, 0) - v_expected_closing;

        UPDATE public.cash_shifts
        SET
          status = 'closed',
          closed_at = v_now,
          closing_cash_counted = p_closing_cash_counted,
          closing_balance_counted = p_closing_cash_counted,
          expected_closing_cash = v_expected_closing,
          discrepancy = v_discrepancy,
          closing_discrepancy = v_discrepancy,
          total_cash_in = v_total_cash_in,
          total_cash_out = v_total_cash_out,
          closing_denominations = p_closing_denominations,
          handover_notes = 'EMERGENCY HANDOVER' || COALESCE(' to ' || p_incoming_manager_name, '') || ': ' || p_emergency_reason,
          discrepancy_reason = p_emergency_reason,
          closed_by_name = p_authorized_by_name,
          closed_by_role = 'Super Admin',
          is_emergency_handover = true,
          emergency_reason = p_emergency_reason,
          authorized_by_name = p_authorized_by_name
        WHERE id = v_shift.id;

        IF v_att.id IS NOT NULL THEN
          v_diff_seconds := EXTRACT(EPOCH FROM (v_now - v_att.clock_in));
          v_work_hours := ROUND((v_diff_seconds / 3600.0)::NUMERIC, 2);

          UPDATE public.staff_attendance
          SET
            clock_out = v_now,
            work_hours = v_work_hours,
            notes = COALESCE(notes || ' | ', '') || 'EMERGENCY HANDOVER by ' || p_authorized_by_name || ': ' || p_emergency_reason,
            updated_at = v_now
          WHERE id = v_att.id;
        END IF;

        INSERT INTO public.audit_logs (
          id, action, entity_name, entity_id, user_name, user_role, category, details, created_at
        ) VALUES (
          gen_random_uuid(),
          'EMERGENCY_SHIFT_HANDOVER',
          'shift',
          v_shift.id,
          p_authorized_by_name,
          'Super Admin',
          'security',
          'Emergency handover authorized by ' || p_authorized_by_name || ' for shift #' || v_shift.shift_number || ' (Previous manager: ' || v_shift.cashier_name || COALESCE(', Incoming: ' || p_incoming_manager_name, '') || '). Expected: ' || v_expected_closing::TEXT || ', Counted: ' || p_closing_cash_counted::TEXT || ', Discrepancy: ' || v_discrepancy::TEXT || '. Reason: ' || p_emergency_reason,
          v_now
        );

        SELECT row_to_json(s) INTO v_updated_shift FROM public.cash_shifts s WHERE s.id = v_shift.id;
        IF v_att.id IS NOT NULL THEN
          SELECT row_to_json(a) INTO v_updated_att FROM public.staff_attendance a WHERE a.id = v_att.id;
        END IF;

        RETURN jsonb_build_object(
          'success', true,
          'shift', v_updated_shift,
          'attendance', v_updated_att,
          'financials', jsonb_build_object(
            'openingFloat', COALESCE(v_shift.opening_float, 0),
            'totalCashIn', v_total_cash_in,
            'totalCashOut', v_total_cash_out,
            'expectedClosingCash', v_expected_closing,
            'closingCashCounted', p_closing_cash_counted,
            'discrepancy', v_discrepancy,
            'workHours', v_work_hours
          )
        );
      END;
      $function$;
    `);

    await client.query('COMMIT');
    console.log('Migration completed cleanly!');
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
