import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ACCESS_PRICE_BRL,
  ADMIN_EMAIL,
  type MercadoPagoPaymentResponse,
  computeNext30DaysISO,
  createSupabaseAdmin,
  fetchMercadoPagoPayment,
  getRequestOrigin,
  getServerConfig,
  isSubscriptionStillActive,
  sendJson,
  verifySupabaseCaller,
} from './_shared.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  try {
    const { mpAccessToken } = getServerConfig();
    if (!mpAccessToken || mpAccessToken.includes('seu-access-token')) {
      return sendJson(res, 500, {
        error:
          'MERCADOPAGO_ACCESS_TOKEN não configurado nas Environment Variables do servidor.',
      });
    }

    const supabaseAdmin = createSupabaseAdmin();
    let user;
    try {
      user = await verifySupabaseCaller(req, supabaseAdmin);
    } catch {
      return sendJson(res, 401, { error: 'Sessão inválida ou expirada.' });
    }

    const email = (user.email || '').toLowerCase();
    if (email === ADMIN_EMAIL) {
      return sendJson(res, 200, { alreadyActive: true });
    }

    const { data: subRow } = await supabaseAdmin
      .from('subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();

    if (isSubscriptionStillActive(subRow)) {
      return sendJson(res, 200, { alreadyActive: true });
    }

    // Reuse existing pending Pix created recently (< 20 minutes) only if not from an old expired active cycle
    if (subRow?.mp_payment_id && subRow.status !== 'active') {
      try {
        const existingMp = await fetchMercadoPagoPayment(
          String(subRow.mp_payment_id),
          mpAccessToken
        );
        if (
          existingMp.status === 'approved' &&
          Number(existingMp.transaction_amount) >= ACCESS_PRICE_BRL
        ) {
          const nowIso = new Date().toISOString();
          await supabaseAdmin
            .from('subscriptions')
            .update({
              status: 'active',
              paid_at: nowIso,
              subscription_expires_at: computeNext30DaysISO(),
              amount_paid: Number(existingMp.transaction_amount),
            })
            .eq('user_id', user.id);
          return sendJson(res, 200, { alreadyActive: true });
        }

        const createdMs = existingMp.date_created
          ? Date.parse(existingMp.date_created)
          : 0;
        const ageMinutes = (Date.now() - createdMs) / 60000;
        if (
          existingMp.status === 'pending' &&
          ageMinutes < 20 &&
          subRow.mp_qr_code
        ) {
          return sendJson(res, 200, {
            alreadyActive: false,
            paymentId: String(existingMp.id),
            qrCode: subRow.mp_qr_code,
            qrCodeBase64: subRow.mp_qr_code_base64 || '',
            ticketUrl: subRow.mp_ticket_url || '',
            amount: ACCESS_PRICE_BRL,
          });
        }
      } catch {
        // Proceed to create a fresh Pix charge
      }
    }

    const origin = getRequestOrigin(req);
    const bodyPayload: Record<string, unknown> = {
      transaction_amount: ACCESS_PRICE_BRL,
      description: 'BarberPro SaaS — Assinatura Mensal (30 dias)',
      payment_method_id: 'pix',
      external_reference: user.id,
      payer: {
        email: user.email || 'usuario@barberpro.app',
      },
    };
    if (origin && origin.startsWith('https://')) {
      bodyPayload.notification_url = `${origin}/api/mp-webhook`;
    }

    const mpResponse = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mpAccessToken}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': `barberpro-${user.id}-${Date.now()}`,
      },
      body: JSON.stringify(bodyPayload),
    });

    if (!mpResponse.ok) {
      const errBody = await mpResponse.text();
      return sendJson(res, 502, {
        error: `Falha ao gerar Pix no Mercado Pago (${mpResponse.status}): ${errBody}`,
      });
    }

    const mpData = (await mpResponse.json()) as MercadoPagoPaymentResponse;
    const txData = mpData.point_of_interaction?.transaction_data;
    const qrCode = txData?.qr_code || '';
    const qrCodeBase64 = txData?.qr_code_base64 || '';
    const ticketUrl = txData?.ticket_url || '';

    if (!qrCode) {
      return sendJson(res, 502, {
        error: 'Mercado Pago não retornou o código Pix copia e cola.',
      });
    }

    const nextPendingStatus = subRow?.status === 'trial' ? 'trial' : 'expired';
    await supabaseAdmin.from('subscriptions').upsert(
      {
        user_id: user.id,
        email: user.email || '',
        status: nextPendingStatus,
        trial_ends_at: subRow?.trial_ends_at || new Date().toISOString(),
        mp_payment_id: String(mpData.id),
        mp_qr_code: qrCode,
        mp_qr_code_base64: qrCodeBase64,
        mp_ticket_url: ticketUrl,
      },
      { onConflict: 'user_id' }
    );

    return sendJson(res, 200, {
      alreadyActive: false,
      paymentId: String(mpData.id),
      qrCode,
      qrCodeBase64,
      ticketUrl,
      amount: ACCESS_PRICE_BRL,
    });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno ao gerar Pix.',
    });
  }
}
