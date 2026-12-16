import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createSupabaseAdmin,
  getRequestOrigin,
  getServerConfig,
  sendRedirect,
} from '../_shared.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  const origin = getRequestOrigin(req) || 'https://barbeariaapp-nine.vercel.app';
  const url = new URL(req.url || '/', origin);
  const code = (url.searchParams.get('code') || '').trim();
  const stateAdminId = (url.searchParams.get('state') || '').trim();
  const oauthError = (url.searchParams.get('error') || '').trim();

  if (oauthError) {
    return sendRedirect(
      res,
      `${origin}/?mp_oauth=error&reason=${encodeURIComponent(oauthError)}`
    );
  }

  if (!code || !stateAdminId) {
    return sendRedirect(
      res,
      `${origin}/?mp_oauth=error&reason=${encodeURIComponent('Parâmetros code ou state ausentes.')}`
    );
  }

  try {
    const { mpClientId, mpClientSecret, mpRedirectUri } = getServerConfig();
    if (!mpClientId || !mpClientSecret) {
      return sendRedirect(
        res,
        `${origin}/?mp_oauth=error&reason=${encodeURIComponent('MP_CLIENT_ID / MP_CLIENT_SECRET não configurados no servidor.')}`
      );
    }

    const supabaseAdmin = createSupabaseAdmin();

    // Verifica que o state pertence a um usuário admin ou master válido
    const { data: adminProfile, error: profErr } = await supabaseAdmin
      .from('profiles')
      .select('id, role')
      .eq('id', stateAdminId)
      .maybeSingle();

    if (profErr || !adminProfile || !['admin', 'master'].includes(String(adminProfile.role))) {
      return sendRedirect(
        res,
        `${origin}/?mp_oauth=error&reason=${encodeURIComponent('Conta de revendedor não encontrada.')}`
      );
    }

    const tokenRes = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: mpClientId,
        client_secret: mpClientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: mpRedirectUri || `${origin}/api/mp/callback`,
      }),
    });

    const tokenPayload = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      user_id?: number | string;
      expires_in?: number;
      message?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenPayload.access_token) {
      const reason =
        tokenPayload.error_description ||
        tokenPayload.message ||
        `Erro OAuth Mercado Pago (${tokenRes.status})`;
      return sendRedirect(
        res,
        `${origin}/?mp_oauth=error&reason=${encodeURIComponent(reason)}`
      );
    }

    const mpUserId = tokenPayload.user_id ? String(tokenPayload.user_id) : null;
    const expiresAt = tokenPayload.expires_in
      ? new Date(Date.now() + Number(tokenPayload.expires_in) * 1000).toISOString()
      : null;

    await Promise.all([
      supabaseAdmin.from('mp_oauth_credentials').upsert(
        {
          admin_id: stateAdminId,
          mp_access_token: tokenPayload.access_token,
          mp_refresh_token: tokenPayload.refresh_token || '',
          mp_user_id: mpUserId,
          mp_token_expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'admin_id' }
      ),
      supabaseAdmin
        .from('profiles')
        .update({
          mp_connected: true,
          mp_user_id: mpUserId,
          mp_token_expires_at: expiresAt,
        })
        .eq('id', stateAdminId),
    ]);

    return sendRedirect(res, `${origin}/?mp_oauth=success`);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Erro interno no callback OAuth.';
    return sendRedirect(
      res,
      `${origin}/?mp_oauth=error&reason=${encodeURIComponent(reason)}`
    );
  }
}
