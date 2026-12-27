-- =============================================================================
-- FORGE — Phase 1: Security Functions, Triggers, RLS Policies & Audited RPCs
-- Version: 20261227000003
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Drop dependent policies & legacy overloaded helper signatures (idempotent)
--    Ensures upgrading from earlier Phase 1 revisions never fails on dependencies
--    or leaves callable p_user_id overloads exposed to authenticated users.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS roles_read_authenticated            ON public.roles;
DROP POLICY IF EXISTS permissions_read_authenticated      ON public.permissions;
DROP POLICY IF EXISTS role_permissions_read_authenticated ON public.role_permissions;
DROP POLICY IF EXISTS profiles_select_self                ON public.profiles;
DROP POLICY IF EXISTS profiles_update_self                ON public.profiles;
DROP POLICY IF EXISTS companies_select_member             ON public.companies;
DROP POLICY IF EXISTS memberships_select_self_or_team_reader ON public.company_memberships;
DROP POLICY IF EXISTS compensation_select_authorized      ON public.member_compensation;
DROP POLICY IF EXISTS invitations_select_authorized       ON public.employee_invitations;
DROP POLICY IF EXISTS audit_logs_select_authorized        ON public.audit_logs;

-- Remove old p_user_id overloads so authenticated users can never query arbitrary UUIDs
DROP FUNCTION IF EXISTS private.is_company_member(UUID, UUID);
DROP FUNCTION IF EXISTS private.get_member_role(UUID, UUID);
DROP FUNCTION IF EXISTS private.has_permission(UUID, TEXT, UUID);

