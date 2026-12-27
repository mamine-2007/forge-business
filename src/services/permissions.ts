import type { SaasRoleKey, ServiceResult } from '../types/saas';
import { supabase } from './supabase';

export const ROLE_LABELS: Record<SaasRoleKey, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  manager: 'Encargado',
  employee: 'Trabajador',
};

export const ROLE_RANK: Record<SaasRoleKey, number> = {
  owner: 100,
  admin: 80,
  manager: 50,
  employee: 10,
};

/**
 * Financial / privileged permissions that must NEVER be granted to managers/employees
 * or modified via browser-side role overrides.
 */
export const FINANCIAL_PERMISSION_KEYS = new Set<string>([
  'company.banking.read',
  'company.banking.manage',
  'team.compensation.read',
  'team.compensation.manage',
  'quotes.read',
  'quotes.write',
  'invoices.read',
  'invoices.write',
  'finance.read',
  'finance.write',
  'materials.cost.read',
  'projects.financials.read',
]);

export const OWNER_ONLY_PERMISSION_KEYS = new Set<string>([
  'company.billing.read',
  'company.billing.manage',
  'company.banking.read',
  'company.banking.manage',
  'team.permissions.manage',
]);

/**
 * Mirrors private.is_permission_delegable_for_role in PostgreSQL.
 * Default-deny allowlist: any unknown/future permission is denied for
 * employee, manager, and admin until explicitly allowlisted.
 * UI helper only — authoritative enforcement ALWAYS runs inside PostgreSQL.
 */
export const EMPLOYEE_ALLOWED_PERMISSIONS = new Set<string>([
  'projects.read_assigned',
  'tasks.write_assigned',
  'incidents.write',
  'photos.write',
  'work_logs.write',
  'documents.read_worker',
  'schedule.read_assigned',
  'time_entries.self',
  'app.worker.access',
]);

export const MANAGER_ALLOWED_PERMISSIONS = new Set<string>([
  'team.read_assigned',
  'projects.read_assigned',
  'tasks.write_all',
  'tasks.write_assigned',
  'incidents.write',
  'photos.write',
  'work_logs.write',
  'work_logs.approve',
  'documents.read_worker',
  'materials.read',
  'schedule.read_assigned',
  'schedule.write',
  'time_entries.self',
  'time_entries.read_team',
  'time_entries.approve',
  'app.business.access',
  'app.worker.access',
]);

export const ADMIN_ALLOWED_PERMISSIONS = new Set<string>([
  'company.fiscal.read',
  'company.settings.read',
  'company.settings.manage',
  'team.read_all',
  'team.read_assigned',
  'team.manage',
  'team.roles.manage',
  'team.compensation.read',
  'team.compensation.manage',
  'invitations.manage',
  'audit.read',
  'clients.read',
  'clients.write',
  'quotes.read',
  'quotes.write',
  'invoices.read',
  'invoices.write',
  'finance.read',
  'finance.write',
  'materials.read',
  'materials.write',
  'materials.cost.read',
  'suppliers.read',
  'suppliers.write',
  'purchases.read',
  'purchases.write',
  'projects.read_all',
  'projects.read_assigned',
  'projects.write',
  'projects.financials.read',
  'tasks.write_all',
  'tasks.write_assigned',
  'incidents.write',
  'photos.write',
  'work_logs.write',
  'work_logs.approve',
  'documents.read_all',
  'documents.read_worker',
  'schedule.read_all',
  'schedule.read_assigned',
  'schedule.write',
  'time_entries.self',
  'time_entries.read_team',
  'time_entries.approve',
  'ai.use',
  'app.business.access',
  'app.worker.access',
]);

export function isPermissionDelegableForRole(
  roleKey: SaasRoleKey,
  permissionKey: string
): boolean {
  if (roleKey === 'owner') return true;
  if (roleKey === 'employee') return EMPLOYEE_ALLOWED_PERMISSIONS.has(permissionKey);
  if (roleKey === 'manager') return MANAGER_ALLOWED_PERMISSIONS.has(permissionKey);
  if (roleKey === 'admin') return ADMIN_ALLOWED_PERMISSIONS.has(permissionKey);
  return false;
}

export function isPermissionForbiddenForRole(
  roleKey: SaasRoleKey,
  permissionKey: string
): boolean {
  return !isPermissionDelegableForRole(roleKey, permissionKey);
}

