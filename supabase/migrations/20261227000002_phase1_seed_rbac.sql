-- =============================================================================
-- FORGE — Phase 1: RBAC Seed Catalog (Roles, Permissions & Role Mapping)
-- Version: 20261227000002
-- Idempotent seed: safe to re-run without duplicating rows.
-- =============================================================================

BEGIN;

INSERT INTO public.roles (key, label, description, hierarchy_rank)
VALUES
  ('owner',    'Propietario',   'Control total de la empresa, usuarios, permisos, finanzas y suscripción.', 100),
  ('admin',    'Administrador', 'Gestión operativa y administrativa. No puede alterar ni destituir al propietario.', 80),
  ('manager',  'Encargado',     'Gestión operativa de obras asignadas, tareas, incidencias y fichajes de su equipo. Sin acceso financiero.', 50),
  ('employee', 'Trabajador',    'Acceso exclusivo a FORGE Worker: obras asignadas, tareas propias, fichajes, partes y fotos.', 10)
ON CONFLICT (key) DO UPDATE SET
  label          = EXCLUDED.label,
  description    = EXCLUDED.description,
  hierarchy_rank = EXCLUDED.hierarchy_rank;

INSERT INTO public.permissions (key, module, description)
VALUES
  -- Company & SaaS
  ('company.settings.read',    'settings',  'Ver configuración básica de la empresa'),
  ('company.settings.manage',  'settings',  'Editar datos fiscales y prefijos de la empresa'),
  ('company.billing.manage',   'billing',   'Gestionar plan y suscripción'),
  ('company.banking.read',     'finance',   'Ver IBAN y datos bancarios de la empresa'),
  -- Team, Roles & Invitations
  ('team.read',                'team',      'Ver miembros operativos de la empresa'),
  ('team.manage',              'team',      'Crear fichas, aprobar/suspender miembros (salvo Owner/Admin)'),
  ('team.roles.manage',        'team',      'Cambiar roles (Owner puede todo; Admin nunca toca Owner/Admin)'),
  ('team.permissions.manage',  'team',      'Modificar permission_overrides de miembros'),
  ('team.compensation.read',   'finance',   'Consultar costes salariales / coste hora'),
  ('team.compensation.manage', 'finance',   'Editar costes salariales / coste hora'),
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
  ('materials.read',           'materials', 'Ver catálogo de materiales y stock'),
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
  -- AI & Worker access flags
  ('ai.use',                   'ai',        'Usar FORGE AI'),
  ('app.business.access',      'app',       'Acceder a la interfaz FORGE Business'),
  ('app.worker.access',        'app',       'Acceder a la interfaz FORGE Worker')
ON CONFLICT (key) DO UPDATE SET
  module      = EXCLUDED.module,
  description = EXCLUDED.description;

-- Clear and repopulate role_permissions deterministically for Phase 1
DELETE FROM public.role_permissions;

-- OWNER: all permissions
INSERT INTO public.role_permissions (role_key, permission_key)
SELECT 'owner', p.key FROM public.permissions p;

-- ADMIN: broad company management, WITHOUT billing ownership, permission overrides, or banking read
INSERT INTO public.role_permissions (role_key, permission_key)
SELECT 'admin', p.key
FROM public.permissions p
WHERE p.key NOT IN ('company.billing.manage', 'team.permissions.manage', 'company.banking.read');

-- MANAGER: operational project/team management, ZERO financial / billing / banking / invoice / quote / cost permissions
INSERT INTO public.role_permissions (role_key, permission_key)
VALUES
  ('manager', 'company.settings.read'),
  ('manager', 'team.read'),
  ('manager', 'projects.read_assigned'),
  ('manager', 'projects.write'),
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
  ('manager', 'app.worker.access');

-- EMPLOYEE: strictly FORGE Worker operational permissions, ZERO financial or Business access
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
  ('employee', 'app.worker.access');

COMMIT;
