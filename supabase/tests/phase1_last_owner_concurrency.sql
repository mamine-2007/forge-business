-- =============================================================================
-- FORGE — Phase 1: Last-Owner Concurrency Verification Suite
-- Purpose: Validates that two INDEPENDENT PostgreSQL sessions executing
--          concurrent owner-removing mutations on the same company can NEVER
--          leave the company with zero active owners.
--
-- IMPORTANT:
--   True race conditions CANNOT be proven inside a single SQL transaction.
--   Run these scenarios against a DISPOSABLE / STAGING PostgreSQL database
--   using TWO independent sessions (Session A and Session B), OR via the
--   `dblink` / `psql` harness documented below.
--
-- Scenarios covered:
--   1. Two simultaneous owner demotions (UPDATE role_key = 'admin')
--   2. Simultaneous suspension and demotion (status = 'suspended' vs role_key = 'admin')
--   3. Concurrent DELETE of both active owners
--   4. Simultaneous revocation and role change (status = 'revoked' vs role_key = 'manager')
--
-- Expected outcome for EVERY scenario:
--   - Exactly ONE transaction commits.
--   - The OTHER transaction waits on private.acquire_company_lock(company_id)
--     and then fails with:
--       * ERRCODE 23514 (cannot_remove_last_owner) under READ COMMITTED, OR
--       * ERRCODE 40001 (serialization_failure) under REPEATABLE READ / SERIALIZABLE.
--   - Post-condition ALWAYS holds:
--       SELECT count(*) FROM public.company_memberships
--        WHERE company_id = '<company_id>'
--          AND role_key = 'owner'
--          AND membership_status = 'active'
--          AND user_id IS NOT NULL
--       >= 1
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION A: Fixture setup (run once in staging before the 4 manual scenarios)
-- Replace <OWNER1_UID>, <OWNER2_UID>, <COMP_ID> with real staging UUIDs or
-- capture them from the NOTICE output below.
-- -----------------------------------------------------------------------------
/*
DO $$
DECLARE
  v_owner1 UUID := gen_random_uuid();
  v_owner2 UUID := gen_random_uuid();
  v_comp   UUID;
  v_m1     UUID;
  v_m2     UUID;
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES
    (v_owner1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'conc.owner1@test.forge', '', now(), '{}', '{"full_name":"Conc Owner 1"}', now(), now()),
    (v_owner2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'conc.owner2@test.forge', '', now(), '{}', '{"full_name":"Conc Owner 2"}', now(), now());

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner1, 'role', 'authenticated')::text, true);
  SELECT (public.create_company_with_owner(
    'Concurrency Test Co', 'Concurrency Test S.L.', 'B99999999', '', 'Madrid', '', 'conc@test.forge', '', 21, 'Sede'
  ) ->> 'company_id')::uuid INTO v_comp;

  SELECT id INTO v_m1
  FROM public.company_memberships
  WHERE company_id = v_comp AND user_id = v_owner1;

  PERFORM set_config('role', 'postgres', true);
  INSERT INTO public.company_memberships (
    company_id, user_id, role_key, display_name, email, membership_status, initials, color
  ) VALUES (
    v_comp, v_owner2, 'owner', 'Conc Owner 2', 'conc.owner2@test.forge', 'active', 'C2', '#17191C'
  ) RETURNING id INTO v_m2;

  RAISE NOTICE 'FIXTURE: company_id=%, owner1_uid=%, owner1_mem=%, owner2_uid=%, owner2_mem=%',
    v_comp, v_owner1, v_m1, v_owner2, v_m2;
END;
$$;
*/

-- -----------------------------------------------------------------------------
-- SECTION B: Manual 2-session verification matrix (run against staging fixture)
-- Before each scenario, reset both rows to role_key='owner', status='active'.
-- Execute Session A up to its pause point (BEFORE COMMIT), then execute
-- Session B (it will BLOCK on pg_advisory_xact_lock), then COMMIT Session A.
-- -----------------------------------------------------------------------------

