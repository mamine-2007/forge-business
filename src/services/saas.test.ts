import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessFinancials,
  canActorManageTargetRole,
  DEFAULT_ROLE_PERMISSIONS,
  FINANCIAL_PERMISSION_KEYS,
  isPermissionForbiddenForRole,
  isSchemaMissingError,
  OWNER_ONLY_PERMISSION_KEYS,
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

test('manager is strictly scoped and lacks global team/company fiscal access', () => {
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager.includes('team.read_assigned'), true);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager.includes('team.read_all'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager.includes('company.settings.read'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager.includes('company.fiscal.read'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager.includes('projects.write'), false);
});

test('admin lacks Owner-only banking read/write, billing, and permission override controls', () => {
  for (const perm of OWNER_ONLY_PERMISSION_KEYS) {
    assert.equal(
      DEFAULT_ROLE_PERMISSIONS.admin.includes(perm),
      false,
      `Admin must NOT have Owner-only permission: ${perm}`
    );
    assert.equal(isPermissionForbiddenForRole('admin', perm), true);
    assert.equal(isPermissionForbiddenForRole('owner', perm), false);
  }
  assert.equal(DEFAULT_ROLE_PERMISSIONS.admin.includes('company.banking.read'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.admin.includes('company.banking.manage'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.admin.includes('company.fiscal.read'), true);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.admin.includes('company.settings.manage'), true);
});

test('explicit delegable allowlist denies Business/financial overrides AND unknown future keys by default', () => {
  assert.equal(DEFAULT_ROLE_PERMISSIONS.employee.includes('app.worker.access'), true);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.employee.includes('app.business.access'), false);
  assert.equal(isPermissionForbiddenForRole('employee', 'app.worker.access'), false);
  assert.equal(isPermissionForbiddenForRole('employee', 'app.business.access'), true);
  assert.equal(isPermissionForbiddenForRole('employee', 'invoices.read'), true);
  assert.equal(isPermissionForbiddenForRole('employee', 'company.fiscal.read'), true);
  assert.equal(isPermissionForbiddenForRole('manager', 'team.read_all'), true);
  assert.equal(isPermissionForbiddenForRole('manager', 'company.banking.read'), true);
  assert.equal(isPermissionForbiddenForRole('manager', 'finance.read'), true);
  assert.equal(isPermissionForbiddenForRole('admin', 'company.banking.read'), true);
  // Default-deny for unlisted future permission keys
  assert.equal(isPermissionForbiddenForRole('employee', 'future.secret.module'), true);
  assert.equal(isPermissionForbiddenForRole('manager', 'future.secret.module'), true);
  assert.equal(isPermissionForbiddenForRole('admin', 'future.secret.module'), true);
  assert.equal(isPermissionForbiddenForRole('owner', 'future.secret.module'), false);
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

test('join code normalization and 128-bit format validation', () => {
  const valid = 'FRG-01234567-89ABCDEF-FEDCBA98-76543210';
  assert.equal(normalizeJoinCode(' frg-01234567-89abcdef-fedcba98-76543210 '), valid);
  assert.equal(isValidJoinCodeFormat(valid.toLowerCase()), true);
  assert.equal(isValidJoinCodeFormat(valid), true);
  // Legacy weak 32-bit format must be rejected
  assert.equal(isValidJoinCodeFormat('FRG-A1B2-C3D4'), false);
  // Non-hex characters must be rejected
  assert.equal(isValidJoinCodeFormat('FRG-ZZZZZZZZ-89ABCDEF-FEDCBA98-76543210'), false);
  assert.equal(isValidJoinCodeFormat('INVALID-CODE'), false);
  assert.equal(isValidJoinCodeFormat(''), false);
});

test('translateSaasError detects missing schema and maps PostgreSQL security exceptions cleanly', () => {
  assert.equal(isSchemaMissingError({ code: 'PGRST205', message: 'table not found' }), true);
  assert.equal(isSchemaMissingError({ code: '42P01', message: 'relation does not exist' }), true);
  assert.match(translateSaasError({ message: 'cannot_remove_last_owner' }), /último propietario/i);
  assert.match(translateSaasError({ message: 'cannot_self_approve' }), /propia solicitud/i);
  assert.match(translateSaasError({ message: 'cannot_modify_own_role' }), /propio rol/i);
  assert.match(translateSaasError({ message: 'cannot_modify_own_membership_status' }), /propia membresía/i);
  assert.match(translateSaasError({ message: 'forbidden_override_for_role' }), /prohibido/i);
  assert.match(translateSaasError({ message: 'invitation_membership_company_mismatch' }), /empresa/i);
  assert.match(translateSaasError({ message: 'invitation_role_mismatch' }), /rol/i);
  assert.match(translateSaasError({ message: 'invitation_email_mismatch' }), /correo/i);
  assert.match(translateSaasError({ message: 'invitation_email_already_member' }), /membresía/i);
  assert.match(translateSaasError({ message: 'only_owner_can_review_join_code_request' }), /propietario/i);
  assert.match(translateSaasError({ message: 'email_not_verified' }), /confirmar/i);
  assert.match(translateSaasError({ message: 'invitation_expired' }), /caducado/i);
  assert.match(translateSaasError({ message: 'invalid_or_expired_join_code' }), /código/i);
  assert.match(translateSaasError({ message: 'rate_limited' }), /intentos/i);
  assert.match(translateSaasError({ message: 'invalid_compensation_amount' }), /coste/i);
  assert.match(translateSaasError({ message: 'invalid_vat_rate' }), /iva/i);
  assert.match(translateSaasError({ message: 'invalid_status_transition' }), /transición/i);
  assert.match(translateSaasError({ message: 'invalid_display_name' }), /nombre/i);
  assert.match(translateSaasError({ message: 'forbidden_banking_info' }), /bancari/i);
  assert.match(translateSaasError({ message: 'invalid_supervision_status' }), /activa/i);
  assert.match(translateSaasError({ message: 'immutable_company_id' }), /otra empresa/i);
  assert.match(translateSaasError({ message: 'invitation_not_revokable' }), /revocar/i);
  assert.match(translateSaasError({ message: 'queue_full' }), /solicitudes pendientes/i);
  assert.match(translateSaasError({ message: 'invalid_iban_length' }), /iban/i);
  assert.match(translateSaasError({ message: 'invalid_prefix_length' }), /prefijos/i);
  assert.match(translateSaasError({ message: 'cannot_modify_own_permissions' }), /propios permisos/i);
});
