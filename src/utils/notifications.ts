import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { Appointment } from '../types/database';

const VAPID_PUBLIC_KEY =
  (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() || '';

const NOTIFIED_STORAGE_KEY = 'barberpro_bar_notified_v1';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

export function formatScheduledDayText(dateStr: string): string {
  const now = new Date();
  const todayStr = toLocalDateStr(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const tomorrowStr = toLocalDateStr(tomorrow);

  const [y, m, d] = dateStr.split('-');
  const br = y && m && d ? `${d}/${m}` : dateStr;

  if (dateStr === todayStr) return `hoje (${br})`;
  if (dateStr === tomorrowStr) return `amanhã (${br})`;
  return `dia ${br}`;
}

export function formatBarberNotificationMessage(apt: Appointment): string {
  return `${apt.client_name} agendado para ${formatScheduledDayText(apt.appointment_date)} às ${apt.start_time}`;
}

async function showSystemNotification(
  title: string,
  body: string,
  tag: string
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag,
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192.png',
      tag,
    });
  } catch {
    // Ignora caso o navegador bloqueie notificações
  }
}

export async function triggerBrowserNotification(apt: Appointment): Promise<void> {
  await showSystemNotification(
    'Novo Agendamento!',
    formatBarberNotificationMessage(apt),
    `apt-${apt.id}`
  );
}

export async function syncPushSubscriptionForBarber(barberId: string): Promise<boolean> {
  if (
    !isSupabaseConfigured ||
    !barberId ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !VAPID_PUBLIC_KEY
  ) {
    return false;
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }

    const p256dh = arrayBufferToBase64(subscription.getKey('p256dh'));
    const auth = arrayBufferToBase64(subscription.getKey('auth'));
    if (!subscription.endpoint || !p256dh || !auth) return false;

    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        barber_id: barberId,
        endpoint: subscription.endpoint,
        p256dh,
        auth,
        user_agent: navigator.userAgent.slice(0, 200),
      },
      { onConflict: 'endpoint' }
    );

    return !error;
  } catch {
    return false;
  }
}

export async function enableMobileNotifications(
  barberId?: string,
  upcomingAppointments: Appointment[] = []
): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }

  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    if (barberId) {
      await syncPushSubscriptionForBarber(barberId);
    }

    if (upcomingAppointments.length > 0) {
      const next = upcomingAppointments[0];
      const extra =
        upcomingAppointments.length > 1
          ? ` (+${upcomingAppointments.length - 1} na agenda)`
          : '';
      await showSystemNotification(
        'Notificações Ativadas!',
        `${formatBarberNotificationMessage(next)}${extra}`,
        'barberpro-activated'
      );
    } else {
      await showSystemNotification(
        'Notificações Ativadas!',
        'Você será avisado aqui sempre que um cliente agendar.',
        'barberpro-activated'
      );
    }
  }
  return permission;
}

export async function notifyUpcomingAppointmentsInBar(
  appointments: Appointment[]
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const todayStr = toLocalDateStr(new Date());
  const upcoming = appointments
    .filter((a) => a.status === 'scheduled' && a.appointment_date >= todayStr)
    .sort((a, b) =>
      `${a.appointment_date} ${a.start_time}`.localeCompare(
        `${b.appointment_date} ${b.start_time}`
      )
    );

  if (upcoming.length === 0) return;

  let notifiedIds: string[] = [];
  try {
    const raw = localStorage.getItem(NOTIFIED_STORAGE_KEY);
    if (raw) notifiedIds = JSON.parse(raw) as string[];
  } catch {
    notifiedIds = [];
  }

  const notifiedSet = new Set(notifiedIds);
  const unnotified = upcoming.filter((a) => !notifiedSet.has(a.id));
  if (unnotified.length === 0) return;

  const first = unnotified[0];
  const body =
    unnotified.length === 1
      ? formatBarberNotificationMessage(first)
      : `${formatBarberNotificationMessage(first)} (+${unnotified.length - 1} agendamentos)`;

  await showSystemNotification(
    'Agendamentos na Barbearia',
    body,
    `barberpro-upcoming-${first.id}`
  );

  try {
    const updated = [...new Set([...notifiedIds, ...unnotified.map((a) => a.id)])].slice(-100);
    localStorage.setItem(NOTIFIED_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignora
  }
}

export function notifyBarberAboutPublicBooking(appointmentId: string): void {
  if (!appointmentId || typeof fetch === 'undefined') return;
  void fetch('/api/push-notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appointmentId }),
  }).catch(() => {
    // Não bloqueia confirmação do cliente caso o push falhe
  });
}

export async function sendTestNotificationToBar(
  accessToken?: string,
  sampleAppointment?: Appointment
): Promise<void> {
  if (sampleAppointment) {
    await showSystemNotification(
      'BarberPro — Lembrete de Agenda',
      formatBarberNotificationMessage(sampleAppointment),
      `barberpro-test-${Date.now()}`
    );
  } else {
    await showSystemNotification(
      'BarberPro — Alertas Ativos!',
      'Notificações funcionando na barra do seu celular.',
      `barberpro-test-${Date.now()}`
    );
  }

  if (accessToken) {
    void fetch('/api/push-notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ test: true }),
    }).catch(() => {});
  }
}
