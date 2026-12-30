import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, Lock } from 'lucide-react';
import { computeTermsSha256, escrowApi } from '../lib/api.ts';
import {
  ETHIOPIAN_PAYMENT_RAILS,
  NICHE_CATALOG,
  PAYMENT_RAIL_LABELS,
  type CounterpartySummary,
  type CurrencyCode,
  type EscrowOrder,
  type NicheCategory,
  type PaymentCapabilities,
  type PaymentRail,
  type SettlementMode,
  type UserProfile,
} from '../types/escrow.ts';

interface UniversalEscrowViewProps {
  counterparties: CounterpartySummary[];
  user: UserProfile | null;
  token: string | null;
  paymentConfig?: PaymentCapabilities | null;
  claimableBalances?: Partial<Record<CurrencyCode, number>>;
  onRequireAuth: () => void;
  onEscrowCreated: (escrow: EscrowOrder) => void;
}

export const UniversalEscrowView: React.FC<UniversalEscrowViewProps> = ({
  counterparties = [],
  user,
  token,
  paymentConfig,
  claimableBalances = {},
  onRequireAuth,
  onEscrowCreated,
}) => {
  const [selectedNiche, setSelectedNiche] = useState<NicheCategory>('FREELANCE_SOFTWARE');
  const [role, setRole] = useState<'BUYER' | 'SELLER'>('BUYER');
  const [counterpartyId, setCounterpartyId] = useState<string>('');
  const [title, setTitle] = useState('Addis Mobile Commerce API — Milestone 1');
  const [currency, setCurrency] = useState<CurrencyCode>('ETB');
  const [amountInput, setAmountInput] = useState('45000');
  const [paymentRail, setPaymentRail] = useState<PaymentRail>('TELEBIRR');
  const [settlementMode, setSettlementMode] = useState<SettlementMode>(
    paymentConfig?.defaultSettlementMode || 'DIRECT_P2P'
  );
  const [expiresInHours, setExpiresInHours] = useState('72');
  const [fundImmediately, setFundImmediately] = useState(true);

  const [deliverable, setDeliverable] = useState(NICHE_CATALOG[0].defaultTerms.deliverable);
  const [inspectionWindow, setInspectionWindow] = useState(
    NICHE_CATALOG[0].defaultTerms.inspectionWindow
  );
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(
    NICHE_CATALOG[0].defaultTerms.acceptanceCriteria
  );
  const [useMilestones, setUseMilestones] = useState(false);
  const [milestonePlan, setMilestonePlan] = useState('Phase 1 (40%): Kickoff & Architecture · Phase 2 (60%): Final Delivery');

  const [previewHash, setPreviewHash] = useState<string>('Preparing safety seal...');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availableCounterparties = (Array.isArray(counterparties) ? counterparties : []).filter(
    (c) => c.id !== user?.id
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

  useEffect(() => {
    const amt = Number(amountInput) || 0;
    const buyerId = role === 'BUYER' ? user?.id || 'pending-buyer' : counterpartyId || 'pending-buyer';
    const sellerId =
      role === 'SELLER' ? user?.id || 'pending-seller' : counterpartyId || 'pending-seller';

    const baseTerms: Record<string, string> = {
      deliverable: deliverable.trim(),
      inspectionWindow: inspectionWindow.trim(),
      acceptanceCriteria: acceptanceCriteria.trim(),
      ...(useMilestones && milestonePlan.trim() ? { milestones: milestonePlan.trim() } : {}),
    };

    computeTermsSha256({
      title: title.trim(),
      nicheCategory: selectedNiche,
      terms: baseTerms,
      currency,
      amount: amt,
      buyerId,
      sellerId,
    }).then(setPreviewHash);
  }, [
    title,
    selectedNiche,
    deliverable,
    inspectionWindow,
    acceptanceCriteria,
    useMilestones,
    milestonePlan,
    currency,
    amountInput,
    role,
    user?.id,
    counterpartyId,
  ]);

  const numericAmount = Number(amountInput) || 0;
  const inAppFeeRate = paymentConfig?.cryptoSellerFeeRate ?? 0.01;
  const escrowFee = Number((numericAmount * inAppFeeRate).toFixed(6));
  const netDelivered = Number((numericAmount - escrowFee).toFixed(6));
  const availableInSelectedCurrency = claimableBalances[currency] ?? 0;
  const insufficientForInstantLock =
    Boolean(user) &&
    role === 'BUYER' &&
    fundImmediately &&
    numericAmount > 0 &&
    numericAmount > availableInSelectedCurrency + 1e-8;

  const effectiveSettlementMode: SettlementMode =
    paymentConfig?.allowUserModeSelection === false
      ? paymentConfig.defaultSettlementMode
      : settlementMode;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !user) {
      onRequireAuth();
      return;
    }
    if (!counterpartyId) {
      setError('Select a counterparty for this agreement.');
      return;
    }
    if (numericAmount <= 0) {
      setError('Enter a valid escrow amount.');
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
          ...(useMilestones && milestonePlan.trim() ? { milestones: milestonePlan.trim() } : {}),
        },
        currency,
        amount: numericAmount,
        paymentRail: currency === 'ETB' ? paymentRail : 'ONCHAIN_VAULT',
        settlementMode: effectiveSettlementMode,
        expiresInHours: Number(expiresInHours) || 72,
        fundImmediately,
      });
      onEscrowCreated(res.escrow);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create escrow');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="border-b border-slate-200 pb-6 dark:border-slate-800">
        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
          Other Safe Deals
        </p>
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
          Safe deals for work, items, cars, homes, and more
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Pick what you are buying or selling, write simple rules both sides agree on, and lock the money safely
          using Telebirr, Ethiopian banks, or crypto until the deal is done.
        </p>
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Niche Selector Column */}
        <div className="space-y-3 lg:col-span-5">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            1. Pick Deal Type
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {NICHE_CATALOG.map((niche) => {
              const active = selectedNiche === niche.id;
              return (
                <button
                  key={niche.id}
                  type="button"
                  onClick={() => handleSelectNiche(niche.id)}
                  className={`flex min-h-[56px] w-full flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                    active
                      ? 'border-emerald-700 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {niche.label}
                    </span>
                    {active && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />}
                  </div>
                  <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">{niche.shortDesc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Agreement Builder Form */}
        <div className="lg:col-span-7">
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                2. Fill In Deal Details
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {NICHE_CATALOG.find((n) => n.id === selectedNiche)?.label}
              </span>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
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
                    Buyer (Payer)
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
                    Seller (Provider)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Other Person
                </label>
                <select
                  value={counterpartyId}
                  onChange={(e) => setCounterpartyId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {availableCounterparties.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.fullName} ({cp.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Deal / Milestone Title
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Escrow Amount
                </label>
                <input
                  type="number"
                  step="any"
                  min="1"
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
                  <option value="ETB">ETB (Ethiopian Birr)</option>
                  <option value="USDT">USDT (On-Chain)</option>
                  <option value="USDC">USDC (On-Chain)</option>
                  <option value="ETH">ETH (Native Vault)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {currency === 'ETB' ? 'Payment Rail' : 'Vault Settlement'}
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
                  <div className="mt-1 flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    EthioEscrowVault.sol
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Deliverable Specification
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
                    Inspection Window
                  </label>
                  <input
                    type="text"
                    required
                    value={inspectionWindow}
                    onChange={(e) => setInspectionWindow(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Funding Expiry (Hours)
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
                  Objective Acceptance Criteria
                </label>
                <textarea
                  rows={2}
                  required
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="pt-1">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={useMilestones}
                    onChange={(e) => setUseMilestones(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>Include phased milestone schedule inside hashed contract terms</span>
                </label>
                {useMilestones && (
                  <input
                    type="text"
                    value={milestonePlan}
                    onChange={(e) => setMilestonePlan(e.target.value)}
                    placeholder="e.g., Phase 1 (40%): Deposit · Phase 2 (60%): Final Inspection"
                    className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Escrow Settlement Mode
                </label>
                {paymentConfig?.allowUserModeSelection === false && (
                  <span className="text-[11px] font-medium text-slate-500">Operator Enforced</span>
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
                  Direct Counterparty Settlement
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
                  Operator Bank Holding &amp; Dispatch
                </button>
              </div>
              {effectiveSettlementMode === 'OPERATOR_HOLDING' && paymentConfig?.activeHoldingAccount && (
                <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
                  Funds route into the operator&apos;s holding account (
                  <strong className="font-semibold">{paymentConfig.activeHoldingAccount.label}</strong> ·{' '}
                  <span className="font-mono">{paymentConfig.activeHoldingAccount.accountNumber}</span>) and are
                  dispatched directly to the verified recipient upon confirmation.
                </div>
              )}
            </div>

            {role === 'BUYER' && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={fundImmediately}
                    onChange={(e) => setFundImmediately(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>Lock real funds from my available balance right now</span>
                </label>
                {user && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Available {currency}:{' '}
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {availableInSelectedCurrency.toLocaleString()} {currency}
                    </span>
                    {!fundImmediately && ' · Deal will start unfunded until you lock funds later.'}
                  </p>
                )}
                {insufficientForInstantLock && (
                  <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    Not enough {currency} to lock right now. Deposit more funds first or uncheck to create an unfunded draft deal.
                  </p>
                )}
              </div>
            )}

            {/* Fee & Canonical Hash Summary */}
            <div className="space-y-2 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Principal</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {numericAmount.toLocaleString()} {currency}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>
                  Platform In-App Service Fee ({(inAppFeeRate * 100).toFixed(1)}% deducted from payout)
                </span>
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  -{escrowFee.toLocaleString()} {currency}
                </span>
              </div>
              <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                <span>Net Delivered to Recipient</span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {netDelivered.toLocaleString()} {currency}
                </span>
              </div>
              <div className="pt-1">
                <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <FileCheck2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Locked Deal Safety Code:</span>
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {previewHash}
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || insufficientForInstantLock}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              {submitting
                ? 'Locking Deal...'
                : insufficientForInstantLock
                ? `Deposit ${currency} or Uncheck Instant Lock`
                : 'Create Safe Locked Deal'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
