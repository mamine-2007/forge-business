-- =============================================================================
-- FORGE — Phase 1: Last-Owner Concurrency Verification Suite (Turnkey)
-- Zero manual UUID placeholders required. All scenarios resolve the disposable
-- Staging fixture by email (conc.owner1@test.forge / conc.owner2@test.forge)
-- and tax_id ('B99999999').
--
-- IMPORTANT:
--   True race conditions CANNOT be proven inside a single SQL transaction.
--   Run Sections A–D ONLY against a DISPOSABLE / STAGING PostgreSQL database.
--   Use Section C (bash + psql) for automated two-session execution.
--
-- Scenarios covered:
--   1. Two simultaneous owner demotions (RPC + direct SQL trigger check)
--   2. Simultaneous suspension and demotion (status='suspended' vs role='admin')
--   3. Concurrent DELETE of both active owners
--   4. Simultaneous revocation and role change (status='revoked' vs role='manager')
--   5. REPEATABLE READ conflict check (demotion + DELETE)
--
-- Expected outcome for EVERY scenario:
--   - Exactly ONE transaction commits.
--   - The OTHER transaction waits on private.acquire_company_lock(company_id)
--     and then fails closed with ERRCODE 23514, 40001, or 42501.
--   - Active owners for the company ALWAYS remains >= 1.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION A: One-shot fixture setup (idempotent, STAGING ONLY)
-- Creates/resets company B99999999 with 2 active Owners.
-- -----------------------------------------------------------------------------
/*
BEGIN;

ALTER TABLE public.company_memberships DISABLE TRIGGER trg_prevent_last_owner_loss;
DELETE FROM public.companies WHERE tax_id = 'B99999999';
DELETE FROM auth.users WHERE email IN ('conc.owner1@test.forge', 'conc.owner2@test.forge');
ALTER TABLE public.company_memberships ENABLE TRIGGER trg_prevent_last_owner_loss;

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'conc.owner1@test.forge', '', now(), '{}', '{"full_name":"Conc Owner 1"}', now(), now()),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'conc.owner2@test.forge', '', now(), '{}', '{"full_name":"Conc Owner 2"}', now(), now());

DO $$
DECLARE
  v_owner1 UUID;
  v_owner2 UUID;
  v_comp   UUID;
BEGIN
  SELECT id INTO v_owner1 FROM auth.users WHERE email = 'conc.owner1@test.forge';
  SELECT id INTO v_owner2 FROM auth.users WHERE email = 'conc.owner2@test.forge';

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner1, 'role', 'authenticated')::text, true);

  SELECT (public.create_company_with_owner(
    'Concurrency Test Co', 'Concurrency Test S.L.', 'B99999999', '', 'Madrid', '', 'conc@test.forge', '', 21, 'Sede'
  ) ->> 'company_id')::uuid INTO v_comp;

  RESET ROLE;
  INSERT INTO public.company_memberships (
    company_id, user_id, role_key, display_name, email, membership_status, initials, color
  ) VALUES (
    v_comp, v_owner2, 'owner', 'Conc Owner 2', 'conc.owner2@test.forge', 'active', 'C2', '#17191C'
  );

  RAISE NOTICE 'FIXTURE READY: company_id=%, owner1=%, owner2=%', v_comp, v_owner1, v_owner2;
END;
$$;

COMMIT;
*/

-- -----------------------------------------------------------------------------
-- SECTION B: Copy-paste two-session SQL blocks (NO placeholders to edit)
-- Use TWO separate psql terminals. Before each scenario, reset both owners:
--
--   UPDATE public.company_memberships
--   SET role_key = 'owner', membership_status = 'active'
--   WHERE email IN ('conc.owner1@test.forge', 'conc.owner2@test.forge')
--     AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999');
-- -----------------------------------------------------------------------------

