import React, { useMemo, useRef, useState } from 'react';
import { Send, FilePlus2, Sparkles, ArrowUpRight, Info } from 'lucide-react';
import type { AIMessage, Estimate, ForgeWorkspaceState } from '../../types/forge';
import { AI_QUICK_PROMPTS, generateContextualAIResponse } from '../../utils/aiEngine';
import {
  computeDashboardKpis,
  formatCurrency,
  generateNextNumber,
  isLowStock,
} from '../../utils/calculations';
import { accentBtnCls, PageHeader, primaryBtnCls } from '../ui/ForgePrimitives';

interface ForgeAIModuleProps {
  state: ForgeWorkspaceState;
  onAppendMessages: (msgs: AIMessage[]) => void;
  onSaveSuggestedEstimate: (estimate: Estimate) => void;
}

export function ForgeAIModule({
  state,
  onAppendMessages,
  onSaveSuggestedEstimate,
}: ForgeAIModuleProps) {
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const company = state.companies.find((c) => c.id === state.activeCompanyId) ?? state.companies[0];

  const kpis = useMemo(() => computeDashboardKpis(state), [state]);
  const lowStockItems = useMemo(() => state.materials.filter(isLowStock), [state.materials]);

  const sendQuery = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const userMsg: AIMessage = {
      id: `ai-u-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: hhmm,
    };

    const replyData = generateContextualAIResponse(text, state);
    const assistantMsg: AIMessage = {
      id: `ai-a-${Date.now() + 1}`,
      ...replyData,
      timestamp: hhmm,
    };

    onAppendMessages([userMsg, assistantMsg]);
    setInput('');
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
  };

  const handleSaveDraft = (suggested: NonNullable<AIMessage['suggestedEstimate']>) => {
    const number = generateNextNumber(
      company.estimatePrefix,
      state.estimates.map((e) => e.number)
    );
    onSaveSuggestedEstimate({
      id: `est-${Date.now()}`,
      number,
      clientId: state.clients[0]?.id ?? '',
      title: suggested.title,
      description: suggested.description,
      issueDate: '2026-12-27',
      validUntil: '2027-01-26',
      status: 'draft',
      items: suggested.items.map((it, idx) => ({ ...it, id: `ai-li-${Date.now()}-${idx}` })),
      notes: 'Borrador generado localmente desde FORGE AI (demo). Revisa mediciones y precios.',
    });
  };

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow="Inteligencia operativa"
        title="FORGE AI"
        subtitle="Asistente contextual de demostración conectado a los datos en vivo de tu empresa (motor local sin APIs externas)."
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Conversational Workspace */}
        <div className="xl:col-span-8 bg-white border border-[#E6E8EC] rounded-2xl flex flex-col overflow-hidden h-[calc(100vh-225px)] min-h-[520px]">
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
            {state.aiHistory.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-[13px] leading-relaxed whitespace-pre-line ${
                    msg.role === 'user'
                      ? 'bg-[#17191C] text-white'
                      : 'bg-[#F7F8FA] border border-[#EEF0F3] text-[#17191C]'
                  }`}
                >
                  {msg.role === 'assistant' && (
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#8A9099] mb-1.5">
                      <Sparkles className="w-3 h-3 text-[#F28C28]" />
                      FORGE AI · {msg.timestamp}
                    </div>
                  )}
                  <div>{msg.content}</div>
                  {msg.suggestedEstimate && (
                    <div className="mt-3.5 pt-3 border-t border-[#E6E8EC]">
                      <button
                        type="button"
                        onClick={() => handleSaveDraft(msg.suggestedEstimate!)}
                        className={accentBtnCls}
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        Guardar borrador en Presupuestos
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuery(input);
            }}
            className="p-3.5 border-t border-[#EEF0F3] bg-[#F7F8FA] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Pregunta por facturación, obras, cobros, stock o pide un presupuesto..."
              aria-label="Escribir consulta para FORGE AI"
              className="flex-1 px-3.5 py-2.5 text-[13px] bg-white border border-[#D5D9E0] rounded-xl focus:outline-none focus:border-[#17191C]"
            />
            <button type="submit" className={primaryBtnCls}>
              <Send className="w-3.5 h-3.5 text-[#F28C28]" />
              Enviar
            </button>
          </form>
        </div>

        {/* Live Context & Prompt Starters Sidebar */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-[#17191C] text-white rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-[#F28C28]" />
                <h2 className="text-xs font-semibold tracking-wide text-white">Contexto en vivo</h2>
              </div>
              <span className="text-[10px] font-mono text-[#9CA3AF]">Local demo</span>
            </div>

            <div className="divide-y divide-white/10 text-xs">
              <div className="py-2.5 flex justify-between">
                <span className="text-[#9CA3AF]">Facturación mensual</span>
                <span className="font-mono tabular-nums font-semibold">
                  {formatCurrency(kpis.monthlyBilling)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-[#9CA3AF]">Cobros pendientes</span>
                <span className="font-mono tabular-nums font-semibold text-[#F28C28]">
                  {formatCurrency(kpis.pendingCollection)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-[#9CA3AF]">Obras activas</span>
                <span className="font-mono tabular-nums font-semibold">
                  {kpis.activeProjectsCount} / {state.projects.length}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-[#9CA3AF]">Alertas stock bajo</span>
                <span className="font-mono tabular-nums font-semibold">
                  {lowStockItems.length} ref.
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-xs font-semibold text-[#17191C]">Consultas sugeridas</h2>
            <div className="space-y-2">
              {AI_QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendQuery(prompt)}
                  className="w-full text-left px-3.5 py-2.5 text-xs text-[#374151] bg-[#F7F8FA] border border-[#EEF0F3] rounded-xl hover:border-[#17191C] hover:text-[#17191C] flex items-center justify-between gap-2 cursor-pointer group"
                >
                  <span className="leading-snug">{prompt}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#F28C28] shrink-0" />
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3 bg-[#F7F8FA] border border-[#E6E8EC] rounded-xl flex items-start gap-2.5 text-[11px] text-[#6B7280] leading-relaxed">
            <Info className="w-3.5 h-3.5 text-[#8A9099] shrink-0 mt-0.5" />
            <span>
              Este módulo procesa las consultas localmente sobre los datos de tu sesión de demostración sin enviar información a servidores externos.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
