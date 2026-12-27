export type NavModule =
  | 'overview'
  | 'clients'
  | 'estimates'
  | 'invoices'
  | 'projects'
  | 'materials'
  | 'purchases'
  | 'schedule'
  | 'team'
  | 'finance'
  | 'ai'
  | 'settings';

export type Language = 'es' | 'en';

export type Specialty =
  | 'Electricidad'
  | 'Fontanería'
  | 'Reformas'
  | 'Climatización'
  | 'Albañilería'
  | 'Mantenimiento';

export type ClientType = 'Particular' | 'Empresa' | 'Comunidad' | 'Inmobiliaria';

export interface Client {
  id: string;
  name: string;
  taxId: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  type: ClientType;
  notes: string;
  createdAt: string;
}

export type EstimateStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired';

export type LineItemKind = 'material' | 'labor' | 'service';

export interface LineItem {
  id: string;
  kind: LineItemKind;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  vatRate: number; // e.g., 21, 10, 4, 0
}

export interface Estimate {
  id: string;
  number: string;
  clientId: string;
  title: string;
  description: string;
  issueDate: string;
  validUntil: string;
  status: EstimateStatus;
  items: LineItem[];
  notes: string;
  convertedProjectId?: string;
}

export type InvoiceStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue';

export interface PaymentRecord {
  id: string;
  date: string;
  amount: number;
  method: 'Transferencia' | 'Tarjeta' | 'Efectivo' | 'Domiciliación';
  reference: string;
}

export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  projectId?: string;
  estimateId?: string;
  issueDate: string;
  dueDate: string;
  status: InvoiceStatus;
  items: LineItem[];
  payments: PaymentRecord[];
  notes: string;
}

export type ProjectStatus = 'pending' | 'scheduled' | 'in_progress' | 'paused' | 'completed';

export interface ProjectTask {
  id: string;
  title: string;
  assigneeId: string;
  dueDate: string;
  completed: boolean;
  priority: 'alta' | 'media' | 'baja';
}

export interface ProjectMaterialUsage {
  id: string;
  materialId: string;
  quantity: number;
  unitCost: number;
  date: string;
}

export interface ProjectPhoto {
  id: string;
  url: string;
  caption: string;
  date: string;
  phase: 'Antes' | 'Ejecución' | 'Entrega';
}

export interface ProjectIncident {
  id: string;
  title: string;
  severity: 'alta' | 'media' | 'baja';
  status: 'abierta' | 'resuelta';
  date: string;
  description: string;
}

export interface ProjectDocument {
  id: string;
  name: string;
  category: 'Plano' | 'Licencia' | 'Contrato' | 'Certificado' | 'Parte';
  size: string;
  date: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  clientId: string;
  address: string;
  specialty: Specialty;
  startDate: string;
  endDate: string;
  managerId: string;
  budget: number;
  hoursWorked: number;
  laborHourlyRate: number;
  status: ProjectStatus;
  progress: number; // 0-100
  description: string;
  teamIds: string[];
  tasks: ProjectTask[];
  materials: ProjectMaterialUsage[];
  photos: ProjectPhoto[];
  incidents: ProjectIncident[];
  documents: ProjectDocument[];
  estimateId?: string;
}

export type MaterialCategory =
  | 'Eléctrico'
  | 'Fontanería'
  | 'Cerámica y Acabados'
  | 'Climatización'
  | 'Construcción'
  | 'Ferretería y Herramienta';

export interface MaterialMovement {
  id: string;
  date: string;
  type: 'entrada' | 'salida' | 'ajuste';
  quantity: number;
  reason: string;
  projectId?: string;
}

export interface Material {
  id: string;
  sku: string;
  name: string;
  category: MaterialCategory;
  supplierId: string;
  costPrice: number;
  salePrice: number;
  stock: number;
  minStock: number;
  unit: string;
  movements: MaterialMovement[];
}

export interface Supplier {
  id: string;
  name: string;
  taxId: string;
  category: MaterialCategory;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  paymentTerms: string;
  notes: string;
}

export interface PurchaseOrderItem {
  id: string;
  materialId?: string;
  description: string;
  quantity: number;
  unitCost: number;
}

export type PurchaseStatus = 'borrador' | 'pedido' | 'recibido' | 'facturado';

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  projectId?: string;
  date: string;
  invoiceRef?: string;
  status: PurchaseStatus;
  items: PurchaseOrderItem[];
  notes: string;
}

export interface ScheduleEvent {
  id: string;
  title: string;
  projectId?: string;
  clientId?: string;
  specialty: Specialty;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  address: string;
  assigneeIds: string[];
  status: 'programado' | 'en_curso' | 'completado' | 'cancelado';
  notes: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  specialty: Specialty;
  phone: string;
  email: string;
  hourlyCost: number;
  status: 'activo' | 'en_obra' | 'ausente';
  hoursThisMonth: number;
  initials: string;
  color: string;
}

export type ExpenseCategory =
  | 'Materiales'
  | 'Subcontratas'
  | 'Vehículos y Combustible'
  | 'Herramientas y Equipos'
  | 'Seguros y Gestoría'
  | 'Nóminas'
  | 'Alquiler y Suministros';

export interface Expense {
  id: string;
  date: string;
  concept: string;
  category: ExpenseCategory;
  amount: number;
  projectId?: string;
  supplierId?: string;
  invoiceRef?: string;
  paid: boolean;
}

export interface ActivityEntry {
  id: string;
  type: 'client' | 'estimate' | 'invoice' | 'payment' | 'project' | 'purchase' | 'expense';
  title: string;
  detail: string;
  timestamp: string;
  entityModule: NavModule;
}

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  time: string;
  read: boolean;
  module: NavModule;
}

export interface CompanyProfile {
  id: string;
  name: string;
  legalName: string;
  taxId: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  iban: string;
  defaultVat: number;
  estimatePrefix: string;
  invoicePrefix: string;
  branchLabel: string;
}

export interface AIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  suggestedEstimate?: {
    title: string;
    description: string;
    items: Omit<LineItem, 'id'>[];
  };
}

export interface ForgeWorkspaceState {
  activeCompanyId: string;
  companies: CompanyProfile[];
  language: Language;
  clients: Client[];
  estimates: Estimate[];
  invoices: Invoice[];
  projects: Project[];
  materials: Material[];
  suppliers: Supplier[];
  purchases: PurchaseOrder[];
  schedule: ScheduleEvent[];
  team: TeamMember[];
  expenses: Expense[];
  activity: ActivityEntry[];
  notifications: NotificationItem[];
  aiHistory: AIMessage[];
}
