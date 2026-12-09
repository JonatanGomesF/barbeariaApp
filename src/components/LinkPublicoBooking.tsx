import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Phone,
  Scissors,
  Sparkles,
  User,
} from 'lucide-react';
import {
  type PublicBarbershopData,
  addMinutesToTime,
  calculateAvailableSlots,
  createPublicAppointment,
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

  // Próximos 14 dias em que a barbearia está aberta e tem horários disponíveis
  const availableDays = useMemo(() => {
    if (!data || !selectedService) return [];
    const results: Array<{
      dateStr: string;
      weekday: string;
      dayNum: string;
      monthShort: string;
      slots: string[];
    }> = [];

    const step = data.profile.default_slot_minutes || 30;
    const base = new Date(`${baseDateStr}T12:00:00`);
    for (let i = 0; i < 14; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const dateStr = formatLocalDate(d);
      const sched = data.workingHours.find((w) => w.day_of_week === d.getDay());
      const slots = calculateAvailableSlots(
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
        });
      }
    }
    return results;
  }, [data, selectedService, baseDateStr]);

  const effectiveSelectedDate = useMemo(() => {
    if (availableDays.length === 0) return '';
    return availableDays.some((d) => d.dateStr === selectedDate)
      ? selectedDate
      : availableDays[0].dateStr;
  }, [availableDays, selectedDate]);

  const currentDaySlots = useMemo(() => {
    return availableDays.find((d) => d.dateStr === effectiveSelectedDate)?.slots || [];
  }, [availableDays, effectiveSelectedDate]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !selectedService || !effectiveSelectedDate || !selectedTime) return;
    setError(null);
    setSubmitting(true);
    try {
      const endTime = addMinutesToTime(selectedTime, selectedService.duration_minutes);
      const created = await createPublicAppointment(
        data.profile.id,
        {
          service_id: selectedService.id,
          client_name: clientName.trim(),
          client_phone: clientPhone.trim(),
          appointment_date: effectiveSelectedDate,
          start_time: selectedTime,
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
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4 text-sm text-zinc-400">
        Carregando agenda da barbearia...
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
        <div className="max-w-md w-full rounded-2xl bg-zinc-900 border border-emerald-500/30 p-6 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8 text-emerald-400" />
          </div>
          <h1 className="text-xl font-bold text-zinc-100">Horário Confirmado!</h1>
          <p className="text-sm text-zinc-400">
            Seu agendamento na <strong className="text-zinc-200">{data.profile.barbershop_name}</strong>{' '}
            foi reservado com sucesso.
          </p>

          <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-4 text-left space-y-2 text-xs">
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
    <div className="min-h-screen bg-zinc-950 text-zinc-100 py-6 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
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

        {/* Header da Barbearia */}
        <div className="rounded-2xl bg-gradient-to-br from-zinc-900 via-zinc-900 to-amber-500/10 border border-zinc-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Scissors className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                <Sparkles className="w-3 h-3" />
                Agendamento Online • Sem Cadastro
              </span>
              <h1 className="text-xl font-bold text-zinc-100">{data.profile.barbershop_name}</h1>
              <p className="text-xs text-zinc-400">Escolha o serviço, o dia e o melhor horário.</p>
            </div>
          </div>

          {data.isDemoFallback && (
            <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-[11px] font-semibold text-amber-300 self-start sm:self-center">
              Prévia Demonstração
            </span>
          )}
        </div>

        <form onSubmit={handleConfirm} className="space-y-6">
          {/* Passo 1: Serviço */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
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
                        ? 'bg-amber-500/15 border-amber-500 text-zinc-100'
                        : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700 text-zinc-300'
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
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-zinc-950 text-xs font-extrabold flex items-center justify-center">
                2
              </span>
              Escolha o Dia Disponível
            </h2>

            {availableDays.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Não há horários livres nos próximos dias para este serviço.
              </p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {availableDays.map((day) => {
                  const isSelected = day.dateStr === effectiveSelectedDate;
                  return (
                    <button
                      key={day.dateStr}
                      type="button"
                      onClick={() => {
                        setSelectedDate(day.dateStr);
                        setSelectedTime('');
                      }}
                      className={`rounded-xl px-3.5 py-2.5 min-w-[78px] flex flex-col items-center border transition-all shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500 text-zinc-950 border-amber-400'
                          : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      <span className="text-[10px] uppercase font-semibold">{day.weekday}</span>
                      <span className="text-lg font-extrabold leading-tight">{day.dayNum}</span>
                      <span className="text-[10px] uppercase opacity-80">{day.monthShort}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Passo 3: Horário livre */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-zinc-950 text-xs font-extrabold flex items-center justify-center">
                3
              </span>
              Horários Livres
            </h2>
            {currentDaySlots.length === 0 ? (
              <p className="text-xs text-zinc-400">Selecione um dia com horários disponíveis.</p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {currentDaySlots.map((slot) => {
                  const active = selectedTime === slot;
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => setSelectedTime(slot)}
                      className={`rounded-xl py-2 text-xs font-bold border transition-all cursor-pointer ${
                        active
                          ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                          : 'bg-zinc-950 text-zinc-200 border-zinc-800 hover:border-emerald-500/50'
                      }`}
                    >
                      {slot}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Passo 4: Seus Dados */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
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
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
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
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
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
              disabled={submitting || !selectedService || !effectiveSelectedDate || !selectedTime}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 font-extrabold py-3 text-sm transition-colors cursor-pointer"
            >
              <Calendar className="w-4 h-4" />
              {submitting
                ? 'Confirmando...'
                : selectedTime
                  ? `Confirmar Horário (${selectedTime})`
                  : 'Selecione um horário acima'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
