export type SaasRoleKey = 'owner' | 'admin' | 'manager' | 'employee';

export type MembershipStatus = 'pending' | 'invited' | 'active' | 'suspended' | 'revoked';

export type InvitationChannel = 'email' | 'join_code' | 'qr';

export type InvitationStatus =
  | 'pending'
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'revoked';

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'suspended';

export interface SaasProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  avatarPath: string | null;
  initials: string;
  preferredLanguage: 'es' | 'en';
  activeCompanyId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaasCompanyOperationalProfile {
  companyId: string;
  name: string;
  branchLabel: string;
  city: string;
  timezone: string;
  logoPath: string | null;
  isActive: boolean;
  updatedAt: string;
}

export interface SaasCompany {
  id: string;
  name: string;
  legalName: string;
  taxId: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  defaultVat: number;
  estimatePrefix: string;
  invoicePrefix: string;
  projectPrefix: string;
  purchasePrefix: string;
  branchLabel: string;
  currency: string;
  timezone: string;
  logoPath: string | null;
  /** True only when fiscal/admin columns were returned by public.companies (Owner/Admin). */
  fiscalDataLoaded: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SaasCompanyBankingInfo {
  iban: string;
}

export interface SaasCompanyBillingInfo {
  planCode: string;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: string | null;
}

export interface SaasJoinCodeStatus {
  enabled: boolean;
  expiresAt: string | null;
  rotatedAt: string | null;
}

export interface SaasMembership {
  id: string;
  companyId: string;
  userId: string | null;
  roleKey: SaasRoleKey;
  permissionOverrides: Record<string, boolean>;
  displayName: string;
  jobTitle: string;
  specialty: string;
  phone: string;
  email: string;
  workStatus: 'activo' | 'en_obra' | 'ausente';
  membershipStatus: MembershipStatus;
  initials: string;
  color: string;
  requestedViaCode: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  company?: Pick<SaasCompany, 'id' | 'name' | 'branchLabel'>;
}

export interface SaasMemberCompensation {
  membershipId: string;
  companyId: string;
  hourlyCost: number;
  currency: string;
  updatedAt: string;
}

export interface SaasInvitation {
  id: string;
  companyId: string;
  membershipId: string | null;
  email: string | null;
  fullName: string;
  roleKey: Exclude<SaasRoleKey, 'owner'>;
  channel: InvitationChannel;
  status: InvitationStatus;
  expiresAt: string;
  invitedBy: string | null;
  requestedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface SaasAuditLog {
  id: string;
  companyId: string | null;
  actorUserId: string | null;
  actorRoleKey: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  createdAt: string;
}

export interface ServiceResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
  schemaMissing?: boolean;
}

export interface CreateCompanyInput {
  name: string;
  legalName?: string;
  taxId?: string;
  address?: string;
  city?: string;
  phone?: string;
  email?: string;
  iban?: string;
  defaultVat?: number;
  branchLabel?: string;
}
