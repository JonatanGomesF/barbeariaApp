import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  type MercadoPagoPaymentResponse,
  computeNext30DaysISO,
  createSupabaseAdmin,
  fetchMercadoPagoPayment,
  getPlatformSettings,
  getRequestOrigin,
  getServerConfig,
  getValidAdminMpToken,
  isMasterEmail,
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
    const { mpMasterAccessToken } = getServerConfig();
    const supabaseAdmin = createSupabaseAdmin();

    let user;
    try {
      user = await verifySupabaseCaller(req, supabaseAdmin);
    } catch {
      return sendJson(res, 401, { error: 'Sessão inválida ou expirada.' });
    }

    if (isMasterEmail(user.email)) {
      return sendJson(res, 200, { alreadyActive: true });
    }

    const [{ data: barberProfile }, { data: subRow }, platformSettings] =
      await Promise.all([
        supabaseAdmin
          .from('profiles')
          .select('id, role, parent_admin_id, custom_subscription_price')
          .eq('id', user.id)
          .maybeSingle(),
        supabaseAdmin
          .from('subscriptions')
          .select('*')
          .eq('user_id', user.id)
          .maybeSingle(),
        getPlatformSettings(supabaseAdmin),
      ]);

    if (barberProfile?.role === 'master') {
      return sendJson(res, 200, { alreadyActive: true });
    }

    if (isSubscriptionStillActive(subRow)) {
      return sendJson(res, 200, { alreadyActive: true });
    }

    // Determina o recebedor: Admin parceiro (com Split individual) ou Venda Direta do Master
    const customPrice =
      barberProfile?.custom_subscription_price !== null &&
      barberProfile?.custom_subscription_price !== undefined &&
      Number(barberProfile.custom_subscription_price) > 0
        ? Number(barberProfile.custom_subscription_price)
        : null;

    let collectorAdminId: string | null = null;
    let collectorName = 'Plataforma BarberPro';
    let transactionAmount = Number(
      (customPrice ?? platformSettings.master_subscription_price).toFixed(2)
    );
    let splitFeeAmount = 0;
    let isSplitPayment = false;
    let mpTokenToUse = mpMasterAccessToken;

    if (barberProfile?.parent_admin_id) {
      const { data: parentProfile } = await supabaseAdmin
        .from('profiles')
        .select(
          'id, role, barbershop_name, barber_subscription_price, split_fee_amount, mp_connected'
        )
        .eq('id', barberProfile.parent_admin_id)
        .maybeSingle();

      if (parentProfile && parentProfile.role === 'admin') {
        const adminToken = await getValidAdminMpToken(supabaseAdmin, parentProfile.id);
        if (!adminToken) {
          return sendJson(res, 400, {
            adminNotConnected: true,
            error:
              'O consultor/parceiro responsável pela sua conta ainda não conectou o Mercado Pago para recebimentos. Solicite ao seu consultor que conecte a conta Mercado Pago no Painel Admin.',
          });
        }

        collectorAdminId = parentProfile.id;
        collectorName = String(parentProfile.barbershop_name || 'Parceiro Autorizado');
        const configuredDefaultPrice = Number(
          parentProfile.barber_subscription_price || 49.9
        );
        const baseBarberPrice = customPrice ?? configuredDefaultPrice;
        splitFeeAmount = Number(
          Number(
            parentProfile.split_fee_amount ?? platformSettings.split_fee_amount ?? 15
          ).toFixed(2)
        );
        transactionAmount = Number(
          (splitFeeAmount > 0
            ? Math.max(baseBarberPrice, splitFeeAmount + 0.01)
            : baseBarberPrice
          ).toFixed(2)
        );
        isSplitPayment = splitFeeAmount > 0;
        mpTokenToUse = adminToken;
      }
    }

    if (!mpTokenToUse || mpTokenToUse.includes('seu-access-token')) {
      return sendJson(res, 500, {
        error:
          'MP_MASTER_ACCESS_TOKEN não configurado nas Environment Variables do servidor.',
      });
    }

    // Reaproveita QR pendente recente (< 20 min) somente se for do mesmo recebedor e mesmo valor
    const sameCollector =
      (subRow?.collector_admin_id || null) === (collectorAdminId || null);
    if (subRow?.mp_payment_id && subRow.status !== 'active' && sameCollector) {
      try {
        const existingMp = await fetchMercadoPagoPayment(
          String(subRow.mp_payment_id),
          mpTokenToUse
        );
        if (
          existingMp.status === 'approved' &&
          Number(existingMp.transaction_amount) >= transactionAmount
        ) {
          await supabaseAdmin
            .from('subscriptions')
            .update({
              status: 'active',
              paid_at: new Date().toISOString(),
              subscription_expires_at: computeNext30DaysISO(),
              amount_paid: Number(existingMp.transaction_amount),
              collector_admin_id: collectorAdminId,
              is_split_payment: isSplitPayment,
              split_fee_amount: splitFeeAmount,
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
          subRow.mp_qr_code &&
          Number(existingMp.transaction_amount) === transactionAmount
        ) {
          return sendJson(res, 200, {
            alreadyActive: false,
            paymentId: String(existingMp.id),
            qrCode: subRow.mp_qr_code,
            qrCodeBase64: subRow.mp_qr_code_base64 || '',
            ticketUrl: subRow.mp_ticket_url || '',
            amount: transactionAmount,
            isSplitPayment,
            collectorName,
          });
        }
      } catch {
        // Prossegue gerando uma nova cobrança Pix
      }
    }

    const origin = getRequestOrigin(req);
    const bodyPayload: Record<string, unknown> = {
      transaction_amount: transactionAmount,
      description: 'Assinatura 30 dias - Sistema Barbearia',
      payment_method_id: 'pix',
      external_reference: user.id,
      payer: {
        email: user.email || 'usuario@barberpro.app',
      },
    };

    if (isSplitPayment && splitFeeAmount > 0) {
      bodyPayload.application_fee = splitFeeAmount;
    }

    if (origin && origin.startsWith('https://')) {
      bodyPayload.notification_url = collectorAdminId
        ? `${origin}/api/mp-webhook?collector=${encodeURIComponent(collectorAdminId)}`
        : `${origin}/api/mp-webhook`;
    }

    const mpResponse = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mpTokenToUse}`,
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
        collector_admin_id: collectorAdminId,
        is_split_payment: isSplitPayment,
        split_fee_amount: splitFeeAmount,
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
      amount: transactionAmount,
      isSplitPayment,
      collectorName,
    });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno ao gerar Pix.',
    });
  }
}
