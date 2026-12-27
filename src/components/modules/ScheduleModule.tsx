import React, { useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, MapPin } from 'lucide-react';
import type { ForgeWorkspaceState, ScheduleEvent, Specialty } from '../../types/forge';
import { formatDate } from '../../utils/calculations';
import {
  InitialsAvatar,
  inputCls,
  labelCls,
  Modal,
  PageHeader,
  primaryBtnCls,
  secondaryBtnCls,
  SegmentedFilter,
  StatusText,
} from '../ui/ForgePrimitives';

interface ScheduleModuleProps {
  state: ForgeWorkspaceState;
  openCreate?: boolean;
  onConsumeCreate?: () => void;
  onSaveEvent: (event: ScheduleEvent, isNew: boolean) => void;
  onDeleteEvent: (eventId: string) => void;
}

const SPECIALTY_DOT: Record<Specialty, string> = {
  Electricidad: '#F28C28',
  Fontanería: '#334155',
  Reformas: '#17191C',
  Climatización: '#475569',
  Albañilería: '#64748B',
  Mantenimiento: '#94A3B8',
};

const WEEK_DAYS = [
  { date: '2026-12-27', label: 'Dom 27', isToday: true },
  { date: '2026-12-28', label: 'Lun 28', isToday: false },
  { date: '2026-12-29', label: 'Mar 29', isToday: false },
  { date: '2026-12-30', label: 'Mié 30', isToday: false },
  { date: '2026-12-31', label: 'Jue 31', isToday: false },
  { date: '2027-01-01', label: 'Vie 1', isToday: false },
  { date: '2027-01-02', label: 'Sáb 2', isToday: false },
];

