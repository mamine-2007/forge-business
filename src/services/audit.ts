import type { SaasAuditLog, ServiceResult } from '../types/saas';
import { isSchemaMissingError, translateSaasError } from './permissions';
import { supabase } from './supabase';

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'company.created': 'Empresa creada',
  'company.settings_updated': 'Configuración actualizada',
  'company.join_code_rotated': 'Código de empresa regenerado',
  'company.join_code_revoked': 'Código de empresa revocado',
  'membership.created': 'Membresía creada',
  'membership.join_requested': 'Solicitud de incorporación',
  'membership.approved': 'Solicitud aprobada',
  'membership.rejected': 'Solicitud rechazada',
  'membership.role_changed': 'Rol actualizado',
  'membership.permissions_updated': 'Permisos modificados',
  'membership.suspended': 'Usuario suspendido',
  'membership.revoked': 'Membresía revocada',
  'membership.reactivated': 'Usuario reactivado',
  'invitation.created': 'Invitación emitida',
  'invitation.revoked': 'Invitación revocada',
  'supervision.assigned': 'Trabajador asignado a encargado',
  'supervision.removed': 'Asignación de encargado retirada',
  'member_compensation.updated': 'Coste salarial actualizado',
};

function mapAudit(row: Record<string, unknown>): SaasAuditLog {
  return {
    id: String(row.id ?? ''),
    companyId: row.company_id ? String(row.company_id) : null,
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    actorRoleKey: row.actor_role_key ? String(row.actor_role_key) : null,
    action: String(row.action ?? ''),
    entityType: String(row.entity_type ?? ''),
    entityId: String(row.entity_id ?? ''),
    oldData:
      row.old_data && typeof row.old_data === 'object'
        ? (row.old_data as Record<string, unknown>)
        : null,
    newData:
      row.new_data && typeof row.new_data === 'object'
        ? (row.new_data as Record<string, unknown>)
        : null,
    createdAt: String(row.created_at ?? ''),
  };
}

export async function fetchCompanyAuditLogs(
  companyId: string,
  limit = 40
): Promise<ServiceResult<SaasAuditLog[]>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const safeLimit = Math.min(100, Math.max(1, limit));
  const { data, error } = await supabase
    .from('audit_logs')
    .select(
      'id, company_id, actor_user_id, actor_role_key, action, entity_type, entity_id, old_data, new_data, created_at'
    )
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return { ok: true, data: rows.map(mapAudit) };
}
