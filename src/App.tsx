import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  KeyRound,
  Moon,
  Puzzle,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { resolveApiUrl } from './lib/appRuntime.ts';
import { DownloadAppGate } from './components/DownloadAppGate.tsx';
import { P2PDeskView } from './components/P2PDeskView.tsx';
import { UsersBrandMark } from './components/UsersBrandMark.tsx';
import type { LegalSectionTab } from './components/LegalSupportModal.tsx';
import { APP_FEATURES, type AppFeatureId } from './features/registry.ts';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall.ts';
import { ApiError, escrowApi } from './lib/api.ts';
import { resolvePublicDisplayName } from './lib/nickname.ts';
import {
  readPersistedSessionSync,
  requestPersistentAppStorage,
  restoreSessionFromBackup,
  writePersistedSession,
} from './lib/sessionStorage.ts';
import type {
  BalanceBreakdown,
  CounterpartySummary,
  CurrencyCode,
  EscrowOrder,
  P2POffer,
  PaymentCapabilities,
  UserProfile,
  WithdrawalItem,
} from './types/escrow.ts';

const UniversalEscrowView = lazy(() =>
  import('./components/UniversalEscrowView.tsx').then((m) => ({ default: m.UniversalEscrowView }))
);
const TransfersView = lazy(() =>
  import('./components/TransfersView.tsx').then((m) => ({ default: m.TransfersView }))
);
const VaultsView = lazy(() =>
  import('./components/VaultsView.tsx').then((m) => ({ default: m.VaultsView }))
);
const ArbitrationView = lazy(() =>
  import('./components/ArbitrationView.tsx').then((m) => ({ default: m.ArbitrationView }))
);
const SecurityView = lazy(() =>
  import('./components/SecurityView.tsx').then((m) => ({ default: m.SecurityView }))
);
const SelfServiceHelpView = lazy(() =>
  import('./components/SelfServiceHelpView.tsx').then((m) => ({ default: m.SelfServiceHelpView }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal.tsx').then((m) => ({ default: m.AuthModal }))
);
const LegalSupportModal = lazy(() =>
  import('./components/LegalSupportModal.tsx').then((m) => ({ default: m.LegalSupportModal }))
);

type AppTab = AppFeatureId;
type HelpSubTab = 'selfhelp' | 'disputes' | 'safety';
const PUBLIC_CACHE_KEY = 'ethio-escrow-public-cache-v2';

function readCachedPublicSnapshot(): {
  offers?: P2POffer[];
  paymentConfig?: PaymentCapabilities | null;
} {
  try {
    localStorage.removeItem('ethio-escrow-public-cache-v1');
    const raw = localStorage.getItem(PUBLIC_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as {
      offers?: unknown;
      paymentConfig?: unknown;
    };
    if (!parsed || typeof parsed !== 'object') return {};
    const safeOffers = Array.isArray(parsed.offers)
      ? parsed.offers
          .filter((o): o is P2POffer => Boolean(o && typeof o === 'object' && 'id' in o))
          .map((o) => ({
            ...o,
            paymentMethods: (Array.isArray(o.paymentMethods)
              ? o.paymentMethods
              : ['TELEBIRR']) as P2POffer['paymentMethods'],
          }))
      : undefined;
    const safePaymentConfig =
      parsed.paymentConfig && typeof parsed.paymentConfig === 'object'
        ? { ...(parsed.paymentConfig as PaymentCapabilities), allowSandboxDemo: false }
        : null;
    return {
      offers: safeOffers,
      paymentConfig: safePaymentConfig,
    };
  } catch {
    return {};
  }
}

type ThemeMode = 'light' | 'dark' | 'system';
const THEME_STORAGE_KEY = 'ethio-escrow-theme-v1';
const HIDE_BALANCES_KEY = 'ethio-escrow-hide-balances-v1';

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function readStoredHideBalances(): boolean {
  try {
    return localStorage.getItem(HIDE_BALANCES_KEY) === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const cached = React.useMemo(() => readCachedPublicSnapshot(), []);
  const initialSession = React.useMemo(() => readPersistedSessionSync(), []);

  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    if (typeof window === 'undefined') return 'universal';
    const raw = new URLSearchParams(window.location.search).get('tab');
    const validTabs: AppTab[] = ['universal', 'vaults', 'transfers', 'p2p', 'help'];
    return raw && validTabs.includes(raw as AppTab) ? (raw as AppTab) : 'universal';
  });
  const [helpSubTab, setHelpSubTab] = useState<HelpSubTab>('selfhelp');
  const [walletSubView, setWalletSubView] = useState<{ view: 'receive' | 'send' | 'history'; seq: number }>({
    view: 'receive',
    seq: 0,
  });
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredTheme());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const darkMode = themeMode === 'dark' || (themeMode === 'system' && systemPrefersDark);
  const [hideBalances, setHideBalances] = useState<boolean>(() => readStoredHideBalances());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalInitialTab, setLegalInitialTab] = useState<LegalSectionTab>('privacy');
  const [pcExtModalOpen, setPcExtModalOpen] = useState(false);

  // Persistent session hydrated immediately on boot; never cleared unless user signs out or server returns 401
  const [token, setToken] = useState<string | null>(initialSession.token);
  const [user, setUser] = useState<UserProfile | null>(initialSession.user);
  const [sessionNeedsReauth, setSessionNeedsReauth] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [pendingRecoveryCode, setPendingRecoveryCode] = useState<string | null>(null);
  const [copiedRecoveryCode, setCopiedRecoveryCode] = useState(false);

  const [offers, setOffers] = useState<P2POffer[]>(
    Array.isArray(cached.offers) ? cached.offers : []
  );
  const [counterparties, setCounterparties] = useState<CounterpartySummary[]>([]);
  const [paymentConfig, setPaymentConfig] = useState<PaymentCapabilities | null>(
    cached.paymentConfig ?? null
  );
  const [escrows, setEscrows] = useState<EscrowOrder[]>([]);
  const [arbitrationCases, setArbitrationCases] = useState<EscrowOrder[]>([]);
  const [claimableBalances, setClaimableBalances] = useState<Partial<Record<CurrencyCode, number>>>({});
  const [balanceBreakdown, setBalanceBreakdown] = useState<BalanceBreakdown | null>(null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalItem[]>([]);
  const [loadingPublic, setLoadingPublic] = useState(!cached.offers?.length);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore storage errors
    }
  }, [darkMode, themeMode]);

  const handleToggleHideBalances = useCallback(() => {
    setHideBalances((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(HIDE_BALANCES_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleToggleQuickTheme = useCallback(() => {
    setThemeMode((prev) => {
      const currentlyDark = prev === 'dark' || (prev === 'system' && systemPrefersDark);
      return currentlyDark ? 'light' : 'dark';
    });
  }, [systemPrefersDark]);

  // Request persistent storage & restore session from IndexedDB if Android ever cleared localStorage
  useEffect(() => {
    requestPersistentAppStorage();
    if (!initialSession.token) {
      void restoreSessionFromBackup().then((recovered) => {
        if (recovered.token && recovered.user) {
          setToken((prev) => prev || recovered.token);
          setUser((prev) => prev || recovered.user);
        }
      });
    }
  }, [initialSession.token]);

  useEffect(() => {
    if (!isInstalled || typeof window === 'undefined') return;
    const p = window.location.pathname.toLowerCase();
    if (p === '/privacy') {
      setLegalInitialTab('privacy');
      setLegalModalOpen(true);
    } else if (p === '/terms') {
      setLegalInitialTab('terms');
      setLegalModalOpen(true);
    }
  }, [isInstalled]);

  const offersLenRef = useRef(offers.length);
  const paymentConfigRef = useRef<PaymentCapabilities | null>(paymentConfig);
  const publicFetchInFlightRef = useRef(false);
  const prevOnlineRef = useRef(isOnline);

  useEffect(() => {
    offersLenRef.current = offers.length;
  }, [offers.length]);

  useEffect(() => {
    paymentConfigRef.current = paymentConfig;
  }, [paymentConfig]);

  const loadPublicData = useCallback(async () => {
    if (publicFetchInFlightRef.current) return;
    publicFetchInFlightRef.current = true;
    setLoadingPublic((prev) => prev && offersLenRef.current === 0);
    try {
      const [offersRes, cpRes, payCfg] = await Promise.all([
        escrowApi.getP2POffers(),
        escrowApi.getCounterparties(),
        escrowApi.getPaymentConfig().catch(() => null),
      ]);
      const nextOffers = Array.isArray(offersRes?.offers) ? offersRes.offers : [];
      setOffers(nextOffers);
      setCounterparties(Array.isArray(cpRes?.counterparties) ? cpRes.counterparties : []);
      if (payCfg && typeof payCfg === 'object') setPaymentConfig(payCfg);
      try {
        localStorage.setItem(
          PUBLIC_CACHE_KEY,
          JSON.stringify({
            offers: nextOffers,
            paymentConfig: payCfg || paymentConfigRef.current,
          })
        );
      } catch {
        // Ignore quota errors on low-storage devices
      }
    } catch {
      // Handled gracefully with cached snapshot or empty arrays
    } finally {
      publicFetchInFlightRef.current = false;
      setLoadingPublic(false);
    }
  }, []);

  const loadAuthenticatedData = useCallback(async (authToken: string) => {
    try {
      const [profileRes, escrowsRes, arbRes] = await Promise.all([
        escrowApi.getProfile(authToken),
        escrowApi.getEscrows(authToken),
        escrowApi.getArbitrationCases(authToken),
      ]);
      const activeToken = profileRes.refreshedToken || authToken;
      if (profileRes.refreshedToken) {
        setToken(profileRes.refreshedToken);
      }
      setUser(profileRes.user);
      setSessionNeedsReauth(false);
      writePersistedSession(activeToken, profileRes.user);
      setClaimableBalances(escrowsRes?.claimableBalances || {});
      setBalanceBreakdown(escrowsRes?.balanceBreakdown || profileRes?.balanceBreakdown || null);
      setWithdrawals(Array.isArray(profileRes?.withdrawals) ? profileRes.withdrawals : []);
      setEscrows(Array.isArray(escrowsRes?.escrows) ? escrowsRes.escrows : []);
      setArbitrationCases(Array.isArray(arbRes?.cases) ? arbRes.cases : []);
    } catch (err) {
      // ONLY clear the saved session automatically when the server explicitly confirms the token was revoked
      // (explicit sign-out, password reset, lost-phone move, admin reset) or the account was deleted.
      // Transient offline / timeout / 5xx errors or server key restarts NEVER silently wipe your login!
      if (err instanceof ApiError && err.status === 401) {
        if (err.code === 'TOKEN_REVOKED' || err.code === 'ACCOUNT_NOT_FOUND') {
          writePersistedSession(null, null);
          setToken(null);
          setUser(null);
          setSessionNeedsReauth(false);
          setEscrows([]);
          setArbitrationCases([]);
          setClaimableBalances({});
          setBalanceBreakdown(null);
          setWithdrawals([]);
          if (err.code === 'TOKEN_REVOKED') {
            setSessionNotice({
              tone: 'warning',
              text: 'This phone was signed out because your account was moved to another device (or reset). If this was not you, sign back in and reset your password right away.',
            });
          }
        } else {
          // Keep the user's profile visible and ask gently to confirm password instead of pretending they never signed up.
          setSessionNeedsReauth(true);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (isInstalled) {
      loadPublicData();
      if (token) {
        loadAuthenticatedData(token);
      }
    }
  }, [isInstalled, token, loadPublicData, loadAuthenticatedData]);

  // Persist session synchronously whenever app is backgrounded/closed, and quietly refresh on return
  useEffect(() => {
    if (!isInstalled) return;
    const handleResume = () => {
      if (document.visibilityState === 'hidden' && token && user) {
        writePersistedSession(token, user);
        return;
      }
      if (document.visibilityState === 'visible') {
        loadPublicData();
        if (token) loadAuthenticatedData(token);
      }
    };
    const handlePageHide = () => {
      if (token && user) {
        writePersistedSession(token, user);
      }
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [isInstalled, token, user, loadPublicData, loadAuthenticatedData]);

  // Smoothly refresh once when internet reconnects after being offline
  useEffect(() => {
    const wasOffline = !prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (wasOffline && isOnline && isInstalled) {
      loadPublicData();
      if (token) loadAuthenticatedData(token);
    }
  }, [isOnline, isInstalled, token, loadPublicData, loadAuthenticatedData]);

  // Lightweight visible-only heartbeat so a kicked-out old phone signs itself out automatically within ~20s.
  useEffect(() => {
    if (!isInstalled || !token || !user) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadAuthenticatedData(token);
      }
    }, 20_000);
    return () => window.clearInterval(id);
  }, [isInstalled, token, user, loadAuthenticatedData]);

  const handleAuthenticated = (
    newToken: string,
    newUser: UserProfile,
    newRecoveryCode?: string,
    noticeMessage?: string
  ) => {
    writePersistedSession(newToken, newUser);
    setToken(newToken);
    setUser(newUser);
    setSessionNeedsReauth(false);
    setSessionNotice(noticeMessage ? { tone: 'info', text: noticeMessage } : null);
    if (newRecoveryCode) {
      setPendingRecoveryCode(newRecoveryCode);
      setCopiedRecoveryCode(false);
    }
    loadAuthenticatedData(newToken);
  };

  const handleSignOut = () => {
    const currentTok = token;
    if (currentTok) {
      void escrowApi.logout(currentTok).catch(() => undefined);
    }
    writePersistedSession(null, null);
    setToken(null);
    setUser(null);
    setSessionNeedsReauth(false);
    setPendingRecoveryCode(null);
    setEscrows([]);
    setArbitrationCases([]);
    setClaimableBalances({});
    setBalanceBreakdown(null);
    setWithdrawals([]);
  };

  const handleOrderCreated = (order: EscrowOrder) => {
    setEscrows((prev) => [order, ...(Array.isArray(prev) ? prev : [])]);
    loadPublicData();
    if (token) loadAuthenticatedData(token);
    setActiveTab('vaults');
  };

  const handleEscrowUpdated = (
    updated: EscrowOrder,
    balances?: Partial<Record<CurrencyCode, number>>
  ) => {
    setEscrows((prev) => (Array.isArray(prev) ? prev.map((e) => (e.id === updated.id ? updated : e)) : [updated]));
    if (balances) setClaimableBalances(balances);
    loadPublicData();
    if (token) {
      loadAuthenticatedData(token);
    }
  };

  const handleCaseResolved = (resolved: EscrowOrder) => {
    setEscrows((prev) => prev.map((e) => (e.id === resolved.id ? resolved : e)));
    setArbitrationCases((prev) =>
      prev.map((c) => (c.id === resolved.id ? resolved : c)).filter((c) => c.status === 'DISPUTED')
    );
    loadPublicData();
    if (token) loadAuthenticatedData(token);
  };

  const openLegal = (section: LegalSectionTab) => {
    setLegalInitialTab(section);
    setLegalModalOpen(true);
  };

  const navItems = APP_FEATURES;

  const lazyFallback = (
    <div className="space-y-4">
      <div className="h-24 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
      <div className="h-48 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
    </div>
  );

  if (!isInstalled) {
    return (
      <DownloadAppGate
        appName="Ethio-Escrow"
        shortName="EthioEscrow"
        subtitle="Global escrow protection for money transfers, goods, freelance milestones, domains, vehicles, real estate, and digital assets"
        brandMark={<UsersBrandMark className="h-7 w-7" />}
        isInstallable={isInstallable}
        isIOS={isIOS}
        darkMode={darkMode}
        onToggleDarkMode={handleToggleQuickTheme}
        onInstall={install}
      />
    );
  }

  return (
    <div className="min-h-dvh overflow-x-clip bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 pt-safe backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="px-safe mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6 lg:gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('universal')}
            className="font-display flex shrink-0 items-center gap-2 whitespace-nowrap text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg"
          >
            <UsersBrandMark className="h-7 w-7" />
            <span>Ethio-Escrow</span>
          </button>

          <nav aria-label="Primary navigation" className="hidden min-w-0 items-center gap-3 md:flex lg:gap-6">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`min-h-[40px] shrink-0 whitespace-nowrap border-b-2 text-xs font-medium transition-colors lg:text-sm ${
                    active
                      ? 'border-emerald-700 text-emerald-800 dark:border-emerald-400 dark:text-emerald-300'
                      : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex min-w-0 shrink-0 items-center">
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex min-h-[40px] max-w-[130px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 sm:max-w-[190px] sm:px-4"
            >
              <span className="truncate">{user ? resolvePublicDisplayName(user) : 'Sign In'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Workspace utility strip below header */}
      <div className="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/80 dark:bg-slate-900/40">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 sm:px-6">
          <div className="truncate">
            {user ? (
              <span>
                Hi,{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-200">
                  {resolvePublicDisplayName(user)}
                </strong>{' '}
                · {escrows.length} {escrows.length === 1 ? 'deal' : 'deals'}
                {arbitrationCases.length > 0 ? ` · ${arbitrationCases.length} open problem` : ''}
              </span>
            ) : (
              <span>
                Global Escrow Protection · Money, Goods, Services &amp; Digital Assets
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleQuickTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Emergency Platform Freeze / User Account Freeze Banners */}
      {paymentConfig?.platformFrozen && (
        <div className="border-b border-red-300 bg-red-50 px-4 py-2.5 text-center text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-200">
          <AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />
          <strong>App Paused for Safety:</strong>{' '}
          {paymentConfig.platformFreezeReason ||
            'New trades and cash-outs are paused for a short time.'}
        </div>
      )}
      {user?.isFrozen && (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
          <strong>Your Account Is Paused:</strong>{' '}
          {user.frozenReason || 'Please contact support to unlock your account.'}
        </div>
      )}
      {sessionNeedsReauth && user && (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 dark:border-amber-900/60 dark:bg-amber-950/60">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100">
            <span>
              Your account <strong>{user.identifier}</strong> is still saved. Tap to confirm your password and keep going.
            </span>
            <button
              type="button"
              onClick={() => {
                setSessionNeedsReauth(false);
                writePersistedSession(null, null);
                setToken(null);
                setUser(null);
                setAuthModalOpen(true);
              }}
              className="min-h-[34px] rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              Confirm Password
            </button>
          </div>
        </div>
      )}
      {sessionNotice && (
        <div
          className={`border-b px-4 py-2.5 ${
            sessionNotice.tone === 'warning'
              ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-100'
              : 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-100'
          }`}
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex-1">{sessionNotice.text}</span>
            <div className="flex items-center gap-2">
              {!user && (
                <button
                  type="button"
                  onClick={() => {
                    setSessionNotice(null);
                    setAuthModalOpen(true);
                  }}
                  className="min-h-[34px] rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Sign In
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={() => setSessionNotice(null)}
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-current/20 opacity-80 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingRecoveryCode && (
        <div className="border-b border-emerald-300 bg-emerald-50 px-4 py-3 dark:border-emerald-900/60 dark:bg-emerald-950/60">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-xs text-emerald-950 dark:text-emerald-100">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <div>
                <div className="font-semibold">Save Your Backup Recovery Code (Shown Once)</div>
                <p className="mt-0.5 text-emerald-900/80 dark:text-emerald-200/80">
                  If you ever forget both your email and password or lose your phone, this code unlocks your account immediately.
                </p>
                <div className="mt-1.5 font-mono text-sm font-bold tracking-wider text-emerald-900 dark:text-emerald-200">
                  {pendingRecoveryCode}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(pendingRecoveryCode).then(() => {
                    setCopiedRecoveryCode(true);
                    setTimeout(() => setCopiedRecoveryCode(false), 2500);
                  }).catch(() => undefined);
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                {copiedRecoveryCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedRecoveryCode ? 'Copied' : 'Copy Code'}
              </button>
              <button
                type="button"
                onClick={() => setPendingRecoveryCode(null)}
                aria-label="I saved my recovery code"
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
              >
                <X className="h-3.5 w-3.5" />
                I Saved It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="px-safe mx-auto max-w-7xl px-3 pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] pt-5 sm:px-6 sm:pt-6 md:pb-12">
        {activeTab === 'p2p' && loadingPublic && offers.length === 0 ? (
          lazyFallback
        ) : (
          <Suspense fallback={lazyFallback}>
            {activeTab === 'p2p' && (
              <P2PDeskView
                offers={offers}
                user={user}
                token={token}
                paymentConfig={paymentConfig}
                claimableBalances={claimableBalances}
                balanceBreakdown={balanceBreakdown}
                hideBalances={hideBalances}
                onToggleHideBalances={handleToggleHideBalances}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOrderCreated={handleOrderCreated}
                onOfferCreated={(offer, breakdown, balances) => {
                  setOffers((prev) => [offer, ...prev]);
                  if (balances) setClaimableBalances(balances);
                  if (breakdown) setBalanceBreakdown(breakdown);
                  if (token) loadAuthenticatedData(token);
                }}
                onOffersRefresh={() => {
                  loadPublicData();
                  if (token) loadAuthenticatedData(token);
                }}
                onOpenWalletAction={(view) => {
                  setWalletSubView((prev) => ({ view, seq: prev.seq + 1 }));
                  setActiveTab('transfers');
                }}
              />
            )}
            {activeTab === 'universal' && (
              <UniversalEscrowView
                counterparties={counterparties}
                user={user}
                token={token}
                paymentConfig={paymentConfig}
                claimableBalances={claimableBalances}
                balanceBreakdown={balanceBreakdown}
                hideBalances={hideBalances}
                onToggleHideBalances={handleToggleHideBalances}
                onOpenWalletAction={(view) => {
                  setWalletSubView((prev) => ({ view, seq: prev.seq + 1 }));
                  setActiveTab('transfers');
                }}
                onOpenExchange={() => setActiveTab('p2p')}
                onRequireAuth={() => setAuthModalOpen(true)}
                onEscrowCreated={handleOrderCreated}
              />
            )}
            {activeTab === 'transfers' && (
              <TransfersView
                user={user}
                token={token}
                counterparties={counterparties}
                claimableBalances={claimableBalances}
                balanceBreakdown={balanceBreakdown}
                hideBalances={hideBalances}
                onToggleHideBalances={handleToggleHideBalances}
                paymentConfig={paymentConfig}
                withdrawals={withdrawals}
                initialSubView={walletSubView.view}
                initialSubViewSeq={walletSubView.seq}
                onRequireAuth={() => setAuthModalOpen(true)}
                onBalancesUpdated={(balances, wd) => {
                  setClaimableBalances(balances);
                  if (wd) setWithdrawals((prev) => [wd, ...prev]);
                }}
              />
            )}
            {activeTab === 'vaults' && (
              <VaultsView
                user={user}
                token={token}
                escrows={escrows}
                counterparties={counterparties}
                claimableBalances={claimableBalances}
                withdrawals={withdrawals}
                paymentConfig={paymentConfig}
                onRequireAuth={() => setAuthModalOpen(true)}
                onEscrowUpdated={handleEscrowUpdated}
                onBalanceWithdrawn={(wd, balances) => {
                  setWithdrawals((prev) => [wd, ...prev]);
                  setClaimableBalances(balances);
                }}
              />
            )}
            {activeTab === 'help' && (
              <div className="space-y-5">
                <div className="flex w-full max-w-full flex-wrap gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800 sm:inline-flex sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setHelpSubTab('selfhelp')}
                    className={`min-h-[40px] flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:flex-none sm:px-4 sm:whitespace-nowrap ${
                      helpSubTab === 'selfhelp'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Quick Fix &amp; Help
                  </button>
                  <button
                    type="button"
                    onClick={() => setHelpSubTab('disputes')}
                    className={`min-h-[40px] flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:flex-none sm:px-4 sm:whitespace-nowrap ${
                      helpSubTab === 'disputes'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Paused Trades ({arbitrationCases.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setHelpSubTab('safety')}
                    className={`min-h-[40px] flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:flex-none sm:px-4 sm:whitespace-nowrap ${
                      helpSubTab === 'safety'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Safety Tools
                  </button>
                </div>

                {helpSubTab === 'selfhelp' ? (
                  <SelfServiceHelpView
                    user={user}
                    paymentConfig={paymentConfig}
                    escrows={escrows}
                    disputeCount={arbitrationCases.length}
                    isOnline={isOnline}
                    onOpenAccount={() => setAuthModalOpen(true)}
                    onGoToTab={(tab) => setActiveTab(tab)}
                    onOpenDisputes={() => setHelpSubTab('disputes')}
                    onOpenLegal={(section) => openLegal(section)}
                    onRefreshData={async () => {
                      await loadPublicData();
                      if (token) await loadAuthenticatedData(token);
                    }}
                  />
                ) : helpSubTab === 'disputes' ? (
                  <ArbitrationView
                    user={user}
                    token={token}
                    cases={arbitrationCases}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onCaseResolved={handleCaseResolved}
                  />
                ) : (
                  <SecurityView
                    user={user}
                    token={token}
                    escrows={escrows}
                    paymentConfig={paymentConfig}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onEscrowUpdated={handleEscrowUpdated}
                  />
                )}
              </div>
            )}
          </Suspense>
        )}

        {/* Play Store Legal, Anti-Scam Policy & Account Deletion Footer */}
        <footer className="mt-12 border-t border-slate-200 pt-6 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Ethio-Escrow · Global Escrow &amp; Digital Asset Protection</span>
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => setPcExtModalOpen(true)}
                className="inline-flex items-center gap-1 hover:text-emerald-700 hover:underline dark:hover:text-emerald-400"
              >
                <Puzzle className="h-3.5 w-3.5" />
                PC Extension
              </button>
              <button
                type="button"
                onClick={() => openLegal('privacy')}
                className="hover:text-slate-900 hover:underline dark:hover:text-slate-200"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => openLegal('terms')}
                className="hover:text-slate-900 hover:underline dark:hover:text-slate-200"
              >
                Safety Rules
              </button>
              <button
                type="button"
                onClick={() => openLegal('support')}
                className="hover:text-slate-900 hover:underline dark:hover:text-slate-200"
              >
                Support
              </button>
              <button
                type="button"
                onClick={() => openLegal('delete')}
                className="hover:text-red-700 hover:underline dark:hover:text-red-400"
              >
                Delete Account
              </button>
            </div>
          </div>
        </footer>
      </main>

      {/* Mobile Bottom Tab Bar (5 Roomy Thumb-Zone Tabs) */}
      <nav
        aria-label="Mobile navigation"
        className="px-safe fixed bottom-0 left-0 right-0 z-40 grid min-h-[4rem] grid-cols-5 border-t border-slate-200 bg-white/95 pb-[calc(0.375rem+env(safe-area-inset-bottom,0px))] pt-1.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 md:hidden"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          const Icon = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-medium leading-tight ${
                active
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="max-w-full truncate">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-lg sm:left-4 sm:right-auto md:bottom-4">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>No internet — reconnect to keep trading safely</span>
        </div>
      )}

      <Suspense fallback={null}>
        {authModalOpen && (
          <AuthModal
            isOpen={authModalOpen}
            onClose={() => setAuthModalOpen(false)}
            currentUser={user}
            token={token}
            isInstalledApp={isInstalled}
            isInstallable={isInstallable}
            allowSandboxDemo={Boolean(paymentConfig?.allowSandboxDemo)}
            themeMode={themeMode}
            onChangeThemeMode={setThemeMode}
            onAuthenticated={handleAuthenticated}
            onSignOut={handleSignOut}
            onOpenAccountDeletion={() => openLegal('delete')}
          />
        )}
        {legalModalOpen && (
          <LegalSupportModal
            isOpen={legalModalOpen}
            initialTab={legalInitialTab}
            onClose={() => setLegalModalOpen(false)}
            user={user}
            token={token}
            onRequireAuth={() => setAuthModalOpen(true)}
            onAccountDeleted={handleSignOut}
            inAppFeeRate={paymentConfig?.cryptoSellerFeeRate}
            externalFeeRate={paymentConfig?.externalTransferFeeRate}
          />
        )}
        {pcExtModalOpen && (
          <div
            className="pb-safe pt-safe fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="PC Browser Extension"
          >
            <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Puzzle className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                    Install on PC (Browser Extension)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setPcExtModalOpen(false)}
                  aria-label="Close PC extension modal"
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Install <strong>Ethio-Escrow</strong> as a browser extension in Chrome, Edge, Brave, or Opera on Windows, macOS, or Linux to open your escrow agreements, wallet, and deals in one click or pin them in the side panel.
              </p>
              <a
                href={resolveApiUrl('/api/download/pc-extension')}
                download="ethio-escrow-pc-extension.zip"
                className="mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
              >
                <Download className="h-4 w-4" />
                Download PC Browser Extension (.zip)
              </a>
              <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                <li>Unzip the downloaded folder somewhere permanent.</li>
                <li>
                  Open <span className="font-mono">chrome://extensions</span> (or{' '}
                  <span className="font-mono">edge://extensions</span> /{' '}
                  <span className="font-mono">brave://extensions</span>).
                </li>
                <li>Turn ON <strong>Developer mode</strong> (top right).</li>
                <li>
                  Click <strong>Load unpacked</strong>, select the unzipped folder, and pin{' '}
                  <strong>Ethio-Escrow</strong>.
                </li>
              </ol>
            </div>
          </div>
        )}
      </Suspense>
    </div>
  );
}
