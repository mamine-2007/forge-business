import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  ArrowLeft,
  Pencil,
  Trash2,
  Mail,
  Phone,
  MapPin,
  ArrowUpDown,
} from 'lucide-react';
import type { Client, ClientType, ForgeWorkspaceState } from '../../types/forge';
import {
  calculateDocumentTotals,
  deriveInvoiceStatus,
  formatCompactCurrency,
  formatCurrency,
  formatDate,
} from '../../utils/calculations';
import {
  ConfirmDialog,
  EmptyState,
  InitialsAvatar,
  inputCls,
  labelCls,
  MetricStrip,
  Modal,
  PageHeader,
  primaryBtnCls,
  secondaryBtnCls,
  SegmentedFilter,
  StatusText,
} from '../ui/ForgePrimitives';

interface ClientsModuleProps {
  state: ForgeWorkspaceState;
  initialSelectedId?: string | null;
  openCreateModal?: boolean;
  onConsumeCreateModal?: () => void;
  onSaveClient: (client: Client, isNew: boolean) => void;
  onDeleteClient: (clientId: string) => void;
  onOpenProject: (projectId: string) => void;
  onOpenEstimate: (estimateId: string) => void;
  onOpenInvoice: (invoiceId: string) => void;
}

const CLIENT_TYPES: ClientType[] = ['Particular', 'Empresa', 'Comunidad', 'Inmobiliaria'];

