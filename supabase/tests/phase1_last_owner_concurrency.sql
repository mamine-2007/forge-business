-- =============================================================================
-- FORGE — Phase 1: Real 2-Session PostgreSQL Concurrency Test (Last Owner)
-- =============================================================================
-- STATUS: NOT EXECUTED in this build container (no local PostgreSQL server).
-- Run this against a disposable STAGING database with two concurrent psql
-- sessions AFTER applying migrations 20261227000001..20261227000003.
--
-- EXPECTED RESULT:
--   In EVERY scenario below, Session A succeeds (commits), Session B BLOCKS
--   on `forge_last_owner_guard:<company_id>` advisory lock until Session A
--   commits, and then Session B MUST FAIL with ERRCODE 23514
--   ('cannot_remove_last_owner'). The company MUST always retain >= 1 active Owner.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- STEP 0: Setup fixture (run ONCE in Session A, committed for the 2-session test)
--         Remember to run STEP 99 cleanup at the end!
-- -----------------------------------------------------------------------------
/*
DO $$
DECLARE
  v_owner_1 UUID := '11111111-1111-4111-8111-111111111111';
  v_owner_2 UUID := '22222222-2222-4222-8222-222222222222';
  v_comp_id UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_mem_1   UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_mem_2   UUID := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES
    (v_owner_1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'conc.o1@test.forge', '', now(), '{}', '{"full_name":"Owner One"}', now(), now()),
    (v_owner_2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'conc.o2@test.forge', '', now(), '{}', '{"full_name":"Owner Two"}', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.companies (id, name, legal_name, city, is_active)
  VALUES (v_comp_id, 'Concurrency Test Co', 'Concurrency Test S.L.', 'Madrid', true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.company_memberships (
    id, company_id, user_id, role_key, display_name, membership_status, approved_at
  ) VALUES
    (v_mem_1, v_comp_id, v_owner_1, 'owner', 'Owner One', 'active', now()),
    (v_mem_2, v_comp_id, v_owner_2, 'owner', 'Owner Two', 'active', now())
  ON CONFLICT (id) DO NOTHING;
END;
$$;
*/

-- -----------------------------------------------------------------------------
-- SCENARIO 1: Concurrent Owner DEMOTION via public.update_member_role
-- -----------------------------------------------------------------------------
-- [SESSION A]
-- BEGIN;
-- SET LOCAL role = authenticated;
-- SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
-- SELECT public.update_member_role('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'admin');
-- (HOLD — do NOT commit yet!)

-- [SESSION B] (run while Session A is still open)
-- BEGIN;
-- SET LOCAL role = authenticated;
-- SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
-- SELECT public.update_member_role('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin');
-- -> MUST WAIT (blocked on advisory xact lock forge_last_owner_guard)

-- [SESSION A]
-- COMMIT;
-- -> Immediately after Session A commits, Session B MUST RAISE:
--    ERROR:  cannot_remove_last_owner: una empresa debe conservar al menos un propietario activo.
-- [SESSION B]
-- ROLLBACK;

-- -----------------------------------------------------------------------------
-- SCENARIO 2: Concurrent Owner SUSPENSION vs DEMOTION
--   (Restore Owner Two first: as Owner One run update_member_role(v_mem_2, 'owner'))
-- -----------------------------------------------------------------------------
-- [SESSION A]
-- BEGIN;
-- SET LOCAL role = authenticated;
-- SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
-- SELECT public.set_membership_status('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'suspended');
-- (HOLD!)

-- [SESSION B] (run while Session A is still open)
-- BEGIN;
-- SET LOCAL role = authenticated;
-- SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
-- SELECT public.update_member_role('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'employee');
-- -> MUST WAIT, then FAIL with ERRCODE 23514 ('cannot_remove_last_owner') after Session A commits!

-- [SESSION A]
-- COMMIT;
-- [SESSION B]
-- ROLLBACK;

-- -----------------------------------------------------------------------------
-- SCENARIO 3: Concurrent direct DELETE on company_memberships (trigger-level)
--   (Run as superuser/postgres to prove private.prevent_last_owner_loss trigger
--    serializes even outside RPCs!)
-- -----------------------------------------------------------------------------
-- [SESSION A]
-- BEGIN;
-- DELETE FROM public.company_memberships WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
-- (HOLD!)
-- [SESSION B]
-- BEGIN;
-- DELETE FROM public.company_memberships WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
-- -> MUST WAIT on advisory xact lock, then FAIL with ERRCODE 23514 after Session A commits!
-- [SESSION A]
-- COMMIT;
-- [SESSION B]
-- ROLLBACK;

-- -----------------------------------------------------------------------------
-- VERIFY INVARIANT (after every scenario):
-- -----------------------------------------------------------------------------
-- SELECT count(*) AS active_owners
-- FROM public.company_memberships
-- WHERE company_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
--   AND role_key = 'owner'
--   AND membership_status = 'active'
--   AND user_id IS NOT NULL;
-- -> MUST be >= 1 in EVERY case!

-- -----------------------------------------------------------------------------
-- STEP 99: Automated bash runner example (staging only!)
-- -----------------------------------------------------------------------------
--   export PGURL="postgresql://postgres:<PASS>@<STAGING_HOST>:5432/postgres"
--   # Launch Session A in background holding lock for 2s, Session B immediately after:
--   psql "$PGURL" -v ON_ERROR_STOP=1 -c "BEGIN; SET LOCAL role=authenticated; SELECT set_config('request.jwt.claims','{\"sub\":\"11111111-1111-4111-8111-111111111111\",\"role\":\"authenticated\"}',true); SELECT public.update_member_role('cccccccc-cccc-4ccc-8ccc-cccccccccccc','admin'); SELECT pg_sleep(2); COMMIT;" &
--   PID_A=$!
--   sleep 0.3
--   psql "$PGURL" -v ON_ERROR_STOP=1 -c "BEGIN; SET LOCAL role=authenticated; SELECT set_config('request.jwt.claims','{\"sub\":\"22222222-2222-4222-8222-222222222222\",\"role\":\"authenticated\"}',true); SELECT public.update_member_role('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','admin'); COMMIT;" ; RC_B=$?
--   wait $PID_A; RC_A=$?
--   echo "RC_A=$RC_A (expected 0), RC_B=$RC_B (expected non-zero / 23514)"
--
-- Cleanup after testing:
--   DELETE FROM public.companies WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
--   DELETE FROM auth.users WHERE id IN ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222');
