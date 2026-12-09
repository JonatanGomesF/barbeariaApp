import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { SubscriptionStatus, UserSubscription } from '../types/database';

export const ADMIN_EMAIL =
  (import.meta.env.VITE_ADMIN_EMAIL as string | undefined)?.trim().toLowerCase() ||
  'jonatan.jc1919@gmail.com';

export const ACCESS_PRICE_BRL =
  Number(import.meta.env.VITE_PLAN_PRICE_BRL) || 40;

export interface AccessEvaluation {
  hasAccess: boolean;
  isAdmin: boolean;
  status: SubscriptionStatus;
  trialRemainingLabel: string | null;
  subscription: UserSubscription | null;
}

export function isAdminEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === ADMIN_EMAIL;
}

function formatRemainingDuration(ms: number): string {
  if (ms <= 0) return 'Expirado';
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export async function fetchUserAccessStatus(
  userId: string,
  email: string | null | undefined
): Promise<AccessEvaluation> {
  if (isAdminEmail(email)) {
    return {
      hasAccess: true,
      isAdmin: true,
      status: 'active',
      trialRemainingLabel: null,
      subscription: null,
    };
  }

  if (!isSupabaseConfigured || !supabase) {
    return {
      hasAccess: true,
      isAdmin: false,
      status: 'trial',
      trialRemainingLabel: '3d 0h',
      subscription: null,
    };
  }

  const { data, error } = await supabase
    .from('subscriptions')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Erro ao verificar assinatura: ${error.message}`);
  }

  if (!data) {
    return {
      hasAccess: false,
      isAdmin: false,
      status: 'expired',
      trialRemainingLabel: null,
      subscription: null,
    };
  }

  const sub = data as UserSubscription;

  if (sub.status === 'active') {
    const expiresIso =
      sub.subscription_expires_at ||
      (sub.paid_at
        ? new Date(Date.parse(sub.paid_at) + 30 * 86400_000).toISOString()
        : null);

    if (expiresIso) {
      const diff = Date.parse(expiresIso) - Date.now();
      if (!Number.isFinite(diff) || diff <= 0) {
        return {
          hasAccess: false,
          isAdmin: false,
          status: 'expired',
          trialRemainingLabel: null,
          subscription: sub,
        };
      }
      return {
        hasAccess: true,
        isAdmin: false,
        status: 'active',
        trialRemainingLabel: formatRemainingDuration(diff),
        subscription: { ...sub, subscription_expires_at: expiresIso },
      };
    }

    return {
      hasAccess: true,
      isAdmin: false,
      status: 'active',
      trialRemainingLabel: null,
      subscription: sub,
    };
  }

  if (sub.status === 'trial') {
    const endsAt = Date.parse(sub.trial_ends_at);
    const diff = endsAt - Date.now();
    if (Number.isFinite(diff) && diff > 0) {
      return {
        hasAccess: true,
        isAdmin: false,
        status: 'trial',
        trialRemainingLabel: formatRemainingDuration(diff),
        subscription: sub,
      };
    }
  }

  return {
    hasAccess: false,
    isAdmin: false,
    status: 'expired',
    trialRemainingLabel: null,
    subscription: sub,
  };
}

export interface CreatePixResponse {
  alreadyActive?: boolean;
  paymentId?: string;
  qrCode?: string;
  qrCodeBase64?: string;
  ticketUrl?: string;
  amount?: number;
  error?: string;
}

export async function createMercadoPagoPix(
  accessToken: string
): Promise<CreatePixResponse> {
  const res = await fetch('/api/create-pix', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const payload = (await res.json().catch(() => ({}))) as CreatePixResponse;
  if (!res.ok) {
    throw new Error(payload.error || `Erro ao gerar Pix (${res.status}).`);
  }
  return payload;
}

export interface CheckPixResponse {
  paid: boolean;
  status: string;
  mpStatus?: string;
  error?: string;
}

export async function checkMercadoPagoPix(
  accessToken: string,
  paymentId?: string | null
): Promise<CheckPixResponse> {
  const res = await fetch('/api/check-pix', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ paymentId: paymentId || undefined }),
  });
  const payload = (await res.json().catch(() => ({}))) as CheckPixResponse;
  if (!res.ok) {
    throw new Error(payload.error || `Erro ao verificar pagamento (${res.status}).`);
  }
  return payload;
}
