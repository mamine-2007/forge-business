
-- =============================================================================
-- FORGE — Phase 1: Multi-Tenant SaaS Foundation Schema
-- Version: 20261227000001
-- Scope: companies, profiles, roles, permissions, role_permissions,
--        company_memberships, member_compensation, employee_invitations,
--        audit_logs
-- NOTE: Does NOT create or migrate any business module tables yet
--       (clients, quotes, invoices, projects, materials, etc.).
-- =============================================================================

BEGIN;

-- Required cryptographic helpers
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Internal schema NOT exposed through PostgREST API
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;

-- Generic updated_at trigger helper
CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Roles & Permissions catalog
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.roles (
  key TEXT PRIMARY KEY
    CHECK (key IN ('owner', 'admin', 'manager', 'employee')),
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  hierarchy_rank SMALLINT NOT NULL CHECK (hierarchy_rank > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.permissions (
  key TEXT PRIMARY KEY,
  module TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_key TEXT NOT NULL REFERENCES public.roles(key) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES public.permissions(key) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_key, permission_key)
);

-- -----------------------------------------------------------------------------
-- 2. Companies
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  legal_name TEXT NOT NULL DEFAULT '',
  tax_id TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  iban TEXT NOT NULL DEFAULT '',
  default_vat NUMERIC(5,2) NOT NULL DEFAULT 21.00
    CHECK (default_vat >= 0 AND default_vat <= 100),
  estimate_prefix TEXT NOT NULL DEFAULT 'PRE',
  invoice_prefix TEXT NOT NULL DEFAULT 'FAC',
  project_prefix TEXT NOT NULL DEFAULT 'OB',
  purchase_prefix TEXT NOT NULL DEFAULT 'PC',
  branch_label TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'EUR',
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
  logo_path TEXT,

  -- Hashed worker join code. Plaintext is NEVER stored.
  worker_join_code_hash TEXT,
  worker_join_code_enabled BOOLEAN NOT NULL DEFAULT false,
  worker_join_code_expires_at TIMESTAMPTZ,
  worker_join_code_rotated_at TIMESTAMPTZ,

  -- Subscription readiness
  subscription_status TEXT NOT NULL DEFAULT 'trialing'
    CHECK (subscription_status IN (
      'trialing', 'active', 'past_due', 'canceled', 'suspended'
    )),
  plan_code TEXT NOT NULL DEFAULT 'starter',
  billing_customer_id TEXT UNIQUE,
  trial_ends_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  legacy_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_companies_is_active
  ON public.companies (is_active);

CREATE INDEX IF NOT EXISTS idx_companies_subscription_status
  ON public.companies (subscription_status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_join_code_hash
  ON public.companies (worker_join_code_hash)
  WHERE worker_join_code_hash IS NOT NULL
    AND worker_join_code_enabled = true;

DROP TRIGGER IF EXISTS trg_companies_updated_at ON public.companies;
CREATE TRIGGER trg_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Global User Profiles
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  avatar_path TEXT,
  initials TEXT NOT NULL DEFAULT '',
  preferred_language TEXT NOT NULL DEFAULT 'es'
    CHECK (preferred_language IN ('es', 'en')),
  active_company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email
  ON public.profiles (lower(email));

CREATE INDEX IF NOT EXISTS idx_profiles_active_company
  ON public.profiles (active_company_id);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Company Memberships
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.company_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  role_key TEXT NOT NULL REFERENCES public.roles(key),

  permission_overrides JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(permission_overrides) = 'object'),

  display_name TEXT NOT NULL
    CHECK (char_length(trim(display_name)) >= 2),
  job_title TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT 'Reformas',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  work_status TEXT NOT NULL DEFAULT 'activo'
    CHECK (work_status IN ('activo', 'en_obra', 'ausente')),
  membership_status TEXT NOT NULL DEFAULT 'active'
    CHECK (membership_status IN (
      'pending', 'invited', 'active', 'suspended', 'revoked'
    )),
  initials TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#17191C',
  requested_via_code BOOLEAN NOT NULL DEFAULT false,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  legacy_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_memberships_company_id_pair
    UNIQUE (company_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_memberships_company_user
  ON public.company_memberships (company_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_memberships_company_legacy_id
  ON public.company_memberships (company_id, legacy_id)
  WHERE legacy_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_memberships_user_status
  ON public.company_memberships (user_id, membership_status)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_memberships_company_status
  ON public.company_memberships (company_id, membership_status);

CREATE INDEX IF NOT EXISTS idx_memberships_company_role
  ON public.company_memberships (company_id, role_key);

DROP TRIGGER IF EXISTS trg_memberships_updated_at ON public.company_memberships;
CREATE TRIGGER trg_memberships_updated_at
  BEFORE UPDATE ON public.company_memberships
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Member Compensation
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.member_compensation (
  membership_id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  hourly_cost NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CHECK (hourly_cost >= 0),
  currency TEXT NOT NULL DEFAULT 'EUR',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_compensation_membership
    FOREIGN KEY (company_id, membership_id)
    REFERENCES public.company_memberships(company_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_compensation_company
  ON public.member_compensation (company_id);

DROP TRIGGER IF EXISTS trg_compensation_updated_at ON public.member_compensation;
CREATE TRIGGER trg_compensation_updated_at
  BEFORE UPDATE ON public.member_compensation
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Employee Invitations & Pending Join Requests
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.employee_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  membership_id UUID,
  email TEXT,
  full_name TEXT NOT NULL DEFAULT '',

  role_key TEXT NOT NULL REFERENCES public.roles(key)
    CHECK (role_key <> 'owner'),

  token_hash TEXT NOT NULL UNIQUE,

  channel TEXT NOT NULL
    CHECK (channel IN ('email', 'join_code', 'qr')),

  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'requested', 'approved', 'rejected', 'expired', 'revoked'
    )),

  expires_at TIMESTAMPTZ NOT NULL,
  invited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- IMPORTANT:
  -- When a membership is deleted, only membership_id becomes NULL.
  -- company_id remains intact.
  CONSTRAINT fk_invitations_membership
    FOREIGN KEY (company_id, membership_id)
    REFERENCES public.company_memberships(company_id, id)
    ON DELETE SET NULL (membership_id)
);

CREATE INDEX IF NOT EXISTS idx_invitations_company_status
  ON public.employee_invitations (company_id, status);

CREATE INDEX IF NOT EXISTS idx_invitations_email
  ON public.employee_invitations (lower(email))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_invitations_requested_by
  ON public.employee_invitations (requested_by)
  WHERE requested_by IS NOT NULL;

DROP TRIGGER IF EXISTS trg_invitations_updated_at ON public.employee_invitations;
CREATE TRIGGER trg_invitations_updated_at
  BEFORE UPDATE ON public.employee_invitations
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Audit Logs
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role_key TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  old_data JSONB,
  new_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created
  ON public.audit_logs (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
  ON public.audit_logs (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON public.audit_logs (actor_user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 8. Worker Join Code Rate-Limiting State (internal RPC-only; zero client access)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.join_code_attempts (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_join_code_attempts_locked_until
  ON public.join_code_attempts (locked_until)
  WHERE locked_until IS NOT NULL;

DROP TRIGGER IF EXISTS trg_join_code_attempts_updated_at ON public.join_code_attempts;
CREATE TRIGGER trg_join_code_attempts_updated_at
  BEFORE UPDATE ON public.join_code_attempts
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

REVOKE ALL ON TABLE public.join_code_attempts FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE ON TABLE public.join_code_attempts FROM PUBLIC, anon, authenticated;

COMMIT;
