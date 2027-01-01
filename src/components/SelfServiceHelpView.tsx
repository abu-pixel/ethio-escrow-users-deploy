import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Landmark,
  LifeBuoy,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { escrowApi } from '../lib/api.ts';
import {
  formatReceivingRailsEntries,
  type EscrowOrder,
  type PaymentCapabilities,
  type UserProfile,
} from '../types/escrow.ts';

interface SelfServiceHelpViewProps {
  user: UserProfile | null;
  paymentConfig: PaymentCapabilities | null;
  escrows: EscrowOrder[];
  disputeCount: number;
  isOnline: boolean;
  onOpenAccount: () => void;
  onGoToTab: (tab: 'p2p' | 'vaults' | 'transfers' | 'universal') => void;
  onOpenDisputes: () => void;
  onOpenLegal: (section: 'privacy' | 'terms' | 'support' | 'delete') => void;
  onRefreshData: () => Promise<void>;
}

interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
  keywords: string;
}

const CHECKLIST_ITEMS = [
  { id: 'c1', label: 'I am staying inside Ethio-Escrow chat (not moving to Telegram or WhatsApp).' },
  { id: 'c2', label: 'I only send Birr from my own Telebirr or bank account in my real name.' },
  { id: 'c3', label: 'As a seller, I opened my own bank app and saw the money arrived before releasing.' },
  { id: 'c4', label: 'Before sending crypto out, I scanned or pasted the address and matched the network.' },
] as const;

