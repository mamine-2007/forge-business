-- =============================================================================
-- FORGE — Phase 1: Comprehensive PostgreSQL RLS Security Verification Suite
-- Execute manually in Supabase SQL Editor or staging psql AFTER applying
-- migrations 20261227000001..20261227000003.
-- Runs strictly inside BEGIN ... ROLLBACK so zero test records remain.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_owner_a    UUID := gen_random_uuid();
  v_owner_b    UUID := gen_random_uuid();
  v_admin_a    UUID := gen_random_uuid();
  v_admin_a2   UUID := gen_random_uuid();
  v_mgr_a      UUID := gen_random_uuid();
  v_emp_a      UUID := gen_random_uuid();
  v_emp_unass  UUID := gen_random_uuid();
  v_brute      UUID := gen_random_uuid();
  v_unverified UUID := gen_random_uuid();

  v_comp_a      UUID;
  v_comp_b      UUID;
  v_mem_owner   UUID;
  v_mem_admin   UUID;
  v_mem_adm2    UUID;
  v_mem_mgr     UUID;
  v_mem_emp     UUID;
  v_mem_emp2    UUID;
  v_draft_id    UUID;
  v_inv_id      UUID;
  v_inv_token   TEXT;
  v_join_code   TEXT;
  v_old_code    TEXT;
  v_res         JSONB;
  v_perms       TEXT[];
  v_count       INT;
  v_failed      BOOLEAN;
  v_redacted    JSONB;
  v_tbl         TEXT;
  i             INT;
