import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDocumentTotals,
  calculateInvoiceBalance,
  calculateLineSubtotal,
  calculateProjectProfitability,
  computeDashboardKpis,
  computePeriodSeries,
  deriveInvoiceStatus,
  generateNextNumber,
  isLowStock,
} from './calculations';
import { generateContextualAIResponse } from './aiEngine';
import { createSeedState } from '../data/seedData';

test('line subtotal applies quantity, price and percentage discount accurately', () => {
  const res = calculateLineSubtotal({ quantity: 10, unitPrice: 50, discountPct: 10 });
  assert.equal(res.gross, 500);
  assert.equal(res.discount, 50);
  assert.equal(res.net, 450);
});

test('document totals group mixed VAT rates (10% and 21%) cleanly', () => {
  const totals = calculateDocumentTotals([
    {
      id: '1',
      kind: 'material',
      description: 'Porcelánico',
      unit: 'm²',
      quantity: 10,
      unitPrice: 100,
      discountPct: 0,
      vatRate: 10,
    },
    {
      id: '2',
      kind: 'service',
      description: 'Consultoría técnica',
      unit: 'ud',
      quantity: 1,
      unitPrice: 500,
      discountPct: 10,
      vatRate: 21,
    },
  ]);

  assert.equal(totals.subtotalBeforeDiscount, 1500);
  assert.equal(totals.totalDiscount, 50);
  assert.equal(totals.taxableBase, 1450);
  // 1000 * 0.10 = 100, 450 * 0.21 = 94.5
  assert.equal(totals.totalVat, 194.5);
  assert.equal(totals.total, 1644.5);
  assert.equal(totals.vatBreakdown.length, 2);
});

test('deriveInvoiceStatus distinguishes paid, partially paid, overdue, issued and draft', () => {
  const state = createSeedState();
  const invPaid = state.invoices.find((i) => i.id === 'inv-1')!;
  const invOverdue = state.invoices.find((i) => i.id === 'inv-3')!;
  const invPartial = state.invoices.find((i) => i.id === 'inv-5')!;
  const invIssued = state.invoices.find((i) => i.id === 'inv-6')!;
  const invDraft = state.invoices.find((i) => i.id === 'inv-10')!;

  assert.equal(deriveInvoiceStatus(invPaid, '2026-12-27'), 'paid');
  assert.equal(deriveInvoiceStatus(invOverdue, '2026-12-27'), 'overdue');
  assert.equal(deriveInvoiceStatus(invPartial, '2026-12-27'), 'partially_paid');
  assert.equal(deriveInvoiceStatus(invIssued, '2026-12-27'), 'issued');
  assert.equal(deriveInvoiceStatus(invDraft, '2026-12-27'), 'draft');
  assert.ok(calculateInvoiceBalance(invPartial) > 0);
});

test('project profitability flags Clinica Velazquez (prj-5) as over budget / losing money', () => {
  const state = createSeedState();
  const losing = state.projects.find((p) => p.id === 'prj-5')!;
  const profLosing = calculateProjectProfitability(losing, state.expenses);
  assert.equal(profLosing.isProfitable, false);
  assert.ok(profLosing.estimatedProfit < 0);

  const healthy = state.projects.find((p) => p.id === 'prj-2')!;
  const profHealthy = calculateProjectProfitability(healthy, state.expenses);
  assert.equal(profHealthy.isProfitable, true);
  assert.ok(profHealthy.marginPct > 20);
});

test('seed dataset matches required counts and coherent KPIs', () => {
  const state = createSeedState();
  assert.equal(state.clients.length, 18);
  assert.equal(state.estimates.length, 12);
  assert.equal(state.invoices.length, 10);
  assert.equal(state.projects.length, 8);
  assert.equal(state.materials.length, 25);
  assert.equal(state.suppliers.length, 6);
  assert.equal(state.team.length, 5);

  const lowStockCount = state.materials.filter(isLowStock).length;
  assert.ok(lowStockCount >= 3);

  const kpis = computeDashboardKpis(state);
  assert.ok(kpis.monthlyBilling > 0);
  assert.ok(kpis.pendingCollection > 0);
  assert.equal(kpis.overdueCount, 2);
});

test('generateNextNumber increments sequential suffixes cleanly', () => {
  const next = generateNextNumber('PRE', ['PRE-2026-041', 'PRE-2026-050', 'PRE-2026-038']);
  assert.ok(next.endsWith('-051'));
});

test('AI contextual engine generates estimate draft for 6m2 bathroom and live billing data', () => {
  const state = createSeedState();
  const billingReply = generateContextualAIResponse('¿Cuánto he facturado este mes?', state);
  assert.ok(billingReply.content.includes('diciembre de 2026'));

  const estimateReply = generateContextualAIResponse(
    'Crea un presupuesto para reformar un baño de 6 m²',
    state
  );
  assert.ok(estimateReply.suggestedEstimate);
  assert.ok((estimateReply.suggestedEstimate?.items.length ?? 0) >= 5);
});

test('computePeriodSeries returns coherent series for 7d, 30d, 90d and 12m', () => {
  const state = createSeedState();
  const s7 = computePeriodSeries(state, '7d');
  const s30 = computePeriodSeries(state, '30d');
  const s90 = computePeriodSeries(state, '90d');
  const s12 = computePeriodSeries(state, '12m');

  assert.equal(s7.length, 7);
  assert.ok(s30.length >= 4);
  assert.ok(s90.length >= 3);
  assert.equal(s12.length, 12);

  for (const pt of [...s7, ...s30, ...s90, ...s12]) {
    assert.ok(Number.isFinite(pt.ingresos));
    assert.ok(Number.isFinite(pt.gastos));
    assert.equal(Math.round((pt.ingresos - pt.gastos) * 100), Math.round(pt.beneficio * 100));
  }
});

