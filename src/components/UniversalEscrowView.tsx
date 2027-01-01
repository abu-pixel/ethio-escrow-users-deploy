import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  Globe2,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { computeTermsSha256, escrowApi } from '../lib/api.ts';
import {
  ETHIOPIAN_PAYMENT_RAILS,
  GLOBAL_PAYMENT_METHOD_OPTIONS,
  NICHE_CATALOG,
  PAYMENT_RAIL_LABELS,
  type BalanceBreakdown,
  type CounterpartySummary,
  type CurrencyCode,
  type EscrowFeeSplitPayer,
  type EscrowOrder,
  type NicheCategory,
  type PaymentCapabilities,
  type PaymentRail,
  type SettlementMode,
  type UserProfile,
} from '../types/escrow.ts';
import { BalanceHeroPanel } from './BalanceHeroPanel.tsx';
import heroImageUrl from '../assets/images/global_escrow_hero_1798807990561.jpg';

interface MilestoneDraft {
  id: string;
  label: string;
  percent: number;
}

interface QuickTemplate {
  id: string;
  label: string;
  niche: NicheCategory;
  title: string;
  currency: CurrencyCode;
  amount: string;
  feeSplit: EscrowFeeSplitPayer;
  milestones?: MilestoneDraft[];
}

const QUICK_TEMPLATES: readonly QuickTemplate[] = [
  {
    id: 'domain',
    label: 'Domain Sale',
    niche: 'DIGITAL_ASSETS_DOMAINS',
    title: 'Domain & DNS Transfer — example.com',
    currency: 'USDT',
    amount: '4500',
    feeSplit: 'SPLIT_50_50',
  },
  {
    id: 'freelance',
    label: 'Freelance Build',
    niche: 'FREELANCE_SOFTWARE',
    title: 'Web App Development — Milestones',
    currency: 'USDT',
    amount: '2500',
    feeSplit: 'SPLIT_50_50',
    milestones: [
      { id: 'm-1', label: 'Kickoff & Architecture', percent: 30 },
      { id: 'm-2', label: 'Core Build & Staging Review', percent: 40 },
      { id: 'm-3', label: 'Final Delivery & Handoff', percent: 30 },
    ],
  },
  {
    id: 'vehicle',
    label: 'Vehicle Purchase',
    niche: 'AUTOMOTIVE_MACHINERY',
    title: 'Private Vehicle Sale — Inspection Hold',
    currency: 'USDT',
    amount: '18000',
    feeSplit: 'BUYER',
  },
  {
    id: 'goods',
    label: 'Shipped Goods',
    niche: 'ECOMMERCE_GOODS',
    title: 'Tracked International Order — Insured Delivery',
    currency: 'USDC',
    amount: '1200',
    feeSplit: 'SELLER',
  },
];

const INDICATIVE_REF_RATES: ReadonlyArray<{ code: string; label: string; perUsd: number }> = [
  { code: 'USD', label: 'USD · US Dollar', perUsd: 1 },
  { code: 'EUR', label: 'EUR · Euro', perUsd: 0.92 },
  { code: 'GBP', label: 'GBP · British Pound', perUsd: 0.79 },
  { code: 'AED', label: 'AED · UAE Dirham', perUsd: 3.67 },
  { code: 'CAD', label: 'CAD · Canadian Dollar', perUsd: 1.38 },
  { code: 'NGN', label: 'NGN · Nigerian Naira', perUsd: 1550 },
  { code: 'KES', label: 'KES · Kenyan Shilling', perUsd: 129 },
  { code: 'ETB', label: 'ETB · Ethiopian Birr', perUsd: 125 },
];

const TRUST_STEPS = [
  {
    num: '01',
    title: 'Agree on terms',
    desc: 'Set price, inspection period, milestones, and who pays the fee.',
  },
  {
    num: '02',
    title: 'Buyer secures funds',
    desc: 'Money is locked before the seller ships goods or starts work.',
  },
  {
    num: '03',
    title: 'Seller delivers',
    desc: 'Share tracking numbers, code, files, keys, or transfer documents.',
  },
  {
    num: '04',
    title: 'Buyer inspects',
    desc: 'Check everything carefully during the agreed inspection window.',
  },
  {
    num: '05',
    title: 'Funds released',
    desc: 'Money pays out immediately upon approval, or freezes for review if disputed.',
  },
] as const;

