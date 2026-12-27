-- =============================================================================
-- FORGE — Phase 1: Hardened Security Functions, Triggers, RLS & Audited RPCs
-- Version: 20261227000003
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Pure & Internal Helpers (private schema, locked search_path = '')
-- -----------------------------------------------------------------------------
-- Schema-agnostic pgcrypto resolution (works whether installed in extensions, public, etc.)
CREATE OR REPLACE FUNCTION private.pgcrypto_schema()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_schema TEXT;
BEGIN
  SELECT n.nspname
  INTO v_schema
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pgcrypto';

  IF v_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto_missing: activa la extensión pgcrypto en PostgreSQL.'
      USING ERRCODE = '0A000';
  END IF;

  RETURN v_schema;
END;
$$;

CREATE OR REPLACE FUNCTION private.csprng_bytes(p_len INT)
RETURNS BYTEA
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_schema TEXT;
  v_bytes  BYTEA;
BEGIN
  IF p_len IS NULL OR p_len < 1 OR p_len > 1024 THEN
    RAISE EXCEPTION 'invalid_random_length' USING ERRCODE = '22023';
  END IF;

  v_schema := private.pgcrypto_schema();
  EXECUTE format('SELECT %I.gen_random_bytes($1)', v_schema) INTO v_bytes USING p_len;
  RETURN v_bytes;
END;
$$;

