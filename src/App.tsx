import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import {
  BarChart3,
  CalendarDays,
  Clock,
  ExternalLink,
  LogIn,
  LogOut,
  QrCode,
  Scissors,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { AgendaView } from './components/AgendaView';
import {
  AppointmentNotificationBell,
  AppointmentToastBanner,
  EnableNotificationBarBanner,
} from './components/AppointmentNotifications';
import {
  notifyUpcomingAppointmentsInBar,
  syncPushSubscriptionForBarber,
  triggerBrowserNotification,
} from './utils/notifications';
import { DemoModeBanner } from './components/DemoModeBanner';
import { InstallAppButton } from './components/InstallAppButton';
import { SubscriptionCountdownBanner } from './components/SubscriptionCountdownBanner';
import { TrialCountdownBanner } from './components/TrialCountdownBanner';
import { useRequireAuth } from './hooks/useRequireAuth';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  createAppointment,
  createClient,
  createService,
  deleteAppointment,
  deleteClient,
  deleteService,
  ensureProfileAndSeed,
  getAppointments,
  getClients,
  getServices,
  getWorkingHours,
  readTenantCache,
  saveWorkingHours,
  updateAppointmentStatus,
  updateBarbershopProfile,
  updateClient,
  updateService,
  writeTenantCache,
} from './services/dataService';
import {
  DEMO_CLIENTS,
  DEMO_PROFILE,
  DEMO_SCHEDULE_SETTINGS,
  DEMO_SERVICES,
  buildDemoAppointments,
} from './services/demoData';
import {
  type AccessEvaluation,
  fetchUserAccessStatus,
  isMasterEmail,
} from './services/subscriptionService';
import type {
  Appointment,
  AppointmentStatus,
  Client,
  Profile,
  ScheduleSettings,
  Service,
} from './types/database';

// Lazy-loaded chunks + funções de prefetch para navegação instantânea
const loadDisponibilidade = () => import('./components/DisponibilidadeView');
const loadServicos = () => import('./components/ServicosView');
const loadClientes = () => import('./components/ClientesView');
const loadRelatorios = () => import('./components/RelatoriosView');
const loadAdmin = () => import('./components/AdminView');
const loadLinkPublico = () => import('./components/LinkPublicoBooking');
const loadPaywall = () => import('./components/PaywallPixScreen');
const loadAuthModal = () => import('./components/AuthEmailScreen');
const loadWhatsAppModal = () => import('./components/WhatsAppConfirmModal');

const DisponibilidadeView = lazy(() =>
  loadDisponibilidade().then((m) => ({ default: m.DisponibilidadeView }))
);
const ServicosView = lazy(() =>
  loadServicos().then((m) => ({ default: m.ServicosView }))
);
const ClientesView = lazy(() =>
  loadClientes().then((m) => ({ default: m.ClientesView }))
);
const RelatoriosView = lazy(() =>
  loadRelatorios().then((m) => ({ default: m.RelatoriosView }))
);
const AdminView = lazy(() =>
  loadAdmin().then((m) => ({ default: m.AdminView }))
);
const LinkPublicoBooking = lazy(() =>
  loadLinkPublico().then((m) => ({ default: m.LinkPublicoBooking }))
);
const PaywallPixScreen = lazy(() =>
  loadPaywall().then((m) => ({ default: m.PaywallPixScreen }))
);
const AuthEmailScreen = lazy(() =>
  loadAuthModal().then((m) => ({ default: m.AuthEmailScreen }))
);
const WhatsAppConfirmModal = lazy(() =>
  loadWhatsAppModal().then((m) => ({ default: m.WhatsAppConfirmModal }))
);

type TabKey =
  | 'agenda'
  | 'disponibilidade'
  | 'servicos'
  | 'clientes'
  | 'relatorios'
  | 'link-publico'
  | 'admin';

