import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  computeNext30DaysISO,
  createSupabaseAdmin,
  fetchMercadoPagoPayment,
  getServerConfig,
  getValidAdminMpToken,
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
    const { mpMasterAccessToken } = getServerConfig();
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

    const supabaseAdmin = createSupabaseAdmin();

    // Descobre qual recebedor (Admin OAuth ou Master) gerou esse pagamento
    let collectorId = (url.searchParams.get('collector') || '').trim();
    const { data: subByPayment } = await supabaseAdmin
      .from('subscriptions')
      .select('user_id, collector_admin_id, mp_payment_id, status, subscription_expires_at')
      .eq('mp_payment_id', paymentId)
      .maybeSingle();

    if (!collectorId && subByPayment?.collector_admin_id) {
      collectorId = String(subByPayment.collector_admin_id);
    }

    let mpTokenToUse = mpMasterAccessToken;
    if (collectorId) {
      const adminToken = await getValidAdminMpToken(supabaseAdmin, collectorId);
      if (adminToken) {
        mpTokenToUse = adminToken;
      }
    }

    if (!mpTokenToUse) {
      return sendJson(res, 200, { received: true, skipped: 'missing token' });
    }

    const mpPayment = await fetchMercadoPagoPayment(paymentId, mpTokenToUse);
    const userId = mpPayment.external_reference || subByPayment?.user_id || '';

    if (
      userId &&
      mpPayment.status === 'approved' &&
      Number(mpPayment.transaction_amount) > 0
    ) {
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