-- -----------------------------------------------------------------------------
-- 2. Private internal helpers (locked search_path = '')
--    hash_token & make_initials are IMMUTABLE invoker helpers; remaining helpers
--    are SECURITY DEFINER. Strictly NOT executable by PUBLIC, anon, or authenticated.
--    Callable ONLY from SECURITY DEFINER functions and triggers.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.hash_token(p_raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = ''
AS $$
  SELECT encode(extensions.digest(trim(p_raw), 'sha256'), 'hex');
$$;

CREATE OR REPLACE FUNCTION private.make_initials(p_name TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_parts TEXT[];
BEGIN
  v_parts := regexp_split_to_array(trim(coalesce(p_name, '')), '\s+');
  IF array_length(v_parts, 1) IS NULL OR v_parts[1] = '' THEN
    RETURN 'FG';
  ELSIF array_length(v_parts, 1) = 1 THEN
    RETURN upper(left(v_parts[1], 2));
  ELSE
    RETURN upper(left(v_parts[1], 1) || left(v_parts[array_length(v_parts, 1)], 1));
  END IF;
END;
$$;

-- Consistent company-scoped transactional advisory lock.
-- Lock order across ALL Phase 1 triggers and RPCs:
--   1. private.acquire_company_lock(company_id)
--   2. public.companies row lock (FOR UPDATE, when modifying companies)
--   3. public.company_memberships row lock (ORDER BY id FOR UPDATE)
--   4. public.employee_invitations row lock (ORDER BY id FOR UPDATE)
CREATE OR REPLACE FUNCTION private.acquire_company_lock(p_company_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_company_id IS NULL THEN
    RETURN;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('forge:company_owners:' || p_company_id::text, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.is_company_member_internal(
  p_company_id UUID,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_company_id IS NULL OR p_user_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.company_memberships m
      WHERE m.company_id = p_company_id
        AND m.user_id = p_user_id
        AND m.membership_status = 'active'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.get_member_role_internal(
  p_company_id UUID,
  p_user_id UUID
)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_company_id IS NULL OR p_user_id IS NULL THEN NULL
    ELSE (
      SELECT m.role_key
      FROM public.company_memberships m
      WHERE m.company_id = p_company_id
        AND m.user_id = p_user_id
        AND m.membership_status = 'active'
      LIMIT 1
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.has_permission_internal(
  p_company_id UUID,
  p_permission_key TEXT,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_overrides JSONB;
  v_override_val TEXT;
BEGIN
  IF p_user_id IS NULL OR p_company_id IS NULL OR p_permission_key IS NULL THEN
    RETURN false;
  END IF;

  SELECT m.role_key, m.permission_overrides
  INTO v_role, v_overrides
  FROM public.company_memberships m
  WHERE m.company_id = p_company_id
    AND m.user_id = p_user_id
    AND m.membership_status = 'active'
  LIMIT 1;

  IF v_role IS NULL THEN
    RETURN false;
  END IF;

  -- Active Owner always has full control of their company
  IF v_role = 'owner' THEN
    RETURN true;
  END IF;

  -- Explicit per-member override (true grants, false revokes)
  IF v_overrides ? p_permission_key THEN
    v_override_val := v_overrides ->> p_permission_key;
    IF v_override_val = 'true' THEN
      -- Safety guardrail: never allow granting billing, banking, or owner-level controls via override to non-owners
      IF p_permission_key IN ('company.billing.manage', 'team.permissions.manage', 'company.banking.read') THEN
        RETURN false;
      END IF;
      RETURN true;
    ELSIF v_override_val = 'false' THEN
      RETURN false;
    END IF;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    WHERE rp.role_key = v_role
      AND rp.permission_key = p_permission_key
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 2b. Caller-scoped helpers (BOUND strictly to auth.uid(); NO p_user_id param)
--     Safe to execute by `authenticated` for RLS policies and current-user checks.
--     An authenticated caller can NEVER inspect another user's UUID through these.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_company_member(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.is_company_member_internal(p_company_id, auth.uid());
$$;

CREATE OR REPLACE FUNCTION private.get_member_role(p_company_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.get_member_role_internal(p_company_id, auth.uid());
$$;

CREATE OR REPLACE FUNCTION private.has_permission(
  p_company_id UUID,
  p_permission_key TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.has_permission_internal(p_company_id, p_permission_key, auth.uid());
$$;

CREATE OR REPLACE FUNCTION private.write_audit_log(
  p_company_id UUID,
  p_action TEXT,
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_old_data JSONB DEFAULT NULL,
  p_new_data JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_role  TEXT;
BEGIN
  IF p_company_id IS NOT NULL AND v_actor IS NOT NULL THEN
    v_role := private.get_member_role_internal(p_company_id, v_actor);
  END IF;

  INSERT INTO public.audit_logs (
    company_id, actor_user_id, actor_role_key,
    action, entity_type, entity_id, old_data, new_data
  ) VALUES (
    p_company_id, v_actor, v_role,
    p_action, p_entity_type, p_entity_id, p_old_data, p_new_data
  );
END;
$$;

-- Revoke ALL functions in private from PUBLIC, anon, AND authenticated first
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;
-- Explicit defensive revokes on internal helpers & trigger functions
REVOKE ALL ON FUNCTION private.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.hash_token(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.make_initials(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.acquire_company_lock(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_company_member_internal(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.get_member_role_internal(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.has_permission_internal(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.write_audit_log(UUID, TEXT, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;

-- Grant ONLY the auth.uid()-scoped helpers required by RLS policies
GRANT EXECUTE ON FUNCTION private.is_company_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.get_member_role(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_permission(UUID, TEXT) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Auth trigger: automatically create profile when auth.users row is created
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name TEXT;
BEGIN
  v_name := coalesce(
    nullif(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(NEW.email, ''), '@', 1),
    'Usuario'
  );

  INSERT INTO public.profiles (id, full_name, email, initials)
  VALUES (NEW.id, v_name, coalesce(NEW.email, ''), private.make_initials(v_name))
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- 3. Integrity triggers: concurrency-safe last-owner protection
--    Uses company-scoped transactional advisory lock BEFORE counting remaining
--    active owners so concurrent UPDATE / DELETE / demote / suspend / revoke
--    cannot both succeed and leave zero owners.
--    Under REPEATABLE READ, also locks peer owner rows (ORDER BY id FOR UPDATE)
--    so PostgreSQL fails closed with serialization_failure (40001) on conflict.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.prevent_last_owner_loss()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_remaining_owners INT;
BEGIN
  IF OLD.role_key = 'owner'
     AND OLD.membership_status = 'active'
     AND OLD.user_id IS NOT NULL THEN
    IF TG_OP = 'DELETE'
       OR NEW.company_id <> OLD.company_id
       OR NEW.role_key <> 'owner'
       OR NEW.membership_status <> 'active'
       OR NEW.user_id IS NULL THEN
      -- Serialize all owner-affecting mutations for this company within the transaction
      PERFORM private.acquire_company_lock(OLD.company_id);

      -- Close the REPEATABLE READ / snapshot isolation gap by forcing conflict detection
      IF pg_catalog.current_setting('transaction_isolation', true) IN ('repeatable read', 'serializable') THEN
        PERFORM 1
        FROM public.company_memberships m
        WHERE m.company_id = OLD.company_id
          AND m.id <> OLD.id
          AND m.role_key = 'owner'
          AND m.membership_status = 'active'
          AND m.user_id IS NOT NULL
        ORDER BY m.id
        FOR UPDATE;
      END IF;

      SELECT count(*)
      INTO v_remaining_owners
      FROM public.company_memberships m
      WHERE m.company_id = OLD.company_id
        AND m.id <> OLD.id
        AND m.role_key = 'owner'
        AND m.membership_status = 'active'
        AND m.user_id IS NOT NULL;

      IF v_remaining_owners = 0 THEN
        RAISE EXCEPTION 'cannot_remove_last_owner: una empresa debe conservar al menos un propietario activo.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prevent_last_owner_loss() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_last_owner_loss ON public.company_memberships;
CREATE TRIGGER trg_prevent_last_owner_loss
  BEFORE UPDATE OR DELETE ON public.company_memberships
  FOR EACH ROW EXECUTE FUNCTION private.prevent_last_owner_loss();

-- Protect profiles.active_company_id so a user cannot point it to a foreign company
CREATE OR REPLACE FUNCTION private.validate_profile_active_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.active_company_id IS NOT NULL
     AND NOT private.is_company_member_internal(NEW.active_company_id, NEW.id) THEN
    RAISE EXCEPTION 'forbidden_active_company: no eres miembro activo de la empresa seleccionada.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.validate_profile_active_company() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_profile_active_company ON public.profiles;
CREATE TRIGGER trg_validate_profile_active_company
  BEFORE UPDATE OF active_company_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.validate_profile_active_company();

-- -----------------------------------------------------------------------------
-- 4. Enable & Force Row Level Security on ALL Phase 1 tables
-- -----------------------------------------------------------------------------
ALTER TABLE public.roles               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles               FORCE ROW LEVEL SECURITY;
ALTER TABLE public.permissions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions         FORCE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions    FORCE ROW LEVEL SECURITY;
ALTER TABLE public.companies           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies           FORCE ROW LEVEL SECURITY;
ALTER TABLE public.profiles            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles            FORCE ROW LEVEL SECURITY;
ALTER TABLE public.company_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE public.member_compensation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_compensation FORCE ROW LEVEL SECURITY;
ALTER TABLE public.employee_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs          FORCE ROW LEVEL SECURITY;
ALTER TABLE public.join_code_attempts  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.join_code_attempts  FORCE ROW LEVEL SECURITY;

-- Restrict ALL direct table privileges (including TRUNCATE, which bypasses RLS)
REVOKE ALL ON public.roles                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.permissions          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.role_permissions     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.companies            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.profiles             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.company_memberships  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.member_compensation  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.employee_invitations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.audit_logs           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.join_code_attempts   FROM PUBLIC, anon, authenticated;

REVOKE TRUNCATE ON TABLE
  public.roles,
  public.permissions,
  public.role_permissions,
  public.companies,
  public.profiles,
  public.company_memberships,
  public.member_compensation,
  public.employee_invitations,
  public.audit_logs,
  public.join_code_attempts
FROM PUBLIC, anon, authenticated;

-- Explicit safe column grants on companies (NEVER expose worker_join_code_hash, iban, billing_customer_id to general SELECT)
GRANT SELECT (
  id, name, legal_name, tax_id, address, city, phone, email,
  default_vat, estimate_prefix, invoice_prefix, project_prefix, purchase_prefix,
  branch_label, currency, timezone, logo_path,
  worker_join_code_enabled, worker_join_code_expires_at, worker_join_code_rotated_at,
  subscription_status, plan_code, trial_ends_at, is_active, created_at, updated_at
) ON public.companies TO authenticated;

-- Explicit safe column grants on employee_invitations (NEVER expose token_hash)
GRANT SELECT (
  id, company_id, membership_id, email, full_name, role_key,
  channel, status, expires_at, invited_by, requested_by,
  reviewed_by, reviewed_at, created_at, updated_at
) ON public.employee_invitations TO authenticated;

GRANT SELECT ON public.roles               TO authenticated;
GRANT SELECT ON public.permissions         TO authenticated;
GRANT SELECT ON public.role_permissions    TO authenticated;
GRANT SELECT, UPDATE (full_name, phone, avatar_path, initials, preferred_language, active_company_id)
  ON public.profiles TO authenticated;
GRANT SELECT ON public.company_memberships  TO authenticated;
GRANT SELECT ON public.member_compensation  TO authenticated;
GRANT SELECT ON public.audit_logs           TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. RLS Policies
-- -----------------------------------------------------------------------------

-- Catalog tables: read-only for authenticated users
CREATE POLICY roles_read_authenticated
  ON public.roles FOR SELECT TO authenticated USING (true);

CREATE POLICY permissions_read_authenticated
  ON public.permissions FOR SELECT TO authenticated USING (true);

CREATE POLICY role_permissions_read_authenticated
  ON public.role_permissions FOR SELECT TO authenticated USING (true);

-- Profiles: users can ONLY read and update their own profile
CREATE POLICY profiles_select_self
  ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid());

CREATE POLICY profiles_update_self
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- Companies: active members only
CREATE POLICY companies_select_member
  ON public.companies FOR SELECT TO authenticated
  USING (private.is_company_member(id));

-- Company memberships:
-- - Active user can ALWAYS see their own membership row (including pending/suspended status for UI messaging)
-- - Users with team.read in that company can see all memberships of THAT company only
CREATE POLICY memberships_select_self_or_team_reader
  ON public.company_memberships FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR private.has_permission(company_id, 'team.read')
  );

-- Member compensation: STRICTLY restricted to Owner / users with team.compensation.read
-- Managers and Employees NEVER see compensation rows (not even their own unless explicitly authorized)
CREATE POLICY compensation_select_authorized
  ON public.member_compensation FOR SELECT TO authenticated
  USING (private.has_permission(company_id, 'team.compensation.read'));

-- Employee invitations:
-- - Invitations manager sees invitations for their company
-- - A worker can see their own pending/reviewed request (requested_by = auth.uid())
CREATE POLICY invitations_select_authorized
  ON public.employee_invitations FOR SELECT TO authenticated
  USING (
    requested_by = auth.uid()
    OR private.has_permission(company_id, 'invitations.manage')
  );

-- Audit logs: append-only (no INSERT/UPDATE/DELETE granted), readable only by Owner / audit.read
CREATE POLICY audit_logs_select_authorized
  ON public.audit_logs FOR SELECT TO authenticated
  USING (
    company_id IS NOT NULL
    AND private.has_permission(company_id, 'audit.read')
  );

-- -----------------------------------------------------------------------------
-- 6. Public Audited RPCs (atomic business & security operations)
-- -----------------------------------------------------------------------------

-- 6.1 Atomic company creation + creator becomes Owner
CREATE OR REPLACE FUNCTION public.create_company_with_owner(
  p_name TEXT,
  p_legal_name TEXT DEFAULT '',
  p_tax_id TEXT DEFAULT '',
  p_address TEXT DEFAULT '',
  p_city TEXT DEFAULT '',
  p_phone TEXT DEFAULT '',
  p_email TEXT DEFAULT '',
  p_iban TEXT DEFAULT '',
  p_default_vat NUMERIC DEFAULT 21,
  p_branch_label TEXT DEFAULT 'Sede Central'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_company public.companies%ROWTYPE;
  v_membership public.company_memberships%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF char_length(trim(coalesce(p_name, ''))) < 2 THEN
    RAISE EXCEPTION 'invalid_company_name' USING ERRCODE = '22023';
  END IF;

  IF p_default_vat IS NOT NULL AND (p_default_vat < 0 OR p_default_vat > 100) THEN
    RAISE EXCEPTION 'invalid_default_vat' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id;

  IF v_profile.id IS NULL THEN
    INSERT INTO public.profiles (id, full_name, email, initials)
    VALUES (
      v_user_id,
      coalesce(nullif(trim((SELECT email FROM auth.users WHERE id = v_user_id)), ''), 'Propietario'),
      coalesce((SELECT email FROM auth.users WHERE id = v_user_id), ''),
      'PR'
    )
    RETURNING * INTO v_profile;
  END IF;

  INSERT INTO public.companies (
    name, legal_name, tax_id, address, city, phone, email, iban, default_vat, branch_label
  ) VALUES (
    trim(p_name),
    coalesce(nullif(trim(p_legal_name), ''), trim(p_name)),
    trim(coalesce(p_tax_id, '')),
    trim(coalesce(p_address, '')),
    trim(coalesce(p_city, '')),
    trim(coalesce(p_phone, '')),
    trim(coalesce(p_email, v_profile.email, '')),
    trim(coalesce(p_iban, '')),
    coalesce(p_default_vat, 21),
    coalesce(nullif(trim(p_branch_label), ''), 'Sede Central')
  )
  RETURNING * INTO v_company;

  INSERT INTO public.company_memberships (
    company_id, user_id, role_key, display_name, job_title, email,
    membership_status, initials, color, approved_by, approved_at
  ) VALUES (
    v_company.id, v_user_id, 'owner',
    coalesce(nullif(trim(v_profile.full_name), ''), 'Propietario'),
    'Propietario',
    v_profile.email,
    'active',
    private.make_initials(v_profile.full_name),
    '#17191C',
    v_user_id,
    now()
  )
  RETURNING * INTO v_membership;

  UPDATE public.profiles
  SET active_company_id = v_company.id
  WHERE id = v_user_id;

  PERFORM private.write_audit_log(
    v_company.id,
    'company.created',
    'company',
    v_company.id::text,
    NULL,
    jsonb_build_object('name', v_company.name, 'tax_id', v_company.tax_id)
  );

  PERFORM private.write_audit_log(
    v_company.id,
    'membership.created',
    'company_membership',
    v_membership.id::text,
    NULL,
    jsonb_build_object('user_id', v_user_id, 'role_key', 'owner', 'status', 'active')
  );

  RETURN jsonb_build_object(
    'company_id', v_company.id,
    'membership_id', v_membership.id,
    'name', v_company.name,
    'role_key', 'owner'
  );
END;
$$;

-- 6.2 Securely read company banking fields (IBAN) ONLY if authorized
CREATE OR REPLACE FUNCTION public.get_company_banking_info(p_company_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_iban TEXT;
  v_plan TEXT;
  v_status TEXT;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF private.get_member_role_internal(p_company_id, v_actor) <> 'owner'
     OR NOT private.has_permission_internal(p_company_id, 'company.banking.read', v_actor) THEN
    RAISE EXCEPTION 'forbidden_banking_info' USING ERRCODE = '42501';
  END IF;

  SELECT c.iban, c.plan_code, c.subscription_status
  INTO v_iban, v_plan, v_status
  FROM public.companies c
  WHERE c.id = p_company_id;

  RETURN jsonb_build_object(
    'iban', coalesce(v_iban, ''),
    'plan_code', v_plan,
    'subscription_status', v_status
  );
END;
$$;

-- 6.3 Update company settings (fiscal info & prefixes) with lock + normalized audit payload
CREATE OR REPLACE FUNCTION public.update_company_settings(
  p_company_id UUID,
  p_name TEXT,
  p_legal_name TEXT,
  p_tax_id TEXT,
  p_address TEXT,
  p_city TEXT,
  p_phone TEXT,
  p_email TEXT,
  p_iban TEXT DEFAULT NULL,
  p_default_vat NUMERIC DEFAULT 21,
  p_branch_label TEXT DEFAULT '',
  p_estimate_prefix TEXT DEFAULT 'PRE',
  p_invoice_prefix TEXT DEFAULT 'FAC'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_old public.companies%ROWTYPE;
  v_new public.companies%ROWTYPE;
  v_name TEXT;
  v_legal_name TEXT;
  v_tax_id TEXT;
  v_address TEXT;
  v_city TEXT;
  v_phone TEXT;
  v_email TEXT;
  v_iban TEXT;
  v_iban_updated BOOLEAN := false;
  v_default_vat NUMERIC;
  v_branch_label TEXT;
  v_estimate_prefix TEXT;
  v_invoice_prefix TEXT;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  -- Lock order: (1) company advisory lock -> (2) companies row lock
  PERFORM private.acquire_company_lock(p_company_id);

  IF NOT private.has_permission_internal(p_company_id, 'company.settings.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_company_settings' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_old
  FROM public.companies
  WHERE id = p_company_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_default_vat IS NOT NULL AND (p_default_vat < 0 OR p_default_vat > 100) THEN
    RAISE EXCEPTION 'invalid_default_vat' USING ERRCODE = '22023';
  END IF;

  v_name            := coalesce(nullif(trim(coalesce(p_name, '')), ''), v_old.name);
  v_legal_name      := CASE WHEN p_legal_name IS NULL THEN v_old.legal_name ELSE trim(p_legal_name) END;
  v_tax_id          := CASE WHEN p_tax_id IS NULL THEN v_old.tax_id ELSE trim(p_tax_id) END;
  v_address         := CASE WHEN p_address IS NULL THEN v_old.address ELSE trim(p_address) END;
  v_city            := CASE WHEN p_city IS NULL THEN v_old.city ELSE trim(p_city) END;
  v_phone           := CASE WHEN p_phone IS NULL THEN v_old.phone ELSE trim(p_phone) END;
  v_email           := CASE WHEN p_email IS NULL THEN v_old.email ELSE trim(p_email) END;
  v_default_vat     := coalesce(p_default_vat, v_old.default_vat);
  v_branch_label    := CASE WHEN p_branch_label IS NULL THEN v_old.branch_label ELSE trim(p_branch_label) END;
  v_estimate_prefix := coalesce(nullif(trim(coalesce(p_estimate_prefix, '')), ''), v_old.estimate_prefix);
  v_invoice_prefix  := coalesce(nullif(trim(coalesce(p_invoice_prefix, '')), ''), v_old.invoice_prefix);

  IF p_iban IS NOT NULL THEN
    IF private.get_member_role_internal(p_company_id, v_actor) <> 'owner'
       OR NOT private.has_permission_internal(p_company_id, 'company.banking.read', v_actor) THEN
      RAISE EXCEPTION 'forbidden_banking_info' USING ERRCODE = '42501';
    END IF;
    v_iban := trim(p_iban);
    v_iban_updated := (v_iban IS DISTINCT FROM v_old.iban);
  ELSE
    v_iban := v_old.iban;
  END IF;

  UPDATE public.companies
  SET
    name            = v_name,
    legal_name      = v_legal_name,
    tax_id          = v_tax_id,
    address         = v_address,
    city            = v_city,
    phone           = v_phone,
    email           = v_email,
    iban            = v_iban,
    default_vat     = v_default_vat,
    branch_label    = v_branch_label,
    estimate_prefix = v_estimate_prefix,
    invoice_prefix  = v_invoice_prefix
  WHERE id = p_company_id
  RETURNING * INTO v_new;

  PERFORM private.write_audit_log(
    p_company_id,
    'company.settings_updated',
    'company',
    p_company_id::text,
    jsonb_build_object(
      'name', v_old.name,
      'legal_name', v_old.legal_name,
      'tax_id', v_old.tax_id,
      'city', v_old.city,
      'default_vat', v_old.default_vat,
      'estimate_prefix', v_old.estimate_prefix,
      'invoice_prefix', v_old.invoice_prefix
    ),
    jsonb_build_object(
      'name', v_new.name,
      'legal_name', v_new.legal_name,
      'tax_id', v_new.tax_id,
      'city', v_new.city,
      'default_vat', v_new.default_vat,
      'estimate_prefix', v_new.estimate_prefix,
      'invoice_prefix', v_new.invoice_prefix,
      'iban_updated', v_iban_updated
    )
  );
END;
$$;

-- 6.4 Effective permissions of current user inside a company
CREATE OR REPLACE FUNCTION public.get_my_effective_permissions(p_company_id UUID)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_role TEXT;
BEGIN
  v_role := private.get_member_role_internal(p_company_id, v_user_id);
  IF v_role IS NULL THEN
    RETURN ARRAY[]::TEXT[];
  END IF;

  RETURN coalesce(
    (
      SELECT array_agg(p.key ORDER BY p.key)
      FROM public.permissions p
      WHERE private.has_permission_internal(p_company_id, p.key, v_user_id)
    ),
    ARRAY[]::TEXT[]
  );
END;
$$;

-- 6.5 Create pre-registered employee membership record (before worker signs up)
CREATE OR REPLACE FUNCTION public.create_employee_membership_draft(
  p_company_id UUID,
  p_display_name TEXT,
  p_role_key TEXT DEFAULT 'employee',
  p_job_title TEXT DEFAULT '',
  p_specialty TEXT DEFAULT 'Reformas',
  p_phone TEXT DEFAULT '',
  p_email TEXT DEFAULT '',
  p_hourly_cost NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_actor_role TEXT;
  v_member public.company_memberships%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF char_length(trim(coalesce(p_display_name, ''))) < 2 THEN
    RAISE EXCEPTION 'invalid_display_name' USING ERRCODE = '22023';
  END IF;

  IF p_role_key = 'owner' THEN
    RAISE EXCEPTION 'cannot_create_owner_draft' USING ERRCODE = '42501';
  END IF;

  IF p_role_key NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'invalid_role_key' USING ERRCODE = '22023';
  END IF;

  IF p_hourly_cost IS NOT NULL AND p_hourly_cost < 0 THEN
    RAISE EXCEPTION 'invalid_hourly_cost' USING ERRCODE = '22023';
  END IF;

  PERFORM private.acquire_company_lock(p_company_id);

  IF NOT private.has_permission_internal(p_company_id, 'team.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(p_company_id, v_actor);
  IF p_role_key = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_assign_admin' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.company_memberships (
    company_id, user_id, role_key, display_name, job_title, specialty,
    phone, email, membership_status, initials, color
  ) VALUES (
    p_company_id, NULL, p_role_key, trim(p_display_name), trim(coalesce(p_job_title, '')),
    coalesce(nullif(trim(p_specialty), ''), 'Reformas'),
    trim(coalesce(p_phone, '')), trim(coalesce(p_email, '')),
    'invited', private.make_initials(p_display_name), '#F28C28'
  )
  RETURNING * INTO v_member;

  IF p_hourly_cost IS NOT NULL THEN
    IF NOT private.has_permission_internal(p_company_id, 'team.compensation.manage', v_actor) THEN
      RAISE EXCEPTION 'forbidden_compensation_manage' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.member_compensation (membership_id, company_id, hourly_cost, updated_by)
    VALUES (v_member.id, p_company_id, p_hourly_cost, v_actor);
  END IF;

  PERFORM private.write_audit_log(
    p_company_id,
    'membership.created',
    'company_membership',
    v_member.id::text,
    NULL,
    jsonb_build_object('display_name', v_member.display_name, 'role_key', v_member.role_key, 'status', v_member.membership_status)
  );

  RETURN jsonb_build_object('membership_id', v_member.id, 'role_key', v_member.role_key, 'status', v_member.membership_status);
END;
$$;

-- 6.6 Generate / rotate hashed company join code (plaintext returned ONCE)
CREATE OR REPLACE FUNCTION public.rotate_worker_join_code(
  p_company_id UUID,
  p_expires_in_days INT DEFAULT 14
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor     UUID := auth.uid();
  v_raw_bytes TEXT;
  v_raw_code  TEXT;
  v_expires   TIMESTAMPTZ;
  v_days      INT := LEAST(90, GREATEST(1, coalesce(p_expires_in_days, 14)));
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  PERFORM private.acquire_company_lock(p_company_id);

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  -- Format: FRG-XXXXXXXX-XXXXXXXX-XXXXXXXX (12 CSPRNG bytes = 96 bits of entropy)
  v_raw_bytes := encode(extensions.gen_random_bytes(12), 'hex');
  v_raw_code := upper(
    'FRG-' ||
    substr(v_raw_bytes, 1, 8) || '-' ||
    substr(v_raw_bytes, 9, 8) || '-' ||
    substr(v_raw_bytes, 17, 8)
  );
  v_expires := now() + make_interval(days => v_days);

  PERFORM 1 FROM public.companies WHERE id = p_company_id FOR UPDATE;

  UPDATE public.companies
  SET
    worker_join_code_hash       = private.hash_token(v_raw_code),
    worker_join_code_enabled    = true,
    worker_join_code_expires_at = v_expires,
    worker_join_code_rotated_at = now()
  WHERE id = p_company_id;

  PERFORM private.write_audit_log(
    p_company_id,
    'company.join_code_rotated',
    'company',
    p_company_id::text,
    NULL,
    jsonb_build_object('expires_at', v_expires)
  );

  RETURN jsonb_build_object('join_code', v_raw_code, 'expires_at', v_expires);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_worker_join_code(p_company_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  PERFORM private.acquire_company_lock(p_company_id);

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.companies WHERE id = p_company_id FOR UPDATE;

  UPDATE public.companies
  SET
    worker_join_code_hash       = NULL,
    worker_join_code_enabled    = false,
    worker_join_code_expires_at = NULL,
    worker_join_code_rotated_at = now()
  WHERE id = p_company_id;

  PERFORM private.write_audit_log(
    p_company_id,
    'company.join_code_revoked',
    'company',
    p_company_id::text,
    NULL,
    NULL
  );
END;
$$;

-- 6.7 Create direct invitation (token returned ONCE, stored as SHA-256 hash)
CREATE OR REPLACE FUNCTION public.create_employee_invitation(
  p_company_id UUID,
  p_email TEXT,
  p_full_name TEXT DEFAULT '',
  p_role_key TEXT DEFAULT 'employee',
  p_membership_id UUID DEFAULT NULL,
  p_expires_in_hours INT DEFAULT 72
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor      UUID := auth.uid();
  v_actor_role TEXT;
  v_email      TEXT := lower(trim(coalesce(p_email, '')));
  v_raw_token  TEXT;
  v_expires    TIMESTAMPTZ := now() + make_interval(hours => LEAST(720, GREATEST(1, coalesce(p_expires_in_hours, 72))));
  v_inv        public.employee_invitations%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF v_email = '' OR position('@' IN v_email) <= 1 THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = '22023';
  END IF;

  IF p_role_key = 'owner' THEN
    RAISE EXCEPTION 'cannot_invite_owner' USING ERRCODE = '42501';
  END IF;

  IF p_role_key NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'invalid_role_key' USING ERRCODE = '22023';
  END IF;

  PERFORM private.acquire_company_lock(p_company_id);

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(p_company_id, v_actor);
  IF p_role_key = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_invite_admin' USING ERRCODE = '42501';
  END IF;

  IF p_membership_id IS NOT NULL THEN
    PERFORM 1
    FROM public.company_memberships m
    WHERE m.id = p_membership_id
      AND m.company_id = p_company_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  v_raw_token := encode(extensions.gen_random_bytes(24), 'hex');

  INSERT INTO public.employee_invitations (
    company_id, membership_id, email, full_name, role_key,
    token_hash, channel, status, expires_at, invited_by
  ) VALUES (
    p_company_id, p_membership_id, v_email, trim(coalesce(p_full_name, '')), p_role_key,
    private.hash_token(v_raw_token), 'email', 'pending', v_expires, v_actor
  )
  RETURNING * INTO v_inv;

  PERFORM private.write_audit_log(
    p_company_id,
    'invitation.created',
    'employee_invitation',
    v_inv.id::text,
    NULL,
    jsonb_build_object('email', v_inv.email, 'role_key', v_inv.role_key, 'expires_at', v_inv.expires_at)
  );

  RETURN jsonb_build_object('invitation_id', v_inv.id, 'invite_token', v_raw_token, 'expires_at', v_inv.expires_at);
END;
$$;

-- 6.8 Worker submits company join code -> ALWAYS creates PENDING request (never auto-activates)
--     Requires verified auth email (email_confirmed_at IS NOT NULL).
--     Rate-limited per user via public.join_code_attempts (5 failures / 15 min -> 15 min lockout).
--     Returns ok=false JSONB on invalid/locked attempts so PostgreSQL commits the attempt counter.
CREATE OR REPLACE FUNCTION public.submit_join_code_request(p_raw_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id       UUID := auth.uid();
  v_auth_email    TEXT;
  v_email_conf    TIMESTAMPTZ;
  v_attempt       public.join_code_attempts%ROWTYPE;
  v_next_attempts INT;
  v_locked_until  TIMESTAMPTZ;
  v_code_hash     TEXT;
  v_company       public.companies%ROWTYPE;
  v_profile       public.profiles%ROWTYPE;
  v_existing      public.company_memberships%ROWTYPE;
  v_member        public.company_memberships%ROWTYPE;
  v_inv           public.employee_invitations%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  SELECT u.email, u.email_confirmed_at
  INTO v_auth_email, v_email_conf
  FROM auth.users u
  WHERE u.id = v_user_id;

  IF v_email_conf IS NULL THEN
    RAISE EXCEPTION 'email_not_verified' USING ERRCODE = '42501';
  END IF;

  -- Lock order: (1) per-user join attempt lock -> (2) company lock -> (3) membership row lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('forge:join_code_attempt:' || v_user_id::text, 0)
  );

  SELECT * INTO v_attempt
  FROM public.join_code_attempts a
  WHERE a.user_id = v_user_id
  FOR UPDATE;

  IF v_attempt.user_id IS NOT NULL
     AND v_attempt.locked_until IS NOT NULL
     AND v_attempt.locked_until > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'locked',
      'error', 'too_many_join_code_attempts',
      'locked_until', v_attempt.locked_until,
      'message', 'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.'
    );
  END IF;

  v_code_hash := private.hash_token(upper(trim(coalesce(p_raw_code, ''))));

  SELECT * INTO v_company
  FROM public.companies c
  WHERE c.worker_join_code_hash = v_code_hash
    AND c.worker_join_code_enabled = true
    AND c.is_active = true
    AND (c.worker_join_code_expires_at IS NULL OR c.worker_join_code_expires_at > now())
  LIMIT 1;

  IF v_company.id IS NULL THEN
    IF v_attempt.user_id IS NULL
       OR v_attempt.window_started_at < now() - interval '15 minutes' THEN
      v_next_attempts := 1;
      v_locked_until := NULL;
      INSERT INTO public.join_code_attempts (user_id, failed_attempts, window_started_at, locked_until)
      VALUES (v_user_id, v_next_attempts, now(), NULL)
      ON CONFLICT (user_id) DO UPDATE SET
        failed_attempts   = EXCLUDED.failed_attempts,
        window_started_at = EXCLUDED.window_started_at,
        locked_until      = NULL;
    ELSE
      v_next_attempts := v_attempt.failed_attempts + 1;
      v_locked_until := CASE
        WHEN v_next_attempts >= 5 THEN now() + interval '15 minutes'
        ELSE NULL
      END;
      UPDATE public.join_code_attempts
      SET
        failed_attempts = v_next_attempts,
        locked_until    = v_locked_until
      WHERE user_id = v_user_id;
    END IF;

    RETURN jsonb_build_object(
      'ok', false,
      'status', CASE WHEN v_locked_until IS NOT NULL THEN 'locked' ELSE 'rejected' END,
      'error', CASE WHEN v_locked_until IS NOT NULL THEN 'too_many_join_code_attempts' ELSE 'invalid_or_expired_join_code' END,
      'locked_until', v_locked_until,
      'message', CASE
        WHEN v_locked_until IS NOT NULL THEN 'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.'
        ELSE 'El código de empresa no es válido, está revocado o ha caducado.'
      END
    );
  END IF;

  -- Valid code: reset failure counter
  DELETE FROM public.join_code_attempts WHERE user_id = v_user_id;

  PERFORM private.acquire_company_lock(v_company.id);

  SELECT * INTO v_existing
  FROM public.company_memberships m
  WHERE m.company_id = v_company.id
    AND m.user_id = v_user_id
  LIMIT 1;

  IF v_existing.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', v_existing.membership_status,
      'company_name', v_company.name,
      'membership_id', v_existing.id,
      'message', 'Ya existe una membresía o solicitud registrada en esta empresa.'
    );
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;

  -- Link to pre-created invited worker row by verified auth email if present, otherwise insert pending employee
  SELECT * INTO v_member
  FROM public.company_memberships m
  WHERE m.company_id = v_company.id
    AND m.user_id IS NULL
    AND m.membership_status = 'invited'
    AND lower(m.email) = lower(coalesce(v_auth_email, ''))
    AND m.email <> ''
  ORDER BY m.id
  LIMIT 1
  FOR UPDATE;

  IF v_member.id IS NOT NULL THEN
    UPDATE public.company_memberships
    SET
      user_id            = v_user_id,
      membership_status  = 'pending',
      requested_via_code = true
    WHERE id = v_member.id
    RETURNING * INTO v_member;
  ELSE
    INSERT INTO public.company_memberships (
      company_id, user_id, role_key, display_name, email, phone,
      membership_status, requested_via_code, initials, color
    ) VALUES (
      v_company.id, v_user_id, 'employee',
      coalesce(nullif(trim(v_profile.full_name), ''), split_part(coalesce(v_auth_email, ''), '@', 1), 'Trabajador'),
      coalesce(v_auth_email, ''),
      coalesce(v_profile.phone, ''),
      'pending', true,
      private.make_initials(v_profile.full_name),
      '#64748B'
    )
    RETURNING * INTO v_member;
  END IF;

  INSERT INTO public.employee_invitations (
    company_id, membership_id, email, full_name, role_key,
    token_hash, channel, status, expires_at, requested_by
  ) VALUES (
    v_company.id, v_member.id, v_auth_email, v_member.display_name, v_member.role_key,
    private.hash_token(encode(extensions.gen_random_bytes(16), 'hex')),
    'join_code', 'requested', now() + interval '30 days', v_user_id
  )
  RETURNING * INTO v_inv;

  PERFORM private.write_audit_log(
    v_company.id,
    'membership.join_requested',
    'company_membership',
    v_member.id::text,
    NULL,
    jsonb_build_object('user_id', v_user_id, 'channel', 'join_code', 'status', 'pending')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'pending',
    'company_name', v_company.name,
    'membership_id', v_member.id,
    'invitation_id', v_inv.id,
    'message', 'Solicitud enviada. Queda pendiente de aprobación por el propietario.'
  );
END;
$$;

-- 6.9 Owner / authorized Admin approves or rejects a pending membership request
--     NEVER allows self-approval. Uses consistent company -> membership -> invitations lock order.
CREATE OR REPLACE FUNCTION public.review_membership_request(
  p_membership_id UUID,
  p_decision TEXT -- 'approve' | 'reject'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_company_id UUID;
  v_target public.company_memberships%ROWTYPE;
  v_actor_role TEXT;
  v_next_status TEXT;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'invalid_decision' USING ERRCODE = '22023';
  END IF;

  -- Step 1: unlocked company lookup to determine lock scope
  SELECT company_id INTO v_company_id
  FROM public.company_memberships
  WHERE id = p_membership_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  -- Step 2: acquire company-scoped advisory lock BEFORE row locks
  PERFORM private.acquire_company_lock(v_company_id);

  -- Step 3: lock target membership row
  SELECT * INTO v_target
  FROM public.company_memberships
  WHERE id = p_membership_id
    AND company_id = v_company_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  -- Block self-approval explicitly
  IF v_target.user_id = v_actor THEN
    RAISE EXCEPTION 'cannot_self_approve' USING ERRCODE = '42501';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, v_actor);
  IF v_target.role_key IN ('owner', 'admin') AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_review_admin_or_owner' USING ERRCODE = '42501';
  END IF;

  IF v_target.membership_status NOT IN ('pending', 'invited') THEN
    RAISE EXCEPTION 'membership_not_pending' USING ERRCODE = '22023';
  END IF;

  -- Step 4: lock dependent invitations in deterministic id order
  PERFORM 1
  FROM public.employee_invitations
  WHERE company_id = v_target.company_id
    AND membership_id = v_target.id
    AND status IN ('pending', 'requested')
  ORDER BY id
  FOR UPDATE;

  v_next_status := CASE WHEN p_decision = 'approve' THEN 'active' ELSE 'revoked' END;

  UPDATE public.company_memberships
  SET
    membership_status = v_next_status,
    approved_by       = v_actor,
    approved_at       = now()
  WHERE id = v_target.id;

  UPDATE public.employee_invitations
  SET
    status      = CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
    reviewed_by = v_actor,
    reviewed_at = now()
  WHERE company_id = v_target.company_id
    AND membership_id = v_target.id
    AND status IN ('pending', 'requested');

  PERFORM private.write_audit_log(
    v_target.company_id,
    CASE WHEN p_decision = 'approve' THEN 'membership.approved' ELSE 'membership.rejected' END,
    'company_membership',
    v_target.id::text,
    jsonb_build_object('status', v_target.membership_status),
    jsonb_build_object('status', v_next_status, 'reviewed_by', v_actor)
  );
END;
$$;

-- 6.10 Update member role (serialized via company lock + FOR UPDATE, protects last Owner)
CREATE OR REPLACE FUNCTION public.update_member_role(
  p_membership_id UUID,
  p_new_role_key TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_company_id UUID;
  v_target public.company_memberships%ROWTYPE;
  v_actor_role TEXT;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF p_new_role_key NOT IN ('owner', 'admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'invalid_role_key' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id
  FROM public.company_memberships
  WHERE id = p_membership_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'forbidden_roles_manage' USING ERRCODE = '42501';
  END IF;

  -- Lock order: (1) company advisory lock -> (2) target membership row lock
  PERFORM private.acquire_company_lock(v_company_id);

  SELECT * INTO v_target
  FROM public.company_memberships
  WHERE id = p_membership_id
    AND company_id = v_company_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'forbidden_roles_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.roles.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_roles_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, v_actor);

  -- Cannot modify own role
  IF v_target.user_id = v_actor THEN
    RAISE EXCEPTION 'cannot_modify_own_role' USING ERRCODE = '42501';
  END IF;

  -- Only Owner can grant/revoke Owner or Admin roles or modify an existing Owner/Admin
  IF v_actor_role <> 'owner' AND (
    v_target.role_key IN ('owner', 'admin') OR p_new_role_key IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'only_owner_can_manage_admin_or_owner_roles' USING ERRCODE = '42501';
  END IF;

  UPDATE public.company_memberships
  SET role_key = p_new_role_key
  WHERE id = v_target.id;

  PERFORM private.write_audit_log(
    v_target.company_id,
    'membership.role_changed',
    'company_membership',
    v_target.id::text,
    jsonb_build_object('role_key', v_target.role_key),
    jsonb_build_object('role_key', p_new_role_key)
  );
END;
$$;

-- 6.11 Update permission overrides (Owner only, validated keys/types, locked)
CREATE OR REPLACE FUNCTION public.update_member_permissions(
  p_membership_id UUID,
  p_overrides JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_company_id UUID;
  v_target public.company_memberships%ROWTYPE;
  v_clean_overrides JSONB := coalesce(p_overrides, '{}'::jsonb);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(v_clean_overrides) <> 'object' THEN
    RAISE EXCEPTION 'invalid_overrides_json' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_each(v_clean_overrides) kv
    WHERE jsonb_typeof(kv.value) <> 'boolean'
  ) THEN
    RAISE EXCEPTION 'invalid_overrides_json' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_each(v_clean_overrides) kv
    WHERE kv.key IN ('company.billing.manage', 'team.permissions.manage', 'company.banking.read')
      AND kv.value = 'true'::jsonb
  ) THEN
    RAISE EXCEPTION 'only_owner_can_hold_owner_only_permissions' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_each(v_clean_overrides) kv
    WHERE NOT EXISTS (
      SELECT 1 FROM public.permissions p WHERE p.key = kv.key
    )
  ) THEN
    RAISE EXCEPTION 'invalid_permission_key' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id
  FROM public.company_memberships
  WHERE id = p_membership_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'forbidden_permissions_manage' USING ERRCODE = '42501';
  END IF;

  PERFORM private.acquire_company_lock(v_company_id);

  SELECT * INTO v_target
  FROM public.company_memberships
  WHERE id = p_membership_id
    AND company_id = v_company_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'forbidden_permissions_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.permissions.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_permissions_manage' USING ERRCODE = '42501';
  END IF;

  IF v_target.role_key = 'owner' THEN
    RAISE EXCEPTION 'cannot_override_owner_permissions' USING ERRCODE = '42501';
  END IF;

  UPDATE public.company_memberships
  SET permission_overrides = v_clean_overrides
  WHERE id = v_target.id;

  PERFORM private.write_audit_log(
    v_target.company_id,
    'membership.permissions_updated',
    'company_membership',
    v_target.id::text,
    jsonb_build_object('permission_overrides', v_target.permission_overrides),
    jsonb_build_object('permission_overrides', v_clean_overrides)
  );
END;
$$;

-- 6.12 Suspend / reactivate / revoke a membership (serialized via company lock + FOR UPDATE)
CREATE OR REPLACE FUNCTION public.set_membership_status(
  p_membership_id UUID,
  p_status TEXT -- 'active' | 'suspended' | 'revoked'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_company_id UUID;
  v_target public.company_memberships%ROWTYPE;
  v_actor_role TEXT;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('active', 'suspended', 'revoked') THEN
    RAISE EXCEPTION 'invalid_membership_status' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id
  FROM public.company_memberships
  WHERE id = p_membership_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  -- Lock order: (1) company advisory lock -> (2) target membership row lock
  PERFORM private.acquire_company_lock(v_company_id);

  SELECT * INTO v_target
  FROM public.company_memberships
  WHERE id = p_membership_id
    AND company_id = v_company_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  IF v_target.membership_status IN ('pending', 'invited') AND p_status = 'active' THEN
    RAISE EXCEPTION 'cannot_activate_pending_membership: usa review_membership_request para aprobar solicitudes pendientes.'
      USING ERRCODE = '22023';
  END IF;

  IF v_target.user_id = v_actor AND p_status = 'active' THEN
    RAISE EXCEPTION 'cannot_self_activate' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, v_actor);
  IF v_target.role_key IN ('owner', 'admin') AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_change_admin_or_owner_status' USING ERRCODE = '42501';
  END IF;

  UPDATE public.company_memberships
  SET membership_status = p_status
  WHERE id = v_target.id;

  PERFORM private.write_audit_log(
    v_target.company_id,
    CASE WHEN p_status = 'suspended' THEN 'membership.suspended'
         WHEN p_status = 'revoked' THEN 'membership.revoked'
         ELSE 'membership.reactivated' END,
    'company_membership',
    v_target.id::text,
    jsonb_build_object('membership_status', v_target.membership_status),
    jsonb_build_object('membership_status', p_status)
  );
END;
$$;

-- 6.13 Update salary/hourly cost strictly through isolated table (locked)
CREATE OR REPLACE FUNCTION public.upsert_member_compensation(
  p_membership_id UUID,
  p_hourly_cost NUMERIC
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_company_id UUID;
  v_target public.company_memberships%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF p_hourly_cost IS NULL OR p_hourly_cost < 0 THEN
    RAISE EXCEPTION 'invalid_hourly_cost' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id
  FROM public.company_memberships
  WHERE id = p_membership_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'forbidden_compensation_manage' USING ERRCODE = '42501';
  END IF;

  PERFORM private.acquire_company_lock(v_company_id);

  SELECT * INTO v_target
  FROM public.company_memberships
  WHERE id = p_membership_id
    AND company_id = v_company_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'forbidden_compensation_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.compensation.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_compensation_manage' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.member_compensation (membership_id, company_id, hourly_cost, updated_by)
  VALUES (v_target.id, v_target.company_id, p_hourly_cost, v_actor)
  ON CONFLICT (membership_id) DO UPDATE SET
    hourly_cost = EXCLUDED.hourly_cost,
    updated_by  = v_actor,
    updated_at  = now();

  PERFORM private.write_audit_log(
    v_target.company_id,
    'member_compensation.updated',
    'member_compensation',
    v_target.id::text,
    NULL,
    jsonb_build_object('updated', true)
  );
END;
$$;

-- Restrict RPC execution to authenticated users only (never anon)
REVOKE ALL ON FUNCTION public.create_company_with_owner(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_company_banking_info(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_company_settings(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_effective_permissions(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_employee_membership_draft(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rotate_worker_join_code(UUID, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_worker_join_code(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_employee_invitation(UUID, TEXT, TEXT, TEXT, UUID, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_join_code_request(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_membership_request(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_role(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_permissions(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_membership_status(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_member_compensation(UUID, NUMERIC) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_company_with_owner(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_company_banking_info(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_company_settings(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_effective_permissions(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_employee_membership_draft(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_worker_join_code(UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_worker_join_code(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_employee_invitation(UUID, TEXT, TEXT, TEXT, UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_join_code_request(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_membership_request(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_role(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_permissions(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_membership_status(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_member_compensation(UUID, NUMERIC) TO authenticated;

COMMIT;
