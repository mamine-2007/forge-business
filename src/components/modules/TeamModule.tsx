import React, { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { ForgeWorkspaceState, TeamMember } from '../../types/forge';
import { formatCurrency } from '../../utils/calculations';
import {
  InitialsAvatar,
  MetricStrip,
  PageHeader,
  ProgressRail,
  StatusText,
} from '../ui/ForgePrimitives';

interface TeamModuleProps {
  state: ForgeWorkspaceState;
  onUpdateMemberStatus: (memberId: string, status: TeamMember['status']) => void;
  onOpenProject: (projectId: string) => void;
}

export function TeamModule({
  state,
  onUpdateMemberStatus,
  onOpenProject,
}: TeamModuleProps) {
  const metrics = useMemo(() => {
    const inField = state.team.filter((m) => m.status === 'en_obra').length;
    const totalHours = state.team.reduce((sum, m) => sum + m.hoursThisMonth, 0);
    const avgLoad =
      state.team.length > 0
        ? Math.round((totalHours / (state.team.length * 168)) * 100)
        : 0;
    const avgCost =
      state.team.length > 0
        ? state.team.reduce((sum, m) => sum + m.hourlyCost, 0) / state.team.length
        : 0;
    return { inField, totalHours, avgLoad, avgCost };
  }, [state.team]);

  return (
    <div>
      <PageHeader
        eyebrow="Personal y carga"
        title="Equipo"
        subtitle="Disponibilidad operativa, imputación de horas y obras asignadas en diciembre 2026"
      />

      <MetricStrip
        className="mb-5"
        items={[
          {
            label: 'Plantilla activa',
            value: String(state.team.length),
            hint: `${metrics.inField} en obra ahora`,
          },
          {
            label: 'Horas registradas',
            value: `${metrics.totalHours} h`,
            hint: 'Total acumulado mes',
          },
          {
            label: 'Ocupación media',
            value: `${metrics.avgLoad}%`,
            tone: metrics.avgLoad > 90 ? 'warning' : 'positive',
            hint: 'Sobre jornada 168 h/mes',
          },
          {
            label: 'Coste hora medio',
            value: `${formatCurrency(metrics.avgCost)}/h`,
            hint: 'Imputación a obra',
          },
        ]}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {state.team.map((member) => {
          const assignedProjects = state.projects.filter(
            (p) => p.teamIds.includes(member.id) && p.status !== 'completed'
          );
          const workloadPct = Math.min(100, Math.round((member.hoursThisMonth / 168) * 100));
          return (
            <div
              key={member.id}
              className="bg-white border border-[#E6E8EC] rounded-2xl p-5 flex flex-col"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <InitialsAvatar name={member.name} color={member.color} size="lg" />
                  <div className="min-w-0">
                    <h2 className="text-[14px] font-semibold text-[#17191C] truncate">{member.name}</h2>
                    <p className="text-xs text-[#6B7280] truncate">{member.role}</p>
                  </div>
                </div>
                <select
                  aria-label={`Estado de ${member.name}`}
                  className="text-[11px] border border-[#E6E8EC] rounded-lg px-2 py-1 bg-white text-[#4B5563] focus:outline-none focus:border-[#17191C]"
                  value={member.status}
                  onChange={(e) =>
                    onUpdateMemberStatus(member.id, e.target.value as TeamMember['status'])
                  }
                >
                  <option value="activo">Activo</option>
                  <option value="en_obra">En obra</option>
                  <option value="ausente">Ausente</option>
                </select>
              </div>

              <div className="mt-4 text-xs text-[#4B5563] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[#6B7280]">{member.specialty}</span>
                  <span className="font-mono tabular-nums font-medium text-[#17191C]">
                    {formatCurrency(member.hourlyCost)}/h
                  </span>
                </div>
                <div className="truncate text-[#6B7280]">{member.email}</div>
                <div className="font-mono tabular-nums text-[#8A9099]">{member.phone}</div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#EEF0F3]">
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-[#6B7280]">Carga mensual</span>
                  <span className="font-mono tabular-nums font-medium text-[#17191C]">
                    {member.hoursThisMonth} h / 168 h ({workloadPct}%)
                  </span>
                </div>
                <ProgressRail value={workloadPct} tone={workloadPct > 90 ? 'accent' : 'ink'} />
              </div>

              <div className="mt-4 pt-3 border-t border-[#EEF0F3] flex-1">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-medium text-[#8A9099]">
                    Obras activas ({assignedProjects.length})
                  </span>
                  <StatusText
                    label={member.status === 'en_obra' ? 'En obra' : member.status === 'ausente' ? 'Ausente' : 'Disponible'}
                    tone={member.status === 'en_obra' ? 'accent' : member.status === 'ausente' ? 'warning' : 'positive'}
                  />
                </div>
                <div className="space-y-1.5">
                  {assignedProjects.length === 0 ? (
                    <p className="text-xs text-[#8A9099]">Sin obras activas asignadas.</p>
                  ) : (
                    assignedProjects.slice(0, 3).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onOpenProject(p.id)}
                        className="w-full text-left text-xs text-[#17191C] hover:text-[#F28C28] flex items-center justify-between gap-2 cursor-pointer group"
                      >
                        <span className="truncate">
                          <span className="font-mono tabular-nums text-[#8A9099] mr-1.5">{p.code}</span>
                          {p.name}
                        </span>
                        <ArrowUpRight className="w-3 h-3 text-[#9CA3AF] group-hover:text-[#F28C28] shrink-0" />
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
