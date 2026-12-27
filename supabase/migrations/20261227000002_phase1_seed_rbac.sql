-- =============================================================================
-- FORGE — Phase 1: RBAC Seed Catalog (NON-DESTRUCTIVE, Idempotent)
-- Version: 20261227000002
-- IMPORTANT: Does NOT wipe public.role_permissions globally so future phases
--            and custom role assignments are preserved.
-- =============================================================================

BEGIN;

INSERT INTO public.roles (key, label, description, hierarchy_rank)
VALUES
  ('owner',    'Propietario',   'Control total de la empresa, usuarios, permisos, banca, finanzas y suscripción.', 100),
  ('admin',    'Administrador', 'Gestión administrativa ordinaria y operativa. Sin acceso bancario, facturación SaaS, compensación del Owner ni privilegios exclusivos del propietario.', 80),
  ('manager',  'Encargado',     'Gestión operativa de obras y trabajadores asignados. Sin acceso financiero, fiscal ni bancario.', 50),
  ('employee', 'Trabajador',    'Acceso exclusivo a FORGE Worker: obras asignadas, tareas propias, fichajes, partes y fotos.', 10)
ON CONFLICT (key) DO UPDATE SET
  label          = EXCLUDED.label,
  description    = EXCLUDED.description,
  hierarchy_rank = EXCLUDED.hierarchy_rank;

INSERT INTO public.permissions (key, module, description)
VALUES
  -- Company & SaaS
  ('company.fiscal.read',      'settings',  'Ver datos fiscales, legales y prefijos de la empresa'),
  ('company.settings.read',    'settings',  'Ver configuración administrativa ordinaria de la empresa'),
  ('company.settings.manage',  'settings',  'Editar datos fiscales y prefijos de la empresa'),
  ('company.billing.read',     'billing',   'Consultar plan, suscripción y estado de facturación SaaS (solo Owner)'),
  ('company.billing.manage',   'billing',   'Gestionar plan y suscripción SaaS (solo Owner)'),
  ('company.banking.read',     'finance',   'Ver IBAN y datos bancarios de la empresa (solo Owner)'),
  ('company.banking.manage',   'finance',   'Editar IBAN y datos bancarios de la empresa (solo Owner)'),
  -- Team, Roles & Invitations
  ('team.read_all',            'team',      'Ver todas las membresías de la empresa'),
  ('team.read_assigned',       'team',      'Ver únicamente trabajadores asignados al encargado'),
  ('team.manage',              'team',      'Crear fichas, aprobar invitaciones directas y suspender miembros (salvo Owner/Admin)'),
  ('team.roles.manage',        'team',      'Cambiar roles (Owner todo; Admin nunca toca Owner/Admin)'),
  ('team.permissions.manage',  'team',      'Modificar permission_overrides de miembros (solo Owner)'),
  ('team.compensation.read',   'finance',   'Consultar costes salariales / coste hora (Admin: solo manager/employee)'),
  ('team.compensation.manage', 'finance',   'Editar costes salariales / coste hora (Admin: solo manager/employee)'),
  ('invitations.manage',       'team',      'Crear, revocar y regenerar invitaciones y código de empresa'),
  ('audit.read',               'audit',     'Consultar registro de auditoría'),
  -- Clients, Quotes, Invoices, Finance
  ('clients.read',             'clients',   'Ver cartera de clientes'),
  ('clients.write',            'clients',   'Crear y editar clientes'),
  ('quotes.read',              'quotes',    'Ver presupuestos económicos'),
  ('quotes.write',             'quotes',    'Crear y editar presupuestos'),
  ('invoices.read',            'invoices',  'Ver facturas y cobros'),
  ('invoices.write',           'invoices',  'Emitir facturas y registrar cobros'),
  ('finance.read',             'finance',   'Ver gastos, márgenes, beneficios y reportes financieros'),
  ('finance.write',            'finance',   'Registrar y editar gastos'),
  -- Materials, Suppliers, Purchases
  ('materials.read',           'materials', 'Ver catálogo operativo de materiales y stock'),
  ('materials.write',          'materials', 'Gestionar catálogo y movimientos de stock'),
  ('materials.cost.read',      'finance',   'Ver precios de coste y márgenes de materiales'),
  ('suppliers.read',           'purchases', 'Ver proveedores'),
  ('suppliers.write',          'purchases', 'Gestionar proveedores'),
  ('purchases.read',           'purchases', 'Ver pedidos de compra'),
  ('purchases.write',          'purchases', 'Crear y gestionar pedidos de compra'),
  -- Projects, Field Ops & Worker
  ('projects.read_all',        'projects',  'Ver todas las obras de la empresa'),
  ('projects.read_assigned',   'projects',  'Ver únicamente obras asignadas'),
  ('projects.write',           'projects',  'Crear y editar obras operativas'),
  ('projects.financials.read', 'finance',   'Ver presupuesto económico y rentabilidad de obras'),
  ('tasks.write_all',          'projects',  'Asignar y editar tareas en obras permitidas'),
  ('tasks.write_assigned',     'worker',    'Actualizar estado de tareas propias'),
  ('incidents.write',          'worker',    'Registrar y actualizar incidencias'),
  ('photos.write',             'worker',    'Subir fotografías de obra'),
  ('work_logs.write',          'worker',    'Registrar partes diarios de trabajo'),
  ('work_logs.approve',        'projects',  'Revisar y aprobar partes de obra'),
  ('documents.read_all',       'projects',  'Ver toda la documentación de obra'),
  ('documents.read_worker',    'worker',    'Ver documentación marcada como visible para trabajadores'),
  -- Schedule & Time Entries
  ('schedule.read_all',        'schedule',  'Ver toda la agenda de la empresa'),
  ('schedule.read_assigned',   'worker',    'Ver únicamente citas asignadas'),
  ('schedule.write',           'schedule',  'Crear y editar eventos de agenda'),
  ('time_entries.self',        'worker',    'Fichar entrada, pausa y salida propia'),
  ('time_entries.read_team',   'team',      'Ver fichajes del equipo de sus obras'),
  ('time_entries.approve',     'team',      'Aprobar o rechazar fichajes'),
  -- AI & App access flags
  ('ai.use',                   'ai',        'Usar FORGE AI'),
  ('app.business.access',      'app',       'Acceder a la interfaz FORGE Business'),
  ('app.worker.access',        'app',       'Acceder a la interfaz FORGE Worker')
