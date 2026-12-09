import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ACCESS_PRICE_BRL,
  computeNext30DaysISO,
  createSupabaseAdmin,
  fetchMercadoPagoPayment,
  getServerConfig,
  isSubscriptionStillActive,
  readJsonBody,
  sendJson,
} from './_shared.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    return sendJson(res, 200, { ok: true });
  }

  try {
    const { mpAccessToken } = getServerConfig();
    if (!mpAccessToken) {
      return sendJson(res, 500, { error: 'Missing MP token' });
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const body = await readJsonBody(req);

    const topic =
      (typeof body.type === 'string' ? body.type : '') ||
      (typeof body.topic === 'string' ? body.topic : '') ||
      url.searchParams.get('type') ||
      url.searchParams.get('topic') ||
      '';

    const dataObj =
      body.data && typeof body.data === 'object'
        ? (body.data as Record<string, unknown>)
        : {};

    const paymentId =
      (dataObj.id ? String(dataObj.id) : '') ||
      url.searchParams.get('data.id') ||
      url.searchParams.get('id') ||
      '';

    if (!paymentId || (topic && topic !== 'payment')) {
      return sendJson(res, 200, { ignored: true });
    }

    const mpPayment = await fetchMercadoPagoPayment(paymentId, mpAccessToken);
    const userId = mpPayment.external_reference;

    if (
      userId &&
      mpPayment.status === 'approved' &&
      Number(mpPayment.transaction_amount) >= ACCESS_PRICE_BRL
    ) {
      const supabaseAdmin = createSupabaseAdmin();
      const { data: existing } = await supabaseAdmin
        .from('subscriptions')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      const alreadyProcessedSamePayment =
        existing &&
        String(existing.mp_payment_id) === String(mpPayment.id) &&
        isSubscriptionStillActive(existing);

      if (!alreadyProcessedSamePayment) {
        await supabaseAdmin
          .from('subscriptions')
          .update({
            status: 'active',
            paid_at: new Date().toISOString(),
            subscription_expires_at: computeNext30DaysISO(),
            amount_paid: Number(mpPayment.transaction_amount),
            mp_payment_id: String(mpPayment.id),
          })
          .eq('user_id', userId);
      }
    }

    return sendJson(res, 200, { received: true });
  } catch {
    return sendJson(res, 200, { received: true });
  }
}