export function ScheduleModule({
  state,
  openCreate,
  onConsumeCreate,
  onSaveEvent,
  onDeleteEvent,
}: ScheduleModuleProps) {
  const [view, setView] = useState<'day' | 'week' | 'month'>('week');
  const [selectedDay, setSelectedDay] = useState('2026-12-28');
  const [editing, setEditing] = useState<ScheduleEvent | null>(null);
  const [isNew, setIsNew] = useState(false);

  React.useEffect(() => {
    if (openCreate) {
      startCreate();
      onConsumeCreate?.();
    }
  }, [openCreate]);

  const startCreate = (defaultDate = selectedDay) => {
    setIsNew(true);
    setEditing({
      id: `sch-${Date.now()}`,
      title: '',
      projectId: state.projects[0]?.id,
      specialty: 'Electricidad',
      date: defaultDate,
      startTime: '09:00',
      endTime: '13:00',
      address: '',
      assigneeIds: [state.team[0]?.id ?? ''],
      status: 'programado',
      notes: '',
    });
  };

  const dayEvents = useMemo(
    () =>
      state.schedule
        .filter((e) => e.date === selectedDay)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [state.schedule, selectedDay]
  );

  const monthDays = useMemo(() => {
    const days: string[] = [];
    for (let d = 1; d <= 31; d++) {
      days.push(`2026-12-${String(d).padStart(2, '0')}`);
    }
    return days;
  }, []);

  const toggleAssignee = (empId: string) => {
    if (!editing) return;
    const exists = editing.assigneeIds.includes(empId);
    setEditing({
      ...editing,
      assigneeIds: exists
        ? editing.assigneeIds.filter((id) => id !== empId)
        : [...editing.assigneeIds, empId],
    });
  };

  return (
    <div>
      <PageHeader
        eyebrow="Planificación operativa"
        title="Agenda"
        subtitle={`${state.schedule.length} trabajos programados · Coordinación de técnicos y direcciones`}
        actions={
          <>
            <SegmentedFilter
              value={view}
              onChange={setView}
              options={[
                { value: 'day', label: 'Día' },
                { value: 'week', label: 'Semana' },
                { value: 'month', label: 'Mes' },
              ]}
            />
            <button type="button" onClick={() => startCreate()} className={primaryBtnCls}>
              <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
              Nuevo trabajo
            </button>
          </>
        }
      />

      {/* Specialty legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-4 text-[11px] text-[#6B7280]">
        {(Object.keys(SPECIALTY_DOT) as Specialty[]).map((sp) => (
          <span key={sp} className="inline-flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: SPECIALTY_DOT[sp] }}
              aria-hidden="true"
            />
            {sp}
          </span>
        ))}
      </div>

      {/* Day view */}
      {view === 'day' && (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EEF0F3]">
            <div>
              <h2 className="text-sm font-semibold text-[#17191C]">
                Trabajos para {formatDate(selectedDay)}
              </h2>
              <p className="text-[11px] text-[#8A9099] mt-0.5">
                {dayEvents.length} intervención{dayEvents.length === 1 ? '' : 'es'}
              </p>
            </div>
            <input
              type="date"
              aria-label="Seleccionar día"
              className="px-3 py-1.5 text-xs bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#17191C]"
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value)}
            />
          </div>
          {dayEvents.length === 0 ? (
            <p className="text-xs text-[#8A9099] py-10 text-center">
              No hay trabajos programados para este día.
            </p>
          ) : (
            <div className="divide-y divide-[#EEF0F3]">
              {dayEvents.map((ev) => (
                <div key={ev.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="font-mono tabular-nums text-xs font-medium text-[#17191C] w-24 shrink-0 pt-0.5">
                      {ev.startTime}–{ev.endTime}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: SPECIALTY_DOT[ev.specialty] }}
                        />
                        <div className="text-sm font-semibold text-[#17191C]">{ev.title}</div>
                      </div>
                      <div className="text-xs text-[#6B7280] mt-1 flex items-center gap-1.5 flex-wrap">
                        <span>{ev.specialty}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[#8A9099]" />
                          {ev.address}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        {ev.assigneeIds.map((id) => {
                          const member = state.team.find((t) => t.id === id);
                          if (!member) return null;
                          return (
                            <span key={id} className="inline-flex items-center gap-1.5 text-[11px] text-[#4B5563]">
                              <InitialsAvatar name={member.name} color={member.color} size="sm" />
                              <span className="hidden sm:inline">{member.name.split(' ')[0]}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <StatusText
                      label={ev.status.replace('_', ' ')}
                      tone={ev.status === 'completado' ? 'positive' : ev.status === 'en_curso' ? 'accent' : 'neutral'}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setIsNew(false);
                        setEditing({ ...ev });
                      }}
                      aria-label={`Editar ${ev.title}`}
                      className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Week view */}
      {view === 'week' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-3">
          {WEEK_DAYS.map((day) => {
            const events = state.schedule
              .filter((e) => e.date === day.date)
              .sort((a, b) => a.startTime.localeCompare(b.startTime));
            return (
              <div
                key={day.date}
                className={`bg-white border rounded-2xl p-3 flex flex-col min-h-[240px] ${
                  day.isToday ? 'border-[#F28C28]/60 shadow-[0_0_0_1px_rgba(242,140,40,0.12)]' : 'border-[#E6E8EC]'
                }`}
              >
                <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-[#EEF0F3]">
                  <div className="flex items-center gap-1.5">
                    <span className={`text-xs font-semibold ${day.isToday ? 'text-[#C26A13]' : 'text-[#17191C]'}`}>
                      {day.label}
                    </span>
                    {day.isToday && (
                      <span className="text-[10px] font-medium text-[#F28C28]">· Hoy</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => startCreate(day.date)}
                    aria-label={`Añadir trabajo el ${day.label}`}
                    className="p-1 rounded-md hover:bg-[#EEF0F3] text-[#8A9099] hover:text-[#17191C] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="space-y-2 flex-1">
                  {events.length === 0 ? (
                    <span className="text-[11px] text-[#B0B6BF] block pt-2">Sin visitas</span>
                  ) : (
                    events.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          setIsNew(false);
                          setEditing({ ...ev });
                        }}
                        className="w-full text-left p-2.5 rounded-xl bg-[#F7F8FA] border border-[#EEF0F3] hover:border-[#BFC5CF] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-[#6B7280]">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: SPECIALTY_DOT[ev.specialty] }}
                          />
                          {ev.startTime}–{ev.endTime}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-[#17191C] leading-snug">
                          {ev.title}
                        </div>
                        <div className="mt-1 text-[10px] text-[#8A9099] truncate">{ev.specialty}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Month view */}
      {view === 'month' && (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[#17191C]">Diciembre 2026</h2>
            <span className="text-[11px] text-[#8A9099]">Haz clic en un día para abrir el detalle</span>
          </div>
          <div className="grid grid-cols-7 gap-2 text-xs">
            {monthDays.map((dateStr) => {
              const dayNum = parseInt(dateStr.slice(8), 10);
              const items = state.schedule.filter((e) => e.date === dateStr);
              const isToday = dateStr === '2026-12-27';
              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => {
                    setSelectedDay(dateStr);
                    setView('day');
                  }}
                  className={`min-h-[84px] p-2 rounded-xl border text-left hover:border-[#BFC5CF] transition-colors cursor-pointer ${
                    isToday ? 'border-[#F28C28] bg-[#FFFBF5]' : 'border-[#EEF0F3] bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`font-mono tabular-nums text-[11px] font-medium ${isToday ? 'text-[#C26A13]' : 'text-[#6B7280]'}`}>
                      {dayNum}
                    </span>
                    {isToday && <span className="w-1.5 h-1.5 rounded-full bg-[#F28C28]" />}
                  </div>
                  <div className="mt-1.5 space-y-1">
                    {items.slice(0, 2).map((ev) => (
                      <div key={ev.id} className="text-[10px] text-[#17191C] truncate flex items-center gap-1">
                        <span
                          className="w-1 h-1 rounded-full shrink-0"
                          style={{ backgroundColor: SPECIALTY_DOT[ev.specialty] }}
                        />
                        <span className="truncate">{ev.startTime} {ev.title}</span>
                      </div>
                    ))}
                    {items.length > 2 && (
                      <div className="text-[10px] text-[#8A9099]">+{items.length - 2} más</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Create / Edit Event Modal */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={isNew ? 'Nuevo trabajo en agenda' : 'Editar trabajo'}
        footer={
          <>
            {!isNew && editing && (
              <button
                type="button"
                onClick={() => {
                  onDeleteEvent(editing.id);
                  setEditing(null);
                }}
                className="mr-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar
              </button>
            )}
            <button type="button" onClick={() => setEditing(null)} className={secondaryBtnCls}>
              Cancelar
            </button>
            <button type="submit" form="sch-form" className={primaryBtnCls}>
              Guardar
            </button>
          </>
        }
      >
        {editing && (
          <form
            id="sch-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!editing.title.trim()) return;
              onSaveEvent(editing, isNew);
              setEditing(null);
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor="sch-title">Título del trabajo *</label>
              <input id="sch-title" required className={inputCls} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="sch-spec">Especialidad</label>
              <select id="sch-spec" className={inputCls} value={editing.specialty} onChange={(e) => setEditing({ ...editing, specialty: e.target.value as Specialty })}>
                <option value="Electricidad">Electricidad</option>
                <option value="Fontanería">Fontanería</option>
                <option value="Reformas">Reformas</option>
                <option value="Climatización">Climatización</option>
                <option value="Albañilería">Albañilería</option>
                <option value="Mantenimiento">Mantenimiento</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="sch-status">Estado</label>
              <select id="sch-status" className={inputCls} value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as ScheduleEvent['status'] })}>
                <option value="programado">Programado</option>
                <option value="en_curso">En curso</option>
                <option value="completado">Completado</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="sch-date">Fecha</label>
              <input id="sch-date" type="date" className={inputCls} value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={labelCls} htmlFor="sch-start">Inicio</label>
                <input id="sch-start" type="time" className={inputCls} value={editing.startTime} onChange={(e) => setEditing({ ...editing, startTime: e.target.value })} />
              </div>
              <div>
                <label className={labelCls} htmlFor="sch-end">Fin</label>
                <input id="sch-end" type="time" className={inputCls} value={editing.endTime} onChange={(e) => setEditing({ ...editing, endTime: e.target.value })} />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor="sch-addr">Dirección</label>
              <input id="sch-addr" className={inputCls} value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <span className={labelCls}>Empleados asignados</span>
              <div className="flex flex-wrap gap-2">
                {state.team.map((m) => {
                  const selected = editing.assigneeIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleAssignee(m.id)}
                      className={`px-3 py-1.5 text-xs rounded-lg border cursor-pointer ${
                        selected
                          ? 'bg-[#17191C] text-white border-[#17191C]'
                          : 'bg-white text-[#4B5563] border-[#D5D9E0]'
                      }`}
                    >
                      {m.name.split(' ')[0]}
                    </button>
                  );
                })}
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
