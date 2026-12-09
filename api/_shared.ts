import type { IncomingMessage, ServerResponse } from 'node:http';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export const ADMIN_EMAIL = (
  process.env.ADMIN_EMAIL ||
  process.env.VITE_ADMIN_EMAIL ||
  'jonatan.jc1919@gmail.com'
)
  .trim()
  .toLowerCase();

export const ACCESS_PRICE_BRL =
  Number(process.env.PLAN_PRICE_BRL || process.env.VITE_PLAN_PRICE_BRL) || 40;

export const SUBSCRIPTION_DAYS = 30;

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
  const mpAccessToken = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();

  return { supabaseUrl, serviceRoleKey, mpAccessToken };
}

export function createSupabaseAdmin(): SupabaseClient {
  const { supabaseUrl, serviceRoleKey } = getServerConfig();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'Configuração ausente no servidor: defina SUPABASE_URL (ou VITE_SUPABASE_URL) e SUPABASE_SERVICE_ROLE_KEY nas Environment Variables.'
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