-- === SCENARIO 1: Two simultaneous owner demotions (via RPC) ===
-- Terminal A:
--   BEGIN;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM auth.users WHERE email = 'conc.owner1@test.forge'), 'role', 'authenticated')::text, true);
--   SELECT set_config('app.target_mem', (SELECT id::text FROM public.company_memberships WHERE email = 'conc.owner2@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999')), true);
--   SELECT set_config('role', 'authenticated', true);
--   SELECT public.update_member_role(current_setting('app.target_mem')::uuid, 'admin');
--   -- Pause here before COMMIT
--
-- Terminal B (blocks on advisory lock until Terminal A commits):
--   BEGIN;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM auth.users WHERE email = 'conc.owner2@test.forge'), 'role', 'authenticated')::text, true);
--   SELECT set_config('app.target_mem', (SELECT id::text FROM public.company_memberships WHERE email = 'conc.owner1@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999')), true);
--   SELECT set_config('role', 'authenticated', true);
--   SELECT public.update_member_role(current_setting('app.target_mem')::uuid, 'admin');
--   COMMIT;
--
-- Terminal A:
--   COMMIT;

-- === SCENARIO 2: Simultaneous suspension and demotion ===
-- Terminal A:
--   BEGIN;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM auth.users WHERE email = 'conc.owner1@test.forge'), 'role', 'authenticated')::text, true);
--   SELECT set_config('app.target_mem', (SELECT id::text FROM public.company_memberships WHERE email = 'conc.owner2@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999')), true);
--   SELECT set_config('role', 'authenticated', true);
--   SELECT public.set_membership_status(current_setting('app.target_mem')::uuid, 'suspended');
--
-- Terminal B:
--   BEGIN;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM auth.users WHERE email = 'conc.owner2@test.forge'), 'role', 'authenticated')::text, true);
--   SELECT set_config('app.target_mem', (SELECT id::text FROM public.company_memberships WHERE email = 'conc.owner1@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999')), true);
--   SELECT set_config('role', 'authenticated', true);
--   SELECT public.update_member_role(current_setting('app.target_mem')::uuid, 'admin');
--   COMMIT;
--
-- Terminal A:
--   COMMIT;

-- === SCENARIO 3: Concurrent DELETE of both active owners ===
-- Terminal A (as privileged user):
--   BEGIN;
--   DELETE FROM public.company_memberships WHERE email = 'conc.owner2@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999');
--
-- Terminal B (as privileged user):
--   BEGIN;
--   DELETE FROM public.company_memberships WHERE email = 'conc.owner1@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999');
--   COMMIT;
--
-- Terminal A:
--   COMMIT;

-- === SCENARIO 4: Simultaneous revocation and role change ===
-- Terminal A:
--   BEGIN;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM auth.users WHERE email = 'conc.owner1@test.forge'), 'role', 'authenticated')::text, true);
--   SELECT set_config('app.target_mem', (SELECT id::text FROM public.company_memberships WHERE email = 'conc.owner2@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999')), true);
--   SELECT set_config('role', 'authenticated', true);
--   SELECT public.set_membership_status(current_setting('app.target_mem')::uuid, 'revoked');
--
-- Terminal B:
--   BEGIN;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM auth.users WHERE email = 'conc.owner2@test.forge'), 'role', 'authenticated')::text, true);
--   SELECT set_config('app.target_mem', (SELECT id::text FROM public.company_memberships WHERE email = 'conc.owner1@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999')), true);
--   SELECT set_config('role', 'authenticated', true);
--   SELECT public.update_member_role(current_setting('app.target_mem')::uuid, 'manager');
--   COMMIT;
--
-- Terminal A:
--   COMMIT;

