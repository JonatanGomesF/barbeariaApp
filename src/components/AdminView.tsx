import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Edit3,
  Eye,
  Gift,
  Link2,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  User,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { isMasterEmail } from '../services/subscriptionService';
import type { Appointment, PlatformSettings, Profile, Service } from '../types/database';

export interface AdminUserRecord {
  user_id: string;
  email: string;
  display_name: string;
  phone?: string;
  slug?: string;
  created_at: string;
  is_admin: boolean;
  role: 'master' | 'admin' | 'barber';
  parent_admin_id?: string | null;
  parent_admin_name?: string;
  parent_admin_email?: string;
  origin_label?: string;
  referral_code?: string;
  is_suspended?: boolean;
  mp_connected?: boolean;
  mp_user_id?: string | null;
  barber_subscription_price?: number;
  custom_subscription_price?: number | null;
  barbers_count?: number;
  active_barbers_count?: number;
  status: 'active' | 'trial' | 'expired';
  trial_ends_at: string | null;
  paid_at: string | null;
  subscription_expires_at?: string | null;
  amount_paid: number | null;
  is_split_payment?: boolean;
  split_fee_amount?: number;
}

export interface AdminLiveAppointment {
  id: string;
  barber_id: string;
  barber_email: string;
  barbershop_name: string;
  origin_label?: string;
  client_name: string;
  client_phone: string;
  service_name: string;
  service_price: number | null;
  appointment_date: string;
  start_time: string;
  end_time: string;
  status: string;
  notes: string;
  created_at: string;
}

interface InspectPayload {
  profile: Profile;
  services: Service[];
  appointments: Appointment[];
}

interface AdminDashboardPayload {
  callerRole: 'master' | 'admin';
  callerProfile: Profile | null;
  platformSettings: PlatformSettings;
  mpOAuthUrl: string | null;
  admins: AdminUserRecord[];
  users: AdminUserRecord[];
  metrics: Record<string, number>;
}

interface AdminViewProps {
  accessToken: string;
  userEmail?: string | null;
  initialRole?: 'master' | 'admin' | null;
}

