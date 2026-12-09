import { Clock, QrCode } from 'lucide-react';

interface TrialCountdownBannerProps {
  remainingLabel: string | null;
  onOpenPaywall: () => void;
}

export function TrialCountdownBanner({
  remainingLabel,
  onOpenPaywall,
}: TrialCountdownBannerProps) {
  return (
    <div className="bg-amber-500/10 border-b border-amber-500/25 px-4 py-2">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex items-center gap-2 text-amber-200">
          <Clock className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Período de teste gratuito:{' '}
            <strong className="text-amber-300">{remainingLabel || 'Ativo'}</strong>{' '}
            restantes. Ative seu plano mensal via Pix.
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenPaywall}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-3 py-1.5 text-xs transition-colors shrink-0 cursor-pointer"
        >
          <QrCode className="w-3.5 h-3.5" />
          Assinar via Pix
        </button>
      </div>
    </div>
  );
}
