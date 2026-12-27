-- =============================================================================
-- FORGE — Phase 1: Real PostgreSQL RLS & Hardening Verification Suite
-- Execute in Supabase SQL Editor AFTER applying migrations 000001..000003.
-- Runs inside BEGIN ... ROLLBACK so zero test data persists.
--
-- Covers:
--   1. Atomic company creation & Owner role assignment
--   2. Multi-company membership for a single user
--   3. Strict cross-tenant isolation between TWO independent Owners (A vs B)
--   4. Manager blocked from financial/compensation/banking/audit data
--   5. Employee blocked from financial/compensation/banking/audit data
--   6. Employee blocked from role escalation
--   7. Employee blocked from self-approval
--   8. Admin blocked from altering Owner or promoting self to Owner
--   9. Last-Owner protection (demote, suspend, revoke, DELETE, user_id=NULL, company move)
--  10. Suspended user immediately loses company access
--  11. Private helper hardening: NO p_user_id overload, NO EXECUTE on *_internal/lock/audit
--  12. Owner-only permission override guardrail (billing/permissions/banking) & validation
--  13. Normalized audit log payload for update_company_settings (no plaintext IBAN)
--  14. Effective PostgreSQL column/table/TRUNCATE/function privileges audit
--  15. Admin blocked from banking read/write & promoting manager to admin
--  16. set_membership_status blocks direct activation of pending/invited memberships
--  17. Unverified email rejected & 5-attempt join code rate-limit lockout persisted
--  18. profiles.active_company_id cross-tenant guard
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_owner_a   UUID := gen_random_uuid();
  v_owner_b   UUID := gen_random_uuid();
  v_admin_a   UUID := gen_random_uuid();
  v_mgr_a     UUID := gen_random_uuid();
  v_emp_a     UUID := gen_random_uuid();
  v_pending_u UUID := gen_random_uuid();
  v_unverified UUID := gen_random_uuid();

  v_comp_a    UUID;
  v_comp_b    UUID; -- second company owned by Owner A
  v_comp_c    UUID; -- independent company owned by Owner B
  v_mem_owner UUID;
  v_mem_admin UUID;
  v_mem_mgr   UUID;
  v_mem_emp   UUID;
  v_mem_pending UUID;
  v_join_code TEXT;
  v_count     INT;
  v_i         INT;
  v_tbl       TEXT;
  v_failed    BOOLEAN;
  v_res       JSONB;
  v_audit_new JSONB;
  v_audit_old JSONB;
  v_check_bool BOOLEAN;