-- -----------------------------------------------------------------------------
-- SECTION C: Automated bash + psql runner (copy-paste once with STAGING_DB_URL)
-- Automatically creates fixture, runs ALL scenarios with 2 real psql sessions
-- (READ COMMITTED + REPEATABLE READ), verifies active_owners >= 1, and cleans up.
-- -----------------------------------------------------------------------------
/*
#!/usr/bin/env bash
set -euo pipefail
: "${STAGING_DB_URL:?Export STAGING_DB_URL first}"

cleanup() {
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
BEGIN;
ALTER TABLE public.company_memberships DISABLE TRIGGER trg_prevent_last_owner_loss;
DELETE FROM public.companies WHERE tax_id = 'B99999999';
DELETE FROM auth.users WHERE email IN ('conc.owner1@test.forge', 'conc.owner2@test.forge');
ALTER TABLE public.company_memberships ENABLE TRIGGER trg_prevent_last_owner_loss;
COMMIT;
SQL
}
trap cleanup EXIT

setup_fixture() {
  cleanup
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
BEGIN;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'conc.owner1@test.forge', '', now(), '{}', '{"full_name":"Conc Owner 1"}', now(), now()),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'conc.owner2@test.forge', '', now(), '{}', '{"full_name":"Conc Owner 2"}', now(), now());
DO $$
DECLARE v_o1 UUID; v_o2 UUID; v_c UUID;
BEGIN
  SELECT id INTO v_o1 FROM auth.users WHERE email = 'conc.owner1@test.forge';
  SELECT id INTO v_o2 FROM auth.users WHERE email = 'conc.owner2@test.forge';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o1, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  SELECT (public.create_company_with_owner('Concurrency Test Co', 'Concurrency Test S.L.', 'B99999999', '', 'Madrid', '', 'conc@test.forge', '', 21, 'Sede') ->> 'company_id')::uuid INTO v_c;
  RESET ROLE;
  INSERT INTO public.company_memberships (company_id, user_id, role_key, display_name, email, membership_status, initials, color)
  VALUES (v_c, v_o2, 'owner', 'Conc Owner 2', 'conc.owner2@test.forge', 'active', 'C2', '#17191C');
END $$;
COMMIT;
SQL
}

run_case() {
  local name="$1" iso="$2"
  setup_fixture
  local u1 u2 m1 m2 sql_a sql_b log_a log_b fail_log rc_a=0 rc_b=0 owners
  u1=$(psql "$STAGING_DB_URL" -tA -v ON_ERROR_STOP=1 -c "SELECT id FROM auth.users WHERE email = 'conc.owner1@test.forge';")
  u2=$(psql "$STAGING_DB_URL" -tA -v ON_ERROR_STOP=1 -c "SELECT id FROM auth.users WHERE email = 'conc.owner2@test.forge';")
  m1=$(psql "$STAGING_DB_URL" -tA -v ON_ERROR_STOP=1 -c "SELECT id FROM public.company_memberships WHERE email = 'conc.owner1@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999');")
  m2=$(psql "$STAGING_DB_URL" -tA -v ON_ERROR_STOP=1 -c "SELECT id FROM public.company_memberships WHERE email = 'conc.owner2@test.forge' AND company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999');")
  [[ -n "$u1" && -n "$u2" && -n "$m1" && -n "$m2" ]] || { echo "FAIL [$name]: missing fixture UUIDs"; exit 1; }

  local auth1="SELECT set_config('request.jwt.claims', json_build_object('sub','$u1','role','authenticated')::text, true); SELECT set_config('role','authenticated',true);"
  local auth2="SELECT set_config('request.jwt.claims', json_build_object('sub','$u2','role','authenticated')::text, true); SELECT set_config('role','authenticated',true);"

  case "$name" in
    1_demote_demote_rpc)
      sql_a="$auth1 SELECT public.update_member_role('$m2'::uuid,'admin');"
      sql_b="$auth2 SELECT public.update_member_role('$m1'::uuid,'admin');" ;;
    1b_demote_demote_sql_trigger|5_rr_demote_sql_trigger)
      sql_a="UPDATE public.company_memberships SET role_key='admin' WHERE id='$m2'::uuid;"
      sql_b="UPDATE public.company_memberships SET role_key='admin' WHERE id='$m1'::uuid;" ;;
    2_suspend_demote)
      sql_a="$auth1 SELECT public.set_membership_status('$m2'::uuid,'suspended');"
      sql_b="$auth2 SELECT public.update_member_role('$m1'::uuid,'admin');" ;;
    3_delete_delete|6_rr_delete_delete)
      sql_a="DELETE FROM public.company_memberships WHERE id='$m2'::uuid;"
      sql_b="DELETE FROM public.company_memberships WHERE id='$m1'::uuid;" ;;
    4_revoke_role)
      sql_a="$auth1 SELECT public.set_membership_status('$m2'::uuid,'revoked');"
      sql_b="$auth2 SELECT public.update_member_role('$m1'::uuid,'manager');" ;;
    *)
      echo "FAIL [$name]: unknown case"; exit 1 ;;
  esac

  log_a=$(mktemp); log_b=$(mktemp)

  (psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -v VERBOSITY=verbose <<SQL
BEGIN ISOLATION LEVEL $iso;
$sql_a
SELECT pg_sleep(2);
COMMIT;
SQL
  ) >"$log_a" 2>&1 &
  local pid_a=$!

  sleep 0.4

  (psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -v VERBOSITY=verbose <<SQL
BEGIN ISOLATION LEVEL $iso;
$sql_b
COMMIT;
SQL
  ) >"$log_b" 2>&1 &
  local pid_b=$!

  wait "$pid_a" || rc_a=$?
  wait "$pid_b" || rc_b=$?

  owners=$(psql "$STAGING_DB_URL" -tA -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM public.company_memberships WHERE company_id = (SELECT id FROM public.companies WHERE tax_id = 'B99999999') AND role_key = 'owner' AND membership_status = 'active' AND user_id IS NOT NULL;")

  if [[ "$owners" -lt 1 ]]; then
    echo "FAIL [$name]: active_owners=$owners"; cat "$log_a"; cat "$log_b"; rm -f "$log_a" "$log_b"; exit 1
  fi
  if [[ $rc_a -eq 0 && $rc_b -ne 0 ]]; then
    fail_log="$log_b"
  elif [[ $rc_a -ne 0 && $rc_b -eq 0 ]]; then
    fail_log="$log_a"
  else
    echo "FAIL [$name]: expected 1 pass & 1 fail (rc_a=$rc_a rc_b=$rc_b active_owners=$owners)"
    cat "$log_a"; cat "$log_b"; rm -f "$log_a" "$log_b"; exit 1
  fi
  if ! grep -qE 'ERROR:  (23514|40001|42501):' "$fail_log"; then
    echo "FAIL [$name]: failing session did not return expected SQLSTATE (23514/40001/42501)"
    cat "$fail_log"; rm -f "$log_a" "$log_b"; exit 1
  fi
  echo "PASS [$name] (rc_a=$rc_a rc_b=$rc_b active_owners=$owners)"
  rm -f "$log_a" "$log_b"
}

run_case "1_demote_demote_rpc" "READ COMMITTED"
run_case "1b_demote_demote_sql_trigger" "READ COMMITTED"
run_case "2_suspend_demote" "READ COMMITTED"
run_case "3_delete_delete" "READ COMMITTED"
run_case "4_revoke_role" "READ COMMITTED"
run_case "5_rr_demote_sql_trigger" "REPEATABLE READ"
run_case "6_rr_delete_delete" "REPEATABLE READ"

echo "ALL CONCURRENCY SCENARIOS PASSED."
*/

