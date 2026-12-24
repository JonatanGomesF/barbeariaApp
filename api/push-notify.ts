import type { IncomingMessage, ServerResponse } from 'node:http';
import * as webpush from 'web-push';
import {
  createSupabaseAdmin,
  readJsonBody,
  sendJson,
  verifySupabaseCaller,
} from './_shared.js';

function formatDayLabel(dateStr: string): string {
  const now = new Date();
  const toStr = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  const today = toStr(now);
  const tom = new Date(now);
  tom.setDate(now.getDate() + 1);
  const tomorrow = toStr(tom);

  const [y, m, d] = dateStr.split('-');
  const br = y && m && d ? `${d}/${m}` : dateStr;

  if (dateStr === today) return `hoje (${br})`;
  if (dateStr === tomorrow) return `amanhã (${br})`;
  return `dia ${br}`;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  const publicKey = (
    process.env.VAPID_PUBLIC_KEY ||
    process.env.VITE_VAPID_PUBLIC_KEY ||
    ''
  ).trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (
    process.env.VAPID_SUBJECT || 'mailto:jonatan.jc1919@gmail.com'
  ).trim();

  // Permite ao frontend buscar a VAPID public key dinamicamente mesmo sem VITE_VAPID_PUBLIC_KEY no build
  if (req.method === 'GET') {
    return sendJson(res, 200, {
      configured: Boolean(publicKey && privateKey),
      publicKey,
    });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  try {
    if (!publicKey || !privateKey) {
      return sendJson(res, 200, {
        ok: false,
        skipped: true,
        sent: 0,
        error: 'Chaves VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY não configuradas na Vercel.',
      });
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    const supabaseAdmin = createSupabaseAdmin();
    const body = await readJsonBody(req);

    let barberId = '';
    let payload: { title: string; body: string; tag: string; url: string };

    if (body.test === true) {
      let user;
      try {
        user = await verifySupabaseCaller(req, supabaseAdmin);
      } catch {
        return sendJson(res, 401, { error: 'Sessão inválida ou expirada.' });
      }
      barberId = user.id;
      payload = {
        title: 'BarberPro — Push em Segundo Plano Ativo!',
        body: 'Mesmo com o app fechado, novos agendamentos aparecerão aqui.',
        tag: `test-${Date.now()}`,
        url: '/',
      };
    } else {
      const appointmentId =
        typeof body.appointmentId === 'string' ? body.appointmentId.trim() : '';
      if (!appointmentId) {
        return sendJson(res, 400, { error: 'appointmentId obrigatório.' });
      }

      const { data: apt, error: aptErr } = await supabaseAdmin
        .from('appointments')
        .select('id, barber_id, client_name, appointment_date, start_time, status')
        .eq('id', appointmentId)
        .maybeSingle();

      if (aptErr || !apt || apt.status !== 'scheduled') {
        return sendJson(res, 404, { error: 'Agendamento não encontrado.' });
      }

      barberId = String(apt.barber_id);
      const dayLabel = formatDayLabel(String(apt.appointment_date));
      payload = {
        title: 'Novo Agendamento!',
        body: `${apt.client_name} agendado para ${dayLabel} às ${apt.start_time}`,
        tag: `apt-${apt.id}`,
        url: '/',
      };
    }

    const { data: subs, error: subErr } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('barber_id', barberId);

    if (subErr) {
      return sendJson(res, 500, { error: subErr.message });
    }

    if (!subs || subs.length === 0) {
      return sendJson(res, 200, { ok: true, sent: 0, totalDevices: 0 });
    }

    const expiredIds: string[] = [];
    let sent = 0;

    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            JSON.stringify(payload)
          );
          sent += 1;
        } catch (err: unknown) {
          const statusCode =
            err && typeof err === 'object' && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            expiredIds.push(sub.id);
          }
        }
      })
    );

    if (expiredIds.length > 0) {
      await supabaseAdmin
        .from('push_subscriptions')
        .delete()
        .in('id', expiredIds);
    }

    return sendJson(res, 200, { ok: true, sent, totalDevices: subs.length });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro ao enviar push.',
    });
  }
}
