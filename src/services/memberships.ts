import type {
  MembershipStatus,
  SaasMemberCompensation,
  SaasMembership,
  SaasRoleKey,
  ServiceResult,
} from '../types/saas';
import { isSchemaMissingError, translateSaasError } from './permissions';
import { supabase } from './supabase';

function mapMembership(row: Record<string, unknown>): SaasMembership {
  const rawOverrides = row.permission_overrides;
  const overrides: Record<string, boolean> =
    rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)
      ? (rawOverrides as Record<string, boolean>)
      : {};

  return {
    id: String(row.id ?? ''),
    companyId: String(row.company_id ?? ''),
    userId: row.user_id ? String(row.user_id) : null,
    roleKey: (String(row.role_key ?? 'employee') as SaasRoleKey),
    permissionOverrides: overrides,
    displayName: String(row.display_name ?? ''),
    jobTitle: String(row.job_title ?? ''),
    specialty: String(row.specialty ?? 'Reformas'),
    phone: String(row.phone ?? ''),
    email: String(row.email ?? ''),
    workStatus: (String(row.work_status ?? 'activo') as SaasMembership['workStatus']),
    membershipStatus: (String(row.membership_status ?? 'pending') as MembershipStatus),
    initials: String(row.initials ?? ''),
    color: String(row.color ?? '#17191C'),
    requestedViaCode: Boolean(row.requested_via_code),
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

export async function fetchMyMemberships(userId: string): Promise<ServiceResult<SaasMembership[]>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase
    .from('company_memberships')
    .select(
      'id, company_id, user_id, role_key, permission_overrides, display_name, job_title, specialty, phone, email, work_status, membership_status, initials, color, requested_via_code, approved_by, approved_at, created_at, updated_at'
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: true });

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return { ok: true, data: rows.map(mapMembership) };
}

export async function fetchCompanyMemberships(
  companyId: string
): Promise<ServiceResult<SaasMembership[]>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase
    .from('company_memberships')
    .select(
      'id, company_id, user_id, role_key, permission_overrides, display_name, job_title, specialty, phone, email, work_status, membership_status, initials, color, requested_via_code, approved_by, approved_at, created_at, updated_at'
    )
    .eq('company_id', companyId)
    .order('created_at', { ascending: true });

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return { ok: true, data: rows.map(mapMembership) };
}

export async function createEmployeeDraft(input: {
  companyId: string;
  displayName: string;
  roleKey?: Exclude<SaasRoleKey, 'owner'>;
  jobTitle?: string;
  specialty?: string;
  phone?: string;
  email?: string;
  hourlyCost?: number;
}): Promise<ServiceResult<{ membershipId: string }>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  if (input.displayName.trim().length < 2 || input.displayName.trim().length > 120) {
    return { ok: false, error: 'El nombre del trabajador debe tener entre 2 y 120 caracteres.' };
  }
  if (
    input.hourlyCost !== undefined &&
    (!Number.isFinite(input.hourlyCost) || input.hourlyCost < 0 || input.hourlyCost > 100000)
  ) {
    return { ok: false, error: 'El coste por hora debe estar entre 0 y 100.000.' };
  }

  const { data, error } = await supabase.rpc('create_employee_membership_draft', {
    p_company_id: input.companyId,
    p_display_name: input.displayName.trim(),
    p_role_key: input.roleKey ?? 'employee',
    p_job_title: (input.jobTitle ?? '').trim(),
    p_specialty: (input.specialty ?? 'Reformas').trim(),
    p_phone: (input.phone ?? '').trim(),
    p_email: (input.email ?? '').trim(),
    p_hourly_cost: input.hourlyCost ?? null,
  });

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const res = (data ?? {}) as Record<string, unknown>;
  return { ok: true, data: { membershipId: String(res.membership_id ?? '') } };
}

export async function reviewMembershipRequest(
  membershipId: string,
  decision: 'approve' | 'reject'
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('review_membership_request', {
    p_membership_id: membershipId,
    p_decision: decision,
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

export async function updateMemberRole(
  membershipId: string,
  newRoleKey: SaasRoleKey
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('update_member_role', {
    p_membership_id: membershipId,
    p_new_role_key: newRoleKey,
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

export async function updateMemberPermissions(
  membershipId: string,
  overrides: Record<string, boolean>
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('update_member_permissions', {
    p_membership_id: membershipId,
    p_overrides: overrides,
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

export async function setMembershipStatus(
  membershipId: string,
  status: 'active' | 'suspended' | 'revoked'
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('set_membership_status', {
    p_membership_id: membershipId,
    p_status: status,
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

export async function fetchCompanyCompensation(
  companyId: string
): Promise<ServiceResult<SaasMemberCompensation[]>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase
    .from('member_compensation')
    .select('membership_id, company_id, hourly_cost, currency, updated_at')
    .eq('company_id', companyId);

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return {
    ok: true,
    data: rows.map((r) => ({
      membershipId: String(r.membership_id ?? ''),
      companyId: String(r.company_id ?? ''),
      hourlyCost: Number(r.hourly_cost ?? 0),
      currency: String(r.currency ?? 'EUR'),
      updatedAt: String(r.updated_at ?? ''),
    })),
  };
}

export async function upsertMemberCompensation(
  membershipId: string,
  hourlyCost: number
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  if (!Number.isFinite(hourlyCost) || hourlyCost < 0 || hourlyCost > 100000) {
    return { ok: false, error: 'El coste por hora debe estar entre 0 y 100.000.' };
  }
  const { error } = await supabase.rpc('upsert_member_compensation', {
    p_membership_id: membershipId,
    p_hourly_cost: hourlyCost,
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
