-- =============================================================================
-- FORGE — Phase 1: Multi-Tenant SaaS Foundation Schema (Hardened & Idempotent)
-- Version: 20261227000001
-- Scope: roles, permissions, role_permissions, companies,
--        company_operational_profiles, profiles, company_memberships,
--        member_supervision, member_compensation, employee_invitations,
--        audit_logs, private.join_code_attempts
-- NOTE: Does NOT create or migrate any business module tables yet
--       (clients, quotes, invoices, projects, materials, etc.).
-- =============================================================================

BEGIN;

-- Schema-agnostic pgcrypto installation: works whether pgcrypto already lives
-- in extensions, public, or needs to be installed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') THEN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
      CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    ELSE
      CREATE EXTENSION pgcrypto;
    END IF;
  END IF;
END;
$$;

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
-- 2. Companies (fiscal, banking, billing & join-code metadata — restricted)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 160),
  legal_name TEXT NOT NULL DEFAULT '' CHECK (char_length(legal_name) <= 200),
  tax_id TEXT NOT NULL DEFAULT '' CHECK (char_length(tax_id) <= 40),
  address TEXT NOT NULL DEFAULT '' CHECK (char_length(address) <= 240),
  city TEXT NOT NULL DEFAULT '' CHECK (char_length(city) <= 120),
  phone TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
  email TEXT NOT NULL DEFAULT ''
    CHECK (email = '' OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  iban TEXT NOT NULL DEFAULT '' CHECK (char_length(iban) <= 64),
  default_vat NUMERIC(5,2) NOT NULL DEFAULT 21.00
    CHECK (default_vat >= 0 AND default_vat <= 100),
  estimate_prefix TEXT NOT NULL DEFAULT 'PRE'
    CHECK (char_length(trim(estimate_prefix)) BETWEEN 1 AND 12),
  invoice_prefix TEXT NOT NULL DEFAULT 'FAC'
    CHECK (char_length(trim(invoice_prefix)) BETWEEN 1 AND 12),
  project_prefix TEXT NOT NULL DEFAULT 'OB'
    CHECK (char_length(trim(project_prefix)) BETWEEN 1 AND 12),
  purchase_prefix TEXT NOT NULL DEFAULT 'PC'
    CHECK (char_length(trim(purchase_prefix)) BETWEEN 1 AND 12),
  branch_label TEXT NOT NULL DEFAULT '' CHECK (char_length(branch_label) <= 120),
  currency TEXT NOT NULL DEFAULT 'EUR' CHECK (char_length(trim(currency)) = 3),
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid' CHECK (char_length(trim(timezone)) BETWEEN 2 AND 64),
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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_companies_join_code_hash_when_enabled
    CHECK (
      NOT worker_join_code_enabled
      OR (worker_join_code_hash IS NOT NULL AND worker_join_code_expires_at IS NOT NULL)
    )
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
-- 2b. Operational Company Profiles (Worker-safe subset: NO fiscal/banking/billing)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.company_operational_profiles (
  company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  branch_label TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
  logo_path TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_op_profiles_active
  ON public.company_operational_profiles (is_active);

CREATE OR REPLACE FUNCTION private.sync_company_operational_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.company_operational_profiles (
    company_id, name, branch_label, city, timezone, logo_path, is_active, updated_at
  ) VALUES (
    NEW.id, NEW.name, NEW.branch_label, NEW.city, NEW.timezone, NEW.logo_path, NEW.is_active, now()
  )
  ON CONFLICT (company_id) DO UPDATE SET
    name         = EXCLUDED.name,
    branch_label = EXCLUDED.branch_label,
    city         = EXCLUDED.city,
    timezone     = EXCLUDED.timezone,
    logo_path    = EXCLUDED.logo_path,
    is_active    = EXCLUDED.is_active,
    updated_at   = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_company_operational_profile ON public.companies;
CREATE TRIGGER trg_sync_company_operational_profile
  AFTER INSERT OR UPDATE OF name, branch_label, city, timezone, logo_path, is_active
  ON public.companies
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_company_operational_profile();

-- Idempotent backfill for any pre-existing companies rows
INSERT INTO public.company_operational_profiles (
  company_id, name, branch_label, city, timezone, logo_path, is_active, updated_at
)
SELECT c.id, c.name, c.branch_label, c.city, c.timezone, c.logo_path, c.is_active, now()
FROM public.companies c
ON CONFLICT (company_id) DO UPDATE SET
  name         = EXCLUDED.name,
  branch_label = EXCLUDED.branch_label,
  city         = EXCLUDED.city,
  timezone     = EXCLUDED.timezone,
  logo_path    = EXCLUDED.logo_path,
  is_active    = EXCLUDED.is_active,
  updated_at   = now();

-- -----------------------------------------------------------------------------
-- 3. Global User Profiles
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 120),
  email TEXT NOT NULL DEFAULT ''
    CHECK (email = '' OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
  avatar_path TEXT,
  initials TEXT NOT NULL DEFAULT '' CHECK (char_length(initials) <= 8),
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
    CHECK (char_length(trim(display_name)) BETWEEN 2 AND 120),
  job_title TEXT NOT NULL DEFAULT '' CHECK (char_length(job_title) <= 120),
  specialty TEXT NOT NULL DEFAULT 'Reformas' CHECK (char_length(specialty) <= 80),
  phone TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
  email TEXT NOT NULL DEFAULT ''
    CHECK (email = '' OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  work_status TEXT NOT NULL DEFAULT 'activo'
    CHECK (work_status IN ('activo', 'en_obra', 'ausente')),
  membership_status TEXT NOT NULL DEFAULT 'active'
    CHECK (membership_status IN (
      'pending', 'invited', 'active', 'suspended', 'revoked'
    )),
  initials TEXT NOT NULL DEFAULT '' CHECK (char_length(initials) <= 8),
  color TEXT NOT NULL DEFAULT '#17191C' CHECK (char_length(color) <= 24),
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
-- 4b. Member Supervision (explicit Manager -> Employee assignment within company)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.member_supervision (
  company_id UUID NOT NULL,
  manager_membership_id UUID NOT NULL,
  employee_membership_id UUID NOT NULL,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (company_id, manager_membership_id, employee_membership_id),

  CONSTRAINT chk_supervision_not_self
    CHECK (manager_membership_id <> employee_membership_id),

  CONSTRAINT fk_supervision_manager
    FOREIGN KEY (company_id, manager_membership_id)
    REFERENCES public.company_memberships(company_id, id)
    ON DELETE CASCADE,

  CONSTRAINT fk_supervision_employee
    FOREIGN KEY (company_id, employee_membership_id)
    REFERENCES public.company_memberships(company_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_supervision_employee
  ON public.member_supervision (company_id, employee_membership_id);

-- -----------------------------------------------------------------------------
-- 5. Member Compensation (strictly Owner + Admin[manager/employee only])
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.member_compensation (
  membership_id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  hourly_cost NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CHECK (hourly_cost >= 0 AND hourly_cost <= 100000),
  currency TEXT NOT NULL DEFAULT 'EUR' CHECK (char_length(trim(currency)) = 3),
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
  full_name TEXT NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 120),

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

  CONSTRAINT chk_invitation_email_format
    CHECK (email IS NULL OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),

  CONSTRAINT chk_invitation_email_required_for_email_channel
    CHECK (channel <> 'email' OR email IS NOT NULL),

  -- When a membership is deleted, only membership_id becomes NULL; company_id stays intact.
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_invitations_company_email_open
  ON public.employee_invitations (company_id, lower(email))
  WHERE email IS NOT NULL AND status IN ('pending', 'requested');

CREATE INDEX IF NOT EXISTS idx_invitations_requested_by
  ON public.employee_invitations (requested_by)
  WHERE requested_by IS NOT NULL;

DROP TRIGGER IF EXISTS trg_invitations_updated_at ON public.employee_invitations;
CREATE TRIGGER trg_invitations_updated_at
  BEFORE UPDATE ON public.employee_invitations
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6b. Persisted Rate-Limit Attempt Log (private schema — NEVER plaintext codes)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS private.join_code_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  -- SHA-256 hash of caller IP from trusted proxy headers (NEVER plaintext IP)
  ip_hash TEXT CHECK (ip_hash IS NULL OR length(ip_hash) = 64),
  succeeded BOOLEAN NOT NULL DEFAULT false,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ensure column & check constraint exist when re-running migration against an earlier Phase 1 draft
ALTER TABLE private.join_code_attempts
  ADD COLUMN IF NOT EXISTS ip_hash TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'private'
      AND t.relname = 'join_code_attempts'
      AND c.conname = 'chk_join_code_attempts_ip_hash'
  ) THEN
    ALTER TABLE private.join_code_attempts
      ADD CONSTRAINT chk_join_code_attempts_ip_hash
      CHECK (ip_hash IS NULL OR length(ip_hash) = 64);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_join_code_attempts_user_time
  ON private.join_code_attempts (user_id, attempted_at DESC);

CREATE INDEX IF NOT EXISTS idx_join_code_attempts_user_fail_time
  ON private.join_code_attempts (user_id, attempted_at DESC)
  WHERE succeeded = false;

CREATE INDEX IF NOT EXISTS idx_join_code_attempts_ip_fail_time
  ON private.join_code_attempts (ip_hash, attempted_at DESC)
  WHERE succeeded = false AND ip_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_join_code_attempts_company_time
  ON private.join_code_attempts (company_id, attempted_at DESC)
  WHERE company_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 7. Audit Logs (immutable append-only via RPCs)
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

COMMIT;
