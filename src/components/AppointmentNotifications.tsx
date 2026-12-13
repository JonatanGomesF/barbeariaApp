import { useMemo, useState } from 'react';
import { Bell, BellRing, CalendarCheck2, CheckCircle2, Clock, Sparkles, X } from 'lucide-react';
import type { Appointment } from '../types/database';
import {
  enableMobileNotifications,
  formatBarberNotificationMessage,
  sendTestNotificationToBar,
  syncPushSubscriptionForBarber,
} from '../utils/notifications';

interface AppointmentNotificationsProps {
  appointments: Appointment[];
  latestRealtimeAppointment: Appointment | null;
  onDismissRealtime: () => void;
  onGoToAgenda: () => void;
}

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AppointmentNotificationBell({
  appointments,
  barberId,
  accessToken,
  onGoToAgenda,
  compact = false,
}: {
  appointments: Appointment[];
  barberId?: string;
  accessToken?: string;
  onGoToAgenda: () => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [todayStr] = useState(() => toLocalDateStr(new Date()));
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);

  const upcomingScheduled = useMemo(() => {
    return appointments
      .filter((a) => a.status === 'scheduled' && a.appointment_date >= todayStr)
      .sort((a, b) =>
        `${a.appointment_date} ${a.start_time}`.localeCompare(
          `${b.appointment_date} ${b.start_time}`
        )
      );
  }, [appointments, todayStr]);

  const handleRequestPermission = async () => {
    const res = await enableMobileNotifications(barberId, upcomingScheduled);
    setPermState(res.permission);
    if (res.permission === 'granted') {
      setPushStatusMsg(
        res.pushSubscribed
          ? 'Push em segundo plano ativo neste aparelho!'
          : res.reason || 'Alertas locais ativados.'
      );
    }
  };

  const handleTestBar = async () => {
    if (barberId) {
      const sync = await syncPushSubscriptionForBarber(barberId);
      if (!sync.subscribed && sync.reason) {
        setPushStatusMsg(sync.reason);
      }
    }
    const res = await sendTestNotificationToBar(accessToken, upcomingScheduled[0]);
    if (res.sent > 0) {
      setPushStatusMsg(`Push enviado para ${res.sent} dispositivo(s)!`);
    } else if (res.error) {
      setPushStatusMsg(res.error);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={
          compact
            ? 'relative p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-200 hover:border-amber-500/40 cursor-pointer'
            : 'w-full flex items-center justify-between rounded-xl bg-zinc-900 hover:bg-zinc-800/80 border border-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-200 transition-colors cursor-pointer'
        }
        aria-label="Notificações de agendamentos"
      >
        <span className="flex items-center gap-2">
          {upcomingScheduled.length > 0 ? (
            <BellRing className="w-4 h-4 text-amber-400" />
          ) : (
            <Bell className="w-4 h-4 text-zinc-400" />
          )}
          {!compact && <span>Notificações</span>}
        </span>

        {upcomingScheduled.length > 0 && (
          <span
            className={
              compact
                ? 'absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] rounded-full bg-amber-500 text-zinc-950 text-[10px] font-extrabold flex items-center justify-center px-1'
                : 'rounded-full bg-amber-500 text-zinc-950 text-[10px] font-extrabold px-2 py-0.5'
            }
          >
            {upcomingScheduled.length}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className={`z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden ${
              compact ? 'fixed right-4 top-14' : 'absolute left-0 bottom-12'
            }`}
          >
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarCheck2 className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-zinc-100">
                  Agendamentos Ativos ({upcomingScheduled.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {permState === 'default' && (
              <div className="px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-between gap-2">
                <span className="text-[11px] text-amber-200">
                  Ative para receber mesmo com o app fechado.
                </span>
                <button
                  type="button"
                  onClick={handleRequestPermission}
                  className="shrink-0 rounded-lg bg-amber-500 text-zinc-950 font-bold px-2.5 py-1 text-[10px] cursor-pointer"
                >
                  Ativar
                </button>
              </div>
            )}

            {permState === 'granted' && (
              <div className="px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/20 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Alertas no celular ativos
                  </span>
                  <button
                    type="button"
                    onClick={handleTestBar}
                    className="text-[10px] font-semibold text-emerald-200 underline underline-offset-2 cursor-pointer"
                  >
                    Testar barra
                  </button>
                </div>
                {pushStatusMsg && (
                  <p className="text-[10px] text-amber-200 leading-snug">{pushStatusMsg}</p>
                )}
              </div>
            )}

            {permState === 'denied' && (
              <div className="px-4 py-2 bg-red-500/10 border-b border-red-500/20 text-[11px] text-red-300">
                Notificações bloqueadas no navegador. Libere nas configurações do site.
              </div>
            )}

            <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800/70">
              {upcomingScheduled.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500">
                  Nenhum cliente agendado no momento.
                </div>
              ) : (
                upcomingScheduled.map((apt) => (
                  <button
                    key={apt.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onGoToAgenda();
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-zinc-800/40 transition-colors flex items-start gap-2.5 cursor-pointer"
                  >
                    <div className="w-2 h-2 rounded-full bg-amber-400 mt-1.5 shrink-0" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-zinc-100 leading-snug">
                        {formatBarberNotificationMessage(apt)}
                      </p>
                      <p className="text-[11px] text-zinc-400 flex items-center gap-1">
                        <Clock className="w-3 h-3 text-zinc-500" />
                        {apt.service?.name || 'Atendimento'}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function EnableNotificationBarBanner({
  barberId,
  appointments,
}: {
  barberId?: string;
  appointments: Appointment[];
}) {
  const [todayStr] = useState(() => toLocalDateStr(new Date()));
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [dismissed, setDismissed] = useState(false);

  if (permState !== 'default' || dismissed) return null;

  const upcomingScheduled = appointments
    .filter((a) => a.status === 'scheduled' && a.appointment_date >= todayStr)
    .sort((a, b) =>
      `${a.appointment_date} ${a.start_time}`.localeCompare(
        `${b.appointment_date} ${b.start_time}`
      )
    );

  return (
    <div className="mb-3 rounded-2xl bg-zinc-900 border border-zinc-800 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5 text-xs text-zinc-300">
        <Bell className="w-4 h-4 text-amber-400 shrink-0" />
        <span>
          Ative as notificações para receber alertas na{' '}
          <strong className="text-zinc-100">barra de notificações do seu celular</strong> mesmo com
          o aplicativo fechado.
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
        <button
          type="button"
          onClick={async () => {
            const res = await enableMobileNotifications(barberId, upcomingScheduled);
            setPermState(res.permission);
          }}
          className="rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-3 py-1.5 text-xs cursor-pointer"
        >
          Ativar no Celular
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dispensar"
          className="p-1 text-zinc-500 hover:text-zinc-300 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function AppointmentToastBanner({
  appointments,
  latestRealtimeAppointment,
  onDismissRealtime,
  onGoToAgenda,
}: AppointmentNotificationsProps) {
  const [todayStr] = useState(() => toLocalDateStr(new Date()));
  const [dismissedIdsKey, setDismissedIdsKey] = useState<string>('');

  const upcomingScheduled = useMemo(() => {
    return appointments
      .filter((a) => a.status === 'scheduled' && a.appointment_date >= todayStr)
      .sort((a, b) =>
        `${a.appointment_date} ${a.start_time}`.localeCompare(
          `${b.appointment_date} ${b.start_time}`
        )
      );
  }, [appointments, todayStr]);

  const currentIdsKey = upcomingScheduled.map((a) => a.id).join(',');

  const activeToast = latestRealtimeAppointment || upcomingScheduled[0] || null;
  const isRealtime = Boolean(latestRealtimeAppointment);

  if (!activeToast) return null;
  if (!isRealtime && dismissedIdsKey === currentIdsKey) return null;

  const extraCount = isRealtime ? 0 : Math.max(0, upcomingScheduled.length - 1);

  return (
    <div className="mb-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-zinc-900 to-emerald-500/10 border border-amber-500/35 px-4 py-3 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/35 flex items-center justify-center shrink-0">
          {isRealtime ? (
            <Sparkles className="w-4 h-4 text-emerald-400" />
          ) : (
            <BellRing className="w-4 h-4 text-amber-400" />
          )}
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
            {isRealtime ? 'Novo Agendamento Recebido!' : 'Lembrete de Agendamento'}
          </p>
          <p className="text-xs sm:text-sm font-semibold text-zinc-100">
            {formatBarberNotificationMessage(activeToast)}
            {extraCount > 0 && (
              <span className="text-amber-300 font-normal">
                {' '}
                (+{extraCount} {extraCount === 1 ? 'outro horário' : 'outros horários'})
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
        <button
          type="button"
          onClick={() => {
            if (isRealtime) onDismissRealtime();
            onGoToAgenda();
          }}
          className="rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-3 py-1.5 text-xs transition-colors cursor-pointer"
        >
          Ver Agenda
        </button>
        <button
          type="button"
          onClick={() => {
            if (isRealtime) {
              onDismissRealtime();
            } else {
              setDismissedIdsKey(currentIdsKey);
            }
          }}
          aria-label="Fechar notificação"
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
