import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Laptop,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react';

interface DownloadAppGateProps {
  appName: string;
  shortName: string;
  subtitle: string;
  isInstallable: boolean;
  isIOS: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onInstall: () => Promise<boolean>;
  brandMark?: React.ReactNode;
}

export const DownloadAppGate: React.FC<DownloadAppGateProps> = ({
  appName,
  shortName,
  subtitle,
  isInstallable,
  isIOS,
  darkMode,
  onToggleDarkMode,
  onInstall,
  brandMark,
}) => {
  const [platformTab, setPlatformTab] = useState<'android' | 'ios' | 'laptop'>(
    isIOS ? 'ios' : 'android'
  );
  const [installing, setInstalling] = useState(false);
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  const handleInstall = async () => {
    setInstallFeedback(null);
    setInstalling(true);
    try {
      const accepted = await onInstall();
      if (accepted) {
        setInstallFeedback(
          `Installing ${shortName} on your device. Open the ${shortName} icon from your phone home screen or laptop menu when ready.`
        );
      } else {
        setInstallFeedback(
          'Install cancelled. Follow the easy steps below to put the app on your device.'
        );
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white/95 pt-safe backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="px-safe mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 truncate font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg">
            {brandMark}
            <span className="truncate">{appName}</span>
          </div>

          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 sm:px-3"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </header>

      <main className="px-safe flex flex-1 items-center justify-center px-3 pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] pt-6 sm:px-6 sm:py-10">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-8">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>App Only · Phone &amp; Laptop</span>
          </div>

          <h1 className="mt-3 font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance] sm:text-2xl">
            Install {shortName} on your phone or laptop
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            {subtitle}. There is <strong>no web version</strong>—to keep your money safe, this app only works after you install and open it on your device.
          </p>

          {installFeedback && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <span>{installFeedback}</span>
            </div>
          )}

          {isInstallable && (
            <button
              type="button"
              disabled={installing}
              onClick={handleInstall}
              className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {installing ? `Installing ${shortName}...` : `Install ${shortName} Now`}
            </button>
          )}

          <div className="mt-6">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Choose your device
            </div>

            <div className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setPlatformTab('android')}
                className={`flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors sm:gap-1.5 sm:px-2 sm:text-xs ${
                  platformTab === 'android'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Smartphone className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                <span className="truncate">Android</span>
              </button>
              <button
                type="button"
                onClick={() => setPlatformTab('ios')}
                className={`flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors sm:gap-1.5 sm:px-2 sm:text-xs ${
                  platformTab === 'ios'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Smartphone className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                <span className="truncate">iPhone</span>
              </button>
              <button
                type="button"
                onClick={() => setPlatformTab('laptop')}
                className={`flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors sm:gap-1.5 sm:px-2 sm:text-xs ${
                  platformTab === 'laptop'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Laptop className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                <span className="truncate">Laptop</span>
              </button>
            </div>

            {platformTab === 'android' && (
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                <li>
                  {isInstallable ? (
                    <>
                      Tap <strong>Install {shortName} Now</strong> above.
                    </>
                  ) : (
                    <>
                      Tap the menu button (<strong>⋮</strong>) in Chrome, then tap <strong>Install app</strong>.
                    </>
                  )}
                </li>
                <li>Wait a few seconds for the icon to appear on your phone.</li>
                <li>
                  Open the <strong>{shortName}</strong> icon from your home screen.
                </li>
              </ol>
            )}

            {platformTab === 'ios' && (
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                <li>
                  Open this page in <strong>Safari</strong> and tap the <strong>Share</strong> button.
                </li>
                <li>
                  Tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                </li>
                <li>
                  Open the <strong>{shortName}</strong> icon from your home screen.
                </li>
              </ol>
            )}

            {platformTab === 'laptop' && (
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                <li>
                  {isInstallable ? (
                    <>
                      Click <strong>Install {shortName} Now</strong> above.
                    </>
                  ) : (
                    <>
                      Click the <strong>Install</strong> button inside your address bar, or open the downloaded desktop app.
                    </>
                  )}
                </li>
                <li>
                  Launch <strong>{shortName}</strong> from your Desktop, Dock, or Start Menu.
                </li>
              </ol>
            )}
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white/80 py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <span>{appName} · Phone &amp; Laptop App Only · No Web Version</span>
        </div>
      </footer>
    </div>
  );
};