function prefetchTab(tab: TabKey): void {
  switch (tab) {
    case 'disponibilidade':
      void loadDisponibilidade();
      break;
    case 'servicos':
      void loadServicos();
      break;
    case 'clientes':
      void loadClientes();
      break;
    case 'relatorios':
      void loadRelatorios();
      break;
    case 'link-publico':
      void loadLinkPublico();
      break;
    case 'admin':
      void loadAdmin();
      break;
    default:
      break;
  }
}

const ACTIVE_TAB_STORAGE_KEY = 'barberpro_active_tab';
const VALID_TABS: ReadonlySet<TabKey> = new Set([
  'agenda',
  'disponibilidade',
  'servicos',
  'clientes',
  'relatorios',
  'link-publico',
  'admin',
]);

const DEFAULT_DEMO_ACCESS: AccessEvaluation = {
  hasAccess: true,
  isMaster: false,
  isAdmin: false,
  isSuspendedAdmin: false,
  role: 'barber',
  status: 'trial',
  trialRemainingLabel: '3d 0h',
  subscription: null,
  expectedPriceBrl: 49.9,
  collectorName: 'BarberPro',
  adminMpConnected: true,
};

function ViewSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 w-56 rounded-xl bg-zinc-900" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="h-20 rounded-2xl bg-zinc-900" />
        <div className="h-20 rounded-2xl bg-zinc-900" />
        <div className="h-20 rounded-2xl bg-zinc-900" />
        <div className="h-20 rounded-2xl bg-zinc-900" />
      </div>
      <div className="h-64 rounded-2xl bg-zinc-900" />
    </div>
  );
}

function PublicBookingRoute() {
  const { slug = 'dom-navalha' } = useParams<{ slug: string }>();
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4 text-sm text-zinc-400">
          Carregando agenda da barbearia...
        </div>
      }
    >
      <LinkPublicoBooking slug={slug} />
    </Suspense>
  );
}

function DashboardApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);

  // Estado dos dados (Demo por padrão até autenticar)
  const [profile, setProfile] = useState<Profile>(DEMO_PROFILE);
  const [services, setServices] = useState<Service[]>(DEMO_SERVICES);
  const [workingHours, setWorkingHours] = useState<ScheduleSettings[]>(DEMO_SCHEDULE_SETTINGS);
  const [clients, setClients] = useState<Client[]>(DEMO_CLIENTS);
  const [appointments, setAppointments] = useState<Appointment[]>(() => buildDemoAppointments());

  const servicesRef = useRef<Service[]>(services);
  useEffect(() => {
    servicesRef.current = services;
  }, [services]);

  // Avaliação de assinatura seguindo exatamente a lógica de subscriptionService
  const [accessEval, setAccessEval] = useState<AccessEvaluation>(DEFAULT_DEMO_ACCESS);
  const [roleLoading, setRoleLoading] = useState<boolean>(isSupabaseConfigured);
  const [isExpiringSoon, setIsExpiringSoon] = useState(false);

  const [activeTab, setActiveTabState] = useState<TabKey>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const ref = (params.get('ref') || '').trim().toUpperCase();
      if (ref) {
        localStorage.setItem('barberpro_referral_code', ref);
      }
      if (params.has('mp_oauth')) {
        localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, 'admin');
        return 'admin';
      }
      const saved = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY) as TabKey | null;
      if (saved && VALID_TABS.has(saved)) {
        return saved;
      }
    } catch {
      // ignora em SSR/storage bloqueado
    }
    return 'agenda';
  });
  const setActiveTab = useCallback((nextTab: TabKey) => {
    setActiveTabState(nextTab);
    try {
      localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, nextTab);
    } catch {
      // ignora
    }
  }, []);
  const [loadingTenant, setLoadingTenant] = useState(false);
  const loadedUserIdRef = useRef<string | null>(null);
  const [appError, setAppError] = useState<string | null>(null);

  // Notificações & Modais
  const [latestRealtimeAppointment, setLatestRealtimeAppointment] =
    useState<Appointment | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authPromptMessage, setAuthPromptMessage] = useState<string | null>(null);
  const [voluntaryPaywallOpen, setVoluntaryPaywallOpen] = useState(false);
  const [whatsAppTarget, setWhatsAppTarget] = useState<Appointment | null>(null);

  const isAuthenticated = Boolean(session);

  const { requireAuthAction } = useRequireAuth({
    isAuthenticated,
    onRequireAuth: (friendlyMessage) => {
      void loadAuthModal();
      setAuthPromptMessage(
        friendlyMessage || 'Crie sua conta gratuita para salvar alterações e gerenciar sua barbearia.'
      );
      setAuthModalOpen(true);
    },
  });

  // Prefetch silencioso das demais abas após o carregamento inicial
  useEffect(() => {
    const runPrefetch = () => {
      void loadDisponibilidade();
      void loadServicos();
      void loadClientes();
      void loadRelatorios();
      void loadWhatsAppModal();
      void loadAuthModal();
    };

    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(runPrefetch, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = globalThis.setTimeout(runPrefetch, 600);
    return () => globalThis.clearTimeout(timer);
  }, []);

  const resetToDemoMode = useCallback(
    (clearPersistedTab = false) => {
      loadedUserIdRef.current = null;
      setProfile(DEMO_PROFILE);
      setServices(DEMO_SERVICES);
      setWorkingHours(DEMO_SCHEDULE_SETTINGS);
      setClients(DEMO_CLIENTS);
      setAppointments(buildDemoAppointments());
      setAccessEval(DEFAULT_DEMO_ACCESS);
      setRoleLoading(false);
      setIsExpiringSoon(false);
      setLatestRealtimeAppointment(null);
      if (clearPersistedTab) {
        setActiveTab('agenda');
      } else {
        setActiveTabState('agenda');
      }
    },
    [setActiveTab]
  );

  const refreshAccessEvaluation = useCallback(async (userId: string, email?: string | null) => {
    try {
      const evalResult = await fetchUserAccessStatus(userId, email);
      setAccessEval(evalResult);
      const expIso = evalResult.subscription?.subscription_expires_at;
      if (evalResult.status === 'active' && expIso) {
        const remainingMs = Date.parse(expIso) - Date.now();
        setIsExpiringSoon(
          Number.isFinite(remainingMs) && remainingMs > 0 && remainingMs <= 5 * 86400_000
        );
      } else {
        setIsExpiringSoon(false);
      }
      return evalResult;
    } finally {
      setRoleLoading(false);
    }
  }, []);

  const loadAuthenticatedTenant = useCallback(
    async (activeSession: Session) => {
      const user = activeSession.user;
      loadedUserIdRef.current = user.id;
      if (!isMasterEmail(user.email)) {
        setRoleLoading(true);
      }
      const cached = readTenantCache(user.id);
      if (cached) {
        setProfile(cached.profile);
        setWorkingHours(cached.workingHours);
        setServices(cached.services);
        setClients(cached.clients);
        setAppointments(cached.appointments);
      } else {
        setLoadingTenant(true);
      }

      setAppError(null);
      try {
        const metadata = user.user_metadata as
          | { barbershop_name?: string; phone?: string }
          | undefined;

        // Dispara todas as consultas em paralelo (sem waterfall!)
        const [loadedProfile, wh, srvs, clis, apts] = await Promise.all([
          ensureProfileAndSeed(user.id, user.email || '', metadata),
          getWorkingHours(user.id),
          getServices(user.id),
          getClients(user.id),
          getAppointments(user.id),
          refreshAccessEvaluation(user.id, user.email),
        ]);

        // Caso seja um usuário recém-seedado em ensureProfileAndSeed, busca horários/serviços se vierem vazios
        const finalWh = wh.length > 0 ? wh : await getWorkingHours(user.id);
        const finalSrvs = srvs.length > 0 ? srvs : await getServices(user.id);

        setProfile(loadedProfile);
        setWorkingHours(finalWh);
        setServices(finalSrvs);
        setClients(clis);
        setAppointments(apts);

        writeTenantCache(user.id, {
          profile: loadedProfile,
          workingHours: finalWh,
          services: finalSrvs,
          clients: clis,
          appointments: apts,
        });
      } catch (err) {
        setAppError(err instanceof Error ? err.message : 'Erro ao carregar dados da barbearia.');
      } finally {
        setLoadingTenant(false);
      }
    },
    [refreshAccessEvaluation]
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
      if (data.session) {
        if (loadedUserIdRef.current !== data.session.user.id) {
          void loadAuthenticatedTenant(data.session);
        }
      } else {
        setRoleLoading(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        setAuthModalOpen(false);
        setAuthPromptMessage(null);
        // Evita recarregar e desmontar a aba atual em TOKEN_REFRESHED ou eventos repetidos da mesma conta
        if (loadedUserIdRef.current !== nextSession.user.id) {
          void loadAuthenticatedTenant(nextSession);
        } else {
          setRoleLoading(false);
        }
      } else {
        resetToDemoMode(event === 'SIGNED_OUT');
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [loadAuthenticatedTenant, resetToDemoMode]);

  // Realtime Supabase: notifica o barbeiro instantaneamente quando chega um novo agendamento
  useEffect(() => {
    if (!isSupabaseConfigured || !session?.user.id) return;
    const barberId = session.user.id;

    const channel = supabase
      .channel(`appointments-barber-${barberId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `barber_id=eq.${barberId}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const raw = payload.new as Appointment;
            const matchedService =
              servicesRef.current.find((s) => s.id === raw.service_id) || null;
            const enriched: Appointment = { ...raw, service: matchedService };

            setAppointments((prev) => {
              if (prev.some((a) => a.id === enriched.id)) return prev;
              return [...prev, enriched];
            });

            if (enriched.status === 'scheduled') {
              setLatestRealtimeAppointment(enriched);
              void triggerBrowserNotification(enriched);
            }
          } else if (payload.eventType === 'UPDATE') {
            const raw = payload.new as Appointment;
            const matchedService =
              servicesRef.current.find((s) => s.id === raw.service_id) || null;
            setAppointments((prev) =>
              prev.map((a) => (a.id === raw.id ? { ...raw, service: matchedService } : a))
            );
          } else if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as { id?: string };
            if (oldRow?.id) {
              setAppointments((prev) => prev.filter((a) => a.id !== oldRow.id));
            }
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [session?.user.id]);

  // Sincroniza assinatura Web Push + dispara resumo na barra de notificações quando permitido
  useEffect(() => {
    if (!session?.user.id || loadingTenant) return;
    void syncPushSubscriptionForBarber(session.user.id);
    void notifyUpcomingAppointmentsInBar(appointments);
  }, [session?.user.id, loadingTenant, appointments]);

  // Atualiza cache local sempre que os dados autenticados mudarem
  useEffect(() => {
    if (!session?.user.id || loadingTenant) return;
    if (profile.id !== session.user.id) return;
    writeTenantCache(session.user.id, {
      profile,
      workingHours,
      services,
      clients,
      appointments,
    });
  }, [session?.user.id, loadingTenant, profile, workingHours, services, clients, appointments]);

  const handleSignOut = async () => {
    if (isSupabaseConfigured) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setVoluntaryPaywallOpen(false);
    resetToDemoMode(true);
  };

  // ============================================================================
  // MUTAÇÕES MULTI-TENANT
  // ============================================================================

  const handleCreateAppointment = async (payload: {
    service_id: string | null;
    client_name: string;
    client_phone: string;
    appointment_date: string;
    start_time: string;
    end_time: string;
    notes?: string;
  }) => {
    setAppError(null);
    try {
      const created = await createAppointment(profile.id, payload);
      const enrichedCreated: Appointment = {
        ...created,
        service:
          created.service ||
          servicesRef.current.find((s) => s.id === created.service_id) ||
          null,
      };
      setAppointments((prev) =>
        prev.some((a) => a.id === enrichedCreated.id) ? prev : [...prev, enrichedCreated]
      );
      setLatestRealtimeAppointment(enrichedCreated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao criar agendamento.';
      setAppError(msg);
      throw err;
    }
  };

  const handleUpdateAppointmentStatus = async (
    appointmentId: string,
    status: AppointmentStatus
  ) => {
    setAppError(null);
    try {
      const updated = await updateAppointmentStatus(profile.id, appointmentId, status);
      setAppointments((prev) =>
        prev.map((a) =>
          a.id === appointmentId
            ? {
                ...updated,
                service:
                  a.service ||
                  servicesRef.current.find((s) => s.id === updated.service_id) ||
                  null,
              }
            : a
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar agendamento.';
      setAppError(msg);
      throw err;
    }
  };

  const handleDeleteAppointment = async (appointmentId: string) => {
    setAppError(null);
    try {
      await deleteAppointment(profile.id, appointmentId);
      setAppointments((prev) => prev.filter((a) => a.id !== appointmentId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir agendamento.';
      setAppError(msg);
      throw err;
    }
  };

  const handleSaveWorkingHours = async (
    hours: ScheduleSettings[],
    slotMinutes: number,
    profilePatch: { barbershop_name: string; slug: string; phone: string }
  ) => {
    const [savedHours, savedProfile] = await Promise.all([
      saveWorkingHours(profile.id, hours, slotMinutes),
      updateBarbershopProfile(profile.id, {
        ...profilePatch,
        default_slot_minutes: slotMinutes,
      }),
    ]);
    setWorkingHours(savedHours);
    setProfile(savedProfile);
  };

  const handleCreateService = async (
    payload: Omit<Service, 'id' | 'barber_id' | 'created_at'>
  ) => {
    const created = await createService(profile.id, payload);
    setServices((prev) => [...prev, created]);
  };

  const handleUpdateService = async (
    serviceId: string,
    payload: Partial<Omit<Service, 'id' | 'barber_id' | 'created_at'>>
  ) => {
    const updated = await updateService(profile.id, serviceId, payload);
    setServices((prev) => prev.map((s) => (s.id === serviceId ? updated : s)));
  };

  const handleDeleteService = async (serviceId: string) => {
    await deleteService(profile.id, serviceId);
    setServices((prev) => prev.filter((s) => s.id !== serviceId));
  };

  const handleCreateClient = async (
    payload: Omit<Client, 'id' | 'barber_id' | 'created_at'>
  ) => {
    const created = await createClient(profile.id, payload);
    setClients((prev) => [...prev, created]);
  };

  const handleUpdateClient = async (
    clientId: string,
    payload: Partial<Omit<Client, 'id' | 'barber_id' | 'created_at'>>
  ) => {
    const updated = await updateClient(profile.id, clientId, payload);
    setClients((prev) => prev.map((c) => (c.id === clientId ? updated : c)));
  };

  const handleDeleteClient = async (clientId: string) => {
    await deleteClient(profile.id, clientId);
    setClients((prev) => prev.filter((c) => c.id !== clientId));
  };

  const sessionEmail = session?.user.email?.trim().toLowerCase() || '';
  const userIsMaster =
    isAuthenticated &&
    (isMasterEmail(sessionEmail) ||
      accessEval.isMaster ||
      accessEval.role === 'master' ||
      profile.role === 'master');
  const userIsAdmin =
    isAuthenticated &&
    (userIsMaster ||
      accessEval.isAdmin ||
      (accessEval.role === 'admin' && !accessEval.isSuspendedAdmin));
  const effectiveActiveTab: TabKey =
    activeTab === 'admin' &&
    (!isAuthenticated || (!roleLoading && !userIsAdmin && !userIsMaster))
      ? 'agenda'
      : activeTab;

  if (!authReady || loadingTenant) {
    return (
      <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Scissors className="w-8 h-8 text-amber-400 animate-pulse" />
        <p className="text-sm">Carregando sistema da barbearia...</p>
      </div>
    );
  }

  // Paywall obrigatório quando autenticado, role carregada, não-admin/master e sem acesso
  if (
    isAuthenticated &&
    session &&
    !roleLoading &&
    !userIsMaster &&
    !userIsAdmin &&
    !accessEval.hasAccess
  ) {
    return (
      <Suspense fallback={<ViewSkeleton />}>
        <PaywallPixScreen
          accessToken={session.access_token}
          userEmail={session.user.email || ''}
          subscription={accessEval.subscription}
          expectedPriceBrl={accessEval.expectedPriceBrl}
          collectorName={accessEval.collectorName}
          adminMpConnected={accessEval.adminMpConnected}
          onPaymentConfirmed={() => {
            void refreshAccessEvaluation(session.user.id, session.user.email);
          }}
          onSignOut={handleSignOut}
        />
      </Suspense>
    );
  }

  // Paywall voluntário
  if (isAuthenticated && session && voluntaryPaywallOpen) {
    return (
      <Suspense fallback={<ViewSkeleton />}>
        <PaywallPixScreen
          accessToken={session.access_token}
          userEmail={session.user.email || ''}
          subscription={accessEval.subscription}
          expectedPriceBrl={accessEval.expectedPriceBrl}
          collectorName={accessEval.collectorName}
          adminMpConnected={accessEval.adminMpConnected}
          canReturnToTrial={accessEval.hasAccess}
          onReturnToTrial={() => setVoluntaryPaywallOpen(false)}
          onPaymentConfirmed={() => {
            setVoluntaryPaywallOpen(false);
            void refreshAccessEvaluation(session.user.id, session.user.email);
          }}
          onSignOut={handleSignOut}
        />
      </Suspense>
    );
  }

  // Prévia interativa do Link Público
  if (effectiveActiveTab === 'link-publico') {
    return (
      <Suspense fallback={<ViewSkeleton />}>
        <LinkPublicoBooking
          slug={profile.slug}
          onBackToDashboard={() => setActiveTab('agenda')}
        />
      </Suspense>
    );
  }

  const navItems: Array<{ id: TabKey; label: string; icon: typeof CalendarDays }> = [
    { id: 'agenda', label: 'Agenda', icon: CalendarDays },
    { id: 'disponibilidade', label: 'Horários', icon: Clock },
    { id: 'servicos', label: 'Serviços', icon: Scissors },
    { id: 'clientes', label: 'Clientes', icon: Users },
    { id: 'relatorios', label: 'Relatórios', icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col relative">
      {/* Fundo atmosférico de barbearia (cadeiras + iluminação quente) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <img
          src="/images/barber-chair-bg.jpg"
          alt=""
          className="h-full w-full object-cover opacity-50 scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/60 via-zinc-950/40 to-zinc-950/75" />
      </div>

      {/* Banners Superiores */}
      <div className="relative z-10">
      {!isAuthenticated ? (
        <DemoModeBanner
          onOpenAuth={() => {
            setAuthPromptMessage(null);
            setAuthModalOpen(true);
          }}
        />
      ) : userIsAdmin ? null : accessEval.status === 'trial' ? (
        <TrialCountdownBanner
          remainingLabel={accessEval.trialRemainingLabel}
          onOpenPaywall={() => setVoluntaryPaywallOpen(true)}
        />
      ) : accessEval.status === 'active' && isExpiringSoon ? (
        <SubscriptionCountdownBanner
          remainingLabel={accessEval.trialRemainingLabel}
          expiresAt={accessEval.subscription?.subscription_expires_at || null}
          onRenewEarly={() => setVoluntaryPaywallOpen(true)}
        />
      ) : null}
      </div>

      <div className="flex-1 flex flex-col md:flex-row relative z-10">
        {/* Sidebar Desktop */}
        <aside className="hidden md:flex md:w-64 md:flex-col border-r border-zinc-800/80 bg-zinc-950/60 backdrop-blur-xl p-4 justify-between shrink-0">
          <div className="space-y-6">
            <div className="flex items-center gap-2.5 px-2">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                <Scissors className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-zinc-100 truncate">
                  {profile.barbershop_name}
                </p>
                <p className="text-[11px] text-zinc-500 truncate">
                  {isAuthenticated ? `/agendar/${profile.slug}` : 'Demonstração Grátis'}
                </p>
              </div>
            </div>

            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = effectiveActiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => prefetchTab(item.id)}
                    onFocus={() => prefetchTab(item.id)}
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </button>
                );
              })}

              <button
                type="button"
                onMouseEnter={() => prefetchTab('link-publico')}
                onFocus={() => prefetchTab('link-publico')}
                onClick={() => setActiveTab('link-publico')}
                className="w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold text-zinc-400 hover:text-amber-300 hover:bg-zinc-900 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <ExternalLink className="w-4 h-4" />
                  Link Público
                </span>
                <span className="text-[10px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                  Ver
                </span>
              </button>

              {userIsAdmin && (
                <button
                  type="button"
                  onMouseEnter={() => prefetchTab('admin')}
                  onFocus={() => prefetchTab('admin')}
                  onClick={() => setActiveTab('admin')}
                  className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    effectiveActiveTab === 'admin'
                      ? 'bg-purple-500 text-white'
                      : 'text-purple-300 hover:bg-purple-500/10'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4" />
                  {userIsMaster ? 'Painel Master' : 'Painel Admin'}
                </button>
              )}
            </nav>
          </div>

          <div className="space-y-2.5 pt-4 border-t border-zinc-800">
            <AppointmentNotificationBell
              appointments={appointments}
              barberId={session?.user.id}
              accessToken={session?.access_token}
              onGoToAgenda={() => setActiveTab('agenda')}
            />

            <InstallAppButton />

            {isAuthenticated ? (
              <>
                {!userIsAdmin && (
                  <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-400">Assinatura</span>
                      <span
                        className={`font-semibold ${
                          accessEval.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {accessEval.status === 'active'
                          ? `Ativo (${accessEval.trialRemainingLabel || '30d'})`
                          : `Teste (${accessEval.trialRemainingLabel || 'Ativo'})`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setVoluntaryPaywallOpen(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      {accessEval.status === 'active' ? 'Pagar / Renovar' : 'Assinar Pix'}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-zinc-400 hover:text-red-300 hover:bg-zinc-900 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Sair ({profile.email.split('@')[0]})
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthPromptMessage(null);
                  setAuthModalOpen(true);
                }}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold py-2.5 text-xs transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Criar Conta / Entrar
              </button>
            )}
          </div>
        </aside>

        {/* Header Mobile */}
        <header className="md:hidden flex items-center justify-between px-4 py-3 border-b border-zinc-800 bg-zinc-950/65 sticky top-0 z-30 backdrop-blur-xl">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Scissors className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-zinc-100 leading-tight truncate">
                {profile.barbershop_name}
              </p>
              <p className="text-[10px] text-zinc-400">
                {isAuthenticated ? 'Painel Barbearia' : 'Modo Demonstração'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <InstallAppButton compact />

            <AppointmentNotificationBell
              compact
              appointments={appointments}
              barberId={session?.user.id}
              accessToken={session?.access_token}
              onGoToAgenda={() => setActiveTab('agenda')}
            />

            {userIsAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                  effectiveActiveTab === 'admin'
                    ? 'bg-purple-500 text-white'
                    : 'bg-purple-500/15 text-purple-300'
                }`}
              >
                {userIsMaster ? 'Master' : 'Admin'}
              </button>
            )}
            {isAuthenticated ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-300 cursor-pointer"
              >
                Sair
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-lg bg-amber-500 text-zinc-950 font-bold px-3 py-1.5 text-[11px] cursor-pointer"
              >
                Entrar
              </button>
            )}
          </div>
        </header>

        {/* Conteúdo Principal */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 md:pb-8 max-w-6xl w-full mx-auto">
          {isAuthenticated && accessEval.isSuspendedAdmin && (
            <div className="mb-4 rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Seu acesso de <strong>Parceiro / Admin</strong> está temporariamente suspenso pelo
                Master. Os barbeiros ativos da sua carteira continuam funcionando normalmente.
              </span>
            </div>
          )}

          {appError && (
            <div className="mb-4 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
              {appError}
            </div>
          )}

          {/* Banner para ativar notificações na barra do celular */}
          {isAuthenticated && (
            <EnableNotificationBarBanner
              barberId={session?.user.id}
              appointments={appointments}
            />
          )}

          {/* Notificação para o barbeiro sempre que houver agendamentos no painel */}
          <AppointmentToastBanner
            appointments={appointments}
            latestRealtimeAppointment={latestRealtimeAppointment}
            onDismissRealtime={() => setLatestRealtimeAppointment(null)}
            onGoToAgenda={() => setActiveTab('agenda')}
          />

          <Suspense fallback={<ViewSkeleton />}>
            {effectiveActiveTab === 'agenda' && (
              <AgendaView
                profile={profile}
                appointments={appointments}
                services={services}
                clients={clients}
                workingHours={workingHours}
                requireAuthAction={requireAuthAction}
                onCreateAppointment={handleCreateAppointment}
                onUpdateStatus={handleUpdateAppointmentStatus}
                onDeleteAppointment={handleDeleteAppointment}
                onOpenWhatsApp={(apt) => setWhatsAppTarget(apt)}
                onPreviewPublicLink={() => setActiveTab('link-publico')}
              />
            )}

            {effectiveActiveTab === 'disponibilidade' && (
              <DisponibilidadeView
                key={`${profile.id}-${profile.default_slot_minutes}-${workingHours.length}`}
                profile={profile}
                workingHours={workingHours}
                requireAuthAction={requireAuthAction}
                onSave={handleSaveWorkingHours}
              />
            )}

            {effectiveActiveTab === 'servicos' && (
              <ServicosView
                services={services}
                requireAuthAction={requireAuthAction}
                onCreateService={handleCreateService}
                onUpdateService={handleUpdateService}
                onDeleteService={handleDeleteService}
              />
            )}

            {effectiveActiveTab === 'clientes' && (
              <ClientesView
                clients={clients}
                appointments={appointments}
                requireAuthAction={requireAuthAction}
                onCreateClient={handleCreateClient}
                onUpdateClient={handleUpdateClient}
                onDeleteClient={handleDeleteClient}
              />
            )}

            {effectiveActiveTab === 'relatorios' && (
              <RelatoriosView appointments={appointments} services={services} />
            )}

            {effectiveActiveTab === 'admin' && isAuthenticated && session && (
              roleLoading && !userIsAdmin && !userIsMaster ? (
                <ViewSkeleton />
              ) : userIsAdmin || userIsMaster ? (
                <AdminView
                  accessToken={session.access_token}
                  userEmail={session.user.email}
                  initialRole={userIsMaster ? 'master' : 'admin'}
                />
              ) : null
            )}
          </Suspense>
        </main>
      </div>

      {/* Barra Inferior Mobile */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-zinc-950/95 border-t border-zinc-800 backdrop-blur-md grid grid-cols-5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = effectiveActiveTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onTouchStart={() => prefetchTab(item.id)}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center py-2.5 gap-1 text-[10px] font-medium cursor-pointer ${
                active ? 'text-amber-400' : 'text-zinc-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modais */}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthEmailScreen
            isOpen={authModalOpen}
            promptMessage={authPromptMessage}
            onClose={() => {
              setAuthModalOpen(false);
              setAuthPromptMessage(null);
            }}
            onAuthenticated={() => {
              setAuthModalOpen(false);
              setAuthPromptMessage(null);
            }}
          />
        </Suspense>
      )}

      {whatsAppTarget && (
        <Suspense fallback={null}>
          <WhatsAppConfirmModal
            key={whatsAppTarget.id}
            appointment={whatsAppTarget}
            barbershopName={profile.barbershop_name}
            onClose={() => setWhatsAppTarget(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/agendar/:slug" element={<PublicBookingRoute />} />
        <Route path="*" element={<DashboardApp />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