function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR');
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatAppointmentDayBR(dateStr: string): string {
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

function formatRelativeAgo(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (diffSec < 30) return 'agora mesmo';
  if (diffSec < 60) return `há ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `há ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `há ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `há ${days}d`;
}

const MASTER_SUBTAB_STORAGE_KEY = 'barberpro_master_subtab';

export const AdminView: React.FC<AdminViewProps> = ({
  accessToken,
  userEmail,
  initialRole,
}) => {
  const guaranteedMaster = isMasterEmail(userEmail) || initialRole === 'master';
  const [callerRole, setCallerRole] = useState<'master' | 'admin' | null>(() =>
    guaranteedMaster ? 'master' : initialRole === 'admin' ? 'admin' : null
  );
  const [roleLoaded, setRoleLoaded] = useState<boolean>(() =>
    Boolean(guaranteedMaster || initialRole === 'admin')
  );
  const [callerProfile, setCallerProfile] = useState<Profile | null>(null);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>({
    id: 'global',
    split_fee_amount: 15,
    master_subscription_price: 49.9,
  });
  const [mpOAuthUrl, setMpOAuthUrl] = useState<string | null>(null);
  const [admins, setAdmins] = useState<AdminUserRecord[]>([]);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('mp_oauth') === 'error') {
        return `Mercado Pago OAuth: ${params.get('reason') || 'Falha na autorização OAuth.'}`;
      }
    } catch {
      // ignora
    }
    return null;
  });
  const [feedback, setFeedback] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('mp_oauth') === 'success') {
        return 'Conta Mercado Pago conectada com sucesso! Recebimentos Pix automáticos ativos.';
      }
    } catch {
      // ignora
    }
    return null;
  });

  // Abas do Master ('barbers' | 'admins' | 'settings') — persistida em localStorage
  const [masterTab, setMasterTabState] = useState<'barbers' | 'admins' | 'settings'>(() => {
    try {
      const saved = localStorage.getItem(MASTER_SUBTAB_STORAGE_KEY);
      if (saved === 'barbers' || saved === 'admins' || saved === 'settings') {
        return saved;
      }
    } catch {
      // ignora
    }
    return 'barbers';
  });
  const setMasterTab = useCallback((tab: 'barbers' | 'admins' | 'settings') => {
    setMasterTabState(tab);
    try {
      localStorage.setItem(MASTER_SUBTAB_STORAGE_KEY, tab);
    } catch {
      // ignora
    }
  }, []);

  // Filtros e formulários
  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'direct' | 'partner'>('all');
  const [emailInput, setEmailInput] = useState('');
  const [trialDays, setTrialDays] = useState('3');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRecord | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  // Preço do Admin / Settings do Master / Drafts individuais por card
  const [myPriceInput, setMyPriceInput] = useState('49.90');
  const [splitFeeInput, setSplitFeeInput] = useState('15.00');
  const [masterPriceInput, setMasterPriceInput] = useState('49.90');
  const [adminSplitDrafts, setAdminSplitDrafts] = useState<Record<string, string>>({});
  const [barberPriceDrafts, setBarberPriceDrafts] = useState<Record<string, string>>({});

  // Modal Criar/Editar Revendedor Admin (Master)
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<AdminUserRecord | null>(null);
  const [admName, setAdmName] = useState('');
  const [admEmail, setAdmEmail] = useState('');
  const [admPhone, setAdmPhone] = useState('');
  const [admPassword, setAdmPassword] = useState('');
  const [admPrice, setAdmPrice] = useState('49.90');

  // Modal Cadastro Direto de Barbeiro (Master ou Admin)
  const [barberModalOpen, setBarberModalOpen] = useState(false);
  const [newBarberName, setNewBarberName] = useState('');
  const [newBarberEmail, setNewBarberEmail] = useState('');
  const [newBarberPhone, setNewBarberPhone] = useState('');
  const [newBarberPassword, setNewBarberPassword] = useState('');
  const [newBarberPlan, setNewBarberPlan] = useState<'trial' | 'active_30d'>('trial');

  // Estado "Acompanhar ao Vivo" (Feed Global / Carteira)
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveAppointments, setLiveAppointments] = useState<AdminLiveAppointment[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveSearch, setLiveSearch] = useState('');
  const [newArrivalIds, setNewArrivalIds] = useState<string[]>([]);
  const knownIdsRef = useRef<Set<string> | null>(null);

  // Modal "Ao Vivo" por conta específica (Inspect)
  const [inspectTarget, setInspectTarget] = useState<AdminUserRecord | null>(null);
  const [inspectData, setInspectData] = useState<InspectPayload | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Limpa parâmetros OAuth da URL após leitura inicial
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('mp_oauth')) {
        url.searchParams.delete('mp_oauth');
        url.searchParams.delete('reason');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // Ignora
    }
  }, []);

  const adminApiFetch = useCallback(
    async (path: string, init?: RequestInit): Promise<Response> => {
      const resolveFreshToken = async (forceRefresh = false): Promise<string> => {
        if (isSupabaseConfigured && supabase) {
          if (forceRefresh) {
            const { data } = await supabase.auth.refreshSession();
            if (data.session?.access_token) return data.session.access_token;
          } else {
            const { data } = await supabase.auth.getSession();
            const cur = data.session;
            if (cur?.access_token) {
              const expMs = (cur.expires_at ?? 0) * 1000;
              if (expMs > 0 && expMs - Date.now() < 60_000) {
                const { data: refreshed } = await supabase.auth.refreshSession();
                if (refreshed.session?.access_token) return refreshed.session.access_token;
              }
              return cur.access_token;
            }
          }
        }
        return accessToken;
      };

      const token = await resolveFreshToken(false);
      const makeHeaders = (t: string): Record<string, string> => {
        const base =
          init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
            ? { ...(init.headers as Record<string, string>) }
            : {};
        return { ...base, Authorization: `Bearer ${t}` };
      };

      let res = await fetch(path, {
        ...init,
        headers: makeHeaders(token),
      });

      if (res.status === 401 && isSupabaseConfigured && supabase) {
        const refreshedToken = await resolveFreshToken(true);
        if (refreshedToken && refreshedToken !== token) {
          res = await fetch(path, {
            ...init,
            headers: makeHeaders(refreshedToken),
          });
        }
      }

      return res;
    },
    [accessToken]
  );

  const fetchDashboard = useCallback(async (): Promise<AdminDashboardPayload> => {
    const res = await adminApiFetch('/api/admin-subscriptions', {
      method: 'GET',
    });
    const data = (await res.json().catch(() => ({}))) as Partial<AdminDashboardPayload> & {
      error?: string;
    };
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Sua sessão expirou. Clique em "Sair" no topo e entre novamente.');
      }
      throw new Error(data.error || `Erro ao carregar painel (${res.status}).`);
    }
    return {
      callerRole: data.callerRole || 'admin',
      callerProfile: data.callerProfile || null,
      platformSettings: data.platformSettings || {
        id: 'global',
        split_fee_amount: 15,
        master_subscription_price: 49.9,
      },
      mpOAuthUrl: data.mpOAuthUrl || null,
      admins: data.admins || [],
      users: data.users || [],
      metrics: data.metrics || {},
    };
  }, [adminApiFetch]);

  const applyPayload = useCallback(
    (payload: AdminDashboardPayload) => {
      setNowMs(Date.now());
      const resolvedRole: 'master' | 'admin' =
        guaranteedMaster ||
        isMasterEmail(userEmail) ||
        isMasterEmail(payload.callerProfile?.email) ||
        payload.callerRole === 'master'
          ? 'master'
          : 'admin';
      setCallerRole(resolvedRole);
      setRoleLoaded(true);
      setCallerProfile(payload.callerProfile);
      setPlatformSettings(payload.platformSettings);
      setMpOAuthUrl(payload.mpOAuthUrl);
      setAdmins(payload.admins);
      setUsers(payload.users);
      setMetrics(payload.metrics);
      setSplitFeeInput(String(payload.platformSettings.split_fee_amount));
      setMasterPriceInput(String(payload.platformSettings.master_subscription_price));
      if (payload.callerProfile?.barber_subscription_price !== undefined) {
        setMyPriceInput(String(payload.callerProfile.barber_subscription_price));
      }
      setAdminSplitDrafts({});
      setBarberPriceDrafts({});
    },
    [guaranteedMaster, userEmail]
  );

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchDashboard();
      applyPayload(payload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao consultar painel administrativo.'
      );
    } finally {
      setLoading(false);
      setRoleLoaded(true);
    }
  }, [fetchDashboard, applyPayload]);

  useEffect(() => {
    let active = true;
    fetchDashboard()
      .then((payload) => {
        if (active) applyPayload(payload);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Erro ao consultar painel administrativo.'
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRoleLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [fetchDashboard, applyPayload]);

  // Feed Ao Vivo
  const fetchLiveAppointments = useCallback(async () => {
    const res = await adminApiFetch('/api/admin-subscriptions?live=1', {
      method: 'GET',
    });
    const data = (await res.json().catch(() => ({}))) as {
      appointments?: AdminLiveAppointment[];
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || `Erro ao acompanhar agendamentos (${res.status}).`);
    }
    return data.appointments || [];
  }, [adminApiFetch]);

  const refreshLive = useCallback(
    async (silent = false) => {
      if (!silent) setLiveLoading(true);
      setLiveError(null);
      try {
        const list = await fetchLiveAppointments();
        setNowMs(Date.now());
        if (knownIdsRef.current === null) {
          knownIdsRef.current = new Set(list.map((a) => a.id));
        } else {
          const newlyAdded = list.filter((a) => !knownIdsRef.current!.has(a.id));
          if (newlyAdded.length > 0) {
            newlyAdded.forEach((a) => knownIdsRef.current!.add(a.id));
            setNewArrivalIds((prev) =>
              [...newlyAdded.map((a) => a.id), ...prev].slice(0, 30)
            );
          }
        }
        setLiveAppointments(list);
      } catch (err) {
        if (!silent) {
          setLiveError(
            err instanceof Error ? err.message : 'Erro ao carregar feed ao vivo.'
          );
        }
      } finally {
        if (!silent) setLiveLoading(false);
      }
    },
    [fetchLiveAppointments]
  );

  useEffect(() => {
    if (!liveOpen) {
      knownIdsRef.current = null;
      return;
    }

    let active = true;
    fetchLiveAppointments()
      .then((list) => {
        if (!active) return;
        setLiveError(null);
        setNowMs(Date.now());
        if (knownIdsRef.current === null) {
          knownIdsRef.current = new Set(list.map((a) => a.id));
        }
        setLiveAppointments(list);
      })
      .catch((err) => {
        if (!active) return;
        setLiveError(
          err instanceof Error ? err.message : 'Erro ao carregar feed ao vivo.'
        );
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });

    const timer = window.setInterval(() => {
      void refreshLive(true);
    }, 4000);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (isSupabaseConfigured) {
      channel = supabase
        .channel('admin-live-appointments')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'appointments' },
          () => {
            void refreshLive(true);
          }
        )
        .subscribe();
    }

    return () => {
      active = false;
      window.clearInterval(timer);
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [liveOpen, fetchLiveAppointments, refreshLive]);

  // Inspeção Ao Vivo de uma barbearia específica
  const loadInspectAccount = useCallback(
    async (target: AdminUserRecord) => {
      setInspectTarget(target);
      setInspectLoading(true);
      setInspectData(null);
      try {
        const res = await adminApiFetch(
          `/api/admin-subscriptions?inspectUserId=${encodeURIComponent(target.user_id)}`
        );
        const data = (await res.json().catch(() => ({}))) as {
          inspect?: InspectPayload;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Erro ao inspecionar conta.');
        if (data.inspect) setInspectData(data.inspect);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao abrir conta ao vivo.');
        setInspectTarget(null);
      } finally {
        setInspectLoading(false);
      }
    },
    [adminApiFetch]
  );

  // Atualiza modal de inspeção a cada 5s enquanto aberto
  useEffect(() => {
    if (!inspectTarget) return;
    const targetId = inspectTarget.user_id;
    const interval = window.setInterval(async () => {
      try {
        const res = await adminApiFetch(
          `/api/admin-subscriptions?inspectUserId=${encodeURIComponent(targetId)}`
        );
        const data = (await res.json().catch(() => ({}))) as {
          inspect?: InspectPayload;
        };
        if (res.ok && data.inspect) {
          setInspectData(data.inspect);
        }
      } catch {
        // Ignora erro transitório
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [inspectTarget, adminApiFetch]);

  const postAdminApi = async (payload: Record<string, unknown>, busyLabel: string) => {
    setBusyKey(busyLabel);
    setError(null);
    setFeedback(null);
    try {
      const res = await adminApiFetch('/api/admin-subscriptions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Sua sessão expirou. Clique em "Sair" no topo e entre novamente.');
        }
        throw new Error(data.error || 'Falha ao executar ação.');
      }
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar ação.');
      throw err;
    } finally {
      setBusyKey(null);
    }
  };

  const runBarberAction = async (
    action: 'grant_trial' | 'activate' | 'revoke' | 'delete',
    email: string,
    days = 3
  ) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Informe o e-mail cadastrado do barbeiro.');
      return;
    }
    try {
      await postAdminApi({ action, email: cleanEmail, days }, `${action}:${cleanEmail}`);
      if (action === 'grant_trial') {
        setFeedback(`Teste gratuito de ${days} dia(s) liberado para ${cleanEmail}!`);
        setEmailInput('');
      } else if (action === 'activate') {
        setFeedback(`Acesso de 30 dias liberado para ${cleanEmail}!`);
      } else if (action === 'delete') {
        setFeedback(`Barbearia ${cleanEmail} excluída do banco de dados.`);
        setDeleteTarget(null);
      } else {
        setFeedback(`Acesso bloqueado para ${cleanEmail}.`);
      }
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleToggleAdminRole = async (target: AdminUserRecord) => {
    if (!isMaster) return;
    const nextIsAdmin = target.role !== 'admin';
    try {
      const res = await postAdminApi(
        {
          action: 'toggle_admin_role',
          userId: target.user_id,
          email: target.email,
          makeAdmin: nextIsAdmin,
        },
        `toggle_admin:${target.user_id}`
      );
      const savedRole = (res as { role?: string }).role;
      if (savedRole === 'admin') {
        setFeedback(`${target.email} agora é um Admin!`);
      } else {
        setFeedback(`${target.email} não é mais Admin (voltou para Barbeiro).`);
      }
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleCopyReferralLink = async () => {
    const code = callerProfile?.referral_code || (callerRole === 'master' ? 'MASTER' : '');
    if (!code) return;
    const url = `${window.location.origin}/?ref=${code}`;
    await navigator.clipboard.writeText(url);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 2500);
  };

  const handleSaveMyPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(myPriceInput);
    if (!Number.isFinite(numericPrice) || numericPrice < 1) {
      setError('Informe um valor válido (>= R$ 1,00).');
      return;
    }
    try {
      await postAdminApi(
        {
          action: 'update_my_price',
          barber_subscription_price: numericPrice,
        },
        'update_my_price'
      );
      setFeedback('Valor padrão da assinatura atualizado com sucesso!');
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleSaveMasterDirectPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericMasterPrice = Number(masterPriceInput);
    if (!Number.isFinite(numericMasterPrice) || numericMasterPrice < 1) {
      setError('Informe um valor válido (>= R$ 1,00) para a venda direta do Master.');
      return;
    }
    try {
      await postAdminApi(
        {
          action: 'update_platform_settings',
          master_subscription_price: numericMasterPrice,
        },
        'update_master_price'
      );
      setFeedback(
        `Valor do Pix para venda direta do Master salvo: ${formatBRL(numericMasterPrice)}!`
      );
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleSavePlatformSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await postAdminApi(
        {
          action: 'update_platform_settings',
          split_fee_amount: Number(splitFeeInput),
          master_subscription_price: Number(masterPriceInput),
        },
        'update_platform_settings'
      );
      setFeedback('Configurações globais de Split e preço direto salvas!');
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleSaveAdminSplit = async (adm: AdminUserRecord) => {
    const rawVal =
      adminSplitDrafts[adm.user_id] ??
      String(adm.split_fee_amount ?? platformSettings.split_fee_amount ?? 15);
    const nextSplit = Number(rawVal);
    if (!Number.isFinite(nextSplit) || nextSplit < 0) {
      setError('Informe um valor de repasse válido (>= R$ 0,00).');
      return;
    }
    try {
      await postAdminApi(
        {
          action: 'update_admin_split',
          userId: adm.user_id,
          split_fee_amount: nextSplit,
        },
        `split:${adm.user_id}`
      );
      setFeedback(`Repasse Master de ${adm.email} atualizado para ${formatBRL(nextSplit)}!`);
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleSaveBarberPrice = async (
    barber: AdminUserRecord,
    resetToDefault = false
  ) => {
    if (resetToDefault) {
      try {
        await postAdminApi(
          {
            action: 'update_barber_price',
            userId: barber.user_id,
            custom_subscription_price: null,
          },
          `barber_price:${barber.user_id}`
        );
        setFeedback(`${barber.email} voltou a usar o valor padrão do plano.`);
        await loadUsers();
      } catch {
        // Erro já exibido
      }
      return;
    }

    const parentAdminPrice = admins.find(
      (a) => a.user_id === barber.parent_admin_id
    )?.barber_subscription_price;
    const inheritedDefault = isMaster
      ? Number(parentAdminPrice ?? platformSettings.master_subscription_price)
      : Number(callerProfile?.barber_subscription_price || 49.9);
    const rawVal =
      barberPriceDrafts[barber.user_id] ??
      String(barber.custom_subscription_price ?? inheritedDefault);
    const nextPrice = Number(rawVal);

    if (!Number.isFinite(nextPrice) || nextPrice < 1) {
      setError('Informe um valor mensal válido (>= R$ 1,00).');
      return;
    }

    try {
      await postAdminApi(
        {
          action: 'update_barber_price',
          userId: barber.user_id,
          custom_subscription_price: nextPrice,
        },
        `barber_price:${barber.user_id}`
      );
      setFeedback(
        `Valor Pix mensal de ${barber.email} atualizado para ${formatBRL(nextPrice)}!`
      );
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleSaveAdminForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingAdmin) {
        await postAdminApi(
          {
            action: 'update_admin',
            userId: editingAdmin.user_id,
            name: admName.trim(),
            phone: admPhone.trim(),
            barber_subscription_price: Number(admPrice),
          },
          'save_admin'
        );
        setFeedback(`Parceiro ${editingAdmin.email} atualizado!`);
      } else {
        await postAdminApi(
          {
            action: 'create_admin',
            name: admName.trim(),
            email: admEmail.trim().toLowerCase(),
            phone: admPhone.trim(),
            password: admPassword,
            barber_subscription_price: Number(admPrice),
          },
          'save_admin'
        );
        setFeedback(`Parceiro Admin ${admEmail} cadastrado com sucesso!`);
      }
      setAdminModalOpen(false);
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const handleCreateBarberForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await postAdminApi(
        {
          action: 'create_barber',
          name: newBarberName.trim(),
          email: newBarberEmail.trim().toLowerCase(),
          phone: newBarberPhone.trim(),
          password: newBarberPassword,
          initialPlan: newBarberPlan,
          days: Number(trialDays) || 3,
        },
        'create_barber'
      );
      setFeedback(`Barbearia ${newBarberEmail} cadastrada com sucesso!`);
      setBarberModalOpen(false);
      setNewBarberName('');
      setNewBarberEmail('');
      setNewBarberPhone('');
      setNewBarberPassword('');
      await loadUsers();
    } catch {
      // Erro já exibido
    }
  };

  const stats = useMemo(() => {
    const active = users.filter(
      (u) =>
        u.status === 'active' &&
        (!u.subscription_expires_at ||
          Date.parse(u.subscription_expires_at) > nowMs)
    ).length;
    const trial = users.filter(
      (u) =>
        u.status === 'trial' &&
        u.trial_ends_at &&
        Date.parse(u.trial_ends_at) > nowMs
    ).length;
    const expired = Math.max(0, users.length - active - trial);
    return { total: users.length, active, trial, expired };
  }, [users, nowMs]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (callerRole === 'master' && originFilter !== 'all') {
        const isDirect = u.origin_label === 'Venda Direta Master';
        if (originFilter === 'direct' && !isDirect) return false;
        if (originFilter === 'partner' && isDirect) return false;
      }
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.display_name.toLowerCase().includes(q) ||
        (u.origin_label || '').toLowerCase().includes(q)
      );
    });
  }, [users, search, callerRole, originFilter]);

  const filteredAdmins = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return admins;
    return admins.filter(
      (a) =>
        a.email.toLowerCase().includes(q) ||
        a.display_name.toLowerCase().includes(q) ||
        (a.referral_code || '').toLowerCase().includes(q)
    );
  }, [admins, search]);

  const filteredLiveAppointments = useMemo(() => {
    const q = liveSearch.trim().toLowerCase();
    if (!q) return liveAppointments;
    return liveAppointments.filter(
      (a) =>
        a.barber_email.toLowerCase().includes(q) ||
        a.barbershop_name.toLowerCase().includes(q) ||
        a.client_name.toLowerCase().includes(q) ||
        a.service_name.toLowerCase().includes(q) ||
        (a.origin_label || '').toLowerCase().includes(q)
    );
  }, [liveAppointments, liveSearch]);

  const isMaster =
    guaranteedMaster || callerRole === 'master' || isMasterEmail(callerProfile?.email);
  const myReferralCode = callerProfile?.referral_code || (isMaster ? 'MASTER' : '');
  const mySplitFee =
    callerProfile?.split_fee_amount !== undefined &&
    callerProfile?.split_fee_amount !== null
      ? Number(callerProfile.split_fee_amount)
      : platformSettings.split_fee_amount;
  const minAllowedPrice = Number((mySplitFee + 5).toFixed(2));

  if (!isMaster && (!roleLoaded || callerRole === null)) {
    return (
      <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-10 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
        <p className="text-xs">Carregando permissões do painel...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Cabeçalho Master ou Admin */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isMaster ? (
              <Crown className="h-5 w-5 text-amber-400 shrink-0" />
            ) : (
              <Shield className="h-5 w-5 text-amber-400 shrink-0" />
            )}
            <h1 className="text-xl font-extrabold tracking-tight text-zinc-100 truncate">
              {isMaster ? 'Painel Master (Super Admin)' : 'Painel Admin (Parceiro)'}
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                isMaster
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                  : 'bg-purple-500/15 border-purple-500/35 text-purple-300'
              }`}
            >
              {isMaster ? 'MASTER' : 'PARCEIRO'}
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            {isMaster
              ? 'Controle global de Revendedores, Split R$ 15,00, Vendas Diretas e Monitoramento Ao Vivo'
              : 'Conecte seu Mercado Pago, defina sua mensalidade e gerencie apenas os barbeiros da sua carteira'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {myReferralCode && (
            <button
              type="button"
              onClick={handleCopyReferralLink}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-amber-500/35 text-amber-300 px-3 py-2 text-xs font-bold transition cursor-pointer"
            >
              {copiedRef ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Link de Venda Copiado!
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5" />
                  Copiar Meu Link de Venda
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!liveOpen && liveAppointments.length === 0) {
                setLiveLoading(true);
              }
              setLiveOpen((prev) => !prev);
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold border transition cursor-pointer ${
              liveOpen
                ? 'bg-emerald-500 text-zinc-950 border-emerald-400 shadow-lg shadow-emerald-500/20'
                : 'bg-zinc-900 hover:bg-zinc-800 border-emerald-500/40 text-emerald-300'
            }`}
          >
            <span className="relative flex h-2.5 w-2.5">
              <span
                className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  liveOpen ? 'animate-ping bg-zinc-950' : 'animate-ping bg-emerald-400'
                }`}
              />
              <span
                className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  liveOpen ? 'bg-zinc-950' : 'bg-emerald-400'
                }`}
              />
            </span>
            <Radio className="w-3.5 h-3.5" />
            {liveOpen ? 'Ao Vivo Ativo' : 'Acompanhar ao Vivo'}
          </button>

          <button
            type="button"
            onClick={loadUsers}
            disabled={loading}
            aria-label="Atualizar lista"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-amber-400 transition cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* FEED AO VIVO (Mantido intacto, escopado por hierarquia) */}
      {liveOpen && (
        <section className="rounded-2xl bg-zinc-900/90 backdrop-blur-md border border-emerald-500/35 p-4 space-y-3 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                  Agendamentos ao Vivo ({filteredLiveAppointments.length})
                  <span className="rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                    AO VIVO
                  </span>
                </h2>
                <p className="text-[11px] text-zinc-400">
                  {isMaster
                    ? 'Feed global em tempo real de todas as barbearias da plataforma'
                    : 'Feed em tempo real apenas das barbearias da sua carteira'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={liveSearch}
                  onChange={(e) => setLiveSearch(e.target.value)}
                  placeholder="Filtrar barbeiro ou cliente..."
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <button
                type="button"
                onClick={() => setLiveOpen(false)}
                aria-label="Fechar painel ao vivo"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {liveError && (
            <div className="rounded-xl bg-red-500/15 border border-red-500/30 px-3 py-2 text-xs text-red-300">
              {liveError}
            </div>
          )}

          {liveLoading && liveAppointments.length === 0 ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
              Conectando ao feed ao vivo...
            </div>
          ) : filteredLiveAppointments.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              Nenhum agendamento encontrado ainda.
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
              {filteredLiveAppointments.map((item) => {
                const isJustArrived = newArrivalIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isJustArrived
                        ? 'bg-emerald-500/10 border-emerald-500/45'
                        : 'bg-zinc-950/80 border-zinc-800/90'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isJustArrived && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500 text-zinc-950 px-2 py-0.5 text-[10px] font-extrabold">
                              <Sparkles className="w-2.5 h-2.5" />
                              NOVO AGORA
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-zinc-400">
                            {formatRelativeAgo(item.created_at, nowMs)}
                          </span>
                          <span className="text-zinc-600">•</span>
                          <span className="text-[11px] font-semibold text-amber-300">
                            {item.barbershop_name}
                          </span>
                          {isMaster && item.origin_label && (
                            <span className="rounded-full bg-zinc-800 border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300">
                              {item.origin_label}
                            </span>
                          )}
                        </div>

                        <p className="text-xs sm:text-sm text-zinc-100 leading-snug">
                          <strong className="text-emerald-300">
                            &quot;{item.barber_email || item.barbershop_name}&quot;
                          </strong>{' '}
                          acabou de receber um agendamento dia{' '}
                          <strong className="text-amber-300">
                            {formatAppointmentDayBR(item.appointment_date)}
                          </strong>{' '}
                          às <strong className="text-amber-300">{item.start_time}</strong>
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            <User className="w-3 h-3 text-zinc-500" />
                            Cliente: {item.client_name}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <CalendarDays className="w-3 h-3 text-zinc-500" />
                            {item.service_name}
                            {item.service_price !== null
                              ? ` (${formatBRL(item.service_price)})`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <span
                        className={`shrink-0 self-start sm:self-center rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                          item.status === 'completed'
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : item.status === 'canceled'
                              ? 'bg-red-500/15 border-red-500/30 text-red-300'
                              : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        {item.status === 'completed'
                          ? 'Concluído'
                          : item.status === 'canceled'
                            ? 'Cancelado'
                            : 'Agendado'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SEÇÃO DESTACADA DO ADMIN: CONFIGURAR RECEBIMENTOS (PIX AUTOMÁTICO OAUTH) */}
      {!isMaster && (
        <section className="rounded-2xl bg-gradient-to-br from-zinc-900/95 via-zinc-900/90 to-emerald-500/10 border border-emerald-500/30 p-5 space-y-4 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <Wallet className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-zinc-100">
                  Configurar Recebimentos (Pix Automático)
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  As mensalidades pagas pelos seus barbeiros caem direto na sua conta Mercado Pago,
                  já descontando automaticamente{' '}
                  <strong className="text-amber-300">
                    um valor combinado com seu master
                  </strong>
                  .
                </p>
              </div>
            </div>

            {callerProfile?.mp_connected ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 px-3 py-1 text-xs font-bold text-emerald-300 self-start sm:self-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
                Conta Mercado Pago Conectada
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/40 px-3 py-1 text-xs font-bold text-amber-300 self-start sm:self-center shrink-0">
                <Clock className="w-4 h-4" />
                Conexão Pendente
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-end">
            <div className="space-y-2">
              {mpOAuthUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={mpOAuthUrl}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                      callerProfile?.mp_connected
                        ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950 shadow-lg shadow-emerald-500/20'
                    }`}
                  >
                    <Wallet className="w-4 h-4" />
                    {callerProfile?.mp_connected
                      ? 'Reconectar / Trocar Conta Mercado Pago'
                      : 'Conectar minha conta Mercado Pago'}
                  </a>

                  {callerProfile?.mp_connected && (
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => {
                        void postAdminApi({ action: 'disconnect_mp' }, 'disconnect_mp').then(
                          () => {
                            setFeedback('Conta Mercado Pago desconectada.');
                            return loadUsers();
                          }
                        );
                      }}
                      className="rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 px-3 py-2.5 text-xs font-semibold cursor-pointer"
                    >
                      Desconectar
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200">
                  OAuth aguardando configuração de <code>MP_CLIENT_ID</code> e{' '}
                  <code>MP_CLIENT_SECRET</code> pelo Master na Vercel.
                </div>
              )}

              {callerProfile?.mp_connected && callerProfile.mp_user_id && (
                <p className="text-[11px] text-zinc-400">
                  Conta MP vinculada: <strong className="text-zinc-200">{callerProfile.mp_user_id}</strong>
                </p>
              )}
            </div>

            <form onSubmit={handleSaveMyPrice} className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Valor da assinatura de 30 dias para seus barbeiros (R$)
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.10"
                  min={1}
                  required
                  value={myPriceInput}
                  onChange={(e) => setMyPriceInput(e.target.value)}
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm font-bold text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'update_my_price'}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  Salvar Valor
                </button>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Lembrando: deste valor cobrado,{' '}
                <strong className="text-amber-300">um valor combinado com seu master</strong> é
                repassado automaticamente para a plataforma e o restante cai líquido na sua conta
                Mercado Pago.
              </p>
            </form>
          </div>
        </section>
      )}

      {/* DASHBOARD METRICS */}
      {isMaster ? (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
            <p className="text-[11px] text-zinc-400">Revendedores (Admins)</p>
            <p className="text-xl font-black text-zinc-100 mt-1">
              {metrics.activeAdmins ?? admins.length}
              <span className="text-xs font-normal text-zinc-400">
                {' '}
                / {metrics.connectedAdmins ?? 0} MP ativo
              </span>
            </p>
          </div>
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
            <p className="text-[11px] text-zinc-400">Barbearias (Diretas vs Admins)</p>
            <p className="text-xl font-black text-amber-400 mt-1">
              {metrics.directBarbers ?? 0}
              <span className="text-xs font-normal text-zinc-400"> diretas • </span>
              <span className="text-purple-300">{metrics.partnerBarbers ?? 0}</span>
              <span className="text-xs font-normal text-zinc-400"> parceiros</span>
            </p>
          </div>
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
            <p className="text-[11px] text-emerald-400">Receita Split (por Admin)</p>
            <p className="text-xl font-black text-emerald-400 mt-1">
              {formatBRL(metrics.estimatedSplitRevenue ?? 0)}
            </p>
          </div>
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3.5">
            <p className="text-[11px] text-sky-400">Receita Vendas Diretas</p>
            <p className="text-xl font-black text-sky-300 mt-1">
              {formatBRL(metrics.estimatedDirectRevenue ?? 0)}
            </p>
          </div>
        </section>
      ) : (
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3 text-center">
            <p className="text-[11px] text-zinc-400">Minha Carteira</p>
            <p className="text-lg font-black tabular-nums text-zinc-100">{stats.total}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3 text-center">
            <p className="text-[11px] text-emerald-400">Ativos</p>
            <p className="text-lg font-black tabular-nums text-emerald-400">{stats.active}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3 text-center">
            <p className="text-[11px] text-amber-400">Em Teste</p>
            <p className="text-lg font-black tabular-nums text-amber-400">{stats.trial}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3 text-center">
            <p className="text-[11px] text-emerald-300">Faturamento Mensal</p>
            <p className="text-lg font-black tabular-nums text-emerald-300">
              {formatBRL(metrics.estimatedGrossRevenue ?? 0)}
            </p>
          </div>
        </section>
      )}

      {/* CAMPO GLOBAL DE PREÇO DIRETO NO TOPO DO PAINEL MASTER */}
      {isMaster && (
        <form
          onSubmit={handleSaveMasterDirectPrice}
          className="rounded-2xl bg-zinc-900/90 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <label
              htmlFor="master-direct-pix-price-top"
              className="block text-xs sm:text-sm font-bold text-zinc-100"
            >
              Valor do pix a ser recebido venda master:
            </label>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Valor padrão cobrado nas vendas diretas do Master (100% via{' '}
              <code>MP_MASTER_ACCESS_TOKEN</code>).
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative w-32">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                R$
              </span>
              <input
                id="master-direct-pix-price-top"
                type="number"
                step="0.10"
                min="1"
                required
                value={masterPriceInput}
                onChange={(e) => setMasterPriceInput(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-9 pr-3 py-2 text-sm font-bold text-amber-400 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busyKey === 'update_master_price'}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Salvar
            </button>
          </div>
        </form>
      )}

      {/* NAVEGAÇÃO DO PAINEL MASTER */}
      {isMaster && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setMasterTab('barbers')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border transition cursor-pointer ${
              masterTab === 'barbers'
                ? 'bg-amber-500 text-zinc-950 border-amber-400'
                : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            Todas as Barbearias ({users.length})
          </button>

          <button
            type="button"
            onClick={() => setMasterTab('admins')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border transition cursor-pointer ${
              masterTab === 'admins'
                ? 'bg-purple-500 text-white border-purple-400'
                : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Revendedores / Admins ({admins.length})
          </button>

          <button
            type="button"
            onClick={() => setMasterTab('settings')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border transition cursor-pointer ${
              masterTab === 'settings'
                ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Split &amp; Preço Direto
          </button>
        </div>
      )}

      {feedback && (
        <p className="rounded-xl bg-emerald-500/15 border border-emerald-500/25 px-3.5 py-2.5 text-xs text-emerald-300">
          {feedback}
        </p>
      )}

      {error && (
        <p className="rounded-xl bg-red-500/15 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-300 break-words">
          {error}
        </p>
      )}

      {/* ABA 3 DO MASTER: CONFIGURAÇÕES DO SPLIT GLOBAL */}
      {isMaster && masterTab === 'settings' && (
        <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-zinc-100">
              Configuração do Split Global &amp; Venda Direta
            </h2>
            <p className="text-xs text-zinc-400">
              Ajuste a taxa fixa de Split aplicada automaticamente (<code>application_fee</code>) em
              toda mensalidade paga nas carteiras dos revendedores Admin.
            </p>
          </div>

          <form onSubmit={handleSavePlatformSettings} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Split padrão inicial por mensalidade de Admin (R$)
              </label>
              <input
                type="number"
                step="0.50"
                min="0"
                required
                value={splitFeeInput}
                onChange={(e) => setSplitFeeInput(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm font-bold text-emerald-400 focus:border-emerald-500 focus:outline-none"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Valor padrão caso um Admin ainda não tenha taxa individual definida na aba Revendedores / Admins.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Valor do pix a ser recebido venda master:
              </label>
              <input
                type="number"
                step="0.10"
                min="1"
                required
                value={masterPriceInput}
                onChange={(e) => setMasterPriceInput(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm font-bold text-amber-400 focus:border-amber-500 focus:outline-none"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                100% do valor vai direto para a conta do Master via <code>MP_MASTER_ACCESS_TOKEN</code>.
              </p>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={busyKey === 'update_platform_settings'}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold px-5 py-2.5 text-xs cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                Salvar Configurações Globais
              </button>
            </div>
          </form>
        </section>
      )}

      {/* ABA 2 DO MASTER: GESTÃO DE REVENDEDORES (ADMINS) */}
      {isMaster && masterTab === 'admins' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar revendedor Admin por nome, e-mail ou código..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-10 pr-4 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-purple-500 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setEditingAdmin(null);
                setAdmName('');
                setAdmEmail('');
                setAdmPhone('');
                setAdmPassword('');
                setAdmPrice(String(platformSettings.master_subscription_price || 49.9));
                setAdminModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-purple-500 hover:bg-purple-400 text-white font-bold px-4 py-2.5 text-xs cursor-pointer shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              Novo Revendedor Admin
            </button>
          </div>

          {filteredAdmins.length === 0 ? (
            <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-8 text-center text-xs text-zinc-400">
              Nenhum revendedor Admin cadastrado ainda. Clique em &quot;Novo Revendedor Admin&quot;.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredAdmins.map((adm) => (
                <div
                  key={adm.user_id}
                  className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-zinc-100">
                          {adm.display_name || 'Parceiro Admin'}
                        </p>
                        {adm.mp_connected ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                            <CheckCircle2 className="w-3 h-3" />
                            Mercado Pago Conectado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
                            <Clock className="w-3 h-3" />
                            Pendente
                          </span>
                        )}
                        {adm.is_suspended && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 border border-red-500/40 px-2.5 py-0.5 text-[10px] font-bold text-red-300">
                            <Ban className="w-3 h-3" />
                            Suspenso
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-zinc-400">
                        {adm.email} • Código: <strong className="text-amber-300">{adm.referral_code}</strong> •
                        Mensalidade padrão: <strong className="text-emerald-300">{formatBRL(adm.barber_subscription_price || 49.9)}</strong> •
                        Repasse Master:{' '}
                        <strong className="text-amber-300">
                          {formatBRL(adm.split_fee_amount ?? platformSettings.split_fee_amount ?? 15)}
                        </strong>
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        Carteira: <strong className="text-zinc-200">{adm.barbers_count ?? 0}</strong> barbearias ({adm.active_barbers_count ?? 0} pagas)
                        {adm.mp_user_id ? ` • MP ID: ${adm.mp_user_id}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void loadInspectAccount(adm)}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 px-2.5 py-1.5 text-[11px] font-bold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Ao Vivo
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingAdmin(adm);
                          setAdmName(adm.display_name || '');
                          setAdmEmail(adm.email);
                          setAdmPhone(adm.phone || '');
                          setAdmPassword('');
                          setAdmPrice(String(adm.barber_subscription_price || 49.9));
                          setAdminModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Editar
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => {
                          void postAdminApi(
                            {
                              action: 'toggle_suspend_admin',
                              userId: adm.user_id,
                              suspended: !adm.is_suspended,
                            },
                            `suspend:${adm.user_id}`
                          ).then(() => {
                            setFeedback(
                              adm.is_suspended
                                ? `Parceiro ${adm.email} reativado!`
                                : `Parceiro ${adm.email} suspenso (barbeiros ativos dele continuam operando).`
                            );
                            return loadUsers();
                          });
                        }}
                        className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold border cursor-pointer ${
                          adm.is_suspended
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        {adm.is_suspended ? (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            Reativar
                          </>
                        ) : (
                          <>
                            <Ban className="w-3.5 h-3.5" />
                            Suspender
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => setDeleteTarget(adm)}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                        title="Excluir Admin"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Taxa individual de Split (application_fee) deste Admin */}
                  <div className="pt-2 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-zinc-300">
                      Repasse Master por venda deste Admin (R$)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.50"
                        min="0"
                        value={
                          adminSplitDrafts[adm.user_id] ??
                          String(adm.split_fee_amount ?? platformSettings.split_fee_amount ?? 15)
                        }
                        onChange={(e) =>
                          setAdminSplitDrafts((prev) => ({
                            ...prev,
                            [adm.user_id]: e.target.value,
                          }))
                        }
                        className="w-28 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-bold text-amber-300 focus:border-amber-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busyKey === `split:${adm.user_id}`}
                        onClick={() => void handleSaveAdminSplit(adm)}
                        className="inline-flex items-center gap-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-3 py-1.5 text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3 h-3" />
                        Salvar Taxa
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ABA PRINCIPAL DE BARBEARIAS (MASTER: TODAS | ADMIN: CARTEIRA ISOLADA) */}
      {(!isMaster || masterTab === 'barbers') && (
        <>
          {/* Conceder Teste / Cadastrar Barbearia */}
          <section className="rounded-2xl bg-zinc-900/90 border border-amber-500/25 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                  <Gift className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-zinc-100">
                    Conceder Teste ou Cadastrar Barbearia
                  </h2>
                  <p className="text-[11px] text-zinc-400">
                    {isMaster
                      ? 'Libere testes por e-mail ou cadastre uma venda direta vinculada ao Master'
                      : 'Libere testes para barbeiros da sua carteira ou cadastre uma nova barbearia'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setBarberModalOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold px-3.5 py-2 text-xs cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Cadastrar Barbearia
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runBarberAction('grant_trial', emailInput, Number(trialDays) || 3);
              }}
              className="space-y-2.5"
            >
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="E-mail cadastrado do barbeiro (ex.: cliente@gmail.com)"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  {[3, 7, 15].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setTrialDays(String(d))}
                      className={`rounded-xl px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                        trialDays === String(d)
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                      }`}
                    >
                      {d} dias
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 ml-auto">
                  <span className="text-[11px] text-zinc-400">Dias:</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={trialDays}
                    onChange={(e) => setTrialDays(e.target.value)}
                    className="w-16 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-center text-xs font-bold text-zinc-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={Boolean(busyKey)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 transition disabled:opacity-60 cursor-pointer"
              >
                {busyKey?.startsWith('grant_trial:') ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Gift className="h-4 w-4" />
                )}
                <span>Liberar Teste de {trialDays || 3} dia(s)</span>
              </button>
            </form>
          </section>

          {/* Busca + Filtro Origem (Master) */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar por e-mail, barbearia ou vendedor..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-10 pr-4 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {isMaster && (
              <div className="flex gap-1.5">
                {(
                  [
                    { id: 'all', label: 'Todas' },
                    { id: 'direct', label: 'Direta Master' },
                    { id: 'partner', label: 'Via Admins' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOriginFilter(f.id)}
                    className={`rounded-xl px-3 py-2 text-xs font-semibold border cursor-pointer ${
                      originFilter === f.id
                        ? 'bg-amber-500 text-zinc-950 border-amber-400'
                        : 'bg-zinc-900 text-zinc-300 border-zinc-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {loading && users.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <p className="text-xs">Carregando barbearias cadastradas...</p>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-8 text-center space-y-2">
              <Users className="mx-auto h-8 w-8 text-zinc-600" />
              <p className="text-xs text-zinc-400">Nenhuma barbearia encontrada.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredUsers.map((u) => {
                const trialValid =
                  u.status === 'trial' &&
                  u.trial_ends_at &&
                  Date.parse(u.trial_ends_at) > nowMs;
                const activeValid =
                  u.status === 'active' &&
                  (!u.subscription_expires_at ||
                    Date.parse(u.subscription_expires_at) > nowMs);
                const effectiveStatus = activeValid
                  ? 'active'
                  : trialValid
                    ? 'trial'
                    : 'expired';

                const isAdminUser = u.role === 'admin';
                const badge = isAdminUser
                  ? u.is_suspended
                    ? 'bg-red-500/15 text-red-400 border-red-500/30'
                    : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : effectiveStatus === 'active'
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    : effectiveStatus === 'trial'
                      ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                      : 'bg-red-500/15 text-red-400 border-red-500/30';

                const badgeLabel = isAdminUser
                  ? u.is_suspended
                    ? 'Banido'
                    : 'Admin Ativo'
                  : effectiveStatus === 'active'
                    ? 'Pago / Ativo'
                    : effectiveStatus === 'trial'
                      ? 'Em Teste'
                      : 'Bloqueado';

                const isPartnerOrigin =
                  u.origin_label && u.origin_label !== 'Venda Direta Master';

                return (
                  <div
                    key={u.user_id}
                    className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold text-zinc-100">
                            {u.email}
                          </p>
                          {isMaster && u.origin_label && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                                isPartnerOrigin
                                  ? 'bg-purple-500/15 border-purple-500/30 text-purple-300'
                                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                              }`}
                            >
                              {u.origin_label}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {u.display_name || 'Barbearia'} • Cadastro {formatDateBR(u.created_at)}
                        </p>
                        {!isAdminUser && effectiveStatus === 'trial' && u.trial_ends_at && (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-sky-400">
                            <Clock className="h-3 w-3 shrink-0" />
                            Teste até {formatDateBR(u.trial_ends_at)}
                          </p>
                        )}
                        {!isAdminUser && effectiveStatus === 'active' && u.paid_at && (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-emerald-400">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            Pago em {formatDateBR(u.paid_at)}
                            {u.subscription_expires_at
                              ? ` • Expira em ${formatDateBR(u.subscription_expires_at)}`
                              : ''}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badge}`}
                        >
                          {badgeLabel}
                        </span>

                        <button
                          type="button"
                          onClick={() => void loadInspectAccount(u)}
                          title="Visualizar conta Ao Vivo"
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 px-2 py-1 text-[10px] font-bold cursor-pointer"
                        >
                          <Eye className="h-3 w-3" />
                          Ao Vivo
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => setDeleteTarget(u)}
                          title={`Excluir ${u.email} do banco`}
                          aria-label={`Excluir ${u.email}`}
                          className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {isAdminUser ? (
                      <div className="pt-1">
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => {
                            void postAdminApi(
                              {
                                action: 'toggle_suspend_admin',
                                userId: u.user_id,
                                suspended: !u.is_suspended,
                              },
                              `suspend:${u.user_id}`
                            ).then(() => {
                              setFeedback(
                                u.is_suspended
                                  ? `Admin ${u.email} reativado!`
                                  : `Admin ${u.email} banido do acesso Admin.`
                              );
                              return loadUsers();
                            });
                          }}
                          className={`w-full flex items-center justify-center gap-1.5 rounded-xl border py-2 text-[11px] font-bold transition disabled:opacity-50 cursor-pointer ${
                            u.is_suspended
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25'
                              : 'bg-red-500/15 border-red-500/30 text-red-400 hover:bg-red-500/25'
                          }`}
                        >
                          {u.is_suspended ? (
                            <>
                              <Unlock className="h-3.5 w-3.5" />
                              Desbanir
                            </>
                          ) : (
                            <>
                              <Ban className="h-3.5 w-3.5" />
                              Banir
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            void runBarberAction('grant_trial', u.email, Number(trialDays) || 3)
                          }
                          className="flex items-center justify-center gap-1 rounded-xl bg-amber-500/15 border border-amber-500/30 py-2 text-[11px] font-bold text-amber-400 hover:bg-amber-500/25 transition disabled:opacity-50 cursor-pointer"
                        >
                          <Gift className="h-3 w-3" />
                          Teste {trialDays || 3}d
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void runBarberAction('activate', u.email)}
                          className="flex items-center justify-center gap-1 rounded-xl bg-emerald-500/15 border border-emerald-500/30 py-2 text-[11px] font-bold text-emerald-400 hover:bg-emerald-500/25 transition disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Liberar 30d
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void runBarberAction('revoke', u.email)}
                          className="flex items-center justify-center gap-1 rounded-xl bg-red-500/15 border border-red-500/30 py-2 text-[11px] font-bold text-red-400 hover:bg-red-500/25 transition disabled:opacity-50 cursor-pointer"
                        >
                          <Ban className="h-3 w-3" />
                          Bloquear
                        </button>
                      </div>
                    )}

                    {u.role === 'barber' && (
                      <div className="pt-2 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-zinc-300">
                            {isMaster
                              ? 'Valor Pix deste cliente (R$)'
                              : 'Valor mensal Pix deste barbeiro (R$)'}
                          </span>
                          {u.custom_subscription_price !== null &&
                            u.custom_subscription_price !== undefined && (
                              <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                Personalizado: {formatBRL(u.custom_subscription_price)}
                              </span>
                            )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="0.10"
                            min={1}
                            value={
                              barberPriceDrafts[u.user_id] ??
                              String(
                                u.custom_subscription_price ??
                                  (isMaster
                                    ? admins.find((a) => a.user_id === u.parent_admin_id)
                                        ?.barber_subscription_price ??
                                      platformSettings.master_subscription_price
                                    : callerProfile?.barber_subscription_price ?? 49.9)
                              )
                            }
                            onChange={(e) =>
                              setBarberPriceDrafts((prev) => ({
                                ...prev,
                                [u.user_id]: e.target.value,
                              }))
                            }
                            className="w-24 rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-bold text-emerald-300 focus:border-emerald-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busyKey === `barber_price:${u.user_id}`}
                            onClick={() => void handleSaveBarberPrice(u)}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold px-3 py-1.5 text-[11px] cursor-pointer disabled:opacity-50"
                          >
                            <Save className="w-3 h-3" />
                            {isMaster ? 'Salvar' : 'Salvar Valor'}
                          </button>
                          {u.custom_subscription_price !== null &&
                            u.custom_subscription_price !== undefined && (
                              <button
                                type="button"
                                disabled={busyKey === `barber_price:${u.user_id}`}
                                onClick={() => void handleSaveBarberPrice(u, true)}
                                title="Voltar ao valor padrão do plano"
                                className="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-2.5 py-1.5 text-[10px] font-semibold cursor-pointer"
                              >
                                Padrão
                              </button>
                            )}
                        </div>
                      </div>
                    )}

                    {isMaster && !isMasterEmail(u.email) && u.role !== 'master' && (
                      <div className="pt-1">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={u.role === 'admin'}
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleToggleAdminRole(u)}
                          className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                            u.role === 'admin'
                              ? 'bg-purple-500/20 border-purple-400/50 text-purple-200 hover:bg-purple-500/30'
                              : 'bg-zinc-950/80 border-zinc-700/80 text-zinc-300 hover:border-purple-500/50 hover:text-zinc-100'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {busyKey === `toggle_admin:${u.user_id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-300" />
                            ) : (
                              <Shield className="h-3.5 w-3.5 text-purple-300" />
                            )}
                            Transformar em admin
                          </span>
                          <span
                            aria-hidden="true"
                            className={`relative inline-flex h-5 w-8 shrink-0 items-center rounded-full transition-colors ${
                              u.role === 'admin' ? 'bg-purple-500' : 'bg-zinc-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                u.role === 'admin' ? 'translate-x-4' : 'translate-x-0.5'
                              }`}
                            />
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal Criar / Editar Revendedor Admin (Master) */}
      {adminModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-purple-500/30 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-100">
                {editingAdmin ? 'Editar Revendedor Admin' : 'Novo Revendedor Admin'}
              </h3>
              <button
                type="button"
                onClick={() => setAdminModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAdminForm} className="space-y-3">
              <div>
                <label className="block text-xs text-zinc-300 mb-1">Nome do Parceiro</label>
                <input
                  type="text"
                  required
                  value={admName}
                  onChange={(e) => setAdmName(e.target.value)}
                  placeholder="Ex: Consultor Carlos"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-purple-500 focus:outline-none"
                />
              </div>

              {!editingAdmin && (
                <>
                  <div>
                    <label className="block text-xs text-zinc-300 mb-1">E-mail de Login</label>
                    <input
                      type="email"
                      required
                      value={admEmail}
                      onChange={(e) => setAdmEmail(e.target.value)}
                      placeholder="parceiro@email.com"
                      className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-300 mb-1">Senha Inicial</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={admPassword}
                      onChange={(e) => setAdmPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-300 mb-1">WhatsApp</label>
                  <input
                    type="tel"
                    value={admPhone}
                    onChange={(e) => setAdmPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-300 mb-1">Preço Mensal (R$)</label>
                  <input
                    type="number"
                    step="0.10"
                    min={minAllowedPrice}
                    required
                    value={admPrice}
                    onChange={(e) => setAdmPrice(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-purple-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busyKey === 'save_admin'}
                className="w-full rounded-xl bg-purple-500 hover:bg-purple-400 text-white font-bold py-2.5 text-xs cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'save_admin'
                  ? 'Salvando...'
                  : editingAdmin
                    ? 'Salvar Alterações'
                    : 'Criar Conta Revendedor Admin'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Cadastrar Barbearia (Master Direta ou Admin Carteira) */}
      {barberModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-amber-500/30 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-100">
                {isMaster ? 'Nova Venda Direta (Master)' : 'Cadastrar Barbearia na Carteira'}
              </h3>
              <button
                type="button"
                onClick={() => setBarberModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateBarberForm} className="space-y-3">
              <div>
                <label className="block text-xs text-zinc-300 mb-1">Nome da Barbearia</label>
                <input
                  type="text"
                  required
                  value={newBarberName}
                  onChange={(e) => setNewBarberName(e.target.value)}
                  placeholder="Ex: Barbearia Corte Fino"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-300 mb-1">E-mail do Barbeiro</label>
                <input
                  type="email"
                  required
                  value={newBarberEmail}
                  onChange={(e) => setNewBarberEmail(e.target.value)}
                  placeholder="barbeiro@email.com"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-300 mb-1">WhatsApp</label>
                  <input
                    type="tel"
                    value={newBarberPhone}
                    onChange={(e) => setNewBarberPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-300 mb-1">Senha</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newBarberPassword}
                    onChange={(e) => setNewBarberPassword(e.target.value)}
                    placeholder="Mínimo 6 dígitos"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-300 mb-1">Acesso Inicial</label>
                <select
                  value={newBarberPlan}
                  onChange={(e) =>
                    setNewBarberPlan(e.target.value as 'trial' | 'active_30d')
                  }
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                >
                  <option value="trial">Teste Grátis ({trialDays || 3} dias)</option>
                  <option value="active_30d">Ativo por 30 Dias (Pago)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={busyKey === 'create_barber'}
                className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold py-2.5 text-xs cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'create_barber' ? 'Cadastrando...' : 'Criar Conta da Barbearia'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Inspeção Ao Vivo de Conta Específica */}
      {inspectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-zinc-900 border border-emerald-500/40 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  <Radio className="w-3 h-3 animate-pulse" />
                  MONITORAMENTO AO VIVO
                </span>
                <h3 className="text-base font-bold text-zinc-100 mt-1">
                  {inspectTarget.display_name || inspectTarget.email}
                </h3>
                <p className="text-xs text-zinc-400">{inspectTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectTarget(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectLoading && !inspectData ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                Carregando painel ao vivo da conta...
              </div>
            ) : inspectData ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3">
                    <p className="text-[11px] text-zinc-400">Agendamentos</p>
                    <p className="text-lg font-bold text-amber-400">
                      {inspectData.appointments.length}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3">
                    <p className="text-[11px] text-zinc-400">Serviços</p>
                    <p className="text-lg font-bold text-emerald-400">
                      {inspectData.services.length}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3">
                    <p className="text-[11px] text-zinc-400">Slug Público</p>
                    <p className="text-xs font-mono text-zinc-200 truncate mt-1">
                      /agendar/{inspectData.profile.slug}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-bold text-zinc-300">
                    Agendamentos da Barbearia (Atualiza a cada 5s)
                  </p>
                  {inspectData.appointments.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4 text-center rounded-xl bg-zinc-950 border border-zinc-800">
                      Nenhum agendamento registrado nesta conta.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                      {inspectData.appointments.map((apt) => (
                        <div
                          key={apt.id}
                          className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-zinc-100">
                              {apt.client_name} •{' '}
                              <span className="text-amber-300">
                                {formatAppointmentDayBR(apt.appointment_date)} às {apt.start_time}
                              </span>
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {apt.service?.name || 'Serviço'} {apt.client_phone ? `• ${apt.client_phone}` : ''}
                            </p>
                          </div>
                          <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                            {apt.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal de confirmação de exclusão permanente */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-red-500/30 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-zinc-100">
                    {deleteTarget.role === 'admin'
                      ? 'Excluir Parceiro Admin'
                      : 'Excluir Barbearia do Banco'}
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Esta ação é permanente e não pode ser desfeita.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs space-y-1">
              <p className="font-bold text-zinc-100">
                {deleteTarget.display_name || 'Conta'}
              </p>
              <p className="text-zinc-400">{deleteTarget.email}</p>
              <p className="text-red-300/90 pt-1">
                {deleteTarget.role === 'admin'
                  ? 'A conta Admin será removida e os barbeiros da carteira dela serão transferidos para o Master sem interrupção.'
                  : 'Todos os agendamentos, serviços, clientes, horários e assinatura vinculados serão removidos.'}
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => setDeleteTarget(null)}
                className="flex-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold py-2.5 text-xs cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => {
                  if (deleteTarget.role === 'admin') {
                    void postAdminApi(
                      { action: 'delete_admin', userId: deleteTarget.user_id },
                      `delete_admin:${deleteTarget.user_id}`
                    ).then(() => {
                      setFeedback(`Parceiro ${deleteTarget.email} excluído.`);
                      setDeleteTarget(null);
                      return loadUsers();
                    });
                  } else {
                    void runBarberAction('delete', deleteTarget.email);
                  }
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white font-bold py-2.5 text-xs cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Confirmar Exclusão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
