import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessFinancials,
  canActorManageTargetRole,
  DEFAULT_ROLE_PERMISSIONS,
  FINANCIAL_PERMISSION_KEYS,
  isSchemaMissingError,
  translateSaasError,
} from './permissions';
import { isValidJoinCodeFormat, normalizeJoinCode } from './invitations';

test('manager and employee default permission matrices contain zero financial permissions', () => {
  for (const perm of FINANCIAL_PERMISSION_KEYS) {
    assert.equal(
      DEFAULT_ROLE_PERMISSIONS.manager.includes(perm),
      false,
      `Manager must NOT have financial permission: ${perm}`
    );
    assert.equal(
      DEFAULT_ROLE_PERMISSIONS.employee.includes(perm),
      false,
      `Employee must NOT have financial permission: ${perm}`
    );
  }
  assert.equal(canAccessFinancials(DEFAULT_ROLE_PERMISSIONS.manager), false);
  assert.equal(canAccessFinancials(DEFAULT_ROLE_PERMISSIONS.employee), false);
  assert.equal(canAccessFinancials(DEFAULT_ROLE_PERMISSIONS.owner), true);
  assert.equal(canAccessFinancials(DEFAULT_ROLE_PERMISSIONS.admin), true);
});

test('employee only receives FORGE Worker access and never FORGE Business access', () => {
  assert.equal(DEFAULT_ROLE_PERMISSIONS.employee.includes('app.worker.access'), true);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.employee.includes('app.business.access'), false);
});

test('admin cannot alter owner or another admin or promote anyone to owner/admin', () => {
  assert.equal(canActorManageTargetRole('admin', 'owner'), false);
  assert.equal(canActorManageTargetRole('admin', 'admin'), false);
  assert.equal(canActorManageTargetRole('admin', 'employee', 'owner'), false);
  assert.equal(canActorManageTargetRole('admin', 'manager', 'admin'), false);
  assert.equal(canActorManageTargetRole('admin', 'employee', 'manager'), true);
  assert.equal(canActorManageTargetRole('owner', 'admin', 'manager'), true);
  assert.equal(canActorManageTargetRole('manager', 'employee', 'manager'), false);
  assert.equal(canActorManageTargetRole('employee', 'employee', 'owner'), false);
});

test('join code normalization and format validation', () => {
  assert.equal(normalizeJoinCode(' frg-a1b2-c3d4 '), 'FRG-A1B2-C3D4');
  assert.equal(isValidJoinCodeFormat('frg-a1b2c3d4-e5f6a7b8-c9d0e1f2'), true);
  assert.equal(isValidJoinCodeFormat('FRG-12345678-87654321-ABCDEF01'), true);
  assert.equal(isValidJoinCodeFormat('frg-a1b2-c3d4'), true);
  assert.equal(isValidJoinCodeFormat('INVALID-CODE'), false);
  assert.equal(isValidJoinCodeFormat(''), false);
});

test('translateSaasError detects missing schema and maps PostgreSQL security exceptions cleanly', () => {
  assert.equal(isSchemaMissingError({ code: 'PGRST205', message: 'table not found' }), true);
  assert.equal(isSchemaMissingError({ code: '42P01', message: 'relation does not exist' }), true);
  assert.match(translateSaasError({ message: 'cannot_remove_last_owner' }), /último propietario/i);
  assert.match(translateSaasError({ message: 'cannot_self_approve' }), /propia solicitud/i);
  assert.match(translateSaasError({ message: 'cannot_modify_own_role' }), /propio rol/i);
  assert.match(translateSaasError({ message: 'invalid_or_expired_join_code' }), /código/i);
  assert.match(translateSaasError({ message: 'email_not_verified' }), /verificar tu correo/i);
  assert.match(translateSaasError({ message: 'too_many_join_code_attempts' }), /demasiados intentos/i);
  assert.match(translateSaasError({ message: 'cannot_activate_pending_membership' }), /pendiente/i);
  assert.match(translateSaasError({ message: 'invalid_permission_key' }), /clave de permiso/i);
  assert.match(
    translateSaasError({ message: 'only_owner_can_hold_owner_only_permissions' }),
    /solo el propietario/i
  );
  assert.match(
    translateSaasError({ message: 'forbidden_permissions_manage' }),
    /no tienes permisos/i
  );
});

