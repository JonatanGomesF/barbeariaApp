import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  CalendarDays,
  CheckCircle2,
  Clock,
  Gift,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export interface AdminUserRecord {
  user_id: string;
  email: string;
  display_name: string;
  created_at: string;
  is_admin: boolean;
  status: 'active' | 'trial' | 'expired';
  trial_ends_at: string | null;
  paid_at: string | null;
  subscription_expires_at?: string | null;
  amount_paid: number | null;
}

export interface AdminLiveAppointment {
  id: string;
  barber_id: string;
  barber_email: string;
  barbershop_name: string;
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

interface AdminViewProps {
  accessToken: string;
}

function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR');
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

export const AdminView: React.FC<AdminViewProps> = ({ accessToken }) => {
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [trialDays, setTrialDays] = useState('3');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRecord | null>(null);

  // Estado "Acompanhar ao Vivo"
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveAppointments, setLiveAppointments] = useState<AdminLiveAppointment[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveSearch, setLiveSearch] = useState('');
  const [newArrivalIds, setNewArrivalIds] = useState<string[]>([]);
  const knownIdsRef = useRef<Set<string> | null>(null);

  const fetchLiveAppointments = useCallback(async () => {
    const res = await fetch('/api/admin-subscriptions?live=1', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const data = (await res.json().catch(() => ({}))) as {
      appointments?: AdminLiveAppointment[];
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || `Erro ao acompanhar agendamentos (${res.status}).`);
    }
    return data.appointments || [];
  }, [accessToken]);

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
            setNewArrivalIds((prev) => [
              ...newlyAdded.map((a) => a.id),
              ...prev,
            ].slice(0, 30));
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

    // Atualiza automaticamente a cada 4 segundos enquanto estiver no modo Ao Vivo
    const timer = window.setInterval(() => {
      void refreshLive(true);
    }, 4000);

    // Gatilho instantâneo via Supabase Realtime sempre que qualquer barbearia receber agendamento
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

  const filteredLiveAppointments = useMemo(() => {
    const q = liveSearch.trim().toLowerCase();
    if (!q) return liveAppointments;
    return liveAppointments.filter(
      (a) =>
        a.barber_email.toLowerCase().includes(q) ||
        a.barbershop_name.toLowerCase().includes(q) ||
        a.client_name.toLowerCase().includes(q) ||
        a.service_name.toLowerCase().includes(q)
    );
  }, [liveAppointments, liveSearch]);

