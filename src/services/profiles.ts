import type { SaasProfile, ServiceResult } from '../types/saas';
import { isSchemaMissingError, translateSaasError } from './permissions';
import { supabase } from './supabase';

function mapProfile(row: Record<string, unknown>): SaasProfile {
  return {
    id: String(row.id ?? ''),
    fullName: String(row.full_name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    avatarPath: row.avatar_path ? String(row.avatar_path) : null,
    initials: String(row.initials ?? ''),
    preferredLanguage: row.preferred_language === 'en' ? 'en' : 'es',
    activeCompanyId: row.active_company_id ? String(row.active_company_id) : null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

export async function fetchMyProfile(userId: string): Promise<ServiceResult<SaasProfile | null>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase
    .from('profiles')
    .select(
      'id, full_name, email, phone, avatar_path, initials, preferred_language, active_company_id, created_at, updated_at'
    )
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  return { ok: true, data: data ? mapProfile(data as Record<string, unknown>) : null };
}

export async function updateMyProfile(
  userId: string,
  patch: Partial<Pick<SaasProfile, 'fullName' | 'phone' | 'preferredLanguage' | 'activeCompanyId'>>
): Promise<ServiceResult<SaasProfile>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };

  const payload: Record<string, unknown> = {};
  if (patch.fullName !== undefined) {
    const clean = patch.fullName.trim();
    if (clean.length < 2 || clean.length > 120) {
      return { ok: false, error: 'El nombre completo debe tener entre 2 y 120 caracteres.' };
    }
    payload.full_name = clean;
  }
  if (patch.phone !== undefined) payload.phone = patch.phone.trim();
  if (patch.preferredLanguage !== undefined) payload.preferred_language = patch.preferredLanguage;
  if (patch.activeCompanyId !== undefined) payload.active_company_id = patch.activeCompanyId;

  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('id', userId)
    .select(
      'id, full_name, email, phone, avatar_path, initials, preferred_language, active_company_id, created_at, updated_at'
    )
    .single();

  if (error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(error),
      error: translateSaasError(error),
    };
  }
  return { ok: true, data: mapProfile(data as Record<string, unknown>) };
}
