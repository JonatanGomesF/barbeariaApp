import { useState } from 'react';
import { CheckCircle2, Clock, Save, Store } from 'lucide-react';
import type { Profile, ScheduleSettings } from '../types/database';

interface DisponibilidadeViewProps {
  profile: Profile;
  workingHours: ScheduleSettings[];
  requireAuthAction: <TArgs extends unknown[]>(
    action: (...args: TArgs) => void | Promise<void>,
    friendlyMessage?: string
  ) => (...args: TArgs) => void | Promise<void>;
  onSave: (
    hours: ScheduleSettings[],
    slotMinutes: number,
    profilePatch: { barbershop_name: string; slug: string; phone: string }
  ) => Promise<void>;
}

const DAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export function DisponibilidadeView({
  profile,
  workingHours,
  requireAuthAction,
  onSave,
}: DisponibilidadeViewProps) {
  const [hours, setHours] = useState<ScheduleSettings[]>(workingHours);
  const [slotMinutes, setSlotMinutes] = useState<number>(profile.default_slot_minutes || 30);
  const [barbershopName, setBarbershopName] = useState(profile.barbershop_name);
  const [slug, setSlug] = useState(profile.slug);
  const [phone, setPhone] = useState(profile.phone || '');
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const updateDay = (dayOfWeek: number, patch: Partial<ScheduleSettings>) => {
    setHours((prev) =>
      prev.map((item) => (item.day_of_week === dayOfWeek ? { ...item, ...patch } : item))
    );
  };

  const handleSave = requireAuthAction(async () => {
    setSaving(true);
    setSavedFeedback(false);
    try {
      await onSave(hours, slotMinutes, {
        barbershop_name: barbershopName.trim() || profile.barbershop_name,
        slug: slug.trim() || profile.slug,
        phone: phone.trim(),
      });
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 3000);
    } finally {
      setSaving(false);
    }
  }, 'Crie sua conta gratuita para salvar seus horários de atendimento e personalizar seu link público.');

  // Ordenar Segunda (1) -> Sábado (6) -> Domingo (0)
  const orderedDays = [...hours].sort((a, b) => {
    const orderA = a.day_of_week === 0 ? 7 : a.day_of_week;
    const orderB = b.day_of_week === 0 ? 7 : b.day_of_week;
    return orderA - orderB;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Disponibilidade &amp; Horários</h1>
          <p className="text-sm text-zinc-400">
            Configure os dias trabalhados, intervalo de almoço e duração padrão dos cortes.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold px-5 py-2.5 text-xs transition-colors cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvando...' : 'Salvar Horários'}
        </button>
      </div>

      {savedFeedback && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          Configurações de disponibilidade atualizadas com sucesso!
        </div>
      )}

      {/* Dados da Barbearia & Intervalo Padrão */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Store className="w-4 h-4 text-amber-400" />
            Dados da Barbearia &amp; Link Público
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nome da Barbearia</label>
              <input
                type="text"
                value={barbershopName}
                onChange={(e) => setBarbershopName(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Slug do Link (/agendar/...)</label>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">WhatsApp</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Clock className="w-4 h-4 text-amber-400" />
            Intervalo Padrão da Grade
          </div>
          <p className="text-xs text-zinc-400">
            Define de quanto em quanto tempo os horários livres aparecem para o cliente.
          </p>
          <div className="grid grid-cols-4 gap-2 pt-1">
            {[15, 30, 45, 60].map((min) => (
              <button
                key={min}
                type="button"
                onClick={() => setSlotMinutes(min)}
                className={`rounded-xl py-2 text-xs font-bold border transition-colors cursor-pointer ${
                  slotMinutes === min
                    ? 'bg-amber-500 text-zinc-950 border-amber-400'
                    : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                {min === 60 ? '1h' : `${min}m`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dias da Semana */}
      <div className="rounded-2xl bg-zinc-900 border border-zinc-800 divide-y divide-zinc-800">
        {orderedDays.map((day) => (
          <div
            key={day.day_of_week}
            className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
          >
            <div className="flex items-center justify-between lg:w-52">
              <span className="font-semibold text-sm text-zinc-100">
                {DAY_NAMES[day.day_of_week]}
              </span>
              <button
                type="button"
                onClick={() => updateDay(day.day_of_week, { is_open: !day.is_open })}
                className={`rounded-full px-3 py-1 text-xs font-semibold border transition-colors cursor-pointer ${
                  day.is_open
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                }`}
              >
                {day.is_open ? 'Aberto' : 'Fechado'}
              </button>
            </div>

            {day.is_open ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Abertura</label>
                  <input
                    type="time"
                    value={day.start_time}
                    onChange={(e) => updateDay(day.day_of_week, { start_time: e.target.value })}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Fechamento</label>
                  <input
                    type="time"
                    value={day.end_time}
                    onChange={(e) => updateDay(day.day_of_week, { end_time: e.target.value })}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Início Almoço</label>
                  <input
                    type="time"
                    value={day.break_start || ''}
                    onChange={(e) =>
                      updateDay(day.day_of_week, { break_start: e.target.value || null })
                    }
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Fim Almoço</label>
                  <input
                    type="time"
                    value={day.break_end || ''}
                    onChange={(e) =>
                      updateDay(day.day_of_week, { break_end: e.target.value || null })
                    }
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-zinc-500 flex-1">
                Dia configurado como descanso (não aparece no link público).
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
