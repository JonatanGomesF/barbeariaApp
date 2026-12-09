import { AlertTriangle, RefreshCw } from 'lucide-react';

interface SubscriptionCountdownBannerProps {
  remainingLabel: string | null;
  expiresAt: string | null;
  onRenewEarly: () => void;
}

export function SubscriptionCountdownBanner({
  remainingLabel,
  expiresAt,
  onRenewEarly,
}: SubscriptionCountdownBannerProps) {
  const formattedDate = expiresAt
    ? new Date(expiresAt).toLocaleDateString('pt-BR')
    : '';

  return (
    <div className="bg-orange-500/15 border-b border-orange-500/30 px-4 py-2">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex items-center gap-2 text-orange-100">
          <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0" />
          <span>
            Sua assinatura Pix vence em{' '}
            <strong className="text-orange-300">{remainingLabel || 'breve'}</strong>
            {formattedDate ? ` (${formattedDate})` : ''}. Renove para manter o acesso ativo.
          </span>
        </div>
        <button
          type="button"
          onClick={onRenewEarly}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-3 py-1.5 text-xs transition-colors shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Renovar via Pix
        </button>
      </div>
    </div>
  );
}