interface UniversalEscrowViewProps {
  counterparties: CounterpartySummary[];
  user: UserProfile | null;
  token: string | null;
  paymentConfig?: PaymentCapabilities | null;
  claimableBalances?: Partial<Record<CurrencyCode, number>>;
  balanceBreakdown?: BalanceBreakdown | null;
  hideBalances?: boolean;
  onToggleHideBalances?: () => void;
  onOpenWalletAction?: (view: 'receive' | 'send' | 'history') => void;
  onOpenExchange?: () => void;
  onRequireAuth: () => void;
  onEscrowCreated: (escrow: EscrowOrder) => void;
}

function formatMoneyAmount(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return val.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

export const UniversalEscrowView: React.FC<UniversalEscrowViewProps> = ({
  counterparties = [],
  user,
  token,
  paymentConfig,
  claimableBalances = {},
  balanceBreakdown,
  hideBalances = false,
  onToggleHideBalances,
  onOpenWalletAction,
  onOpenExchange,
  onRequireAuth,
  onEscrowCreated,
}) => {
  const builderRef = useRef<HTMLDivElement>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const [selectedNiche, setSelectedNiche] = useState<NicheCategory>('FREELANCE_SOFTWARE');
  const [role, setRole] = useState<'BUYER' | 'SELLER'>('BUYER');
  const [counterpartyId, setCounterpartyId] = useState<string>('');
  const [title, setTitle] = useState('Web App Development — Milestone Agreement');
  const [currency, setCurrency] = useState<CurrencyCode>('USDT');
  const [amountInput, setAmountInput] = useState('2500');
  const [preferredMethod, setPreferredMethod] = useState<string>('STABLECOIN_VAULT');
  const [paymentRail, setPaymentRail] = useState<PaymentRail>('TELEBIRR');
  const [feeSplitPayer, setFeeSplitPayer] = useState<EscrowFeeSplitPayer>('SPLIT_50_50');
  const [settlementMode, setSettlementMode] = useState<SettlementMode>(
    paymentConfig?.defaultSettlementMode || 'DIRECT_P2P'
  );
  const [expiresInHours, setExpiresInHours] = useState('72');
  const [fundImmediately, setFundImmediately] = useState(false);

  const [deliverable, setDeliverable] = useState(NICHE_CATALOG[0].defaultTerms.deliverable);
  const [inspectionWindow, setInspectionWindow] = useState(
    NICHE_CATALOG[0].defaultTerms.inspectionWindow
  );
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(
    NICHE_CATALOG[0].defaultTerms.acceptanceCriteria
  );

  const [paymentStructure, setPaymentStructure] = useState<'SINGLE' | 'MILESTONES'>('SINGLE');
  const [milestones, setMilestones] = useState<MilestoneDraft[]>([
    { id: 'ms-1', label: 'Deposit / Kickoff', percent: 30 },
    { id: 'ms-2', label: 'Progress Delivery', percent: 40 },
    { id: 'ms-3', label: 'Final Inspection & Approval', percent: 30 },
  ]);

  const [previewHash, setPreviewHash] = useState<string>('Preparing safety seal...');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);

  const availableCounterparties = useMemo(
    () => (Array.isArray(counterparties) ? counterparties : []).filter((c) => c.id !== user?.id),
    [counterparties, user?.id]
  );

  useEffect(() => {
    if (!counterpartyId && availableCounterparties.length > 0) {
      setCounterpartyId(availableCounterparties[0].id);
    }
  }, [availableCounterparties, counterpartyId]);

  useEffect(() => {
    if (paymentConfig?.defaultSettlementMode) {
      setSettlementMode(paymentConfig.defaultSettlementMode);
    }
  }, [paymentConfig?.defaultSettlementMode]);

  const handleSelectNiche = (nicheId: NicheCategory) => {
    setSelectedNiche(nicheId);
    const entry = NICHE_CATALOG.find((n) => n.id === nicheId);
    if (entry) {
      setDeliverable(entry.defaultTerms.deliverable);
      setInspectionWindow(entry.defaultTerms.inspectionWindow);
      setAcceptanceCriteria(entry.defaultTerms.acceptanceCriteria);
    }
  };

  const applyQuickTemplate = (tpl: QuickTemplate) => {
    handleSelectNiche(tpl.niche);
    setTitle(tpl.title);
    setCurrency(tpl.currency);
    setAmountInput(tpl.amount);
    setFeeSplitPayer(tpl.feeSplit);
    if (tpl.milestones && tpl.milestones.length > 0) {
      setPaymentStructure('MILESTONES');
      setMilestones(tpl.milestones.map((m) => ({ ...m })));
    } else {
      setPaymentStructure('SINGLE');
    }
    setError(null);
    builderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const milestonePercentTotal = milestones.reduce((sum, m) => sum + (Number(m.percent) || 0), 0);
  const milestoneSummaryText = useMemo(() => {
    if (paymentStructure !== 'MILESTONES') return '';
    return milestones
      .map((m, idx) => `${idx + 1}. ${m.label.trim() || `Milestone ${idx + 1}`} (${Number(m.percent) || 0}%)`)
      .join(' · ');
  }, [milestones, paymentStructure]);

  const selectedMethodLabel = useMemo(() => {
    if (currency === 'ETB') return PAYMENT_RAIL_LABELS[paymentRail];
    return (
      GLOBAL_PAYMENT_METHOD_OPTIONS.find((m) => m.id === preferredMethod)?.label ||
      'Digital Dollar / Smart Vault'
    );
  }, [currency, paymentRail, preferredMethod]);

  const feeSplitTermText =
    feeSplitPayer === 'BUYER'
      ? 'Buyer pays 100% of escrow fee'
      : feeSplitPayer === 'SPLIT_50_50'
      ? 'Buyer and Seller split escrow fee 50/50'
      : '';

  useEffect(() => {
    const amt = Number(amountInput) || 0;
    const buyerId = role === 'BUYER' ? user?.id || 'pending-buyer' : counterpartyId || 'pending-buyer';
    const sellerId =
      role === 'SELLER' ? user?.id || 'pending-seller' : counterpartyId || 'pending-seller';

    const baseTerms: Record<string, string> = {
      deliverable: deliverable.trim(),
      inspectionWindow: inspectionWindow.trim(),
      acceptanceCriteria: acceptanceCriteria.trim(),
      paymentMethod: selectedMethodLabel,
      ...(milestoneSummaryText ? { milestones: milestoneSummaryText } : {}),
      ...(feeSplitTermText ? { feeSplit: feeSplitTermText } : {}),
    };

    let cancelled = false;
    computeTermsSha256({
      title: title.trim(),
      nicheCategory: selectedNiche,
      terms: baseTerms,
      currency,
      amount: amt,
      buyerId,
      sellerId,
    }).then((hash) => {
      if (!cancelled) setPreviewHash(hash);
    });
    return () => {
      cancelled = true;
    };
  }, [
    title,
    selectedNiche,
    deliverable,
    inspectionWindow,
    acceptanceCriteria,
    selectedMethodLabel,
    milestoneSummaryText,
    feeSplitTermText,
    currency,
    amountInput,
    role,
    user?.id,
    counterpartyId,
  ]);

  const numericAmount = Math.max(0, Number(amountInput) || 0);
  const inAppFeeRate = paymentConfig?.cryptoSellerFeeRate ?? 0.01;
  const inAppFeePctLabel = Number((inAppFeeRate * 100).toFixed(2));
  const totalFee = Number((numericAmount * inAppFeeRate).toFixed(8));
  const buyerFeeShare =
    feeSplitPayer === 'BUYER'
      ? totalFee
      : feeSplitPayer === 'SPLIT_50_50'
      ? Number((totalFee / 2).toFixed(8))
      : 0;
  const sellerFeeShare = Number((totalFee - buyerFeeShare).toFixed(8));
  const buyerTotalDue = Number((numericAmount + buyerFeeShare).toFixed(8));
  const sellerNetPayout = Number((numericAmount - sellerFeeShare).toFixed(8));

  const availableInSelectedCurrency = claimableBalances[currency] ?? 0;
  const insufficientForInstantLock =
    Boolean(user) &&
    role === 'BUYER' &&
    fundImmediately &&
    buyerTotalDue > 0 &&
    buyerTotalDue > availableInSelectedCurrency + 1e-8;

  const effectiveSettlementMode: SettlementMode =
    paymentConfig?.allowUserModeSelection === false
      ? paymentConfig.defaultSettlementMode
      : settlementMode;

  const milestonesInvalid =
    paymentStructure === 'MILESTONES' &&
    (milestones.length === 0 || Math.abs(milestonePercentTotal - 100) > 0.01);

  const handleCopyInvite = async () => {
    const shareText = `Join my protected escrow deal on Ethio-Escrow:\n${title.trim()} (${formatMoneyAmount(numericAmount)} ${currency})\nInstall the app, create your account, and share your @username so I can lock the deal terms safely.`;
    try {
      await navigator.clipboard.writeText(shareText);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2500);
    } catch {
      setInviteCopied(false);
    }
  };

  const handleAddMilestone = () => {
    if (milestones.length >= 8) return;
    const remaining = Math.max(0, Math.round(100 - milestonePercentTotal));
    setMilestones((prev) => [
      ...prev,
      { id: `ms-${Date.now()}`, label: `Milestone ${prev.length + 1}`, percent: remaining },
    ]);
  };

  const handleRemoveMilestone = (id: string) => {
    if (milestones.length <= 1) return;
    setMilestones((prev) => prev.filter((m) => m.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !user) {
      onRequireAuth();
      return;
    }
    if (!counterpartyId) {
      setError('Select the other person for this agreement (or copy an invite below).');
      return;
    }
    if (numericAmount <= 0) {
      setError('Enter a valid escrow amount.');
      return;
    }
    if (milestonesInvalid) {
      setError(`Milestone percentages must add up to 100% (currently ${milestonePercentTotal}%).`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await escrowApi.createEscrow(token, {
        counterpartyId,
        role,
        nicheCategory: selectedNiche,
        title: title.trim(),
        terms: {
          deliverable: deliverable.trim(),
          inspectionWindow: inspectionWindow.trim(),
          acceptanceCriteria: acceptanceCriteria.trim(),
          paymentMethod: selectedMethodLabel,
          ...(milestoneSummaryText ? { milestones: milestoneSummaryText } : {}),
        },
        currency,
        amount: numericAmount,
        paymentRail: currency === 'ETB' ? paymentRail : 'ONCHAIN_VAULT',
        settlementMode: effectiveSettlementMode,
        feeSplitPayer,
        expiresInHours: Number(expiresInHours) || 72,
        fundImmediately: role === 'BUYER' ? fundImmediately : false,
      });
      onEscrowCreated(res.escrow);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create escrow');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Compact Balance Strip for Signed-In Users */}
      {user && onToggleHideBalances && (
        <BalanceHeroPanel
          signedIn={Boolean(user)}
          claimableBalances={claimableBalances}
          balanceBreakdown={balanceBreakdown}
          hideBalances={hideBalances}
          onToggleHideBalances={onToggleHideBalances}
          onDeposit={onOpenWalletAction ? () => onOpenWalletAction('receive') : undefined}
          onWithdraw={onOpenWalletAction ? () => onOpenWalletAction('send') : undefined}
          onHistory={onOpenWalletAction ? () => onOpenWalletAction('history') : undefined}
          onRequireAuth={onRequireAuth}
          compact
        />
      )}

      {/* International Universal Escrow Hero Split */}
      <section className="grid grid-cols-1 items-stretch gap-6 border-b border-slate-200 pb-8 dark:border-slate-800 lg:grid-cols-12 lg:gap-8">
        <div className="flex flex-col justify-center lg:col-span-7">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <Globe2 className="h-3.5 w-3.5 shrink-0" />
            <span>International Escrow Protection</span>
            <span aria-hidden="true">·</span>
            <span>Money, Goods, Services &amp; Digital Assets</span>
          </div>

          <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance] dark:text-slate-100 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
            Buy and sell anything safely across borders
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400 sm:text-[15px]">
            Funds stay protected in escrow until both sides fulfill their promise—whether you are closing a domain transfer, hiring a remote developer, buying a vehicle, shipping goods, or moving money between trusted parties.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() =>
                builderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="inline-flex min-h-[46px] items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap"
            >
              <Lock className="h-4 w-4" />
              <span>Start Protected Escrow</span>
              <ArrowDown className="h-4 w-4" />
            </button>

            {onOpenExchange && (
              <button
                type="button"
                onClick={onOpenExchange}
                className="inline-flex min-h-[46px] items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:text-emerald-700 dark:text-slate-300 dark:hover:text-emerald-400 whitespace-nowrap"
              >
                <span>Open Digital Exchange</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Unboxed Global Facts Strip */}
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-200">{inAppFeePctLabel}%</strong> escrow fee (Buyer, Seller, or 50/50)
            </span>
            <span aria-hidden="true">·</span>
            <span>0% incoming deposits</span>
            <span aria-hidden="true">·</span>
            <span>Locked SHA-256 deal terms</span>
            <span aria-hidden="true">·</span>
            <span>Dispute protection included</span>
          </div>
        </div>

        {/* Visual Editorial Anchor */}
        <div className="lg:col-span-5">
          <div className="relative h-56 w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 dark:border-slate-800 sm:h-64 lg:h-full lg:min-h-[280px]">
            {!heroImgFailed ? (
              <img
                src={heroImageUrl}
                alt="Architectural glass and slate vault symbolizing protected international escrow"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 p-6 text-center text-white">
                <ShieldCheck className="h-12 w-12 text-emerald-400" />
                <p className="mt-3 font-display text-lg font-semibold">Protected Global Escrow</p>
                <p className="mt-1 max-w-xs text-xs text-slate-300">
                  Funds are secured before delivery and released only after verified approval.
                </p>
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/15 to-transparent" />
            <div className="absolute bottom-4 left-4 right-4 text-white">
              <div className="text-[11px] font-medium text-emerald-300">
                Neutral protection for both sides
              </div>
              <div className="mt-0.5 text-sm font-semibold">
                Verified holds · Milestones · Fair dispute review
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5-Step International Trust Timeline */}
      <section aria-label="How escrow works">
        <div className="grid grid-cols-1 gap-4 border-b border-slate-200 pb-8 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-5">
          {TRUST_STEPS.map((step) => (
            <div key={step.num} className="space-y-1">
              <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {step.num}
              </div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {step.title}
              </h2>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {step.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Agreement Builder + Live Calculator */}
      <div ref={builderRef} className="scroll-mt-20 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left Column: Deal Templates & Categories */}
        <div className="space-y-5 lg:col-span-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Start from a popular template
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Load realistic terms and fee splits in one tap, then edit anything you want.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {QUICK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyQuickTemplate(tpl)}
                  className="flex min-h-[44px] flex-col items-start justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-emerald-600 hover:bg-emerald-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-500/70 dark:hover:bg-emerald-950/25"
                >
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tpl.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {Number(tpl.amount).toLocaleString()} {tpl.currency}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 border-t border-slate-200 pt-5 dark:border-slate-800">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              1. What are you protecting?
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
              {NICHE_CATALOG.map((niche) => {
                const active = selectedNiche === niche.id;
                return (
                  <button
                    key={niche.id}
                    type="button"
                    onClick={() => handleSelectNiche(niche.id)}
                    className={`flex min-h-[54px] w-full flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-emerald-700 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {niche.label}
                      </span>
                      {active && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                      )}
                    </div>
                    <span className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {niche.shortDesc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Full Universal Escrow Agreement Builder */}
        <div className="lg:col-span-7">
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  2. Set agreement terms &amp; protection
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {NICHE_CATALOG.find((n) => n.id === selectedNiche)?.label} · Sealed before funding
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {inviteCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{inviteCopied ? 'Invite Copied' : 'Invite Partner'}</span>
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Your Role
                </label>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setRole('BUYER')}
                    className={`min-h-[38px] rounded-md px-2 text-xs font-medium transition-colors ${
                      role === 'BUYER'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Buyer (Paying)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('SELLER')}
                    className={`min-h-[38px] rounded-md px-2 text-xs font-medium transition-colors ${
                      role === 'SELLER'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Seller (Delivering)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Other Party (Username)
                </label>
                {availableCounterparties.length > 0 ? (
                  <select
                    value={counterpartyId}
                    onChange={(e) => setCounterpartyId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {availableCounterparties.map((cp) => (
                      <option key={cp.id} value={cp.id}>
                        {cp.nickname || cp.fullName} ({cp.role})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="mt-1 flex min-h-[44px] items-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400">
                    No partners yet — tap Invite Partner above.
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Deal Title
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Transfer of example.com domain or Website Build"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Amount
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="USDT">USDT (USD Digital Dollar)</option>
                  <option value="USDC">USDC (USD Digital Dollar)</option>
                  <option value="ETH">ETH (Ethereum)</option>
                  <option value="BTC">BTC (Bitcoin)</option>
                  <option value="ETB">ETB (Ethiopian Birr)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Payment Method
                </label>
                {currency === 'ETB' ? (
                  <select
                    value={paymentRail}
                    onChange={(e) => setPaymentRail(e.target.value as PaymentRail)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {ETHIOPIAN_PAYMENT_RAILS.map((rail) => (
                      <option key={rail} value={rail}>
                        {PAYMENT_RAIL_LABELS[rail]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    value={preferredMethod}
                    onChange={(e) => setPreferredMethod(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {GLOBAL_PAYMENT_METHOD_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Fee Split Selector (Signature Escrow.com Feature) */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Who pays the {inAppFeePctLabel}% escrow fee?
                </label>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  Total: {formatMoneyAmount(totalFee)} {currency}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: 'BUYER', label: 'Buyer 100%' },
                    { id: 'SPLIT_50_50', label: 'Split 50 / 50' },
                    { id: 'SELLER', label: 'Seller 100%' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFeeSplitPayer(opt.id)}
                    className={`min-h-[40px] rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      feeSplitPayer === opt.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Deliverables & Inspection Rules */}
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  What must be delivered?
                </label>
                <input
                  type="text"
                  required
                  value={deliverable}
                  onChange={(e) => setDeliverable(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Inspection Period
                  </label>
                  <input
                    type="text"
                    required
                    value={inspectionWindow}
                    onChange={(e) => setInspectionWindow(e.target.value)}
                    placeholder="e.g., 72 hours after delivery"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Funding Window (Hours)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="2160"
                    value={expiresInHours}
                    onChange={(e) => setExpiresInHours(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Clear Approval Criteria
                </label>
                <textarea
                  rows={2}
                  required
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Structured Milestone Schedule (Upwork / Escrow.com Pattern) */}
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Payment Schedule
                </label>
                <div className="inline-flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setPaymentStructure('SINGLE')}
                    className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      paymentStructure === 'SINGLE'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Single Payment
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentStructure('MILESTONES')}
                    className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      paymentStructure === 'MILESTONES'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Milestones
                  </button>
                </div>
              </div>

              {paymentStructure === 'MILESTONES' && (
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setMilestones([
                            { id: 'p-1', label: 'Deposit / Start', percent: 50 },
                            { id: 'p-2', label: 'Final Delivery', percent: 50 },
                          ])
                        }
                        className="min-h-[32px] rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        50 / 50
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setMilestones([
                            { id: 'p-1', label: 'Kickoff', percent: 30 },
                            { id: 'p-2', label: 'Midway Check', percent: 40 },
                            { id: 'p-3', label: 'Final Sign-Off', percent: 30 },
                          ])
                        }
                        className="min-h-[32px] rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        30 / 40 / 30
                      </button>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        Math.abs(milestonePercentTotal - 100) <= 0.01
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      Total: {milestonePercentTotal}%
                    </span>
                  </div>

                  <div className="space-y-2">
                    {milestones.map((m) => {
                      const pct = Number(m.percent) || 0;
                      const amt = (numericAmount * pct) / 100;
                      return (
                        <div key={m.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                          <input
                            type="text"
                            value={m.label}
                            onChange={(e) =>
                              setMilestones((prev) =>
                                prev.map((row) =>
                                  row.id === m.id ? { ...row, label: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Milestone title"
                            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="1"
                              max="100"
                              value={m.percent}
                              onChange={(e) =>
                                setMilestones((prev) =>
                                  prev.map((row) =>
                                    row.id === m.id
                                      ? { ...row, percent: Number(e.target.value) || 0 }
                                      : row
                                  )
                                )
                              }
                              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-2 text-right font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            />
                            <span className="text-xs text-slate-500">%</span>
                          </div>
                          <span className="w-24 text-right font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                            {formatMoneyAmount(amt)}
                          </span>
                          <button
                            type="button"
                            disabled={milestones.length <= 1}
                            onClick={() => handleRemoveMilestone(m.id)}
                            aria-label="Remove milestone"
                            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {milestones.length < 8 && (
                    <button
                      type="button"
                      onClick={handleAddMilestone}
                      className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Milestone
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Settlement Mode */}
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Holding Method
                </label>
                {paymentConfig?.allowUserModeSelection === false && (
                  <span className="text-[11px] font-medium text-slate-500">Operator Setting</span>
                )}
              </div>
              <div className="mt-1 grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  disabled={paymentConfig?.allowUserModeSelection === false}
                  onClick={() => setSettlementMode('DIRECT_P2P')}
                  className={`min-h-[38px] rounded-md px-3 text-xs font-medium transition-colors disabled:opacity-60 ${
                    effectiveSettlementMode === 'DIRECT_P2P'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Protected Vault Ledger
                </button>
                <button
                  type="button"
                  disabled={paymentConfig?.allowUserModeSelection === false}
                  onClick={() => setSettlementMode('OPERATOR_HOLDING')}
                  className={`min-h-[38px] rounded-md px-3 text-xs font-medium transition-colors disabled:opacity-60 ${
                    effectiveSettlementMode === 'OPERATOR_HOLDING'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Operator Holding Account
                </button>
              </div>
              {effectiveSettlementMode === 'OPERATOR_HOLDING' && paymentConfig?.activeHoldingAccount && (
                <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
                  Funds are held in the operator&apos;s verified holding account (
                  <strong className="font-semibold">{paymentConfig.activeHoldingAccount.label}</strong> ·{' '}
                  <span className="font-mono">{paymentConfig.activeHoldingAccount.accountNumber}</span>) until approval.
                </div>
              )}
            </div>

            {role === 'BUYER' && (
              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={fundImmediately}
                    onChange={(e) => setFundImmediately(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>Lock funds from my wallet right now ({formatMoneyAmount(buyerTotalDue)} {currency})</span>
                </label>
                {user && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Available {currency}:{' '}
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatMoneyAmount(availableInSelectedCurrency)} {currency}
                    </span>
                    {!fundImmediately && ' · Deal starts as a draft agreement until funded.'}
                  </p>
                )}
                {insufficientForInstantLock && (
                  <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    Add funds in Wallet first, or uncheck to send this agreement for review before funding.
                  </p>
                )}
              </div>
            )}

            {/* Live Escrow Calculator Summary */}
            <div className="space-y-2 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Deal amount</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatMoneyAmount(numericAmount)} {currency}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Buyer fee share</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  +{formatMoneyAmount(buyerFeeShare)} {currency}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Seller fee share</span>
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  -{formatMoneyAmount(sellerFeeShare)} {currency}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-dashed border-slate-200 pt-2 font-semibold text-slate-900 dark:border-slate-700 dark:text-slate-100">
                <span>Buyer pays total</span>
                <span className="font-mono tabular-nums">
                  {formatMoneyAmount(buyerTotalDue)} {currency}
                </span>
              </div>
              <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                <span>Seller receives after approval</span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatMoneyAmount(sellerNetPayout)} {currency}
                </span>
              </div>
              <div className="pt-1.5">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <FileCheck2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Tamper-proof agreement fingerprint (SHA-256)</span>
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {previewHash}
                </div>
              </div>
              {(currency === 'USDT' || currency === 'USDC') && (
                <IndicativeCurrencyPreview amount={buyerTotalDue} sourceCurrency={currency} />
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || insufficientForInstantLock || milestonesInvalid}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              {submitting
                ? 'Creating Protected Deal...'
                : !token
                ? 'Sign In to Start Escrow'
                : milestonesInvalid
                ? 'Milestones Must Total 100%'
                : insufficientForInstantLock
                ? `Deposit ${currency} or Create Unfunded`
                : 'Create Protected Escrow Deal'}
            </button>
          </form>
        </div>
      </div>

      {/* Editorial Protection Comparison Matrix */}
      <section className="space-y-4 border-t border-slate-200 pt-8 dark:border-slate-800">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Built to protect both sides equally
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Compare how protected escrow outperforms direct bank wires and standard marketplace checkouts.
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
            Live Escrow Fee: {inAppFeePctLabel}%
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-3 pr-4">Protection Feature</th>
                <th className="py-3 px-4 text-emerald-800 dark:text-emerald-400">Ethio-Escrow</th>
                <th className="py-3 px-4">Direct Bank Wire</th>
                <th className="py-3 pl-4">Standard Card / Marketplace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 text-xs dark:divide-slate-800">
              {[
                {
                  feature: 'Funds locked before delivery',
                  ours: true,
                  wire: false,
                  card: 'Partial',
                },
                {
                  feature: 'Fee split (Buyer / Seller / 50-50)',
                  ours: true,
                  wire: false,
                  card: false,
                },
                {
                  feature: 'Milestone schedules (up to 8 stages)',
                  ours: true,
                  wire: false,
                  card: false,
                },
                {
                  feature: 'Tamper-proof SHA-256 agreement hash',
                  ours: true,
                  wire: false,
                  card: false,
                },
                {
                  feature: 'Offline printable deal certificate',
                  ours: true,
                  wire: false,
                  card: false,
                },
                {
                  feature: 'Global + regional mobile money rails',
                  ours: true,
                  wire: 'Limited',
                  card: 'Limited',
                },
                {
                  feature: 'Protected chat & neutral dispute review',
                  ours: true,
                  wire: false,
                  card: 'Buyer-biased',
                },
                {
                  feature: 'Service fee',
                  ours: `${inAppFeePctLabel}% variable`,
                  wire: 'Bank FX + wire fees',
                  card: '3% – 10% typical',
                },
              ].map((row) => (
                <tr key={row.feature} className="align-middle">
                  <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                    {row.feature}
                  </td>
                  <td className="py-3 px-4 font-semibold text-emerald-700 dark:text-emerald-400">
                    {row.ours === true ? (
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>Included</span>
                      </span>
                    ) : (
                      <span className="font-mono tabular-nums">{row.ours}</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                    {row.wire === false ? (
                      <span className="inline-flex items-center gap-1.5">
                        <X className="h-3.5 w-3.5 shrink-0" />
                        <span>No</span>
                      </span>
                    ) : (
                      row.wire
                    )}
                  </td>
                  <td className="py-3 pl-4 text-slate-500 dark:text-slate-400">
                    {row.card === false ? (
                      <span className="inline-flex items-center gap-1.5">
                        <X className="h-3.5 w-3.5 shrink-0" />
                        <span>No</span>
                      </span>
                    ) : (
                      row.card
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

function IndicativeCurrencyPreview({
  amount,
  sourceCurrency,
}: {
  amount: number;
  sourceCurrency: CurrencyCode;
}) {
  const [refCode, setRefCode] = useState('EUR');
  const selected =
    INDICATIVE_REF_RATES.find((r) => r.code === refCode) ?? INDICATIVE_REF_RATES[0];
  const converted = amount * selected.perUsd;
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Reference view:
        </span>
        <select
          value={refCode}
          onChange={(e) => setRefCode(e.target.value)}
          aria-label="Indicative reference currency"
          className="min-h-[32px] rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
        >
          {INDICATIVE_REF_RATES.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <div className="text-right">
        <div className="font-mono text-xs font-semibold text-slate-800 tabular-nums dark:text-slate-200">
          ≈ {converted.toLocaleString(undefined, { maximumFractionDigits: 2 })} {selected.code}
        </div>
        <div className="text-[10px] text-slate-500 dark:text-slate-400">
          Approx. reference only · settled in {sourceCurrency}
        </div>
      </div>
    </div>
  );
}
