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
  'company.billing.manage',
  'team.permissions.manage',
  'company.banking.read',
]);

export const DEFAULT_ROLE_PERMISSIONS: Record<SaasRoleKey, readonly string[]> = {
  owner: [
    'company.settings.read',
    'company.settings.manage',
    'company.billing.manage',
    'company.banking.read',
    'team.read',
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
  admin: [
    'company.settings.read',
    'company.settings.manage',
    'team.read',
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
  ],
  manager: [
    'company.settings.read',
    'team.read',
    'projects.read_assigned',
    'projects.write',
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
  ],
  employee: [
    'projects.read_assigned',
    'tasks.write_assigned',
    'incidents.write',
    'photos.write',
    'work_logs.write',
    'documents.read_worker',
    'schedule.read_assigned',
    'time_entries.self',
    'app.worker.access',
  ],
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
  if (msg.includes('cannot_self_activate')) {
    return 'No puedes activar tu propia membresía.';
  }
  if (msg.includes('only_owner_can')) {
    return 'Solo el propietario puede gestionar permisos o roles de administrador/propietario.';
  }
  if (msg.includes('cannot_activate_pending_membership')) {
    return 'No se puede activar una membresía pendiente directamente. Usa el flujo de aprobación.';
  }
  if (msg.includes('email_not_verified')) {
    return 'Debes verificar tu correo electrónico antes de usar un código de empresa.';
  }
  if (msg.includes('too_many_join_code_attempts')) {
    return 'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.';
  }
  if (msg.includes('invalid_permission_key')) {
    return 'Se envió una clave de permiso no válida.';
  }
  if (msg.includes('invalid_or_expired_join_code')) {
    return 'El código de empresa no es válido, está revocado o ha caducado.';
  }
  if (msg.includes('forbidden')) {
    return 'No tienes permisos suficientes en el servidor para realizar esta operación.';
  }
  if (msg.includes('invalid_company_name')) {
    return 'Introduce un nombre de empresa válido (mínimo 2 caracteres).';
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
