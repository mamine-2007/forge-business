import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type {
  ForgeWorkspaceState,
  MaterialCategory,
  PurchaseOrder,
  PurchaseStatus,
  Supplier,
} from '../../types/forge';
import {
  calculatePurchaseTotal,
  formatCurrency,
  formatDate,
  generateNextNumber,
} from '../../utils/calculations';
import {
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

interface PurchasesModuleProps {
  state: ForgeWorkspaceState;
  onSaveSupplier: (supplier: Supplier) => void;
  onSavePurchase: (po: PurchaseOrder) => void;
  onUpdatePurchaseStatus: (poId: string, status: PurchaseStatus) => void;
}

const PO_TONE: Record<PurchaseStatus, 'neutral' | 'accent' | 'positive' | 'warning'> = {
  borrador: 'neutral',
  pedido: 'warning',
  recibido: 'accent',
  facturado: 'positive',
};

export function PurchasesModule({
  state,
  onSaveSupplier,
  onSavePurchase,
  onUpdatePurchaseStatus,
}: PurchasesModuleProps) {
  const [view, setView] = useState<'orders' | 'suppliers'>('orders');
  const [supOpen, setSupOpen] = useState(false);
  const [poOpen, setPoOpen] = useState(false);

  const [supForm, setSupForm] = useState({
    name: '',
    taxId: '',
    category: 'Eléctrico' as MaterialCategory,
    contactName: '',
    phone: '',
    email: '',
    city: 'Madrid',
    paymentTerms: '30 días',
  });

  const [poForm, setPoForm] = useState({
    supplierId: state.suppliers[0]?.id ?? '',
    projectId: '',
    description: '',
    quantity: '1',
    unitCost: '0',
    invoiceRef: '',
  });

  const metrics = useMemo(() => {
    const total = state.purchases.reduce((sum, p) => sum + calculatePurchaseTotal(p), 0);
    const pendingReceive = state.purchases.filter((p) => p.status === 'pedido').length;
    const invoiced = state.purchases.filter((p) => p.status === 'facturado').length;
    return { total, pendingReceive, invoiced };
  }, [state.purchases]);

  const handleCreateSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supForm.name.trim()) return;
    onSaveSupplier({
      id: `sup-${Date.now()}`,
      ...supForm,
      notes: '',
    });
    setSupOpen(false);
    setSupForm({
      name: '',
      taxId: '',
      category: 'Eléctrico',
      contactName: '',
      phone: '',
      email: '',
      city: 'Madrid',
      paymentTerms: '30 días',
    });
  };

  const handleCreatePO = (e: React.FormEvent) => {
    e.preventDefault();
    if (!poForm.description.trim()) return;
    const number = generateNextNumber(
      'PC',
      state.purchases.map((p) => p.number)
    );
    onSavePurchase({
      id: `po-${Date.now()}`,
      number,
      supplierId: poForm.supplierId,
      projectId: poForm.projectId || undefined,
      date: '2026-12-27',
      invoiceRef: poForm.invoiceRef || undefined,
      status: poForm.invoiceRef ? 'facturado' : 'pedido',
      items: [
        {
          id: `poi-${Date.now()}`,
          description: poForm.description.trim(),
          quantity: parseFloat(poForm.quantity) || 1,
          unitCost: parseFloat(poForm.unitCost) || 0,
        },
      ],
      notes: '',
    });
    setPoOpen(false);
    setPoForm({ ...poForm, description: '', quantity: '1', unitCost: '0', invoiceRef: '' });
  };

  return (
    <div>
      <PageHeader
        eyebrow="Aprovisionamiento"
        title="Compras y proveedores"
        subtitle="Gestión de pedidos a almacenes, recepción de material y control de facturas de compra"
        actions={
          <>
            <button type="button" onClick={() => setSupOpen(true)} className={secondaryBtnCls}>
              Nuevo proveedor
            </button>
            <button type="button" onClick={() => setPoOpen(true)} className={primaryBtnCls}>
              <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
              Registrar compra
            </button>
          </>
        }
      />

      <MetricStrip
        className="mb-5"
        items={[
          {
            label: 'Volumen de compras',
            value: formatCurrency(metrics.total),
            hint: `${state.purchases.length} pedidos`,
          },
          {
            label: 'Pedidos en tránsito',
            value: String(metrics.pendingReceive),
            tone: metrics.pendingReceive > 0 ? 'warning' : 'positive',
            hint: 'Pendientes de recepción',
          },
          {
            label: 'Facturados',
            value: String(metrics.invoiced),
            tone: 'positive',
            hint: 'Con referencia fiscal',
          },
          {
            label: 'Proveedores activos',
            value: String(state.suppliers.length),
            hint: 'Acuerdos vigentes',
          },
        ]}
      />

      <div className="mb-4">
        <SegmentedFilter
          value={view}
          onChange={setView}
          options={[
            { value: 'orders', label: 'Pedidos y facturas', count: state.purchases.length },
            { value: 'suppliers', label: 'Proveedores', count: state.suppliers.length },
          ]}
        />
      </div>

      {view === 'orders' ? (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EEF0F3] bg-[#F7F8FA] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-4 py-3">Pedido</th>
                  <th className="px-4 py-3">Proveedor</th>
                  <th className="px-4 py-3">Proyecto</th>
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3">Ref. factura</th>
                  <th className="px-4 py-3 text-right">Importe</th>
                  <th className="px-4 py-3">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F3] text-xs">
                {state.purchases.map((po) => {
                  const sup = state.suppliers.find((s) => s.id === po.supplierId);
                  const prj = state.projects.find((p) => p.id === po.projectId);
                  return (
                    <tr key={po.id} className="hover:bg-[#FAFBFD]">
                      <td className="px-4 py-3.5 font-mono tabular-nums font-semibold text-[#17191C]">
                        {po.number}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <InitialsAvatar name={sup?.name ?? 'PR'} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium text-[#17191C] truncate">{sup?.name ?? 'Proveedor'}</div>
                            <div className="text-[11px] text-[#8A9099] truncate max-w-[240px]">
                              {po.items.map((i) => i.description).join(', ')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-[#6B7280] font-mono tabular-nums whitespace-nowrap">
                        {prj?.code ?? 'Stock general'}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                        {formatDate(po.date)}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280]">
                        {po.invoiceRef ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        {formatCurrency(calculatePurchaseTotal(po))}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <StatusText label={po.status} tone={PO_TONE[po.status]} />
                          <select
                            aria-label={`Estado pedido ${po.number}`}
                            className="text-[11px] border border-[#E6E8EC] rounded-md px-1.5 py-0.5 bg-white text-[#4B5563] focus:outline-none focus:border-[#17191C]"
                            value={po.status}
                            onChange={(e) =>
                              onUpdatePurchaseStatus(po.id, e.target.value as PurchaseStatus)
                            }
                          >
                            <option value="borrador">borrador</option>
                            <option value="pedido">pedido</option>
                            <option value="recibido">recibido</option>
                            <option value="facturado">facturado</option>
                          </select>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {state.suppliers.map((sup) => {
            const count = state.purchases.filter((p) => p.supplierId === sup.id).length;
            const totalSpent = state.purchases
              .filter((p) => p.supplierId === sup.id)
              .reduce((sum, p) => sum + calculatePurchaseTotal(p), 0);
            return (
              <div key={sup.id} className="bg-white border border-[#E6E8EC] rounded-2xl p-5 flex flex-col">
                <div className="flex items-start gap-3">
                  <InitialsAvatar name={sup.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-sm font-semibold text-[#17191C] truncate">{sup.name}</h2>
                      <span className="text-[11px] text-[#8A9099] font-mono tabular-nums shrink-0">
                        {count} ped.
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      {sup.category} · {sup.city}
                    </p>
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-[#EEF0F3] text-xs text-[#4B5563] space-y-1 flex-1">
                  <div>{sup.contactName} · CIF <span className="font-mono">{sup.taxId}</span></div>
                  <div className="truncate">{sup.email}</div>
                  <div className="font-mono tabular-nums text-[#6B7280]">{sup.phone}</div>
                </div>
                <div className="mt-4 pt-3 border-t border-[#EEF0F3] flex items-center justify-between text-xs">
                  <span className="text-[#8A9099]">Pago {sup.paymentTerms}</span>
                  <span className="font-mono tabular-nums font-semibold text-[#17191C]">
                    {formatCurrency(totalSpent)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Supplier Modal */}
      <Modal
        open={supOpen}
        onClose={() => setSupOpen(false)}
        title="Nuevo proveedor"
        footer={
          <>
            <button type="button" onClick={() => setSupOpen(false)} className={secondaryBtnCls}>Cancelar</button>
            <button type="submit" form="sup-form" className={primaryBtnCls}>Guardar proveedor</button>
          </>
        }
      >
        <form id="sup-form" onSubmit={handleCreateSupplier} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="sup-name">Razón social *</label>
            <input id="sup-name" required className={inputCls} value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sup-tax">CIF/NIF</label>
            <input id="sup-tax" className={inputCls} value={supForm.taxId} onChange={(e) => setSupForm({ ...supForm, taxId: e.target.value })} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sup-cat">Categoría</label>
            <select id="sup-cat" className={inputCls} value={supForm.category} onChange={(e) => setSupForm({ ...supForm, category: e.target.value as MaterialCategory })}>
              <option value="Eléctrico">Eléctrico</option>
              <option value="Fontanería">Fontanería</option>
              <option value="Cerámica y Acabados">Cerámica y Acabados</option>
              <option value="Climatización">Climatización</option>
              <option value="Construcción">Construcción</option>
              <option value="Ferretería y Herramienta">Ferretería y Herramienta</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="sup-contact">Contacto</label>
            <input id="sup-contact" className={inputCls} value={supForm.contactName} onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sup-phone">Teléfono</label>
            <input id="sup-phone" className={inputCls} value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sup-email">Correo</label>
            <input id="sup-email" type="email" className={inputCls} value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sup-terms">Condiciones pago</label>
            <input id="sup-terms" className={inputCls} value={supForm.paymentTerms} onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })} />
          </div>
        </form>
      </Modal>

      {/* Purchase Order Modal */}
      <Modal
        open={poOpen}
        onClose={() => setPoOpen(false)}
        title="Registrar pedido / compra"
        footer={
          <>
            <button type="button" onClick={() => setPoOpen(false)} className={secondaryBtnCls}>Cancelar</button>
            <button type="submit" form="po-form" className={primaryBtnCls}>Guardar compra</button>
          </>
        }
      >
        <form id="po-form" onSubmit={handleCreatePO} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelCls} htmlFor="po-sup">Proveedor</label>
            <select id="po-sup" className={inputCls} value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })}>
              {state.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="po-prj">Proyecto asociado</label>
            <select id="po-prj" className={inputCls} value={poForm.projectId} onChange={(e) => setPoForm({ ...poForm, projectId: e.target.value })}>
              <option value="">Stock general almacén</option>
              {state.projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="po-desc">Concepto / material *</label>
            <input id="po-desc" required className={inputCls} value={poForm.description} onChange={(e) => setPoForm({ ...poForm, description: e.target.value })} placeholder="Ej. 15 uds magnetotérmico 16A" />
          </div>
          <div>
            <label className={labelCls} htmlFor="po-qty">Cantidad</label>
            <input id="po-qty" type="number" step="any" min="1" className={`${inputCls} font-mono`} value={poForm.quantity} onChange={(e) => setPoForm({ ...poForm, quantity: e.target.value })} />
          </div>
          <div>
            <label className={labelCls} htmlFor="po-cost">Coste unitario (EUR)</label>
            <input id="po-cost" type="number" step="0.01" min="0" className={`${inputCls} font-mono`} value={poForm.unitCost} onChange={(e) => setPoForm({ ...poForm, unitCost: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="po-inv">Referencia factura proveedor (opcional)</label>
            <input id="po-inv" className={inputCls} value={poForm.invoiceRef} onChange={(e) => setPoForm({ ...poForm, invoiceRef: e.target.value })} placeholder="Ej. SEI-90210" />
          </div>
        </form>
      </Modal>
    </div>
  );
}