-- === SCENARIO 1: Two simultaneous owner demotions (via RPC) ===
-- Session A:
--   BEGIN;
--   SELECT set_config('role', 'authenticated', true);
--   SELECT set_config('request.jwt.claims', '{"sub":"<OWNER1_UID>","role":"authenticated"}', true);
--   SELECT public.update_member_role('<OWNER2_MEM>', 'admin');
--   -- (Keep open, do NOT commit yet)
--
-- Session B (blocks until Session A commits, then fails with 23514 cannot_remove_last_owner):
--   BEGIN;
--   SELECT set_config('role', 'authenticated', true);
--   SELECT set_config('request.jwt.claims', '{"sub":"<OWNER2_UID>","role":"authenticated"}', true);
--   SELECT public.update_member_role('<OWNER1_MEM>', 'admin');
--   COMMIT;
--
-- Session A:
--   COMMIT;
-- Expected: Session A succeeds, Session B fails (23514). Active owners = 1.

-- === SCENARIO 2: Simultaneous suspension and demotion ===
-- Session A:
--   BEGIN;
--   SELECT set_config('role', 'authenticated', true);
--   SELECT set_config('request.jwt.claims', '{"sub":"<OWNER1_UID>","role":"authenticated"}', true);
--   SELECT public.set_membership_status('<OWNER2_MEM>', 'suspended');
--
-- Session B (blocks until Session A commits, then fails with 23514 or forbidden_roles_manage):
--   BEGIN;
--   SELECT set_config('role', 'authenticated', true);
--   SELECT set_config('request.jwt.claims', '{"sub":"<OWNER2_UID>","role":"authenticated"}', true);
--   SELECT public.update_member_role('<OWNER1_MEM>', 'admin');
--   COMMIT;
--
-- Session A:
--   COMMIT;
-- Expected: Active owners = 1.

-- === SCENARIO 3: Concurrent DELETE of both active owners (direct SQL / admin) ===
-- Session A (as postgres / privileged maintenance role):
--   BEGIN;
--   DELETE FROM public.company_memberships WHERE id = '<OWNER2_MEM>';
--
-- Session B (blocks on private.acquire_company_lock inside trg_prevent_last_owner_loss):
--   BEGIN;
--   DELETE FROM public.company_memberships WHERE id = '<OWNER1_MEM>';
--   COMMIT;
--
-- Session A:
--   COMMIT;
-- Expected: Session A succeeds, Session B raises 23514 cannot_remove_last_owner. Active owners = 1.

-- === SCENARIO 4: Simultaneous revocation and role change ===
-- Session A:
--   BEGIN;
--   SELECT set_config('role', 'authenticated', true);
--   SELECT set_config('request.jwt.claims', '{"sub":"<OWNER1_UID>","role":"authenticated"}', true);
--   SELECT public.set_membership_status('<OWNER2_MEM>', 'revoked');
--
-- Session B (blocks until Session A commits, then fails with 23514 or forbidden_roles_manage):
--   BEGIN;
--   SELECT set_config('role', 'authenticated', true);
--   SELECT set_config('request.jwt.claims', '{"sub":"<OWNER2_UID>","role":"authenticated"}', true);
--   SELECT public.update_member_role('<OWNER1_MEM>', 'manager');
--   COMMIT;
--
-- Session A:
--   COMMIT;
-- Expected: Active owners = 1.

-- -----------------------------------------------------------------------------
-- SECTION C: Automated two-session runner via psql (bash snippet — staging only)
-- Save and run locally against a disposable staging DB URL ($STAGING_DB_URL):
--
--   for scenario in demote_demote suspend_demote delete_delete revoke_role; do
--     # Start Session A holding lock for 2s before COMMIT
--     # Start Session B after 0.3s so it contends on the advisory lock
--     # Verify exactly 1 succeeded, 1 failed (23514/40001/42501), and active owners >= 1
--   done
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- SECTION D: Optional REPEATABLE READ conflict-detection check (2 sessions)
-- Repeat Scenario 1 and Scenario 3 with:
--   BEGIN ISOLATION LEVEL REPEATABLE READ;
-- Expected: Session B aborts with ERRCODE 40001 (serialization_failure) or
--           23514 (cannot_remove_last_owner). Active owners ALWAYS >= 1.
-- -----------------------------------------------------------------------------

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

  RAISE NOTICE 'PASS STRUCTURAL CONCURRENCY CHECKS. Run Sections A-D with TWO real sessions before approving Phase 1.';
END;
$$;

ROLLBACK;
