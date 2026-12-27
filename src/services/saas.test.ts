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
});
