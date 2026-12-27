import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts';
import {
  Plus,
  Search,
  ArrowLeft,
  CheckSquare,
  Square,
  Trash2,
  FileText,
  AlertTriangle,
  LayoutGrid,
  List,
  MapPin,
} from 'lucide-react';
import type {
  Expense,
  ForgeWorkspaceState,
  Project,
  ProjectStatus,
  Specialty,
} from '../../types/forge';
import { translations } from '../../i18n/translations';
import {
  calculateProjectProfitability,
  formatCurrency,
  formatDate,
  formatPercent,
  generateNextNumber,
} from '../../utils/calculations';
import {
  EmptyState,
  InitialsAvatar,
  inputCls,
  labelCls,
  MetricStrip,
  Modal,
  PageHeader,
  primaryBtnCls,
  ProgressRail,
  SafeImage,
  secondaryBtnCls,
  SegmentedFilter,
  StatusText,
} from '../ui/ForgePrimitives';

interface ProjectsModuleProps {
  state: ForgeWorkspaceState;
  initialProjectId?: string | null;
  openCreate?: boolean;
  onConsumeCreate?: () => void;
  onSaveProject: (project: Project, isNew: boolean) => void;
  onDeleteProject: (projectId: string) => void;
  onAddExpense: (expense: Expense) => void;
  onAssignMaterial: (projectId: string, materialId: string, quantity: number) => void;
}

type ProjectTab = 'overview' | 'tasks' | 'materials' | 'expenses' | 'team' | 'photos' | 'documents';

const STATUS_TONE: Record<ProjectStatus, 'neutral' | 'accent' | 'positive' | 'warning'> = {
  pending: 'neutral',
  scheduled: 'warning',
  in_progress: 'accent',
  paused: 'warning',
  completed: 'positive',
};

const SPECIALTIES: Specialty[] = [
  'Reformas',
  'Electricidad',
  'Fontanería',
  'Climatización',
  'Albañilería',
  'Mantenimiento',
];

