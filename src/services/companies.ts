import type {
  CreateCompanyInput,
  SaasCompany,
  SaasCompanyBankingInfo,
  SaasCompanyBillingInfo,
  SaasJoinCodeStatus,
  ServiceResult,
  SubscriptionStatus,
} from '../types/saas';
import { isSchemaMissingError, translateSaasError } from './permissions';
import { supabase } from './supabase';

/**
 * Matches the explicit GRANT SELECT column list on public.companies (Owner/Admin only).
 * NEVER requests worker_join_code_*, iban, billing_customer_id, plan_code, subscription_status, or trial_ends_at.
 */
const SAFE_COMPANY_COLUMNS = [
  'id',
  'name',
  'legal_name',
  'tax_id',
  'address',
  'city',
  'phone',
  'email',
  'default_vat',
  'estimate_prefix',
  'invoice_prefix',
  'project_prefix',
  'purchase_prefix',
  'branch_label',
  'currency',
  'timezone',
  'logo_path',
  'is_active',
  'created_at',
  'updated_at',
].join(', ');

const OPERATIONAL_COMPANY_COLUMNS = [
  'company_id',
  'name',
  'branch_label',
  'city',
  'timezone',
  'logo_path',
  'is_active',
  'updated_at',
].join(', ');

function mapOperationalCompany(row: Record<string, unknown>): SaasCompany {
  return {
    id: String(row.company_id ?? ''),
    name: String(row.name ?? ''),
    legalName: '',
    taxId: '',
    address: '',
    city: String(row.city ?? ''),
    phone: '',
    email: '',
    defaultVat: 21,
    estimatePrefix: '',
    invoicePrefix: '',
    projectPrefix: '',
    purchasePrefix: '',
    branchLabel: String(row.branch_label ?? ''),
    currency: 'EUR',
    timezone: String(row.timezone ?? 'Europe/Madrid'),
    logoPath: row.logo_path ? String(row.logo_path) : null,
    fiscalDataLoaded: false,
    isActive: Boolean(row.is_active ?? true),
    createdAt: '',
    updatedAt: String(row.updated_at ?? ''),
  };
}

function mapCompany(row: Record<string, unknown>): SaasCompany {
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    legalName: String(row.legal_name ?? ''),
    taxId: String(row.tax_id ?? ''),
    address: String(row.address ?? ''),
    city: String(row.city ?? ''),
    phone: String(row.phone ?? ''),
    email: String(row.email ?? ''),
    defaultVat: Number(row.default_vat ?? 21),
    estimatePrefix: String(row.estimate_prefix ?? 'PRE'),
    invoicePrefix: String(row.invoice_prefix ?? 'FAC'),
    projectPrefix: String(row.project_prefix ?? 'OB'),
    purchasePrefix: String(row.purchase_prefix ?? 'PC'),
    branchLabel: String(row.branch_label ?? ''),
    currency: String(row.currency ?? 'EUR'),
    timezone: String(row.timezone ?? 'Europe/Madrid'),
    logoPath: row.logo_path ? String(row.logo_path) : null,
    fiscalDataLoaded: true,
    isActive: Boolean(row.is_active ?? true),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

export async function fetchMyCompanies(): Promise<ServiceResult<SaasCompany[]>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };

  const [opRes, fiscalRes] = await Promise.all([
    supabase
      .from('company_operational_profiles')
      .select(OPERATIONAL_COMPANY_COLUMNS)
      .order('name', { ascending: true }),
    supabase
      .from('companies')
      .select(SAFE_COMPANY_COLUMNS)
      .order('created_at', { ascending: true }),
  ]);

  if (opRes.error) {
    return {
      ok: false,
      schemaMissing: isSchemaMissingError(opRes.error),
      error: translateSaasError(opRes.error),
    };
  }

  // Employees & Managers receive 0 rows (or 42501) from public.companies via RLS.
  if (fiscalRes.error && isSchemaMissingError(fiscalRes.error)) {
    return {
      ok: false,
      schemaMissing: true,
      error: translateSaasError(fiscalRes.error),
    };
  }

  const fiscalMap = new Map<string, SaasCompany>();
  if (!fiscalRes.error && Array.isArray(fiscalRes.data)) {
    for (const raw of fiscalRes.data as unknown as Record<string, unknown>[]) {
      const mapped = mapCompany(raw);
      fiscalMap.set(mapped.id, mapped);
    }
  }

  const opRows = (opRes.data ?? []) as unknown as Record<string, unknown>[];
  const merged = opRows.map((row) => {
    const id = String(row.company_id ?? '');
    return fiscalMap.get(id) ?? mapOperationalCompany(row);
  });

  return { ok: true, data: merged };
}

