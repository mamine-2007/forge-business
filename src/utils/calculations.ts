import type {
  Estimate,
  Expense,
  ForgeWorkspaceState,
  Invoice,
  InvoiceStatus,
  LineItem,
  Material,
  Project,
  PurchaseOrder,
} from '../types/forge';

export interface DocumentTotals {
  subtotalBeforeDiscount: number;
  totalDiscount: number;
  taxableBase: number;
  totalVat: number;
  total: number;
  vatBreakdown: Array<{ rate: number; base: number; vat: number }>;
}

export function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function calculateLineSubtotal(item: Pick<LineItem, 'quantity' | 'unitPrice' | 'discountPct'>): {
  gross: number;
  discount: number;
  net: number;
} {
  const qty = Math.max(0, Number(item.quantity) || 0);
  const price = Math.max(0, Number(item.unitPrice) || 0);
  const discPct = Math.min(100, Math.max(0, Number(item.discountPct) || 0));
  const gross = roundMoney(qty * price);
  const discount = roundMoney(gross * (discPct / 100));
  const net = roundMoney(gross - discount);
  return { gross, discount, net };
}

export function calculateDocumentTotals(items: LineItem[]): DocumentTotals {
  let subtotalBeforeDiscount = 0;
  let totalDiscount = 0;
  const vatMap = new Map<number, number>();

  for (const item of items) {
    const { gross, discount, net } = calculateLineSubtotal(item);
    subtotalBeforeDiscount += gross;
    totalDiscount += discount;
    const rate = Number(item.vatRate) || 0;
    vatMap.set(rate, (vatMap.get(rate) ?? 0) + net);
  }

  const vatBreakdown = Array.from(vatMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => {
      const roundedBase = roundMoney(base);
      const vat = roundMoney(roundedBase * (rate / 100));
      return { rate, base: roundedBase, vat };
    });

  const taxableBase = roundMoney(subtotalBeforeDiscount - totalDiscount);
  const totalVat = roundMoney(vatBreakdown.reduce((acc, row) => acc + row.vat, 0));
  const total = roundMoney(taxableBase + totalVat);

  return {
    subtotalBeforeDiscount: roundMoney(subtotalBeforeDiscount),
    totalDiscount: roundMoney(totalDiscount),
    taxableBase,
    totalVat,
    total,
    vatBreakdown,
  };
}

export function calculateInvoicePaidAmount(invoice: Pick<Invoice, 'payments'>): number {
  return roundMoney(invoice.payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
}

export function calculateInvoiceBalance(invoice: Invoice): number {
  const { total } = calculateDocumentTotals(invoice.items);
  const paid = calculateInvoicePaidAmount(invoice);
  return roundMoney(Math.max(0, total - paid));
}

export function deriveInvoiceStatus(invoice: Invoice, referenceDate = '2026-12-27'): InvoiceStatus {
  if (invoice.status === 'draft') return 'draft';
  const { total } = calculateDocumentTotals(invoice.items);
  const paid = calculateInvoicePaidAmount(invoice);
  if (total > 0 && paid >= total - 0.01) return 'paid';
  if (paid > 0.01) return 'partially_paid';
  if (invoice.dueDate && invoice.dueDate < referenceDate) return 'overdue';
  return 'issued';
}

export interface ProjectProfitability {
  budget: number;
  materialCost: number;
  laborCost: number;
  additionalExpenses: number;
  totalCost: number;
  estimatedProfit: number;
  marginPct: number;
  budgetUtilizationPct: number;
  isProfitable: boolean;
}

export function calculateProjectProfitability(
  project: Project,
  expenses: Expense[]
): ProjectProfitability {
  const materialCost = roundMoney(
    project.materials.reduce((sum, m) => sum + m.quantity * m.unitCost, 0)
  );
  const laborCost = roundMoney(project.hoursWorked * project.laborHourlyRate);
  const additionalExpenses = roundMoney(
    expenses
      .filter((e) => e.projectId === project.id)
      .reduce((sum, e) => sum + e.amount, 0)
  );
  const totalCost = roundMoney(materialCost + laborCost + additionalExpenses);
  const estimatedProfit = roundMoney(project.budget - totalCost);
  const marginPct = project.budget > 0 ? roundMoney((estimatedProfit / project.budget) * 100) : 0;
  const budgetUtilizationPct = project.budget > 0 ? roundMoney((totalCost / project.budget) * 100) : 0;

  return {
    budget: roundMoney(project.budget),
    materialCost,
    laborCost,
    additionalExpenses,
    totalCost,
    estimatedProfit,
    marginPct,
    budgetUtilizationPct,
    isProfitable: estimatedProfit >= 0,
  };
}

export function calculatePurchaseTotal(po: Pick<PurchaseOrder, 'items'>): number {
  return roundMoney(po.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0));
}