export const DEFAULT_ROLE_PERMISSIONS: Record<SaasRoleKey, readonly string[]> = {
  owner: [
    'company.fiscal.read',
    'company.settings.read',
    'company.settings.manage',
    'company.billing.read',
    'company.billing.manage',
    'company.banking.read',
    'company.banking.manage',
    'team.read_all',
    'team.read_assigned',
    'team.manage',
    'team.roles.manage',
    'team.permissions.manage',
    'team.compensation.read',
    'team.compensation.manage',
    'invitations.manage',
    'audit.read',
    'clients.read',
    'clients.write',
    'quotes.read',
    'quotes.write',
    'invoices.read',
    'invoices.write',
    'finance.read',
    'finance.write',
    'materials.read',
    'materials.write',
    'materials.cost.read',
    'suppliers.read',
    'suppliers.write',
    'purchases.read',
    'purchases.write',
    'projects.read_all',
    'projects.read_assigned',
    'projects.write',
    'projects.financials.read',
    'tasks.write_all',
    'tasks.write_assigned',
    'incidents.write',
    'photos.write',
    'work_logs.write',
    'work_logs.approve',
    'documents.read_all',
    'documents.read_worker',
    'schedule.read_all',
    'schedule.read_assigned',
    'schedule.write',
    'time_entries.self',
    'time_entries.read_team',
    'time_entries.approve',
    'ai.use',
    'app.business.access',
    'app.worker.access',
  ],
  admin: Array.from(ADMIN_ALLOWED_PERMISSIONS),
  manager: Array.from(MANAGER_ALLOWED_PERMISSIONS),
  employee: Array.from(EMPLOYEE_ALLOWED_PERMISSIONS),
};

/**
 * UI helper only — authoritative enforcement ALWAYS runs in PostgreSQL RLS / RPCs.
 */
export function hasEffectivePermission(
  effectivePermissions: readonly string[],
  permissionKey: string
): boolean {
  return effectivePermissions.includes(permissionKey);
}

export function canAccessFinancials(effectivePermissions: readonly string[]): boolean {
  return (
    effectivePermissions.includes('finance.read') ||
    effectivePermissions.includes('invoices.read') ||
    effectivePermissions.includes('company.banking.read')
  );
}

export function canActorManageTargetRole(
  actorRole: SaasRoleKey,
  targetCurrentRole: SaasRoleKey,
  targetNextRole?: SaasRoleKey
): boolean {
  if (actorRole === 'owner') return true;
  if (actorRole === 'admin') {
    if (targetCurrentRole === 'owner' || targetCurrentRole === 'admin') return false;
    if (targetNextRole && (targetNextRole === 'owner' || targetNextRole === 'admin')) return false;
    return true;
  }
  return false;
}