export const SelfServiceHelpView: React.FC<SelfServiceHelpViewProps> = ({
  user,
  paymentConfig,
  escrows,
  disputeCount,
  isOnline,
  onOpenAccount,
  onGoToTab,
  onOpenDisputes,
  onOpenLegal,
  onRefreshData,
}) => {
  const [query, setQuery] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string>('faq-lost-phone');
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [healthBusy, setHealthBusy] = useState(false);
  const [healthResult, setHealthResult] = useState<{
    checkedAt: string;
    serverOk: boolean;
    latencyMs: number;
    message: string;
  } | null>(null);

  const inAppPct = Number(((paymentConfig?.cryptoSellerFeeRate ?? 0.01) * 100).toFixed(2));
  const outPct = Number(((paymentConfig?.externalTransferFeeRate ?? 0.06) * 100).toFixed(2));

  const faqs: FaqItem[] = useMemo(
    () => [
      {
        id: 'faq-lost-phone',
        category: 'Account',
        question: 'I lost my old phone or bought a new phone — is my money safe?',
        answer:
          'Yes, 100% safe. Your balance and trades live safely on the server, never only on your old phone. Open Sign In or My Account on your new phone, tap "Lost your old phone? Move your account to this device", enter your password, and your old phone signs out immediately while your account moves to your new phone.',
        keywords: 'lost phone new device broken stolen move account sign out login',
      },
      {
        id: 'faq-sent-birr',
        category: 'Deals & Payments',
        question: 'I already sent payment — when are my funds or digital assets released?',
        answer:
          'As soon as you tap "I Paid" and enter your exact bank wire, card, or mobile money (e.g. Telebirr/CBE) reference number, the funds stay locked safely for you. Once the seller confirms arrival in their own bank or wallet app, the escrow releases straight into your balance. If the seller delays, tap "Report Scam / Freeze" inside My Deals so your funds stay protected.',
        keywords: 'paid sent payment wire bank birr telebirr cbe waiting release crypto pending trade',
      },
      {
        id: 'faq-seller-delay',
        category: 'Safety',
        question: 'Someone sent me a screenshot or asked me to move to Telegram/WhatsApp.',
        answer:
          'Never release escrow funds from a screenshot or SMS text alone, and never move a deal off Ethio-Escrow. Real buyers pay directly from their own verified account. Always confirm arrival directly inside your own bank, payment, or mobile money app. If anyone pressures you, tap "Report Scam & Stop Trade" inside My Deals right away.',
        keywords: 'scam fake screenshot sms telegram whatsapp third party pressure release first',
      },
      {
        id: 'faq-fees',
        category: 'Fees & Limits',
        question: 'How much are the fees and are there any transfer limits?',
        answer: `Fees are simple and shown before you tap confirm: ${inAppPct}% for escrow deals, in-app exchange orders, and peer sends; ${outPct}% plus a small per-network gas fee when sending crypto out to external apps (Binance, Bybit, MEXC, or personal wallets); and 0% (free) when receiving deposits. External transactions may be delayed up to 48 hours for security review and processing.`,
        keywords: 'fee fees cost limit maximum amount transfer withdraw deposit percent',
      },
      {
        id: 'faq-forgot-login',
        category: 'Account',
        question: 'I forgot my email, my password, or both — how do I get back in?',
        answer:
          'You never have to wait for support. Open Sign In, tap "Forgot email, phone, or password?", and check this device automatically to see a safe hint of your account. On the same phone, confirm your full name (and 6-digit PIN if turned on) to pick a new password instantly. On a brand-new phone, enter your saved Backup Recovery Code (EE-XXXX-XXXX-XXXX) to unlock and move your account immediately.',
        keywords: 'forgot password forgot email forgot both locked out recover reset login hint backup code',
      },
      {
        id: 'faq-abandoned-setup',
        category: 'Account',
        question: 'I started creating an account earlier, never added my bank/wallet, and forgot it.',
        answer:
          'No problem at all. When you tap Create Account on this phone again, the app safely notices that the old setup is completely empty (zero money, zero banks, zero trades) and gives you two instant buttons: "Recover Existing Setup" or "Release Empty Setup & Start Fresh". Real accounts with saved money, banks, or IDs remain strictly locked against scammers.',
        keywords: 'unfinished abandoned setup empty account start fresh stuck second account register again',
      },
      {
        id: 'faq-stay-signed-in',
        category: 'Account',
        question: 'Will the app sign me out when I close it or come back later?',
        answer:
          'No. Once you sign in on your phone, you stay signed in automatically across app closes, background switches, and temporary internet drops — until you tap Sign Out yourself (or reset your password / move to a new phone for safety).',
        keywords: 'stay signed in auto logout kicked out remember me session close reopen return',
      },
      {
        id: 'faq-second-account',
        category: 'Account',
        question: 'Why does the app only allow one real account per person?',
        answer:
          'To keep scammers and fake reviews away, every real person keeps one active account. Bank/Telebirr numbers, verified wallets, and IDs can never be reused across accounts. If you simply got a new phone or forgot your login, always recover or move your existing account instead of registering a second one.',
        keywords: 'one account second account farming blocked duplicate phone email bank id',
      },
      {
        id: 'faq-wrong-network',
        category: 'Crypto Send',
        question: 'My crypto send says "wrong network" or invalid address.',
        answer:
          'That safety guard just saved your money from going to the wrong chain. Always pick the exact matching network first (for example, USDT on Tron TRC-20, Polygon, or Ethereum), then scan the QR code or paste the address directly. Manual typing is turned off so one typo can never lose your funds.',
        keywords: 'network wrong address invalid wallet paste qr scan usdt trc20 polygon btc eth',
      },
      {
        id: 'faq-internet-drop',
        category: 'App Speed',
        question: 'My internet dropped in the middle of a trade or button tap.',
        answer:
          'Do not worry—every payment and trade button has duplicate-tap protection, so your money cannot be charged twice. Once your internet comes back, tap "Run Quick Health Check" below or open My Deals to see the exact live status.',
        keywords: 'internet offline slow lag freeze stuck loading timeout twice duplicate',
      },
      {
        id: 'faq-receipt-used',
        category: 'Deals & Payments',
        question: 'Why did it say my payment receipt number was already used?',
        answer:
          'Each Telebirr or bank reference number can only be used once to block scammers from reusing old receipts. Double-check that you copied the newest receipt number from the transfer you just made.',
        keywords: 'receipt duplicate already used reference ft number telebirr cbe',
      },
      {
        id: 'faq-delete-account',
        category: 'Account',
        question: 'How do I delete my account or read the privacy rules?',
        answer:
          'You can delete your account yourself anytime once all active trades are finished and your balance is withdrawn. Tap "Privacy & Rules" or "Delete Account" at the bottom of this page.',
        keywords: 'delete account remove privacy rules data safety terms',
      },
    ],
    [inAppPct, outPct]
  );

  const filteredFaqs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (item) =>
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [faqs, query]);

  const checkedCount = CHECKLIST_ITEMS.filter((i) => checkedMap[i.id]).length;
  const activeTradesCount = escrows.filter(
    (e) => e.status === 'FUNDED' || e.status === 'PROOF_SUBMITTED' || e.status === 'DISPUTED'
  ).length;
  const hasBankSaved = formatReceivingRailsEntries(user?.receivingRails).length > 0;

  const runHealthCheck = async () => {
    setHealthBusy(true);
    const started = performance.now();
    try {
      await escrowApi.getPaymentConfig();
      await onRefreshData();
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      setHealthResult({
        checkedAt: new Date().toLocaleTimeString(),
        serverOk: true,
        latencyMs,
        message: 'Everything is running smoothly and your data is up to date.',
      });
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      setHealthResult({
        checkedAt: new Date().toLocaleTimeString(),
        serverOk: false,
        latencyMs,
        message:
          err instanceof Error
            ? err.message
            : 'Could not reach the server. Please check your internet and try again.',
      });
    } finally {
      setHealthBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            Self-Service Help Center
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Fix Most Things in Seconds
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Everything you need to trade calmly, avoid mistakes, check your app status, or move to a new phone—without
            waiting for anyone.
          </p>
        </div>

        <button
          type="button"
          disabled={healthBusy}
          onClick={runHealthCheck}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${healthBusy ? 'animate-spin' : ''}`} />
          {healthBusy ? 'Checking...' : 'Run Quick Health Check'}
        </button>
      </section>

      {/* Live App & Account Health Snapshot */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Your Live App Status
            </h2>
          </div>
          {healthResult && (
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Checked {healthResult.checkedAt} · {healthResult.latencyMs}ms
            </span>
          )}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>Internet</span>
            </div>
            <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
              {isOnline ? 'Connected' : 'Offline right now'}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Account</span>
            </div>
            <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
              {user ? (user.isFrozen ? 'Paused — check help' : 'Active & Safe') : 'Not signed in yet'}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Landmark className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Telebirr / Bank</span>
            </div>
            <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
              {user ? (hasBankSaved ? 'Saved & ready' : 'Add inside Account') : 'Sign in to check'}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Open Trades</span>
            </div>
            <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
              {activeTradesCount} active{disputeCount > 0 ? ` · ${disputeCount} paused` : ''}
            </div>
          </div>
        </div>

        {healthResult && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
              healthResult.serverOk
                ? 'border border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
            }`}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{healthResult.message}</span>
          </div>
        )}
      </section>

      {/* 1-Tap Instant Self-Fix Actions */}
      <section>
        <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Quick 1-Tap Actions
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              title: 'Lost My Old Phone',
              desc: 'Move your account safely to this device and sign out the old phone.',
              Icon: Smartphone,
              action: onOpenAccount,
            },
            {
              title: 'Check Active Trades',
              desc: 'Confirm Birr payment, release crypto, withdraw, or freeze a suspicious trade.',
              Icon: Lock,
              action: () => onGoToTab('vaults'),
            },
            {
              title: 'Update Banks & Safety PIN',
              desc: 'Add or edit Telebirr, CBE, your contact phone, and your release PIN.',
              Icon: Landmark,
              action: onOpenAccount,
            },
            {
              title: 'Forgot Email, Password, or Stuck Setup?',
              desc: 'Find your account hint, reset your password instantly, or clear an empty unfinished setup.',
              Icon: Lock,
              action: onOpenAccount,
            },
            {
              title: 'Send or Receive Safely',
              desc: 'Scan or paste a verified wallet address—zero manual typing errors.',
              Icon: Wallet,
              action: () => onGoToTab('transfers'),
            },
            {
              title: 'Check Paused Disputes',
              desc: `Review paused trades and evidence (${disputeCount} open right now).`,
              Icon: LifeBuoy,
              action: onOpenDisputes,
            },
            {
              title: 'Privacy, Rules & Delete Account',
              desc: 'Read clear anti-scam rules or delete your account anytime.',
              Icon: ShieldCheck,
              action: () => onOpenLegal('privacy'),
            },
          ].map(({ title, desc, Icon, action }) => (
            <button
              key={title}
              type="button"
              onClick={action}
              className="group flex min-h-[44px] flex-col items-start rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-emerald-400 hover:bg-emerald-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/20"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                  <Icon className="h-4 w-4" />
                </span>
                <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-700 dark:group-hover:text-emerald-400" />
              </div>
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{desc}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Searchable Instant Answers */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Instant Answers ({filteredFaqs.length})
            </h2>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any question..."
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        {filteredFaqs.length === 0 ? (
          <div className="mt-4 rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
            No matching answer found. Try shorter words like <strong>phone</strong>, <strong>fees</strong>,{' '}
            <strong>scam</strong>, or <strong>network</strong>.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {filteredFaqs.map((item) => {
              const isOpen = openFaqId === item.id;
              return (
                <div key={item.id} className="py-3">
                  <button
                    type="button"
                    onClick={() => setOpenFaqId(isOpen ? '' : item.id)}
                    aria-expanded={isOpen}
                    className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        {item.category}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.question}
                      </div>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                    )}
                  </button>
                  {isOpen && (
                    <p className="mt-2 pr-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {item.answer}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Pre-Trade Peace-of-Mind Checklist */}
      <section className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-emerald-950 dark:text-emerald-100">
              10-Second Safe Trade Checklist
            </h2>
          </div>
          <span className="font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            {checkedCount}/{CHECKLIST_ITEMS.length} checked
          </span>
        </div>

        <div className="mt-3 space-y-2">
          {CHECKLIST_ITEMS.map((item) => (
            <label
              key={item.id}
              className="flex min-h-[40px] cursor-pointer items-start gap-2.5 rounded-lg bg-white/80 p-2.5 text-xs text-slate-800 dark:bg-slate-900/70 dark:text-slate-200"
            >
              <input
                type="checkbox"
                checked={Boolean(checkedMap[item.id])}
                onChange={(e) =>
                  setCheckedMap((prev) => ({ ...prev, [item.id]: e.target.checked }))
                }
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-emerald-700"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        {checkedCount === CHECKLIST_ITEMS.length && (
          <div className="mt-3 flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>You are 100% ready for a calm, safe trade!</span>
          </div>
        )}
      </section>

      {/* Human Help Last-Resort Strip */}
      <section className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:p-5">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Still need a real person to look at a trade?
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Open the deal in <strong>My Deals</strong>, tap <strong>Report Scam / Freeze</strong>, and add your payment
            reference number. Funds stay locked safely until resolved.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onOpenLegal('support')}
            className="min-h-[42px] rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            Support Steps
          </button>
          <button
            type="button"
            onClick={() => onOpenLegal('delete')}
            className="min-h-[42px] rounded-lg border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/30"
          >
            Delete Account
          </button>
        </div>
      </section>
    </div>
  );
};
