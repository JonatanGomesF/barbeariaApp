import type { IncomingMessage, ServerResponse } from 'node:http';
import * as webpush from 'web-push';
import { createSupabaseAdmin, sendJson } from './_shared.js';

function getTodayBRT(): string {
  // Horário de Brasília (UTC-3)
  const nowBrt = new Date(Date.now() - 3 * 3600_000);
  const y = nowBrt.getUTCFullYear();
  const m = String(nowBrt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nowBrt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (cronSecret) {
    const authHeader = req.headers.authorization || '';
    if (authHeader !== `Bearer ${cronSecret}`) {
      return sendJson(res, 401, { error: 'Unauthorized' });
    }
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  const startedAt = Date.now();
  try {
    const supabaseAdmin = createSupabaseAdmin();

    // 1. Mantém o projeto Supabase ativo (keepalive)
    const { error } = await supabaseAdmin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .limit(1);

    if (error) {
      return sendJson(res, 500, {
        ok: false,
        error: error.message,
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      });
    }

    // 2. Envia lembrete matinal via Web Push para barbeiros com agendamentos hoje
    let dailyPushSent = 0;
    const publicKey = (
      process.env.VAPID_PUBLIC_KEY ||
      process.env.VITE_VAPID_PUBLIC_KEY ||
      ''
    ).trim();
    const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
    const subject = (
      process.env.VAPID_SUBJECT || 'mailto:jonatan.jc1919@gmail.com'
    ).trim();

    if (publicKey && privateKey) {
      const todayStr = getTodayBRT();
      const { data: todayApts } = await supabaseAdmin
        .from('appointments')
        .select('barber_id, client_name, start_time')
        .eq('appointment_date', todayStr)
        .eq('status', 'scheduled')
        .order('start_time', { ascending: true });

      if (todayApts && todayApts.length > 0) {
        const byBarber = new Map<string, Array<{ client_name: string; start_time: string }>>();
        for (const row of todayApts) {
          const bid = String(row.barber_id);
          const arr = byBarber.get(bid) || [];
          arr.push({
            client_name: String(row.client_name),
            start_time: String(row.start_time),
          });
          byBarber.set(bid, arr);
        }

        const barberIds = Array.from(byBarber.keys());
        const { data: subs } = await supabaseAdmin
          .from('push_subscriptions')
          .select('id, barber_id, endpoint, p256dh, auth')
          .in('barber_id', barberIds);

        if (subs && subs.length > 0) {
          webpush.setVapidDetails(subject, publicKey, privateKey);
          const expiredIds: string[] = [];

          await Promise.all(
            subs.map(async (sub) => {
              const apts = byBarber.get(String(sub.barber_id)) || [];
              if (apts.length === 0) return;
              const first = apts[0];
              const bodyText =
                apts.length === 1
                  ? `${first.client_name} agendado para hoje às ${first.start_time}`
                  : `${first.client_name} agendado para hoje às ${first.start_time} (+${apts.length - 1} hoje)`;

              try {
                await webpush.sendNotification(
                  {
                    endpoint: sub.endpoint,
                    keys: { p256dh: sub.p256dh, auth: sub.auth },
                  },
                  JSON.stringify({
                    title: 'Agenda de Hoje — BarberPro',
                    body: bodyText,
                    tag: `daily-${todayStr}`,
                    url: '/',
                  })
                );
                dailyPushSent += 1;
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
        }
      }
    }

    return sendJson(res, 200, {
      ok: true,
      service: 'supabase-keepalive',
      dailyPushSent,
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao executar keepalive.',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  }
}