export function ClientsModule({
  state,
  initialSelectedId,
  openCreateModal,
  onConsumeCreateModal,
  onSaveClient,
  onDeleteClient,
  onOpenProject,
  onOpenEstimate,
  onOpenInvoice,
}: ClientsModuleProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ClientType>('all');
  const [sortBy, setSortBy] = useState<'name' | 'createdAt'>('name');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [editing, setEditing] = useState<Client | null>(null);
  const [isNewForm, setIsNewForm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);

  React.useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  React.useEffect(() => {
    if (openCreateModal) {
      startCreate();
      onConsumeCreateModal?.();
    }
  }, [openCreateModal]);

  const startCreate = () => {
    setIsNewForm(true);
    setEditing({
      id: `cli-${Date.now()}`,
      name: '',
      taxId: '',
      phone: '',
      email: '',
      address: '',
      city: 'Madrid',
      type: 'Empresa',
      notes: '',
      createdAt: new Date().toISOString().slice(0, 10),
    });
  };

  const startEdit = (client: Client) => {
    setIsNewForm(false);
    setEditing({ ...client });
  };

  const summary = useMemo(() => {
    const totalBilled = state.invoices
      .filter((i) => i.status !== 'draft')
      .reduce((s, i) => s + calculateDocumentTotals(i.items).total, 0);
    const companyCount = state.clients.filter((c) => c.type === 'Empresa' || c.type === 'Inmobiliaria').length;
    const withActiveProjects = new Set(
      state.projects.filter((p) => p.status === 'in_progress').map((p) => p.clientId)
    ).size;
    return { totalBilled, companyCount, withActiveProjects };
  }, [state.clients, state.invoices, state.projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.clients
      .filter((c) => {
        if (typeFilter !== 'all' && c.type !== typeFilter) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.taxId.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.city.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        sortBy === 'name' ? a.name.localeCompare(b.name) : b.createdAt.localeCompare(a.createdAt)
      );
  }, [state.clients, search, typeFilter, sortBy]);

  const selectedClient = state.clients.find((c) => c.id === selectedId) ?? null;

  const clientMetrics = (clientId: string) => {
    const billed = state.invoices
      .filter((i) => i.clientId === clientId && i.status !== 'draft')
      .reduce((sum, i) => sum + calculateDocumentTotals(i.items).total, 0);
    const projectCount = state.projects.filter((p) => p.clientId === clientId).length;
    const hasActive = state.projects.some(
      (p) => p.clientId === clientId && p.status === 'in_progress'
    );
    return { billed, projectCount, hasActive };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    onSaveClient(editing, isNewForm);
    if (isNewForm) setSelectedId(editing.id);
    setEditing(null);
  };

  // Detail View
  if (selectedClient) {
    const estimates = state.estimates.filter((e) => e.clientId === selectedClient.id);
    const invoices = state.invoices.filter((i) => i.clientId === selectedClient.id);
    const projects = state.projects.filter((p) => p.clientId === selectedClient.id);
    const totalBilled = invoices
      .filter((i) => i.status !== 'draft')
      .reduce((s, i) => s + calculateDocumentTotals(i.items).total, 0);

    const timeline = [
      ...estimates.map((e) => ({
        date: e.issueDate,
        kind: 'Presupuesto',
        title: `${e.number} — ${e.title}`,
        amount: calculateDocumentTotals(e.items).total,
        onClick: () => onOpenEstimate(e.id),
      })),
      ...invoices.map((i) => ({
        date: i.issueDate,
        kind: 'Factura',
        title: `${i.number} (${deriveInvoiceStatus(i) === 'paid' ? 'Cobrada' : deriveInvoiceStatus(i) === 'overdue' ? 'Vencida' : 'Activa'})`,
        amount: calculateDocumentTotals(i.items).total,
        onClick: () => onOpenInvoice(i.id),
      })),
      ...projects.map((p) => ({
        date: p.startDate,
        kind: 'Proyecto',
        title: `${p.code} — ${p.name}`,
        amount: p.budget,
        onClick: () => onOpenProject(p.id),
      })),
    ].sort((a, b) => b.date.localeCompare(a.date));

    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280] hover:text-[#17191C] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a clientes
        </button>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <InitialsAvatar name={selectedClient.name} size="lg" />
            <div className="min-w-0">
              <h1 className="text-[24px] font-semibold tracking-tight text-[#17191C] truncate">
                {selectedClient.name}
              </h1>
              <p className="text-xs text-[#6B7280] mt-0.5">
                {selectedClient.type} · NIF/CIF <span className="font-mono">{selectedClient.taxId}</span> · Alta {formatDate(selectedClient.createdAt)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={() => startEdit(selectedClient)} className={secondaryBtnCls}>
              <Pencil className="w-3.5 h-3.5" />
              Editar
            </button>
            <button
              type="button"
              onClick={() => setDeleteTarget(selectedClient)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#B91C1C] bg-white border border-[#FECACA] rounded-lg hover:bg-[#FEF2F2] whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Eliminar
            </button>
          </div>
        </div>

        <MetricStrip
          items={[
            { label: 'Total facturado', value: formatCurrency(totalBilled) },
            { label: 'Presupuestos', value: String(estimates.length) },
            { label: 'Facturas emitidas', value: String(invoices.length) },
            { label: 'Obras vinculadas', value: String(projects.length) },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-[#17191C]">Datos de contacto</h2>
            <div className="text-xs text-[#4B5563] space-y-3">
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-[#8A9099] shrink-0 mt-0.5" />
                <span className="break-all">{selectedClient.email || '—'}</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Phone className="w-4 h-4 text-[#8A9099] shrink-0 mt-0.5" />
                <span className="font-mono tabular-nums">{selectedClient.phone || '—'}</span>
              </div>
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#8A9099] shrink-0 mt-0.5" />
                <span>{selectedClient.address}, {selectedClient.city}</span>
              </div>
            </div>
            {selectedClient.notes && (
              <div className="pt-4 border-t border-[#EEF0F3]">
                <div className="text-[11px] font-medium text-[#8A9099] mb-1">Notas internas</div>
                <p className="text-xs text-[#4B5563] leading-relaxed">{selectedClient.notes}</p>
              </div>
            )}
          </div>

          <div className="lg:col-span-2 bg-white border border-[#E6E8EC] rounded-2xl p-6">
            <h2 className="text-sm font-semibold text-[#17191C] mb-4">
              Historial cronológico ({timeline.length})
            </h2>
            {timeline.length === 0 ? (
              <p className="text-xs text-[#6B7280] py-8 text-center">
                Este cliente aún no tiene presupuestos, facturas ni obras asociadas.
              </p>
            ) : (
              <ul className="divide-y divide-[#F0F2F5]">
                {timeline.map((item, idx) => (
                  <li key={`${item.kind}-${idx}`}>
                    <button
                      type="button"
                      onClick={item.onClick}
                      className="w-full flex items-center justify-between gap-4 py-3 px-2 -mx-2 rounded-lg hover:bg-[#F7F8FA] text-left cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#17191C] truncate">{item.title}</div>
                        <div className="text-[11px] text-[#8A9099] mt-0.5">
                          {item.kind} · <span className="font-mono tabular-nums">{formatDate(item.date)}</span>
                        </div>
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        {formatCurrency(item.amount)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <ClientFormModal
          editing={editing}
          isNew={isNewForm}
          onChange={setEditing}
          onClose={() => setEditing(null)}
          onSubmit={handleSubmit}
        />
        <ConfirmDialog
          open={!!deleteTarget}
          title="Eliminar cliente"
          message={`¿Seguro que deseas eliminar a "${deleteTarget?.name}"? Esta acción no se puede deshacer.`}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (deleteTarget) {
              onDeleteClient(deleteTarget.id);
              setSelectedId(null);
            }
            setDeleteTarget(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="CRM comercial"
        title="Clientes"
        subtitle="Directorio unificado con historial de obras, presupuestos y facturación."
        actions={
          <button type="button" onClick={startCreate} className={primaryBtnCls}>
            <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
            Nuevo cliente
          </button>
        }
      />

      <MetricStrip
        items={[
          { label: 'Clientes totales', value: String(state.clients.length), hint: 'Base activa CRM' },
          { label: 'Empresas e inmobiliarias', value: String(summary.companyCount), hint: 'Cuentas B2B' },
          { label: 'Con obra en curso', value: String(summary.withActiveProjects), hint: 'Actividad actual' },
          { label: 'Facturación acumulada', value: formatCompactCurrency(summary.totalBilled) },
        ]}
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, NIF o correo..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-lg focus:outline-none focus:border-[#17191C]"
            />
          </div>
          <SegmentedFilter
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { value: 'all', label: 'Todos', count: state.clients.length },
              ...CLIENT_TYPES.map((t) => ({
                value: t,
                label: t,
                count: state.clients.filter((c) => c.type === t).length,
              })),
            ]}
          />
        </div>
        <button
          type="button"
          onClick={() => setSortBy((s) => (s === 'name' ? 'createdAt' : 'name'))}
          className={secondaryBtnCls}
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
          Ordenar: {sortBy === 'name' ? 'Nombre' : 'Fecha alta'}
        </button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Sin clientes encontrados"
          description="Prueba ajustando la búsqueda o crea un nuevo cliente para empezar."
          actionLabel="Nuevo cliente"
          onAction={startCreate}
        />
      ) : (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EEF0F3] bg-[#FAFAFB] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-5 py-3">Cliente / Razón social</th>
                  <th className="px-4 py-3">NIF/CIF</th>
                  <th className="px-4 py-3">Contacto</th>
                  <th className="px-4 py-3">Actividad</th>
                  <th className="px-4 py-3 text-right">Facturado</th>
                  <th className="px-5 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F2F5] text-xs">
                {filtered.map((client) => {
                  const m = clientMetrics(client.id);
                  return (
                    <tr key={client.id} className="hover:bg-[#F7F8FA]">
                      <td className="px-5 py-3">
                        <button
                          type="button"
                          onClick={() => setSelectedId(client.id)}
                          className="flex items-center gap-3 text-left cursor-pointer group"
                        >
                          <InitialsAvatar name={client.name} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium text-[#17191C] group-hover:text-[#F28C28] truncate">
                              {client.name}
                            </div>
                            <div className="text-[11px] text-[#8A9099]">
                              {client.type} · {client.city}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#4B5563] whitespace-nowrap">
                        {client.taxId}
                      </td>
                      <td className="px-4 py-3 text-[#4B5563]">
                        <div>{client.email}</div>
                        <div className="text-[11px] text-[#8A9099] font-mono tabular-nums">{client.phone}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusText
                          label={m.hasActive ? 'Obra activa' : `${m.projectCount} obra(s)`}
                          tone={m.hasActive ? 'accent' : 'neutral'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        {formatCurrency(m.billed)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(client)}
                            aria-label={`Editar ${client.name}`}
                            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(client)}
                            aria-label={`Eliminar ${client.name}`}
                            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ClientFormModal
        editing={editing}
        isNew={isNewForm}
        onChange={setEditing}
        onClose={() => setEditing(null)}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar cliente"
        message={`¿Seguro que deseas eliminar a "${deleteTarget?.name}"? Esta acción no se puede deshacer.`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) onDeleteClient(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}

function ClientFormModal({
  editing,
  isNew,
  onChange,
  onClose,
  onSubmit,
}: {
  editing: Client | null;
  isNew: boolean;
  onChange: (next: Client | null) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  if (!editing) return null;
  return (
    <Modal
      open={!!editing}
      onClose={onClose}
      title={isNew ? 'Nuevo cliente' : 'Editar cliente'}
      subtitle="Completa los datos fiscales y de contacto."
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryBtnCls}>Cancelar</button>
          <button type="submit" form="client-form" className={primaryBtnCls}>
            {isNew ? 'Crear cliente' : 'Guardar cambios'}
          </button>
        </>
      }
    >
      <form id="client-form" onSubmit={onSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="cli-name">Nombre o razón social *</label>
          <input id="cli-name" required className={inputCls} value={editing.name} onChange={(e) => onChange({ ...editing, name: e.target.value })} placeholder="Ej. Estudio Serrano S.L." />
        </div>
        <div>
          <label className={labelCls} htmlFor="cli-tax">NIF / CIF</label>
          <input id="cli-tax" className={`${inputCls} font-mono`} value={editing.taxId} onChange={(e) => onChange({ ...editing, taxId: e.target.value })} placeholder="B12345678" />
        </div>
        <div>
          <label className={labelCls} htmlFor="cli-type">Tipo de cliente</label>
          <select id="cli-type" className={inputCls} value={editing.type} onChange={(e) => onChange({ ...editing, type: e.target.value as ClientType })}>
            {CLIENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="cli-email">Correo electrónico</label>
          <input id="cli-email" type="email" className={inputCls} value={editing.email} onChange={(e) => onChange({ ...editing, email: e.target.value })} placeholder="contacto@empresa.es" />
        </div>
        <div>
          <label className={labelCls} htmlFor="cli-phone">Teléfono</label>
          <input id="cli-phone" className={`${inputCls} font-mono`} value={editing.phone} onChange={(e) => onChange({ ...editing, phone: e.target.value })} placeholder="+34 600 000 000" />
        </div>
        <div>
          <label className={labelCls} htmlFor="cli-addr">Dirección</label>
          <input id="cli-addr" className={inputCls} value={editing.address} onChange={(e) => onChange({ ...editing, address: e.target.value })} />
        </div>
        <div>
          <label className={labelCls} htmlFor="cli-city">Ciudad</label>
          <input id="cli-city" className={inputCls} value={editing.city} onChange={(e) => onChange({ ...editing, city: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="cli-notes">Notas internas</label>
          <textarea id="cli-notes" rows={3} className={inputCls} value={editing.notes} onChange={(e) => onChange({ ...editing, notes: e.target.value })} />
        </div>
      </form>
    </Modal>
  );
}
