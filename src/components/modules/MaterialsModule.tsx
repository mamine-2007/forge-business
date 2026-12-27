import React, { useMemo, useState } from 'react';
import { Plus, Search, Pencil, Trash2, ArrowLeftRight } from 'lucide-react';
import type { ForgeWorkspaceState, Material, MaterialCategory } from '../../types/forge';
import { formatCurrency, isLowStock } from '../../utils/calculations';
import {
  ConfirmDialog,
  EmptyState,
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

interface MaterialsModuleProps {
  state: ForgeWorkspaceState;
  onSaveMaterial: (material: Material, isNew: boolean) => void;
  onDeleteMaterial: (materialId: string) => void;
  onAdjustStock: (materialId: string, delta: number, reason: string, projectId?: string) => void;
}

const CATEGORIES: MaterialCategory[] = [
  'Eléctrico',
  'Fontanería',
  'Cerámica y Acabados',
  'Climatización',
  'Construcción',
  'Ferretería y Herramienta',
];

export function MaterialsModule({
  state,
  onSaveMaterial,
  onDeleteMaterial,
  onAdjustStock,
}: MaterialsModuleProps) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | 'low' | MaterialCategory>('all');
  const [editing, setEditing] = useState<Material | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Material | null>(null);
  const [moveTarget, setMoveTarget] = useState<Material | null>(null);
  const [moveType, setMoveType] = useState<'entrada' | 'salida'>('entrada');
  const [moveQty, setMoveQty] = useState('10');
  const [moveReason, setMoveReason] = useState('');
  const [moveProject, setMoveProject] = useState('');

  const lowStockCount = state.materials.filter(isLowStock).length;
  const inventoryValue = useMemo(
    () => state.materials.reduce((sum, m) => sum + m.stock * m.costPrice, 0),
    [state.materials]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.materials.filter((m) => {
      if (catFilter === 'low' && !isLowStock(m)) return false;
      if (catFilter !== 'all' && catFilter !== 'low' && m.category !== catFilter) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.sku.toLowerCase().includes(q);
    });
  }, [state.materials, search, catFilter]);

  const startCreate = () => {
    setIsNew(true);
    setEditing({
      id: `mat-${Date.now()}`,
      sku: `MT-${Math.floor(1000 + Math.random() * 8999)}`,
      name: '',
      category: 'Eléctrico',
      supplierId: state.suppliers[0]?.id ?? '',
      costPrice: 0,
      salePrice: 0,
      stock: 0,
      minStock: 10,
      unit: 'ud',
      movements: [],
    });
  };

  return (
    <div>
      <PageHeader
        eyebrow="Almacén y catálogo"
        title="Materiales"
        subtitle="Control de referencias, costes de compra, precios de tarifa y alertas de stock mínimo"
        actions={
          <button type="button" onClick={startCreate} className={primaryBtnCls}>
            <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
            Añadir material
          </button>
        }
      />

      <MetricStrip
        className="mb-5"
        items={[
          {
            label: 'Referencias activas',
            value: String(state.materials.length),
            hint: `${CATEGORIES.length} categorías`,
          },
          {
            label: 'Valor almacén (coste)',
            value: formatCurrency(inventoryValue),
            hint: 'Stock valorado a compra',
          },
          {
            label: 'En alerta stock bajo',
            value: String(lowStockCount),
            tone: lowStockCount > 0 ? 'warning' : 'positive',
            hint: lowStockCount > 0 ? 'Reposición recomendada' : 'Niveles óptimos',
          },
          {
            label: 'Proveedores vinculados',
            value: String(state.suppliers.length),
            hint: 'Tarifas actualizadas',
          },
        ]}
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar referencia o material..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-lg focus:outline-none focus:border-[#17191C]"
          />
        </div>
        <SegmentedFilter
          value={catFilter}
          onChange={setCatFilter}
          options={[
            { value: 'all', label: 'Todos', count: state.materials.length },
            { value: 'low', label: 'Stock bajo', count: lowStockCount },
            ...CATEGORIES.slice(0, 4).map((c) => ({
              value: c,
              label: c.split(' ')[0],
              count: state.materials.filter((m) => m.category === c).length,
            })),
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Sin materiales"
          description="No hay productos que coincidan con los filtros."
          actionLabel="Añadir material"
          onAction={startCreate}
        />
      ) : (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EEF0F3] bg-[#F7F8FA] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-4 py-3">Ref.</th>
                  <th className="px-4 py-3">Material</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Proveedor</th>
                  <th className="px-4 py-3 text-right">Compra</th>
                  <th className="px-4 py-3 text-right">Venta</th>
                  <th className="px-4 py-3 w-40">Nivel de stock</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F3] text-xs">
                {filtered.map((mat) => {
                  const low = isLowStock(mat);
                  const sup = state.suppliers.find((s) => s.id === mat.supplierId);
                  const ratio = mat.minStock > 0 ? Math.min(100, Math.round((mat.stock / (mat.minStock * 2)) * 100)) : 100;
                  return (
                    <tr key={mat.id} className="hover:bg-[#FAFBFD]">
                      <td className="px-4 py-3.5 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                        {mat.sku}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[#17191C]">{mat.name}</td>
                      <td className="px-4 py-3.5 text-[#6B7280] whitespace-nowrap">{mat.category}</td>
                      <td className="px-4 py-3.5 text-[#6B7280] truncate max-w-[160px]">{sup?.name ?? '—'}</td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#4B5563] whitespace-nowrap">
                        {formatCurrency(mat.costPrice)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                        {formatCurrency(mat.salePrice)}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="space-y-1 min-w-[116px]">
                          <div className="flex justify-between text-[11px] font-mono tabular-nums">
                            <span className={low ? 'text-[#B45309] font-semibold' : 'text-[#17191C]'}>
                              {mat.stock} {mat.unit}
                            </span>
                            <span className="text-[#8A9099]">mín. {mat.minStock}</span>
                          </div>
                          <ProgressRail value={ratio} tone={low ? 'accent' : 'ink'} />
                        </div>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <StatusText
                          label={low ? 'Stock bajo' : 'Disponible'}
                          tone={low ? 'warning' : 'positive'}
                        />
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setMoveTarget(mat);
                              setMoveType('entrada');
                              setMoveQty('10');
                              setMoveReason('');
                              setMoveProject('');
                            }}
                            title="Registrar movimiento"
                            aria-label={`Movimiento stock ${mat.name}`}
                            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] cursor-pointer"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsNew(false);
                              setEditing({ ...mat });
                            }}
                            aria-label={`Editar ${mat.name}`}
                            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(mat)}
                            aria-label={`Eliminar ${mat.name}`}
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

      {/* Create/Edit Material */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={isNew ? 'Nuevo material' : 'Editar material'}
        footer={
          <>
            <button type="button" onClick={() => setEditing(null)} className={secondaryBtnCls}>
              Cancelar
            </button>
            <button type="submit" form="mat-form" className={primaryBtnCls}>
              Guardar
            </button>
          </>
        }
      >
        {editing && (
          <form
            id="mat-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!editing.name.trim()) return;
              onSaveMaterial(editing, isNew);
              setEditing(null);
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <div>
              <label className={labelCls} htmlFor="mat-sku">Referencia</label>
              <input id="mat-sku" className={`${inputCls} font-mono`} value={editing.sku} onChange={(e) => setEditing({ ...editing, sku: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-cat">Categoría</label>
              <select id="mat-cat" className={inputCls} value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value as MaterialCategory })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor="mat-name">Nombre del producto *</label>
              <input id="mat-name" required className={inputCls} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-sup">Proveedor</label>
              <select id="mat-sup" className={inputCls} value={editing.supplierId} onChange={(e) => setEditing({ ...editing, supplierId: e.target.value })}>
                {state.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-unit">Unidad</label>
              <input id="mat-unit" className={inputCls} value={editing.unit} onChange={(e) => setEditing({ ...editing, unit: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-cost">Precio compra (EUR)</label>
              <input id="mat-cost" type="number" step="0.01" className={`${inputCls} font-mono`} value={editing.costPrice} onChange={(e) => setEditing({ ...editing, costPrice: parseFloat(e.target.value) || 0 })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-sale">Precio venta (EUR)</label>
              <input id="mat-sale" type="number" step="0.01" className={`${inputCls} font-mono`} value={editing.salePrice} onChange={(e) => setEditing({ ...editing, salePrice: parseFloat(e.target.value) || 0 })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-stock">Stock actual</label>
              <input id="mat-stock" type="number" step="any" className={`${inputCls} font-mono`} value={editing.stock} onChange={(e) => setEditing({ ...editing, stock: parseFloat(e.target.value) || 0 })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="mat-min">Stock mínimo</label>
              <input id="mat-min" type="number" step="any" className={`${inputCls} font-mono`} value={editing.minStock} onChange={(e) => setEditing({ ...editing, minStock: parseFloat(e.target.value) || 0 })} />
            </div>
          </form>
        )}
      </Modal>

      {/* Stock Movement Modal */}
      <Modal
        open={!!moveTarget}
        onClose={() => setMoveTarget(null)}
        title={`Movimiento de stock — ${moveTarget?.sku ?? ''}`}
        subtitle={moveTarget?.name}
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setMoveTarget(null)} className={secondaryBtnCls}>
              Cancelar
            </button>
            <button type="submit" form="move-form" className={primaryBtnCls}>
              Aplicar movimiento
            </button>
          </>
        }
      >
        {moveTarget && (
          <div className="space-y-4">
            <form
              id="move-form"
              onSubmit={(e) => {
                e.preventDefault();
                const qty = parseFloat(moveQty);
                if (!Number.isFinite(qty) || qty <= 0) return;
                onAdjustStock(
                  moveTarget.id,
                  moveType === 'entrada' ? qty : -qty,
                  moveReason || (moveType === 'entrada' ? 'Reposición de almacén' : 'Salida a obra'),
                  moveProject || undefined
                );
                setMoveTarget(null);
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls} htmlFor="mv-type">Tipo</label>
                  <select id="mv-type" className={inputCls} value={moveType} onChange={(e) => setMoveType(e.target.value as 'entrada' | 'salida')}>
                    <option value="entrada">Entrada</option>
                    <option value="salida">Salida a obra</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor="mv-qty">Cantidad ({moveTarget.unit})</label>
                  <input id="mv-qty" type="number" min="0.1" step="any" required className={`${inputCls} font-mono`} value={moveQty} onChange={(e) => setMoveQty(e.target.value)} />
                </div>
              </div>
              {moveType === 'salida' && (
                <div>
                  <label className={labelCls} htmlFor="mv-prj">Asociar a proyecto</label>
                  <select id="mv-prj" className={inputCls} value={moveProject} onChange={(e) => setMoveProject(e.target.value)}>
                    <option value="">Sin proyecto</option>
                    {state.projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className={labelCls} htmlFor="mv-reason">Motivo / albarán</label>
                <input id="mv-reason" className={inputCls} value={moveReason} onChange={(e) => setMoveReason(e.target.value)} placeholder="Ej. Reposición almacén" />
              </div>
            </form>

            {moveTarget.movements.length > 0 && (
              <div className="pt-3 border-t border-[#EEF0F3]">
                <div className="text-[11px] font-medium text-[#8A9099] mb-2">Últimos movimientos</div>
                <ul className="space-y-1.5 text-xs">
                  {moveTarget.movements.slice(0, 5).map((mv) => (
                    <li key={mv.id} className="flex justify-between gap-2">
                      <span className="text-[#4B5563] truncate">{mv.date} · {mv.reason}</span>
                      <span className={`font-mono tabular-nums font-medium ${mv.quantity >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                        {mv.quantity >= 0 ? '+' : ''}{mv.quantity}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar material"
        message={`¿Seguro que deseas eliminar "${deleteTarget?.name}" del catálogo?`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) onDeleteMaterial(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