CREATE OR REPLACE FUNCTION private.hash_token(p_raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
STRICT
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_schema TEXT;
  v_hex    TEXT;
BEGIN
  -- Explicit convert_to(..., 'UTF8') matches pgcrypto digest(bytea, text) across all PG versions
  v_schema := private.pgcrypto_schema();
  EXECUTE format(
    'SELECT encode(%I.digest(convert_to(trim($1), ''UTF8''), ''sha256''), ''hex'')',
    v_schema
  ) INTO v_hex USING p_raw;
  RETURN v_hex;
END;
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

-- Explicit ALLOWLIST of permissions delegable to each non-owner role.
-- Default-deny: any future permission added to public.permissions is DENIED
-- for employee, manager, and admin until explicitly allowlisted here.
CREATE OR REPLACE FUNCTION private.is_permission_delegable_for_role(
  p_role_key TEXT,
  p_permission_key TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_role_key = 'owner' THEN true
    -- EMPLOYEE: strictly FORGE Worker operational permissions (9 keys)
    WHEN p_role_key = 'employee' THEN
      p_permission_key IN (
        'projects.read_assigned',
        'tasks.write_assigned',
        'incidents.write',
        'photos.write',
        'work_logs.write',
        'documents.read_worker',
        'schedule.read_assigned',
        'time_entries.self',
        'app.worker.access'
      )
    -- MANAGER: strictly operational non-financial permissions (17 keys)
    WHEN p_role_key = 'manager' THEN
      p_permission_key IN (
        'team.read_assigned',
        'projects.read_assigned',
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
        'app.worker.access'
      )
    -- ADMIN: ordinary administrative & operational management (47 keys).
    -- Explicitly EXCLUDES banking read/write, SaaS billing read/write, and permission overrides.
    WHEN p_role_key = 'admin' THEN
      p_permission_key IN (
        'company.fiscal.read',
        'company.settings.read',
        'company.settings.manage',
        'team.read_all',
        'team.read_assigned',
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
        'app.worker.access'
      )
    ELSE false
  END;
$$;

-- Compatibility predicate backed strictly by the explicit delegable allowlist above.
CREATE OR REPLACE FUNCTION private.is_permission_forbidden_for_role(
  p_role_key TEXT,
  p_permission_key TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NOT private.is_permission_delegable_for_role(p_role_key, p_permission_key);
$$;

-- Recursive audit payload redactor: prevents secrets, tokens, IBAN, or salaries from entering audit_logs
CREATE OR REPLACE FUNCTION private.redact_audit_json(p_data JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
  v_key    TEXT;
  v_val    JSONB;
BEGIN
  IF p_data IS NULL THEN
    RETURN NULL;
  END IF;

  IF jsonb_typeof(p_data) = 'object' THEN
    v_result := '{}'::jsonb;
    FOR v_key, v_val IN SELECT * FROM jsonb_each(p_data) LOOP
      IF v_key ~* '(password|secret|token|hash|join_code|iban|billing_customer|hourly_cost|salary|compensation|price|cost|credit_card|cvv|api_key|ip_hash|ip_address|email_token)' THEN
        v_result := v_result || jsonb_build_object(v_key, '[REDACTED]');
      ELSE
        v_result := v_result || jsonb_build_object(v_key, private.redact_audit_json(v_val));
      END IF;
    END LOOP;
    RETURN v_result;
  ELSIF jsonb_typeof(p_data) = 'array' THEN
    RETURN coalesce(
      (SELECT jsonb_agg(private.redact_audit_json(elem)) FROM jsonb_array_elements(p_data) elem),
      '[]'::jsonb
    );
  ELSE
    RETURN p_data;
  END IF;
END;
$$;

-- Best-effort proxy-header IP hash for defense-in-depth rate limiting (NEVER stores plaintext IP)
CREATE OR REPLACE FUNCTION private.request_ip_hash()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw_headers TEXT;
  v_headers     JSONB;
  v_ip          TEXT;
BEGIN
  v_raw_headers := current_setting('request.headers', true);
  IF v_raw_headers IS NULL OR trim(v_raw_headers) = '' THEN
    RETURN NULL;
  END IF;

  v_headers := v_raw_headers::jsonb;
  v_ip := nullif(trim(coalesce(v_headers ->> 'cf-connecting-ip', '')), '');
  IF v_ip IS NULL THEN
    v_ip := nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
  END IF;

  IF v_ip IS NULL OR char_length(v_ip) > 64 THEN
    RETURN NULL;
  END IF;

  RETURN private.hash_token(v_ip);
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Internal User-Parameterized Helpers (NO EXECUTE grant to authenticated!)
--    Prevents probing arbitrary users' memberships or permissions.
-- -----------------------------------------------------------------------------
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
  SELECT EXISTS (
    SELECT 1
    FROM public.company_memberships m
    JOIN public.companies c ON c.id = m.company_id
    WHERE m.company_id = p_company_id
      AND m.user_id = p_user_id
      AND m.membership_status = 'active'
      AND c.is_active = true
  );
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
  SELECT m.role_key
  FROM public.company_memberships m
  JOIN public.companies c ON c.id = m.company_id
  WHERE m.company_id = p_company_id
    AND m.user_id = p_user_id
    AND m.membership_status = 'active'
    AND c.is_active = true
  LIMIT 1;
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
  v_role         TEXT;
  v_overrides    JSONB;
  v_override_val JSONB;
BEGIN
  IF p_user_id IS NULL OR p_company_id IS NULL OR p_permission_key IS NULL THEN
    RETURN false;
  END IF;

  SELECT m.role_key, m.permission_overrides
  INTO v_role, v_overrides
  FROM public.company_memberships m
  JOIN public.companies c ON c.id = m.company_id
  WHERE m.company_id = p_company_id
    AND m.user_id = p_user_id
    AND m.membership_status = 'active'
    AND c.is_active = true
  LIMIT 1;

  IF v_role IS NULL THEN
    RETURN false;
  END IF;

  -- Active Owner has full authority inside their company
  IF v_role = 'owner' THEN
    RETURN true;
  END IF;

  -- Hard role ceiling enforced ALWAYS (immune to forged permission_overrides)
  IF private.is_permission_forbidden_for_role(v_role, p_permission_key) THEN
    RETURN false;
  END IF;

  -- Explicit per-member override (only strict JSON booleans are honored)
  IF v_overrides ? p_permission_key THEN
    v_override_val := v_overrides -> p_permission_key;
    IF jsonb_typeof(v_override_val) = 'boolean' THEN
      RETURN v_override_val::text::boolean;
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
    p_company_id,
    v_actor,
    v_role,
    p_action,
    p_entity_type,
    p_entity_id,
    private.redact_audit_json(p_old_data),
    private.redact_audit_json(p_new_data)
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. RLS-Bound Helpers (always locked to auth.uid(); safe for RLS policies)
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

CREATE OR REPLACE FUNCTION private.can_manager_view_membership(
  p_company_id UUID,
  p_target_membership_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.has_permission_internal(p_company_id, 'team.read_assigned', auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.member_supervision ms
      JOIN public.company_memberships mgr
        ON mgr.company_id = ms.company_id
       AND mgr.id = ms.manager_membership_id
      JOIN public.company_memberships emp
        ON emp.company_id = ms.company_id
       AND emp.id = ms.employee_membership_id
      WHERE ms.company_id = p_company_id
        AND ms.employee_membership_id = p_target_membership_id
        AND mgr.user_id = auth.uid()
        AND mgr.role_key = 'manager'
        AND mgr.membership_status = 'active'
        AND emp.role_key = 'employee'
        AND emp.membership_status = 'active'
    );
$$;

CREATE OR REPLACE FUNCTION private.can_view_compensation(
  p_company_id UUID,
  p_target_membership_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.has_permission_internal(p_company_id, 'team.compensation.read', auth.uid())
    AND (
      private.get_member_role_internal(p_company_id, auth.uid()) = 'owner'
      OR EXISTS (
        SELECT 1
        FROM public.company_memberships target_m
        WHERE target_m.company_id = p_company_id
          AND target_m.id = p_target_membership_id
          AND target_m.role_key IN ('manager', 'employee')
      )
    );
$$;

-- Revoke ALL functions in private from PUBLIC/anon/authenticated first, then grant only RLS-bound predicates
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.is_company_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_permission(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_manager_view_membership(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_view_compensation(UUID, UUID) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. Integrity & Security Triggers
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
  v_name := left(coalesce(
    nullif(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(NEW.email, ''), '@', 1), ''),
    'Usuario'
  ), 120);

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

-- Concurrency-safe last-owner guard: serializes updates/deletes per company via advisory xact lock
CREATE OR REPLACE FUNCTION private.prevent_last_owner_loss()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_remaining_owners INT;
BEGIN
  -- Prevent moving any membership across tenants
  IF TG_OP = 'UPDATE' AND NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'immutable_company_id: no está permitido mover una membresía a otra empresa.'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.role_key = 'owner' AND OLD.membership_status = 'active' THEN
    IF TG_OP = 'DELETE'
       OR NEW.company_id <> OLD.company_id
       OR NEW.role_key <> 'owner'
       OR NEW.membership_status <> 'active'
       OR NEW.user_id IS NULL THEN
      -- Serialize concurrent owner demotions/deletions/suspensions for this company
      PERFORM pg_advisory_xact_lock(
        hashtextextended('forge_last_owner_guard:' || OLD.company_id::text, 0)
      );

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

DROP TRIGGER IF EXISTS trg_prevent_last_owner_loss ON public.company_memberships;
CREATE TRIGGER trg_prevent_last_owner_loss
  BEFORE UPDATE OR DELETE ON public.company_memberships
  FOR EACH ROW EXECUTE FUNCTION private.prevent_last_owner_loss();

-- Enforce active membership when changing profiles.active_company_id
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

DROP TRIGGER IF EXISTS trg_validate_profile_active_company ON public.profiles;
CREATE TRIGGER trg_validate_profile_active_company
  BEFORE INSERT OR UPDATE OF active_company_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.validate_profile_active_company();

-- Enforce active company + active manager/employee integrity on member_supervision
CREATE OR REPLACE FUNCTION private.validate_member_supervision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mgr public.company_memberships%ROWTYPE;
  v_emp public.company_memberships%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = NEW.company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_inactive' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_mgr
  FROM public.company_memberships
  WHERE company_id = NEW.company_id AND id = NEW.manager_membership_id;

  SELECT * INTO v_emp
  FROM public.company_memberships
  WHERE company_id = NEW.company_id AND id = NEW.employee_membership_id;

  IF v_mgr.id IS NULL OR v_emp.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_mgr.role_key <> 'manager' OR v_emp.role_key <> 'employee' THEN
    RAISE EXCEPTION 'invalid_supervision_roles' USING ERRCODE = '22023';
  END IF;

  IF v_mgr.membership_status <> 'active' OR v_emp.membership_status <> 'active' THEN
    RAISE EXCEPTION 'invalid_supervision_status: la supervisión solo permite encargado y trabajador activos.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_member_supervision ON public.member_supervision;
CREATE TRIGGER trg_validate_member_supervision
  BEFORE INSERT OR UPDATE ON public.member_supervision
  FOR EACH ROW EXECUTE FUNCTION private.validate_member_supervision();

-- Defense-in-depth immutability trigger on audit_logs
CREATE OR REPLACE FUNCTION private.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs_immutable: los registros de auditoría no pueden modificarse ni eliminarse.'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON public.audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_prevent_audit_log_truncate ON public.audit_logs;
CREATE TRIGGER trg_prevent_audit_log_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION private.prevent_audit_log_mutation();

-- Ensure trigger functions created above are also revoked from PUBLIC/anon/authenticated
REVOKE ALL ON FUNCTION private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prevent_last_owner_loss() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.validate_profile_active_company() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.validate_member_supervision() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prevent_audit_log_mutation() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Enable & Force Row Level Security on ALL Phase 1 tables
-- -----------------------------------------------------------------------------
ALTER TABLE public.roles                        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles                        FORCE ROW LEVEL SECURITY;
ALTER TABLE public.permissions                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions                  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions             FORCE ROW LEVEL SECURITY;
ALTER TABLE public.companies                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies                    FORCE ROW LEVEL SECURITY;
ALTER TABLE public.company_operational_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_operational_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.profiles                     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles                     FORCE ROW LEVEL SECURITY;
ALTER TABLE public.company_memberships          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_memberships          FORCE ROW LEVEL SECURITY;
ALTER TABLE public.member_supervision           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_supervision           FORCE ROW LEVEL SECURITY;
ALTER TABLE public.member_compensation          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_compensation          FORCE ROW LEVEL SECURITY;
ALTER TABLE public.employee_invitations         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_invitations         FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs                   FORCE ROW LEVEL SECURITY;
ALTER TABLE private.join_code_attempts          ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.join_code_attempts          FORCE ROW LEVEL SECURITY;

-- Revoke all direct privileges first (least privilege)
REVOKE ALL ON public.companies                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.company_operational_profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.profiles                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.company_memberships          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.member_supervision           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.member_compensation          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.employee_invitations         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.audit_logs                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.roles                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.permissions                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.role_permissions             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON private.join_code_attempts          FROM PUBLIC, anon, authenticated;

-- Explicit safe column grants
-- 1) companies: NEVER exposes worker_join_code_hash, iban, billing_customer_id,
--    subscription_status, plan_code, trial_ends_at, or join_code metadata in general SELECT.
GRANT SELECT (
  id, name, legal_name, tax_id, address, city, phone, email,
  default_vat, estimate_prefix, invoice_prefix, project_prefix, purchase_prefix,
  branch_label, currency, timezone, logo_path, is_active, created_at, updated_at
) ON public.companies TO authenticated;

-- 2) company_operational_profiles: Worker-safe subset
GRANT SELECT ON public.company_operational_profiles TO authenticated;

-- 3) Catalogs
GRANT SELECT ON public.roles            TO authenticated;
GRANT SELECT ON public.permissions      TO authenticated;
GRANT SELECT ON public.role_permissions TO authenticated;

-- 4) Personal profiles (users may only update personal preference columns)
GRANT SELECT, UPDATE (full_name, phone, avatar_path, initials, preferred_language, active_company_id)
  ON public.profiles TO authenticated;

-- 5) Memberships & Supervision & Compensation
GRANT SELECT ON public.company_memberships TO authenticated;
GRANT SELECT ON public.member_supervision  TO authenticated;
GRANT SELECT ON public.member_compensation TO authenticated;

-- 6) Invitations: NEVER expose token_hash via SELECT
GRANT SELECT (
  id, company_id, membership_id, email, full_name, role_key,
  channel, status, expires_at, invited_by, requested_by, reviewed_by, reviewed_at, created_at, updated_at
) ON public.employee_invitations TO authenticated;

-- 7) Audit logs: strictly read-only
GRANT SELECT ON public.audit_logs TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. RLS Policies (idempotent DROP IF EXISTS + CREATE)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS roles_read_authenticated ON public.roles;
CREATE POLICY roles_read_authenticated
  ON public.roles FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS permissions_read_authenticated ON public.permissions;
