import type {
  EstimateStatus,
  InvoiceStatus,
  Language,
  NavModule,
  ProjectStatus,
} from '../types/forge';

type Dict = {
  nav: Record<NavModule, string>;
  common: {
    searchPlaceholder: string;
    quickCreate: string;
    save: string;
    cancel: string;
    delete: string;
    edit: string;
    close: string;
    create: string;
    actions: string;
    all: string;
    noResults: string;
    confirmDelete: string;
    demoNote: string;
    back: string;
    exportPdf: string;
  };
  quickCreateMenu: {
    client: string;
    estimate: string;
    invoice: string;
    project: string;
    expense: string;
    task: string;
  };
  estimateStatus: Record<EstimateStatus, string>;
  invoiceStatus: Record<InvoiceStatus, string>;
  projectStatus: Record<ProjectStatus, string>;
};

export const translations: Record<Language, Dict> = {
  es: {
    nav: {
      overview: 'Resumen',
      clients: 'Clientes',
      estimates: 'Presupuestos',
      invoices: 'Facturas',
      projects: 'Proyectos',
      materials: 'Materiales',
      purchases: 'Compras',
      schedule: 'Agenda',
      team: 'Equipo',
      finance: 'Finanzas',
      ai: 'FORGE AI',
      settings: 'Ajustes',
    },
    common: {
      searchPlaceholder: 'Buscar clientes, obras, facturas...',
      quickCreate: 'Crear',
      save: 'Guardar',
      cancel: 'Cancelar',
      delete: 'Eliminar',
      edit: 'Editar',
      close: 'Cerrar',
      create: 'Nuevo',
      actions: 'Acciones',
      all: 'Todos',
      noResults: 'No se encontraron resultados con estos filtros.',
      confirmDelete: 'Esta acción no se puede deshacer. ¿Deseas continuar?',
      demoNote: 'Entorno de demostración · No homologado para VeriFactu.',
      back: 'Volver',
      exportPdf: 'Generar PDF',
    },
    quickCreateMenu: {
      client: 'Nuevo cliente',
      estimate: 'Nuevo presupuesto',
      invoice: 'Nueva factura',
      project: 'Nuevo proyecto',
      expense: 'Nuevo gasto',
      task: 'Nueva tarea',
    },
    estimateStatus: {
      draft: 'Borrador',
      sent: 'Enviado',
      accepted: 'Aceptado',
      rejected: 'Rechazado',
      expired: 'Caducado',
    },
    invoiceStatus: {
      draft: 'Borrador',
      issued: 'Emitida',
      partially_paid: 'Pago parcial',
      paid: 'Cobrada',
      overdue: 'Vencida',
    },
    projectStatus: {
      pending: 'Pendiente',
      scheduled: 'Programado',
      in_progress: 'En curso',
      paused: 'Pausado',
      completed: 'Completado',
    },
  },
  en: {
    nav: {
      overview: 'Overview',
      clients: 'Clients',
      estimates: 'Estimates',
      invoices: 'Invoices',
      projects: 'Projects',
      materials: 'Materials',
      purchases: 'Purchases',
      schedule: 'Schedule',
      team: 'Team',
      finance: 'Finance',
      ai: 'FORGE AI',
      settings: 'Settings',
    },
    common: {
      searchPlaceholder: 'Search clients, projects, invoices...',
      quickCreate: 'Create',
      save: 'Save',
      cancel: 'Cancel',
      delete: 'Delete',
      edit: 'Edit',
      close: 'Close',
      create: 'New',
      actions: 'Actions',
      all: 'All',
      noResults: 'No results match these filters.',
      confirmDelete: 'This action cannot be undone. Continue?',
      demoNote: 'Demo environment · Not certified for fiscal e-invoicing.',
      back: 'Back',
      exportPdf: 'Generate PDF',
    },
    quickCreateMenu: {
      client: 'New client',
      estimate: 'New estimate',
      invoice: 'New invoice',
      project: 'New project',
      expense: 'New expense',
      task: 'New task',
    },
    estimateStatus: {
      draft: 'Draft',
      sent: 'Sent',
      accepted: 'Accepted',
      rejected: 'Rejected',
      expired: 'Expired',
    },
    invoiceStatus: {
      draft: 'Draft',
      issued: 'Issued',
      partially_paid: 'Partially paid',
      paid: 'Paid',
      overdue: 'Overdue',
    },
    projectStatus: {
      pending: 'Pending',
      scheduled: 'Scheduled',
      in_progress: 'In progress',
      paused: 'Paused',
      completed: 'Completed',
    },
  },
};
