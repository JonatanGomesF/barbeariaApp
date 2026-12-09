import { useCallback, useEffect, useState } from 'react';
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
import { AdminView } from './components/AdminView';
import { AgendaView } from './components/AgendaView';
import { AuthEmailScreen } from './components/AuthEmailScreen';
import { ClientesView } from './components/ClientesView';
import { DemoModeBanner } from './components/DemoModeBanner';
import { DisponibilidadeView } from './components/DisponibilidadeView';
import { LinkPublicoBooking } from './components/LinkPublicoBooking';
import { PaywallPixScreen } from './components/PaywallPixScreen';
import { RelatoriosView } from './components/RelatoriosView';
import { ServicosView } from './components/ServicosView';
import { SubscriptionCountdownBanner } from './components/SubscriptionCountdownBanner';
import { TrialCountdownBanner } from './components/TrialCountdownBanner';
import { WhatsAppConfirmModal } from './components/WhatsAppConfirmModal';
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
  saveWorkingHours,
  updateAppointmentStatus,
  updateBarbershopProfile,
  updateClient,
  updateService,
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
} from './services/subscriptionService';
import type {
  Appointment,
  AppointmentStatus,
  Client,
  Profile,
  ScheduleSettings,
  Service,
} from './types/database';

type TabKey =
  | 'agenda'
  | 'disponibilidade'
  | 'servicos'
  | 'clientes'
  | 'relatorios'
  | 'link-publico'
  | 'admin';

const DEFAULT_DEMO_ACCESS: AccessEvaluation = {
  hasAccess: true,
  isAdmin: false,
  status: 'trial',
  trialRemainingLabel: '3d 0h',
  subscription: null,
};

