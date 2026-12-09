import { Sparkles, UserPlus } from 'lucide-react';

interface DemoModeBannerProps {
  onOpenAuth: () => void;
}

export function DemoModeBanner({ onOpenAuth }: DemoModeBannerProps) {
  return (
    <div className="bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-zinc-900 border-b border-amber-500/30 px-4 py-2.5">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex items-center gap-2 text-amber-100 text-center sm:text-left">
          <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            <strong className="font-semibold text-amber-300">Modo Demonstração</strong> — Explore
            livremente o sistema. Crie sua conta grátis para gerenciar sua barbearia
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenAuth}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-3.5 py-1.5 text-xs transition-colors shrink-0 cursor-pointer"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Criar Conta / Entrar
        </button>
      </div>
    </div>
  );
}
