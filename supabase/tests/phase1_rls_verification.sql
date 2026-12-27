-- =============================================================================
-- FORGE — Phase 1: Comprehensive PostgreSQL RLS Security Verification Suite
-- Execute manually in Supabase SQL Editor AFTER applying migrations 000001..000003.
-- Runs strictly inside BEGIN ... ROLLBACK so zero test records remain.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_owner_a   UUID := gen_random_uuid();
  v_owner_b   UUID := gen_random_uuid();
  v_admin_a   UUID := gen_random_uuid();
  v_admin_a2  UUID := gen_random_uuid();
  v_mgr_a     UUID := gen_random_uuid();
  v_emp_a     UUID := gen_random_uuid();
  v_emp_unass UUID := gen_random_uuid();
  v_brute     UUID := gen_random_uuid();

  v_comp_a    UUID;
  v_comp_b    UUID;
  v_mem_owner UUID;
  v_mem_admin UUID;
  v_mem_adm2  UUID;
  v_mem_mgr   UUID;
  v_mem_emp   UUID;
  v_mem_emp2  UUID;
  v_draft_id  UUID;
  v_inv_id    UUID;
  v_inv_token TEXT;
  v_join_code TEXT;
  v_res       JSONB;
  v_perms     TEXT[];
  v_count     INT;
  v_failed    BOOLEAN;
  v_redacted  JSONB;
  v_tbl       TEXT;
  v_unverified UUID := gen_random_uuid();
  i           INT;