function PublicBookingRoute() {
  const { slug = 'dom-navalha' } = useParams<{ slug: string }>();
  return <LinkPublicoBooking slug={slug} />;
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

  // Avaliação de assinatura seguindo exatamente a lógica de subscriptionService
  const [accessEval, setAccessEval] = useState<AccessEvaluation>(DEFAULT_DEMO_ACCESS);
  const [isExpiringSoon, setIsExpiringSoon] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('agenda');
  const [loadingTenant, setLoadingTenant] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);

  // Modais
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authPromptMessage, setAuthPromptMessage] = useState<string | null>(null);
  const [voluntaryPaywallOpen, setVoluntaryPaywallOpen] = useState(false);
  const [whatsAppTarget, setWhatsAppTarget] = useState<Appointment | null>(null);

  const isAuthenticated = Boolean(session);

  const { requireAuthAction } = useRequireAuth({
    isAuthenticated,
    onRequireAuth: (friendlyMessage) => {
      setAuthPromptMessage(
        friendlyMessage || 'Crie sua conta gratuita para salvar alterações e gerenciar sua barbearia.'
      );
      setAuthModalOpen(true);
    },
  });

  const resetToDemoMode = useCallback(() => {
    setProfile(DEMO_PROFILE);
    setServices(DEMO_SERVICES);
    setWorkingHours(DEMO_SCHEDULE_SETTINGS);
    setClients(DEMO_CLIENTS);
    setAppointments(buildDemoAppointments());
    setAccessEval(DEFAULT_DEMO_ACCESS);
    setIsExpiringSoon(false);
    setActiveTab('agenda');
  }, []);

  const refreshAccessEvaluation = useCallback(async (userId: string, email?: string | null) => {
    const evalResult = await fetchUserAccessStatus(userId, email);
    setAccessEval(evalResult);
    const expIso = evalResult.subscription?.subscription_expires_at;
    if (evalResult.status === 'active' && expIso) {
      const remainingMs = Date.parse(expIso) - Date.now();
      setIsExpiringSoon(Number.isFinite(remainingMs) && remainingMs > 0 && remainingMs <= 5 * 86400_000);
    } else {
      setIsExpiringSoon(false);
    }
    return evalResult;
  }, []);

  const loadAuthenticatedTenant = useCallback(
    async (activeSession: Session) => {
      setLoadingTenant(true);
      setAppError(null);
      try {
        const user = activeSession.user;
        const metadata = user.user_metadata as
          | { barbershop_name?: string; phone?: string }
          | undefined;
        const loadedProfile = await ensureProfileAndSeed(user.id, user.email || '', metadata);

        const [wh, srvs, clis, apts] = await Promise.all([
          getWorkingHours(user.id),
          getServices(user.id),
          getClients(user.id),
          getAppointments(user.id),
          refreshAccessEvaluation(user.id, user.email),
        ]);

        setProfile(loadedProfile);
        setWorkingHours(wh);
        setServices(srvs);
        setClients(clis);
        setAppointments(apts);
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
        loadAuthenticatedTenant(data.session);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        setAuthModalOpen(false);
        setAuthPromptMessage(null);
        loadAuthenticatedTenant(nextSession);
      } else {
        resetToDemoMode();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [loadAuthenticatedTenant, resetToDemoMode]);

  const handleSignOut = async () => {
    if (isSupabaseConfigured) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setVoluntaryPaywallOpen(false);
    resetToDemoMode();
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
    const created = await createAppointment(profile.id, payload);
    setAppointments((prev) => [...prev, created]);
  };

  const handleUpdateAppointmentStatus = async (
    appointmentId: string,
    status: AppointmentStatus
  ) => {
    const updated = await updateAppointmentStatus(profile.id, appointmentId, status);
    setAppointments((prev) => prev.map((a) => (a.id === appointmentId ? updated : a)));
  };

  const handleDeleteAppointment = async (appointmentId: string) => {
    await deleteAppointment(profile.id, appointmentId);
    setAppointments((prev) => prev.filter((a) => a.id !== appointmentId));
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

  const userIsAdmin = isAuthenticated && accessEval.isAdmin;

  if (!authReady || loadingTenant) {
    return (
      <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Scissors className="w-8 h-8 text-amber-400 animate-pulse" />
        <p className="text-sm">Carregando sistema da barbearia...</p>
      </div>
    );
  }

  // Paywall obrigatório quando autenticado, não-admin e sem acesso (trial/ciclo expirado)
  if (isAuthenticated && session && !accessEval.hasAccess) {
    return (
      <PaywallPixScreen
        accessToken={session.access_token}
        userEmail={session.user.email || ''}
        subscription={accessEval.subscription}
        onPaymentConfirmed={() => {
          refreshAccessEvaluation(session.user.id, session.user.email);
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  // Paywall voluntário (durante o período de teste ou renovação antecipada)
  if (isAuthenticated && session && voluntaryPaywallOpen) {
    return (
      <PaywallPixScreen
        accessToken={session.access_token}
        userEmail={session.user.email || ''}
        subscription={accessEval.subscription}
        canReturnToTrial={accessEval.hasAccess}
        onReturnToTrial={() => setVoluntaryPaywallOpen(false)}
        onPaymentConfirmed={() => {
          setVoluntaryPaywallOpen(false);
          refreshAccessEvaluation(session.user.id, session.user.email);
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  // Prévia interativa do Link Público dentro do próprio dashboard
  if (activeTab === 'link-publico') {
    return (
      <LinkPublicoBooking
        slug={profile.slug}
        onBackToDashboard={() => setActiveTab('agenda')}
      />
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
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Banners Superiores */}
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

      <div className="flex-1 flex flex-col md:flex-row">
        {/* Sidebar Desktop */}
        <aside className="hidden md:flex md:w-64 md:flex-col border-r border-zinc-800/80 bg-zinc-950/80 p-4 justify-between shrink-0">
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
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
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
                  onClick={() => setActiveTab('admin')}
                  className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'admin'
                      ? 'bg-purple-500 text-white'
                      : 'text-purple-300 hover:bg-purple-500/10'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4" />
                  Super Admin
                </button>
              )}
            </nav>
          </div>

          <div className="space-y-3 pt-4 border-t border-zinc-800">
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
        <header className="md:hidden flex items-center justify-between px-4 py-3 border-b border-zinc-800 bg-zinc-950/90 sticky top-0 z-30 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <Scissors className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <p className="text-xs font-bold text-zinc-100 leading-tight">
                {profile.barbershop_name}
              </p>
              <p className="text-[10px] text-zinc-400">
                {isAuthenticated ? 'Painel Barbearia' : 'Modo Demonstração'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {userIsAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                  activeTab === 'admin'
                    ? 'bg-purple-500 text-white'
                    : 'bg-purple-500/15 text-purple-300'
                }`}
              >
                Admin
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
          {appError && (
            <div className="mb-4 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
              {appError}
            </div>
          )}

          {activeTab === 'agenda' && (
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

          {activeTab === 'disponibilidade' && (
            <DisponibilidadeView
              key={`${profile.id}-${profile.default_slot_minutes}-${workingHours.length}`}
              profile={profile}
              workingHours={workingHours}
              requireAuthAction={requireAuthAction}
              onSave={handleSaveWorkingHours}
            />
          )}

          {activeTab === 'servicos' && (
            <ServicosView
              services={services}
              requireAuthAction={requireAuthAction}
              onCreateService={handleCreateService}
              onUpdateService={handleUpdateService}
              onDeleteService={handleDeleteService}
            />
          )}

          {activeTab === 'clientes' && (
            <ClientesView
              clients={clients}
              appointments={appointments}
              requireAuthAction={requireAuthAction}
              onCreateClient={handleCreateClient}
              onUpdateClient={handleUpdateClient}
              onDeleteClient={handleDeleteClient}
            />
          )}

          {activeTab === 'relatorios' && (
            <RelatoriosView appointments={appointments} services={services} />
          )}

          {activeTab === 'admin' && userIsAdmin && session && (
            <AdminView accessToken={session.access_token} />
          )}
        </main>
      </div>

      {/* Barra Inferior Mobile */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-zinc-950/95 border-t border-zinc-800 backdrop-blur-md grid grid-cols-5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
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

      <WhatsAppConfirmModal
        key={whatsAppTarget?.id || 'none'}
        appointment={whatsAppTarget}
        barbershopName={profile.barbershop_name}
        onClose={() => setWhatsAppTarget(null)}
      />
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