-- -----------------------------------------------------------------------------
-- SECTION D: Safe Staging cleanup (run alone if you executed Section A manually)
-- Disables and re-enables trg_prevent_last_owner_loss atomically in one txn.
-- -----------------------------------------------------------------------------
/*
BEGIN;
ALTER TABLE public.company_memberships DISABLE TRIGGER trg_prevent_last_owner_loss;
DELETE FROM public.companies WHERE tax_id = 'B99999999';
DELETE FROM auth.users WHERE email IN ('conc.owner1@test.forge', 'conc.owner2@test.forge');
ALTER TABLE public.company_memberships ENABLE TRIGGER trg_prevent_last_owner_loss;
COMMIT;
*/

-- -----------------------------------------------------------------------------
-- SECTION E: Structural assertion (safe to run inside single transaction/ROLLBACK)
-- Verifies that the concurrency lock function, trigger, and RPC lock paths are
-- installed correctly without executing remote side effects.
-- -----------------------------------------------------------------------------
BEGIN;

DO $$
DECLARE
  v_fn_def TEXT;
  v_prosecdef BOOLEAN;
  v_proconfig TEXT[];
  v_search_path_cfg TEXT;
  v_has_trigger BOOLEAN;
BEGIN
  -- 1. acquire_company_lock must exist, use pg_advisory_xact_lock + hashtextextended,
  --    be SECURITY DEFINER (prosecdef = true), and lock search_path to empty in pg_proc.proconfig.
  SELECT pg_get_functiondef('private.acquire_company_lock(uuid)'::regprocedure)
  INTO v_fn_def;
  ASSERT v_fn_def ILIKE '%pg_advisory_xact_lock%', 'acquire_company_lock missing pg_advisory_xact_lock';
  ASSERT v_fn_def ILIKE '%hashtextextended%', 'acquire_company_lock missing hashtextextended';

  SELECT p.prosecdef, p.proconfig
  INTO v_prosecdef, v_proconfig
  FROM pg_proc p
  WHERE p.oid = 'private.acquire_company_lock(uuid)'::regprocedure;

  ASSERT v_prosecdef IS TRUE,
    format('acquire_company_lock is not SECURITY DEFINER (prosecdef=%s, proconfig=%s)', v_prosecdef, v_proconfig);

  SELECT cfg
  INTO v_search_path_cfg
  FROM pg_catalog.unnest(coalesce(v_proconfig, ARRAY[]::text[])) AS cfg
  WHERE cfg LIKE 'search_path=%'
  LIMIT 1;

  ASSERT v_search_path_cfg IS NOT NULL,
    format('acquire_company_lock has no search_path in proconfig (proconfig=%s)', v_proconfig);

  ASSERT v_search_path_cfg IN ('search_path=""', 'search_path=', 'search_path='''''),
    format('acquire_company_lock search_path is not empty (actual=%s, proconfig=%s)', v_search_path_cfg, v_proconfig);

  -- 2. prevent_last_owner_loss must invoke acquire_company_lock AND protect REPEATABLE READ
  SELECT pg_get_functiondef('private.prevent_last_owner_loss()'::regprocedure)
  INTO v_fn_def;
  ASSERT v_fn_def ILIKE '%acquire_company_lock%', 'prevent_last_owner_loss missing acquire_company_lock';
  ASSERT v_fn_def ILIKE '%DELETE%', 'prevent_last_owner_loss missing DELETE guard';
  ASSERT v_fn_def ILIKE '%company_id <> OLD.company_id%', 'prevent_last_owner_loss missing cross-company move guard';
  ASSERT v_fn_def ILIKE '%repeatable read%', 'prevent_last_owner_loss missing REPEATABLE READ FOR UPDATE guard';

  -- 3. Trigger must fire BEFORE UPDATE OR DELETE on public.company_memberships
  SELECT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'company_memberships'
      AND t.tgname = 'trg_prevent_last_owner_loss'
      AND NOT t.tgisinternal
      AND (t.tgtype & 2) <> 0   -- BEFORE
      AND (t.tgtype & 16) <> 0  -- UPDATE
      AND (t.tgtype & 8) <> 0   -- DELETE
  ) INTO v_has_trigger;
  ASSERT v_has_trigger, 'trg_prevent_last_owner_loss missing BEFORE UPDATE OR DELETE trigger';

  -- 4. Critical RPCs must acquire company lock AND row-lock via FOR UPDATE
  FOR v_fn_def IN
    SELECT pg_get_functiondef(p.oid)
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'review_membership_request',
        'update_member_role',
        'set_membership_status',
        'update_member_permissions',
        'upsert_member_compensation',
        'update_company_settings'
      )
  LOOP
    ASSERT v_fn_def ILIKE '%acquire_company_lock%', 'RPC missing private.acquire_company_lock';
    ASSERT v_fn_def ILIKE '%FOR UPDATE%', 'RPC missing SELECT ... FOR UPDATE';
  END LOOP;

  -- 5. Invariant check on current DB: zero active companies with zero active owners
  ASSERT NOT EXISTS (
    SELECT 1
    FROM public.companies c
    WHERE c.is_active = true
      AND NOT EXISTS (
        SELECT 1
        FROM public.company_memberships m
        WHERE m.company_id = c.id
          AND m.role_key = 'owner'
          AND m.membership_status = 'active'
          AND m.user_id IS NOT NULL
      )
  ), 'Data integrity violation: found active company without an active owner';

  -- 6. Hardened Phase 1 controls: join_code_attempts FORCE RLS & owner-only company.banking.read
  ASSERT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'join_code_attempts'
      AND c.relrowsecurity IS TRUE
      AND c.relforcerowsecurity IS TRUE
  ), 'public.join_code_attempts missing ENABLE/FORCE ROW LEVEL SECURITY';

  ASSERT NOT EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    WHERE rp.role_key = 'admin'
      AND rp.permission_key = 'company.banking.read'
  ), 'admin role must NOT hold company.banking.read';

  RAISE NOTICE 'PASS STRUCTURAL CONCURRENCY CHECKS. Run Section C against STAGING_DB_URL before approving Phase 1.';
END;
$$;

ROLLBACK;