BEGIN
  -- 0. Verify pgcrypto exists in ANY schema and ENABLE + FORCE RLS on all 12 Phase-1 tables
  ASSERT EXISTS (
    SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto'
  ), 'SETUP FAILED: pgcrypto not installed in any schema';
  ASSERT length(private.hash_token('forge-test')) = 64, 'SETUP FAILED: private.hash_token invalid';
  ASSERT octet_length(private.csprng_bytes(16)) = 16, 'SETUP FAILED: private.csprng_bytes invalid';

  FOREACH v_tbl IN ARRAY ARRAY[
    'public.roles',
    'public.permissions',
    'public.role_permissions',
    'public.companies',
    'public.company_operational_profiles',
    'public.profiles',
    'public.company_memberships',
    'public.member_supervision',
    'public.member_compensation',
    'public.employee_invitations',
    'public.audit_logs',
    'private.join_code_attempts'
  ] LOOP
    ASSERT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = v_tbl::regclass
        AND c.relrowsecurity = true
        AND c.relforcerowsecurity = true
    ), 'SETUP FAILED: ENABLE + FORCE RLS missing on ' || v_tbl;
  END LOOP;

  -- 0b. SECURITY DEFINER hygiene check: EVERY SECURITY DEFINER function in public/private
  --     must lock search_path to empty string.
  ASSERT NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'private')
      AND p.prosecdef = true
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
        WHERE cfg IN ('search_path=""', 'search_path=')
      )
  ), 'SETUP FAILED: SECURITY DEFINER function missing locked search_path = ''''';

  -- 0c. Effective privilege matrix (has_table_privilege / has_column_privilege / has_function_privilege)
  ASSERT NOT has_table_privilege('anon', 'public.companies', 'SELECT'), 'PRIV FAILED: anon SELECT companies';
  ASSERT NOT has_table_privilege('anon', 'public.company_operational_profiles', 'SELECT'), 'PRIV FAILED: anon SELECT company_operational_profiles';
  ASSERT NOT has_table_privilege('anon', 'private.join_code_attempts', 'SELECT'), 'PRIV FAILED: anon SELECT join_code_attempts';
  ASSERT NOT has_table_privilege('authenticated', 'private.join_code_attempts', 'SELECT'), 'PRIV FAILED: authenticated SELECT join_code_attempts';
  ASSERT NOT has_table_privilege('authenticated', 'public.company_memberships', 'INSERT'), 'PRIV FAILED: authenticated INSERT company_memberships';
  ASSERT NOT has_table_privilege('authenticated', 'public.company_memberships', 'UPDATE'), 'PRIV FAILED: authenticated UPDATE company_memberships';
  ASSERT NOT has_table_privilege('authenticated', 'public.company_memberships', 'DELETE'), 'PRIV FAILED: authenticated DELETE company_memberships';
  ASSERT NOT has_table_privilege('authenticated', 'public.audit_logs', 'INSERT'), 'PRIV FAILED: authenticated INSERT audit_logs';
  ASSERT NOT has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE'), 'PRIV FAILED: authenticated UPDATE audit_logs';
  ASSERT NOT has_table_privilege('authenticated', 'public.audit_logs', 'DELETE'), 'PRIV FAILED: authenticated DELETE audit_logs';
  ASSERT NOT has_table_privilege('authenticated', 'public.audit_logs', 'TRUNCATE'), 'PRIV FAILED: authenticated TRUNCATE audit_logs';

  ASSERT NOT has_column_privilege('authenticated', 'public.companies', 'iban', 'SELECT'), 'PRIV FAILED: authenticated SELECT companies.iban';
  ASSERT NOT has_column_privilege('authenticated', 'public.companies', 'worker_join_code_hash', 'SELECT'), 'PRIV FAILED: authenticated SELECT companies.worker_join_code_hash';
  ASSERT NOT has_column_privilege('authenticated', 'public.companies', 'billing_customer_id', 'SELECT'), 'PRIV FAILED: authenticated SELECT companies.billing_customer_id';
  ASSERT NOT has_column_privilege('authenticated', 'public.companies', 'plan_code', 'SELECT'), 'PRIV FAILED: authenticated SELECT companies.plan_code';
  ASSERT NOT has_column_privilege('authenticated', 'public.companies', 'subscription_status', 'SELECT'), 'PRIV FAILED: authenticated SELECT companies.subscription_status';
  ASSERT NOT has_column_privilege('authenticated', 'public.employee_invitations', 'token_hash', 'SELECT'), 'PRIV FAILED: authenticated SELECT employee_invitations.token_hash';

  ASSERT NOT has_function_privilege('anon', 'public.create_company_with_owner(text,text,text,text,text,text,text,text,numeric,text)', 'EXECUTE'), 'PRIV FAILED: anon EXECUTE create_company_with_owner';
  ASSERT NOT has_function_privilege('anon', 'public.get_company_banking_info(uuid)', 'EXECUTE'), 'PRIV FAILED: anon EXECUTE get_company_banking_info';
  ASSERT NOT has_function_privilege('anon', 'public.submit_join_code_request(text)', 'EXECUTE'), 'PRIV FAILED: anon EXECUTE submit_join_code_request';
  ASSERT NOT has_function_privilege('anon', 'public.update_member_role(uuid,text)', 'EXECUTE'), 'PRIV FAILED: anon EXECUTE update_member_role';
  ASSERT NOT has_function_privilege('authenticated', 'private.has_permission_internal(uuid,text,uuid)', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE has_permission_internal';
  ASSERT NOT has_function_privilege('authenticated', 'private.get_member_role_internal(uuid,uuid)', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE get_member_role_internal';
  ASSERT NOT has_function_privilege('authenticated', 'private.is_company_member_internal(uuid,uuid)', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE is_company_member_internal';
  ASSERT NOT has_function_privilege('authenticated', 'private.write_audit_log(uuid,text,text,text,jsonb,jsonb)', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE write_audit_log';
  ASSERT NOT has_function_privilege('authenticated', 'private.request_ip_hash()', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE request_ip_hash';
  ASSERT NOT has_function_privilege('authenticated', 'private.validate_member_supervision()', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE validate_member_supervision';
  ASSERT NOT has_function_privilege('authenticated', 'private.prevent_last_owner_loss()', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE prevent_last_owner_loss';
  ASSERT NOT has_function_privilege('authenticated', 'private.handle_new_auth_user()', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE handle_new_auth_user';
  ASSERT NOT has_function_privilege('authenticated', 'private.validate_profile_active_company()', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE validate_profile_active_company';
  ASSERT NOT has_function_privilege('authenticated', 'private.prevent_audit_log_mutation()', 'EXECUTE'), 'PRIV FAILED: authenticated EXECUTE prevent_audit_log_mutation';
  RAISE NOTICE 'PASS 0: pgcrypto, FORCE RLS, SECURITY DEFINER search_path, and effective privileges verified';

  -- Insert isolated test users inside rolled-back transaction
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES
    (v_owner_a,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner.a@test.forge',   '', now(), '{}', '{"full_name":"Owner Madrid"}',     now(), now()),
    (v_owner_b,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner.b@test.forge',   '', now(), '{}', '{"full_name":"Owner Valencia"}',   now(), now()),
    (v_admin_a,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.a@test.forge',   '', now(), '{}', '{"full_name":"Admin One"}',        now(), now()),
    (v_admin_a2,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.a2@test.forge',  '', now(), '{}', '{"full_name":"Admin Two"}',        now(), now()),
    (v_mgr_a,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr.a@test.forge',     '', now(), '{}', '{"full_name":"Manager Madrid"}',   now(), now()),
    (v_emp_a,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp.a@test.forge',     '', now(), '{}', '{"full_name":"Assigned Worker"}',  now(), now()),
    (v_emp_unass, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp.u@test.forge',     '', now(), '{}', '{"full_name":"Unassigned Worker"}',now(), now()),
    (v_brute,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brute@test.forge',     '', now(), '{}', '{"full_name":"Rate Limit Tester"}',now(), now()),
    (v_unverified,'00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nuevo@test.es',        '', NULL,  '{}', '{"full_name":"Unverified User"}',  now(), now());

  -- TEST 1: Owner creates Company A atomically
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  SELECT (public.create_company_with_owner('Madrid Test', 'Madrid Test S.L.', 'B00000001', 'C/ Test', 'Madrid', '600000001', 'm@test.es', 'ES6400810640120001489231', 21, 'Sede Madrid') ->> 'company_id')::uuid
  INTO v_comp_a;
  SELECT id INTO v_mem_owner FROM public.company_memberships WHERE company_id = v_comp_a AND user_id = v_owner_a AND role_key = 'owner';
  ASSERT v_comp_a IS NOT NULL AND v_mem_owner IS NOT NULL, 'TEST 1 FAILED';
  RAISE NOTICE 'PASS 1: Owner created company atomically';

  -- TEST 2: Same user belongs to two independent companies
  SELECT (public.create_company_with_owner('Valencia Test', 'Valencia Test S.L.', 'B00000002', 'Av. Test', 'Valencia', '600000002', 'v@test.es', 'ES1221000418770200815540', 21, 'Delegación Valencia') ->> 'company_id')::uuid
  INTO v_comp_b;
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE user_id = v_owner_a;
  ASSERT v_count = 2, 'TEST 2 FAILED';
  RAISE NOTICE 'PASS 2: Multi-company owner membership verified';

  -- TEST 3: High-entropy join code (128-bit hex) & owner-only sensitive getters
  SELECT public.rotate_worker_join_code(v_comp_a, 7) ->> 'join_code' INTO v_old_code;
  ASSERT v_old_code ~ '^FRG-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}$', 'TEST 3 FAILED: weak join code format';
  -- Rotating invalidates previous code
  SELECT public.rotate_worker_join_code(v_comp_a, 7) ->> 'join_code' INTO v_join_code;
  ASSERT v_join_code <> v_old_code, 'TEST 3 FAILED: rotated join code identical to previous';
  PERFORM public.upsert_member_compensation(v_mem_owner, 55.00);
  ASSERT (public.get_company_banking_info(v_comp_a) ->> 'iban') = 'ES6400810640120001489231', 'TEST 3 FAILED: owner banking read';
  ASSERT (public.get_company_billing_info(v_comp_a) ->> 'plan_code') = 'starter', 'TEST 3 FAILED: owner billing read';
  ASSERT (public.get_join_code_status(v_comp_a) ->> 'enabled')::boolean = true, 'TEST 3 FAILED: join code status';
  RAISE NOTICE 'PASS 3: High-entropy join code rotation & owner-only sensitive getters verified';

  -- TEST 4: Cross-company isolation by direct UUID (independent Owner B with own Company B2)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  PERFORM public.create_company_with_owner('Sevilla Independent', 'Sevilla Ind. S.L.', 'B00000003', 'C/ Ind', 'Sevilla', '600000003', 's@test.es', 'ES9121000418450200051332', 21, 'Sede Sevilla');
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read companies';
  SELECT count(*) INTO v_count FROM public.company_operational_profiles WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read operational profile';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read memberships';
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read compensation';
  SELECT count(*) INTO v_count FROM public.employee_invitations WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read invitations';
  SELECT count(*) INTO v_count FROM public.audit_logs WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read audit logs';
  -- Cross-company RPC write/read denial for independent Owner B targeting Company A
  v_failed := false;
  BEGIN PERFORM public.get_company_banking_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B read Company A banking info!';
  v_failed := false;
  BEGIN PERFORM public.get_company_billing_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B read Company A billing info!';
  v_failed := false;
  BEGIN PERFORM public.get_join_code_status(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B read Company A join code status!';
  v_failed := false;
  BEGIN PERFORM public.update_company_settings(v_comp_a, 'Hacked', 'Hacked S.L.', 'B99999999', '', 'Sevilla', '', 'x@test.es', 'ES0000000000000000000000', 21, 'X', 'PRE', 'FAC'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B modified Company A settings!';
  v_failed := false;
  BEGIN PERFORM public.rotate_worker_join_code(v_comp_a, 7); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B rotated Company A join code!';
  v_failed := false;
  BEGIN PERFORM public.revoke_worker_join_code(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B revoked Company A join code!';
  v_failed := false;
  BEGIN PERFORM public.update_member_role(v_mem_owner, 'employee'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B changed Company A owner role!';
  v_failed := false;
  BEGIN PERFORM public.set_membership_status(v_mem_owner, 'suspended'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B suspended Company A owner!';
  v_failed := false;
  BEGIN PERFORM public.upsert_member_compensation(v_mem_owner, 0); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 4 FAILED: Owner B altered Company A compensation!';
  RAISE NOTICE 'PASS 4: Cross-company UUID read/write isolation verified between two independent Owners';

  -- TEST 5: Persisted burst rate-limiting (3 failures/1min) & old rotated code rejection
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_brute, 'role', 'authenticated')::text, true);
  v_res := public.submit_join_code_request(v_old_code);
  ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'invalid_or_expired',
    'TEST 5 FAILED: rotated old join code was still accepted!';
  FOR i IN 1..2 LOOP
    v_res := public.submit_join_code_request('FRG-00000000-00000000-00000000-0000000' || i);
    ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'invalid_or_expired',
      'TEST 5 FAILED: unexpected error status on attempt ' || (i + 1);
  END LOOP;
  v_res := public.submit_join_code_request(v_join_code);
  ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'rate_limited',
    'TEST 5 FAILED: burst rate limit did not persist after 3 invalid attempts!';
  RAISE NOTICE 'PASS 5: Rotated code rejected and 3/min burst rate-limit persisted';

  -- TEST 5b: Revoked & expired join codes rejected
  DECLARE v_rev_user UUID := gen_random_uuid();
  BEGIN
    PERFORM set_config('role', 'postgres', true);
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      v_rev_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      'rev.code@test.forge', '', now(), '{}', '{"full_name":"Revoke Tester"}', now(), now()
    );
    UPDATE public.companies SET worker_join_code_expires_at = now() - interval '1 minute' WHERE id = v_comp_a;
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_rev_user, 'role', 'authenticated')::text, true);
    v_res := public.submit_join_code_request(v_join_code);
    ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'invalid_or_expired',
      'TEST 5b FAILED: expired join code accepted!';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
    PERFORM public.revoke_worker_join_code(v_comp_a);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_rev_user, 'role', 'authenticated')::text, true);
    v_res := public.submit_join_code_request(v_join_code);
    ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'invalid_or_expired',
      'TEST 5b FAILED: revoked join code accepted!';
    -- Re-rotate for subsequent tests
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
    SELECT public.rotate_worker_join_code(v_comp_a, 7) ->> 'join_code' INTO v_join_code;
  END;
  RAISE NOTICE 'PASS 5b: Expired and revoked join codes rejected cleanly';

  -- TEST 5c: Enabled join code with NULL expiration rejected by CHECK constraint
  PERFORM set_config('role', 'postgres', true);
  v_failed := false;
  BEGIN
    UPDATE public.companies SET worker_join_code_expires_at = NULL WHERE id = v_comp_a;
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  ASSERT v_failed, 'TEST 5c FAILED: Enabled join code allowed NULL expiration!';
  RAISE NOTICE 'PASS 5c: Mandatory non-null join code expiration enforced by CHECK constraint';

  -- TEST 5d: IP-hash rate limiting across multiple accounts sharing the same IP
  DECLARE
    v_ip_users UUID[] := ARRAY[
      gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
      gen_random_uuid(), gen_random_uuid()
    ];
    u_idx INT;
    a_idx INT;
    v_ip_raw TEXT := '203.0.113.10';
    v_stored_hash TEXT;
  BEGIN
    FOR u_idx IN 1..5 LOOP
      INSERT INTO auth.users (
        id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
      ) VALUES (
        v_ip_users[u_idx], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'ip' || u_idx || '@test.forge', '', now(), '{}', '{"full_name":"IP Tester"}', now(), now()
      );
    END LOOP;

    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.headers', json_build_object('x-forwarded-for', v_ip_raw)::text, true);

    -- First 4 users generate 10 failed attempts total (3 + 3 + 3 + 1 = 10)
    FOR u_idx IN 1..4 LOOP
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ip_users[u_idx], 'role', 'authenticated')::text, true);
      FOR a_idx IN 1..CASE WHEN u_idx < 4 THEN 3 ELSE 1 END LOOP
        v_res := public.submit_join_code_request('FRG-11111111-11111111-11111111-1111111' || a_idx);
        ASSERT (v_res ->> 'ok')::boolean = false, 'TEST 5d FAILED: invalid code accepted';
      END LOOP;
    END LOOP;

    -- 5th distinct user from SAME IP must be rate_limited immediately
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ip_users[5], 'role', 'authenticated')::text, true);
    v_res := public.submit_join_code_request(v_join_code);
    ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'rate_limited',
      'TEST 5d FAILED: shared IP burst was not rate-limited!';

    PERFORM set_config('role', 'postgres', true);
    SELECT ip_hash INTO v_stored_hash
    FROM private.join_code_attempts
    WHERE user_id = v_ip_users[1]
    LIMIT 1;
    ASSERT v_stored_hash IS NOT NULL AND length(v_stored_hash) = 64 AND v_stored_hash <> v_ip_raw,
      'TEST 5d FAILED: IP was not stored as 64-char SHA-256 hash!';
    PERFORM set_config('request.headers', '', true);
    PERFORM set_config('role', 'authenticated', true);
  END;
  RAISE NOTICE 'PASS 5d: IP-hash rate limiting & hashed storage verified across distinct accounts';

  -- Worker join flow (pending -> cannot access -> cannot self-approve -> Owner approves)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  v_res := public.submit_join_code_request(v_join_code);
  ASSERT (v_res ->> 'status') = 'pending', 'Join must remain pending';
  v_mem_emp := (v_res ->> 'membership_id')::uuid;
  SELECT count(*) INTO v_count FROM public.company_operational_profiles WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'Pending worker must NOT see operational profile';
  v_failed := false;
  BEGIN
    PERFORM public.review_membership_request(v_mem_emp, 'approve');
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  ASSERT v_failed, 'Self-approval must fail';

  -- Pending row cannot bypass approval via set_membership_status
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.set_membership_status(v_mem_emp, 'active');
  EXCEPTION WHEN data_exception THEN v_failed := true;
  END;
  ASSERT v_failed, 'set_membership_status bypassed pending approval!';

  -- Join unassigned worker, manager, admin 1 & admin 2
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_unass, 'role', 'authenticated')::text, true);
  v_mem_emp2 := (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  v_mem_mgr := (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
  v_mem_admin := (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a2, 'role', 'authenticated')::text, true);
  v_mem_adm2 := (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid;

  -- Owner approves all, assigns roles, and assigns ONLY emp_a under mgr_a
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.review_membership_request(v_mem_emp, 'approve');
  PERFORM public.review_membership_request(v_mem_emp2, 'approve');
  PERFORM public.review_membership_request(v_mem_mgr, 'approve');
  PERFORM public.update_member_role(v_mem_mgr, 'manager');
  PERFORM public.review_membership_request(v_mem_admin, 'approve');
  PERFORM public.update_member_role(v_mem_admin, 'admin');
  PERFORM public.review_membership_request(v_mem_adm2, 'approve');
  PERFORM public.update_member_role(v_mem_adm2, 'admin');
  PERFORM public.set_member_supervision(v_comp_a, v_mem_mgr, v_mem_emp, true);
  PERFORM public.upsert_member_compensation(v_mem_admin, 40.00);
  PERFORM public.upsert_member_compensation(v_mem_emp, 18.00);
  RAISE NOTICE 'PASS 6: Pending request + approval bypass block + owner approval + supervision verified';

  -- TEST 6b: Admin CANNOT approve a join-code request (Owner express approval required)
  DECLARE v_pending_user UUID := gen_random_uuid(); v_pending_mem UUID;
  BEGIN
    PERFORM set_config('role', 'postgres', true);
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      v_pending_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      'pending.code@test.forge', '', now(), '{}', '{"full_name":"Pending Worker"}', now(), now()
    );
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pending_user, 'role', 'authenticated')::text, true);
    v_pending_mem := (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN PERFORM public.review_membership_request(v_pending_mem, 'approve'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
    ASSERT v_failed, 'TEST 6b FAILED: Admin approved a join-code worker request!';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
    PERFORM public.review_membership_request(v_pending_mem, 'reject');
    -- Revoked membership cannot be silently reactivated via set_membership_status
    v_failed := false;
    BEGIN PERFORM public.set_membership_status(v_pending_mem, 'active'); EXCEPTION WHEN data_exception THEN v_failed := true; END;
    ASSERT v_failed, 'TEST 6b FAILED: Revoked membership reactivated via set_membership_status!';
  END;
  RAISE NOTICE 'PASS 6b: Owner-only join-code approval & revoked-state lock verified';

  -- TEST 6c: Supervision rejects inactive memberships (RPC AND DB trigger)
  DECLARE v_susp_user UUID := gen_random_uuid(); v_susp_mem UUID;
  BEGIN
    PERFORM set_config('role', 'postgres', true);
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      v_susp_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      'inact.sup@test.forge', '', now(), '{}', '{"full_name":"Inactive Worker"}', now(), now()
    );
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_susp_user, 'role', 'authenticated')::text, true);
    v_susp_mem := (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid;
    -- Pending employee cannot be supervised via RPC
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN PERFORM public.set_member_supervision(v_comp_a, v_mem_mgr, v_susp_mem, true); EXCEPTION WHEN data_exception THEN v_failed := true; END;
    ASSERT v_failed, 'TEST 6c FAILED: Pending employee assigned to manager via RPC!';
    -- Pending employee cannot be supervised via direct INSERT (trigger-level)
    PERFORM set_config('role', 'postgres', true);
    v_failed := false;
    BEGIN
      INSERT INTO public.member_supervision (company_id, manager_membership_id, employee_membership_id)
      VALUES (v_comp_a, v_mem_mgr, v_susp_mem);
    EXCEPTION WHEN data_exception THEN v_failed := true;
    END;
    ASSERT v_failed, 'TEST 6c FAILED: Pending employee assigned to manager via direct INSERT trigger!';
    PERFORM set_config('role', 'authenticated', true);
  END;
  RAISE NOTICE 'PASS 6c: Supervision active-membership invariant enforced in RPC and trigger';

  -- TEST 7: Employee privacy
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 7 FAILED: Employee read fiscal companies row!';
  SELECT count(*) INTO v_count FROM public.company_operational_profiles WHERE company_id = v_comp_a;
  ASSERT v_count = 1, 'TEST 7 FAILED: Employee could not read operational company profile';
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 7 FAILED: Employee read member_compensation!';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id = v_comp_a;
  ASSERT v_count = 1, 'TEST 7 FAILED: Employee saw other members!';
  v_failed := false;
  BEGIN PERFORM public.get_company_banking_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 7 FAILED: Employee read banking info';
  v_failed := false;
  BEGIN PERFORM public.get_company_billing_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 7 FAILED: Employee read billing info';
  v_failed := false;
  BEGIN PERFORM public.get_join_code_status(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 7 FAILED: Employee read join code status';
  RAISE NOTICE 'PASS 7: Employee blocked from fiscal, banking, billing, compensation, join code & other members';

  -- TEST 8: Manager scoping
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 8 FAILED: Manager read fiscal companies row!';
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 8 FAILED: Manager read compensation!';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id = v_comp_a;
  ASSERT v_count = 2, 'TEST 8 FAILED: Manager expected strictly 2 visible memberships (self + emp_a), got ' || v_count;
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE id = v_mem_emp2;
  ASSERT v_count = 0, 'TEST 8 FAILED: Manager saw unassigned worker!';
  v_failed := false;
  BEGIN PERFORM public.get_company_banking_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 8 FAILED: Manager read banking info';
  RAISE NOTICE 'PASS 8: Manager strictly scoped to assigned workers and blocked from fiscal/financial data';

  -- TEST 9: Explicit delegable allowlist blocks forged overrides & unknown future permissions
  PERFORM set_config('role', 'postgres', true);
  INSERT INTO public.permissions (key, module, description)
  VALUES ('future.secret.module', 'future', 'Test unlisted future permission')
  ON CONFLICT (key) DO NOTHING;

  UPDATE public.company_memberships
  SET permission_overrides = '{"app.business.access":true,"invoices.read":true,"finance.read":true,"company.banking.read":true,"team.compensation.read":true,"future.secret.module":true}'::jsonb
  WHERE id = v_mem_emp;
  UPDATE public.company_memberships
  SET permission_overrides = '{"invoices.read":true,"finance.read":true,"team.compensation.read":true,"company.banking.read":true,"team.read_all":true,"future.secret.module":true}'::jsonb
  WHERE id = v_mem_mgr;
  UPDATE public.company_memberships
  SET permission_overrides = '{"company.banking.read":true,"company.banking.manage":true,"company.billing.read":true,"future.secret.module":true}'::jsonb
  WHERE id = v_mem_admin;

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  v_perms := public.get_my_effective_permissions(v_comp_a);
  ASSERT NOT ('app.business.access' = ANY(v_perms)),  'TEST 9 FAILED: override granted Business to employee!';
  ASSERT NOT ('invoices.read' = ANY(v_perms)),        'TEST 9 FAILED: override granted invoices to employee!';
  ASSERT NOT ('future.secret.module' = ANY(v_perms)), 'TEST 9 FAILED: allowlist did not block future key for employee!';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  v_perms := public.get_my_effective_permissions(v_comp_a);
  ASSERT NOT ('invoices.read' = ANY(v_perms)),        'TEST 9 FAILED: override granted invoices to manager!';
  ASSERT NOT ('team.read_all' = ANY(v_perms)),        'TEST 9 FAILED: override granted team.read_all to manager!';
  ASSERT NOT ('future.secret.module' = ANY(v_perms)), 'TEST 9 FAILED: allowlist did not block future key for manager!';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
  v_perms := public.get_my_effective_permissions(v_comp_a);
  ASSERT NOT ('company.banking.read' = ANY(v_perms)),   'TEST 9 FAILED: allowlist did not block banking.read for admin!';
  ASSERT NOT ('company.banking.manage' = ANY(v_perms)), 'TEST 9 FAILED: allowlist did not block banking.manage for admin!';
  ASSERT NOT ('company.billing.read' = ANY(v_perms)),   'TEST 9 FAILED: allowlist did not block billing.read for admin!';
  ASSERT NOT ('future.secret.module' = ANY(v_perms)),   'TEST 9 FAILED: allowlist did not block future key for admin!';

  -- Owner RPC update_member_permissions rejects non-allowlisted / non-boolean / unknown keys
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN PERFORM public.update_member_permissions(v_mem_admin, '{"company.banking.read":true}'::jsonb); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 9 FAILED: Owner granted banking.read to admin via override!';
  v_failed := false;
  BEGIN PERFORM public.update_member_permissions(v_mem_emp, '{"projects.read_assigned":"yes"}'::jsonb); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 9 FAILED: Non-boolean override accepted!';
  v_failed := false;
  BEGIN PERFORM public.update_member_permissions(v_mem_emp, '{"does.not.exist":true}'::jsonb); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 9 FAILED: Unknown permission key accepted!';
  RAISE NOTICE 'PASS 9: Explicit delegable allowlist neutralizes forged, future, and malformed overrides';

  -- TEST 10: Admin blocked from Owner, peer Admin, banking READ/WRITE, owner/admin compensation, SaaS billing
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN PERFORM public.get_company_banking_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin read company banking info (IBAN)!';
  v_failed := false;
  BEGIN PERFORM public.update_company_settings(v_comp_a, 'Madrid Test', 'Madrid Test S.L.', 'B00000001', 'C/ Test', 'Madrid', '600000001', 'm@test.es', 'ES0000000000000000000000', 21, 'Sede', 'PRE', 'FAC'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin modified company banking info (IBAN)!';
  v_failed := false;
  BEGIN PERFORM public.update_member_role(v_mem_admin, 'owner'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin promoted self to owner';
  v_failed := false;
  BEGIN PERFORM public.set_membership_status(v_mem_owner, 'suspended'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin suspended owner';
  v_failed := false;
  BEGIN PERFORM public.set_membership_status(v_mem_adm2, 'suspended'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin suspended peer admin';
  v_failed := false;
  BEGIN PERFORM public.update_member_role(v_mem_adm2, 'employee'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin demoted peer admin';
  v_failed := false;
  BEGIN PERFORM public.upsert_member_compensation(v_mem_owner, 999); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin modified owner compensation';
  v_failed := false;
  BEGIN PERFORM public.get_company_billing_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10 FAILED: Admin read SaaS billing';
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a AND membership_id = v_mem_owner;
  ASSERT v_count = 0, 'TEST 10 FAILED: Admin read owner compensation!';
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a AND membership_id = v_mem_emp;
  ASSERT v_count = 1, 'TEST 10 FAILED: Admin could not read employee compensation';
  RAISE NOTICE 'PASS 10: Admin blocked from banking R/W, Owner, peer Admins, owner compensation, and SaaS billing';

  -- TEST 10b: Strict parameter validation (negative compensation, invalid VAT, short name, bad expiration)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN PERFORM public.upsert_member_compensation(v_mem_emp, -10.00); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: Negative compensation accepted in upsert_member_compensation!';
  v_failed := false;
  BEGIN PERFORM public.create_employee_membership_draft(v_comp_a, 'Test Neg', 'employee', '', 'Reformas', '', 'neg@test.es', -1.00); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: Negative compensation accepted in create_employee_membership_draft!';
  v_failed := false;
  BEGIN PERFORM public.create_employee_membership_draft(v_comp_a, 'A', 'employee', '', 'Reformas', '', 'a@test.es', NULL); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: Short display_name accepted!';
  v_failed := false;
  BEGIN PERFORM public.update_company_settings(v_comp_a, 'Madrid Test', 'Madrid Test S.L.', 'B00000001', 'C/ Test', 'Madrid', '600000001', 'm@test.es', NULL, 101, 'Sede', 'PRE', 'FAC'); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: VAT > 100 accepted!';
  v_failed := false;
  BEGIN PERFORM public.rotate_worker_join_code(v_comp_a, 999); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: Expiration days > 30 accepted!';
  v_failed := false;
  BEGIN PERFORM public.upsert_member_compensation(v_mem_emp, 'NaN'::numeric); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: NaN compensation accepted!';
  v_failed := false;
  BEGIN PERFORM public.create_employee_membership_draft(v_comp_a, 'Test NaN', 'employee', '', 'Reformas', '', 'nan@test.es', 'NaN'::numeric); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: NaN compensation accepted in draft!';
  v_failed := false;
  BEGIN PERFORM public.update_company_settings(v_comp_a, 'Madrid Test', 'Madrid Test S.L.', 'B00000001', 'C/ Test', 'Madrid', '600000001', 'm@test.es', repeat('E', 65), 21, 'Sede', 'PRE', 'FAC'); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: IBAN > 64 chars accepted!';
  v_failed := false;
  BEGIN PERFORM public.update_company_settings(v_comp_a, 'Madrid Test', 'Madrid Test S.L.', 'B00000001', 'C/ Test', 'Madrid', '600000001', 'm@test.es', NULL, 21, 'Sede', 'PREFIX_TOO_LONG', 'FAC'); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: Prefix > 12 chars accepted!';
  v_failed := false;
  BEGIN PERFORM public.update_member_permissions(v_mem_owner, '{"ai.use":false}'::jsonb); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 10b FAILED: Owner modified own permissions!';
  RAISE NOTICE 'PASS 10b: Strict validation rejects negative/NaN compensation, invalid VAT/IBAN/prefix, bad expiration & self-overrides';

  -- TEST 11: Invitation coherence + acceptance checks
  v_draft_id := (public.create_employee_membership_draft(v_comp_a, 'Nuevo Op', 'employee', 'Peón', 'Reformas', '', 'nuevo@test.es', NULL) ->> 'membership_id')::uuid;
  v_failed := false;
  BEGIN PERFORM public.create_employee_invitation(v_comp_b, 'nuevo@test.es', 'Nuevo Op', 'employee', v_draft_id, 24); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 11 FAILED: Cross-company invitation membership allowed';
  v_failed := false;
  BEGIN PERFORM public.create_employee_invitation(v_comp_a, 'otro@test.es', 'Nuevo Op', 'employee', v_draft_id, 24); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 11 FAILED: Email mismatch allowed';
  v_failed := false;
  BEGIN PERFORM public.create_employee_invitation(v_comp_a, 'nuevo@test.es', 'Nuevo Op', 'manager', v_draft_id, 24); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 11 FAILED: Role mismatch allowed';
  v_res := public.create_employee_invitation(v_comp_a, 'nuevo@test.es', 'Nuevo Op', 'employee', v_draft_id, 24);
  v_inv_id := (v_res ->> 'invitation_id')::uuid;
  v_inv_token := v_res ->> 'invite_token';
  -- Unverified email cannot claim invitation
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_unverified, 'role', 'authenticated')::text, true);
  v_res := public.accept_employee_invitation(v_inv_token);
  ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'email_not_verified',
    'TEST 11 FAILED: Unverified user claimed invitation!';
  -- Mismatched verified email cannot claim invitation
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  v_res := public.accept_employee_invitation(v_inv_token);
  ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'invitation_email_mismatch',
    'TEST 11 FAILED: Mismatched email claimed invitation!';
  -- Verify email then claim cleanly; replay must fail
  PERFORM set_config('role', 'postgres', true);
  UPDATE auth.users SET email_confirmed_at = now() WHERE id = v_unverified;
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_unverified, 'role', 'authenticated')::text, true);
  v_res := public.accept_employee_invitation(v_inv_token);
  ASSERT (v_res ->> 'ok')::boolean = true AND (v_res ->> 'status') = 'active',
    'TEST 11 FAILED: Valid verified user could not accept invitation';
  v_res := public.accept_employee_invitation(v_inv_token);
  ASSERT (v_res ->> 'ok')::boolean = false,
    'TEST 11 FAILED: Replayed invitation token succeeded!';
  -- Revoking an already-approved invitation must fail cleanly (no false audit log)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN PERFORM public.revoke_employee_invitation(v_inv_id); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 11 FAILED: Already-approved invitation allowed revocation!';
  RAISE NOTICE 'PASS 11: Invitation coherence, acceptance & revocation validation verified';

  -- TEST 12: Direct DML, sensitive columns, and private internal helpers blocked for authenticated
  v_failed := false;
  BEGIN PERFORM worker_join_code_hash FROM public.companies WHERE id = v_comp_a; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct SELECT of worker_join_code_hash allowed!';
  v_failed := false;
  BEGIN PERFORM iban FROM public.companies WHERE id = v_comp_a; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct SELECT of iban allowed!';
  v_failed := false;
  BEGIN UPDATE public.company_memberships SET role_key = 'owner' WHERE id = v_mem_emp; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct UPDATE on company_memberships allowed!';
  v_failed := false;
  BEGIN INSERT INTO public.audit_logs (action, entity_type, entity_id) VALUES ('x', 'y', 'z'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct INSERT on audit_logs allowed!';
  v_failed := false;
  BEGIN UPDATE public.audit_logs SET action = 'tampered' WHERE company_id = v_comp_a; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct UPDATE on audit_logs allowed!';
  v_failed := false;
  BEGIN DELETE FROM public.audit_logs WHERE company_id = v_comp_a; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct DELETE on audit_logs allowed!';
  v_failed := false;
  BEGIN TRUNCATE TABLE public.audit_logs; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct TRUNCATE on audit_logs allowed!';
  v_failed := false;
  BEGIN SELECT count(*) INTO v_count FROM private.join_code_attempts; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct SELECT on private.join_code_attempts allowed!';
  v_failed := false;
  BEGIN PERFORM private.has_permission_internal(v_comp_a, 'company.banking.read', v_owner_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: authenticated called private.has_permission_internal!';
  v_failed := false;
  BEGIN PERFORM private.get_member_role_internal(v_comp_a, v_owner_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: authenticated called private.get_member_role_internal!';
  RAISE NOTICE 'PASS 12: Direct DML, audit_logs tampering, sensitive columns & private internal helpers blocked';

  -- TEST 13: Last Owner protection (role change, suspension, user_id nullification)
  PERFORM set_config('role', 'postgres', true);
  v_failed := false;
  BEGIN UPDATE public.company_memberships SET role_key = 'admin' WHERE id = v_mem_owner; EXCEPTION WHEN check_violation THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 13 FAILED: Last owner demoted';
  v_failed := false;
  BEGIN UPDATE public.company_memberships SET membership_status = 'suspended' WHERE id = v_mem_owner; EXCEPTION WHEN check_violation THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 13 FAILED: Last owner suspended';
  v_failed := false;
  BEGIN UPDATE public.company_memberships SET user_id = NULL WHERE id = v_mem_owner; EXCEPTION WHEN check_violation THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 13 FAILED: Last owner unlinked';
  v_failed := false;
  BEGIN UPDATE public.company_memberships SET company_id = v_comp_b WHERE id = v_mem_emp; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 13 FAILED: Cross-tenant company_id move allowed!';
  RAISE NOTICE 'PASS 13: Last owner protection & cross-tenant company_id immutability verified';

  -- TEST 14: Audit log recursive redaction (including ip_hash / ip_address / email_token)
  v_redacted := private.redact_audit_json('{"name":"Test","iban":"ES64123","invite_token":"abc","ip_hash":"deadbeef","ip_address":"1.2.3.4","email_token":"tok","hourly_cost":45,"nested":{"password":"secret","arr":[{"api_key":"xyz"}]}}'::jsonb);
  ASSERT (v_redacted ->> 'iban') = '[REDACTED]', 'TEST 14 FAILED: iban not redacted';
  ASSERT (v_redacted ->> 'invite_token') = '[REDACTED]', 'TEST 14 FAILED: token not redacted';
  ASSERT (v_redacted ->> 'ip_hash') = '[REDACTED]', 'TEST 14 FAILED: ip_hash not redacted';
  ASSERT (v_redacted ->> 'ip_address') = '[REDACTED]', 'TEST 14 FAILED: ip_address not redacted';
  ASSERT (v_redacted ->> 'email_token') = '[REDACTED]', 'TEST 14 FAILED: email_token not redacted';
  ASSERT (v_redacted ->> 'hourly_cost') = '[REDACTED]', 'TEST 14 FAILED: hourly_cost not redacted';
  ASSERT (v_redacted -> 'nested' ->> 'password') = '[REDACTED]', 'TEST 14 FAILED: nested password not redacted';
  ASSERT (v_redacted -> 'nested' -> 'arr' -> 0 ->> 'api_key') = '[REDACTED]', 'TEST 14 FAILED: array api_key not redacted';
  RAISE NOTICE 'PASS 14: Audit log recursive redaction verified';

  -- TEST 15: Suspended user loses ALL access immediately + anon denied RPCs + supervision cleared on suspend
  PERFORM set_config('role', 'anon', true);
  v_failed := false;
  BEGIN PERFORM public.get_company_banking_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: anon executed get_company_banking_info!';
  v_failed := false;
  BEGIN PERFORM public.submit_join_code_request(v_join_code); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: anon executed submit_join_code_request!';
  v_failed := false;
  BEGIN PERFORM private.is_company_member(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: anon executed private.is_company_member!';

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.set_membership_status(v_mem_mgr, 'suspended');
  SELECT count(*) INTO v_count FROM public.member_supervision WHERE company_id = v_comp_a AND manager_membership_id = v_mem_mgr;
  ASSERT v_count = 0, 'TEST 15 FAILED: Stale supervision links not cleaned on suspend!';

  PERFORM public.set_membership_status(v_mem_emp, 'revoked');
  v_failed := false;
  BEGIN PERFORM public.upsert_member_compensation(v_mem_emp, 20.00); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: Compensation updated on revoked membership!';
  v_failed := false;
  BEGIN PERFORM public.update_member_permissions(v_mem_emp, '{"projects.read_assigned":false}'::jsonb); EXCEPTION WHEN data_exception THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: Permissions updated on revoked membership!';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.company_operational_profiles WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 15 FAILED: Revoked employee still read operational profile!';
  RAISE NOTICE 'PASS 15: Suspended/revoked user lockout, anon denial & supervision cleanup verified';

  RAISE NOTICE 'ALL HARDENED PHASE-1 RLS TESTS PASSED.';
END;
$$;

ROLLBACK;