CREATE POLICY permissions_read_authenticated
  ON public.permissions FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS role_permissions_read_authenticated ON public.role_permissions;
CREATE POLICY role_permissions_read_authenticated
  ON public.role_permissions FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS profiles_select_self ON public.profiles;
CREATE POLICY profiles_select_self
  ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid());

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- Companies (fiscal/admin data): ONLY Owner & Admin (company.fiscal.read)
DROP POLICY IF EXISTS companies_select_member ON public.companies;
DROP POLICY IF EXISTS companies_select_fiscal_authorized ON public.companies;
CREATE POLICY companies_select_fiscal_authorized
  ON public.companies FOR SELECT TO authenticated
  USING (private.has_permission(id, 'company.fiscal.read'));

-- Operational company metadata: ANY active member (including Employee / Manager for Worker)
DROP POLICY IF EXISTS company_operational_select_member ON public.company_operational_profiles;
CREATE POLICY company_operational_select_member
  ON public.company_operational_profiles FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));

-- Memberships:
-- - Self (user_id = auth.uid()) so a user can see their pending/active/suspended state
-- - Owner/Admin (team.read_all) for that company
-- - Manager (team.read_assigned) ONLY for explicitly supervised workers in member_supervision
DROP POLICY IF EXISTS memberships_select_self_or_team_reader ON public.company_memberships;
DROP POLICY IF EXISTS memberships_select_scoped ON public.company_memberships;
CREATE POLICY memberships_select_scoped
  ON public.company_memberships FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR private.has_permission(company_id, 'team.read_all')
    OR private.can_manager_view_membership(company_id, id)
  );

-- Supervision links: Owner/Admin (team.read_all) or the manager viewing their own links
DROP POLICY IF EXISTS supervision_select_scoped ON public.member_supervision;
CREATE POLICY supervision_select_scoped
  ON public.member_supervision FOR SELECT TO authenticated
  USING (
    private.has_permission(company_id, 'team.read_all')
    OR (
      private.is_company_member(company_id)
      AND EXISTS (
        SELECT 1
        FROM public.company_memberships mgr
        WHERE mgr.company_id = member_supervision.company_id
          AND mgr.id = member_supervision.manager_membership_id
          AND mgr.user_id = auth.uid()
          AND mgr.role_key = 'manager'
          AND mgr.membership_status = 'active'
      )
    )
  );

-- Compensation: STRICTLY Owner (all) or Admin (ONLY manager/employee rows — never Owner or peer Admin)
DROP POLICY IF EXISTS compensation_select_authorized ON public.member_compensation;
CREATE POLICY compensation_select_authorized
  ON public.member_compensation FOR SELECT TO authenticated
  USING (private.can_view_compensation(company_id, membership_id));

-- Invitations: inviter/manager of that company, or the requesting user themselves
DROP POLICY IF EXISTS invitations_select_authorized ON public.employee_invitations;
CREATE POLICY invitations_select_authorized
  ON public.employee_invitations FOR SELECT TO authenticated
  USING (
    requested_by = auth.uid()
    OR private.has_permission(company_id, 'invitations.manage')
  );

-- Audit logs: Owner/Admin with audit.read ONLY
DROP POLICY IF EXISTS audit_logs_select_authorized ON public.audit_logs;
CREATE POLICY audit_logs_select_authorized
  ON public.audit_logs FOR SELECT TO authenticated
  USING (
    company_id IS NOT NULL
    AND private.has_permission(company_id, 'audit.read')
  );

-- -----------------------------------------------------------------------------
-- 7. Public Audited RPCs (server-authoritative, validated, zero privilege leaks)
-- -----------------------------------------------------------------------------

