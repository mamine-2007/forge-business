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
  assert.equal(isValidJoinCodeFormat('frg-a1b2-c3d4'), true);
  assert.equal(isValidJoinCodeFormat('FRG-1234-ABCD'), true);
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

test('Phase 1 SQL migration keeps hardened locks, separated private helpers, and zero service_role', async () => {
  const fs = await import('node:fs');
  const sql = fs.readFileSync(
    'supabase/migrations/20261227000003_phase1_rls_and_rpcs.sql',
    'utf8'
  );
  assert.equal(/service_role|sb_secret_/i.test(sql), false);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /hashtextextended/);
  assert.match(sql, /DROP FUNCTION IF EXISTS private\.is_company_member\(UUID, UUID\)/);
  assert.match(sql, /DROP FUNCTION IF EXISTS private\.get_member_role\(UUID, UUID\)/);
  assert.match(sql, /DROP FUNCTION IF EXISTS private\.has_permission\(UUID, TEXT, UUID\)/);
  assert.match(sql, /private\.is_company_member_internal\(UUID, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /private\.has_permission_internal\(UUID, TEXT, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /private\.acquire_company_lock\(UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /company_id <> OLD\.company_id/);
  assert.match(sql, /'iban_updated', v_iban_updated/);
  assert.equal(fs.existsSync('supabase/tests/phase1_last_owner_concurrency.sql'), true);
});

