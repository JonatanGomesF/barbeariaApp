import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Link2,
  Loader2,
  MessageCircle,
  Phone,
  Plus,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  addMinutesToTime,
  calculateAvailableSlots,
} from '../services/dataService';
import type {
  Appointment,
  AppointmentStatus,
  Client,
  Profile,
  ScheduleSettings,
  Service,
} from '../types/database';

interface AgendaViewProps {
  profile: Profile;
  appointments: Appointment[];
  services: Service[];
  clients: Client[];
  workingHours: ScheduleSettings[];
  requireAuthAction: <TArgs extends unknown[]>(
    action: (...args: TArgs) => void | Promise<void>,
    friendlyMessage?: string
  ) => (...args: TArgs) => void | Promise<void>;
  onCreateAppointment: (payload: {
    service_id: string | null;
    client_name: string;
    client_phone: string;
    appointment_date: string;
    start_time: string;
    end_time: string;
    notes?: string;
  }) => Promise<void>;
  onUpdateStatus: (appointmentId: string, status: AppointmentStatus) => Promise<void>;
  onDeleteAppointment: (appointmentId: string) => Promise<void>;
  onOpenWhatsApp: (appointment: Appointment) => void;
  onPreviewPublicLink: () => void;
}

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDayBadge(dateStr: string, todayStr: string, tomorrowStr: string): {
  label: string;
  tone: 'today' | 'tomorrow' | 'future' | 'past';
} {
  const d = new Date(`${dateStr}T12:00:00`);
  const ddmm = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (dateStr === todayStr) return { label: `Hoje • ${ddmm}`, tone: 'today' };
  if (dateStr === tomorrowStr) return { label: `Amanhã • ${ddmm}`, tone: 'tomorrow' };
  if (dateStr < todayStr) return { label: `Pendente • ${ddmm}`, tone: 'past' };
  return { label: `${WEEKDAY_SHORT[d.getDay()]} • ${ddmm}`, tone: 'future' };
}

