import type { AIMessage, ForgeWorkspaceState } from '../types/forge';
import {
  calculateDocumentTotals,
  calculateInvoiceBalance,
  calculateProjectProfitability,
  computeDashboardKpis,
  deriveInvoiceStatus,
  formatCurrency,
  isLowStock,
} from './calculations';

export const AI_QUICK_PROMPTS = [
  '¿Cuánto he facturado este mes?',
  '¿Qué facturas tengo pendientes?',
  '¿Qué proyectos están perdiendo dinero?',
  'Crea un presupuesto para reformar un baño de 6 m²',
  '¿Qué materiales necesito para instalar un sistema eléctrico?',
  'Resume la situación financiera de mi empresa',
  '¿Qué trabajos tengo mañana?',
];

export function generateContextualAIResponse(
  query: string,
  state: ForgeWorkspaceState
): Omit<AIMessage, 'id' | 'timestamp'> {
  const q = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const kpis = computeDashboardKpis(state);

  // 1. Billing / revenue
  if (q.includes('facturado') || q.includes('ingreso') || q.includes('facturacion')) {
    const decInvoices = state.invoices.filter(
      (i) => i.status !== 'draft' && i.issueDate.startsWith('2026-12')
    );
    const paidThisMonth = decInvoices.reduce(
      (sum, inv) => sum + inv.payments.reduce((p, pay) => p + pay.amount, 0),
      0
    );
    const list = decInvoices
      .map((inv) => {
        const client = state.clients.find((c) => c.id === inv.clientId)?.name ?? 'Cliente';
        return `• ${inv.number} — ${client}: ${formatCurrency(calculateDocumentTotals(inv.items).total)}`;
      })
      .join('\n');

    return {
      role: 'assistant',
      content: `Facturación emitida en diciembre de 2026: ${formatCurrency(kpis.monthlyBilling)} (${kpis.billingChangePct >= 0 ? '+' : ''}${kpis.billingChangePct}% respecto a noviembre).\n\nCobrado sobre esas facturas: ${formatCurrency(paidThisMonth)}.\nGastos registrados este mes: ${formatCurrency(kpis.monthlyExpenses)}.\nBeneficio operativo estimado: ${formatCurrency(kpis.estimatedProfit)}.\n\nFacturas del mes (${decInvoices.length}):\n${list || '• Sin facturas emitidas en diciembre.'}`,
    };
  }

  // 2. Pending / overdue invoices
  if (q.includes('pendiente') || q.includes('cobrar') || q.includes('vencid') || q.includes('factura')) {
    const pending = state.invoices.filter((inv) => {
      const s = deriveInvoiceStatus(inv);
      return s === 'issued' || s === 'partially_paid' || s === 'overdue';
    });
    const overdue = pending.filter((inv) => deriveInvoiceStatus(inv) === 'overdue');
    const lines = pending
      .map((inv) => {
        const client = state.clients.find((c) => c.id === inv.clientId)?.name ?? 'Cliente';
        const status = deriveInvoiceStatus(inv);
        const tag = status === 'overdue' ? 'Vencida' : status === 'partially_paid' ? 'Pago parcial' : 'Emitida';
        return `• ${inv.number} (${tag}) — ${client}: ${formatCurrency(calculateInvoiceBalance(inv))} pendientes · Vence ${inv.dueDate}`;
      })
      .join('\n');

    return {
      role: 'assistant',
      content: `Tienes ${pending.length} facturas pendientes de cobro por un total de ${formatCurrency(kpis.pendingCollection)}. ${overdue.length > 0 ? `Atención: ${overdue.length} factura(s) están vencidas y requieren seguimiento.` : 'Ninguna se encuentra vencida.'}\n\n${lines || 'Todo al día. No hay facturas pendientes.'}`,
    };
  }

  // 3. Losing or low-margin projects
  if (q.includes('perdiendo') || q.includes('rentab') || q.includes('margen') || q.includes('perdida')) {
    const evaluated = state.projects
      .map((p) => ({
        project: p,
        prof: calculateProjectProfitability(p, state.expenses),
      }))
      .sort((a, b) => a.prof.marginPct - b.prof.marginPct);

    const losing = evaluated.filter((e) => e.prof.estimatedProfit < 0);
    const tight = evaluated.filter((e) => e.prof.estimatedProfit >= 0 && e.prof.marginPct < 15);

    const losingText = losing.length
      ? losing
          .map(
            (e) =>
              `• ${e.project.code} ${e.project.name}: pérdida estimada de ${formatCurrency(Math.abs(e.prof.estimatedProfit))} (margen ${e.prof.marginPct}%). Coste acumulado ${formatCurrency(e.prof.totalCost)} vs presupuesto ${formatCurrency(e.prof.budget)}.`
          )
          .join('\n')
      : '• Ningún proyecto presenta pérdidas netas actualmente.';

    const tightText = tight.length
      ? '\n\nProyectos con margen ajustado (<15%):\n' +
        tight
          .map(
            (e) =>
              `• ${e.project.code} ${e.project.name}: margen ${e.prof.marginPct}% (${formatCurrency(e.prof.estimatedProfit)}).`
          )
          .join('\n')
      : '';

    return {
      role: 'assistant',
      content: `Análisis de rentabilidad de tus ${state.projects.length} proyectos:\n\n${losingText}${tightText}\n\nRecomendación: revisa las desviaciones en horas registradas y partidas de subcontrata en los proyectos señalados antes de cerrar certificaciones.`,
    };
  }

  // 4. Create bathroom estimate
  if (q.includes('presupuesto') && (q.includes('bano') || q.includes('reforma'))) {
    const items = [
      {
        kind: 'labor' as const,
        description: 'Demolición de revestimientos, sanitarios y retirada de escombros a vertedero autorizado',
        unit: 'm²',
        quantity: 6,
        unitPrice: 68,
        discountPct: 0,
        vatRate: 10,
      },
      {
        kind: 'service' as const,
        description: 'Renovación completa de fontanería (PEX multicapa) y saneamiento PVC con llaves de corte',
        unit: 'ud',
        quantity: 1,
        unitPrice: 980,
        discountPct: 0,
        vatRate: 10,
      },
      {
        kind: 'service' as const,
        description: 'Adecuación eléctrica baño (circuitos iluminación LED, enchufe IP44 y extracción)',
        unit: 'ud',
        quantity: 1,
        unitPrice: 540,
        discountPct: 0,
        vatRate: 10,
      },
      {
        kind: 'material' as const,
        description: 'Alicatado y solado porcelánico gran formato 60×120 cm (incluye cemento cola C2TE y juntas)',
        unit: 'm²',
        quantity: 26,
        unitPrice: 56,
        discountPct: 0,
        vatRate: 10,
      },
      {
        kind: 'material' as const,
        description: 'Plato de ducha resina carga mineral 140×80 cm + mampara fija vidrio templado 8 mm',
        unit: 'ud',
        quantity: 1,
        unitPrice: 790,
        discountPct: 0,
        vatRate: 10,
      },
      {
        kind: 'material' as const,
        description: 'Pack sanitario suspendido, mueble lavabo roble 80 cm y grifería termostática negro mate',
        unit: 'ud',
        quantity: 1,
        unitPrice: 1240,
        discountPct: 0,
        vatRate: 10,
      },
      {
        kind: 'labor' as const,
        description: 'Falso techo de pladur hidrófugo, pintura plástica antihumedad y montaje final',
        unit: 'ud',
        quantity: 1,
        unitPrice: 690,
        discountPct: 0,
        vatRate: 10,
      },
    ];

    const previewTotals = calculateDocumentTotals(
      items.map((it, idx) => ({ ...it, id: `tmp-${idx}` }))
    );

    return {
      role: 'assistant',
      content: `He preparado un borrador técnico para la reforma integral de un baño de 6 m² con IVA reducido del 10% (vivienda habitual).\n\nBase imponible: ${formatCurrency(previewTotals.taxableBase)}\nIVA (10%): ${formatCurrency(previewTotals.totalVat)}\nTotal estimado: ${formatCurrency(previewTotals.total)}\n\nPuedes guardar este borrador directamente en el módulo de Presupuestos para asignarle cliente y ajustarlo.`,
      suggestedEstimate: {
        title: 'Reforma integral baño 6 m²',
        description: 'Demolición, fontanería, electricidad, revestimientos porcelánicos, ducha y sanitarios.',
        items,
      },
    };
  }

  // 5. Electrical installation materials
  if (q.includes('material') && q.includes('electr')) {
    const electricalStock = state.materials.filter((m) => m.category === 'Eléctrico');
    const stockLines = electricalStock
      .map(
        (m) =>
          `• ${m.sku} ${m.name} — Stock: ${m.stock} ${m.unit}${isLowStock(m) ? ' (stock bajo)' : ''} · PVP ${formatCurrency(m.salePrice)}/${m.unit}`
      )
      .join('\n');

    return {
      role: 'assistant',
      content: `Lista orientativa para una instalación eléctrica estándar (vivienda o local comercial) comparada con tu almacén actual:\n\n${stockLines || '• No hay materiales eléctricos registrados.'}\n\nAdemás conviene verificar tubo corrugado libre de halógenos Ø20/25 mm, cajas de derivación estancas, embarrado de tierra y etiquetas de identificación de circuitos conforme a REBT.`,
    };
  }

  // 6. Tomorrow's schedule
  if (q.includes('manana') || q.includes('agenda') || q.includes('trabajo') || q.includes('cita')) {
    const tomorrow = '2026-12-28';
    const events = state.schedule.filter((e) => e.date === tomorrow);
    const lines = events
      .map((e) => {
        const names = e.assigneeIds
          .map((id) => state.team.find((t) => t.id === id)?.name.split(' ')[0] ?? '')
          .filter(Boolean)
          .join(', ');
        return `• ${e.startTime}–${e.endTime} · ${e.title} (${e.specialty}) — ${e.address}${names ? ` · Equipo: ${names}` : ''}`;
      })
      .join('\n');

    return {
      role: 'assistant',
      content: `Agenda para mañana lunes 28 de diciembre (${events.length} trabajo${events.length === 1 ? '' : 's'}):\n\n${lines || '• No tienes trabajos programados para mañana.'}`,
    };
  }

  // 7. Financial summary
  if (q.includes('resum') || q.includes('situacion') || q.includes('finanz') || q.includes('estado')) {
    const lowStock = state.materials.filter(isLowStock);
    const acceptedEst = state.estimates.filter((e) => e.status === 'accepted').length;
    return {
      role: 'assistant',
      content: `Resumen financiero de ${state.companies.find((c) => c.id === state.activeCompanyId)?.name ?? 'tu empresa'} (diciembre 2026):\n\n• Facturación del mes: ${formatCurrency(kpis.monthlyBilling)} (${kpis.billingChangePct >= 0 ? '+' : ''}${kpis.billingChangePct}% vs nov)\n• Gastos del mes: ${formatCurrency(kpis.monthlyExpenses)}\n• Beneficio estimado: ${formatCurrency(kpis.estimatedProfit)}\n• Pendiente de cobro: ${formatCurrency(kpis.pendingCollection)} (${kpis.unpaidInvoicesCount} facturas, ${kpis.overdueCount} vencidas)\n• Cartera comercial: ${kpis.pendingEstimatesCount} presupuestos abiertos (${formatCurrency(kpis.pendingEstimatesValue)}) y ${acceptedEst} aceptados\n• Operativa: ${kpis.activeProjectsCount} obras activas · ${lowStock.length} materiales en stock bajo.\n\nPrioridad inmediata: reclamar las facturas vencidas y reponer los materiales críticos antes de la próxima semana.`,
    };
  }

  // Generic intelligent fallback grounded in workspace stats
  return {
    role: 'assistant',
    content: `He consultado los datos actuales de tu empresa en esta demo local. Ahora mismo tienes:\n\n• ${state.clients.length} clientes registrados\n• ${kpis.activeProjectsCount} obras activas\n• ${formatCurrency(kpis.monthlyBilling)} facturados en diciembre\n• ${formatCurrency(kpis.pendingCollection)} pendientes de cobro\n• ${state.materials.filter(isLowStock).length} materiales con stock bajo\n\nPrueba preguntarme por facturación del mes, facturas pendientes, proyectos con pérdidas, agenda de mañana o pídeme un borrador de presupuesto para un baño de 6 m².`,
  };
}
