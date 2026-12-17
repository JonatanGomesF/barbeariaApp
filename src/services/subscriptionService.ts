import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { Profile, SubscriptionStatus, UserRole, UserSubscription } from '../types/database';

export const MASTER_EMAIL =
  (import.meta.env.VITE_ADMIN_EMAIL as string | undefined)?.trim().toLowerCase() ||
  'jonatan.jc1919@gmail.com';

export const ADMIN_EMAIL = MASTER_EMAIL;

export const ACCESS_PRICE_BRL =
  Number(import.meta.env.VITE_PLAN_PRICE_BRL) || 49.9;

export interface AccessEvaluation {
  hasAccess: boolean;
  isMaster: boolean;
  isAdmin: boolean;
  isSuspendedAdmin: boolean;
  role: UserRole;
  status: SubscriptionStatus;
  trialRemainingLabel: string | null;
  subscription: UserSubscription | null;
  expectedPriceBrl: number;
  collectorName: string;
  adminMpConnected: boolean;
}

export function isMasterEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === MASTER_EMAIL;
}

export function isAdminEmail(email: string | null | undefined): boolean {
  return isMasterEmail(email);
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
  email: string | null | undefined,
  loadedProfile?: Profile | null
): Promise<AccessEvaluation> {
  if (isMasterEmail(email) || loadedProfile?.role === 'master') {
    return {
      hasAccess: true,
      isMaster: true,
      isAdmin: true,
      isSuspendedAdmin: false,
      role: 'master',
      status: 'active',
      trialRemainingLabel: null,
      subscription: null,
      expectedPriceBrl: ACCESS_PRICE_BRL,
      collectorName: 'Master',
      adminMpConnected: true,
    };
  }

  if (!isSupabaseConfigured || !supabase) {
    return {
      hasAccess: true,
      isMaster: false,
      isAdmin: false,
      isSuspendedAdmin: false,
      role: 'barber',
      status: 'trial',
      trialRemainingLabel: '3d 0h',
      subscription: null,
      expectedPriceBrl: ACCESS_PRICE_BRL,
      collectorName: 'BarberPro',
      adminMpConnected: true,
    };
  }

  const [subRes, profRes, settingsRes] = await Promise.all([
    supabase.from('subscriptions').select('*').eq('user_id', userId).maybeSingle(),
    loadedProfile
      ? Promise.resolve({ data: loadedProfile, error: null })
      : supabase
          .from('profiles')
          .select(
            'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, mp_user_id, barber_subscription_price, split_fee_amount, custom_subscription_price, default_slot_minutes, created_at'
          )
          .eq('id', userId)
          .maybeSingle(),
    supabase
      .from('platform_settings')
      .select('split_fee_amount, master_subscription_price')
      .eq('id', 'global')
      .maybeSingle(),
  ]);

  if (subRes.error) {
    throw new Error(`Erro ao verificar assinatura: ${subRes.error.message}`);
  }

  const prof = (profRes.data || loadedProfile || null) as Profile | null;
  const masterPrice =
    settingsRes.data?.master_subscription_price !== undefined
      ? Number(settingsRes.data.master_subscription_price)
      : ACCESS_PRICE_BRL;

  // Se o usuário for um Parceiro Admin
  if (prof?.role === 'admin') {
    const suspended = Boolean(prof.is_suspended);
    return {
      hasAccess: true,
      isMaster: false,
      isAdmin: !suspended,
      isSuspendedAdmin: suspended,
      role: 'admin',
      status: 'active',
      trialRemainingLabel: null,
      subscription: (subRes.data as UserSubscription | null) || null,
      expectedPriceBrl: Number(prof.barber_subscription_price || masterPrice),
      collectorName: prof.barbershop_name || 'Parceiro Admin',
      adminMpConnected: Boolean(prof.mp_connected),
    };
  }

  // Resolve preço e recebedor para o barbeiro (Admin pai ou venda direta do Master)
  const customPrice =
    prof?.custom_subscription_price !== null &&
    prof?.custom_subscription_price !== undefined &&
    Number(prof.custom_subscription_price) > 0
      ? Number(prof.custom_subscription_price)
      : null;

  let expectedPriceBrl = customPrice ?? masterPrice;
  let collectorName = 'BarberPro Oficial';
  let adminMpConnected = true;

  if (prof?.parent_admin_id) {
    const { data: parentProf } = await supabase
      .from('profiles')
      .select(
        'id, role, barbershop_name, mp_connected, barber_subscription_price, split_fee_amount'
      )
      .eq('id', prof.parent_admin_id)
      .maybeSingle();

    if (parentProf && parentProf.role === 'admin') {
      const adminSplit = Number(
        parentProf.split_fee_amount ?? settingsRes.data?.split_fee_amount ?? 15
      );
      const basePrice =
        customPrice ?? Number(parentProf.barber_subscription_price || masterPrice);
      expectedPriceBrl = Number(
        (adminSplit > 0 ? Math.max(basePrice, adminSplit + 0.01) : basePrice).toFixed(2)
      );
      collectorName = String(parentProf.barbershop_name || 'Consultor Parceiro');
      adminMpConnected = Boolean(parentProf.mp_connected);
    }
  }

  if (!subRes.data) {
    return {
      hasAccess: false,
      isMaster: false,
      isAdmin: false,
      isSuspendedAdmin: false,
      role: 'barber',
      status: 'expired',
      trialRemainingLabel: null,
      subscription: null,
      expectedPriceBrl,
      collectorName,
      adminMpConnected,
    };
  }

  const sub = subRes.data as UserSubscription;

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
          isMaster: false,
          isAdmin: false,
          isSuspendedAdmin: false,
          role: 'barber',
          status: 'expired',
          trialRemainingLabel: null,
          subscription: sub,
          expectedPriceBrl,
          collectorName,
          adminMpConnected,
        };
      }
      return {
        hasAccess: true,
        isMaster: false,
        isAdmin: false,
        isSuspendedAdmin: false,
        role: 'barber',
        status: 'active',
        trialRemainingLabel: formatRemainingDuration(diff),
        subscription: { ...sub, subscription_expires_at: expiresIso },
        expectedPriceBrl,
        collectorName,
        adminMpConnected,
      };
    }

    return {
      hasAccess: true,
      isMaster: false,
      isAdmin: false,
      isSuspendedAdmin: false,
      role: 'barber',
      status: 'active',
      trialRemainingLabel: null,
      subscription: sub,
      expectedPriceBrl,
      collectorName,
      adminMpConnected,
    };
  }

  if (sub.status === 'trial') {
    const endsAt = Date.parse(sub.trial_ends_at);
    const diff = endsAt - Date.now();
    if (Number.isFinite(diff) && diff > 0) {
      return {
        hasAccess: true,
        isMaster: false,
        isAdmin: false,
        isSuspendedAdmin: false,
        role: 'barber',
        status: 'trial',
        trialRemainingLabel: formatRemainingDuration(diff),
        subscription: sub,
        expectedPriceBrl,
        collectorName,
        adminMpConnected,
      };
    }
  }

  return {
    hasAccess: false,
    isMaster: false,
    isAdmin: false,
    isSuspendedAdmin: false,
    role: 'barber',
    status: 'expired',
    trialRemainingLabel: null,
    subscription: sub,
    expectedPriceBrl,
    collectorName,
    adminMpConnected,
  };
}

export interface CreatePixResponse {
  alreadyActive?: boolean;
  adminNotConnected?: boolean;
  paymentId?: string;
  qrCode?: string;
  qrCodeBase64?: string;
  ticketUrl?: string;
  amount?: number;
  isSplitPayment?: boolean;
  collectorName?: string;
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