-- 7.1 Atomic company creation + creator becomes Owner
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
  v_user_id    UUID := auth.uid();
  v_profile    public.profiles%ROWTYPE;
  v_company    public.companies%ROWTYPE;
  v_membership public.company_memberships%ROWTYPE;
  v_auth_email TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF char_length(trim(coalesce(p_name, ''))) < 2 OR char_length(trim(coalesce(p_name, ''))) > 160 THEN
    RAISE EXCEPTION 'invalid_company_name' USING ERRCODE = '22023';
  END IF;

  IF p_default_vat IS NOT NULL AND (p_default_vat = 'NaN'::numeric OR NOT (p_default_vat >= 0 AND p_default_vat <= 100)) THEN
    RAISE EXCEPTION 'invalid_vat_rate' USING ERRCODE = '22023';
  END IF;

  IF p_iban IS NOT NULL AND char_length(trim(p_iban)) > 64 THEN
    RAISE EXCEPTION 'invalid_iban_length' USING ERRCODE = '22023';
  END IF;

  IF trim(coalesce(p_email, '')) <> '' AND lower(trim(p_email)) !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email_format' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;

  IF v_profile.id IS NULL THEN
    SELECT email INTO v_auth_email FROM auth.users WHERE id = v_user_id;
    INSERT INTO public.profiles (id, full_name, email, initials)
    VALUES (
      v_user_id,
      coalesce(nullif(split_part(coalesce(v_auth_email, ''), '@', 1), ''), 'Propietario'),
      coalesce(v_auth_email, ''),
      private.make_initials(coalesce(v_auth_email, 'PR'))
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
    trim(coalesce(nullif(p_email, ''), v_profile.email, '')),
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

  UPDATE public.profiles SET active_company_id = v_company.id WHERE id = v_user_id;

  PERFORM private.write_audit_log(
    v_company.id,
    'company.created',
    'company',
    v_company.id::text,
    NULL,
    jsonb_build_object('name', v_company.name, 'branch_label', v_company.branch_label)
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

-- 7.2 Sensitive banking info (IBAN): strictly Owner (company.banking.read)
CREATE OR REPLACE FUNCTION public.get_company_banking_info(p_company_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_iban TEXT;
  v_exists BOOLEAN;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'company.banking.read', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_banking_info' USING ERRCODE = '42501';
  END IF;

  SELECT true, c.iban INTO v_exists, v_iban FROM public.companies c WHERE c.id = p_company_id;
  IF NOT coalesce(v_exists, false) THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object('iban', coalesce(v_iban, ''));
END;
$$;

-- 7.3 SaaS billing/subscription info: strictly Owner (company.billing.read)
CREATE OR REPLACE FUNCTION public.get_company_billing_info(p_company_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company public.companies%ROWTYPE;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'company.billing.read', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_billing_info' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_company FROM public.companies WHERE id = p_company_id;
  IF v_company.id IS NULL THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'plan_code', v_company.plan_code,
    'subscription_status', v_company.subscription_status,
    'trial_ends_at', v_company.trial_ends_at
  );
END;
$$;

-- 7.4 Worker join-code status metadata: strictly invitations.manage (Owner/Admin)
CREATE OR REPLACE FUNCTION public.get_join_code_status(p_company_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company public.companies%ROWTYPE;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_company FROM public.companies WHERE id = p_company_id;
  IF v_company.id IS NULL THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'enabled', coalesce(v_company.worker_join_code_enabled, false),
    'expires_at', v_company.worker_join_code_expires_at,
    'rotated_at', v_company.worker_join_code_rotated_at
  );
END;
$$;

-- 7.5 Update company settings (IBAN mutation restricted to Owner via company.banking.manage)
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
  v_old public.companies%ROWTYPE;
  v_next_name TEXT;
  v_next_mail TEXT;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'company.settings.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_company_settings' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_old FROM public.companies WHERE id = p_company_id FOR UPDATE;
  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_old.is_active THEN
    RAISE EXCEPTION 'company_inactive' USING ERRCODE = '22023';
  END IF;

  IF p_iban IS NOT NULL AND NOT private.has_permission_internal(p_company_id, 'company.banking.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_banking_manage' USING ERRCODE = '42501';
  END IF;

  v_next_name := trim(coalesce(nullif(p_name, ''), v_old.name));
  IF char_length(v_next_name) < 2 OR char_length(v_next_name) > 160 THEN
    RAISE EXCEPTION 'invalid_company_name' USING ERRCODE = '22023';
  END IF;

  IF p_default_vat IS NOT NULL AND (p_default_vat = 'NaN'::numeric OR NOT (p_default_vat >= 0 AND p_default_vat <= 100)) THEN
    RAISE EXCEPTION 'invalid_vat_rate' USING ERRCODE = '22023';
  END IF;

  IF p_iban IS NOT NULL AND char_length(trim(p_iban)) > 64 THEN
    RAISE EXCEPTION 'invalid_iban_length' USING ERRCODE = '22023';
  END IF;

  IF p_estimate_prefix IS NOT NULL AND char_length(trim(p_estimate_prefix)) NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'invalid_prefix_length' USING ERRCODE = '22023';
  END IF;

  IF p_invoice_prefix IS NOT NULL AND char_length(trim(p_invoice_prefix)) NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'invalid_prefix_length' USING ERRCODE = '22023';
  END IF;

  v_next_mail := trim(coalesce(p_email, v_old.email));
  IF v_next_mail <> '' AND lower(v_next_mail) !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email_format' USING ERRCODE = '22023';
  END IF;

  UPDATE public.companies
  SET
    name            = v_next_name,
    legal_name      = trim(coalesce(p_legal_name, v_old.legal_name)),
    tax_id          = trim(coalesce(p_tax_id, v_old.tax_id)),
    address         = trim(coalesce(p_address, v_old.address)),
    city            = trim(coalesce(p_city, v_old.city)),
    phone           = trim(coalesce(p_phone, v_old.phone)),
    email           = v_next_mail,
    iban            = CASE WHEN p_iban IS NOT NULL THEN trim(p_iban) ELSE v_old.iban END,
    default_vat     = coalesce(p_default_vat, v_old.default_vat),
    branch_label    = trim(coalesce(p_branch_label, v_old.branch_label)),
    estimate_prefix = trim(coalesce(nullif(p_estimate_prefix, ''), v_old.estimate_prefix)),
    invoice_prefix  = trim(coalesce(nullif(p_invoice_prefix, ''), v_old.invoice_prefix))
  WHERE id = p_company_id;

  -- Log only field-level metadata, NEVER IBAN or sensitive tax/banking payloads
  PERFORM private.write_audit_log(
    p_company_id,
    'company.settings_updated',
    'company',
    p_company_id::text,
    jsonb_build_object('name', v_old.name, 'branch_label', v_old.branch_label),
    jsonb_build_object('name', v_next_name, 'bank_details_updated', p_iban IS NOT NULL)
  );
END;
$$;

-- 7.6 Effective permissions of the current authenticated user
CREATE OR REPLACE FUNCTION public.get_my_effective_permissions(p_company_id UUID)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_role    TEXT;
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

-- 7.7 Assign / remove manager supervision links (Owner / Admin only)
CREATE OR REPLACE FUNCTION public.set_member_supervision(
  p_company_id UUID,
  p_manager_membership_id UUID,
  p_employee_membership_id UUID,
  p_assigned BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mgr public.company_memberships%ROWTYPE;
  v_emp public.company_memberships%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_manager_membership_id IS NULL OR p_employee_membership_id IS NULL OR p_assigned IS NULL THEN
    RAISE EXCEPTION 'invalid_supervision_parameters' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'team.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_inactive' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_mgr FROM public.company_memberships
  WHERE company_id = p_company_id AND id = p_manager_membership_id;
  SELECT * INTO v_emp FROM public.company_memberships
  WHERE company_id = p_company_id AND id = p_employee_membership_id;

  IF v_mgr.id IS NULL OR v_emp.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_mgr.role_key <> 'manager' OR v_emp.role_key <> 'employee' THEN
    RAISE EXCEPTION 'invalid_supervision_roles' USING ERRCODE = '22023';
  END IF;

  IF p_assigned THEN
    IF v_mgr.membership_status <> 'active' OR v_emp.membership_status <> 'active' THEN
      RAISE EXCEPTION 'invalid_supervision_status: la supervisión solo permite encargado y trabajador activos.'
        USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.member_supervision (company_id, manager_membership_id, employee_membership_id, assigned_by)
    VALUES (p_company_id, p_manager_membership_id, p_employee_membership_id, auth.uid())
    ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.member_supervision
    WHERE company_id = p_company_id
      AND manager_membership_id = p_manager_membership_id
      AND employee_membership_id = p_employee_membership_id;
  END IF;

  PERFORM private.write_audit_log(
    p_company_id,
    CASE WHEN p_assigned THEN 'supervision.assigned' ELSE 'supervision.removed' END,
    'member_supervision',
    p_manager_membership_id::text,
    NULL,
    jsonb_build_object('employee_membership_id', p_employee_membership_id)
  );
END;
$$;

-- 7.8 Pre-registered employee draft (Owner / Admin)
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
  v_actor_role TEXT := private.get_member_role_internal(p_company_id, auth.uid());
  v_member     public.company_memberships%ROWTYPE;
  v_clean_mail TEXT := lower(trim(coalesce(p_email, '')));
  v_clean_name TEXT := trim(coalesce(p_display_name, ''));
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'team.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_inactive' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 120 THEN
    RAISE EXCEPTION 'invalid_display_name' USING ERRCODE = '22023';
  END IF;

  IF p_role_key = 'owner' THEN
    RAISE EXCEPTION 'cannot_create_owner_draft' USING ERRCODE = '42501';
  END IF;

  IF p_role_key = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_assign_admin' USING ERRCODE = '42501';
  END IF;

  IF p_role_key NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'invalid_role_key' USING ERRCODE = '22023';
  END IF;

  IF v_clean_mail <> '' AND v_clean_mail !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email_format' USING ERRCODE = '22023';
  END IF;

  IF p_hourly_cost IS NOT NULL THEN
    IF NOT private.has_permission_internal(p_company_id, 'team.compensation.manage', auth.uid()) THEN
      RAISE EXCEPTION 'forbidden_compensation_manage' USING ERRCODE = '42501';
    END IF;
    IF p_hourly_cost = 'NaN'::numeric OR NOT (p_hourly_cost >= 0 AND p_hourly_cost <= 100000) THEN
      RAISE EXCEPTION 'invalid_compensation_amount' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.company_memberships (
    company_id, user_id, role_key, display_name, job_title, specialty,
    phone, email, membership_status, initials, color
  ) VALUES (
    p_company_id, NULL, p_role_key, v_clean_name, trim(coalesce(p_job_title, '')),
    coalesce(nullif(trim(p_specialty), ''), 'Reformas'),
    trim(coalesce(p_phone, '')), v_clean_mail,
    'invited', private.make_initials(v_clean_name), '#F28C28'
  )
  RETURNING * INTO v_member;

  IF p_hourly_cost IS NOT NULL THEN
    INSERT INTO public.member_compensation (membership_id, company_id, hourly_cost, updated_by)
    VALUES (v_member.id, p_company_id, p_hourly_cost, auth.uid());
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

-- 7.9 High-entropy 128-bit join code (FRG-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX)
--     Plaintext is returned ONCE and NEVER persisted.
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
  v_raw_hex  TEXT;
  v_raw_code TEXT;
  v_expires  TIMESTAMPTZ;
  v_days     INT := coalesce(p_expires_in_days, 14);
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF v_days < 1 OR v_days > 30 THEN
    RAISE EXCEPTION 'invalid_expiration_days' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- 16 CSPRNG bytes = 128 bits of entropy (32 uppercase hex chars grouped 8-8-8-8)
  v_raw_hex := upper(encode(private.csprng_bytes(16), 'hex'));
  v_raw_code := 'FRG-'
    || substr(v_raw_hex, 1, 8) || '-'
    || substr(v_raw_hex, 9, 8) || '-'
    || substr(v_raw_hex, 17, 8) || '-'
    || substr(v_raw_hex, 25, 8);
  v_expires := now() + make_interval(days => v_days);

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
    jsonb_build_object('expires_at', v_expires, 'entropy_bits', 128)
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
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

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

-- 7.10 Create direct email invitation with full cross-field coherence checks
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
  v_actor_role TEXT := private.get_member_role_internal(p_company_id, auth.uid());
  v_clean_mail TEXT := lower(trim(coalesce(p_email, '')));
  v_member     public.company_memberships%ROWTYPE;
  v_raw_token  TEXT;
  v_hours      INT := coalesce(p_expires_in_hours, 72);
  v_expires    TIMESTAMPTZ;
  v_inv        public.employee_invitations%ROWTYPE;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'invalid_company_id' USING ERRCODE = '22023';
  END IF;

  IF v_hours < 1 OR v_hours > 720 THEN
    RAISE EXCEPTION 'invalid_expiration_hours' USING ERRCODE = '22023';
  END IF;
  v_expires := now() + make_interval(hours => v_hours);

  IF NOT private.has_permission_internal(p_company_id, 'invitations.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_clean_mail !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email_format' USING ERRCODE = '22023';
  END IF;

  IF p_role_key NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'invalid_invitation_role' USING ERRCODE = '42501';
  END IF;

  IF p_role_key = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_invite_admin' USING ERRCODE = '42501';
  END IF;

  -- Coherence check when linking to a pre-created membership record
  IF p_membership_id IS NOT NULL THEN
    SELECT * INTO v_member
    FROM public.company_memberships
    WHERE id = p_membership_id;

    IF v_member.id IS NULL OR v_member.company_id <> p_company_id THEN
      RAISE EXCEPTION 'invitation_membership_company_mismatch' USING ERRCODE = '22023';
    END IF;

    IF v_member.membership_status <> 'invited' OR v_member.user_id IS NOT NULL THEN
      RAISE EXCEPTION 'invitation_membership_not_invitable' USING ERRCODE = '22023';
    END IF;

    IF v_member.role_key = 'owner' OR (v_member.role_key = 'admin' AND v_actor_role <> 'owner') THEN
      RAISE EXCEPTION 'only_owner_can_invite_admin' USING ERRCODE = '42501';
    END IF;

    IF v_member.role_key <> p_role_key THEN
      RAISE EXCEPTION 'invitation_role_mismatch' USING ERRCODE = '22023';
    END IF;

    IF v_member.email <> '' AND lower(v_member.email) <> v_clean_mail THEN
      RAISE EXCEPTION 'invitation_email_mismatch' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1
      FROM public.company_memberships m
      WHERE m.company_id = p_company_id
        AND lower(m.email) = v_clean_mail
        AND m.membership_status IN ('active', 'pending')
    ) THEN
      RAISE EXCEPTION 'invitation_email_already_member' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 256-bit random token (plaintext returned ONCE; stored strictly as SHA-256 hash)
  v_raw_token := encode(private.csprng_bytes(32), 'hex');

  INSERT INTO public.employee_invitations (
    company_id, membership_id, email, full_name, role_key,
    token_hash, channel, status, expires_at, invited_by
  ) VALUES (
    p_company_id, p_membership_id, v_clean_mail, trim(coalesce(p_full_name, '')), p_role_key,
    private.hash_token(v_raw_token), 'email', 'pending', v_expires, auth.uid()
  )
  RETURNING * INTO v_inv;

  PERFORM private.write_audit_log(
    p_company_id,
    'invitation.created',
    'employee_invitation',
    v_inv.id::text,
    NULL,
    jsonb_build_object('role_key', v_inv.role_key, 'channel', v_inv.channel, 'expires_at', v_inv.expires_at)
  );

  RETURN jsonb_build_object('invitation_id', v_inv.id, 'invite_token', v_raw_token, 'expires_at', v_inv.expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_employee_invitation(p_invitation_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inv        public.employee_invitations%ROWTYPE;
  v_actor_role TEXT;
BEGIN
  IF p_invitation_id IS NULL THEN
    RAISE EXCEPTION 'invalid_invitation_id' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv FROM public.employee_invitations WHERE id = p_invitation_id;
  IF v_inv.id IS NULL THEN
    RAISE EXCEPTION 'invitation_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT private.has_permission_internal(v_inv.company_id, 'invitations.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_invitations_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_inv.company_id, auth.uid());
  IF v_inv.role_key = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_invite_admin' USING ERRCODE = '42501';
  END IF;

  UPDATE public.employee_invitations
  SET status = 'revoked', reviewed_by = auth.uid(), reviewed_at = now()
  WHERE id = v_inv.id AND status IN ('pending', 'requested');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation_not_revokable' USING ERRCODE = '22023';
  END IF;

  PERFORM private.write_audit_log(
    v_inv.company_id,
    'invitation.revoked',
    'employee_invitation',
    v_inv.id::text,
    jsonb_build_object('status', v_inv.status),
    jsonb_build_object('status', 'revoked')
  );
END;
$$;

-- 7.10b Accept direct email invitation (strict company, verified email, role, status & user checks)
CREATE OR REPLACE FUNCTION public.accept_employee_invitation(p_raw_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id          UUID := auth.uid();
  v_ip_hash          TEXT := private.request_ip_hash();
  v_burst_failures   INT;
  v_recent_failures  INT;
  v_daily_failures   INT;
  v_ip_15m_failures  INT := 0;
  v_ip_24h_failures  INT := 0;
  v_auth_email       TEXT;
  v_email_confirmed  BOOLEAN := false;
  v_token_clean      TEXT := lower(trim(coalesce(p_raw_token, '')));
  v_inv              public.employee_invitations%ROWTYPE;
  v_company          public.companies%ROWTYPE;
  v_existing         public.company_memberships%ROWTYPE;
  v_member           public.company_memberships%ROWTYPE;
  v_profile          public.profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  -- Deterministic lock order: user lock -> IP-hash lock
  PERFORM pg_advisory_xact_lock(
    hashtextextended('forge_join_attempt:' || v_user_id::text, 0)
  );
  IF v_ip_hash IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended('forge_join_ip:' || v_ip_hash, 0)
    );
  END IF;

  SELECT count(*) INTO v_burst_failures
  FROM private.join_code_attempts
  WHERE user_id = v_user_id
    AND succeeded = false
    AND attempted_at > now() - interval '1 minute';

  SELECT count(*) INTO v_recent_failures
  FROM private.join_code_attempts
  WHERE user_id = v_user_id
    AND succeeded = false
    AND attempted_at > now() - interval '15 minutes';

  SELECT count(*) INTO v_daily_failures
  FROM private.join_code_attempts
  WHERE user_id = v_user_id
    AND succeeded = false
    AND attempted_at > now() - interval '24 hours';

  IF v_ip_hash IS NOT NULL THEN
    SELECT count(*) INTO v_ip_15m_failures
    FROM private.join_code_attempts
    WHERE ip_hash = v_ip_hash
      AND succeeded = false
      AND attempted_at > now() - interval '15 minutes';

    SELECT count(*) INTO v_ip_24h_failures
    FROM private.join_code_attempts
    WHERE ip_hash = v_ip_hash
      AND succeeded = false
      AND attempted_at > now() - interval '24 hours';
  END IF;

  IF v_burst_failures >= 3
     OR v_recent_failures >= 5
     OR v_daily_failures >= 15
     OR v_ip_15m_failures >= 10
     OR v_ip_24h_failures >= 30 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'rate_limited',
      'message', 'Demasiados intentos fallidos. Espera antes de volver a intentarlo.'
    );
  END IF;

  SELECT lower(email), (email_confirmed_at IS NOT NULL)
  INTO v_auth_email, v_email_confirmed
  FROM auth.users
  WHERE id = v_user_id;

  IF NOT coalesce(v_email_confirmed, false) OR coalesce(v_auth_email, '') = '' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'email_not_verified',
      'message', 'Debes confirmar tu correo electrónico antes de aceptar la invitación.'
    );
  END IF;

  IF v_token_clean !~ '^[a-f0-9]{64}$' THEN
    INSERT INTO private.join_code_attempts (user_id, ip_hash, succeeded)
    VALUES (v_user_id, v_ip_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invalid_or_expired',
      'message', 'La invitación no es válida o ha caducado.'
    );
  END IF;

  SELECT * INTO v_inv
  FROM public.employee_invitations
  WHERE token_hash = private.hash_token(v_token_clean)
    AND channel = 'email'
    AND status = 'pending'
  FOR UPDATE;

  IF v_inv.id IS NULL THEN
    INSERT INTO private.join_code_attempts (user_id, ip_hash, succeeded)
    VALUES (v_user_id, v_ip_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invalid_or_expired',
      'message', 'La invitación no es válida o ha caducado.'
    );
  END IF;

  IF v_inv.expires_at <= now() THEN
    UPDATE public.employee_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invitation_expired',
      'message', 'La invitación ha caducado.'
    );
  END IF;

  IF v_inv.role_key = 'owner' OR lower(coalesce(v_inv.email, '')) <> v_auth_email THEN
    INSERT INTO private.join_code_attempts (user_id, company_id, ip_hash, succeeded)
    VALUES (v_user_id, v_inv.company_id, v_ip_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invitation_email_mismatch',
      'message', 'El correo de tu cuenta no coincide con la invitación.'
    );
  END IF;

  SELECT * INTO v_company FROM public.companies WHERE id = v_inv.company_id AND is_active = true FOR SHARE;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invalid_or_expired',
      'message', 'La empresa asociada no está activa.'
    );
  END IF;

  SELECT * INTO v_existing
  FROM public.company_memberships
  WHERE company_id = v_inv.company_id AND user_id = v_user_id
  LIMIT 1;

  IF v_existing.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invitation_email_already_member',
      'message', 'Ya tienes una membresía registrada en esta empresa.'
    );
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;

  IF v_inv.membership_id IS NOT NULL THEN
    SELECT * INTO v_member
    FROM public.company_memberships
    WHERE id = v_inv.membership_id
    FOR UPDATE;

    IF v_member.id IS NULL
       OR v_member.company_id <> v_inv.company_id
       OR v_member.user_id IS NOT NULL
       OR v_member.membership_status <> 'invited'
       OR v_member.role_key <> v_inv.role_key
       OR (v_member.email <> '' AND lower(v_member.email) <> v_auth_email) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 'invitation_membership_not_invitable',
        'message', 'La ficha vinculada a esta invitación ya no es válida.'
      );
    END IF;

    UPDATE public.company_memberships
    SET
      user_id           = v_user_id,
      email             = v_auth_email,
      membership_status = 'active',
      approved_by       = v_inv.invited_by,
      approved_at       = now()
    WHERE id = v_member.id
    RETURNING * INTO v_member;
  ELSE
    INSERT INTO public.company_memberships (
      company_id, user_id, role_key, display_name, email, phone,
      membership_status, initials, color, approved_by, approved_at
    ) VALUES (
      v_inv.company_id,
      v_user_id,
      v_inv.role_key,
      coalesce(nullif(trim(v_inv.full_name), ''), nullif(trim(v_profile.full_name), ''), split_part(v_auth_email, '@', 1)),
      v_auth_email,
      coalesce(v_profile.phone, ''),
      'active',
      private.make_initials(coalesce(nullif(trim(v_inv.full_name), ''), v_profile.full_name, v_auth_email)),
      '#17191C',
      v_inv.invited_by,
      now()
    )
    RETURNING * INTO v_member;
  END IF;

  UPDATE public.employee_invitations
  SET
    status        = 'approved',
    membership_id = v_member.id,
    requested_by  = v_user_id,
    reviewed_by   = v_inv.invited_by,
    reviewed_at   = now()
  WHERE id = v_inv.id;

  INSERT INTO private.join_code_attempts (user_id, company_id, ip_hash, succeeded)
  VALUES (v_user_id, v_inv.company_id, v_ip_hash, true);

  PERFORM private.write_audit_log(
    v_inv.company_id,
    'membership.approved',
    'company_membership',
    v_member.id::text,
    NULL,
    jsonb_build_object('role_key', v_member.role_key, 'channel', 'email', 'status', 'active')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'active',
    'company_id', v_inv.company_id,
    'company_name', v_company.name,
    'membership_id', v_member.id,
    'role_key', v_member.role_key
  );
