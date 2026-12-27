import React, { useEffect, useState } from 'react';
import type {
  ActivityEntry,
  AIMessage,
  Client,
  CompanyProfile,
  Estimate,
  Expense,
  ForgeWorkspaceState,
  Invoice,
  Language,
  Material,
  NavModule,
  PaymentRecord,
  Project,
  PurchaseOrder,
  PurchaseStatus,
  ScheduleEvent,
  Supplier,
  TeamMember,
} from './types/forge';
import {
  loadWorkspaceState,
  resetWorkspaceState,
  saveWorkspaceState,
} from './services/storage';
import { AuthProvider } from './contexts/AuthContext';
import {
  calculateDocumentTotals,
  calculatePurchaseTotal,
  deriveInvoiceStatus,
  formatCurrency,
  generateNextNumber,
} from './utils/calculations';
import { AppShell, type QuickCreateAction } from './components/layout/AppShell';
import { OverviewModule } from './components/modules/OverviewModule';
import { ClientsModule } from './components/modules/ClientsModule';
import { EstimatesModule } from './components/modules/EstimatesModule';
import { InvoicesModule } from './components/modules/InvoicesModule';
import { ProjectsModule } from './components/modules/ProjectsModule';
import { MaterialsModule } from './components/modules/MaterialsModule';
import { PurchasesModule } from './components/modules/PurchasesModule';
import { ScheduleModule } from './components/modules/ScheduleModule';
import { TeamModule } from './components/modules/TeamModule';
import { FinanceModule } from './components/modules/FinanceModule';
import { ForgeAIModule } from './components/modules/ForgeAIModule';
import { SettingsModule } from './components/modules/SettingsModule';

function appendActivity(
  state: ForgeWorkspaceState,
  entry: Omit<ActivityEntry, 'id' | 'timestamp'>
): ActivityEntry[] {
  const newEntry: ActivityEntry = {
    ...entry,
    id: `act-${Date.now()}-${Math.floor(Math.random() * 100)}`,
    timestamp: 'Ahora',
  };
  return [newEntry, ...state.activity].slice(0, 20);
}

