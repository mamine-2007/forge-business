import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Eye,
  Send,
  FolderPlus,
  ArrowLeft,
  CheckCircle2,
  Package,
} from 'lucide-react';
import type {
  Estimate,
  EstimateStatus,
  ForgeWorkspaceState,
  LineItem,
  LineItemKind,
} from '../../types/forge';
import { translations } from '../../i18n/translations';
import {
  calculateDocumentTotals,
  calculateLineSubtotal,
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  generateNextNumber,
} from '../../utils/calculations';
import {
  accentBtnCls,
  ConfirmDialog,
  EmptyState,
  InitialsAvatar,
  inputCls,
  labelCls,
  MetricStrip,
  PageHeader,
  primaryBtnCls,
  secondaryBtnCls,
  SegmentedFilter,
  StatusText,
} from '../ui/ForgePrimitives';
import { DocumentPreviewModal } from './DocumentPreviewModal';

interface EstimatesModuleProps {
  state: ForgeWorkspaceState;
  initialOpenId?: string | null;
  openCreate?: boolean;
  onConsumeCreate?: () => void;
  onSaveEstimate: (estimate: Estimate, isNew: boolean) => void;
  onDeleteEstimate: (estimateId: string) => void;
  onConvertToProject: (estimate: Estimate) => void;
  onNotify: (msg: string) => void;
}

const STATUS_TONE: Record<EstimateStatus, 'neutral' | 'accent' | 'positive' | 'danger' | 'warning'> = {
  draft: 'neutral',
  sent: 'accent',
  accepted: 'positive',
  rejected: 'danger',
  expired: 'warning',
};

