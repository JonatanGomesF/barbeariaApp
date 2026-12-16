import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Scissors,
  Store,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

type AuthMode = 'login' | 'signup' | 'recovery';

interface AuthEmailScreenProps {
  isOpen: boolean;
  initialMode?: AuthMode;
  promptMessage?: string | null;
  onClose: () => void;
  onAuthenticated: () => void;
}

const REF_STORAGE_KEY = 'barberpro_referral_code';

function captureReferralCodeFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const ref = (params.get('ref') || '').trim().toUpperCase();
    if (ref) {
      localStorage.setItem(REF_STORAGE_KEY, ref);
      return ref;
    }
    return (localStorage.getItem(REF_STORAGE_KEY) || '').trim().toUpperCase();
  } catch {
    return '';
  }
}

export function AuthEmailScreen({
  isOpen,
  initialMode = 'signup',
  promptMessage,
  onClose,
  onAuthenticated,
}: AuthEmailScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [barbershopName, setBarbershopName] = useState('');
  const [phone, setPhone] = useState('');
  const [referralCode] = useState(() => captureReferralCodeFromUrl());
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!isSupabaseConfigured) {
      setError(
        'Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no arquivo .env para ativar autenticação e banco real.'
      );
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) throw signInErr;
        onAuthenticated();
      } else if (mode === 'signup') {
        if (!barbershopName.trim()) {
          throw new Error('Informe o nome da sua barbearia.');
        }
        if (password.length < 6) {
          throw new Error('A senha deve ter no mínimo 6 caracteres.');
        }

        const cleanEmail = email.trim().toLowerCase();

        // Tenta criar o usuário já confirmado via /api/signup (sem confirmação de e-mail)
        const apiRes = await fetch('/api/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password,
            barbershopName: barbershopName.trim(),
            phone: phone.trim(),
            referralCode: referralCode || undefined,
          }),
        });

        if (apiRes.status === 404) {
          // Fallback caso rode apenas Vite puro localmente sem funções /api/*
          const { data, error: signUpErr } = await supabase.auth.signUp({
            email: cleanEmail,
            password,
            options: {
              data: {
                barbershop_name: barbershopName.trim(),
                phone: phone.trim(),
              },
            },
          });
          if (signUpErr) throw signUpErr;
          if (!data.session) {
            throw new Error(
              'Cadastro realizado, mas o Supabase exigiu confirmação de e-mail no ambiente local. Use o deploy da Vercel ou desative "Confirm email" no Supabase.'
            );
          }
          onAuthenticated();
          return;
        }

        const apiPayload = (await apiRes.json().catch(() => ({}))) as { error?: string };
        if (!apiRes.ok) {
          throw new Error(apiPayload.error || 'Erro ao criar conta.');
        }

        // Login imediato após cadastro já confirmado
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInErr) throw signInErr;
        onAuthenticated();
      } else {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });
        if (resetErr) throw resetErr;
        setSuccessMsg('Enviamos um link de recuperação de senha para o seu e-mail.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao autenticar.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden my-8">
        <div className="bg-gradient-to-br from-zinc-900 via-zinc-900 to-amber-500/10 px-6 pt-6 pb-5 border-b border-zinc-800">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                <Scissors className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-zinc-100">BarberPro SaaS</h2>
                <p className="text-xs text-zinc-400">
                  {mode === 'signup'
                    ? 'Comece seu teste grátis agora'
                    : mode === 'login'
                      ? 'Acesse o painel da sua barbearia'
                      : 'Recuperar acesso'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar grátis
            </button>
          </div>

          {mode === 'signup' && referralCode && (
            <div className="mt-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-[11px] text-emerald-300">
              Convite de parceiro vinculado: <strong>{referralCode}</strong>
            </div>
          )}

          {promptMessage && (
            <div className="mt-4 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200">
              {promptMessage}
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-zinc-950 p-1 border border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
                setSuccessMsg(null);
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'signup'
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Criar Conta Grátis
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setSuccessMsg(null);
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Já tenho conta
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {mode === 'signup' && (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Nome da Barbearia
                </label>
                <div className="relative">
                  <Store className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={barbershopName}
                    onChange={(e) => setBarbershopName(e.target.value)}
                    placeholder="Ex: Barbearia Dom Navalha"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  WhatsApp da Barbearia
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">E-mail</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="seu@email.com"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-9 pr-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {mode !== 'recovery' && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-zinc-300">Senha</label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('recovery');
                      setError(null);
                      setSuccessMsg(null);
                    }}
                    className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Esqueci minha senha
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-9 pr-10 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-300 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold py-2.5 text-sm transition-colors cursor-pointer"
          >
            {loading
              ? 'Processando...'
              : mode === 'signup'
                ? 'Criar Conta e Iniciar Teste Grátis'
                : mode === 'login'
                  ? 'Entrar na Minha Barbearia'
                  : 'Enviar E-mail de Recuperação'}
          </button>

          {mode === 'recovery' && (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 py-1 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Voltar para Login
            </button>
          )}

          <div className="pt-2 border-t border-zinc-800 text-center">
            <button
              type="button"
              onClick={onClose}
              className="text-xs text-zinc-400 hover:text-zinc-200 underline underline-offset-4 cursor-pointer"
            >
              Voltar à visualização grátis (Modo Demonstração)
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
