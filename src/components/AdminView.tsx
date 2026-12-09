import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  Gift,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  Users,
} from 'lucide-react';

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

interface AdminViewProps {
  accessToken: string;
}

function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR');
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
    action: 'grant_trial' | 'activate' | 'revoke',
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
      <div className="flex items-center justify-between gap-2">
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

                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badge}`}
                  >
                    {badgeLabel}
                  </span>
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
    </div>
  );
};
