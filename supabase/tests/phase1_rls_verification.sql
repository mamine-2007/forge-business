-- =============================================================================
-- FORGE — Phase 1: Real PostgreSQL RLS Verification Suite (Runs inside ROLLBACK)
-- Execute in Supabase SQL Editor AFTER applying migrations 000001..000003.
-- Because everything runs inside BEGIN ... ROLLBACK, zero test data persists.
-- Verifies all 10 mandatory security assertions using real auth.uid() claims.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_owner_a   UUID := gen_random_uuid();
  v_owner_b   UUID := gen_random_uuid();
  v_admin_a   UUID := gen_random_uuid();
  v_mgr_a     UUID := gen_random_uuid();
  v_emp_a     UUID := gen_random_uuid();

  v_comp_a    UUID;
  v_comp_b    UUID;
  v_mem_owner UUID;
  v_mem_admin UUID;
  v_mem_mgr   UUID;
  v_mem_emp   UUID;
  v_join_code TEXT;
  v_count     INT;
  v_failed    BOOLEAN;
BEGIN
  -- Helper: insert fake auth users (valid only inside rolled-back transaction)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_owner_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner.a@test.forge', '', now(), '{}', '{"full_name":"Owner Madrid"}', now(), now()),
    (v_owner_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner.b@test.forge', '', now(), '{}', '{"full_name":"Owner Valencia"}', now(), now()),
    (v_admin_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.a@test.forge', '', now(), '{}', '{"full_name":"Admin Madrid"}', now(), now()),
    (v_mgr_a,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr.a@test.forge',   '', now(), '{}', '{"full_name":"Manager Madrid"}', now(), now()),
    (v_emp_a,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp.a@test.forge',   '', now(), '{}', '{"full_name":"Employee Madrid"}', now(), now());

  -- TEST 1: User creates company and becomes Owner atomically
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  SELECT (public.create_company_with_owner('Madrid Test', 'Madrid Test S.L.', 'B00000001', '', 'Madrid', '', 'm@test.es', 'ES00111122223333', 21, 'Sede Madrid') ->> 'company_id')::uuid
  INTO v_comp_a;
  ASSERT v_comp_a IS NOT NULL, 'TEST 1 FAILED: company A not created';
  SELECT id INTO v_mem_owner FROM public.company_memberships WHERE company_id = v_comp_a AND user_id = v_owner_a AND role_key = 'owner';
  ASSERT v_mem_owner IS NOT NULL, 'TEST 1 FAILED: owner membership missing';
  RAISE NOTICE 'PASS 1: Owner created company Madrid and received owner role';

  -- TEST 2: Same user belongs to two independent companies
  SELECT (public.create_company_with_owner('Valencia Test', 'Valencia Test S.L.', 'B00000002', '', 'Valencia', '', 'v@test.es', 'ES00444455556666', 21, 'Delegación Valencia') ->> 'company_id')::uuid
  INTO v_comp_b;
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE user_id = v_owner_a;
  ASSERT v_count = 2, 'TEST 2 FAILED: expected 2 memberships for owner A';
  RAISE NOTICE 'PASS 2: User belongs to two independent companies';

  -- Generate join code for Company A (Madrid)
  SELECT public.rotate_worker_join_code(v_comp_a, 7) ->> 'join_code' INTO v_join_code;
  ASSERT v_join_code LIKE 'FRG-%', 'Join code format invalid';

  -- Pre-create compensation row for owner A to verify financial isolation
  PERFORM public.upsert_member_compensation(v_mem_owner, 52.50);

  -- TEST 3: Separate Owner B cannot see Company A
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner B saw Company A';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner B saw Company A memberships';
  RAISE NOTICE 'PASS 3: Cross-company tenant isolation enforced';

  -- Worker submits join code -> MUST stay pending (not active!)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid INTO v_mem_emp;
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'Pending worker must NOT access company before approval';

  -- TEST 7: Employee CANNOT self-approve their pending request
  v_failed := false;
  BEGIN
    PERFORM public.review_membership_request(v_mem_emp, 'approve');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 7 FAILED: Employee self-approved request!';
  RAISE NOTICE 'PASS 7: Self-approval blocked';

  -- Owner A approves Employee A, plus joins Admin A & Manager A
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.review_membership_request(v_mem_emp, 'approve');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  SELECT (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid INTO v_mem_mgr;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
  SELECT (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid INTO v_mem_admin;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.review_membership_request(v_mem_mgr, 'approve');
  PERFORM public.update_member_role(v_mem_mgr, 'manager');
  PERFORM public.review_membership_request(v_mem_admin, 'approve');
  PERFORM public.update_member_role(v_mem_admin, 'admin');

  -- TEST 4: Manager CANNOT read financial/compensation/banking info
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: Manager read member_compensation!';
  v_failed := false;
  BEGIN
    PERFORM public.get_company_banking_info(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 4 FAILED: Manager accessed banking info!';
  RAISE NOTICE 'PASS 4: Manager blocked from financial data';

  -- TEST 5: Employee CANNOT read financial/compensation/banking info
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 5 FAILED: Employee read member_compensation!';
  v_failed := false;
  BEGIN
    PERFORM public.get_company_banking_info(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 5 FAILED: Employee accessed banking info!';
  RAISE NOTICE 'PASS 5: Employee blocked from financial data';

  -- TEST 6: Employee CANNOT change their own role
  v_failed := false;
  BEGIN
    PERFORM public.update_member_role(v_mem_emp, 'owner');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 6 FAILED: Employee changed own role!';
  RAISE NOTICE 'PASS 6: Employee blocked from role escalation';

  -- TEST 8: Admin CANNOT become Owner or touch Owner
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.update_member_role(v_mem_admin, 'owner');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 8 FAILED: Admin promoted self to Owner!';
  v_failed := false;
  BEGIN
    PERFORM public.set_membership_status(v_mem_owner, 'suspended');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 8 FAILED: Admin suspended Owner!';
  RAISE NOTICE 'PASS 8: Admin blocked from altering Owner or promoting self';

  -- TEST 9: Last Owner CANNOT be demoted or suspended (even as postgres/owner check)
  PERFORM set_config('role', 'postgres', true);
  v_failed := false;
  BEGIN
    UPDATE public.company_memberships SET role_key = 'admin' WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9 FAILED: Last owner was demoted!';
  RAISE NOTICE 'PASS 9: Last owner protection trigger verified';

  -- TEST 10: Suspended user loses company access immediately
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.set_membership_status(v_mem_emp, 'suspended');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 10 FAILED: Suspended employee still saw Company A!';
  RAISE NOTICE 'PASS 10: Suspended user immediately lost company access';

  RAISE NOTICE 'ALL 10 PHASE-1 RLS SECURITY TESTS PASSED.';
END;
$$;

ROLLBACK;
