import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Eye,
  Trash2,
  Banknote,
  ArrowLeft,
  Info,
  CreditCard,
} from 'lucide-react';
import type {
  ForgeWorkspaceState,
  Invoice,
  InvoiceStatus,
  LineItem,
  PaymentRecord,
} from '../../types/forge';
import { translations } from '../../i18n/translations';
import {
  calculateDocumentTotals,
  calculateInvoiceBalance,
  calculateInvoicePaidAmount,
  calculateLineSubtotal,
  deriveInvoiceStatus,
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
  Modal,
  PageHeader,
  primaryBtnCls,
  ProgressRail,
  secondaryBtnCls,
  SegmentedFilter,
  StatusText,
} from '../ui/ForgePrimitives';
import { DocumentPreviewModal } from './DocumentPreviewModal';

interface InvoicesModuleProps {
  state: ForgeWorkspaceState;
  initialOpenId?: string | null;
  openCreate?: boolean;
  onConsumeCreate?: () => void;
  onSaveInvoice: (invoice: Invoice, isNew: boolean) => void;
  onDeleteInvoice: (invoiceId: string) => void;
  onRegisterPayment: (invoiceId: string, payment: PaymentRecord) => void;
}

const STATUS_TONE: Record<InvoiceStatus, 'neutral' | 'accent' | 'positive' | 'danger' | 'warning'> = {
  draft: 'neutral',
  issued: 'accent',
  partially_paid: 'warning',
  paid: 'positive',
  overdue: 'danger',
};