export function isLowStock(material: Pick<Material, 'stock' | 'minStock'>): boolean {
  return material.stock <= material.minStock;
}

export function generateNextNumber(prefix: string, existingNumbers: string[]): string {
  const year = new Date().getFullYear();
  let maxSeq = 0;
  const re = new RegExp(`(\\d+)$`);
  for (const num of existingNumbers) {
    const match = num.match(re);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  const next = String(maxSeq + 1).padStart(3, '0');
  return `${prefix}-${year}-${next}`;
}

export function formatCurrency(amount: number, locale = 'es-ES'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    // Force grouping separator on 4-digit figures (e.g. 2.419,35 € instead of 2419,35 €)
    useGrouping: 'always' as unknown as boolean,
  }).format(amount);
}

export function formatCompactCurrency(amount: number, locale = 'es-ES'): string {
  if (Math.abs(amount) >= 1000) {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
      useGrouping: 'always' as unknown as boolean,
    }).format(amount);
  }
  return formatCurrency(amount, locale);
}

export function formatPercent(value: number, locale = 'es-ES'): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatDate(dateStr: string, locale = 'es-ES'): string {
  if (!dateStr) return '—';
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function computeDashboardKpis(state: ForgeWorkspaceState, currentMonth = '2026-12') {
  const prevMonth = '2026-11';

  const currentMonthInvoices = state.invoices.filter(
    (inv) => inv.status !== 'draft' && inv.issueDate.startsWith(currentMonth)
  );
  const prevMonthInvoices = state.invoices.filter(
    (inv) => inv.status !== 'draft' && inv.issueDate.startsWith(prevMonth)
  );

  const monthlyBilling = roundMoney(
    currentMonthInvoices.reduce((s, inv) => s + calculateDocumentTotals(inv.items).total, 0)
  );
  const prevBilling = roundMoney(
    prevMonthInvoices.reduce((s, inv) => s + calculateDocumentTotals(inv.items).total, 0)
  );

  const monthlyExpenses = roundMoney(
    state.expenses
      .filter((e) => e.date.startsWith(currentMonth))
      .reduce((s, e) => s + e.amount, 0)
  );
  const prevExpenses = roundMoney(
    state.expenses
      .filter((e) => e.date.startsWith(prevMonth))
      .reduce((s, e) => s + e.amount, 0)
  );

  const estimatedProfit = roundMoney(monthlyBilling - monthlyExpenses);
  const prevProfit = roundMoney(prevBilling - prevExpenses);

  const pendingEstimates = state.estimates.filter(
    (est) => est.status === 'sent' || est.status === 'draft'
  );
  const pendingEstimatesValue = roundMoney(
    pendingEstimates.reduce((s, est) => s + calculateDocumentTotals(est.items).total, 0)
  );

  const activeProjects = state.projects.filter(
    (p) => p.status === 'in_progress' || p.status === 'scheduled'
  );

  const unpaidInvoices = state.invoices.filter((inv) => {
    const status = deriveInvoiceStatus(inv);
    return status === 'issued' || status === 'partially_paid' || status === 'overdue';
  });
  const pendingCollection = roundMoney(
    unpaidInvoices.reduce((s, inv) => s + calculateInvoiceBalance(inv), 0)
  );
  const overdueCount = unpaidInvoices.filter((inv) => deriveInvoiceStatus(inv) === 'overdue').length;

  const pctChange = (cur: number, prev: number) => {
    if (prev <= 0) return cur > 0 ? 100 : 0;
    return roundMoney(((cur - prev) / prev) * 100);
  };

  return {
    monthlyBilling,
    billingChangePct: pctChange(monthlyBilling, prevBilling),
    monthlyExpenses,
    expensesChangePct: pctChange(monthlyExpenses, prevExpenses),
    estimatedProfit,
    profitChangePct: pctChange(estimatedProfit, prevProfit),
    pendingEstimatesCount: pendingEstimates.length,
    pendingEstimatesValue,
    activeProjectsCount: activeProjects.length,
    pendingCollection,
    unpaidInvoicesCount: unpaidInvoices.length,
    overdueCount,
  };
}

export function computeMonthlySeries(state: ForgeWorkspaceState) {
  const months = [
    { key: '2026-07', label: 'Jul' },
    { key: '2026-08', label: 'Ago' },
    { key: '2026-09', label: 'Sep' },
    { key: '2026-10', label: 'Oct' },
    { key: '2026-11', label: 'Nov' },
    { key: '2026-12', label: 'Dic' },
  ];

  // Historical baseline blended with live records so edits immediately move charts
  const baseRevenue: Record<string, number> = {
    '2026-07': 41200,
    '2026-08': 29800,
    '2026-09': 46500,
    '2026-10': 51800,
    '2026-11': 0,
    '2026-12': 0,
  };
  const baseExpense: Record<string, number> = {
    '2026-07': 27400,
    '2026-08': 21300,
    '2026-09': 30900,
    '2026-10': 33100,
    '2026-11': 0,
    '2026-12': 0,
  };

  return months.map((m) => {
    const invTotal = state.invoices
      .filter((inv) => inv.status !== 'draft' && inv.issueDate.startsWith(m.key))
      .reduce((sum, inv) => sum + calculateDocumentTotals(inv.items).total, 0);
    const expTotal = state.expenses
      .filter((exp) => exp.date.startsWith(m.key))
      .reduce((sum, exp) => sum + exp.amount, 0);

    const ingresos = roundMoney((baseRevenue[m.key] ?? 0) + invTotal);
    const gastos = roundMoney((baseExpense[m.key] ?? 0) + expTotal);
    return {
      month: m.label,
      ingresos,
      gastos,
      beneficio: roundMoney(ingresos - gastos),
    };
  });
}

export type ChartPeriod = '7d' | '30d' | '90d' | '12m';

export function computePeriodSeries(state: ForgeWorkspaceState, period: ChartPeriod) {
  const kpis = computeDashboardKpis(state);
  const monthly6 = computeMonthlySeries(state);

  if (period === '7d') {
    const revScale = [0.06, 0.14, 0.11, 0.18, 0.21, 0.16, 0.14];
    const expScale = [0.08, 0.16, 0.12, 0.14, 0.19, 0.17, 0.14];
    const labels = ['Lun 21', 'Mar 22', 'Mié 23', 'Jue 24', 'Vie 25', 'Sáb 26', 'Dom 27'];
    return labels.map((label, i) => {
      const ingresos = roundMoney(kpis.monthlyBilling * revScale[i]);
      const gastos = roundMoney(kpis.monthlyExpenses * expScale[i]);
      return { month: label, ingresos, gastos, beneficio: roundMoney(ingresos - gastos) };
    });
  }

  if (period === '30d') {
    const labels = ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4'];
    const revScale = [0.22, 0.28, 0.24, 0.26];
    const expScale = [0.24, 0.23, 0.27, 0.26];
    return labels.map((label, i) => {
      const ingresos = roundMoney(kpis.monthlyBilling * revScale[i]);
      const gastos = roundMoney(kpis.monthlyExpenses * expScale[i]);
      return { month: label, ingresos, gastos, beneficio: roundMoney(ingresos - gastos) };
    });
  }

  if (period === '90d') {
    return monthly6.slice(-3);
  }

  // 12m: prepend Jan-Jun baseline before Jul-Dec live series
  const firstHalf = [
    { month: 'Ene', ingresos: 31400, gastos: 22900 },
    { month: 'Feb', ingresos: 34800, gastos: 24100 },
    { month: 'Mar', ingresos: 39200, gastos: 26300 },
    { month: 'Abr', ingresos: 37600, gastos: 25800 },
    { month: 'May', ingresos: 44100, gastos: 28900 },
    { month: 'Jun', ingresos: 47800, gastos: 30400 },
  ].map((row) => ({ ...row, beneficio: roundMoney(row.ingresos - row.gastos) }));

  return [...firstHalf, ...monthly6];
}

export function getEstimateFromProjectItems(project: Project): Estimate {
  return {
    id: '',
    number: '',
    clientId: project.clientId,
    title: project.name,
    description: project.description,
    issueDate: project.startDate,
    validUntil: project.endDate,
    status: 'accepted',
    items: [],
    notes: '',
  };
}