export function isSchemaMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = (err.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === '42883' ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

export function translateSaasError(err: { code?: string; message?: string } | null | undefined): string {
  if (!err) return 'Error desconocido.';
  const msg = (err.message ?? '').toLowerCase();
  if (isSchemaMissingError(err)) {
    return 'Las tablas SQL de la Fase 1 aún no están ejecutadas en Supabase.';
  }
  if (msg.includes('cannot_remove_last_owner')) {
    return 'No se puede eliminar, degradar ni suspender al último propietario activo.';
  }
  if (msg.includes('cannot_self_approve')) {
    return 'No puedes aprobar tu propia solicitud.';
  }
  if (msg.includes('cannot_modify_own_role')) {
    return 'No puedes cambiar tu propio rol.';
  }
  if (msg.includes('cannot_modify_own_membership_status')) {
    return 'No puedes suspender ni revocar tu propia membresía.';
  }
  if (msg.includes('cannot_self_activate')) {
    return 'No puedes activar tu propia membresía.';
  }
  if (msg.includes('forbidden_override_for_role')) {
    return 'Ese permiso está prohibido por política de seguridad para este rol.';
  }
  if (msg.includes('invalid_supervision_roles')) {
    return 'Solo se puede asignar un trabajador a un encargado.';
  }
  if (msg.includes('invalid_supervision_status')) {
    return 'La supervisión solo permite un encargado y un trabajador con membresía activa.';
  }
  if (msg.includes('invalid_supervision_parameters')) {
    return 'Los parámetros de supervisión no son válidos.';
  }
  if (msg.includes('immutable_company_id')) {
    return 'No está permitido mover una membresía a otra empresa.';
  }
  if (msg.includes('cannot_modify_own_permissions')) {
    return 'No puedes modificar tus propios permisos.';
  }
  if (msg.includes('invitation_not_revokable')) {
    return 'Esta invitación ya no se puede revocar.';
  }
  if (msg.includes('invalid_invitation_id')) {
    return 'Identificador de invitación no válido.';
  }
  if (msg.includes('invalid_company_id')) {
    return 'Identificador de empresa no válido.';
  }
  if (msg.includes('invalid_membership_id')) {
    return 'Identificador de membresía no válido.';
  }
  if (msg.includes('queue_full')) {
    return 'Esta empresa ha alcanzado el límite temporal de solicitudes pendientes.';
  }
  if (msg.includes('invitation_membership_company_mismatch')) {
    return 'La ficha de miembro no pertenece a la empresa indicada.';
  }
  if (msg.includes('invitation_membership_not_invitable')) {
    return 'La ficha seleccionada no está disponible para invitación.';
  }
  if (msg.includes('invitation_role_mismatch')) {
    return 'El rol de la invitación no coincide con el rol de la ficha.';
  }
  if (msg.includes('invitation_email_mismatch')) {
    return 'El correo de la invitación no coincide con el correo de la ficha.';
  }
  if (msg.includes('invalid_email_format')) {
    return 'Introduce un correo electrónico válido.';
  }
  if (msg.includes('only_owner_can_review_join_code_request')) {
    return 'Solo el propietario puede aprobar o rechazar solicitudes enviadas con código de empresa.';
  }
  if (msg.includes('invitation_email_already_member')) {
    return 'Ya existe una membresía activa o pendiente con ese correo en la empresa.';
  }
  if (msg.includes('email_not_verified')) {
    return 'Debes confirmar tu correo electrónico antes de aceptar la invitación.';
  }
  if (msg.includes('invitation_expired')) {
    return 'La invitación ha caducado.';
  }
  if (msg.includes('pgcrypto_missing')) {
    return 'La extensión pgcrypto no está instalada en PostgreSQL.';
  }
  if (msg.includes('only_owner_can')) {
    return 'Solo el propietario puede gestionar permisos, facturación, cuenta bancaria o roles de administrador/propietario.';
  }
  if (msg.includes('invalid_or_expired_join_code')) {
    return 'El código de empresa no es válido, está revocado o ha caducado.';
  }
  if (msg.includes('rate_limited')) {
    return 'Demasiados intentos fallidos. Espera antes de volver a intentarlo.';
  }
  if (msg.includes('forbidden_banking_info')) {
    return 'Solo el propietario puede consultar los datos bancarios de la empresa.';
  }
  if (msg.includes('forbidden_banking_manage')) {
    return 'Solo el propietario puede modificar los datos bancarios de la empresa.';
  }
  if (msg.includes('forbidden_billing_info')) {
    return 'Solo el propietario puede consultar el plan y la facturación SaaS.';
  }
  if (msg.includes('forbidden')) {
    return 'No tienes permisos suficientes en el servidor para realizar esta operación.';
  }
  if (msg.includes('invalid_compensation_amount')) {
    return 'El coste por hora debe estar entre 0 y 100.000.';
  }
  if (msg.includes('invalid_vat_rate')) {
    return 'El porcentaje de IVA debe estar entre 0 y 100.';
  }
  if (msg.includes('invalid_iban_length')) {
    return 'El IBAN no puede superar los 64 caracteres.';
  }
  if (msg.includes('invalid_prefix_length')) {
    return 'Los prefijos deben tener entre 1 y 12 caracteres.';
  }
  if (msg.includes('invalid_status_transition')) {
    return 'Transición de estado de membresía no permitida.';
  }
  if (msg.includes('invalid_display_name')) {
    return 'Introduce un nombre válido (entre 2 y 120 caracteres).';
  }
  if (msg.includes('invalid_expiration_days')) {
    return 'La caducidad del código debe estar entre 1 y 30 días.';
  }
  if (msg.includes('invalid_expiration_hours')) {
    return 'La caducidad de la invitación debe estar entre 1 y 720 horas.';
  }
  if (msg.includes('company_inactive')) {
    return 'La empresa seleccionada no está activa.';
  }
  if (msg.includes('company_not_found')) {
    return 'La empresa indicada no existe.';
  }
  if (msg.includes('invalid_company_name')) {
    return 'Introduce un nombre de empresa válido (entre 2 y 160 caracteres).';
  }
  if (msg.includes('unauthenticated')) {
    return 'Debes iniciar sesión primero.';
  }
  return err.message ?? 'Operación denegada por el servidor.';
}

/**
 * Loads effective permissions computed server-side by PostgreSQL.
 */
export async function fetchMyEffectivePermissions(
  companyId: string
): Promise<ServiceResult<string[]>> {
  if (!supabase) {
    return { ok: false, error: 'Supabase no está configurado.' };
  }
  const { data, error } = await supabase.rpc('get_my_effective_permissions', {
    p_company_id: companyId,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  return { ok: true, data: Array.isArray(data) ? (data as string[]) : [] };
}
