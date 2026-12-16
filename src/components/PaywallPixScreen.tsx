import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  Scissors,
  ShieldCheck,
} from 'lucide-react';
import {
  ACCESS_PRICE_BRL,
  checkMercadoPagoPix,
  createMercadoPagoPix,
} from '../services/subscriptionService';
import type { UserSubscription } from '../types/database';

interface PaywallPixScreenProps {
  accessToken: string;
  userEmail: string;
  subscription: UserSubscription | null;
  expectedPriceBrl?: number;
  collectorName?: string;
  adminMpConnected?: boolean;
  canReturnToTrial?: boolean;
  onReturnToTrial?: () => void;
  onPaymentConfirmed: () => void;
  onSignOut: () => void;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const PaywallPixScreen: React.FC<PaywallPixScreenProps> = ({
  accessToken,
  userEmail,
  subscription,
  expectedPriceBrl,
  collectorName,
  adminMpConnected = true,
  canReturnToTrial = false,
  onReturnToTrial,
  onPaymentConfirmed,
  onSignOut,
}) => {
  const canReusePendingQr = Boolean(
    subscription && subscription.status !== 'active' && subscription.mp_qr_code
  );
  const [paymentId, setPaymentId] = useState<string>(
    canReusePendingQr ? subscription?.mp_payment_id || '' : ''
  );
  const [qrCode, setQrCode] = useState<string>(
    canReusePendingQr ? subscription?.mp_qr_code || '' : ''
  );
  const [qrCodeBase64, setQrCodeBase64] = useState<string>(
    canReusePendingQr ? subscription?.mp_qr_code_base64 || '' : ''
  );
  const [displayPrice, setDisplayPrice] = useState<number>(
    expectedPriceBrl || ACCESS_PRICE_BRL
  );
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleGeneratePix = useCallback(async () => {
    setCreating(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await createMercadoPagoPix(accessToken);
      if (res.alreadyActive) {
        onPaymentConfirmed();
        return;
      }
      if (res.amount) {
        setDisplayPrice(res.amount);
      }
      setPaymentId(res.paymentId || '');
      setQrCode(res.qrCode || '');
      setQrCodeBase64(res.qrCodeBase64 || '');
      setStatusMessage(
        'Pix gerado! Escaneie o QR Code ou use o Pix Copia e Cola no seu banco.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar Pix.');
    } finally {
      setCreating(false);
    }
  }, [accessToken, onPaymentConfirmed]);

  const fallbackPaymentId = subscription?.mp_payment_id || '';

  const handleCheckPayment = useCallback(
    async (silent = false) => {
      const targetPaymentId = paymentId || fallbackPaymentId;
      if (!targetPaymentId) return;
      if (!silent) {
        setChecking(true);
        setError(null);
      }
      try {
        const res = await checkMercadoPagoPix(accessToken, targetPaymentId);
        if (res.paid) {
          onPaymentConfirmed();
        } else if (!silent) {
          setStatusMessage(
            'Pagamento ainda pendente no Mercado Pago. Aguarde alguns segundos após pagar e tente verificar novamente.'
          );
        }
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Erro ao consultar pagamento.'
          );
        }
      } finally {
        if (!silent) setChecking(false);
      }
    },
    [accessToken, paymentId, fallbackPaymentId, onPaymentConfirmed]
  );

  // Polling automático enquanto o QR Code está exibido
  useEffect(() => {
    if (!qrCode || !paymentId) return;
    const interval = window.setInterval(() => {
      handleCheckPayment(true);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [qrCode, paymentId, handleCheckPayment]);

  const handleCopyCode = async () => {
    if (!qrCode) return;
    try {
      await navigator.clipboard.writeText(qrCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione e copie o código.');
    }
  };

  return (
    <div className="min-h-screen w-full bg-zinc-950 flex flex-col justify-center px-4 py-6">
      <div className="mx-auto w-full max-w-md space-y-4">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <Scissors className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold text-zinc-100">
                BarberPro SaaS
              </p>
              <p className="truncate text-[11px] text-zinc-400">
                {userEmail}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs font-bold text-zinc-300 hover:text-red-400 transition cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair
          </button>
        </div>

        {/* Card Principal */}
        <div className="rounded-3xl bg-zinc-900 border border-zinc-800 p-5 space-y-4 shadow-2xl">
          <div className="text-center space-y-2">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-extrabold tracking-tight text-zinc-100">
              Libere seu acesso via Pix
            </h1>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {canReturnToTrial
                ? 'Ative ou renove seu ciclo mensal de 30 dias agora e continue usando sem interrupções.'
                : 'Seu período de teste gratuito encerrou (ou seu ciclo de 30 dias expirou). Faça o pagamento via Pix pelo Mercado Pago para liberar o sistema imediatamente.'}
            </p>
          </div>

          {/* Preço */}
          <div className="rounded-2xl bg-gradient-to-r from-amber-500/10 to-emerald-500/10 border border-emerald-500/25 p-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Pagamento via Pix • Mercado Pago
              </p>
              <p className="text-xs text-zinc-300">
                Ciclo de 30 dias • Liberação automática
              </p>
              {collectorName && (
                <p className="text-[10px] text-zinc-400 mt-0.5">
                  Recebedor: {collectorName}
                </p>
              )}
            </div>
            <p className="text-xl font-black tabular-nums text-zinc-100">
              {formatBRL(displayPrice)}
            </p>
          </div>

          {!adminMpConnected && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                O consultor/parceiro responsável pela sua conta ainda não conectou a conta
                Mercado Pago para recebimentos. Solicite ao seu consultor a ativação do
                recebimento no Painel Admin.
              </span>
            </div>
          )}

          {!qrCode ? (
            <button
              type="button"
              disabled={creating || !adminMpConnected}
              onClick={handleGeneratePix}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 hover:bg-emerald-400 py-3.5 text-xs font-bold text-zinc-950 shadow-lg shadow-emerald-500/15 transition disabled:opacity-50 cursor-pointer"
            >
              {creating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Gerando Pix no Mercado Pago...</span>
                </>
              ) : (
                <>
                  <QrCode className="h-4 w-4" />
                  <span>Gerar Pix de {formatBRL(displayPrice)}</span>
                </>
              )}
            </button>
          ) : (
            <div className="space-y-3.5">
              {qrCodeBase64 && (
                <div className="flex flex-col items-center gap-2">
                  <div className="rounded-3xl bg-white p-3 shadow-md">
                    <img
                      src={`data:image/png;base64,${qrCodeBase64}`}
                      alt="QR Code Pix Mercado Pago"
                      className="h-48 w-48 object-contain"
                    />
                  </div>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-400">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Aguardando confirmação automática do pagamento...
                  </span>
                </div>
              )}

              {/* Copia e Cola */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Pix Copia e Cola
                </label>
                <div className="rounded-2xl bg-zinc-950 border border-zinc-800 p-2.5 text-[11px] font-mono text-zinc-300 break-all max-h-20 overflow-y-auto">
                  {qrCode}
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-800 hover:bg-zinc-700 py-2.5 text-xs font-bold text-amber-400 transition cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-400" />
                      <span className="text-emerald-400">Código Pix Copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      <span>Copiar Código Pix</span>
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => handleCheckPayment(false)}
                  className="flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 py-3 text-xs font-bold text-zinc-950 transition disabled:opacity-60 cursor-pointer"
                >
                  {checking ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>Já paguei • Verificar</span>
                </button>

                <button
                  type="button"
                  disabled={creating}
                  onClick={handleGeneratePix}
                  className="flex items-center justify-center gap-1.5 rounded-2xl bg-zinc-800 hover:bg-zinc-700 py-3 text-xs font-bold text-zinc-200 transition cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Gerar novo QR</span>
                </button>
              </div>
            </div>
          )}

          {statusMessage && (
            <p className="rounded-2xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-200 leading-relaxed">
              {statusMessage}
            </p>
          )}

          {error && (
            <p className="rounded-2xl bg-red-500/15 border border-red-500/25 px-3 py-2.5 text-xs text-red-300 leading-relaxed break-words">
              {error}
            </p>
          )}

          {canReturnToTrial && onReturnToTrial && (
            <button
              type="button"
              onClick={onReturnToTrial}
              className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-zinc-800 hover:bg-zinc-700 py-2.5 text-xs font-semibold text-zinc-200 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar ao painel da barbearia
            </button>
          )}
        </div>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-zinc-500">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          <span>Processado com segurança via Mercado Pago</span>
        </div>
      </div>
    </div>
  );
};
