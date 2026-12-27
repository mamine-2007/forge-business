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
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Plus,
  Sparkles,
  FileText,
  Receipt,
  FolderKanban,
  Users,
  ShoppingCart,
  Wallet,
} from 'lucide-react';
import type { ActivityEntry, ForgeWorkspaceState, NavModule } from '../../types/forge';
import { translations } from '../../i18n/translations';
import {
  calculateProjectProfitability,
  computeDashboardKpis,
  computePeriodSeries,
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  formatPercent,
  isLowStock,
  type ChartPeriod,
} from '../../utils/calculations';
import {
  accentBtnCls,
  ProgressRail,
  secondaryBtnCls,
  SegmentedFilter,
  StatusText,
} from '../ui/ForgePrimitives';

interface OverviewModuleProps {
  state: ForgeWorkspaceState;
  onNavigate: (module: NavModule) => void;
  onOpenProject: (projectId: string) => void;
  onQuickEstimate: () => void;
}

const ACTIVITY_ICON: Record<ActivityEntry['type'], React.ComponentType<{ className?: string }>> = {
  client: Users,
  estimate: FileText,
  invoice: Receipt,
  payment: Receipt,
  project: FolderKanban,
  purchase: ShoppingCart,
  expense: Wallet,
};

export function OverviewModule({
  state,
  onNavigate,
  onOpenProject,
  onQuickEstimate,
}: OverviewModuleProps) {
  const t = translations[state.language];
  const [period, setPeriod] = useState<ChartPeriod>('12m');

  const kpis = useMemo(() => computeDashboardKpis(state), [state]);
  const chartData = useMemo(() => computePeriodSeries(state, period), [state, period]);
  const activeCompany = state.companies.find((c) => c.id === state.activeCompanyId);
  const lowStockCount = useMemo(() => state.materials.filter(isLowStock).length, [state.materials]);

  const activeProjects = useMemo(() => {
    return state.projects
      .filter((p) => p.status === 'in_progress' || p.status === 'scheduled')
      .map((p) => ({
        project: p,
        clientName: state.clients.find((c) => c.id === p.clientId)?.name ?? 'Cliente',
        prof: calculateProjectProfitability(p, state.expenses),
      }))
      .slice(0, 5);
  }, [state.projects, state.clients, state.expenses]);

  const upcomingSchedule = useMemo(() => {
    return [...state.schedule]
      .filter((e) => e.status !== 'completado' && e.status !== 'cancelado')
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
      .slice(0, 5);
  }, [state.schedule]);

  const marginPct =
    kpis.monthlyBilling > 0 ? (kpis.estimatedProfit / kpis.monthlyBilling) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* Executive Greeting Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8A9099] mb-1">
            <span>{activeCompany?.name ?? 'FORGE'}</span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span>Domingo, 27 de diciembre de 2026</span>
          </div>
          <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-[#17191C] leading-tight">
            Buenos días, Carlos
          </h1>
          <p className="mt-1.5 text-[13px] text-[#5B626E] max-w-2xl leading-relaxed">
            La facturación del mes crece un{' '}
            <span className="font-semibold text-[#17191C] font-mono tabular-nums">
              +{formatPercent(kpis.billingChangePct)}%
            </span>{' '}
            respecto a noviembre con un margen neto estimado del{' '}
            <span className="font-semibold text-[#17191C] font-mono tabular-nums">
              {formatPercent(marginPct)}%
            </span>
            {kpis.overdueCount > 0 && (
              <>
                . Tienes{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('invoices')}
                  className="font-medium text-[#B91C1C] underline decoration-[#FECACA] underline-offset-2 hover:decoration-[#B91C1C] cursor-pointer"
                >
                  {kpis.overdueCount} facturas vencidas
                </button>{' '}
                pendientes de seguimiento.
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button type="button" onClick={() => onNavigate('ai')} className={secondaryBtnCls}>
            <Sparkles className="w-3.5 h-3.5 text-[#F28C28]" />
            FORGE AI
          </button>
          <button type="button" onClick={onQuickEstimate} className={accentBtnCls}>
            <Plus className="w-3.5 h-3.5" />
            Nuevo presupuesto
          </button>
        </div>
      </div>

      {/* Asymmetric Executive Financial Anchor + Operational Pulse */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Hero Financial Summary Surface */}
        <div className="xl:col-span-8 bg-white border border-[#E6E8EC] rounded-2xl p-6 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-[#EEF0F3]">
            <div>
              <div className="text-xs font-medium text-[#6B7280]">Facturación mensual emitida</div>
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span className="text-[36px] sm:text-[42px] font-semibold tracking-[-0.03em] text-[#17191C] font-mono tabular-nums leading-none">
                  {formatCurrency(kpis.monthlyBilling)}
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 text-xs font-semibold font-mono tabular-nums ${
                    kpis.billingChangePct >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                  }`}
                >
                  {kpis.billingChangePct >= 0 ? (
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  ) : (
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  )}
                  {kpis.billingChangePct >= 0 ? '+' : ''}
                  {formatPercent(kpis.billingChangePct)}%
                </span>
              </div>
              <div className="text-xs text-[#8A9099] mt-1.5">
                Comparado con noviembre 2026
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#17191C] hover:text-[#F28C28] self-start cursor-pointer whitespace-nowrap"
            >
              Ver finanzas
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="py-4 grid grid-cols-1 sm:grid-cols-2 gap-5 border-b border-[#EEF0F3]">
            {(() => {
              const totalIssued = state.invoices
                .filter((i) => i.status !== 'draft')
                .reduce((sum, i) => sum + i.items.reduce((s, it) => s + it.quantity * it.unitPrice * (1 - it.discountPct / 100) * (1 + it.vatRate / 100), 0), 0);
              const collected = state.invoices
                .reduce((sum, i) => sum + i.payments.reduce((s, p) => s + p.amount, 0), 0);
              const collectionPct = totalIssued > 0 ? Math.min(100, (collected / totalIssued) * 100) : 0;
              const clampedMargin = Math.max(0, Math.min(100, marginPct));
              return (
                <>
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1.5">
                      <span className="font-medium text-[#6B7280]">Eficiencia de cobro</span>
                      <span className="font-mono tabular-nums font-semibold text-[#17191C]">
                        {formatPercent(collectionPct)}%
                      </span>
                    </div>
                    <ProgressRail value={collectionPct} tone="positive" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1.5">
                      <span className="font-medium text-[#6B7280]">Margen neto del mes</span>
                      <span className="font-mono tabular-nums font-semibold text-[#17191C]">
                        {formatPercent(marginPct)}%
                      </span>
                    </div>
                    <ProgressRail value={clampedMargin} tone="accent" />
                  </div>
                </>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 sm:gap-0 sm:divide-x divide-[#EEF0F3] pt-5">
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="text-left sm:pr-5 group cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#8A9099] group-hover:text-[#17191C]">
                Beneficio estimado
              </div>
              <div className="mt-1 text-[20px] font-semibold tracking-tight font-mono tabular-nums text-[#15803D]">
                {formatCurrency(kpis.estimatedProfit)}
              </div>
              <div className="text-[11px] text-[#6B7280] mt-0.5 font-mono tabular-nums">
                Margen {formatPercent(marginPct)}% · +{formatPercent(kpis.profitChangePct)}%
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="text-left sm:px-5 group cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#8A9099] group-hover:text-[#17191C]">
                Gastos del mes
              </div>
              <div className="mt-1 text-[20px] font-semibold tracking-tight font-mono tabular-nums text-[#17191C]">
                {formatCurrency(kpis.monthlyExpenses)}
              </div>
              <div className="text-[11px] text-[#B91C1C] mt-0.5 font-mono tabular-nums">
                +{formatPercent(kpis.expensesChangePct)}% vs. mes ant.
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('invoices')}
              className="text-left sm:pl-5 group cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#8A9099] group-hover:text-[#17191C]">
                Cobros pendientes
              </div>
              <div className="mt-1 text-[20px] font-semibold tracking-tight font-mono tabular-nums text-[#17191C]">
                {formatCurrency(kpis.pendingCollection)}
              </div>
              <div className="text-[11px] text-[#6B7280] mt-0.5">
                {kpis.unpaidInvoicesCount} facturas ·{' '}
                <span className={kpis.overdueCount > 0 ? 'text-[#B91C1C] font-medium' : ''}>
                  {kpis.overdueCount} vencida(s)
                </span>
              </div>
            </button>
          </div>
        </div>

        {/* Right Operational Pulse Column (editorial hairline rows, zero nested card soup) */}
        <div className="xl:col-span-4 bg-[#17191C] text-white rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium text-[#9CA3AF]">Pulso operativo</h2>
              <span className="text-[11px] text-[#F28C28] font-medium">En vivo</span>
            </div>
            <div className="mt-4 divide-y divide-white/10">
              <button
                type="button"
                onClick={() => onNavigate('estimates')}
                className="w-full py-3.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
              >
                <div>
                  <div className="text-xs text-[#9CA3AF] group-hover:text-white">Presupuestos abiertos</div>
                  <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-white">
                    {formatCompactCurrency(kpis.pendingEstimatesValue)}
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-[#F28C28] whitespace-nowrap">
                  {kpis.pendingEstimatesCount} docs →
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="w-full py-3.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
              >
                <div>
                  <div className="text-xs text-[#9CA3AF] group-hover:text-white">Obras en marcha</div>
                  <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-white">
                    {kpis.activeProjectsCount} activas
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-[#9CA3AF] group-hover:text-white whitespace-nowrap">
                  {state.projects.length} total →
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('materials')}
                className="w-full py-3.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
              >
                <div>
                  <div className="text-xs text-[#9CA3AF] group-hover:text-white">Alertas de almacén</div>
                  <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-white">
                    {lowStockCount} en stock bajo
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-[#F28C28] whitespace-nowrap">
                  Revisar →
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="mt-4 w-full py-2.5 px-4 rounded-lg bg-white/10 hover:bg-white/16 text-xs font-medium text-white flex items-center justify-between cursor-pointer"
          >
            <span>Abrir panel de obras</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#F28C28]" />
          </button>
        </div>
      </div>

      {/* Main Financial Chart with 7D / 30D / 90D / 12M */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-[15px] font-semibold text-[#17191C] tracking-tight">
              Rendimiento financiero
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Ingresos, gastos y beneficio neto en EUR
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="hidden md:flex items-center gap-4 text-xs text-[#6B7280]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#17191C]" />
                Ingresos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#CBD5E1]" />
                Gastos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#F28C28]" />
                Beneficio
              </span>
            </div>
            <SegmentedFilter
              value={period}
              onChange={setPeriod}
              options={[
                { value: '7d', label: '7 días' },
                { value: '30d', label: '30 días' },
                { value: '90d', label: '90 días' },
                { value: '12m', label: '12 meses' },
              ]}
            />
          </div>
        </div>

        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="forgeRevGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#17191C" stopOpacity={0.12} />
                  <stop offset="95%" stopColor="#17191C" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F3" vertical={false} />
              <XAxis
                dataKey="month"
                tick={{ fontSize: 12, fill: '#6B7280' }}
                axisLine={false}
                tickLine={false}
                dy={6}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#6B7280' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                width={42}
              />
              <Tooltip
                formatter={(value) => formatCurrency(Number(value ?? 0))}
                contentStyle={{
                  backgroundColor: '#17191C',
                  border: 'none',
                  borderRadius: '10px',
                  color: '#FFFFFF',
                  fontSize: '12px',
                  boxShadow: '0 10px 28px rgba(16,17,19,0.22)',
                }}
                labelStyle={{ color: '#9CA3AF', marginBottom: '4px', fontSize: '11px' }}
                itemStyle={{ color: '#FFFFFF' }}
              />
              <Area
                type="monotone"
                dataKey="ingresos"
                name="Ingresos"
                stroke="#17191C"
                strokeWidth={2}
                fill="url(#forgeRevGrad)"
              />
              <Bar
                dataKey="gastos"
                name="Gastos"
                fill="#CBD5E1"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
              <Line
                type="monotone"
                dataKey="beneficio"
                name="Beneficio"
                stroke="#F28C28"
                strokeWidth={2.2}
                dot={{ r: 3, fill: '#F28C28', strokeWidth: 0 }}
                activeDot={{ r: 5, fill: '#F28C28', stroke: '#FFFFFF', strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Active Projects Operational Table */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#EEF0F3] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[15px] font-semibold text-[#17191C] tracking-tight">
              Proyectos activos
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Seguimiento económico, progreso y rentabilidad en tiempo real
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="text-xs font-medium text-[#17191C] hover:text-[#F28C28] whitespace-nowrap cursor-pointer"
          >
            Ver todos ({state.projects.length}) →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FAFAFB] border-b border-[#EEF0F3] text-[11px] font-medium text-[#6B7280]">
                <th className="px-6 py-3">Proyecto</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3 w-44">Progreso</th>
                <th className="px-4 py-3 text-right">Presupuesto</th>
                <th className="px-4 py-3 text-right">Costes</th>
                <th className="px-6 py-3 text-right">Rentabilidad</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F2F5] text-xs">
              {activeProjects.map(({ project, clientName, prof }) => (
                <tr
                  key={project.id}
                  onClick={() => onOpenProject(project.id)}
                  className="hover:bg-[#F7F8FA] cursor-pointer transition-colors"
                >
                  <td className="px-6 py-3.5">
                    <div className="font-medium text-[#17191C]">{project.name}</div>
                    <div className="text-[11px] text-[#8A9099] mt-0.5">
                      <span className="font-mono">{project.code}</span> · {clientName}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <StatusText
                      label={t.projectStatus[project.status]}
                      tone={project.status === 'in_progress' ? 'accent' : 'neutral'}
                    />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <ProgressRail
                        value={project.progress}
                        tone={prof.isProfitable ? 'ink' : 'danger'}
                        className="flex-1"
                      />
                      <span className="font-mono tabular-nums text-[11px] text-[#4B5563] w-8 text-right">
                        {project.progress}%
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#17191C] whitespace-nowrap">
                    {formatCurrency(prof.budget)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                    {formatCurrency(prof.totalCost)}
                  </td>
                  <td className="px-6 py-3.5 text-right whitespace-nowrap">
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        prof.isProfitable ? 'text-[#15803D]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {prof.estimatedProfit >= 0 ? '+' : ''}
                      {formatPercent(prof.marginPct)}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Editorial Bottom Split: Activity Timeline & Compact Agenda */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Timeline */}
        <div className="xl:col-span-7 bg-white border border-[#E6E8EC] rounded-2xl p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-[15px] font-semibold text-[#17191C] tracking-tight">
              Actividad reciente
            </h2>
            <span className="text-xs text-[#8A9099] font-mono tabular-nums">
              {state.activity.length} eventos
            </span>
          </div>

          <div className="relative space-y-0">
            {state.activity.slice(0, 6).map((act, idx, arr) => {
              const Icon = ACTIVITY_ICON[act.type] ?? FileText;
              const isLast = idx === arr.length - 1;
              return (
                <div key={act.id} className="relative flex gap-3.5 pb-4">
                  {!isLast && (
                    <span
                      className="absolute left-[13px] top-7 bottom-0 w-px bg-[#E6E8EC]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10 w-7 h-7 rounded-lg bg-[#F7F8FA] border border-[#E6E8EC] flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="w-3.5 h-3.5 text-[#5B626E]" />
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate(act.entityModule)}
                    className="flex-1 min-w-0 text-left group cursor-pointer"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[13px] font-medium text-[#17191C] group-hover:text-[#F28C28] truncate">
                        {act.title}
                      </span>
                      <span className="text-[11px] text-[#8A9099] whitespace-nowrap shrink-0">
                        {act.timestamp}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-0.5 truncate">{act.detail}</p>
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Upcoming Schedule */}
        <div className="xl:col-span-5 bg-white border border-[#E6E8EC] rounded-2xl p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-[15px] font-semibold text-[#17191C] tracking-tight">
              Próximos trabajos
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="text-xs font-medium text-[#17191C] hover:text-[#F28C28] cursor-pointer whitespace-nowrap"
            >
              Abrir agenda →
            </button>
          </div>
          <div className="divide-y divide-[#F0F2F5] flex-1">
            {upcomingSchedule.map((ev) => {
              const isToday = ev.date === '2026-12-27';
              return (
                <div key={ev.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#17191C] truncate">
                      {ev.title}
                    </div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5 truncate">
                      {ev.specialty} · {ev.address}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`text-[11px] font-medium font-mono tabular-nums ${
                        isToday ? 'text-[#F28C28]' : 'text-[#17191C]'
                      }`}
                    >
                      {isToday ? 'Hoy' : formatDate(ev.date)}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#8A9099]">
                      {ev.startTime}–{ev.endTime}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
