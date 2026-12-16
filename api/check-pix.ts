import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  computeNext30DaysISO,
  createSupabaseAdmin,
  fetchMercadoPagoPayment,
  getServerConfig,
  getValidAdminMpToken,
  isMasterEmail,
  isSubscriptionStillActive,
  readJsonBody,
  sendJson,
  verifySupabaseCaller,
} from './_shared.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  try {
    const { mpMasterAccessToken } = getServerConfig();
    const supabaseAdmin = createSupabaseAdmin();

    let user;
    try {
      user = await verifySupabaseCaller(req, supabaseAdmin);
    } catch {
      return sendJson(res, 401, { error: 'Sessão inválida ou expirada.' });
    }

    if (isMasterEmail(user.email)) {
      return sendJson(res, 200, { paid: true, status: 'active' });
    }

    const { data: subRow } = await supabaseAdmin
      .from('subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();

    if (isSubscriptionStillActive(subRow)) {
      return sendJson(res, 200, { paid: true, status: 'active' });
    }

    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    const requestedPaymentId =
      typeof body.paymentId === 'string' && body.paymentId.trim()
        ? body.paymentId.trim()
        : subRow?.mp_payment_id;

    if (!requestedPaymentId) {
      return sendJson(res, 200, {
        paid: false,
        status: 'expired',
        mpStatus: 'none',
      });
    }

    if (
      subRow?.status === 'active' &&
      String(requestedPaymentId) === String(subRow.mp_payment_id)
    ) {
      return sendJson(res, 200, {
        paid: false,
        status: 'expired',
        mpStatus: 'expired_cycle',
      });
    }

    // Usa o mesmo token (Admin OAuth ou Master) que originou esta transação
    let mpTokenToUse = mpMasterAccessToken;
    if (subRow?.collector_admin_id) {
      const adminToken = await getValidAdminMpToken(
        supabaseAdmin,
        String(subRow.collector_admin_id)
      );
      if (adminToken) {
        mpTokenToUse = adminToken;
      }
    }

    if (!mpTokenToUse || mpTokenToUse.includes('seu-access-token')) {
      return sendJson(res, 500, {
        error: 'Token do Mercado Pago indisponível para verificar o pagamento.',
      });
    }

    const mpPayment = await fetchMercadoPagoPayment(
      String(requestedPaymentId),
      mpTokenToUse
    );

    if (
      mpPayment.external_reference &&
      mpPayment.external_reference !== user.id
    ) {
      return sendJson(res, 403, { error: 'Pagamento não pertence a este usuário.' });
    }

    if (mpPayment.status === 'approved' && Number(mpPayment.transaction_amount) > 0) {
      await supabaseAdmin
        .from('subscriptions')
        .upsert(
          {
            user_id: user.id,
            email: user.email || '',
            status: 'active',
            paid_at: new Date().toISOString(),
            subscription_expires_at: computeNext30DaysISO(),
            amount_paid: Number(mpPayment.transaction_amount),
            mp_payment_id: String(mpPayment.id),
          },
          { onConflict: 'user_id' }
        );

      return sendJson(res, 200, {
        paid: true,
        status: 'active',
        mpStatus: mpPayment.status,
      });
    }

    return sendJson(res, 200, {
      paid: false,
      status: subRow?.status === 'trial' ? 'trial' : 'expired',
      mpStatus: mpPayment.status,
    });
  } catch (err) {
    return sendJson(res, 500, {
      error:
        err instanceof Error ? err.message : 'Erro ao verificar pagamento.',
    });
  }
}