export async function createCompanyWithOwner(
  input: CreateCompanyInput
): Promise<ServiceResult<{ companyId: string; membershipId: string; name: string }>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const cleanName = input.name.trim();
  if (cleanName.length < 2) {
    return { ok: false, error: 'El nombre de la empresa debe tener al menos 2 caracteres.' };
  }

  const { data, error } = await supabase.rpc('create_company_with_owner', {
    p_name: cleanName,
    p_legal_name: (input.legalName ?? cleanName).trim(),
    p_tax_id: (input.taxId ?? '').trim(),
    p_address: (input.address ?? '').trim(),
    p_city: (input.city ?? '').trim(),
    p_phone: (input.phone ?? '').trim(),
    p_email: (input.email ?? '').trim(),
    p_iban: (input.iban ?? '').trim(),
    p_default_vat: input.defaultVat ?? 21,
    p_branch_label: (input.branchLabel ?? 'Sede Central').trim(),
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
      companyId: String(res.company_id ?? ''),
      membershipId: String(res.membership_id ?? ''),
      name: String(res.name ?? cleanName),
    },
  };
}

export async function fetchCompanyBankingInfo(
  companyId: string
): Promise<ServiceResult<SaasCompanyBankingInfo>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase.rpc('get_company_banking_info', {
    p_company_id: companyId,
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
      iban: String(res.iban ?? ''),
    },
  };
}

export async function fetchCompanyBillingInfo(
  companyId: string
): Promise<ServiceResult<SaasCompanyBillingInfo>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase.rpc('get_company_billing_info', {
    p_company_id: companyId,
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
      planCode: String(res.plan_code ?? 'starter'),
      subscriptionStatus: String(res.subscription_status ?? 'trialing') as SubscriptionStatus,
      trialEndsAt: res.trial_ends_at ? String(res.trial_ends_at) : null,
    },
  };
}

export async function fetchJoinCodeStatus(
  companyId: string
): Promise<ServiceResult<SaasJoinCodeStatus>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await supabase.rpc('get_join_code_status', {
    p_company_id: companyId,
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
      enabled: Boolean(res.enabled),
      expiresAt: res.expires_at ? String(res.expires_at) : null,
      rotatedAt: res.rotated_at ? String(res.rotated_at) : null,
    },
  };
}

export async function updateCompanySettings(
  companyId: string,
  input: {
    name: string;
    legalName: string;
    taxId: string;
    address: string;
    city: string;
    phone: string;
    email: string;
    iban?: string;
    defaultVat: number;
    branchLabel: string;
    estimatePrefix: string;
    invoicePrefix: string;
  }
): Promise<ServiceResult<void>> {
  if (!supabase) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await supabase.rpc('update_company_settings', {
    p_company_id: companyId,
    p_name: input.name.trim(),
    p_legal_name: input.legalName.trim(),
    p_tax_id: input.taxId.trim(),
    p_address: input.address.trim(),
    p_city: input.city.trim(),
    p_phone: input.phone.trim(),
    p_email: input.email.trim(),
    p_iban: input.iban !== undefined ? input.iban.trim() : null,
    p_default_vat: input.defaultVat,
    p_branch_label: input.branchLabel.trim(),
    p_estimate_prefix: input.estimatePrefix.trim() || 'PRE',
    p_invoice_prefix: input.invoicePrefix.trim() || 'FAC',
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
