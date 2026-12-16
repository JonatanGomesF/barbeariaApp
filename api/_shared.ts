import type { IncomingMessage, ServerResponse } from 'node:http';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export const MASTER_EMAIL = (
  process.env.MASTER_EMAIL ||
  process.env.ADMIN_EMAIL ||
  process.env.VITE_ADMIN_EMAIL ||
  'jonatan.jc1919@gmail.com'
)
  .trim()
  .toLowerCase();

export const ADMIN_EMAIL = MASTER_EMAIL;

export const DEFAULT_SPLIT_FEE_BRL = 15;
export const DEFAULT_SUBSCRIPTION_PRICE_BRL = 49.9;
export const MIN_ADMIN_SUBSCRIPTION_PRICE_BRL = 25;
export const ACCESS_PRICE_BRL =
  Number(process.env.PLAN_PRICE_BRL || process.env.VITE_PLAN_PRICE_BRL) ||
  DEFAULT_SUBSCRIPTION_PRICE_BRL;

export const SUBSCRIPTION_DAYS = 30;

export function isMasterEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === MASTER_EMAIL;
}

export function isSubscriptionStillActive(
  subRow: Record<string, unknown> | null | undefined
): boolean {
  if (!subRow || subRow.status !== 'active') return false;
  const exp = subRow.subscription_expires_at;
  if (!exp) return true;
  const ts = Date.parse(String(exp));
  return Number.isFinite(ts) && ts > Date.now();
}

export function computeNext30DaysISO(): string {
  return new Date(Date.now() + SUBSCRIPTION_DAYS * 86400_000).toISOString();
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function sendRedirect(res: ServerResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}

export function getServerConfig() {
  const supabaseUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');

  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const mpMasterAccessToken = (
    process.env.MP_MASTER_ACCESS_TOKEN ||
    process.env.MERCADOPAGO_ACCESS_TOKEN ||
    ''
  ).trim();
  const mpClientId = (process.env.MP_CLIENT_ID || '').trim();
  const mpClientSecret = (process.env.MP_CLIENT_SECRET || '').trim();
  const mpRedirectUri = (
    process.env.MP_REDIRECT_URI ||
    'https://barbeariaapp-nine.vercel.app/api/mp/callback'
  ).trim();

  return {
    supabaseUrl,
    serviceRoleKey,
    mpMasterAccessToken,
    mpAccessToken: mpMasterAccessToken,
    mpClientId,
    mpClientSecret,
    mpRedirectUri,
  };
}

export function createSupabaseAdmin(): SupabaseClient {
  const { supabaseUrl, serviceRoleKey } = getServerConfig();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'Configuração ausente no servidor: defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY nas Environment Variables.'
    );
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function verifySupabaseCaller(
  req: IncomingMessage,
  supabaseAdmin: SupabaseClient
): Promise<User> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    throw new Error('UNAUTHORIZED');
  }
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) {
    throw new Error('UNAUTHORIZED');
  }
  return data.user;
}

export interface PlatformSettingsRow {
  id: string;
  split_fee_amount: number;
  master_subscription_price: number;
  updated_at?: string;
}

export async function getPlatformSettings(
  supabaseAdmin: SupabaseClient
): Promise<PlatformSettingsRow> {
  const { data } = await supabaseAdmin
    .from('platform_settings')
    .select('id, split_fee_amount, master_subscription_price, updated_at')
    .eq('id', 'global')
    .maybeSingle();

  return {
    id: 'global',
    split_fee_amount:
      data?.split_fee_amount !== undefined
        ? Number(data.split_fee_amount)
        : DEFAULT_SPLIT_FEE_BRL,
    master_subscription_price:
      data?.master_subscription_price !== undefined
        ? Number(data.master_subscription_price)
        : DEFAULT_SUBSCRIPTION_PRICE_BRL,
    updated_at: data?.updated_at ? String(data.updated_at) : undefined,
  };
}