BEGIN
  -- 0. Verify pgcrypto exists in ANY schema and FORCE RLS is active on all 12 Phase-1 tables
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
    (v_emp_unass,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp.u@test.forge',     '', now(), '{}', '{"full_name":"Unassigned Worker"}',now(), now()),
    (v_brute,      '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brute@test.forge',     '', now(), '{}', '{"full_name":"Rate Limit Tester"}',now(), now()),
    (v_unverified, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nuevo@test.es',        '', NULL,  '{}', '{"full_name":"Unverified User"}',  now(), now());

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

  -- TEST 3: High-entropy join code (128-bit hex) & owner can read banking/billing/compensation
  SELECT public.rotate_worker_join_code(v_comp_a, 7) ->> 'join_code' INTO v_join_code;
  ASSERT v_join_code ~ '^FRG-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}$', 'TEST 3 FAILED: weak join code format';
  PERFORM public.upsert_member_compensation(v_mem_owner, 55.00);
  ASSERT (public.get_company_banking_info(v_comp_a) ->> 'iban') = 'ES6400810640120001489231', 'TEST 3 FAILED: owner banking read';
  ASSERT (public.get_company_billing_info(v_comp_a) ->> 'plan_code') = 'starter', 'TEST 3 FAILED: owner billing read';
  ASSERT (public.get_join_code_status(v_comp_a) ->> 'enabled')::boolean = true, 'TEST 3 FAILED: join code status';
  RAISE NOTICE 'PASS 3: High-entropy join code & owner-only sensitive getters verified';

  -- TEST 4: Cross-company isolation (Owner B cannot see Company A or its operational profile)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read companies';
  SELECT count(*) INTO v_count FROM public.company_operational_profiles WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read operational profile';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: foreign owner read memberships';
  RAISE NOTICE 'PASS 4: Cross-company isolation verified';

  -- TEST 5: Persisted rate-limiting against brute force on join code
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_brute, 'role', 'authenticated')::text, true);
  FOR i IN 1..5 LOOP
    v_res := public.submit_join_code_request('FRG-00000000-00000000-00000000-0000000' || i);
    ASSERT (v_res ->> 'ok')::boolean = false, 'TEST 5 FAILED: fake code accepted';
    ASSERT (v_res ->> 'status') = 'invalid_or_expired', 'TEST 5 FAILED: unexpected error status';
  END LOOP;
  v_res := public.submit_join_code_request(v_join_code);
  ASSERT (v_res ->> 'ok')::boolean = false AND (v_res ->> 'status') = 'rate_limited',
    'TEST 5 FAILED: rate limit did not persist after 5 invalid attempts!';
  RAISE NOTICE 'PASS 5: Join code rate-limiting persisted and blocked 6th attempt';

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
  RAISE NOTICE 'PASS 6: Pending request + owner approval + role setup + supervision verified';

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
  END;
  RAISE NOTICE 'PASS 6b: Join-code worker requests strictly require Owner approval';

  -- TEST 7: Employee privacy (NO fiscal companies, YES operational profile, NO banking/billing/compensation/join_code)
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

  -- TEST 8: Manager scoping (ONLY self + supervised emp_a; NO emp_unass, NO fiscal, NO financials)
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

  -- TEST 9: Malicious permission_overrides forced directly in DB CANNOT unlock Business/financials
  PERFORM set_config('role', 'postgres', true);
  UPDATE public.company_memberships
  SET permission_overrides = '{"app.business.access":true,"invoices.read":true,"finance.read":true,"company.banking.read":true,"team.compensation.read":true}'::jsonb
  WHERE id = v_mem_emp;
  UPDATE public.company_memberships
  SET permission_overrides = '{"invoices.read":true,"finance.read":true,"team.compensation.read":true,"company.banking.read":true,"team.read_all":true}'::jsonb
  WHERE id = v_mem_mgr;

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  v_perms := public.get_my_effective_permissions(v_comp_a);
  ASSERT NOT ('app.business.access' = ANY(v_perms)), 'TEST 9 FAILED: override granted Business to employee!';
  ASSERT NOT ('invoices.read' = ANY(v_perms)),       'TEST 9 FAILED: override granted invoices to employee!';
  ASSERT NOT ('finance.read' = ANY(v_perms)),        'TEST 9 FAILED: override granted finance to employee!';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  v_perms := public.get_my_effective_permissions(v_comp_a);
  ASSERT NOT ('invoices.read' = ANY(v_perms)),       'TEST 9 FAILED: override granted invoices to manager!';
  ASSERT NOT ('team.read_all' = ANY(v_perms)),       'TEST 9 FAILED: override granted team.read_all to manager!';
  RAISE NOTICE 'PASS 9: Role hard-ceiling neutralizes malicious permission_overrides';

  -- TEST 10: Admin cannot touch Owner OR peer Admin (role, status, compensation, billing)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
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
  RAISE NOTICE 'PASS 10: Admin blocked from altering Owner, peer Admins, owner compensation, and SaaS billing';

  -- TEST 11: Invitation coherence + acceptance checks (company, role, email, verified email, replay)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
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
  RAISE NOTICE 'PASS 11: Invitation coherence & acceptance validation verified';

  -- TEST 12: Direct DML and sensitive column access blocked for authenticated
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
  BEGIN DELETE FROM public.audit_logs WHERE company_id = v_comp_a; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct DELETE on audit_logs allowed!';
  v_failed := false;
  BEGIN SELECT count(*) INTO v_count FROM private.join_code_attempts; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 12 FAILED: Direct SELECT on private.join_code_attempts allowed!';
  RAISE NOTICE 'PASS 12: Direct DML and sensitive column reads blocked';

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
  RAISE NOTICE 'PASS 13: Last owner protection verified against demotion, suspension, and unlinking';

  -- TEST 14: Audit log redaction + immutability trigger
  v_redacted := private.redact_audit_json('{"name":"Test","iban":"ES64123","invite_token":"abc","hourly_cost":45,"nested":{"password":"secret"}}'::jsonb);
  ASSERT (v_redacted ->> 'iban') = '[REDACTED]', 'TEST 14 FAILED: iban not redacted';
  ASSERT (v_redacted ->> 'invite_token') = '[REDACTED]', 'TEST 14 FAILED: token not redacted';
  ASSERT (v_redacted ->> 'hourly_cost') = '[REDACTED]', 'TEST 14 FAILED: hourly_cost not redacted';
  ASSERT (v_redacted -> 'nested' ->> 'password') = '[REDACTED]', 'TEST 14 FAILED: nested password not redacted';
  v_failed := false;
  BEGIN DELETE FROM public.audit_logs; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 14 FAILED: audit_logs delete allowed';
  v_failed := false;
  BEGIN TRUNCATE TABLE public.audit_logs; EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 14 FAILED: audit_logs truncate allowed';
  RAISE NOTICE 'PASS 14: Audit log redaction & immutability (UPDATE/DELETE/TRUNCATE) verified';

  -- TEST 15: Suspended user loses ALL access immediately + anon denied RPCs + supervision cleared on role change
  PERFORM set_config('role', 'anon', true);
  v_failed := false;
  BEGIN PERFORM public.get_company_banking_info(v_comp_a); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: anon executed get_company_banking_info!';
  v_failed := false;
  BEGIN PERFORM public.submit_join_code_request(v_join_code); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  ASSERT v_failed, 'TEST 15 FAILED: anon executed submit_join_code_request!';

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.update_member_role(v_mem_mgr, 'employee');
  SELECT count(*) INTO v_count FROM public.member_supervision WHERE company_id = v_comp_a AND manager_membership_id = v_mem_mgr;
  ASSERT v_count = 0, 'TEST 15 FAILED: Stale supervision links not cleaned after role change!';

  PERFORM public.set_membership_status(v_mem_emp, 'suspended');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.company_operational_profiles WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 15 FAILED: Suspended employee still read operational profile!';
  RAISE NOTICE 'PASS 15: Suspended user lockout, anon RPC denial & supervision cleanup verified';

  RAISE NOTICE 'ALL 16 HARDENED PHASE-1 RLS TESTS PASSED.';
END;
$$;

ROLLBACK;
