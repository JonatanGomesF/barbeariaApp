import type { IncomingMessage, ServerResponse } from 'node:http';
import { createSupabaseAdmin, sendJson } from './_shared.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  // Se CRON_SECRET estiver configurado na Vercel, exige o header enviado pelo Vercel Cron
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

    // Consulta leve (HEAD) no PostgreSQL apenas para registrar atividade no projeto Supabase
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

    return sendJson(res, 200, {
      ok: true,
      service: 'supabase-keepalive',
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