ON CONFLICT (key) DO UPDATE SET
  module      = EXCLUDED.module,
  description = EXCLUDED.description;

-- Clean ONLY legacy Phase 1 keys that were narrowed (never wipe unrelated role_permissions!)
DELETE FROM public.role_permissions
WHERE role_key = 'manager'
  AND permission_key IN ('team.read', 'company.settings.read', 'projects.write');

DELETE FROM public.role_permissions
WHERE role_key = 'admin'
  AND permission_key IN (
    'company.billing.manage',
    'company.billing.read',
    'company.banking.read',
    'company.banking.manage',
    'team.permissions.manage'
  );

DELETE FROM public.role_permissions
WHERE role_key = 'employee'
  AND permission_key NOT IN (
    'projects.read_assigned',
    'tasks.write_assigned',
    'incidents.write',
    'photos.write',
    'work_logs.write',
    'documents.read_worker',
    'schedule.read_assigned',
    'time_entries.self',
    'app.worker.access'
  );

-- OWNER: all Phase 1 permissions (additive)
INSERT INTO public.role_permissions (role_key, permission_key)
SELECT 'owner', p.key FROM public.permissions p
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ADMIN: ordinary administrative & operational management, WITHOUT banking read/write,
--        SaaS billing read/write, or owner-only permission overrides.
INSERT INTO public.role_permissions (role_key, permission_key)
SELECT 'admin', p.key
FROM public.permissions p
WHERE p.key NOT IN (
  'company.billing.manage',
  'company.billing.read',
  'company.banking.read',
  'company.banking.manage',
  'team.permissions.manage'
)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- MANAGER: strictly operational & scoped to assigned workers/projects — ZERO fiscal, banking, billing, or financial permissions
INSERT INTO public.role_permissions (role_key, permission_key)
VALUES
  ('manager', 'team.read_assigned'),
  ('manager', 'projects.read_assigned'),
  ('manager', 'tasks.write_all'),
  ('manager', 'tasks.write_assigned'),
  ('manager', 'incidents.write'),
  ('manager', 'photos.write'),
  ('manager', 'work_logs.write'),
  ('manager', 'work_logs.approve'),
  ('manager', 'documents.read_worker'),
  ('manager', 'materials.read'),
  ('manager', 'schedule.read_assigned'),
  ('manager', 'schedule.write'),
  ('manager', 'time_entries.self'),
  ('manager', 'time_entries.read_team'),
  ('manager', 'time_entries.approve'),
  ('manager', 'app.business.access'),
  ('manager', 'app.worker.access')
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- EMPLOYEE: strictly FORGE Worker only — ZERO Business, fiscal, banking, billing, or financial permissions
INSERT INTO public.role_permissions (role_key, permission_key)
VALUES
  ('employee', 'projects.read_assigned'),
  ('employee', 'tasks.write_assigned'),
  ('employee', 'incidents.write'),
  ('employee', 'photos.write'),
  ('employee', 'work_logs.write'),
  ('employee', 'documents.read_worker'),
  ('employee', 'schedule.read_assigned'),
  ('employee', 'time_entries.self'),
  ('employee', 'app.worker.access')
ON CONFLICT (role_key, permission_key) DO NOTHING;

COMMIT;
