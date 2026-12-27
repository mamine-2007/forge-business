import type {
  InvitationChannel,
  InvitationStatus,
  SaasInvitation,
  SaasRoleKey,
  ServiceResult,
} from '../types/saas';
import { isSchemaMissingError, translateSaasError } from './permissions';
import { supabase } from './supabase';

export function normalizeJoinCode(rawCode: string): string {
  return rawCode.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidJoinCodeFormat(rawCode: string): boolean {
  const clean = normalizeJoinCode(rawCode);
  return /^FRG-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}$/.test(clean);
}

function mapInvitation(row: Record<string, unknown>): SaasInvitation {
  return {
    id: String(row.id ?? ''),
    companyId: String(row.company_id ?? ''),
    membershipId: row.membership_id ? String(row.membership_id) : null,
    email: row.email ? String(row.email) : null,
    fullName: String(row.full_name ?? ''),
    roleKey: (String(row.role_key ?? 'employee') as Exclude<SaasRoleKey, 'owner'>),
    channel: (String(row.channel ?? 'email') as InvitationChannel),
    status: (String(row.status ?? 'pending') as InvitationStatus),
    expiresAt: String(row.expires_at ?? ''),
    invitedBy: row.invited_by ? String(row.invited_by) : null,
    requestedBy: row.requested_by ? String(row.requested_by) : null,
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    createdAt: String(row.created_at ?? ''),
  };
}

export async function fetchCompanyInvitations(
  companyId: string
): Promise<ServiceResult<SaasInvitation[]>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase
    .from('employee_invitations')
    .select(
      'id, company_id, membership_id, email, full_name, role_key, channel, status, expires_at, invited_by, requested_by, reviewed_by, reviewed_at, created_at'
    )
    .eq('company_id', companyId)
    .order('created_at', { ascending: false });

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return { ok: true, data: rows.map(mapInvitation) };
}

export async function rotateWorkerJoinCode(
  companyId: string,
  expiresInDays = 14
): Promise<ServiceResult<{ joinCode: string; expiresAt: string }>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase.rpc('rotate_worker_join_code', {
    p_company_id: companyId,
    p_expires_in_days: expiresInDays,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const res = (data ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    data: {
      joinCode: String(res.join_code ?? ''),
      expiresAt: String(res.expires_at ?? ''),
    },
  };
}

export async function revokeWorkerJoinCode(companyId: string): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('revoke_worker_join_code', {
    p_company_id: companyId,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  return { ok: true };
}

export async function createEmployeeInvitation(input: {
  companyId: string;
  email: string;
  fullName?: string;
  roleKey?: Exclude<SaasRoleKey, 'owner'>;
  membershipId?: string;
  expiresInHours?: number;
}): Promise<ServiceResult<{ invitationId: string; inviteToken: string; expiresAt: string }>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  if (!input.email.trim().includes('@')) {
    return { ok: false, error: 'Introduce un correo electrónico válido.' };
  }
  const { data, error } = await supabase.rpc('create_employee_invitation', {
    p_company_id: input.companyId,
    p_email: input.email.trim().toLowerCase(),
    p_full_name: (input.fullName ?? '').trim(),
    p_role_key: input.roleKey ?? 'employee',
    p_membership_id: input.membershipId ?? null,
    p_expires_in_hours: input.expiresInHours ?? 72,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const res = (data ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    data: {
      invitationId: String(res.invitation_id ?? ''),
      inviteToken: String(res.invite_token ?? ''),
      expiresAt: String(res.expires_at ?? ''),
    },
  };
}

export async function revokeEmployeeInvitation(
  invitationId: string
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('revoke_employee_invitation', {
    p_invitation_id: invitationId,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  return { ok: true };
}

export async function acceptEmployeeInvitation(
  rawToken: string
): Promise<ServiceResult<{ companyId: string; companyName: string; membershipId: string; roleKey: string }>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const clean = rawToken.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(clean)) {
    return { ok: false, error: 'El token de invitación no tiene un formato válido.' };
  }
  const { data, error } = await supabase.rpc('accept_employee_invitation', {
    p_raw_token: clean,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const res = (data ?? {}) as Record<string, unknown>;
  if (res.ok === false) {
    return {
      ok: false,
      error:
        typeof res.message === 'string' && res.message.trim()
          ? res.message
          : translateSaasError({ message: String(res.status ?? 'invalid_or_expired') }),
    };
  }
  return {
    ok: true,
    data: {
      companyId: String(res.company_id ?? ''),
      companyName: String(res.company_name ?? ''),
      membershipId: String(res.membership_id ?? ''),
      roleKey: String(res.role_key ?? 'employee'),
    },
  };
}

export async function submitJoinCodeRequest(
  rawCode: string
): Promise<ServiceResult<{ status: string; companyName: string; message: string }>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const clean = normalizeJoinCode(rawCode);
  if (!isValidJoinCodeFormat(clean)) {
    return {
      ok: false,
      error: 'El formato del código debe ser FRG-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX.',
    };
  }
  const { data, error } = await supabase.rpc('submit_join_code_request', {
    p_raw_code: clean,
  });
  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const res = (data ?? {}) as Record<string, unknown>;
  if (res.ok === false) {
    return {
      ok: false,
      error:
        typeof res.message === 'string' && res.message.trim()
          ? res.message
          : translateSaasError({ message: String(res.status ?? 'invalid_or_expired_join_code') }),
    };
  }
  return {
    ok: true,
    data: {
      status: String(res.status ?? 'pending'),
      companyName: String(res.company_name ?? ''),
      message: String(res.message ?? 'Solicitud registrada en estado pendiente.'),
    },
  };
}