test('admin cannot hold owner-only permissions and owner holds all financial/owner-only permissions', async () => {
  const { OWNER_ONLY_PERMISSION_KEYS } = await import('./permissions');
  assert.equal(OWNER_ONLY_PERMISSION_KEYS.has('company.banking.read'), true);
  for (const perm of OWNER_ONLY_PERMISSION_KEYS) {
    assert.equal(DEFAULT_ROLE_PERMISSIONS.owner.includes(perm), true);
    assert.equal(DEFAULT_ROLE_PERMISSIONS.admin.includes(perm), false);
    assert.equal(DEFAULT_ROLE_PERMISSIONS.manager.includes(perm), false);
    assert.equal(DEFAULT_ROLE_PERMISSIONS.employee.includes(perm), false);
  }
  for (const perm of FINANCIAL_PERMISSION_KEYS) {
    assert.equal(DEFAULT_ROLE_PERMISSIONS.owner.includes(perm), true);
  }
});

test('Phase 1 SQL migrations keep hardened locks, privileges, rate limiting, and zero service_role', async () => {
  const fs = await import('node:fs');
  const sql1 = fs.readFileSync(
    'supabase/migrations/20261227000001_phase1_schema_rbac.sql',
    'utf8'
  );
  const sql2 = fs.readFileSync(
    'supabase/migrations/20261227000002_phase1_seed_rbac.sql',
    'utf8'
  );
  const sql3 = fs.readFileSync(
    'supabase/migrations/20261227000003_phase1_rls_and_rpcs.sql',
    'utf8'
  );
  assert.equal(/service_role|sb_secret_/i.test(sql1 + sql2 + sql3), false);
  assert.match(sql1, /CREATE TABLE IF NOT EXISTS public\.join_code_attempts/);
  assert.match(sql2, /'company\.billing\.manage', 'team\.permissions\.manage', 'company\.banking\.read'/);
  assert.match(sql3, /pg_advisory_xact_lock/);
  assert.match(sql3, /hashtextextended/);
  assert.match(sql3, /REVOKE ALL ON public\.profiles\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /REVOKE ALL ON public\.roles\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /REVOKE ALL ON public\.permissions\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /REVOKE ALL ON public\.role_permissions\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /REVOKE TRUNCATE ON TABLE/);
  assert.match(sql3, /ALTER TABLE public\.join_code_attempts\s+FORCE ROW LEVEL SECURITY/);
  assert.match(sql3, /NEVER expose token_hash/);
  assert.match(sql3, /gen_random_bytes\(12\)/);
  assert.match(sql3, /email_confirmed_at/);
  assert.match(sql3, /too_many_join_code_attempts/);
  assert.match(sql3, /cannot_activate_pending_membership/);
  assert.match(sql3, /invalid_permission_key/);
  assert.match(sql3, /DROP FUNCTION IF EXISTS private\.is_company_member\(UUID, UUID\)/);
  assert.match(sql3, /DROP FUNCTION IF EXISTS private\.get_member_role\(UUID, UUID\)/);
  assert.match(sql3, /DROP FUNCTION IF EXISTS private\.has_permission\(UUID, TEXT, UUID\)/);
  assert.match(sql3, /private\.is_company_member_internal\(UUID, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /private\.has_permission_internal\(UUID, TEXT, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /private\.acquire_company_lock\(UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql3, /company_id <> OLD\.company_id/);
  assert.match(sql3, /'iban_updated', v_iban_updated/);
  assert.equal(fs.existsSync('supabase/tests/phase1_last_owner_concurrency.sql'), true);
});