END;
$$;

-- 7.11 Worker submits join code -> persisted rate-limiting + ALWAYS pending request
--      IMPORTANT: On invalid/rate-limited code, returns JSON {ok: false} instead of
--                 raising an exception so failed-attempt counters COMMIT persistently!
CREATE OR REPLACE FUNCTION public.submit_join_code_request(p_raw_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id          UUID := auth.uid();
  v_ip_hash          TEXT := private.request_ip_hash();
  v_burst_failures   INT;
  v_recent_failures  INT;
  v_daily_failures   INT;
  v_ip_15m_failures  INT := 0;
  v_ip_24h_failures  INT := 0;
  v_normalized       TEXT;
  v_code_hash        TEXT;
  v_company          public.companies%ROWTYPE;
  v_profile          public.profiles%ROWTYPE;
  v_auth_email       TEXT;
  v_email_confirmed  BOOLEAN := false;
  v_existing         public.company_memberships%ROWTYPE;
  v_member           public.company_memberships%ROWTYPE;
  v_inv              public.employee_invitations%ROWTYPE;
  v_open_inv_id      UUID;
  v_pending_count    INT;
  v_pending_hour     INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  -- Deterministic lock order: user lock -> IP-hash lock
  PERFORM pg_advisory_xact_lock(
    hashtextextended('forge_join_attempt:' || v_user_id::text, 0)
  );
  IF v_ip_hash IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended('forge_join_ip:' || v_ip_hash, 0)
    );
  END IF;

  SELECT count(*) INTO v_burst_failures
  FROM private.join_code_attempts
  WHERE user_id = v_user_id
    AND succeeded = false
    AND attempted_at > now() - interval '1 minute';

  SELECT count(*) INTO v_recent_failures
  FROM private.join_code_attempts
  WHERE user_id = v_user_id
    AND succeeded = false
    AND attempted_at > now() - interval '15 minutes';

  SELECT count(*) INTO v_daily_failures
  FROM private.join_code_attempts
  WHERE user_id = v_user_id
    AND succeeded = false
    AND attempted_at > now() - interval '24 hours';

  IF v_ip_hash IS NOT NULL THEN
    SELECT count(*) INTO v_ip_15m_failures
    FROM private.join_code_attempts
    WHERE ip_hash = v_ip_hash
      AND succeeded = false
      AND attempted_at > now() - interval '15 minutes';

    SELECT count(*) INTO v_ip_24h_failures
    FROM private.join_code_attempts
    WHERE ip_hash = v_ip_hash
      AND succeeded = false
      AND attempted_at > now() - interval '24 hours';
  END IF;

  IF v_burst_failures >= 3
     OR v_recent_failures >= 5
     OR v_daily_failures >= 15
     OR v_ip_15m_failures >= 10
     OR v_ip_24h_failures >= 30 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'rate_limited',
      'message', 'Demasiados intentos fallidos. Espera antes de volver a intentarlo.'
    );
  END IF;

  v_normalized := upper(regexp_replace(trim(coalesce(p_raw_code, '')), '\s+', '', 'g'));
  IF v_normalized !~ '^FRG-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}$' THEN
    INSERT INTO private.join_code_attempts (user_id, ip_hash, succeeded)
    VALUES (v_user_id, v_ip_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invalid_or_expired',
      'message', 'El código de empresa no es válido, está revocado o ha caducado.'
    );
  END IF;

  v_code_hash := private.hash_token(v_normalized);

  -- Expiration is MANDATORY (NULL expiration is strictly rejected)
  SELECT * INTO v_company
  FROM public.companies c
  WHERE c.worker_join_code_hash = v_code_hash
    AND c.worker_join_code_enabled = true
    AND c.is_active = true
    AND c.worker_join_code_expires_at IS NOT NULL
    AND c.worker_join_code_expires_at > now()
  LIMIT 1;

  IF v_company.id IS NULL THEN
    INSERT INTO private.join_code_attempts (user_id, ip_hash, succeeded)
    VALUES (v_user_id, v_ip_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'invalid_or_expired',
      'message', 'El código de empresa no es válido, está revocado o ha caducado.'
    );
  END IF;

  SELECT * INTO v_existing
  FROM public.company_memberships m
  WHERE m.company_id = v_company.id
    AND m.user_id = v_user_id
  LIMIT 1;

  IF v_existing.id IS NOT NULL THEN
    INSERT INTO private.join_code_attempts (user_id, company_id, ip_hash, succeeded)
    VALUES (v_user_id, v_company.id, v_ip_hash, true);
    RETURN jsonb_build_object(
      'ok', true,
      'status', v_existing.membership_status,
      'company_name', v_company.name,
      'membership_id', v_existing.id,
      'message', 'Ya existe una membresía o solicitud registrada en esta empresa.'
    );
  END IF;

  -- Guard against queue flooding on a company (100 total pending OR 20/hour burst)
  SELECT count(*) INTO v_pending_count
  FROM public.company_memberships
  WHERE company_id = v_company.id AND membership_status = 'pending';

  SELECT count(*) INTO v_pending_hour
  FROM public.company_memberships
  WHERE company_id = v_company.id
    AND membership_status = 'pending'
    AND created_at > now() - interval '1 hour';

  IF v_pending_count >= 100 OR v_pending_hour >= 20 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'queue_full',
      'message', 'Esta empresa ha alcanzado el límite temporal de solicitudes pendientes.'
    );
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  SELECT lower(email), (email_confirmed_at IS NOT NULL)
  INTO v_auth_email, v_email_confirmed
  FROM auth.users WHERE id = v_user_id;

  -- Only link to a pre-created invited worker record if the user's Auth email is VERIFIED
  -- (prevents hijacking an invited record via an unverified signup email).
  IF coalesce(v_email_confirmed, false) AND coalesce(v_auth_email, '') <> '' THEN
    SELECT * INTO v_member
    FROM public.company_memberships m
    WHERE m.company_id = v_company.id
      AND m.user_id IS NULL
      AND m.membership_status = 'invited'
      AND m.role_key = 'employee'
      AND lower(m.email) = v_auth_email
    LIMIT 1;
  END IF;

  IF v_member.id IS NOT NULL THEN
    UPDATE public.company_memberships
    SET
      user_id            = v_user_id,
      email              = coalesce(nullif(v_auth_email, ''), v_member.email),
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
      private.make_initials(coalesce(nullif(trim(v_profile.full_name), ''), v_auth_email)),
      '#64748B'
    )
    RETURNING * INTO v_member;
  END IF;

  -- Avoid duplicate open invitation conflict if an email invitation already exists for this email
  v_open_inv_id := NULL;
  IF coalesce(v_auth_email, '') <> '' THEN
    SELECT id INTO v_open_inv_id
    FROM public.employee_invitations
    WHERE company_id = v_company.id
      AND lower(email) = v_auth_email
      AND status IN ('pending', 'requested')
    LIMIT 1;
  END IF;

  IF v_open_inv_id IS NOT NULL THEN
    UPDATE public.employee_invitations
    SET
      membership_id = v_member.id,
      role_key      = v_member.role_key,
      status        = 'requested',
      requested_by  = v_user_id,
      expires_at    = GREATEST(expires_at, now() + interval '30 days')
    WHERE id = v_open_inv_id
    RETURNING * INTO v_inv;
  ELSE
    INSERT INTO public.employee_invitations (
      company_id, membership_id, email, full_name, role_key,
      token_hash, channel, status, expires_at, requested_by
    ) VALUES (
      v_company.id, v_member.id, nullif(v_auth_email, ''),
      v_member.display_name, v_member.role_key,
      private.hash_token(encode(private.csprng_bytes(32), 'hex')),
      'join_code', 'requested', now() + interval '30 days', v_user_id
    )
    RETURNING * INTO v_inv;
  END IF;

  INSERT INTO private.join_code_attempts (user_id, company_id, ip_hash, succeeded)
  VALUES (v_user_id, v_company.id, v_ip_hash, true);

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