  const fetchUsers = useCallback(async () => {
    const res = await fetch('/api/admin-subscriptions', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const data = (await res.json().catch(() => ({}))) as {
      users?: AdminUserRecord[];
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || `Erro ao carregar usuários (${res.status}).`);
    }
    return data.users || [];
  }, [accessToken]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchUsers();
      setNowMs(Date.now());
      setUsers(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao consultar painel admin.'
      );
    } finally {
      setLoading(false);
    }
  }, [fetchUsers]);

  useEffect(() => {
    let active = true;
    fetchUsers()
      .then((list) => {
        if (active) {
          setNowMs(Date.now());
          setUsers(list);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Erro ao consultar painel admin.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchUsers]);

  const runAction = async (
    action: 'grant_trial' | 'activate' | 'revoke' | 'delete',
    email: string,
    days = 3
  ) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Informe o e-mail cadastrado do usuário.');
      return;
    }
    setBusyKey(`${action}:${cleanEmail}`);
    setError(null);
    setFeedback(null);

    try {
      const res = await fetch('/api/admin-subscriptions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ action, email: cleanEmail, days }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao atualizar acesso.');
      }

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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar ação.');
    } finally {
      setBusyKey(null);
    }
  };

  const stats = useMemo(() => {
    const nonAdmin = users.filter((u) => !u.is_admin);
    const active = nonAdmin.filter(
      (u) =>
        u.status === 'active' &&
        (!u.subscription_expires_at ||
          Date.parse(u.subscription_expires_at) > nowMs)
    ).length;
    const trial = nonAdmin.filter(
      (u) =>
        u.status === 'trial' &&
        u.trial_ends_at &&
        Date.parse(u.trial_ends_at) > nowMs
    ).length;
    const expired = Math.max(0, nonAdmin.length - active - trial);
    return { total: nonAdmin.length, active, trial, expired };
  }, [users, nowMs]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.display_name.toLowerCase().includes(q)
    );
  }, [users, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Shield className="h-5 w-5 text-amber-400 shrink-0" />
            <h1 className="text-xl font-extrabold tracking-tight text-zinc-100 truncate">
              Painel Admin
            </h1>
          </div>
          <p className="text-xs text-zinc-400">
            Libere testes gratuitos por e-mail cadastrado e gerencie assinaturas de 30 dias
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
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

      {/* FEED AO VIVO DE TODAS AS BARBEARIAS */}
      {liveOpen && (
        <section className="rounded-2xl bg-zinc-900 border border-emerald-500/35 p-4 space-y-3 shadow-xl">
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
                  Feed em tempo real de todos os agendamentos feitos nas barbearias do app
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
                              ? ` (${item.service_price.toLocaleString('pt-BR', {
                                  style: 'currency',
                                  currency: 'BRL',
                                })})`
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

      {/* Resumo */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 text-center">
          <p className="text-[11px] text-zinc-400">Barbearias</p>
          <p className="text-lg font-black tabular-nums text-zinc-100">
            {stats.total}
          </p>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 text-center">
          <p className="text-[11px] text-emerald-400">Pagos</p>
          <p className="text-lg font-black tabular-nums text-emerald-400">
            {stats.active}
          </p>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 text-center">
          <p className="text-[11px] text-amber-400">Em Teste</p>
          <p className="text-lg font-black tabular-nums text-amber-400">
            {stats.trial}
          </p>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 text-center">
          <p className="text-[11px] text-red-400">Bloqueados</p>
          <p className="text-lg font-black tabular-nums text-red-400">
            {stats.expired}
          </p>
        </div>
      </section>

      {/* Liberar Teste Gratuito para E-mail Específico */}
      <section className="rounded-2xl bg-zinc-900 border border-amber-500/25 p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Gift className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-zinc-100">
              Conceder Teste Gratuito
            </h2>
            <p className="text-[11px] text-zinc-400">
              Libera apenas para o e-mail cadastrado informado
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runAction('grant_trial', emailInput, Number(trialDays) || 3);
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

        {feedback && (
          <p className="rounded-xl bg-emerald-500/15 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-400">
            {feedback}
          </p>
        )}

        {error && (
          <p className="rounded-xl bg-red-500/15 border border-red-500/25 px-3 py-2 text-xs text-red-300 break-words">
            {error}
          </p>
        )}
      </section>

      {/* Busca */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtrar usuários por e-mail ou nome da barbearia..."
          className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-10 pr-4 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
        />
      </div>

      {loading && users.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 gap-2 text-zinc-400">
          <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
          <p className="text-xs">Carregando usuários cadastrados...</p>
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-8 text-center space-y-2">
          <Users className="mx-auto h-8 w-8 text-zinc-600" />
          <p className="text-xs text-zinc-400">
            Nenhum usuário encontrado.
          </p>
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
            const effectiveStatus = u.is_admin
              ? 'admin'
              : activeValid
              ? 'active'
              : trialValid
              ? 'trial'
              : 'expired';

            const badge =
              effectiveStatus === 'admin'
                ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                : effectiveStatus === 'active'
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                : effectiveStatus === 'trial'
                ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                : 'bg-red-500/15 text-red-400 border-red-500/30';

            const badgeLabel =
              effectiveStatus === 'admin'
                ? 'Admin'
                : effectiveStatus === 'active'
                ? 'Pago / Ativo'
                : effectiveStatus === 'trial'
                ? 'Em Teste'
                : 'Bloqueado';

            return (
              <div
                key={u.user_id}
                className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-zinc-100">
                      {u.email}
                    </p>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {u.display_name || 'Barbearia'} • Cadastro{' '}
                      {formatDateBR(u.created_at)}
                    </p>
                    {effectiveStatus === 'trial' && u.trial_ends_at && (
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-sky-400">
                        <Clock className="h-3 w-3 shrink-0" />
                        Teste até {formatDateBR(u.trial_ends_at)}
                      </p>
                    )}
                    {effectiveStatus === 'active' && u.paid_at && !u.is_admin && (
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

                    {!u.is_admin && (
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
                    )}
                  </div>
                </div>

                {!u.is_admin && (
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        runAction('grant_trial', u.email, Number(trialDays) || 3)
                      }
                      className="flex items-center justify-center gap-1 rounded-xl bg-amber-500/15 border border-amber-500/30 py-2 text-[11px] font-bold text-amber-400 hover:bg-amber-500/25 transition disabled:opacity-50 cursor-pointer"
                    >
                      <Gift className="h-3 w-3" />
                      Teste {trialDays || 3}d
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('activate', u.email)}
                      className="flex items-center justify-center gap-1 rounded-xl bg-emerald-500/15 border border-emerald-500/30 py-2 text-[11px] font-bold text-emerald-400 hover:bg-emerald-500/25 transition disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Liberar 30d
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('revoke', u.email)}
                      className="flex items-center justify-center gap-1 rounded-xl bg-red-500/15 border border-red-500/30 py-2 text-[11px] font-bold text-red-400 hover:bg-red-500/25 transition disabled:opacity-50 cursor-pointer"
                    >
                      <Ban className="h-3 w-3" />
                      Bloquear
                    </button>
                  </div>
                )}
              </div>
            );
          })}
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
                    Excluir Barbearia do Banco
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
                {deleteTarget.display_name || 'Barbearia'}
              </p>
              <p className="text-zinc-400">{deleteTarget.email}</p>
              <p className="text-red-300/90 pt-1">
                Todos os agendamentos, serviços, clientes, horários e assinatura vinculados serão removidos.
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
                onClick={() => runAction('delete', deleteTarget.email)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white font-bold py-2.5 text-xs cursor-pointer"
              >
                {busyKey === `delete:${deleteTarget.email.toLowerCase()}` ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                Confirmar Exclusão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