export function ProjectsModule({
  state,
  initialProjectId,
  openCreate,
  onConsumeCreate,
  onSaveProject,
  onAddExpense,
  onAssignMaterial,
}: ProjectsModuleProps) {
  const t = translations[state.language];
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [selectedId, setSelectedId] = useState<string | null>(initialProjectId ?? null);
  const [activeTab, setActiveTab] = useState<ProjectTab>('overview');
  const [createOpen, setCreateOpen] = useState(false);

  // Forms inside tabs
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState(state.team[0]?.id ?? '');
  const [newTaskDue, setNewTaskDue] = useState('2027-01-10');
  const [matId, setMatId] = useState(state.materials[0]?.id ?? '');
  const [matQty, setMatQty] = useState('1');
  const [expConcept, setExpConcept] = useState('');
  const [expAmount, setExpAmount] = useState('');

  // New project form
  const [npName, setNpName] = useState('');
  const [npClient, setNpClient] = useState(state.clients[0]?.id ?? '');
  const [npAddress, setNpAddress] = useState('');
  const [npSpecialty, setNpSpecialty] = useState<Specialty>('Reformas');
  const [npBudget, setNpBudget] = useState('15000');
  const [npManager, setNpManager] = useState(state.team[0]?.id ?? '');

  React.useEffect(() => {
    if (initialProjectId) {
      setSelectedId(initialProjectId);
      setActiveTab('overview');
    }
  }, [initialProjectId]);

  React.useEffect(() => {
    if (openCreate) {
      setCreateOpen(true);
      onConsumeCreate?.();
    }
  }, [openCreate]);

  const metrics = useMemo(() => {
    const inProgressCount = state.projects.filter((p) => p.status === 'in_progress').length;
    const scheduledCount = state.projects.filter((p) => p.status === 'scheduled').length;
    const activeCount = inProgressCount + scheduledCount;
    let totalBudget = 0;
    let marginSum = 0;
    let overBudgetCount = 0;
    for (const p of state.projects) {
      const prof = calculateProjectProfitability(p, state.expenses);
      totalBudget += prof.budget;
      marginSum += prof.marginPct;
      if (!prof.isProfitable) overBudgetCount += 1;
    }
    const avgMargin = state.projects.length > 0 ? Math.round((marginSum / state.projects.length) * 10) / 10 : 0;
    return { activeCount, inProgressCount, scheduledCount, totalBudget, avgMargin, overBudgetCount };
  }, [state.projects, state.expenses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      const client = state.clients.find((c) => c.id === p.clientId)?.name.toLowerCase() ?? '';
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        client.includes(q)
      );
    });
  }, [state.projects, state.clients, search, statusFilter]);

  const selected = state.projects.find((p) => p.id === selectedId) ?? null;

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!npName.trim()) return;
    const code = generateNextNumber(
      'OB',
      state.projects.map((p) => p.code)
    );
    const project: Project = {
      id: `prj-${Date.now()}`,
      code,
      name: npName.trim(),
      clientId: npClient,
      address: npAddress.trim() || 'Madrid',
      specialty: npSpecialty,
      startDate: '2026-12-27',
      endDate: '2027-02-15',
      managerId: npManager,
      budget: parseFloat(npBudget) || 0,
      hoursWorked: 0,
      laborHourlyRate: 35,
      status: 'scheduled',
      progress: 0,
      description: '',
      teamIds: [npManager],
      tasks: [],
      materials: [],
      photos: [],
      incidents: [],
      documents: [],
    };
    onSaveProject(project, true);
    setCreateOpen(false);
    setNpName('');
    setNpAddress('');
    setSelectedId(project.id);
    setActiveTab('overview');
  };

  // Detail View with 7 Tabs
  if (selected) {
    const client = state.clients.find((c) => c.id === selected.clientId);
    const prof = calculateProjectProfitability(selected, state.expenses);
    const projectExpenses = state.expenses.filter((e) => e.projectId === selected.id);
    const coverPhoto = selected.photos[0];
    const chartData = [
      { name: 'Presupuesto', valor: prof.budget, fill: '#17191C' },
      { name: 'Materiales', valor: prof.materialCost, fill: '#475569' },
      { name: 'Personal', valor: prof.laborCost, fill: '#94A3B8' },
      { name: 'Gastos extra', valor: prof.additionalExpenses, fill: '#F28C28' },
      {
        name: 'Coste total',
        valor: prof.totalCost,
        fill: prof.isProfitable ? '#334155' : '#DC2626',
      },
    ];

    const tabs: Array<{ id: ProjectTab; label: string }> = [
      { id: 'overview', label: 'Resumen' },
      { id: 'tasks', label: `Tareas (${selected.tasks.length})` },
      { id: 'materials', label: `Materiales (${selected.materials.length})` },
      { id: 'expenses', label: `Gastos (${projectExpenses.length})` },
      { id: 'team', label: `Equipo (${selected.teamIds.length})` },
      { id: 'photos', label: `Fotos (${selected.photos.length})` },
      { id: 'documents', label: `Documentos (${selected.documents.length})` },
    ];

    return (
      <div>
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280] hover:text-[#17191C] mb-4 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a proyectos
        </button>

        <PageHeader
          eyebrow={`${selected.code} · ${selected.specialty}`}
          title={selected.name}
          subtitle={`${client?.name ?? 'Cliente'} · ${selected.address}`}
          actions={
            <select
              aria-label="Cambiar estado del proyecto"
              className="px-3 py-2 text-xs font-medium bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#17191C]"
              value={selected.status}
              onChange={(e) =>
                onSaveProject({ ...selected, status: e.target.value as ProjectStatus }, false)
              }
            >
              {(Object.keys(t.projectStatus) as ProjectStatus[]).map((st) => (
                <option key={st} value={st}>{t.projectStatus[st]}</option>
              ))}
            </select>
          }
        />

        {/* Tabs */}
        <div className="mb-5 border-b border-[#E6E8EC] overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-[#F28C28] text-[#17191C]'
                      : 'border-transparent text-[#6B7280] hover:text-[#17191C]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab: Overview + Profitability */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            <div className="bg-white border border-[#E6E8EC] rounded-2xl grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[#EEF0F3] overflow-hidden">
              {[
                { label: 'Presupuesto inicial', val: formatCurrency(prof.budget) },
                { label: 'Materiales', val: formatCurrency(prof.materialCost) },
                { label: 'Personal', val: formatCurrency(prof.laborCost), hint: `${selected.hoursWorked} h` },
                { label: 'Gastos extra', val: formatCurrency(prof.additionalExpenses) },
                {
                  label: prof.isProfitable ? 'Beneficio estimado' : 'Desviación',
                  val: formatCurrency(prof.estimatedProfit),
                  hint: `${formatPercent(prof.marginPct)}% margen`,
                  tone: prof.isProfitable ? 'text-[#15803D]' : 'text-[#B91C1C]',
                },
              ].map((item, idx) => (
                <div
                  key={item.label}
                  className={`px-5 py-4 ${idx % 2 === 1 ? 'border-l border-[#EEF0F3] lg:border-l-0' : ''}`}
                >
                  <div className="text-[11px] font-medium text-[#8A9099]">{item.label}</div>
                  <div className={`mt-1.5 text-[18px] font-semibold font-mono tabular-nums tracking-tight ${item.tone ?? 'text-[#17191C]'}`}>
                    {item.val}
                  </div>
                  {item.hint && <div className="text-[11px] text-[#6B7280] mt-0.5">{item.hint}</div>}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                  <div>
                    <h2 className="text-sm font-semibold text-[#17191C]">Control de rentabilidad</h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      Consumo actual: {prof.budgetUtilizationPct}% del presupuesto inicial
                    </p>
                  </div>
                  <StatusText
                    label={prof.isProfitable ? 'Proyecto rentable' : 'Desviación / Pérdida'}
                    tone={prof.isProfitable ? 'positive' : 'danger'}
                  />
                </div>
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#8A9099' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                        width={40}
                      />
                      <Tooltip
                        formatter={(v) => formatCurrency(Number(v ?? 0))}
                        cursor={{ fill: '#F7F8FA' }}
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
                      <Bar dataKey="valor" radius={[6, 6, 0, 0]} maxBarSize={56}>
                        {chartData.map((d) => (
                          <Cell key={d.name} fill={d.fill} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden flex flex-col">
                {coverPhoto && (
                  <SafeImage
                    src={coverPhoto.url}
                    alt={coverPhoto.caption}
                    className="w-full aspect-[16/9] object-cover border-b border-[#EEF0F3]"
                  />
                )}
                <div className="p-5 space-y-4 flex-1">
                  <div>
                    <h2 className="text-sm font-semibold text-[#17191C]">Detalles de obra</h2>
                    <p className="text-xs text-[#6B7280] mt-1.5 leading-relaxed">
                      {selected.description || 'Sin descripción adicional.'}
                    </p>
                  </div>
                  <div className="space-y-2 text-xs pt-3 border-t border-[#EEF0F3]">
                    <div className="flex justify-between">
                      <span className="text-[#8A9099]">Inicio</span>
                      <span className="font-mono tabular-nums text-[#17191C]">{formatDate(selected.startDate)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8A9099]">Fin previsto</span>
                      <span className="font-mono tabular-nums text-[#17191C]">{formatDate(selected.endDate)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8A9099]">Responsable</span>
                      <span className="text-[#17191C] font-medium">
                        {state.team.find((m) => m.id === selected.managerId)?.name ?? '—'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8A9099]">Avance físico</span>
                      <span className="font-mono tabular-nums font-semibold text-[#17191C]">{selected.progress}%</span>
                    </div>
                  </div>
                  <ProgressRail value={selected.progress} tone={prof.isProfitable ? 'ink' : 'danger'} />
                  {selected.incidents.length > 0 && (
                    <div className="pt-3 border-t border-[#EEF0F3]">
                      <div className="text-xs font-semibold text-[#17191C] mb-2 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
                        Incidencias ({selected.incidents.length})
                      </div>
                      {selected.incidents.map((inc) => (
                        <div key={inc.id} className="text-xs text-[#4B5563] mb-2">
                          <div className="font-medium text-[#17191C]">{inc.title}</div>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">{inc.description}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab: Tasks */}
        {activeTab === 'tasks' && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6 space-y-5">
            <form
              className="flex flex-col sm:flex-row gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTaskTitle.trim()) return;
                onSaveProject(
                  {
                    ...selected,
                    tasks: [
                      ...selected.tasks,
                      {
                        id: `tsk-${Date.now()}`,
                        title: newTaskTitle.trim(),
                        assigneeId: newTaskAssignee,
                        dueDate: newTaskDue,
                        completed: false,
                        priority: 'media',
                      },
                    ],
                  },
                  false
                );
                setNewTaskTitle('');
              }}
            >
              <input
                className={`${inputCls} flex-1`}
                placeholder="Añadir nueva tarea de obra..."
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
              />
              <select
                aria-label="Asignar a"
                className={`${inputCls} sm:w-48`}
                value={newTaskAssignee}
                onChange={(e) => setNewTaskAssignee(e.target.value)}
              >
                {state.team.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Fecha límite"
                className={`${inputCls} sm:w-40`}
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
              />
              <button type="submit" className={primaryBtnCls}>
                <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
                Añadir
              </button>
            </form>

            <ul className="divide-y divide-[#EEF0F3]">
              {selected.tasks.length === 0 && (
                <li className="py-8 text-center text-xs text-[#8A9099]">No hay tareas registradas.</li>
              )}
              {selected.tasks.map((task) => {
                const assignee = state.team.find((m) => m.id === task.assigneeId);
                return (
                  <li key={task.id} className="py-3 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onSaveProject(
                          {
                            ...selected,
                            tasks: selected.tasks.map((tk) =>
                              tk.id === task.id ? { ...tk, completed: !tk.completed } : tk
                            ),
                          },
                          false
                        )
                      }
                      className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                    >
                      {task.completed ? (
                        <CheckSquare className="w-4 h-4 text-[#15803D] shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                      )}
                      <span
                        className={`text-xs font-medium truncate ${
                          task.completed ? 'line-through text-[#8A9099]' : 'text-[#17191C]'
                        }`}
                      >
                        {task.title}
                      </span>
                    </button>
                    <div className="flex items-center gap-3 text-[11px] text-[#6B7280] shrink-0">
                      <span className="hidden sm:inline">{assignee?.name ?? '—'}</span>
                      <span className="font-mono tabular-nums">{formatDate(task.dueDate)}</span>
                      <button
                        type="button"
                        aria-label={`Eliminar ${task.title}`}
                        onClick={() =>
                          onSaveProject(
                            { ...selected, tasks: selected.tasks.filter((tk) => tk.id !== task.id) },
                            false
                          )
                        }
                        className="p-1 text-[#9CA3AF] hover:text-[#B91C1C] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Tab: Materials */}
        {activeTab === 'materials' && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6 space-y-5">
            <form
              className="flex flex-col sm:flex-row gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                const qty = parseFloat(matQty);
                if (!matId || !Number.isFinite(qty) || qty <= 0) return;
                onAssignMaterial(selected.id, matId, qty);
                setMatQty('1');
              }}
            >
              <select
                aria-label="Seleccionar material"
                className={`${inputCls} flex-1`}
                value={matId}
                onChange={(e) => setMatId(e.target.value)}
              >
                {state.materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.sku} — {m.name} (Stock: {m.stock} {m.unit})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0.1"
                step="any"
                aria-label="Cantidad"
                className={`${inputCls} sm:w-28 font-mono tabular-nums`}
                value={matQty}
                onChange={(e) => setMatQty(e.target.value)}
              />
              <button type="submit" className={primaryBtnCls}>
                Asignar material
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#EEF0F3] text-[11px] font-medium text-[#6B7280]">
                    <th className="py-2.5">Material</th>
                    <th className="py-2.5">Fecha</th>
                    <th className="py-2.5 text-right">Cantidad</th>
                    <th className="py-2.5 text-right">Coste ud.</th>
                    <th className="py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF0F3]">
                  {selected.materials.map((pm) => {
                    const mat = state.materials.find((m) => m.id === pm.materialId);
                    return (
                      <tr key={pm.id}>
                        <td className="py-3 font-medium text-[#17191C]">
                          {mat?.name ?? 'Material'}
                        </td>
                        <td className="py-3 font-mono tabular-nums text-[#6B7280]">
                          {formatDate(pm.date)}
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums">
                          {pm.quantity} {mat?.unit ?? 'ud'}
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums">
                          {formatCurrency(pm.unitCost)}
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(pm.quantity * pm.unitCost)}
                        </td>
                      </tr>
                    );
                  })}
                  {selected.materials.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#8A9099]">
                        Sin materiales consumidos aún.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab: Expenses */}
        {activeTab === 'expenses' && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6 space-y-5">
            <form
              className="flex flex-col sm:flex-row gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                const amount = parseFloat(expAmount);
                if (!expConcept.trim() || !Number.isFinite(amount) || amount <= 0) return;
                onAddExpense({
                  id: `exp-${Date.now()}`,
                  date: '2026-12-27',
                  concept: expConcept.trim(),
                  category: 'Subcontratas',
                  amount,
                  projectId: selected.id,
                  paid: false,
                });
                setExpConcept('');
                setExpAmount('');
              }}
            >
              <input
                className={`${inputCls} flex-1`}
                placeholder="Concepto del gasto de obra..."
                value={expConcept}
                onChange={(e) => setExpConcept(e.target.value)}
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                className={`${inputCls} sm:w-36 font-mono tabular-nums`}
                placeholder="Importe EUR"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
              />
              <button type="submit" className={primaryBtnCls}>
                Registrar gasto
              </button>
            </form>

            <ul className="divide-y divide-[#EEF0F3]">
              {projectExpenses.map((ex) => (
                <li key={ex.id} className="py-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-[#17191C]">{ex.concept}</div>
                    <div className="text-[11px] text-[#8A9099]">{ex.category} · {formatDate(ex.date)}</div>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#17191C]">
                    {formatCurrency(ex.amount)}
                  </span>
                </li>
              ))}
              {projectExpenses.length === 0 && (
                <li className="py-8 text-center text-xs text-[#8A9099]">
                  No hay gastos adicionales vinculados a este proyecto.
                </li>
              )}
            </ul>
          </div>
        )}

        {/* Tab: Team */}
        {activeTab === 'team' && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-[#17191C] mb-4">Asignación de equipo</h2>
            <div className="divide-y divide-[#EEF0F3]">
              {state.team.map((member) => {
                const assigned = selected.teamIds.includes(member.id);
                return (
                  <div key={member.id} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <InitialsAvatar name={member.name} color={member.color} size="md" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#17191C]">{member.name}</div>
                        <div className="text-[11px] text-[#6B7280]">{member.role} · {member.specialty}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onSaveProject(
                          {
                            ...selected,
                            teamIds: assigned
                              ? selected.teamIds.filter((id) => id !== member.id)
                              : [...selected.teamIds, member.id],
                          },
                          false
                        )
                      }
                      className={assigned ? secondaryBtnCls : primaryBtnCls}
                    >
                      {assigned ? 'Quitar' : 'Asignar'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab: Photos */}
        {activeTab === 'photos' && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
            {selected.photos.length === 0 ? (
              <p className="text-xs text-[#8A9099] py-10 text-center">
                Aún no hay fotografías de obra cargadas en este proyecto.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {selected.photos.map((photo) => (
                  <figure key={photo.id} className="border border-[#E6E8EC] rounded-xl overflow-hidden bg-white">
                    <SafeImage
                      src={photo.url}
                      alt={photo.caption}
                      className="w-full aspect-[4/3] object-cover"
                    />
                    <figcaption className="p-3.5">
                      <div className="text-xs font-medium text-[#17191C]">{photo.caption}</div>
                      <div className="text-[11px] text-[#8A9099] mt-1">
                        {photo.phase} · <span className="font-mono tabular-nums">{formatDate(photo.date)}</span>
                      </div>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab: Documents */}
        {activeTab === 'documents' && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6">
            {selected.documents.length === 0 ? (
              <p className="text-xs text-[#8A9099] py-10 text-center">
                No hay documentación técnica asociada todavía.
              </p>
            ) : (
              <ul className="divide-y divide-[#EEF0F3]">
                {selected.documents.map((doc) => (
                  <li key={doc.id} className="py-3.5 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 text-[#8A9099] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium text-[#17191C] truncate">{doc.name}</div>
                        <div className="text-[11px] text-[#8A9099]">
                          {doc.category} · {doc.size} · {formatDate(doc.date)}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Operaciones y obras"
        title="Proyectos"
        subtitle={`${state.projects.length} obras gestionadas con control de costes, avances y rentabilidad en vivo`}
        actions={
          <>
            <div className="inline-flex items-center p-0.5 bg-[#EEF0F3] rounded-lg" role="group" aria-label="Modo de vista">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Vista tarjetas"
                aria-pressed={viewMode === 'grid'}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(16,17,19,0.06)]'
                    : 'text-[#6B7280] hover:text-[#17191C]'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Vista tabla"
                aria-pressed={viewMode === 'table'}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(16,17,19,0.06)]'
                    : 'text-[#6B7280] hover:text-[#17191C]'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
            <button type="button" onClick={() => setCreateOpen(true)} className={primaryBtnCls}>
              <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
              Nuevo proyecto
            </button>
          </>
        }
      />

      <MetricStrip
        className="mb-5"
        items={[
          {
            label: 'Obras activas',
            value: String(metrics.activeCount),
            hint: `${metrics.inProgressCount} en curso · ${metrics.scheduledCount} prog.`,
          },
          {
            label: 'Presupuesto contratado',
            value: formatCurrency(metrics.totalBudget),
            hint: 'Suma total cartera',
          },
          {
            label: 'Margen medio est.',
            value: `${formatPercent(metrics.avgMargin)}%`,
            tone: metrics.avgMargin >= 20 ? 'positive' : metrics.avgMargin >= 0 ? 'default' : 'danger',
            hint: 'Coste real vs presupuesto',
          },
          {
            label: 'Con desviación',
            value: String(metrics.overBudgetCount),
            tone: metrics.overBudgetCount > 0 ? 'danger' : 'positive',
            hint: metrics.overBudgetCount > 0 ? 'Requieren revisión' : 'Todas en objetivo',
          },
        ]}
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-5">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar obra, código o cliente..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-lg focus:outline-none focus:border-[#17191C]"
          />
        </div>
        <SegmentedFilter
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'Todos', count: state.projects.length },
            ...(Object.keys(t.projectStatus) as ProjectStatus[]).map((st) => ({
              value: st,
              label: t.projectStatus[st],
              count: state.projects.filter((p) => p.status === st).length,
            })),
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No hay proyectos"
          description="Crea una nueva obra o convierte un presupuesto aceptado."
          actionLabel="Nuevo proyecto"
          onAction={() => setCreateOpen(true)}
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((project) => {
            const client = state.clients.find((c) => c.id === project.clientId);
            const prof = calculateProjectProfitability(project, state.expenses);
            const cover = project.photos[0];
            return (
              <button
                key={project.id}
                type="button"
                onClick={() => {
                  setSelectedId(project.id);
                  setActiveTab('overview');
                }}
                className="text-left bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden hover:border-[#BFC5CF] transition-colors flex flex-col cursor-pointer"
              >
                {cover ? (
                  <SafeImage
                    src={cover.url}
                    alt={cover.caption}
                    className="w-full aspect-[16/9] object-cover border-b border-[#EEF0F3]"
                  />
                ) : (
                  <div className="w-full h-1.5 bg-[#EEF0F3]">
                    <div
                      className={`h-full ${prof.isProfitable ? 'bg-[#17191C]' : 'bg-[#DC2626]'}`}
                      style={{ width: `${Math.min(100, project.progress)}%` }}
                    />
                  </div>
                )}
                <div className="p-5 flex flex-col flex-1 w-full">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono tabular-nums text-[#8A9099]">{project.code}</span>
                    <StatusText label={t.projectStatus[project.status]} tone={STATUS_TONE[project.status]} />
                  </div>
                  <h2 className="mt-2 text-[14px] font-semibold text-[#17191C] leading-snug">
                    {project.name}
                  </h2>
                  <p className="mt-1 text-xs text-[#6B7280] truncate">
                    {client?.name ?? 'Cliente'} · {project.specialty}
                  </p>
                  <div className="mt-2 flex items-center gap-1 text-[11px] text-[#8A9099] truncate">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span className="truncate">{project.address}</span>
                  </div>

                  <div className="mt-auto pt-4">
                    <div className="pt-3 border-t border-[#EEF0F3] grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <div className="text-[11px] text-[#8A9099]">Presupuesto</div>
                        <div className="font-mono tabular-nums font-semibold text-[#17191C]">
                          {formatCurrency(prof.budget)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-[#8A9099]">Margen est.</div>
                        <div
                          className={`font-mono tabular-nums font-semibold ${
                            prof.isProfitable ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {formatPercent(prof.marginPct)}%
                        </div>
                      </div>
                    </div>

                    <div className="mt-3">
                      <div className="flex justify-between text-[11px] text-[#8A9099] mb-1">
                        <span>Avance</span>
                        <span className="font-mono tabular-nums">{project.progress}%</span>
                      </div>
                      <ProgressRail
                        value={project.progress}
                        tone={!prof.isProfitable ? 'danger' : project.status === 'in_progress' ? 'accent' : 'ink'}
                      />
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F7F8FA] border-b border-[#EEF0F3] text-[11px] font-medium text-[#6B7280]">
                  <th className="px-4 py-3">Obra</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Especialidad</th>
                  <th className="px-4 py-3 text-right">Presupuesto</th>
                  <th className="px-4 py-3 text-right">Margen</th>
                  <th className="px-4 py-3 w-36">Avance</th>
                  <th className="px-4 py-3">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F3] text-xs">
                {filtered.map((project) => {
                  const client = state.clients.find((c) => c.id === project.clientId);
                  const prof = calculateProjectProfitability(project, state.expenses);
                  return (
                    <tr
                      key={project.id}
                      onClick={() => {
                        setSelectedId(project.id);
                        setActiveTab('overview');
                      }}
                      className="hover:bg-[#FAFBFD] cursor-pointer"
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-[#17191C]">{project.name}</div>
                        <div className="text-[11px] font-mono tabular-nums text-[#8A9099]">{project.code}</div>
                      </td>
                      <td className="px-4 py-3.5 text-[#4B5563]">{client?.name ?? 'Cliente'}</td>
                      <td className="px-4 py-3.5 text-[#6B7280] whitespace-nowrap">{project.specialty}</td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium text-[#17191C] whitespace-nowrap">
                        {formatCurrency(prof.budget)}
                      </td>
                      <td
                        className={`px-4 py-3.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          prof.isProfitable ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {formatPercent(prof.marginPct)}%
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2 min-w-[110px]">
                          <ProgressRail
                            value={project.progress}
                            tone={!prof.isProfitable ? 'danger' : project.status === 'in_progress' ? 'accent' : 'ink'}
                          />
                          <span className="font-mono tabular-nums text-[11px] text-[#6B7280] w-8 text-right">
                            {project.progress}%
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <StatusText label={t.projectStatus[project.status]} tone={STATUS_TONE[project.status]} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* New Project Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nuevo proyecto"
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setCreateOpen(false)} className={secondaryBtnCls}>
              Cancelar
            </button>
            <button type="submit" form="np-form" className={primaryBtnCls}>
              Crear proyecto
            </button>
          </>
        }
      >
        <form id="np-form" onSubmit={handleCreateProject} className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="np-name">Nombre del proyecto *</label>
            <input
              id="np-name"
              required
              className={inputCls}
              value={npName}
              onChange={(e) => setNpName(e.target.value)}
              placeholder="Ej. Reforma baño oficina Salamanca"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="np-client">Cliente</label>
              <select id="np-client" className={inputCls} value={npClient} onChange={(e) => setNpClient(e.target.value)}>
                {state.clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="np-spec">Especialidad</label>
              <select id="np-spec" className={inputCls} value={npSpecialty} onChange={(e) => setNpSpecialty(e.target.value as Specialty)}>
                {SPECIALTIES.map((sp) => (
                  <option key={sp} value={sp}>{sp}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="np-addr">Dirección de la obra</label>
            <input id="np-addr" className={inputCls} value={npAddress} onChange={(e) => setNpAddress(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="np-budget">Presupuesto (EUR)</label>
              <input id="np-budget" type="number" min="0" step="100" className={`${inputCls} font-mono`} value={npBudget} onChange={(e) => setNpBudget(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="np-mgr">Responsable</label>
              <select id="np-mgr" className={inputCls} value={npManager} onChange={(e) => setNpManager(e.target.value)}>
                {state.team.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