-- 7.12 Owner / authorized Admin approves or rejects pending request (never self-approve)
CREATE OR REPLACE FUNCTION public.review_membership_request(
  p_membership_id UUID,
  p_decision TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor       UUID := auth.uid();
  v_company_id  UUID;
  v_target      public.company_memberships%ROWTYPE;
  v_actor_role  TEXT;
  v_next_status TEXT;
BEGIN
  IF p_membership_id IS NULL THEN
    RAISE EXCEPTION 'invalid_membership_id' USING ERRCODE = '22023';
  END IF;

  IF p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'invalid_decision' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id FROM public.company_memberships WHERE id = p_membership_id;
  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Deterministic lock order: advisory xact lock -> company row -> membership row
  PERFORM pg_advisory_xact_lock(
    hashtextextended('forge_last_owner_guard:' || v_company_id::text, 0)
  );
  PERFORM 1 FROM public.companies WHERE id = v_company_id FOR UPDATE;
  SELECT * INTO v_target FROM public.company_memberships WHERE id = p_membership_id FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_target.user_id = v_actor THEN
    RAISE EXCEPTION 'cannot_self_approve' USING ERRCODE = '42501';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, v_actor);
  -- Join-code requests strictly require EXPRESS approval from the company Owner
  IF v_target.requested_via_code AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_review_join_code_request' USING ERRCODE = '42501';
  END IF;

  IF v_target.role_key IN ('owner', 'admin') AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_review_admin_or_owner' USING ERRCODE = '42501';
  END IF;

  IF v_target.membership_status NOT IN ('pending', 'invited') THEN
    RAISE EXCEPTION 'membership_not_pending' USING ERRCODE = '22023';
  END IF;

  v_next_status := CASE WHEN p_decision = 'approve' THEN 'active' ELSE 'revoked' END;

  UPDATE public.company_memberships
  SET membership_status = v_next_status, approved_by = v_actor, approved_at = now()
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

