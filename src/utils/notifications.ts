import type { Appointment } from '../types/database';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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

export async function triggerBrowserNotification(apt: Appointment): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const title = 'Novo Agendamento!';
  const body = formatBarberNotificationMessage(apt);

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: `apt-${apt.id}`,
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192.png',
      tag: `apt-${apt.id}`,
    });
  } catch {
    // Ignora caso o navegador bloqueie notificações em segundo plano
  }
}