export function EstimatesModule({
  state,
  initialOpenId,
  openCreate,
  onConsumeCreate,
  onSaveEstimate,
  onDeleteEstimate,
  onConvertToProject,
  onNotify,
}: EstimatesModuleProps) {
  const t = translations[state.language];
  const company = state.companies.find((c) => c.id === state.activeCompanyId) ?? state.companies[0];

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EstimateStatus>('all');
  const [editing, setEditing] = useState<Estimate | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<Estimate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Estimate | null>(null);
  const [catalogPick, setCatalogPick] = useState('');

  React.useEffect(() => {
    if (initialOpenId) {
      const found = state.estimates.find((e) => e.id === initialOpenId);
      if (found) {
        setIsNew(false);
        setEditing(JSON.parse(JSON.stringify(found)));
      }
    }
  }, [initialOpenId]);

  React.useEffect(() => {
    if (openCreate) {
      startCreate();
      onConsumeCreate?.();
    }
  }, [openCreate]);

  const startCreate = () => {
    const number = generateNextNumber(
      company.estimatePrefix,
      state.estimates.map((e) => e.number)
    );
    setIsNew(true);
    setEditing({
      id: `est-${Date.now()}`,
      number,
      clientId: state.clients[0]?.id ?? '',
      title: '',
      description: '',
      issueDate: '2026-12-27',
      validUntil: '2027-01-26',
      status: 'draft',
      items: [
        {
          id: `li-${Date.now()}`,
          kind: 'service',
          description: '',
          unit: 'ud',
          quantity: 1,
          unitPrice: 0,
          discountPct: 0,
          vatRate: company.defaultVat,
        },
      ],
      notes: '',
    });
  };

  const openEditor = (est: Estimate) => {
    setIsNew(false);
    setEditing(JSON.parse(JSON.stringify(est)));
  };

  const summary = useMemo(() => {
    const totalValue = state.estimates.reduce(
      (s, e) => s + calculateDocumentTotals(e.items).total,
      0
    );
    const openDocs = state.estimates.filter((e) => e.status === 'sent' || e.status === 'draft');
    const accepted = state.estimates.filter((e) => e.status === 'accepted');
    const conversion =
      state.estimates.length > 0 ? Math.round((accepted.length / state.estimates.length) * 100) : 0;
    return {
      totalValue,
      openValue: openDocs.reduce((s, e) => s + calculateDocumentTotals(e.items).total, 0),
      openCount: openDocs.length,
      acceptedValue: accepted.reduce((s, e) => s + calculateDocumentTotals(e.items).total, 0),
      conversion,
    };
  }, [state.estimates]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.estimates
      .filter((e) => {
        if (statusFilter !== 'all' && e.status !== statusFilter) return false;
        if (!q) return true;
        const clientName = state.clients.find((c) => c.id === e.clientId)?.name.toLowerCase() ?? '';
        return (
          e.number.toLowerCase().includes(q) ||
          e.title.toLowerCase().includes(q) ||
          clientName.includes(q)
        );
      })
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate));
  }, [state.estimates, state.clients, search, statusFilter]);

  const updateItem = (itemId: string, patch: Partial<LineItem>) => {
    if (!editing) return;
    setEditing({
      ...editing,
      items: editing.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    });
  };

  const addItem = (kind: LineItemKind = 'material') => {
    if (!editing) return;
    setEditing({
      ...editing,
      items: [
        ...editing.items,
        {
          id: `li-${Date.now()}-${editing.items.length}`,
          kind,
          description: '',
          unit: kind === 'labor' ? 'h' : 'ud',
          quantity: 1,
          unitPrice: 0,
          discountPct: 0,
          vatRate: company.defaultVat,
        },
      ],
    });
  };

  const addFromCatalog = (materialId: string) => {
    if (!editing || !materialId) return;
    const mat = state.materials.find((m) => m.id === materialId);
    if (!mat) return;
    setEditing({
      ...editing,
      items: [
        ...editing.items,
        {
          id: `li-${Date.now()}-${editing.items.length}`,
          kind: 'material',
          description: `${mat.name} (${mat.sku})`,
          unit: mat.unit,
          quantity: 1,
          unitPrice: mat.salePrice,
          discountPct: 0,
          vatRate: company.defaultVat,
        },
      ],
    });
    setCatalogPick('');
  };

  const removeItem = (itemId: string) => {
    if (!editing || editing.items.length <= 1) return;
    setEditing({ ...editing, items: editing.items.filter((it) => it.id !== itemId) });
  };

  const handleSave = (overrideStatus?: EstimateStatus) => {
    if (!editing) return;
    if (!editing.title.trim()) {
      onNotify('Introduce un título descriptivo para el presupuesto.');
      return;
    }
    const next: Estimate = overrideStatus ? { ...editing, status: overrideStatus } : editing;
    onSaveEstimate(next, isNew);
    setEditing(next);
    setIsNew(false);
  };

  // Specialized Split-Panel Estimate Workbench
  if (editing) {
    const totals = calculateDocumentTotals(editing.items);
    const client = state.clients.find((c) => c.id === editing.clientId);

    const byKind = {
      material: editing.items
        .filter((i) => i.kind === 'material')
        .reduce((s, i) => s + calculateLineSubtotal(i).net, 0),
      labor: editing.items
        .filter((i) => i.kind === 'labor')
        .reduce((s, i) => s + calculateLineSubtotal(i).net, 0),
      service: editing.items
        .filter((i) => i.kind === 'service')
        .reduce((s, i) => s + calculateLineSubtotal(i).net, 0),
    };

    return (
      <div>
        <button
          type="button"
          onClick={() => setEditing(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280] hover:text-[#17191C] mb-4 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a presupuestos
        </button>

        <PageHeader
          eyebrow={`Editor de presupuestos · ${editing.number}`}
          title={editing.title || (isNew ? 'Nuevo presupuesto' : editing.number)}
          subtitle={`Emitido ${formatDate(editing.issueDate)} · Válido hasta ${formatDate(editing.validUntil)}`}
          actions={
            <>
              <StatusText label={t.estimateStatus[editing.status]} tone={STATUS_TONE[editing.status]} />
              <button type="button" onClick={() => setPreviewDoc(editing)} className={secondaryBtnCls}>
                <Eye className="w-3.5 h-3.5" />
                Vista previa / PDF
              </button>
              <button type="button" onClick={() => handleSave()} className={primaryBtnCls}>
                Guardar presupuesto
              </button>
            </>
          }
        />

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Main Editor */}
          <div className="xl:col-span-8 space-y-5">
            {/* Document & Client Panel */}
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#EEF0F3]">
                <div className="flex items-center gap-3 min-w-0">
                  <InitialsAvatar name={client?.name ?? 'Cliente'} size="md" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#17191C] truncate">
                      {client?.name ?? 'Selecciona un cliente'}
                    </div>
                    {client && (
                      <div className="text-xs text-[#6B7280] truncate">
                        {client.taxId} · {client.city} · {client.email}
                      </div>
                    )}
                  </div>
                </div>
                <select
                  aria-label="Cambiar cliente"
                  className="px-3 py-2 text-xs bg-[#F7F8FA] border border-[#E6E8EC] rounded-lg max-w-[240px]"
                  value={editing.clientId}
                  onChange={(e) => setEditing({ ...editing, clientId: e.target.value })}
                >
                  {state.clients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="sm:col-span-2">
                  <label className={labelCls} htmlFor="est-title">Título del presupuesto *</label>
                  <input
                    id="est-title"
                    className={inputCls}
                    value={editing.title}
                    onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                    placeholder="Ej. Reforma integral baño principal"
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="est-date">Fecha emisión</label>
                  <input
                    id="est-date"
                    type="date"
                    className={inputCls}
                    value={editing.issueDate}
                    onChange={(e) => setEditing({ ...editing, issueDate: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="est-valid">Válido hasta</label>
                  <input
                    id="est-valid"
                    type="date"
                    className={inputCls}
                    value={editing.validUntil}
                    onChange={(e) => setEditing({ ...editing, validUntil: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className={labelCls} htmlFor="est-desc">Descripción / alcance técnico</label>
                  <input
                    id="est-desc"
                    className={inputCls}
                    value={editing.description}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                    placeholder="Breve resumen técnico para la cabecera del documento"
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="est-status">Estado</label>
                  <select
                    id="est-status"
                    className={inputCls}
                    value={editing.status}
                    onChange={(e) => setEditing({ ...editing, status: e.target.value as EstimateStatus })}
                  >
                    {(Object.keys(t.estimateStatus) as EstimateStatus[]).map((st) => (
                      <option key={st} value={st}>{t.estimateStatus[st]}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Line Items Workbench */}
            <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#EEF0F3] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#17191C]">Partidas y mediciones</h2>
                  <p className="text-[11px] text-[#8A9099] mt-0.5">
                    {editing.items.length} línea(s) · Cálculo automático de descuentos e IVA
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <select
                      aria-label="Añadir material del catálogo"
                      value={catalogPick}
                      onChange={(e) => addFromCatalog(e.target.value)}
                      className="pl-3 pr-7 py-1.5 text-xs font-medium bg-[#F7F8FA] border border-[#D5D9E0] rounded-lg text-[#17191C] cursor-pointer max-w-[190px]"
                    >
                      <option value="">+ Del catálogo...</option>
                      {state.materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.sku} — {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button type="button" onClick={() => addItem('labor')} className={secondaryBtnCls}>
                    + Mano obra
                  </button>
                  <button type="button" onClick={() => addItem('service')} className={secondaryBtnCls}>
                    <Plus className="w-3.5 h-3.5" />
                    Partida
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#EEF0F3]">
                {editing.items.map((item, idx) => {
                  const line = calculateLineSubtotal(item);
                  return (
                    <div key={item.id} className="px-5 py-4 hover:bg-[#FAFBFD] space-y-3">
                      <div className="flex items-center gap-2.5">
                        <span className="text-[11px] font-mono tabular-nums text-[#8A9099] w-5 shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <select
                          aria-label="Tipo de partida"
                          className="px-2.5 py-1.5 text-xs bg-[#F7F8FA] border border-[#E6E8EC] rounded-lg text-[#17191C] shrink-0"
                          value={item.kind}
                          onChange={(e) => updateItem(item.id, { kind: e.target.value as LineItemKind })}
                        >
                          <option value="material">Material</option>
                          <option value="labor">Mano obra</option>
                          <option value="service">Servicio</option>
                        </select>
                        <input
                          aria-label="Descripción de partida"
                          className="flex-1 min-w-0 px-3 py-1.5 text-[13px] bg-white border border-[#E6E8EC] rounded-lg text-[#17191C] focus:border-[#17191C] focus:outline-none"
                          value={item.description}
                          onChange={(e) => updateItem(item.id, { description: e.target.value })}
                          placeholder="Describe la partida o concepto..."
                        />
                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          disabled={editing.items.length <= 1}
                          aria-label="Eliminar partida"
                          className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-30 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="pl-7 grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                        <div>
                          <label className="block text-[10px] font-medium text-[#8A9099] mb-1">Unidad</label>
                          <input
                            aria-label="Unidad"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-center"
                            value={item.unit}
                            onChange={(e) => updateItem(item.id, { unit: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#8A9099] mb-1">Cant.</label>
                          <input
                            aria-label="Cantidad"
                            type="number"
                            min="0"
                            step="any"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums"
                            value={item.quantity}
                            onChange={(e) => updateItem(item.id, { quantity: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#8A9099] mb-1">Precio ud.</label>
                          <input
                            aria-label="Precio unitario"
                            type="number"
                            min="0"
                            step="any"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums"
                            value={item.unitPrice}
                            onChange={(e) => updateItem(item.id, { unitPrice: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#8A9099] mb-1">Dto. %</label>
                          <input
                            aria-label="Descuento porcentaje"
                            type="number"
                            min="0"
                            max="100"
                            step="any"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums"
                            value={item.discountPct}
                            onChange={(e) => updateItem(item.id, { discountPct: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#8A9099] mb-1">IVA</label>
                          <select
                            aria-label="Tipo de IVA"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums"
                            value={item.vatRate}
                            onChange={(e) => updateItem(item.id, { vatRate: parseFloat(e.target.value) })}
                          >
                            <option value={21}>21%</option>
                            <option value={10}>10%</option>
                            <option value={4}>4%</option>
                            <option value={0}>0%</option>
                          </select>
                        </div>
                        <div className="text-right pb-1.5">
                          <div className="text-[10px] font-medium text-[#8A9099]">Importe neto</div>
                          <div className="text-[13px] font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                            {formatCurrency(line.net)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Notes */}
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6">
              <label className={labelCls} htmlFor="est-notes">Condiciones comerciales y observaciones</label>
              <textarea
                id="est-notes"
                rows={3}
                className={inputCls}
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                placeholder="Plazo de ejecución, hitos de pago, validez y exclusiones..."
              />
            </div>
          </div>

          {/* Right Sticky Economic Summary Panel */}
          <aside className="xl:col-span-4 xl:sticky xl:top-20 space-y-4">
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6 space-y-5">
              <div>
                <div className="text-[11px] font-medium text-[#8A9099]">Total presupuesto (IVA inc.)</div>
                <div className="mt-1.5 text-[32px] font-semibold tracking-[-0.03em] text-[#17191C] font-mono tabular-nums leading-none">
                  {formatCurrency(totals.total)}
                </div>
              </div>

              {/* Composition breakdown */}
              <div className="pt-4 border-t border-[#EEF0F3] space-y-2 text-xs">
                <div className="text-[11px] font-medium text-[#8A9099] mb-1">Desglose por tipo</div>
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[#5B626E]">
                    <Package className="w-3.5 h-3.5 text-[#8A9099]" /> Materiales
                  </span>
                  <span className="font-mono tabular-nums">{formatCurrency(byKind.material)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5B626E]">Mano de obra</span>
                  <span className="font-mono tabular-nums">{formatCurrency(byKind.labor)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5B626E]">Servicios / subcontratas</span>
                  <span className="font-mono tabular-nums">{formatCurrency(byKind.service)}</span>
                </div>
              </div>

              {/* Totals math */}
              <div className="pt-4 border-t border-[#EEF0F3] space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Subtotal bruto</span>
                  <span className="font-mono tabular-nums">{formatCurrency(totals.subtotalBeforeDiscount)}</span>
                </div>
                {totals.totalDiscount > 0 && (
                  <div className="flex justify-between text-[#B45309]">
                    <span>Descuentos aplicados</span>
                    <span className="font-mono tabular-nums">-{formatCurrency(totals.totalDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-medium text-[#17191C]">
                  <span>Base imponible</span>
                  <span className="font-mono tabular-nums">{formatCurrency(totals.taxableBase)}</span>
                </div>
                {totals.vatBreakdown.map((v) => (
                  <div key={v.rate} className="flex justify-between text-[#6B7280]">
                    <span>IVA {v.rate}%</span>
                    <span className="font-mono tabular-nums">{formatCurrency(v.vat)}</span>
                  </div>
                ))}
              </div>

              {/* Workflow actions */}
              <div className="pt-4 border-t border-[#EEF0F3] space-y-2">
                {editing.status === 'draft' && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSave('sent');
                      onNotify(`Envío simulado a ${client?.email ?? 'cliente'}.`);
                    }}
                    className={`w-full ${primaryBtnCls}`}
                  >
                    <Send className="w-3.5 h-3.5 text-[#F28C28]" />
                    Simular envío al cliente
                  </button>
                )}
                {editing.status === 'sent' && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSave('accepted');
                      onNotify(`Presupuesto ${editing.number} marcado como aceptado.`);
                    }}
                    className={`w-full ${primaryBtnCls}`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E]" />
                    Marcar como aceptado
                  </button>
                )}
                {editing.status === 'accepted' && !editing.convertedProjectId && (
                  <button
                    type="button"
                    onClick={() => {
                      onSaveEstimate(editing, isNew);
                      onConvertToProject(editing);
                      setEditing(null);
                    }}
                    className={`w-full ${accentBtnCls}`}
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    Convertir en proyecto
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewDoc(editing)}
                  className={`w-full ${secondaryBtnCls}`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Previsualizar / Exportar PDF
                </button>
              </div>
            </div>
          </aside>
        </div>

        <DocumentPreviewModal
          open={!!previewDoc}
          onClose={() => setPreviewDoc(null)}
          company={company}
          client={client}
          type="estimate"
          doc={previewDoc}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Área comercial"
        title="Presupuestos"
        subtitle="Prepara ofertas claras con cálculo automático de partidas, descuentos e IVA."
        actions={
          <button type="button" onClick={startCreate} className={accentBtnCls}>
            <Plus className="w-3.5 h-3.5" />
            Nuevo presupuesto
          </button>
        }
      />

      <MetricStrip
        items={[
          { label: 'Volumen total ofertado', value: formatCompactCurrency(summary.totalValue), hint: `${state.estimates.length} documentos` },
          { label: 'Pendientes de decisión', value: formatCompactCurrency(summary.openValue), hint: `${summary.openCount} abiertos` },
          { label: 'Presupuestos aceptados', value: formatCompactCurrency(summary.acceptedValue), tone: 'positive' },
          { label: 'Tasa de conversión', value: `${summary.conversion}%`, hint: 'Aceptados sobre total' },
        ]}
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar número, título o cliente..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-lg focus:outline-none focus:border-[#17191C]"
          />
        </div>
        <SegmentedFilter
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'Todos', count: state.estimates.length },
            ...(Object.keys(t.estimateStatus) as EstimateStatus[]).map((st) => ({
              value: st,
              label: t.estimateStatus[st],
              count: state.estimates.filter((e) => e.status === st).length,
            })),
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No hay presupuestos"
          description="Crea tu primer presupuesto dinámico con partidas e impuestos automáticos."
          actionLabel="Nuevo presupuesto"
          onAction={startCreate}
        />
      ) : (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EEF0F3] bg-[#FAFAFB] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-5 py-3">Número</th>
                  <th className="px-4 py-3">Concepto / Cliente</th>
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3">Válido hasta</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-5 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F2F5] text-xs">
                {filtered.map((est) => {
                  const client = state.clients.find((c) => c.id === est.clientId);
                  const total = calculateDocumentTotals(est.items).total;
                  return (
                    <tr key={est.id} className="hover:bg-[#F7F8FA] group">
                      <td className="px-5 py-3.5 font-mono tabular-nums font-medium text-[#17191C] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditor(est)}
                          className="hover:text-[#F28C28] cursor-pointer"
                        >
                          {est.number}
                        </button>
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => openEditor(est)}
                          className="font-medium text-[#17191C] hover:text-[#F28C28] text-left cursor-pointer"
                        >
                          {est.title}
                        </button>
                        <div className="text-[11px] text-[#8A9099] mt-0.5">{client?.name ?? 'Cliente'}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                        {formatDate(est.issueDate)}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                        {formatDate(est.validUntil)}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <StatusText label={t.estimateStatus[est.status]} tone={STATUS_TONE[est.status]} />
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        {formatCurrency(total)}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(est)}
                            aria-label={`Previsualizar ${est.number}`}
                            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {est.status === 'accepted' && !est.convertedProjectId && (
                            <button
                              type="button"
                              onClick={() => onConvertToProject(est)}
                              title="Convertir en proyecto"
                              aria-label={`Convertir ${est.number} en proyecto`}
                              className="p-1.5 rounded-md text-[#F28C28] hover:bg-[#FFF5EB] cursor-pointer"
                            >
                              <FolderPlus className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(est)}
                            aria-label={`Eliminar ${est.number}`}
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

      <DocumentPreviewModal
        open={!!previewDoc}
        onClose={() => setPreviewDoc(null)}
        company={company}
        client={state.clients.find((c) => c.id === previewDoc?.clientId)}
        type="estimate"
        doc={previewDoc}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar presupuesto"
        message={`¿Seguro que deseas eliminar el presupuesto ${deleteTarget?.number}?`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) onDeleteEstimate(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