export function AgendaView({
  profile,
  appointments,
  services,
  clients,
  workingHours,
  requireAuthAction,
  onCreateAppointment,
  onUpdateStatus,
  onDeleteAppointment,
  onOpenWhatsApp,
  onPreviewPublicLink,
}: AgendaViewProps) {
  const [todayStr] = useState(() => toLocalDateStr(new Date()));
  const [tomorrowStr] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return toLocalDateStr(d);
  });

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [searchUpcoming, setSearchUpcoming] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Form states
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [serviceId, setServiceId] = useState<string>(services[0]?.id || '');
  const [formDate, setFormDate] = useState<string>(selectedDate);
  const [startTime, setStartTime] = useState('09:00');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Todos os clientes com horário marcado (cards no topo — sem precisar procurar no calendário!)
  const scheduledCards = useMemo(() => {
    const q = searchUpcoming.trim().toLowerCase();
    return appointments
      .filter((a) => a.status === 'scheduled')
      .filter((a) => {
        if (!q) return true;
        return (
          a.client_name.toLowerCase().includes(q) ||
          a.client_phone.toLowerCase().includes(q) ||
          (a.service?.name || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Futuros/hoje primeiro, depois pendentes passados
        const aFuture = a.appointment_date >= todayStr ? 0 : 1;
        const bFuture = b.appointment_date >= todayStr ? 0 : 1;
        if (aFuture !== bFuture) return aFuture - bFuture;
        return `${a.appointment_date} ${a.start_time}`.localeCompare(
          `${b.appointment_date} ${b.start_time}`
        );
      });
  }, [appointments, searchUpcoming, todayStr]);

  // Faixa de 7 dias da semana selecionada
  const weekDays = useMemo(() => {
    const base = new Date(`${selectedDate}T12:00:00`);
    const day = base.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const monday = new Date(base);
    monday.setDate(base.getDate() + mondayOffset);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const dateStr = toLocalDateStr(d);
      const count = appointments.filter(
        (a) => a.appointment_date === dateStr && a.status !== 'canceled'
      ).length;
      return {
        dateStr,
        label: WEEKDAY_SHORT[d.getDay()],
        dayNumber: d.getDate(),
        dayOfWeek: d.getDay(),
        count,
      };
    });
  }, [selectedDate, appointments]);

  const dayAppointments = useMemo(() => {
    return appointments
      .filter((a) => a.appointment_date === selectedDate)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [appointments, selectedDate]);

  const daySchedule = useMemo(() => {
    const dow = new Date(`${selectedDate}T12:00:00`).getDay();
    return workingHours.find((w) => w.day_of_week === dow);
  }, [workingHours, selectedDate]);

  const dayMetrics = useMemo(() => {
    const active = dayAppointments.filter((a) => a.status !== 'canceled');
    const completed = active.filter((a) => a.status === 'completed');
    const revenue = active.reduce((acc, a) => acc + Number(a.service?.price || 0), 0);
    return {
      total: active.length,
      completed: completed.length,
      scheduled: active.filter((a) => a.status === 'scheduled').length,
      revenue,
    };
  }, [dayAppointments]);

  const availableSlotsForForm = useMemo(() => {
    const dow = new Date(`${formDate}T12:00:00`).getDay();
    const sched = workingHours.find((w) => w.day_of_week === dow);
    const srv = services.find((s) => s.id === serviceId);
    const duration = srv?.duration_minutes || profile.default_slot_minutes || 30;
    return calculateAvailableSlots(
      sched,
      appointments,
      formDate,
      duration,
      profile.default_slot_minutes || 30
    );
  }, [formDate, workingHours, services, serviceId, profile.default_slot_minutes, appointments]);

  const shiftWeek = (daysDelta: number) => {
    const d = new Date(`${selectedDate}T12:00:00`);
    d.setDate(d.getDate() + daysDelta);
    setSelectedDate(toLocalDateStr(d));
  };

  const runStatusUpdate = async (appointmentId: string, nextStatus: AppointmentStatus) => {
    setBusyId(appointmentId);
    setActionError(null);
    try {
      await onUpdateStatus(appointmentId, nextStatus);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível atualizar o status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const runDelete = async (appointmentId: string) => {
    setBusyId(appointmentId);
    setActionError(null);
    try {
      await onDeleteAppointment(appointmentId);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível excluir o agendamento.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenNewModal = requireAuthAction(() => {
    setFormDate(selectedDate);
    setServiceId(services.find((s) => s.active)?.id || services[0]?.id || '');
    setClientName('');
    setClientPhone('');
    setNotes('');
    setIsNewModalOpen(true);
  }, 'Crie sua conta gratuita para registrar novos agendamentos na sua barbearia.');

  const handleCopyPublicLink = requireAuthAction(async () => {
    const url = `${window.location.origin}/agendar/${profile.slug}`;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  }, 'Crie sua conta gratuita para gerar e copiar o link público exclusivo da sua barbearia.');

  const handleSaveAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      const selectedService = services.find((s) => s.id === serviceId) || null;
      const duration = selectedService?.duration_minutes || profile.default_slot_minutes || 30;
      const endTime = addMinutesToTime(startTime, duration);
      await onCreateAppointment({
        service_id: selectedService?.id || null,
        client_name: clientName.trim(),
        client_phone: clientPhone.trim(),
        appointment_date: formDate,
        start_time: startTime,
        end_time: endTime,
        notes: notes.trim(),
      });
      setSelectedDate(formDate);
      setIsNewModalOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao salvar agendamento.');
    } finally {
      setSaving(false);
    }
  };

  const statusBadge = (status: AppointmentStatus) => {
    if (status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
          <CheckCircle2 className="w-3 h-3" />
          Concluído
        </span>
      );
    }
    if (status === 'canceled') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 border border-red-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-red-300">
          <XCircle className="w-3 h-3" />
          Cancelado
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
        <Clock className="w-3 h-3" />
        Agendado
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header com visual da barbearia */}
      <div className="relative rounded-3xl overflow-hidden border border-white/10 bg-zinc-900/70 backdrop-blur-xl shadow-xl">
        <img
          src="/images/barber-haircut-bg.jpg"
          alt="Barbearia"
          className="absolute inset-0 h-full w-full object-cover opacity-45"
        />
        <div className="relative p-5 sm:p-6 bg-gradient-to-r from-zinc-950/85 via-zinc-950/65 to-zinc-950/45 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-zinc-100">Agenda da Barbearia</h1>
            <p className="text-sm text-zinc-300">
              Veja todos os clientes agendados e gerencie os atendimentos da{' '}
              <strong className="text-amber-300">{profile.barbershop_name}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onPreviewPublicLink}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-950/80 hover:bg-zinc-900 border border-white/15 text-zinc-100 px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer backdrop-blur-md"
            >
              <Link2 className="w-3.5 h-3.5 text-amber-400" />
              Prévia Link Público
            </button>

            <button
              type="button"
              onClick={handleCopyPublicLink}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-950/80 hover:bg-zinc-900 border border-white/15 text-zinc-100 px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer backdrop-blur-md"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-400" />
              {copiedLink ? 'Link Copiado!' : 'Copiar Meu Link Público'}
            </button>

            <button
              type="button"
              onClick={handleOpenNewModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-4 py-2 text-xs transition-colors cursor-pointer shadow-lg shadow-amber-500/20"
            >
              <Plus className="w-4 h-4" />
              Novo Agendamento
            </button>
          </div>
        </div>
      </div>

      {actionError && (
        <div className="rounded-xl bg-red-500/15 border border-red-500/35 px-4 py-3 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="p-1 rounded-lg hover:bg-red-500/20 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* CARDS DE NOVOS CLIENTES AGENDADOS (SEM PRECISAR PROCURAR NO CALENDÁRIO) */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <CalendarCheck2 className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-100">
                Clientes Agendados ({scheduledCards.length})
              </h2>
              <p className="text-xs text-zinc-400">
                Todos os horários em aberto, do mais próximo ao mais distante
              </p>
            </div>
          </div>

          {scheduledCards.length > 0 && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchUpcoming}
                onChange={(e) => setSearchUpcoming(e.target.value)}
                placeholder="Buscar cliente ou serviço..."
                className="w-full rounded-xl bg-zinc-900 border border-zinc-800 pl-8 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
          )}
        </div>

        {scheduledCards.length === 0 ? (
          <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-6 text-center space-y-2">
            <p className="text-sm font-medium text-zinc-300">
              Nenhum cliente aguardando atendimento no momento.
            </p>
            <p className="text-xs text-zinc-500">
              Compartilhe seu Link Público ou clique em &quot;Novo Agendamento&quot; acima.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {scheduledCards.map((apt) => {
              const dayInfo = formatDayBadge(apt.appointment_date, todayStr, tomorrowStr);
              const isBusy = busyId === apt.id;
              const isOnlineBooking = (apt.notes || '')
                .toLowerCase()
                .includes('link público');

              const dayBadgeClass =
                dayInfo.tone === 'today'
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                  : dayInfo.tone === 'tomorrow'
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                    : dayInfo.tone === 'past'
                      ? 'bg-orange-500/15 border-orange-500/35 text-orange-300'
                      : 'bg-zinc-800 border-zinc-700 text-zinc-200';

              return (
                <div
                  key={apt.id}
                  className="rounded-2xl p-[1.5px] bg-gradient-to-br from-cyan-400 via-sky-500 to-pink-500 shadow-[0_0_24px_-6px_rgba(34,211,238,0.45),0_0_24px_-6px_rgba(236,72,153,0.45)] hover:shadow-[0_0_28px_-4px_rgba(34,211,238,0.65),0_0_28px_-4px_rgba(236,72,153,0.65)] transition-all"
                >
                  <div className="h-full rounded-[14.5px] bg-zinc-950/65 backdrop-blur-xl bg-gradient-to-br from-cyan-500/10 via-zinc-950/60 to-pink-500/10 border border-white/10 p-4 flex flex-col justify-between gap-3.5">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedDate(apt.appointment_date)}
                        title="Ir para este dia na grade semanal"
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold cursor-pointer hover:opacity-85 ${dayBadgeClass}`}
                      >
                        <Calendar className="w-3 h-3" />
                        {dayInfo.label}
                      </button>

                      <span className="text-sm font-extrabold text-cyan-300 tabular-nums">
                        {apt.start_time}
                        <span className="text-[11px] font-normal text-zinc-400">
                          {' '}
                          – {apt.end_time}
                        </span>
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-zinc-100 truncate flex items-center gap-1.5">
                          <User className="w-4 h-4 text-pink-400 shrink-0" />
                          <span className="truncate">{apt.client_name}</span>
                        </h3>
                        {isOnlineBooking && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 border border-cyan-400/35 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 shrink-0">
                            <Sparkles className="w-2.5 h-2.5" />
                            Online
                          </span>
                        )}
                      </div>

                      {apt.client_phone && (
                        <p className="text-xs text-zinc-300/80 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3 text-cyan-400/70" />
                          {apt.client_phone}
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl bg-white/5 backdrop-blur-md border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <span className="text-zinc-200 font-medium truncate">
                        {apt.service?.name || 'Serviço personalizado'}
                      </span>
                      {apt.service?.price ? (
                        <span className="font-bold text-emerald-400 shrink-0">
                          {Number(apt.service.price).toLocaleString('pt-BR', {
                            style: 'currency',
                            currency: 'BRL',
                          })}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Ações diretas no card */}
                  <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={requireAuthAction(
                        () => onOpenWhatsApp(apt),
                        'Crie sua conta gratuita para enviar confirmações no WhatsApp para seus clientes.'
                      )}
                      className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 py-2 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      title="Enviar WhatsApp"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Zap</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={requireAuthAction(
                        () => runStatusUpdate(apt.id, 'completed'),
                        'Crie sua conta gratuita para concluir atendimentos na sua agenda.'
                      )}
                      className="col-span-2 inline-flex items-center justify-center gap-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 py-2 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      Concluir
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={requireAuthAction(
                        () => runStatusUpdate(apt.id, 'canceled'),
                        'Crie sua conta gratuita para cancelar agendamentos.'
                      )}
                      title="Cancelar agendamento"
                      className="inline-flex items-center justify-center gap-1 rounded-xl bg-white/5 hover:bg-red-500/20 hover:text-red-300 hover:border-red-500/30 border border-white/15 text-zinc-200 py-2 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* KPIs do dia selecionado */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-zinc-900/65 backdrop-blur-md border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Agendamentos do dia</p>
          <p className="text-2xl font-bold text-zinc-100 mt-1">{dayMetrics.total}</p>
        </div>
        <div className="rounded-2xl bg-zinc-900/65 backdrop-blur-md border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Aguardando no dia</p>
          <p className="text-2xl font-bold text-amber-400 mt-1">{dayMetrics.scheduled}</p>
        </div>
        <div className="rounded-2xl bg-zinc-900/65 backdrop-blur-md border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Concluídos no dia</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1">{dayMetrics.completed}</p>
        </div>
        <div className="rounded-2xl bg-zinc-900/65 backdrop-blur-md border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Receita do dia</p>
          <p className="text-2xl font-bold text-zinc-100 mt-1">
            {dayMetrics.revenue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
          </p>
        </div>
      </div>

      {/* Seletor de semana + data */}
      <div className="rounded-2xl bg-zinc-900/65 backdrop-blur-md border border-white/10 p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
            <Calendar className="w-4 h-4 text-amber-400" />
            <span>Visualização por dia da semana</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftWeek(-7)}
              className="p-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300 hover:border-zinc-700 cursor-pointer"
              title="Semana anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayStr)}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-semibold text-amber-400 hover:border-amber-500/40 cursor-pointer"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => shiftWeek(7)}
              className="p-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300 hover:border-zinc-700 cursor-pointer"
              title="Próxima semana"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {weekDays.map((d) => {
            const isSelected = d.dateStr === selectedDate;
            const sched = workingHours.find((w) => w.day_of_week === d.dayOfWeek);
            const isClosed = sched && !sched.is_open;
            return (
              <button
                key={d.dateStr}
                type="button"
                onClick={() => setSelectedDate(d.dateStr)}
                className={`rounded-xl py-2.5 px-1 flex flex-col items-center gap-0.5 border transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-amber-500 text-zinc-950 border-amber-400 shadow-lg shadow-amber-500/10'
                    : isClosed
                      ? 'bg-zinc-950/60 text-zinc-600 border-zinc-800/70 hover:border-zinc-700'
                      : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <span className="text-[11px] font-medium uppercase">{d.label}</span>
                <span className="text-base font-bold">{d.dayNumber}</span>
                <span
                  className={`text-[10px] font-semibold px-1.5 rounded-full ${
                    isSelected
                      ? 'bg-zinc-950/20 text-zinc-950'
                      : d.count > 0
                        ? 'bg-amber-500/15 text-amber-400'
                        : 'text-zinc-600'
                  }`}
                >
                  {isClosed ? 'Fechado' : `${d.count}x`}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Grade de horários / Lista do dia */}
      <div className="rounded-2xl bg-zinc-900/65 backdrop-blur-md border border-white/10 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-semibold text-zinc-100">
              Horários —{' '}
              {new Date(`${selectedDate}T12:00:00`).toLocaleDateString('pt-BR', {
                weekday: 'long',
                day: '2-digit',
                month: 'long',
              })}
            </span>
          </div>
          {daySchedule?.is_open ? (
            <span className="text-xs text-emerald-400 font-medium">
              Aberto {daySchedule.start_time} às {daySchedule.end_time}
            </span>
          ) : (
            <span className="text-xs text-zinc-500">Barbearia fechada neste dia</span>
          )}
        </div>

        {dayAppointments.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Scissors className="w-8 h-8 text-zinc-600 mx-auto" />
            <p className="text-sm text-zinc-400">Nenhum agendamento registrado para este dia.</p>
            <button
              type="button"
              onClick={handleOpenNewModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-4 py-2 text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Agendar Horário
            </button>
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {dayAppointments.map((apt) => {
              const isBusy = busyId === apt.id;
              return (
                <div
                  key={apt.id}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-800/30 transition-colors"
                >
                  <div className="flex items-start gap-3.5">
                    <div className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-center min-w-[78px]">
                      <p className="text-sm font-bold text-amber-400">{apt.start_time}</p>
                      <p className="text-[11px] text-zinc-500">até {apt.end_time}</p>
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-zinc-100 text-sm flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-zinc-400" />
                          {apt.client_name}
                        </span>
                        {statusBadge(apt.status)}
                      </div>
                      <p className="text-xs text-zinc-400">
                        {apt.service?.name || 'Serviço personalizado'}{' '}
                        {apt.service?.price ? (
                          <span className="text-emerald-400 font-semibold">
                            •{' '}
                            {Number(apt.service.price).toLocaleString('pt-BR', {
                              style: 'currency',
                              currency: 'BRL',
                            })}
                          </span>
                        ) : null}
                      </p>
                      {apt.notes && <p className="text-xs text-zinc-500 italic">{apt.notes}</p>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={requireAuthAction(
                        () => onOpenWhatsApp(apt),
                        'Crie sua conta gratuita para enviar confirmações no WhatsApp para seus clientes.'
                      )}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </button>

                    {apt.status === 'scheduled' && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={requireAuthAction(
                            () => runStatusUpdate(apt.id, 'completed'),
                            'Crie sua conta gratuita para concluir atendimentos na sua agenda.'
                          )}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          Concluir
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={requireAuthAction(
                            () => runStatusUpdate(apt.id, 'canceled'),
                            'Crie sua conta gratuita para cancelar agendamentos.'
                          )}
                          className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Cancelar
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={requireAuthAction(
                        () => runDelete(apt.id),
                        'Crie sua conta gratuita para remover agendamentos.'
                      )}
                      title="Excluir"
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Novo Agendamento */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
              <h3 className="text-base font-bold text-zinc-100">Novo Agendamento</h3>
              <button
                type="button"
                onClick={() => setIsNewModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAppointment} className="p-5 space-y-4">
              {clients.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Selecionar cliente cadastrado (opcional)
                  </label>
                  <select
                    onChange={(e) => {
                      const found = clients.find((c) => c.id === e.target.value);
                      if (found) {
                        setClientName(found.name);
                        setClientPhone(found.phone);
                      }
                    }}
                    defaultValue=""
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-500"
                  >
                    <option value="">-- Digitar novo cliente --</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Nome do Cliente
                  </label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ex: João Silva"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">WhatsApp</label>
                  <input
                    type="tel"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Serviço</label>
                <select
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — R$ {Number(s.price).toFixed(2)} ({s.duration_minutes} min)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Data</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Horário</label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {availableSlotsForForm.length > 0 && (
                <div>
                  <p className="text-[11px] text-zinc-400 mb-1.5">Sugestão de horários livres:</p>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {availableSlotsForForm.slice(0, 12).map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setStartTime(slot)}
                        className={`rounded-lg px-2 py-1 text-xs font-medium border cursor-pointer ${
                          startTime === slot
                            ? 'bg-amber-500 text-zinc-950 border-amber-400'
                            : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                        }`}
                      >
                        {slot}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Observações (opcional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex: Degradê baixo na navalha"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              {actionError && (
                <div className="rounded-xl bg-red-500/15 border border-red-500/35 px-3 py-2 text-xs text-red-200">
                  {actionError}
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold py-2.5 text-sm transition-colors cursor-pointer"
              >
                {saving ? 'Salvando...' : 'Confirmar Agendamento'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