export function InvoicesModule({
  state,
  initialOpenId,
  openCreate,
  onConsumeCreate,
  onSaveInvoice,
  onDeleteInvoice,
  onRegisterPayment,
}: InvoicesModuleProps) {
  const t = translations[state.language];
  const company = state.companies.find((c) => c.id === state.activeCompanyId) ?? state.companies[0];

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [editing, setEditing] = useState<Invoice | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<Invoice | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<Invoice | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentRecord['method']>('Transferencia');
  const [paymentRef, setPaymentRef] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);

  React.useEffect(() => {
    if (initialOpenId) {
      const found = state.invoices.find((i) => i.id === initialOpenId);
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
      company.invoicePrefix,
      state.invoices.map((i) => i.number)
    );
    setIsNew(true);
    setEditing({
      id: `inv-${Date.now()}`,
      number,
      clientId: state.clients[0]?.id ?? '',
      issueDate: '2026-12-27',
      dueDate: '2027-01-26',
      status: 'draft',
      items: [
        {
          id: `ii-${Date.now()}`,
          kind: 'service',
          description: '',
          unit: 'ud',
          quantity: 1,
          unitPrice: 0,
          discountPct: 0,
          vatRate: company.defaultVat,
        },
      ],
      payments: [],
      notes: '',
    });
  };

  const openEditor = (inv: Invoice) => {
    setIsNew(false);
    setEditing(JSON.parse(JSON.stringify(inv)));
  };

  const openPaymentModal = (inv: Invoice) => {
    setPaymentTarget(inv);
    setPaymentAmount(String(calculateInvoiceBalance(inv)));
    setPaymentMethod('Transferencia');
    setPaymentRef(`TR-${Math.floor(100000 + Math.random() * 899999)}`);
  };

  const enrichedInvoices = useMemo(
    () =>
      state.invoices.map((inv) => ({
        invoice: inv,
        status: deriveInvoiceStatus(inv),
        total: calculateDocumentTotals(inv.items).total,
        paid: calculateInvoicePaidAmount(inv),
        balance: calculateInvoiceBalance(inv),
      })),
    [state.invoices]
  );

  const metrics = useMemo(() => {
    let billed = 0;
    let collected = 0;
    let pending = 0;
    let overdue = 0;
    let overdueCount = 0;
    for (const r of enrichedInvoices) {
      if (r.status !== 'draft') {
        billed += r.total;
        collected += r.paid;
        pending += r.balance;
        if (r.status === 'overdue') {
          overdue += r.balance;
          overdueCount += 1;
        }
      }
    }
    return { billed, collected, pending, overdue, overdueCount };
  }, [enrichedInvoices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedInvoices
      .filter((row) => {
        if (statusFilter !== 'all' && row.status !== statusFilter) return false;
        if (!q) return true;
        const client = state.clients.find((c) => c.id === row.invoice.clientId)?.name.toLowerCase() ?? '';
        return row.invoice.number.toLowerCase().includes(q) || client.includes(q);
      })
      .sort((a, b) => b.invoice.issueDate.localeCompare(a.invoice.issueDate));
  }, [enrichedInvoices, state.clients, search, statusFilter]);

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    const amount = parseFloat(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    onRegisterPayment(paymentTarget.id, {
      id: `pay-${Date.now()}`,
      date: '2026-12-27',
      amount,
      method: paymentMethod,
      reference: paymentRef || 'Pago registrado',
    });
    if (editing && editing.id === paymentTarget.id) {
      setEditing({
        ...editing,
        payments: [
          ...editing.payments,
          {
            id: `pay-${Date.now()}`,
            date: '2026-12-27',
            amount,
            method: paymentMethod,
            reference: paymentRef || 'Pago registrado',
          },
        ],
      });
    }
    setPaymentTarget(null);
  };

  const updateItem = (itemId: string, patch: Partial<LineItem>) => {
    if (!editing) return;
    setEditing({
      ...editing,
      items: editing.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    });
  };

  // Invoice Split-Panel Editor View
  if (editing) {
    const totals = calculateDocumentTotals(editing.items);
    const currentStatus = deriveInvoiceStatus(editing);
    const paid = calculateInvoicePaidAmount(editing);
    const balance = Math.max(0, totals.total - paid);
    const paidPct = totals.total > 0 ? Math.min(100, Math.round((paid / totals.total) * 100)) : 0;
    const selectedClient = state.clients.find((c) => c.id === editing.clientId);

    return (
      <div>
        <button
          type="button"
          onClick={() => setEditing(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280] hover:text-[#17191C] mb-4 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a facturas
        </button>

        <PageHeader
          eyebrow={isNew ? 'Borrador de factura' : 'Detalle de factura'}
          title={isNew ? editing.number : `${editing.number}`}
          subtitle={`${selectedClient?.name ?? 'Cliente'} · ${t.invoiceStatus[currentStatus]}`}
          actions={
            <>
              <button type="button" onClick={() => setPreviewDoc(editing)} className={secondaryBtnCls}>
                <Eye className="w-3.5 h-3.5" />
                Vista previa / PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveInvoice(editing, isNew);
                  setIsNew(false);
                }}
                className={primaryBtnCls}
              >
                Guardar factura
              </button>
            </>
          }
        />

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Main Workspace */}
          <div className="xl:col-span-8 space-y-5">
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
              {selectedClient && (
                <div className="flex items-center gap-3 pb-5 mb-5 border-b border-[#EEF0F3]">
                  <InitialsAvatar name={selectedClient.name} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#17191C] truncate">
                      {selectedClient.name}
                    </div>
                    <div className="text-xs text-[#6B7280] truncate">
                      {selectedClient.taxId} · {selectedClient.city} · {selectedClient.email}
                    </div>
                  </div>
                  <StatusText label={t.invoiceStatus[currentStatus]} tone={STATUS_TONE[currentStatus]} />
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="md:col-span-2">
                  <label className={labelCls} htmlFor="inv-client">Cliente</label>
                  <select
                    id="inv-client"
                    className={inputCls}
                    value={editing.clientId}
                    onChange={(e) => setEditing({ ...editing, clientId: e.target.value })}
                  >
                    {state.clients.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor="inv-issue">Fecha emisión</label>
                  <input
                    id="inv-issue"
                    type="date"
                    className={inputCls}
                    value={editing.issueDate}
                    onChange={(e) => setEditing({ ...editing, issueDate: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="inv-due">Vencimiento</label>
                  <input
                    id="inv-due"
                    type="date"
                    className={inputCls}
                    value={editing.dueDate}
                    onChange={(e) => setEditing({ ...editing, dueDate: e.target.value })}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls} htmlFor="inv-prj">Proyecto asociado (opcional)</label>
                  <select
                    id="inv-prj"
                    className={inputCls}
                    value={editing.projectId ?? ''}
                    onChange={(e) => setEditing({ ...editing, projectId: e.target.value || undefined })}
                  >
                    <option value="">Sin proyecto vinculado</option>
                    {state.projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls} htmlFor="inv-notes">Notas / forma de pago</label>
                  <input
                    id="inv-notes"
                    className={inputCls}
                    value={editing.notes}
                    placeholder="Transferencia 30 días, hitos, etc."
                    onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-[#EEF0F3] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#17191C]">Conceptos facturados</h2>
                  <p className="text-[11px] text-[#8A9099] mt-0.5">
                    {editing.items.length} línea{editing.items.length === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      items: [
                        ...editing.items,
                        {
                          id: `ii-${Date.now()}`,
                          kind: 'service',
                          description: '',
                          unit: 'ud',
                          quantity: 1,
                          unitPrice: 0,
                          discountPct: 0,
                          vatRate: company.defaultVat,
                        },
                      ],
                    })
                  }
                  className={secondaryBtnCls}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Añadir concepto
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[660px]">
                  <thead>
                    <tr className="bg-[#F7F8FA] border-b border-[#EEF0F3] text-[11px] font-medium text-[#6B7280]">
                      <th className="px-4 py-2.5">Concepto</th>
                      <th className="px-3 py-2.5 w-20 text-right">Cant.</th>
                      <th className="px-3 py-2.5 w-28 text-right">Precio ud.</th>
                      <th className="px-3 py-2.5 w-22 text-right">IVA</th>
                      <th className="px-4 py-2.5 w-28 text-right">Importe</th>
                      <th className="px-2 py-2.5 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F3]">
                    {editing.items.map((item) => (
                      <tr key={item.id} className="hover:bg-[#FAFBFD]">
                        <td className="px-3 py-2.5">
                          <input
                            aria-label="Descripción concepto"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg focus:outline-none focus:border-[#17191C]"
                            value={item.description}
                            placeholder="Descripción de la partida o servicio"
                            onChange={(e) => updateItem(item.id, { description: e.target.value })}
                          />
                        </td>
                        <td className="px-2 py-2.5">
                          <input
                            aria-label="Cantidad"
                            type="number"
                            min="0"
                            step="any"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums focus:outline-none focus:border-[#17191C]"
                            value={item.quantity}
                            onChange={(e) => updateItem(item.id, { quantity: parseFloat(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="px-2 py-2.5">
                          <input
                            aria-label="Precio unitario"
                            type="number"
                            min="0"
                            step="any"
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums focus:outline-none focus:border-[#17191C]"
                            value={item.unitPrice}
                            onChange={(e) => updateItem(item.id, { unitPrice: parseFloat(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="px-2 py-2.5">
                          <select
                            aria-label="IVA"
                            className="w-full px-1.5 py-1.5 text-xs bg-white border border-[#E6E8EC] rounded-lg text-right font-mono tabular-nums focus:outline-none focus:border-[#17191C]"
                            value={item.vatRate}
                            onChange={(e) => updateItem(item.id, { vatRate: parseFloat(e.target.value) })}
                          >
                            <option value={21}>21%</option>
                            <option value={10}>10%</option>
                            <option value={4}>4%</option>
                            <option value={0}>0%</option>
                          </select>
                        </td>
                        <td className="px-4 py-2.5 text-right text-xs font-mono tabular-nums font-medium text-[#17191C] whitespace-nowrap">
                          {formatCurrency(calculateLineSubtotal(item).net)}
                        </td>
                        <td className="px-2 py-2.5 text-center">
                          <button
                            type="button"
                            disabled={editing.items.length <= 1}
                            onClick={() =>
                              setEditing({
                                ...editing,
                                items: editing.items.filter((it) => it.id !== item.id),
                              })
                            }
                            aria-label="Eliminar concepto"
                            className="p-1 text-[#9CA3AF] hover:text-[#B91C1C] disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#17191C]">Historial de cobros</h3>
                <span className="text-[11px] font-mono tabular-nums text-[#8A9099]">
                  {editing.payments.length} registro{editing.payments.length === 1 ? '' : 's'}
                </span>
              </div>
              {editing.payments.length === 0 ? (
                <p className="text-xs text-[#8A9099] py-2">
                  Todavía no se han registrado pagos en esta factura.
                </p>
              ) : (
                <ul className="divide-y divide-[#EEF0F3]">
                  {editing.payments.map((p) => (
                    <li key={p.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        <CreditCard className="w-3.5 h-3.5 text-[#8A9099] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-[#17191C] truncate">
                            {p.method} · {p.reference}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[#8A9099]">
                            {formatDate(p.date)}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#15803D] whitespace-nowrap">
                        +{formatCurrency(p.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Sticky Economic Summary */}
          <div className="xl:col-span-4 xl:sticky xl:top-20 space-y-4">
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#17191C]">Resumen de factura</h2>
                <StatusText label={t.invoiceStatus[currentStatus]} tone={STATUS_TONE[currentStatus]} />
              </div>

              <div className="pt-1">
                <div className="text-[11px] text-[#8A9099]">Total factura</div>
                <div className="text-[28px] font-semibold tracking-tight font-mono tabular-nums text-[#17191C] mt-0.5">
                  {formatCurrency(totals.total)}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] text-[#6B7280]">
                  <span>Cobrado ({paidPct}%)</span>
                  <span className="font-mono tabular-nums text-[#15803D] font-medium">
                    {formatCurrency(paid)}
                  </span>
                </div>
                <ProgressRail value={paidPct} tone={paidPct >= 100 ? 'positive' : 'accent'} />
              </div>

              <div className="pt-3 border-t border-[#EEF0F3] space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Base imponible</span>
                  <span className="font-mono tabular-nums text-[#17191C]">
                    {formatCurrency(totals.taxableBase)}
                  </span>
                </div>
                {totals.vatBreakdown.map((v) => (
                  <div key={v.rate} className="flex justify-between text-[#6B7280]">
                    <span>IVA {v.rate}%</span>
                    <span className="font-mono tabular-nums">{formatCurrency(v.vat)}</span>
                  </div>
                ))}
                <div className="pt-2 border-t border-[#EEF0F3] flex justify-between font-semibold text-[#17191C]">
                  <span>Saldo pendiente</span>
                  <span className={`font-mono tabular-nums ${balance > 0 ? 'text-[#B45309]' : 'text-[#15803D]'}`}>
                    {formatCurrency(balance)}
                  </span>
                </div>
              </div>

              <div className="pt-2 space-y-2">
                {currentStatus === 'draft' && (
                  <button
                    type="button"
                    onClick={() => {
                      const issued = { ...editing, status: 'issued' as const };
                      onSaveInvoice(issued, isNew);
                      setEditing(issued);
                      setIsNew(false);
                    }}
                    className={`${accentBtnCls} w-full`}
                  >
                    Emitir factura
                  </button>
                )}
                {!isNew && balance > 0 && currentStatus !== 'draft' && (
                  <button
                    type="button"
                    onClick={() => openPaymentModal(editing)}
                    className={`${accentBtnCls} w-full`}
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    Registrar pago
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewDoc(editing)}
                  className={`${secondaryBtnCls} w-full`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Previsualizar / PDF
                </button>
              </div>
            </div>

            <div className="px-4 py-3 bg-[#F7F8FA] border border-[#E6E8EC] rounded-xl text-[11px] text-[#6B7280] leading-relaxed">
              IBAN de abono: <span className="font-mono tabular-nums text-[#17191C]">{company.iban}</span>
            </div>
          </div>
        </div>

        <DocumentPreviewModal
          open={!!previewDoc}
          onClose={() => setPreviewDoc(null)}
          company={company}
          client={state.clients.find((c) => c.id === previewDoc?.clientId)}
          type="invoice"
          doc={previewDoc}
        />

        <Modal
          open={!!paymentTarget}
          onClose={() => setPaymentTarget(null)}
          title={`Registrar pago — ${paymentTarget?.number ?? ''}`}
          maxWidth="max-w-md"
          footer={
            <>
              <button type="button" onClick={() => setPaymentTarget(null)} className={secondaryBtnCls}>
                Cancelar
              </button>
              <button type="submit" form="pay-form-editor" className={primaryBtnCls}>
                Confirmar cobro
              </button>
            </>
          }
        >
          <form id="pay-form-editor" onSubmit={handlePaymentSubmit} className="space-y-4">
            <div>
              <label className={labelCls} htmlFor="pay-amount-ed">Importe cobrado (EUR)</label>
              <input
                id="pay-amount-ed"
                type="number"
                min="0.01"
                step="0.01"
                required
                className={`${inputCls} font-mono tabular-nums`}
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="pay-method-ed">Método de pago</label>
              <select
                id="pay-method-ed"
                className={inputCls}
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentRecord['method'])}
              >
                <option value="Transferencia">Transferencia</option>
                <option value="Tarjeta">Tarjeta</option>
                <option value="Domiciliación">Domiciliación</option>
                <option value="Efectivo">Efectivo</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="pay-ref-ed">Referencia</label>
              <input
                id="pay-ref-ed"
                className={inputCls}
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
              />
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Facturación y cobros"
        title="Facturas"
        subtitle="Control de emisión, vencimientos y conciliación de pagos de clientes"
        actions={
          <button type="button" onClick={startCreate} className={primaryBtnCls}>
            <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
            Nueva factura
          </button>
        }
      />

      <MetricStrip
        className="mb-5"
        items={[
          {
            label: 'Total facturado',
            value: formatCurrency(metrics.billed),
            hint: `${enrichedInvoices.filter((r) => r.status !== 'draft').length} emitidas`,
          },
          {
            label: 'Total cobrado',
            value: formatCurrency(metrics.collected),
            tone: 'positive',
            hint: metrics.billed > 0 ? `${Math.round((metrics.collected / metrics.billed) * 100)}% cobrado` : '0%',
          },
          {
            label: 'Pendiente de cobro',
            value: formatCurrency(metrics.pending),
            tone: metrics.pending > 0 ? 'warning' : 'default',
            hint: `${enrichedInvoices.filter((r) => r.status !== 'draft' && r.balance > 0).length} abiertas`,
          },
          {
            label: 'Importe vencido',
            value: formatCurrency(metrics.overdue),
            tone: metrics.overdue > 0 ? 'danger' : 'default',
            hint: metrics.overdueCount > 0 ? `${metrics.overdueCount} vencida${metrics.overdueCount === 1 ? '' : 's'}` : 'Sin vencimientos',
          },
        ]}
      />

      {/* Explicit non-VeriFactu demo disclaimer */}
      <div className="mb-4 px-4 py-2.5 bg-[#F7F8FA] border border-[#E6E8EC] rounded-xl flex items-center gap-2.5 text-xs text-[#6B7280]">
        <Info className="w-3.5 h-3.5 text-[#8A9099] shrink-0" />
        <span>
          Entorno de demostración: no constituye facturación legalmente homologada ni compatible con VeriFactu sin validación fiscal previa.
        </span>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar número o cliente..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-lg focus:outline-none focus:border-[#17191C]"
          />
        </div>
        <SegmentedFilter
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'Todas', count: enrichedInvoices.length },
            ...(Object.keys(t.invoiceStatus) as InvoiceStatus[]).map((st) => ({
              value: st,
              label: t.invoiceStatus[st],
              count: enrichedInvoices.filter((r) => r.status === st).length,
            })),
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No hay facturas"
          description="Ajusta el filtro o crea un nuevo borrador de factura."
          actionLabel="Nueva factura"
          onAction={startCreate}
        />
      ) : (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EEF0F3] bg-[#F7F8FA] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-4 py-3">Número</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Emisión</th>
                  <th className="px-4 py-3">Vencimiento</th>
                  <th className="px-4 py-3 text-right">Importe</th>
                  <th className="px-4 py-3 w-40">Cobro</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F3] text-xs">
                {filtered.map(({ invoice, status, total, paid, balance }) => {
                  const client = state.clients.find((c) => c.id === invoice.clientId);
                  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
                  return (
                    <tr key={invoice.id} className="hover:bg-[#FAFBFD]">
                      <td className="px-4 py-3.5 font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditor(invoice)}
                          className="hover:text-[#F28C28] cursor-pointer"
                        >
                          {invoice.number}
                        </button>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <InitialsAvatar name={client?.name ?? 'CL'} size="sm" />
                          <span className="text-[#17191C] font-medium truncate max-w-[200px]">
                            {client?.name ?? 'Cliente'}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                        {formatDate(invoice.issueDate)}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                        {formatDate(invoice.dueDate)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        {formatCurrency(total)}
                      </td>
                      <td className="px-4 py-3.5">
                        {status === 'draft' ? (
                          <span className="text-[11px] text-[#8A9099]">—</span>
                        ) : (
                          <div className="space-y-1 min-w-[120px]">
                            <div className="flex justify-between text-[11px] font-mono tabular-nums">
                              <span className={balance > 0 ? 'text-[#6B7280]' : 'text-[#15803D]'}>
                                {balance > 0 ? `-${formatCurrency(balance)}` : 'Saldada'}
                              </span>
                              <span className="text-[#8A9099]">{pct}%</span>
                            </div>
                            <ProgressRail
                              value={pct}
                              tone={status === 'overdue' ? 'danger' : pct >= 100 ? 'positive' : 'accent'}
                            />
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <StatusText label={t.invoiceStatus[status]} tone={STATUS_TONE[status]} />
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {status !== 'draft' && balance > 0 && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(invoice)}
                              title="Registrar pago"
                              aria-label={`Registrar pago en ${invoice.number}`}
                              className="p-1.5 rounded-lg text-[#15803D] hover:bg-[#F0FDF4] cursor-pointer"
                            >
                              <Banknote className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(invoice)}
                            aria-label={`Previsualizar ${invoice.number}`}
                            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(invoice)}
                            aria-label={`Eliminar ${invoice.number}`}
                            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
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

      {/* Payment Modal */}
      <Modal
        open={!!paymentTarget}
        onClose={() => setPaymentTarget(null)}
        title={`Registrar pago — ${paymentTarget?.number ?? ''}`}
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setPaymentTarget(null)} className={secondaryBtnCls}>
              Cancelar
            </button>
            <button type="submit" form="pay-form" className={primaryBtnCls}>
              Confirmar cobro
            </button>
          </>
        }
      >
        <form id="pay-form" onSubmit={handlePaymentSubmit} className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="pay-amount">Importe cobrado (EUR)</label>
            <input
              id="pay-amount"
              type="number"
              min="0.01"
              step="0.01"
              required
              className={`${inputCls} font-mono tabular-nums`}
              value={paymentAmount}
              onChange={(e) => setPaymentAmount(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="pay-method">Método de pago</label>
            <select
              id="pay-method"
              className={inputCls}
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentRecord['method'])}
            >
              <option value="Transferencia">Transferencia</option>
              <option value="Tarjeta">Tarjeta</option>
              <option value="Domiciliación">Domiciliación</option>
              <option value="Efectivo">Efectivo</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="pay-ref">Referencia</label>
            <input
              id="pay-ref"
              className={inputCls}
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
            />
          </div>
        </form>
      </Modal>

      <DocumentPreviewModal
        open={!!previewDoc}
        onClose={() => setPreviewDoc(null)}
        company={company}
        client={state.clients.find((c) => c.id === previewDoc?.clientId)}
        type="invoice"
        doc={previewDoc}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar factura"
        message={`¿Seguro que deseas eliminar la factura ${deleteTarget?.number}?`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) onDeleteInvoice(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