-- 7.13 Update member role (strict Owner supremacy + deterministic last-owner lock)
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
  v_actor      UUID := auth.uid();
  v_company_id UUID;
  v_target     public.company_memberships%ROWTYPE;
  v_actor_role TEXT;
BEGIN
  IF p_membership_id IS NULL THEN
    RAISE EXCEPTION 'invalid_membership_id' USING ERRCODE = '22023';
  END IF;

  IF p_new_role_key NOT IN ('owner', 'admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'invalid_role_key' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id FROM public.company_memberships WHERE id = p_membership_id;
  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Deterministic lock order: advisory xact lock -> company row -> membership row
  PERFORM pg_advisory_xact_lock(
    hashtextextended('forge_last_owner_guard:' || v_company_id::text, 0)
  );
  PERFORM 1 FROM public.companies WHERE id = v_company_id FOR UPDATE;
  SELECT * INTO v_target FROM public.company_memberships WHERE id = p_membership_id FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.roles.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_roles_manage' USING ERRCODE = '42501';
  END IF;

  IF v_target.user_id = v_actor THEN
    RAISE EXCEPTION 'cannot_modify_own_role' USING ERRCODE = '42501';
  END IF;

  IF v_target.membership_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'invalid_status_transition: solo se puede cambiar el rol de membresías activas o suspendidas.'
      USING ERRCODE = '22023';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, v_actor);
  IF v_actor_role <> 'owner' AND (
    v_target.role_key IN ('owner', 'admin') OR p_new_role_key IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'only_owner_can_manage_admin_or_owner_roles' USING ERRCODE = '42501';
  END IF;

  -- Clear overrides and stale supervision links when role changes
  UPDATE public.company_memberships
  SET role_key = p_new_role_key, permission_overrides = '{}'::jsonb
  WHERE id = v_target.id;

  IF v_target.role_key <> p_new_role_key THEN
    DELETE FROM public.member_supervision
    WHERE company_id = v_target.company_id
      AND (manager_membership_id = v_target.id OR employee_membership_id = v_target.id);
  END IF;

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

-- 7.14 Update permission overrides (Owner only + explicit delegable allowlist)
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
  v_actor      UUID := auth.uid();
  v_company_id UUID;
  v_target     public.company_memberships%ROWTYPE;
  v_key        TEXT;
  v_val        JSONB;
BEGIN
  IF p_membership_id IS NULL THEN
    RAISE EXCEPTION 'invalid_membership_id' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(coalesce(p_overrides, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid_overrides_json' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id FROM public.company_memberships WHERE id = p_membership_id;
  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Deterministic lock order: advisory xact lock -> company row -> membership row
  PERFORM pg_advisory_xact_lock(
    hashtextextended('forge_last_owner_guard:' || v_company_id::text, 0)
  );
  PERFORM 1 FROM public.companies WHERE id = v_company_id FOR UPDATE;
  SELECT * INTO v_target FROM public.company_memberships WHERE id = p_membership_id FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.permissions.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_permissions_manage' USING ERRCODE = '42501';
  END IF;

  IF v_target.user_id = v_actor THEN
    RAISE EXCEPTION 'cannot_modify_own_permissions' USING ERRCODE = '42501';
  END IF;

  IF v_target.role_key = 'owner' THEN
    RAISE EXCEPTION 'cannot_override_owner_permissions' USING ERRCODE = '42501';
  END IF;

  IF v_target.membership_status = 'revoked' THEN
    RAISE EXCEPTION 'invalid_status_transition: no se pueden editar permisos de una membresía revocada.'
      USING ERRCODE = '22023';
  END IF;

  -- Validate every override entry strictly against catalog & explicit allowlist
  FOR v_key, v_val IN SELECT * FROM jsonb_each(coalesce(p_overrides, '{}'::jsonb)) LOOP
    IF jsonb_typeof(v_val) <> 'boolean' THEN
      RAISE EXCEPTION 'invalid_override_value_type' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.permissions WHERE key = v_key) THEN
      RAISE EXCEPTION 'unknown_permission_key' USING ERRCODE = '22023';
    END IF;
    IF v_val::text::boolean AND NOT private.is_permission_delegable_for_role(v_target.role_key, v_key) THEN
      RAISE EXCEPTION 'forbidden_override_for_role: % no está permitido para el rol %.', v_key, v_target.role_key
        USING ERRCODE = '42501';
    END IF;
  END LOOP;

  UPDATE public.company_memberships
  SET permission_overrides = coalesce(p_overrides, '{}'::jsonb)
  WHERE id = v_target.id;

  PERFORM private.write_audit_log(
    v_target.company_id,
    'membership.permissions_updated',
    'company_membership',
    v_target.id::text,
    jsonb_build_object('permission_overrides', v_target.permission_overrides),
    jsonb_build_object('permission_overrides', coalesce(p_overrides, '{}'::jsonb))
  );
END;
$$;

-- 7.15 Suspend / reactivate / revoke membership (explicit state machine + deterministic lock)
CREATE OR REPLACE FUNCTION public.set_membership_status(
  p_membership_id UUID,
  p_status TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor      UUID := auth.uid();
  v_company_id UUID;
  v_target     public.company_memberships%ROWTYPE;
  v_actor_role TEXT;
BEGIN
  IF p_membership_id IS NULL THEN
    RAISE EXCEPTION 'invalid_membership_id' USING ERRCODE = '22023';
  END IF;

  IF p_status NOT IN ('active', 'suspended', 'revoked') THEN
    RAISE EXCEPTION 'invalid_membership_status' USING ERRCODE = '22023';
  END IF;

  SELECT company_id INTO v_company_id FROM public.company_memberships WHERE id = p_membership_id;
  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Deterministic lock order: advisory xact lock -> company row -> membership row
  PERFORM pg_advisory_xact_lock(
    hashtextextended('forge_last_owner_guard:' || v_company_id::text, 0)
  );
  PERFORM 1 FROM public.companies WHERE id = v_company_id FOR UPDATE;
  SELECT * INTO v_target FROM public.company_memberships WHERE id = p_membership_id FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.manage', v_actor) THEN
    RAISE EXCEPTION 'forbidden_team_manage' USING ERRCODE = '42501';
  END IF;

  IF v_target.user_id = v_actor THEN
    RAISE EXCEPTION 'cannot_modify_own_membership_status' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, v_actor);
  IF v_target.role_key IN ('owner', 'admin') AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_change_admin_or_owner_status' USING ERRCODE = '42501';
  END IF;

  -- Explicit state transition rules:
  -- 1) Never bypass approval of pending/invited records via set_membership_status.
  -- 2) Never silently reactivate a revoked membership without a new invitation/request.
  IF v_target.membership_status IN ('pending', 'invited') THEN
    RAISE EXCEPTION 'invalid_status_transition: usa review_membership_request para solicitudes pendientes o invitadas.'
      USING ERRCODE = '22023';
  END IF;

  IF v_target.membership_status = 'revoked' AND p_status <> 'revoked' THEN
    RAISE EXCEPTION 'invalid_status_transition: una membresía revocada requiere una nueva invitación o solicitud.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.company_memberships
  SET membership_status = p_status
  WHERE id = v_target.id;

  -- Remove stale supervision links when suspending or revoking a member
  IF p_status IN ('suspended', 'revoked') THEN
    DELETE FROM public.member_supervision
    WHERE company_id = v_target.company_id
      AND (manager_membership_id = v_target.id OR employee_membership_id = v_target.id);
  END IF;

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

