import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  Phone,
  Radio,
  Scissors,
  Sparkles,
  User,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  type PublicBarbershopData,
  type SlotStatus,
  addMinutesToTime,
  calculateDaySlotStatuses,
  createPublicAppointment,
  getPublicAppointmentsByBarber,
  getPublicBarbershopBySlug,
} from '../services/dataService';
import type { Appointment, Service } from '../types/database';

interface LinkPublicoBookingProps {
  slug: string;
  onBackToDashboard?: () => void;
}

const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function LinkPublicoBooking({ slug, onBackToDashboard }: LinkPublicoBookingProps) {
  const [data, setData] = useState<PublicBarbershopData | null>(null);
  const [loading, setLoading] = useState(true);
  const [baseDateStr] = useState(() => formatLocalDate(new Date()));
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmedAppointment, setConfirmedAppointment] = useState<Appointment | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getPublicBarbershopBySlug(slug)
      .then((res) => {
        if (!active) return;
        setData(res);
        if (res && res.services.length > 0) {
          setSelectedService(res.services[0]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const barberId = data?.profile.id;
  const isDemoFallback = data?.isDemoFallback ?? false;

  // Realtime + sincronização periódica na vitrine pública para marcar "Não disponível" ao vivo
  useEffect(() => {
    if (!barberId || isDemoFallback || !isSupabaseConfigured) return;

    const syncLatestAppointments = async () => {
      const latest = await getPublicAppointmentsByBarber(barberId);
      setData((prev) => (prev ? { ...prev, appointments: latest } : prev));
    };

    const channel = supabase
      .channel(`public-vitrine-${barberId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `barber_id=eq.${barberId}`,
        },
        () => {
          void syncLatestAppointments();
        }
      )
      .subscribe();

    const interval = window.setInterval(() => {
      void syncLatestAppointments();
    }, 15000);

    return () => {
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [barberId, isDemoFallback]);

  // Próximos 14 dias em que a barbearia está aberta (exibindo horários livres E ocupados como "Não disponível")
  const openDays = useMemo(() => {
    if (!data || !selectedService) return [];
    const results: Array<{
      dateStr: string;
      weekday: string;
      dayNum: string;
      monthShort: string;
      slots: SlotStatus[];
      availableCount: number;
    }> = [];

    const step = data.profile.default_slot_minutes || 30;
    const base = new Date(`${baseDateStr}T12:00:00`);
    for (let i = 0; i < 14; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const dateStr = formatLocalDate(d);
      const sched = data.workingHours.find((w) => w.day_of_week === d.getDay());
      const slots = calculateDaySlotStatuses(
        sched,
        data.appointments,
        dateStr,
        selectedService.duration_minutes,
        step
      );
      if (slots.length > 0) {
        results.push({
          dateStr,
          weekday: WEEKDAY_LABELS[d.getDay()],
          dayNum: String(d.getDate()).padStart(2, '0'),
          monthShort: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''),
          slots,
          availableCount: slots.filter((s) => s.available).length,
        });
      }
    }
    return results;
  }, [data, selectedService, baseDateStr]);

  const effectiveSelectedDate = useMemo(() => {
    if (openDays.length === 0) return '';
    if (openDays.some((d) => d.dateStr === selectedDate)) return selectedDate;
    const firstWithFree = openDays.find((d) => d.availableCount > 0);
    return (firstWithFree || openDays[0]).dateStr;
  }, [openDays, selectedDate]);

  const currentDaySlots = useMemo(() => {
    return openDays.find((d) => d.dateStr === effectiveSelectedDate)?.slots || [];
  }, [openDays, effectiveSelectedDate]);

  // Se o horário selecionado ficar indisponível em tempo real, limpa a seleção
  const validSelectedTime = useMemo(() => {
    if (!selectedTime) return '';
    const found = currentDaySlots.find((s) => s.time === selectedTime);
    return found && found.available ? selectedTime : '';
  }, [currentDaySlots, selectedTime]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !selectedService || !effectiveSelectedDate || !validSelectedTime) return;
    setError(null);
    setSubmitting(true);
    try {
      const endTime = addMinutesToTime(validSelectedTime, selectedService.duration_minutes);
      const created = await createPublicAppointment(
        data.profile.id,
        {
          service_id: selectedService.id,
          client_name: clientName.trim(),
          client_phone: clientPhone.trim(),
          appointment_date: effectiveSelectedDate,
          start_time: validSelectedTime,
          end_time: endTime,
        },
        data.isDemoFallback
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              appointments: [...prev.appointments, created],
            }
          : prev
      );
      setConfirmedAppointment(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao confirmar agendamento.');
      if (!data.isDemoFallback && isSupabaseConfigured) {
        const refreshed = await getPublicAppointmentsByBarber(data.profile.id);
        setData((prev) => (prev ? { ...prev, appointments: refreshed } : prev));
        setSelectedTime('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4 text-sm text-zinc-400">
        Carregando vitrine da barbearia...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-zinc-900 border border-zinc-800 p-6 text-center space-y-3">
          <Scissors className="w-8 h-8 text-amber-400 mx-auto" />
          <h1 className="text-lg font-bold text-zinc-100">Barbearia não encontrada</h1>
          <p className="text-sm text-zinc-400">
            Verifique se o link <code className="text-amber-300">/agendar/{slug}</code> está
            correto.
          </p>
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 text-zinc-950 font-semibold px-4 py-2 text-xs cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar ao Painel
            </button>
          )}
        </div>
      </div>
    );
  }

  if (confirmedAppointment) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-zinc-900/90 backdrop-blur-xl border border-emerald-500/35 p-6 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8 text-emerald-400" />
          </div>
          <h1 className="text-xl font-bold text-zinc-100">Horário Confirmado!</h1>
          <p className="text-sm text-zinc-400">
            Seu agendamento na <strong className="text-zinc-200">{data.profile.barbershop_name}</strong>{' '}
            foi reservado com sucesso.
          </p>

          <div className="rounded-xl bg-zinc-950/90 border border-zinc-800 p-4 text-left space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-zinc-400">Cliente:</span>
              <span className="font-semibold text-zinc-100">{confirmedAppointment.client_name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Serviço:</span>
              <span className="font-semibold text-amber-300">{selectedService?.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Data:</span>
              <span className="font-semibold text-zinc-100">
                {new Date(`${confirmedAppointment.appointment_date}T12:00:00`).toLocaleDateString(
                  'pt-BR'
                )}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Horário:</span>
              <span className="font-semibold text-emerald-400">
                {confirmedAppointment.start_time} às {confirmedAppointment.end_time}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setConfirmedAppointment(null);
                setSelectedTime('');
                setClientName('');
                setClientPhone('');
              }}
              className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold py-2.5 text-xs cursor-pointer"
            >
              Fazer Outro Agendamento
            </button>
            {onBackToDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="w-full rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold py-2.5 text-xs cursor-pointer"
              >
                Voltar ao Painel do Barbeiro
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 py-6 px-4 relative overflow-hidden">
      {/* Fundo atmosférico da vitrine pública */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <img
          src="/images/barber-chair-bg.jpg"
          alt=""
          className="h-full w-full object-cover opacity-45 scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/65 via-zinc-950/45 to-zinc-950/80" />
      </div>

      <div className="max-w-2xl mx-auto space-y-6 relative z-10">
        {onBackToDashboard && (
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 text-xs text-amber-400 hover:text-amber-300 font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Voltar ao Painel Administrativo
          </button>
        )}

        {/* Header Hero com Imagem de Corte */}
        <div className="relative rounded-3xl bg-zinc-900/75 backdrop-blur-xl border border-white/15 overflow-hidden shadow-2xl">
          <img
            src="/images/barber-haircut-bg.jpg"
            alt="Barbeiro realizando corte"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
          <div className="relative p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-zinc-950/80 via-zinc-950/55 to-amber-500/15">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0 backdrop-blur-md">
                <Scissors className="w-6 h-6 text-amber-400" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                    <Sparkles className="w-3 h-3" />
                    Agendamento Online • Sem Cadastro
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    <Radio className="w-2.5 h-2.5 animate-pulse" />
                    Tempo Real
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-zinc-100 mt-0.5">
                  {data.profile.barbershop_name}
                </h1>
                <p className="text-xs text-zinc-300">
                  Escolha o serviço, o dia e garanta seu horário na cadeira.
                </p>
              </div>
            </div>

            {data.isDemoFallback && (
              <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-[11px] font-semibold text-amber-300 self-start sm:self-center">
                Prévia Demonstração
              </span>
            )}
          </div>
        </div>

        {/* Galeria Visual da Vitrine (Cadeira, Corte, Barba) */}
        <div className="grid grid-cols-3 gap-2.5">
          {[
            {
              src: '/images/barber-chair-bg.jpg',
              title: 'Ambiente Premium',
              subtitle: 'Cadeiras clássicas',
            },
            {
              src: '/images/barber-haircut-bg.jpg',
              title: 'Corte & Fade',
              subtitle: 'Acabamento preciso',
            },
            {
              src: '/images/barber-beard-bg.jpg',
              title: 'Barba & Navalha',
              subtitle: 'Cuidado completo',
            },
          ].map((card) => (
            <div
              key={card.title}
              className="group relative h-24 sm:h-28 rounded-2xl overflow-hidden border border-white/10 bg-zinc-900 shadow-lg"
            >
              <img
                src={card.src}
                alt={card.title}
                loading="lazy"
                className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500 opacity-80"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/95 via-zinc-950/35 to-transparent" />
              <div className="absolute bottom-2 left-2.5 right-2.5">
                <p className="text-[11px] sm:text-xs font-bold text-zinc-100 leading-tight truncate">
                  {card.title}
                </p>
                <p className="text-[10px] text-amber-300/90 truncate">{card.subtitle}</p>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleConfirm} className="space-y-6">
          {/* Passo 1: Serviço */}
          <div className="rounded-2xl bg-zinc-900/85 backdrop-blur-xl border border-zinc-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-zinc-950 text-xs font-extrabold flex items-center justify-center">
                1
              </span>
              Escolha o Serviço
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {data.services.map((srv) => {
                const active = selectedService?.id === srv.id;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => {
                      setSelectedService(srv);
                      setSelectedTime('');
                    }}
                    className={`rounded-xl p-3.5 text-left border transition-all cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 border-amber-500 text-zinc-100 shadow-lg shadow-amber-500/10'
                        : 'bg-zinc-950/80 border-zinc-800 hover:border-zinc-700 text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs sm:text-sm">{srv.name}</span>
                      <span className="text-xs font-bold text-emerald-400">
                        {Number(srv.price).toLocaleString('pt-BR', {
                          style: 'currency',
                          currency: 'BRL',
                        })}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Duração: {srv.duration_minutes} min
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Passo 2: Dia disponível */}
          <div className="rounded-2xl bg-zinc-900/85 backdrop-blur-xl border border-zinc-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-zinc-950 text-xs font-extrabold flex items-center justify-center">
                2
              </span>
              Escolha o Dia
            </h2>

            {openDays.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Não há horários abertos nos próximos dias para este serviço.
              </p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {openDays.map((day) => {
                  const isSelected = day.dateStr === effectiveSelectedDate;
                  const isFull = day.availableCount === 0;
                  return (
                    <button
                      key={day.dateStr}
                      type="button"
                      onClick={() => {
                        setSelectedDate(day.dateStr);
                        setSelectedTime('');
                      }}
                      className={`rounded-xl px-3.5 py-2.5 min-w-[84px] flex flex-col items-center border transition-all shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500 text-zinc-950 border-amber-400'
                          : isFull
                            ? 'bg-zinc-950/60 text-zinc-500 border-zinc-800/80'
                            : 'bg-zinc-950/80 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      <span className="text-[10px] uppercase font-semibold">{day.weekday}</span>
                      <span className="text-lg font-extrabold leading-tight">{day.dayNum}</span>
                      <span className="text-[10px] uppercase opacity-80">{day.monthShort}</span>
                      <span
                        className={`mt-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                          isSelected
                            ? 'bg-zinc-950/20 text-zinc-950'
                            : isFull
                              ? 'bg-red-500/15 text-red-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {isFull ? 'Lotado' : `${day.availableCount} livres`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Passo 3: Horários (mostrando livres e ocupados como "Não disponível") */}
          <div className="rounded-2xl bg-zinc-900/85 backdrop-blur-xl border border-zinc-800 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-amber-500 text-zinc-950 text-xs font-extrabold flex items-center justify-center">
                  3
                </span>
                Horários do Dia
              </h2>

              <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  Disponível
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-red-400" />
                  Não disponível
                </span>
              </div>
            </div>

            {currentDaySlots.length === 0 ? (
              <p className="text-xs text-zinc-400">Selecione um dia com expediente aberto.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {currentDaySlots.map((slot) => {
                  const active = validSelectedTime === slot.time;
                  if (!slot.available) {
                    return (
                      <button
                        key={slot.time}
                        type="button"
                        disabled
                        title="Horário já reservado por outro cliente"
                        className="rounded-xl py-2 px-2 border border-red-500/20 bg-zinc-950/60 text-zinc-500 flex flex-col items-center justify-center gap-0.5 cursor-not-allowed opacity-75"
                      >
                        <span className="text-xs font-bold line-through text-zinc-500">
                          {slot.time}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-400">
                          <Lock className="w-2.5 h-2.5" />
                          Não disponível
                        </span>
                      </button>
                    );
                  }

                  return (
                    <button
                      key={slot.time}
                      type="button"
                      onClick={() => setSelectedTime(slot.time)}
                      className={`rounded-xl py-2.5 px-2 text-xs font-bold border transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                        active
                          ? 'bg-emerald-500 text-zinc-950 border-emerald-400 shadow-lg shadow-emerald-500/20'
                          : 'bg-zinc-950/85 text-zinc-100 border-zinc-800 hover:border-emerald-500/50'
                      }`}
                    >
                      <span>{slot.time}</span>
                      <span
                        className={`text-[10px] font-medium ${
                          active ? 'text-zinc-900' : 'text-emerald-400'
                        }`}
                      >
                        {active ? 'Selecionado' : 'Disponível'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Passo 4: Seus Dados */}
          <div className="rounded-2xl bg-zinc-900/85 backdrop-blur-xl border border-zinc-800 p-5 space-y-4">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-zinc-950 text-xs font-extrabold flex items-center justify-center">
                4
              </span>
              Seus Dados para Confirmação
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Seu Nome</label>
                <div className="relative">
                  <User className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ex: Pedro Henrique"
                    className="w-full rounded-xl bg-zinc-950/90 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Seu WhatsApp</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    required
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full rounded-xl bg-zinc-950/90 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={
                submitting || !selectedService || !effectiveSelectedDate || !validSelectedTime
              }
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 font-extrabold py-3 text-sm transition-colors cursor-pointer"
            >
              <Calendar className="w-4 h-4" />
              {submitting
                ? 'Confirmando...'
                : validSelectedTime
                  ? `Confirmar Horário (${validSelectedTime})`
                  : 'Selecione um horário disponível acima'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
