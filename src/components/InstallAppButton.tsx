import { useEffect, useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

function checkIsIos(): boolean {
  if (typeof window === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

export function InstallAppButton({ compact = false }: { compact?: boolean }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(() => checkIsStandalone());
  const [isIos] = useState(() => checkIsIos());
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (isStandalone) return null;

  // Só exibe se o navegador suportar install prompt OU for iOS Safari
  if (!deferredPrompt && !isIos) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
      return;
    }
    if (isIos) {
      setIosGuideOpen(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstall}
        className={
          compact
            ? 'inline-flex items-center gap-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 px-2 py-1 text-[11px] font-semibold cursor-pointer'
            : 'w-full inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-amber-500/30 text-amber-300 py-2 text-xs font-semibold transition-colors cursor-pointer'
        }
      >
        {compact ? <Download className="w-3 h-3" /> : <Smartphone className="w-3.5 h-3.5" />}
        <span>{compact ? 'App' : 'Instalar na Tela Inicial'}</span>
      </button>

      {iosGuideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="max-w-sm w-full rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-amber-400" />
                <h3 className="text-sm font-bold text-zinc-100">
                  Instalar no iPhone / iPad
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs text-zinc-300 leading-relaxed">
              <li className="flex items-start gap-2">
                <span className="font-bold text-amber-400">1.</span>
                <span>
                  Toque no botão <strong className="text-zinc-100 inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 text-sky-400" /> Compartilhar</strong> na barra inferior do Safari.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-amber-400">2.</span>
                <span>
                  Role e toque em <strong className="text-zinc-100">&quot;Adicionar à Tela de Início&quot;</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-amber-400">3.</span>
                <span>Toque em <strong className="text-zinc-100">Adicionar</strong> para abrir como aplicativo.</span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setIosGuideOpen(false)}
              className="w-full rounded-xl bg-amber-500 text-zinc-950 font-bold py-2 text-xs cursor-pointer"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}