BEGIN
  -- Helper: insert fake auth users (valid only inside rolled-back transaction)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_owner_a,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner.a@test.forge',   '', now(), '{}', '{"full_name":"Owner Madrid"}', now(), now()),
    (v_owner_b,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner.b@test.forge',   '', now(), '{}', '{"full_name":"Owner Sevilla"}', now(), now()),
    (v_admin_a,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.a@test.forge',   '', now(), '{}', '{"full_name":"Admin Madrid"}', now(), now()),
    (v_mgr_a,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr.a@test.forge',     '', now(), '{}', '{"full_name":"Manager Madrid"}', now(), now()),
    (v_emp_a,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp.a@test.forge',     '', now(), '{}', '{"full_name":"Employee Madrid"}', now(), now()),
    (v_pending_u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pending.a@test.forge', '', now(), '{}', '{"full_name":"Pending Madrid"}', now(), now()),
    (v_unverified,'00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'unver.a@test.forge',   '', NULL,  '{}', '{"full_name":"Unverified"}', now(), now());

  -- TEST 1: User creates company and becomes Owner atomically
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  SELECT (public.create_company_with_owner('Madrid Test', 'Madrid Test S.L.', 'B00000001', '', 'Madrid', '', 'm@test.es', 'ES00111122223333', 21, 'Sede Madrid') ->> 'company_id')::uuid
  INTO v_comp_a;
  ASSERT v_comp_a IS NOT NULL, 'TEST 1 FAILED: company A not created';
  SELECT id INTO v_mem_owner FROM public.company_memberships WHERE company_id = v_comp_a AND user_id = v_owner_a AND role_key = 'owner';
  ASSERT v_mem_owner IS NOT NULL, 'TEST 1 FAILED: owner membership missing';
  RAISE NOTICE 'PASS 1: Owner A created company Madrid and received owner role';

  -- TEST 2: Same user belongs to two independent companies
  SELECT (public.create_company_with_owner('Valencia Test', 'Valencia Test S.L.', 'B00000002', '', 'Valencia', '', 'v@test.es', 'ES00444455556666', 21, 'Delegación Valencia') ->> 'company_id')::uuid
  INTO v_comp_b;
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE user_id = v_owner_a;
  ASSERT v_count = 2, 'TEST 2 FAILED: expected 2 memberships for owner A';
  RAISE NOTICE 'PASS 2: User belongs to two independent companies';

  -- Generate join code for Company A (Madrid) & create compensation row
  SELECT public.rotate_worker_join_code(v_comp_a, 7) ->> 'join_code' INTO v_join_code;
  ASSERT v_join_code ~ '^FRG-[0-9A-F]{8}-[0-9A-F]{8}-[0-9A-F]{8}$', 'Join code must use 96-bit FRG-XXXXXXXX-XXXXXXXX-XXXXXXXX format';
  PERFORM public.upsert_member_compensation(v_mem_owner, 52.50);

  -- TEST 3: Separate Owner B creates their own Company C; full mutual isolation between A and C
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  SELECT (public.create_company_with_owner('Sevilla Test', 'Sevilla Test S.L.', 'B00000003', '', 'Sevilla', '', 's@test.es', 'ES00777788889999', 21, 'Sede Sevilla') ->> 'company_id')::uuid
  INTO v_comp_c;
  ASSERT v_comp_c IS NOT NULL, 'TEST 3 FAILED: company C not created for Owner B';

  -- Owner B cannot see Company A, memberships, compensation, audit logs, or banking info
  SELECT count(*) INTO v_count FROM public.companies WHERE id IN (v_comp_a, v_comp_b);
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner B saw Owner A companies';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id IN (v_comp_a, v_comp_b);
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner B saw Owner A memberships';
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner B saw Owner A compensation';
  SELECT count(*) INTO v_count FROM public.audit_logs WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner B saw Owner A audit logs';
  v_failed := false;
  BEGIN
    PERFORM public.get_company_banking_info(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 3 FAILED: Owner B read Company A banking info!';

  -- Owner A cannot see Owner B company C
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_c;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner A saw Owner B Company C';
  SELECT count(*) INTO v_count FROM public.company_memberships WHERE company_id = v_comp_c;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner A saw Owner B memberships';
  SELECT count(*) INTO v_count FROM public.audit_logs WHERE company_id = v_comp_c;
  ASSERT v_count = 0, 'TEST 3 FAILED: Owner A saw Owner B audit logs';
  RAISE NOTICE 'PASS 3: Bidirectional cross-company tenant isolation enforced between Owner A and Owner B';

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

  -- TEST 4: Manager CANNOT read financial/compensation/banking/audit info
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: Manager read member_compensation!';
  SELECT count(*) INTO v_count FROM public.audit_logs WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 4 FAILED: Manager read audit_logs!';
  v_failed := false;
  BEGIN
    PERFORM public.get_company_banking_info(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 4 FAILED: Manager accessed banking info!';
  RAISE NOTICE 'PASS 4: Manager blocked from financial and audit data';

  -- TEST 5: Employee CANNOT read financial/compensation/banking/audit info
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.member_compensation WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 5 FAILED: Employee read member_compensation!';
  SELECT count(*) INTO v_count FROM public.audit_logs WHERE company_id = v_comp_a;
  ASSERT v_count = 0, 'TEST 5 FAILED: Employee read audit_logs!';
  v_failed := false;
  BEGIN
    PERFORM public.get_company_banking_info(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 5 FAILED: Employee accessed banking info!';
  RAISE NOTICE 'PASS 5: Employee blocked from financial and audit data';

  -- TEST 6: Employee CANNOT change their own role
  v_failed := false;
  BEGIN
    PERFORM public.update_member_role(v_mem_emp, 'owner');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 6 FAILED: Employee changed own role!';
  RAISE NOTICE 'PASS 6: Employee blocked from role escalation';

  -- TEST 8: Admin CANNOT become Owner, touch Owner, or modify permission overrides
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
  v_failed := false;
  BEGIN
    PERFORM public.update_member_permissions(v_mem_mgr, '{"finance.read": true}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 8 FAILED: Admin modified permission overrides!';
  RAISE NOTICE 'PASS 8: Admin blocked from altering Owner, promoting self, or modifying overrides';

  -- TEST 9: Last Owner CANNOT be demoted, suspended, revoked, deleted, unlinked, or moved
  PERFORM set_config('role', 'postgres', true);
  -- 9a. Demote
  v_failed := false;
  BEGIN
    UPDATE public.company_memberships SET role_key = 'admin' WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9a FAILED: Last owner was demoted!';
  -- 9b. Suspend
  v_failed := false;
  BEGIN
    UPDATE public.company_memberships SET membership_status = 'suspended' WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9b FAILED: Last owner was suspended!';
  -- 9c. Revoke
  v_failed := false;
  BEGIN
    UPDATE public.company_memberships SET membership_status = 'revoked' WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9c FAILED: Last owner was revoked!';
  -- 9d. DELETE
  v_failed := false;
  BEGIN
    DELETE FROM public.company_memberships WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9d FAILED: Last owner was deleted!';
  -- 9e. Unlink user_id
  v_failed := false;
  BEGIN
    UPDATE public.company_memberships SET user_id = NULL WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9e FAILED: Last owner user_id was set to NULL!';
  -- 9f. Move across companies
  v_failed := false;
  BEGIN
    UPDATE public.company_memberships SET company_id = v_comp_b WHERE id = v_mem_owner;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 9f FAILED: Last owner was moved to another company!';
  RAISE NOTICE 'PASS 9: Last owner protection verified (demote, suspend, revoke, DELETE, unlink, move)';

  -- TEST 10: Suspended user immediately loses company access
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM public.set_membership_status(v_mem_emp, 'suspended');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_a;
  ASSERT v_count = 0, 'TEST 10 FAILED: Suspended employee still saw Company A!';
  ASSERT private.is_company_member(v_comp_a) = false, 'TEST 10 FAILED: Suspended employee helper returned true!';
  RAISE NOTICE 'PASS 10: Suspended user immediately lost company access';

  -- TEST 11: Private helper hardening (no foreign UUID probing, no EXECUTE on internal helpers)
  -- 11a. Legacy p_user_id overloads MUST NOT exist
  ASSERT to_regprocedure('private.is_company_member(uuid,uuid)') IS NULL, 'TEST 11a FAILED: legacy is_company_member(uuid,uuid) still exists!';
  ASSERT to_regprocedure('private.get_member_role(uuid,uuid)') IS NULL, 'TEST 11a FAILED: legacy get_member_role(uuid,uuid) still exists!';
  ASSERT to_regprocedure('private.has_permission(uuid,text,uuid)') IS NULL, 'TEST 11a FAILED: legacy has_permission(uuid,text,uuid) still exists!';

  -- 11b. Calling *_internal helpers as authenticated MUST fail with insufficient_privilege
  v_failed := false;
  BEGIN
    PERFORM private.is_company_member_internal(v_comp_a, v_owner_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 11b FAILED: authenticated invoked is_company_member_internal!';

  v_failed := false;
  BEGIN
    PERFORM private.get_member_role_internal(v_comp_a, v_owner_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 11b FAILED: authenticated invoked get_member_role_internal!';

  v_failed := false;
  BEGIN
    PERFORM private.has_permission_internal(v_comp_a, 'finance.read', v_owner_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 11b FAILED: authenticated invoked has_permission_internal!';

  -- 11c. Internal lock and audit helpers MUST NOT be callable by authenticated
  v_failed := false;
  BEGIN
    PERFORM private.acquire_company_lock(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 11c FAILED: authenticated invoked acquire_company_lock!';

  v_failed := false;
  BEGIN
    PERFORM private.write_audit_log(v_comp_a, 'spoof', 'company', v_comp_a::text, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 11c FAILED: authenticated invoked write_audit_log!';

  -- 11d. Safe caller-scoped helpers still work strictly for auth.uid()
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  ASSERT private.is_company_member(v_comp_a) = true, 'TEST 11d FAILED: Owner A should be member of A';
  ASSERT private.is_company_member(v_comp_c) = false, 'TEST 11d FAILED: Owner A should NOT be member of C';
  ASSERT private.get_member_role(v_comp_a) = 'owner', 'TEST 11d FAILED: Owner A role mismatch';
  ASSERT private.has_permission(v_comp_a, 'finance.read') = true, 'TEST 11d FAILED: Owner A should have finance.read';
  RAISE NOTICE 'PASS 11: Private helpers hardened against foreign UUID inspection and direct internal execution';

  -- TEST 12: Owner-only permission override guardrail & type validation at write time
  v_failed := false;
  BEGIN
    PERFORM public.update_member_permissions(v_mem_admin, '{"company.billing.manage": true}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 12a FAILED: Owner-only billing override was allowed!';

  v_failed := false;
  BEGIN
    PERFORM public.update_member_permissions(v_mem_admin, '{"team.permissions.manage": true}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 12b FAILED: Owner-only permissions override was allowed!';

  v_failed := false;
  BEGIN
    PERFORM public.update_member_permissions(v_mem_admin, '{"finance.read": "yes"}'::jsonb);
  EXCEPTION WHEN invalid_parameter_value THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 12c FAILED: Non-boolean override value was accepted!';

  v_failed := false;
  BEGIN
    PERFORM public.update_member_permissions(v_mem_admin, '{"company.banking.read": true}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 12d FAILED: Owner-only banking override was allowed!';

  v_failed := false;
  BEGIN
    PERFORM public.update_member_permissions(v_mem_admin, '{"foo.invalid": true}'::jsonb);
  EXCEPTION WHEN invalid_parameter_value THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 12e FAILED: Unknown permission key was accepted!';
  RAISE NOTICE 'PASS 12: Owner-only override guardrails, unknown-key check, and JSON boolean validation verified';

  -- TEST 13: Normalized audit log payload for update_company_settings (no plaintext IBAN)
  PERFORM public.update_company_settings(
    v_comp_a,
    '   ',                       -- whitespace-only must preserve existing name
    '  Madrid Test Legal S.L. ',
    '  B00000001-X  ',
    '  Calle Mayor 10 ',
    '  Madrid  ',
    ' 600111222 ',
    ' admin@madrid.test ',
    '  ES99111122223333  ',
    21,
    '  Sede Norte ',
    '  PR  ',
    '  FA  '
  );

  SELECT old_data, new_data
  INTO v_audit_old, v_audit_new
  FROM public.audit_logs
  WHERE company_id = v_comp_a
    AND action = 'company.settings_updated'
  ORDER BY created_at DESC
  LIMIT 1;

  ASSERT v_audit_new ->> 'name' = 'Madrid Test', 'TEST 13 FAILED: whitespace-only name was not coalesced to old name!';
  ASSERT v_audit_new ->> 'legal_name' = 'Madrid Test Legal S.L.', 'TEST 13 FAILED: legal_name not trimmed!';
  ASSERT v_audit_new ->> 'tax_id' = 'B00000001-X', 'TEST 13 FAILED: tax_id not trimmed!';
  ASSERT v_audit_new ->> 'city' = 'Madrid', 'TEST 13 FAILED: city not trimmed!';
  ASSERT v_audit_new ->> 'estimate_prefix' = 'PR', 'TEST 13 FAILED: estimate_prefix not trimmed!';
  ASSERT v_audit_new ->> 'invoice_prefix' = 'FA', 'TEST 13 FAILED: invoice_prefix not trimmed!';
  ASSERT (v_audit_new ->> 'iban_updated')::boolean = true, 'TEST 13 FAILED: iban_updated flag missing!';
  ASSERT NOT (v_audit_new ? 'iban'), 'TEST 13 FAILED: plaintext IBAN leaked in audit_logs.new_data!';
  ASSERT NOT (v_audit_old ? 'iban'), 'TEST 13 FAILED: plaintext IBAN leaked in audit_logs.old_data!';
  RAISE NOTICE 'PASS 13: update_company_settings audit payload normalized without plaintext IBAN';

  -- TEST 14: Effective PostgreSQL privileges audit (including TRUNCATE, token_hash, join_code_attempts)
  PERFORM set_config('role', 'postgres', true);
  -- Sensitive columns on companies & employee_invitations must NOT be SELECTable by authenticated
  SELECT has_column_privilege('authenticated', 'public.companies', 'iban', 'SELECT') INTO v_check_bool;
  ASSERT v_check_bool = false, 'TEST 14 FAILED: authenticated can SELECT companies.iban!';
  SELECT has_column_privilege('authenticated', 'public.companies', 'worker_join_code_hash', 'SELECT') INTO v_check_bool;
  ASSERT v_check_bool = false, 'TEST 14 FAILED: authenticated can SELECT companies.worker_join_code_hash!';
  SELECT has_column_privilege('authenticated', 'public.companies', 'billing_customer_id', 'SELECT') INTO v_check_bool;
  ASSERT v_check_bool = false, 'TEST 14 FAILED: authenticated can SELECT companies.billing_customer_id!';
  SELECT has_column_privilege('authenticated', 'public.employee_invitations', 'token_hash', 'SELECT') INTO v_check_bool;
  ASSERT v_check_bool = false, 'TEST 14 FAILED: authenticated can SELECT employee_invitations.token_hash!';
  -- join_code_attempts must have ZERO client access
  ASSERT has_table_privilege('authenticated', 'public.join_code_attempts', 'SELECT') = false, 'TEST 14 FAILED: authenticated can SELECT join_code_attempts!';
  ASSERT has_table_privilege('authenticated', 'public.join_code_attempts', 'INSERT') = false, 'TEST 14 FAILED: authenticated can INSERT join_code_attempts!';
  -- profiles & catalogs must be least-privilege
  ASSERT has_table_privilege('authenticated', 'public.profiles', 'INSERT') = false, 'TEST 14 FAILED: authenticated can INSERT profiles!';
  ASSERT has_table_privilege('authenticated', 'public.profiles', 'DELETE') = false, 'TEST 14 FAILED: authenticated can DELETE profiles!';
  FOREACH v_tbl IN ARRAY ARRAY['roles', 'permissions', 'role_permissions'] LOOP
    ASSERT has_table_privilege('authenticated', 'public.' || v_tbl, 'INSERT') = false, format('TEST 14 FAILED: authenticated can INSERT %s', v_tbl);
    ASSERT has_table_privilege('authenticated', 'public.' || v_tbl, 'UPDATE') = false, format('TEST 14 FAILED: authenticated can UPDATE %s', v_tbl);
    ASSERT has_table_privilege('authenticated', 'public.' || v_tbl, 'DELETE') = false, format('TEST 14 FAILED: authenticated can DELETE %s', v_tbl);
  END LOOP;
  -- ALL Phase 1 tables must block anon SELECT and block anon/authenticated TRUNCATE
  FOREACH v_tbl IN ARRAY ARRAY[
    'roles', 'permissions', 'role_permissions', 'companies', 'profiles',
    'company_memberships', 'member_compensation', 'employee_invitations',
    'audit_logs', 'join_code_attempts'
  ] LOOP
    ASSERT has_table_privilege('anon', 'public.' || v_tbl, 'SELECT') = false, format('TEST 14 FAILED: anon can SELECT %s', v_tbl);
    ASSERT has_table_privilege('anon', 'public.' || v_tbl, 'TRUNCATE') = false, format('TEST 14 FAILED: anon can TRUNCATE %s', v_tbl);
    ASSERT has_table_privilege('authenticated', 'public.' || v_tbl, 'TRUNCATE') = false, format('TEST 14 FAILED: authenticated can TRUNCATE %s', v_tbl);
  END LOOP;
  -- audit_logs must be append-only (no INSERT/UPDATE/DELETE for authenticated/anon)
  ASSERT has_table_privilege('authenticated', 'public.audit_logs', 'INSERT') = false, 'TEST 14 FAILED: authenticated can INSERT audit_logs!';
  ASSERT has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE') = false, 'TEST 14 FAILED: authenticated can UPDATE audit_logs!';
  ASSERT has_table_privilege('authenticated', 'public.audit_logs', 'DELETE') = false, 'TEST 14 FAILED: authenticated can DELETE audit_logs!';
  -- anon must have zero EXECUTE on public RPCs and private helpers
  ASSERT has_function_privilege('anon', 'public.update_member_role(uuid,text)', 'EXECUTE') = false, 'TEST 14 FAILED: anon can execute update_member_role!';
  ASSERT has_function_privilege('anon', 'public.get_company_banking_info(uuid)', 'EXECUTE') = false, 'TEST 14 FAILED: anon can execute get_company_banking_info!';
  ASSERT has_function_privilege('anon', 'private.is_company_member(uuid)', 'EXECUTE') = false, 'TEST 14 FAILED: anon can execute private.is_company_member!';
  ASSERT has_function_privilege('authenticated', 'private.is_company_member_internal(uuid,uuid)', 'EXECUTE') = false, 'TEST 14 FAILED: authenticated can execute is_company_member_internal!';
  ASSERT has_function_privilege('authenticated', 'private.has_permission_internal(uuid,text,uuid)', 'EXECUTE') = false, 'TEST 14 FAILED: authenticated can execute has_permission_internal!';
  ASSERT has_function_privilege('authenticated', 'private.get_member_role_internal(uuid,uuid)', 'EXECUTE') = false, 'TEST 14 FAILED: authenticated can execute get_member_role_internal!';
  ASSERT has_function_privilege('authenticated', 'private.acquire_company_lock(uuid)', 'EXECUTE') = false, 'TEST 14 FAILED: authenticated can execute acquire_company_lock!';
  RAISE NOTICE 'PASS 14: Effective PostgreSQL column, table, TRUNCATE, and function privileges verified';

  -- TEST 15: Admin strictly blocked from banking read/write & promoting manager to admin
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.get_company_banking_info(v_comp_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 15a FAILED: Admin read company banking info!';

  v_failed := false;
  BEGIN
    PERFORM public.update_company_settings(
      v_comp_a, 'Madrid Test', 'Madrid Test S.L.', 'B00000001-X', '', 'Madrid', '', 'admin@madrid.test',
      'ES00999988887777', 21, 'Sede', 'PR', 'FA'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 15b FAILED: Admin updated company IBAN!';

  v_failed := false;
  BEGIN
    PERFORM public.update_member_role(v_mem_mgr, 'admin');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 15c FAILED: Admin promoted manager to admin!';
  RAISE NOTICE 'PASS 15: Admin blocked from banking info, IBAN updates, and admin promotion';

  -- TEST 16: set_membership_status CANNOT bypass review_membership_request for pending/invited
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pending_u, 'role', 'authenticated')::text, true);
  SELECT (public.submit_join_code_request(v_join_code) ->> 'membership_id')::uuid INTO v_mem_pending;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.set_membership_status(v_mem_pending, 'active');
  EXCEPTION WHEN invalid_parameter_value THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 16 FAILED: set_membership_status activated pending membership directly!';
  RAISE NOTICE 'PASS 16: set_membership_status blocks direct activation of pending/invited memberships';

  -- TEST 17: Unverified email blocked + join code brute-force rate limit & lockout
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_unverified, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.submit_join_code_request(v_join_code);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 17a FAILED: Unverified user submitted join code!';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  FOR v_i IN 1..4 LOOP
    v_res := public.submit_join_code_request('FRG-00000000-00000000-00000000');
    ASSERT (v_res ->> 'ok')::boolean = false, format('TEST 17b FAILED: attempt %s should fail', v_i);
    ASSERT v_res ->> 'error' = 'invalid_or_expired_join_code', format('TEST 17b FAILED: unexpected error on attempt %s', v_i);
  END LOOP;
  v_res := public.submit_join_code_request('FRG-00000000-00000000-00000000');
  ASSERT (v_res ->> 'ok')::boolean = false AND v_res ->> 'error' = 'too_many_join_code_attempts', 'TEST 17c FAILED: 5th attempt did not lock out!';
  -- Even a VALID code must remain blocked while locked out
  v_res := public.submit_join_code_request(v_join_code);
  ASSERT (v_res ->> 'ok')::boolean = false AND v_res ->> 'error' = 'too_many_join_code_attempts', 'TEST 17d FAILED: lockout bypassed with valid code!';
  PERFORM set_config('role', 'postgres', true);
  SELECT failed_attempts INTO v_count FROM public.join_code_attempts WHERE user_id = v_emp_a;
  ASSERT v_count = 5, 'TEST 17e FAILED: join_code_attempts counter not persisted!';
  RAISE NOTICE 'PASS 17: Unverified email rejected and join code rate-limit lockout persisted';

  -- TEST 18: profiles.active_company_id cannot point to a foreign company
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_emp_a, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    UPDATE public.profiles SET active_company_id = v_comp_c WHERE id = v_emp_a;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'TEST 18 FAILED: Employee pointed active_company_id to foreign company C!';
  RAISE NOTICE 'PASS 18: profiles.active_company_id cross-tenant guard verified';

  RAISE NOTICE 'ALL 18 PHASE-1 RLS & HARDENING ASSERTIONS PASSED (run phase1_last_owner_concurrency.sql Section C with 2 real sessions next).';
END;
$$;

ROLLBACK;