export default function App() {
  const [state, setState] = useState<ForgeWorkspaceState>(() => loadWorkspaceState());
  const [activeModule, setActiveModule] = useState<NavModule>('overview');
  const [toast, setToast] = useState<string | null>(null);

  // Cross-module focus targets & quick create triggers
  const [focusClientId, setFocusClientId] = useState<string | null>(null);
  const [focusEstimateId, setFocusEstimateId] = useState<string | null>(null);
  const [focusInvoiceId, setFocusInvoiceId] = useState<string | null>(null);
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null);
  const [pendingCreate, setPendingCreate] = useState<QuickCreateAction | null>(null);

  useEffect(() => {
    saveWorkspaceState(state);
  }, [state]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const navigate = (mod: NavModule) => {
    setActiveModule(mod);
  };

  const handleQuickCreate = (action: QuickCreateAction) => {
    setPendingCreate(action);
    if (action === 'client') setActiveModule('clients');
    if (action === 'estimate') setActiveModule('estimates');
    if (action === 'invoice') setActiveModule('invoices');
    if (action === 'project') setActiveModule('projects');
    if (action === 'expense') setActiveModule('finance');
    if (action === 'task') setActiveModule('schedule');
  };

  const handleSearchSelect = (mod: NavModule, id?: string) => {
    setActiveModule(mod);
    if (!id) return;
    if (mod === 'clients') setFocusClientId(id);
    if (mod === 'estimates') setFocusEstimateId(id);
    if (mod === 'invoices') setFocusInvoiceId(id);
    if (mod === 'projects') setFocusProjectId(id);
  };

  // --- Clients ---
  const handleSaveClient = (client: Client, isNew: boolean) => {
    setState((prev) => ({
      ...prev,
      clients: isNew
        ? [client, ...prev.clients]
        : prev.clients.map((c) => (c.id === client.id ? client : c)),
      activity: appendActivity(prev, {
        type: 'client',
        title: isNew ? `Nuevo cliente: ${client.name}` : `Cliente actualizado: ${client.name}`,
        detail: `${client.type} · ${client.city}`,
        entityModule: 'clients',
      }),
    }));
    showToast(isNew ? 'Cliente creado correctamente.' : 'Cliente actualizado.');
  };

  const handleDeleteClient = (clientId: string) => {
    setState((prev) => ({
      ...prev,
      clients: prev.clients.filter((c) => c.id !== clientId),
    }));
    showToast('Cliente eliminado.');
  };

  // --- Estimates ---
  const handleSaveEstimate = (estimate: Estimate, isNew: boolean) => {
    const total = calculateDocumentTotals(estimate.items).total;
    setState((prev) => ({
      ...prev,
      estimates: isNew
        ? [estimate, ...prev.estimates]
        : prev.estimates.map((e) => (e.id === estimate.id ? estimate : e)),
      activity: appendActivity(prev, {
        type: 'estimate',
        title: `${isNew ? 'Presupuesto creado' : 'Presupuesto actualizado'}: ${estimate.number}`,
        detail: `${estimate.title} · ${formatCurrency(total)}`,
        entityModule: 'estimates',
      }),
    }));
    showToast(`Presupuesto ${estimate.number} guardado.`);
  };

  const handleDeleteEstimate = (estimateId: string) => {
    setState((prev) => ({
      ...prev,
      estimates: prev.estimates.filter((e) => e.id !== estimateId),
    }));
    showToast('Presupuesto eliminado.');
  };

  const handleConvertEstimateToProject = (estimate: Estimate) => {
    const taxableBase = calculateDocumentTotals(estimate.items).taxableBase;
    const code = generateNextNumber(
      'OB',
      state.projects.map((p) => p.code)
    );
    const client = state.clients.find((c) => c.id === estimate.clientId);
    const newProject: Project = {
      id: `prj-${Date.now()}`,
      code,
      name: estimate.title,
      clientId: estimate.clientId,
      address: client?.address ?? 'Madrid',
      specialty: 'Reformas',
      startDate: '2026-12-28',
      endDate: '2027-02-15',
      managerId: state.team[0]?.id ?? 'emp-1',
      budget: taxableBase,
      hoursWorked: 0,
      laborHourlyRate: 35,
      status: 'scheduled',
      progress: 0,
      description: estimate.description,
      teamIds: [state.team[0]?.id ?? 'emp-1'],
      tasks: estimate.items.slice(0, 4).map((it, idx) => ({
        id: `tsk-${Date.now()}-${idx}`,
        title: it.description || `Partida ${idx + 1}`,
        assigneeId: state.team[0]?.id ?? 'emp-1',
        dueDate: '2027-01-15',
        completed: false,
        priority: 'media',
      })),
      materials: [],
      photos: [],
      incidents: [],
      documents: [],
      estimateId: estimate.id,
    };

    setState((prev) => ({
      ...prev,
      projects: [newProject, ...prev.projects],
      estimates: prev.estimates.map((e) =>
        e.id === estimate.id ? { ...e, status: 'accepted', convertedProjectId: newProject.id } : e
      ),
      activity: appendActivity(prev, {
        type: 'project',
        title: `Proyecto creado desde ${estimate.number}`,
        detail: `${code} — ${newProject.name}`,
        entityModule: 'projects',
      }),
    }));
    setFocusProjectId(newProject.id);
    setActiveModule('projects');
    showToast(`Convertido en proyecto ${code}.`);
  };

  // --- Invoices ---
  const handleSaveInvoice = (invoice: Invoice, isNew: boolean) => {
    const derived = deriveInvoiceStatus(invoice);
    const saved: Invoice = { ...invoice, status: derived };
    setState((prev) => ({
      ...prev,
      invoices: isNew
        ? [saved, ...prev.invoices]
        : prev.invoices.map((i) => (i.id === saved.id ? saved : i)),
      activity: appendActivity(prev, {
        type: 'invoice',
        title: `${isNew ? 'Factura creada' : 'Factura actualizada'}: ${saved.number}`,
        detail: formatCurrency(calculateDocumentTotals(saved.items).total),
        entityModule: 'invoices',
      }),
    }));
    showToast(`Factura ${saved.number} guardada.`);
  };

  const handleDeleteInvoice = (invoiceId: string) => {
    setState((prev) => ({
      ...prev,
      invoices: prev.invoices.filter((i) => i.id !== invoiceId),
    }));
    showToast('Factura eliminada.');
  };

  const handleRegisterPayment = (invoiceId: string, payment: PaymentRecord) => {
    setState((prev) => {
      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== invoiceId) return inv;
        const updated: Invoice = {
          ...inv,
          status: inv.status === 'draft' ? 'issued' : inv.status,
          payments: [...inv.payments, payment],
        };
        return { ...updated, status: deriveInvoiceStatus(updated) };
      });
      const target = prev.invoices.find((i) => i.id === invoiceId);
      return {
        ...prev,
        invoices: nextInvoices,
        activity: appendActivity(prev, {
          type: 'payment',
          title: `Pago recibido: ${formatCurrency(payment.amount)}`,
          detail: `${target?.number ?? 'Factura'} · ${payment.method}`,
          entityModule: 'invoices',
        }),
      };
    });
    showToast(`Pago de ${formatCurrency(payment.amount)} registrado.`);
  };

  // --- Projects ---
  const handleSaveProject = (project: Project, isNew: boolean) => {
    setState((prev) => ({
      ...prev,
      projects: isNew
        ? [project, ...prev.projects]
        : prev.projects.map((p) => (p.id === project.id ? project : p)),
      activity: isNew
        ? appendActivity(prev, {
            type: 'project',
            title: `Nuevo proyecto: ${project.code}`,
            detail: project.name,
            entityModule: 'projects',
          })
        : prev.activity,
    }));
    if (isNew) showToast(`Proyecto ${project.code} creado.`);
  };

  const handleDeleteProject = (projectId: string) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.filter((p) => p.id !== projectId),
    }));
    showToast('Proyecto eliminado.');
  };

  const handleAssignMaterialToProject = (projectId: string, materialId: string, quantity: number) => {
    setState((prev) => {
      const mat = prev.materials.find((m) => m.id === materialId);
      const prj = prev.projects.find((p) => p.id === projectId);
      if (!mat || !prj) return prev;
      return {
        ...prev,
        projects: prev.projects.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                materials: [
                  {
                    id: `pm-${Date.now()}`,
                    materialId,
                    quantity,
                    unitCost: mat.costPrice,
                    date: '2026-12-27',
                  },
                  ...p.materials,
                ],
              }
        ),
        materials: prev.materials.map((m) =>
          m.id !== materialId
            ? m
            : {
                ...m,
                stock: Math.max(0, m.stock - quantity),
                movements: [
                  {
                    id: `mv-${Date.now()}`,
                    date: '2026-12-27',
                    type: 'salida',
                    quantity: -quantity,
                    reason: `Consumo en ${prj.code}`,
                    projectId,
                  },
                  ...m.movements,
                ],
              }
        ),
      };
    });
    showToast('Material asignado al proyecto y descontado de almacén.');
  };

  // --- Materials ---
  const handleSaveMaterial = (material: Material, isNew: boolean) => {
    setState((prev) => ({
      ...prev,
      materials: isNew
        ? [material, ...prev.materials]
        : prev.materials.map((m) => (m.id === material.id ? material : m)),
    }));
    showToast(isNew ? 'Material añadido.' : 'Material actualizado.');
  };

  const handleDeleteMaterial = (materialId: string) => {
    setState((prev) => ({
      ...prev,
      materials: prev.materials.filter((m) => m.id !== materialId),
    }));
    showToast('Material eliminado.');
  };

  const handleAdjustStock = (materialId: string, delta: number, reason: string, projectId?: string) => {
    if (delta < 0 && projectId) {
      handleAssignMaterialToProject(projectId, materialId, Math.abs(delta));
      return;
    }
    setState((prev) => ({
      ...prev,
      materials: prev.materials.map((m) =>
        m.id !== materialId
          ? m
          : {
              ...m,
              stock: Math.max(0, m.stock + delta),
              movements: [
                {
                  id: `mv-${Date.now()}`,
                  date: '2026-12-27',
                  type: delta >= 0 ? 'entrada' : 'salida',
                  quantity: delta,
                  reason,
                  projectId,
                },
                ...m.movements,
              ],
            }
      ),
    }));
    showToast('Movimiento de stock aplicado.');
  };

  // --- Purchases ---
  const handleSaveSupplier = (supplier: Supplier) => {
    setState((prev) => ({
      ...prev,
      suppliers: [supplier, ...prev.suppliers],
    }));
    showToast('Proveedor añadido.');
  };

  const handleSavePurchase = (po: PurchaseOrder) => {
    setState((prev) => ({
      ...prev,
      purchases: [po, ...prev.purchases],
      activity: appendActivity(prev, {
        type: 'purchase',
        title: `Compra registrada: ${po.number}`,
        detail: formatCurrency(calculatePurchaseTotal(po)),
        entityModule: 'purchases',
      }),
    }));
    showToast(`Compra ${po.number} registrada.`);
  };

  const handleUpdatePurchaseStatus = (poId: string, status: PurchaseStatus) => {
    setState((prev) => ({
      ...prev,
      purchases: prev.purchases.map((p) => (p.id === poId ? { ...p, status } : p)),
    }));
    showToast('Estado de compra actualizado.');
  };

  // --- Schedule ---
  const handleSaveEvent = (event: ScheduleEvent, isNew: boolean) => {
    setState((prev) => ({
      ...prev,
      schedule: isNew
        ? [event, ...prev.schedule]
        : prev.schedule.map((e) => (e.id === event.id ? event : e)),
    }));
    showToast(isNew ? 'Trabajo añadido a la agenda.' : 'Cita actualizada.');
  };

  const handleDeleteEvent = (eventId: string) => {
    setState((prev) => ({
      ...prev,
      schedule: prev.schedule.filter((e) => e.id !== eventId),
    }));
    showToast('Trabajo eliminado de la agenda.');
  };

  // --- Team ---
  const handleUpdateMemberStatus = (memberId: string, status: TeamMember['status']) => {
    setState((prev) => ({
      ...prev,
      team: prev.team.map((m) => (m.id === memberId ? { ...m, status } : m)),
    }));
  };

  // --- Finance ---
  const handleAddExpense = (expense: Expense) => {
    setState((prev) => ({
      ...prev,
      expenses: [expense, ...prev.expenses],
      activity: appendActivity(prev, {
        type: 'expense',
        title: `Gasto registrado: ${expense.concept}`,
        detail: `${expense.category} · ${formatCurrency(expense.amount)}`,
        entityModule: 'finance',
      }),
    }));
    showToast('Gasto registrado.');
  };

  // --- AI ---
  const handleAppendAIMessages = (msgs: AIMessage[]) => {
    setState((prev) => ({
      ...prev,
      aiHistory: [...prev.aiHistory, ...msgs],
    }));
  };

  const handleSaveSuggestedEstimate = (estimate: Estimate) => {
    handleSaveEstimate(estimate, true);
    setFocusEstimateId(estimate.id);
    setActiveModule('estimates');
  };

  // --- Settings / Shell ---
  const handleUpdateCompany = (company: CompanyProfile) => {
    setState((prev) => ({
      ...prev,
      companies: prev.companies.map((c) => (c.id === company.id ? company : c)),
    }));
    showToast('Configuración de empresa guardada.');
  };

  const handleChangeLanguage = (language: Language) => {
    setState((prev) => ({ ...prev, language }));
    showToast(language === 'es' ? 'Idioma: Español' : 'Language: English');
  };

  const handleResetDemo = () => {
    const fresh = resetWorkspaceState();
    setState(fresh);
    setActiveModule('overview');
    showToast('Datos de demostración restaurados.');
  };

  return (
    <AuthProvider>
      <AppShell
      state={state}
      activeModule={activeModule}
      onNavigate={navigate}
      onQuickCreate={handleQuickCreate}
      onSwitchCompany={(companyId) => {
        setState((prev) => ({ ...prev, activeCompanyId: companyId }));
        const name = state.companies.find((c) => c.id === companyId)?.name;
        if (name) showToast(`Empresa activa: ${name}`);
      }}
      onMarkNotificationsRead={() =>
        setState((prev) => ({
          ...prev,
          notifications: prev.notifications.map((n) => ({ ...n, read: true })),
        }))
      }
      onSearchSelect={handleSearchSelect}
    >
      {activeModule === 'overview' && (
        <OverviewModule
          state={state}
          onNavigate={navigate}
          onOpenProject={(id) => {
            setFocusProjectId(id);
            setActiveModule('projects');
          }}
          onQuickEstimate={() => handleQuickCreate('estimate')}
        />
      )}

      {activeModule === 'clients' && (
        <ClientsModule
          state={state}
          initialSelectedId={focusClientId}
          openCreateModal={pendingCreate === 'client'}
          onConsumeCreateModal={() => setPendingCreate(null)}
          onSaveClient={handleSaveClient}
          onDeleteClient={handleDeleteClient}
          onOpenProject={(id) => {
            setFocusProjectId(id);
            setActiveModule('projects');
          }}
          onOpenEstimate={(id) => {
            setFocusEstimateId(id);
            setActiveModule('estimates');
          }}
          onOpenInvoice={(id) => {
            setFocusInvoiceId(id);
            setActiveModule('invoices');
          }}
        />
      )}

      {activeModule === 'estimates' && (
        <EstimatesModule
          state={state}
          initialOpenId={focusEstimateId}
          openCreate={pendingCreate === 'estimate'}
          onConsumeCreate={() => setPendingCreate(null)}
          onSaveEstimate={handleSaveEstimate}
          onDeleteEstimate={handleDeleteEstimate}
          onConvertToProject={handleConvertEstimateToProject}
          onNotify={showToast}
        />
      )}

      {activeModule === 'invoices' && (
        <InvoicesModule
          state={state}
          initialOpenId={focusInvoiceId}
          openCreate={pendingCreate === 'invoice'}
          onConsumeCreate={() => setPendingCreate(null)}
          onSaveInvoice={handleSaveInvoice}
          onDeleteInvoice={handleDeleteInvoice}
          onRegisterPayment={handleRegisterPayment}
        />
      )}

      {activeModule === 'projects' && (
        <ProjectsModule
          state={state}
          initialProjectId={focusProjectId}
          openCreate={pendingCreate === 'project'}
          onConsumeCreate={() => setPendingCreate(null)}
          onSaveProject={handleSaveProject}
          onDeleteProject={handleDeleteProject}
          onAddExpense={handleAddExpense}
          onAssignMaterial={handleAssignMaterialToProject}
        />
      )}

      {activeModule === 'materials' && (
        <MaterialsModule
          state={state}
          onSaveMaterial={handleSaveMaterial}
          onDeleteMaterial={handleDeleteMaterial}
          onAdjustStock={handleAdjustStock}
        />
      )}

      {activeModule === 'purchases' && (
        <PurchasesModule
          state={state}
          onSaveSupplier={handleSaveSupplier}
          onSavePurchase={handleSavePurchase}
          onUpdatePurchaseStatus={handleUpdatePurchaseStatus}
        />
      )}

      {activeModule === 'schedule' && (
        <ScheduleModule
          state={state}
          openCreate={pendingCreate === 'task'}
          onConsumeCreate={() => setPendingCreate(null)}
          onSaveEvent={handleSaveEvent}
          onDeleteEvent={handleDeleteEvent}
        />
      )}

      {activeModule === 'team' && (
        <TeamModule
          state={state}
          onUpdateMemberStatus={handleUpdateMemberStatus}
          onOpenProject={(id) => {
            setFocusProjectId(id);
            setActiveModule('projects');
          }}
        />
      )}

      {activeModule === 'finance' && (
        <FinanceModule
          state={state}
          openCreateExpense={pendingCreate === 'expense'}
          onConsumeCreateExpense={() => setPendingCreate(null)}
          onAddExpense={handleAddExpense}
        />
      )}

      {activeModule === 'ai' && (
        <ForgeAIModule
          state={state}
          onAppendMessages={handleAppendAIMessages}
          onSaveSuggestedEstimate={handleSaveSuggestedEstimate}
        />
      )}

      {activeModule === 'settings' && (
        <SettingsModule
          state={state}
          onUpdateCompany={handleUpdateCompany}
          onChangeLanguage={handleChangeLanguage}
          onResetDemo={handleResetDemo}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 right-5 z-50 px-4 py-2.5 bg-[#17191C] text-white text-xs font-medium rounded-lg shadow-lg border border-white/10 no-print"
        >
          {toast}
        </div>
      )}
      </AppShell>
    </AuthProvider>
  );
}
