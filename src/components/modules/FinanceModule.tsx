import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Plus } from 'lucide-react';
import type { Expense, ExpenseCategory, ForgeWorkspaceState } from '../../types/forge';
import {
  calculateInvoicePaidAmount,
  calculateProjectProfitability,
  computeDashboardKpis,
  computeMonthlySeries,
  formatCurrency,
  formatDate,
  formatPercent,
} from '../../utils/calculations';
import {
  inputCls,
  labelCls,
  MetricStrip,
  Modal,
  PageHeader,
  primaryBtnCls,
  ProgressRail,
  secondaryBtnCls,
  StatusText,
} from '../ui/ForgePrimitives';

interface FinanceModuleProps {
  state: ForgeWorkspaceState;
  openCreateExpense?: boolean;
  onConsumeCreateExpense?: () => void;
  onAddExpense: (expense: Expense) => void;
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Materiales',
  'Subcontratas',
  'Nóminas',
  'Vehículos y Combustible',
  'Herramientas y Equipos',
  'Seguros y Gestoría',
  'Alquiler y Suministros',
];

export function FinanceModule({
  state,
  openCreateExpense,
  onConsumeCreateExpense,
  onAddExpense,
}: FinanceModuleProps) {
  const kpis = useMemo(() => computeDashboardKpis(state), [state]);
  const monthlySeries = useMemo(() => computeMonthlySeries(state), [state]);
  const [modalOpen, setModalOpen] = useState(false);

  const [concept, setConcept] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('Materiales');
  const [amount, setAmount] = useState('');
  const [projectId, setProjectId] = useState('');
  const [paid, setPaid] = useState(true);

  React.useEffect(() => {
    if (openCreateExpense) {
      setModalOpen(true);
      onConsumeCreateExpense?.();
    }
  }, [openCreateExpense]);

  const paymentsReceived = useMemo(
    () => state.invoices.reduce((sum, inv) => sum + calculateInvoicePaidAmount(inv), 0),
    [state.invoices]
  );

  const categoryTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of state.expenses) {
      map.set(e.category, (map.get(e.category) ?? 0) + e.amount);
    }
    return Array.from(map.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total);
  }, [state.expenses]);

  const projectMarginRows = useMemo(
    () =>
      state.projects.map((p) => ({
        project: p,
        prof: calculateProjectProfitability(p, state.expenses),
      })),
    [state.projects, state.expenses]
  );

  const netMarginPct =
    kpis.monthlyBilling > 0
      ? Math.round((kpis.estimatedProfit / kpis.monthlyBilling) * 1000) / 10
      : 0;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseFloat(amount);
    if (!concept.trim() || !Number.isFinite(num) || num <= 0) return;
    onAddExpense({
      id: `exp-${Date.now()}`,
      date: '2026-12-27',
      concept: concept.trim(),
      category,
      amount: num,
      projectId: projectId || undefined,
      paid,
    });
    setModalOpen(false);
    setConcept('');
    setAmount('');
    setProjectId('');
  };

  return (
    <div>
      <PageHeader
        eyebrow="Control financiero"
        title="Finanzas"
        subtitle="Tesorería, evolución de caja, estructura de costes y margen por obra"
        actions={
          <button type="button" onClick={() => setModalOpen(true)} className={primaryBtnCls}>
            <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
            Registrar gasto
          </button>
        }
      />

      {/* Executive Cashflow Hero */}
      <div className="bg-[#17191C] text-white rounded-2xl p-6 mb-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div>
          <div className="text-[11px] font-medium text-[#9CA3AF]">
            Beneficio neto estimado · Diciembre 2026
          </div>
          <div className="mt-1.5 flex items-baseline gap-3 flex-wrap">
            <span className="text-[32px] font-semibold tracking-tight font-mono tabular-nums">
              {formatCurrency(kpis.estimatedProfit)}
            </span>
            <span
              className={`text-xs font-mono tabular-nums font-medium ${
                netMarginPct >= 0 ? 'text-[#4ADE80]' : 'text-[#F87171]'
              }`}
            >
              {formatPercent(netMarginPct)}% margen operativo
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[#9CA3AF]">
            Calculado sobre facturación emitida menos gastos imputados del mes en curso.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-6 lg:border-l lg:border-white/10 lg:pl-8 shrink-0">
          <div>
            <div className="text-[11px] text-[#9CA3AF]">Cobros acumulados</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-white">
              {formatCurrency(paymentsReceived)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#9CA3AF]">Por cobrar</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#F28C28]">
              {formatCurrency(kpis.pendingCollection)}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="text-[11px] text-[#9CA3AF]">Cartera presupuestada</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-white">
              {formatCurrency(kpis.pendingEstimatesValue)}
            </div>
          </div>
        </div>
      </div>

      <MetricStrip
        className="mb-5"
        items={[
          {
            label: 'Ingresos diciembre',
            value: formatCurrency(kpis.monthlyBilling),
            hint: `${kpis.billingChangePct >= 0 ? '+' : ''}${formatPercent(kpis.billingChangePct)}% vs mes ant.`,
          },
          {
            label: 'Gastos diciembre',
            value: formatCurrency(kpis.monthlyExpenses),
            hint: `${state.expenses.length} movimientos`,
          },
          {
            label: 'Cobros recibidos',
            value: formatCurrency(paymentsReceived),
            tone: 'positive',
            hint: 'Consolidados en banco',
          },
          {
            label: 'Pendiente de cobro',
            value: formatCurrency(kpis.pendingCollection),
            tone: kpis.pendingCollection > 0 ? 'warning' : 'default',
            hint: 'Facturas abiertas',
          },
        ]}
      />

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 mb-5">
        <div className="xl:col-span-2 bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-[#17191C]">Evolución de caja (6 meses)</h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Comparativa mensual entre ingresos, gastos y beneficio neto
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-[#6B7280]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#17191C]" />
                Ingresos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#D5D9E0]" />
                Gastos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 rounded-full bg-[#F28C28]" />
                Beneficio
              </span>
            </div>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="finIncomeGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#17191C" stopOpacity={0.14} />
                    <stop offset="100%" stopColor="#17191C" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F3" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#8A9099' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={42} />
                <Tooltip
                  formatter={(v) => formatCurrency(Number(v ?? 0))}
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #2D3139',
                    backgroundColor: '#101113',
                    color: '#FFFFFF',
                    fontSize: '12px',
                  }}
                  itemStyle={{ color: '#FFFFFF' }}
                  labelStyle={{ color: '#9CA3AF', marginBottom: '4px' }}
                />
                <Area type="monotone" dataKey="ingresos" name="Ingresos" stroke="#17191C" strokeWidth={2} fill="url(#finIncomeGrad)" />
                <Bar dataKey="gastos" name="Gastos" fill="#D5D9E0" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Line type="monotone" dataKey="beneficio" name="Beneficio" stroke="#F28C28" strokeWidth={2} dot={{ r: 3, fill: '#F28C28' }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-[#17191C] mb-1">Gastos por categoría</h2>
          <p className="text-xs text-[#6B7280] mb-4">Peso sobre el total registrado</p>
          <div className="space-y-3.5">
            {categoryTotals.map((cat, idx) => {
              const totalAll = categoryTotals.reduce((s, c) => s + c.total, 0) || 1;
              const pct = Math.round((cat.total / totalAll) * 100);
              return (
                <div key={cat.name}>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[#4B5563] truncate pr-2">{cat.name}</span>
                    <span className="font-mono tabular-nums text-[#17191C] whitespace-nowrap font-medium">
                      {formatCurrency(cat.total)} <span className="text-[#8A9099] font-normal">({pct}%)</span>
                    </span>
                  </div>
                  <ProgressRail value={pct} tone={idx === 0 ? 'accent' : 'ink'} />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Recent expenses table */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#EEF0F3] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#17191C]">Últimos gastos registrados</h2>
            <span className="text-[11px] font-mono tabular-nums text-[#8A9099]">
              {state.expenses.length} total
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FA] border-b border-[#EEF0F3] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-4 py-2.5">Concepto</th>
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Importe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F3]">
                {state.expenses.slice(0, 8).map((exp) => (
                  <tr key={exp.id} className="hover:bg-[#FAFBFD]">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#17191C]">{exp.concept}</div>
                      <div className="text-[11px] text-[#8A9099]">{exp.category}</div>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                      {formatDate(exp.date)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusText label={exp.paid ? 'Pagado' : 'Pendiente'} tone={exp.paid ? 'positive' : 'warning'} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#17191C] whitespace-nowrap">
                      {formatCurrency(exp.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Project profitability */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#EEF0F3] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#17191C]">Rentabilidad por proyecto</h2>
            <span className="text-[11px] font-mono tabular-nums text-[#8A9099]">
              {projectMarginRows.length} obras
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FA] border-b border-[#EEF0F3] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-4 py-2.5">Obra</th>
                  <th className="px-4 py-2.5 text-right">Presupuesto</th>
                  <th className="px-4 py-2.5 text-right">Coste real</th>
                  <th className="px-4 py-2.5 text-right">Margen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F3]">
                {projectMarginRows.map(({ project, prof }) => (
                  <tr key={project.id} className="hover:bg-[#FAFBFD]">
                    <td className="px-4 py-3">
                      <span className="font-mono text-[#8A9099] mr-1.5">{project.code}</span>
                      <span className="font-medium text-[#17191C]">{project.name.split('—')[0]}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(prof.budget)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#4B5563] whitespace-nowrap">
                      {formatCurrency(prof.totalCost)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        prof.isProfitable ? 'text-[#15803D]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {prof.marginPct}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Add Expense Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Registrar gasto"
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className={secondaryBtnCls}>Cancelar</button>
            <button type="submit" form="exp-form" className={primaryBtnCls}>Guardar gasto</button>
          </>
        }
      >
        <form id="exp-form" onSubmit={handleAdd} className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="exp-concept">Concepto *</label>
            <input id="exp-concept" required className={inputCls} value={concept} onChange={(e) => setConcept(e.target.value)} placeholder="Ej. Alquiler plataforma elevadora" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="exp-cat">Categoría</label>
              <select id="exp-cat" className={inputCls} value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="exp-amount">Importe (EUR)</label>
              <input id="exp-amount" type="number" step="0.01" min="0.01" required className={`${inputCls} font-mono`} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="exp-prj">Imputar a proyecto (opcional)</label>
            <select id="exp-prj" className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Gasto general de empresa</option>
              {state.projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#374151]">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            Marcar como pagado
          </label>
        </form>
      </Modal>
    </div>
  );
}