/**
 * Obtém o access_token OAuth válido de um Admin (renovando automaticamente via refresh_token se necessário).
 * Os tokens são lidos apenas da tabela privada mp_oauth_credentials via service_role.
 */
export async function getValidAdminMpToken(
  supabaseAdmin: SupabaseClient,
  adminId: string
): Promise<string | null> {
  const { data: cred } = await supabaseAdmin
    .from('mp_oauth_credentials')
    .select('admin_id, mp_access_token, mp_refresh_token, mp_user_id, mp_token_expires_at')
    .eq('admin_id', adminId)
    .maybeSingle();

  if (!cred?.mp_access_token) return null;

  const expiresAtMs = cred.mp_token_expires_at
    ? Date.parse(String(cred.mp_token_expires_at))
    : 0;
  const needsRefresh =
    expiresAtMs > 0 && expiresAtMs - Date.now() < 10 * 60_000;

  if (!needsRefresh) {
    return String(cred.mp_access_token);
  }

  const { mpClientId, mpClientSecret } = getServerConfig();
  if (!mpClientId || !mpClientSecret || !cred.mp_refresh_token) {
    return expiresAtMs > Date.now() ? String(cred.mp_access_token) : null;
  }

  try {
    const res = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: mpClientId,
        client_secret: mpClientSecret,
        grant_type: 'refresh_token',
        refresh_token: String(cred.mp_refresh_token),
      }),
    });

    if (!res.ok) {
      return expiresAtMs > Date.now() ? String(cred.mp_access_token) : null;
    }

    const refreshed = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      user_id?: number | string;
      expires_in?: number;
    };

    if (!refreshed.access_token) {
      return expiresAtMs > Date.now() ? String(cred.mp_access_token) : null;
    }

    const nextExpiresAt = refreshed.expires_in
      ? new Date(Date.now() + Number(refreshed.expires_in) * 1000).toISOString()
      : null;

    await Promise.all([
      supabaseAdmin.from('mp_oauth_credentials').upsert(
        {
          admin_id: adminId,
          mp_access_token: refreshed.access_token,
          mp_refresh_token: refreshed.refresh_token || String(cred.mp_refresh_token),
          mp_user_id: refreshed.user_id
            ? String(refreshed.user_id)
            : cred.mp_user_id
              ? String(cred.mp_user_id)
              : null,
          mp_token_expires_at: nextExpiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'admin_id' }
      ),
      supabaseAdmin
        .from('profiles')
        .update({
          mp_connected: true,
          mp_token_expires_at: nextExpiresAt,
        })
        .eq('id', adminId),
    ]);

    return refreshed.access_token;
  } catch {
    return expiresAtMs > Date.now() ? String(cred.mp_access_token) : null;
  }
}

export async function readJsonBody(
  req: IncomingMessage & { body?: unknown }
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as Record<string, unknown>;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export function getRequestOrigin(req: IncomingMessage): string {
  const proto =
    (Array.isArray(req.headers['x-forwarded-proto'])
      ? req.headers['x-forwarded-proto'][0]
      : req.headers['x-forwarded-proto']) || 'https';
  const host =
    (Array.isArray(req.headers['x-forwarded-host'])
      ? req.headers['x-forwarded-host'][0]
      : req.headers['x-forwarded-host']) ||
    req.headers.host ||
    '';
  return host ? `${proto}://${host}` : '';
}

export interface MercadoPagoPaymentResponse {
  id: number;
  status: string;
  status_detail?: string;
  transaction_amount: number;
  external_reference?: string | null;
  date_created?: string;
  point_of_interaction?: {
    transaction_data?: {
      qr_code?: string;
      qr_code_base64?: string;
      ticket_url?: string;
    };
  };
}

export async function fetchMercadoPagoPayment(
  paymentId: string,
  mpAccessToken: string
): Promise<MercadoPagoPaymentResponse> {
  const response = await fetch(
    `https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${mpAccessToken}`,
      },
    }
  );
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Erro Mercado Pago (${response.status}): ${errText}`);
  }
  return (await response.json()) as MercadoPagoPaymentResponse;
}