-- 7.16 Update salary/hourly cost (Admin CANNOT alter Owner or peer Admin; rejects negative values)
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
  v_target     public.company_memberships%ROWTYPE;
  v_actor_role TEXT;
BEGIN
  IF p_membership_id IS NULL THEN
    RAISE EXCEPTION 'invalid_membership_id' USING ERRCODE = '22023';
  END IF;

  IF p_hourly_cost IS NULL OR p_hourly_cost = 'NaN'::numeric OR NOT (p_hourly_cost >= 0 AND p_hourly_cost <= 100000) THEN
    RAISE EXCEPTION 'invalid_compensation_amount' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_target FROM public.company_memberships WHERE id = p_membership_id;
  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'membership_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_target.membership_status = 'revoked' THEN
    RAISE EXCEPTION 'invalid_status_transition: no se puede editar la compensación de una membresía revocada.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_target.company_id AND is_active = true) THEN
    RAISE EXCEPTION 'company_inactive' USING ERRCODE = '22023';
  END IF;

  IF NOT private.has_permission_internal(v_target.company_id, 'team.compensation.manage', auth.uid()) THEN
    RAISE EXCEPTION 'forbidden_compensation_manage' USING ERRCODE = '42501';
  END IF;

  v_actor_role := private.get_member_role_internal(v_target.company_id, auth.uid());
  IF v_target.role_key IN ('owner', 'admin') AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'only_owner_can_manage_admin_or_owner_compensation' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.member_compensation (membership_id, company_id, hourly_cost, updated_by)
  VALUES (v_target.id, v_target.company_id, p_hourly_cost, auth.uid())
  ON CONFLICT (membership_id) DO UPDATE SET
    hourly_cost = EXCLUDED.hourly_cost,
    updated_by  = auth.uid(),
    updated_at  = now();

  -- Never record salary figures in audit_logs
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

-- -----------------------------------------------------------------------------
-- 8. Explicit EXECUTE privilege lockdown (never PUBLIC or anon)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_company_with_owner(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_company_banking_info(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_company_billing_info(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_join_code_status(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_company_settings(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_effective_permissions(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_member_supervision(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_employee_membership_draft(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rotate_worker_join_code(UUID, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_worker_join_code(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_employee_invitation(UUID, TEXT, TEXT, TEXT, UUID, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_employee_invitation(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_employee_invitation(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_join_code_request(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_membership_request(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_role(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_permissions(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_membership_status(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_member_compensation(UUID, NUMERIC) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_company_with_owner(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_company_banking_info(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_company_billing_info(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_join_code_status(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_company_settings(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_effective_permissions(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_member_supervision(UUID, UUID, UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_employee_membership_draft(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_worker_join_code(UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_worker_join_code(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_employee_invitation(UUID, TEXT, TEXT, TEXT, UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_employee_invitation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_employee_invitation(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_join_code_request(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_membership_request(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_role(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_permissions(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_membership_status(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_member_compensation(UUID, NUMERIC) TO authenticated;

COMMIT;
