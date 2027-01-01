import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  History,
  Lock,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { BalanceHeroPanel } from './BalanceHeroPanel.tsx';
import { escrowApi } from '../lib/api.ts';
import { resolvePublicDisplayName } from '../lib/nickname.ts';
import {
  DEFAULT_REFERENCE_USDT_ETB,
  MIN_OFFER_USDT,
  validateOfferMinimums,
} from '../lib/offerRules.ts';
import {
  ETHIOPIAN_PAYMENT_RAILS,
  PAYMENT_RAIL_LABELS,
  type BalanceBreakdown,
  type CurrencyCode,
  type EscrowOrder,
  type P2POffer,
  type PaymentCapabilities,
  type PaymentRail,
  type SettlementMode,
  type UserProfile,
} from '../types/escrow.ts';

interface P2PDeskViewProps {
  offers: P2POffer[];
  user: UserProfile | null;
  token: string | null;
  paymentConfig?: PaymentCapabilities | null;
  claimableBalances?: Partial<Record<CurrencyCode, number>>;
  balanceBreakdown?: BalanceBreakdown | null;
  hideBalances?: boolean;
  onToggleHideBalances?: () => void;
  onRequireAuth: () => void;
  onOrderCreated: (order: EscrowOrder) => void;
  onOfferCreated: (
    offer: P2POffer,
    breakdown?: BalanceBreakdown,
    balances?: Partial<Record<CurrencyCode, number>>
  ) => void;
  onOffersRefresh: () => void;
  onOpenWalletAction?: (view: 'receive' | 'send' | 'history') => void;
}

export const P2PDeskView: React.FC<P2PDeskViewProps> = ({
  offers = [],
  user,
  token,
  paymentConfig,
  claimableBalances = {},
  balanceBreakdown = null,
  hideBalances = false,
  onToggleHideBalances,
  onRequireAuth,
  onOrderCreated,
  onOfferCreated,
  onOffersRefresh,
  onOpenWalletAction,
}) => {
  const safeOffers = useMemo(() => (Array.isArray(offers) ? offers : []), [offers]);
  const [userSide, setUserSide] = useState<'BUY' | 'SELL'>('BUY');
  const [assetFilter, setAssetFilter] = useState<'ALL' | 'USDT' | 'USDC' | 'ETH' | 'BTC'>('ALL');
  const [railFilter, setRailFilter] = useState<'ALL' | PaymentRail>('ALL');
  const [selectedOffer, setSelectedOffer] = useState<P2POffer | null>(null);
  const [cryptoAmountInput, setCryptoAmountInput] = useState('250');
  const [etbAmountInput, setEtbAmountInput] = useState('32875');
  const [selectedRail, setSelectedRail] = useState<PaymentRail>('TELEBIRR');
  const [settlementMode, setSettlementMode] = useState<SettlementMode>(
    paymentConfig?.defaultSettlementMode || 'DIRECT_P2P'
  );
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [showPublishModal, setShowPublishModal] = useState(false);
  const [newSide, setNewSide] = useState<'SELL_CRYPTO' | 'BUY_CRYPTO'>('SELL_CRYPTO');
  const [newAsset, setNewAsset] = useState<'USDT' | 'USDC' | 'ETH' | 'BTC'>('USDT');
  const [newChain, setNewChain] = useState<'Polygon' | 'Arbitrum' | 'Tron TRC-20' | 'Ethereum' | 'BSC'>('Polygon');
  const [newPrice, setNewPrice] = useState('131.60');
  const [newMinEtb, setNewMinEtb] = useState('2500');
  const [newMaxEtb, setNewMaxEtb] = useState('300000');
  const [newAvail, setNewAvail] = useState('2500');
  const [newRails, setNewRails] = useState<PaymentRail[]>(['TELEBIRR', 'CBE_BIRR']);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [needsPriceConfirm, setNeedsPriceConfirm] = useState(false);
  const [confirmExtremePrice, setConfirmExtremePrice] = useState(false);

  const [myOffers, setMyOffers] = useState<P2POffer[]>([]);
  const [showMyOffers, setShowMyOffers] = useState(false);
  const [offerActionNotice, setOfferActionNotice] = useState<string | null>(null);

  useEffect(() => {
    if (token && user) {
      escrowApi
        .getMyP2POffers(token)
        .then((res) => setMyOffers(Array.isArray(res?.offers) ? res.offers : []))
        .catch(() => setMyOffers([]));
    } else {
      setMyOffers([]);
    }
  }, [token, user, safeOffers]);

  const activeTradeCooldownMins = useMemo(() => {
    if (!user?.tradeCooldownUntil) return 0;
    const ms = Date.parse(user.tradeCooldownUntil) - Date.now();
    return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60000) : 0;
  }, [user?.tradeCooldownUntil]);

  const activeWithdrawCooldownHrs = useMemo(() => {
    if (!user?.withdrawCooldownUntil) return 0;
    const ms = Date.parse(user.withdrawCooldownUntil) - Date.now();
    return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 3600000) : 0;
  }, [user?.withdrawCooldownUntil]);

  const selectedAssetAvailable =
    balanceBreakdown?.available?.[newAsset] ?? claimableBalances[newAsset] ?? 0;
  const availableUsdtBalance =
    balanceBreakdown?.available?.USDT ?? claimableBalances.USDT ?? 0;

  const referenceUsdtEtb = useMemo(() => {
    const prices = safeOffers
      .filter((o) => o.cryptoAsset === 'USDT' && o.priceEtbPerUnit > 0)
      .map((o) => o.priceEtbPerUnit)
      .sort((a, b) => a - b);
    if (prices.length === 0) return DEFAULT_REFERENCE_USDT_ETB;
    const mid = Math.floor(prices.length / 2);
    return prices.length % 2 === 1 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  }, [safeOffers]);

  const marketBenchmarks = useMemo(() => {
    const usdtSell = safeOffers.filter((o) => o.cryptoAsset === 'USDT' && o.side === 'SELL_CRYPTO');
    const usdtBuy = safeOffers.filter((o) => o.cryptoAsset === 'USDT' && o.side === 'BUY_CRYPTO');
    const usdcSell = safeOffers.filter((o) => o.cryptoAsset === 'USDC' && o.side === 'SELL_CRYPTO');
    const ethSell = safeOffers.filter((o) => o.cryptoAsset === 'ETH' && o.side === 'SELL_CRYPTO');
    return {
      bestUsdtAsk: usdtSell.length ? Math.min(...usdtSell.map((o) => o.priceEtbPerUnit)) : null,
      bestUsdtBid: usdtBuy.length ? Math.max(...usdtBuy.map((o) => o.priceEtbPerUnit)) : null,
      bestUsdcAsk: usdcSell.length ? Math.min(...usdcSell.map((o) => o.priceEtbPerUnit)) : null,
      bestEthAsk: ethSell.length ? Math.min(...ethSell.map((o) => o.priceEtbPerUnit)) : null,
    };
  }, [safeOffers]);

  const filteredOffers = useMemo(() => {
    const targetMerchantSide = userSide === 'BUY' ? 'SELL_CRYPTO' : 'BUY_CRYPTO';
    return safeOffers.filter((o) => {
      if (o.side !== targetMerchantSide) return false;
      if (assetFilter !== 'ALL' && o.cryptoAsset !== assetFilter) return false;
      const methods = Array.isArray(o.paymentMethods) ? o.paymentMethods : [];
      if (railFilter !== 'ALL' && !methods.includes(railFilter)) return false;
      return true;
    });
  }, [safeOffers, userSide, assetFilter, railFilter]);

  const openTradeDrawer = (offer: P2POffer) => {
    if (!token || !user) {
      onRequireAuth();
      return;
    }
    setSelectedOffer(offer);
    setSelectedRail((Array.isArray(offer.paymentMethods) && offer.paymentMethods[0]) || 'TELEBIRR');
    setSettlementMode(paymentConfig?.defaultSettlementMode || 'DIRECT_P2P');
    const suggestedEtb = Math.max(offer.minEtb, Math.min(offer.maxEtb, 35000));
    const decimals = offer.cryptoAsset === 'ETH' || offer.cryptoAsset === 'BTC' ? 4 : 2;
    const suggestedCrypto = (suggestedEtb / offer.priceEtbPerUnit).toFixed(decimals);
    setCryptoAmountInput(suggestedCrypto);
    setEtbAmountInput((Number(suggestedCrypto) * offer.priceEtbPerUnit).toFixed(2));
    setTradeError(null);
  };

  const handleCryptoChange = (val: string) => {
    setCryptoAmountInput(val);
    if (!selectedOffer) return;
    const num = Number(val);
    if (Number.isFinite(num) && num >= 0) {
      setEtbAmountInput((num * selectedOffer.priceEtbPerUnit).toFixed(2));
    } else {
      setEtbAmountInput('');
    }
  };

  const handleEtbChange = (val: string) => {
    setEtbAmountInput(val);
    if (!selectedOffer) return;
    const num = Number(val);
    if (Number.isFinite(num) && num >= 0) {
      const decimals = selectedOffer.cryptoAsset === 'ETH' || selectedOffer.cryptoAsset === 'BTC' ? 6 : 4;
      setCryptoAmountInput((num / selectedOffer.priceEtbPerUnit).toFixed(decimals));
    } else {
      setCryptoAmountInput('');
    }
  };

  const handleConfirmTrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOffer || !token) return;
    const cryptoAmount = Number(cryptoAmountInput);
    if (!Number.isFinite(cryptoAmount) || cryptoAmount <= 0) {
      setTradeError('Enter a valid crypto amount.');
      return;
    }
    setSubmitting(true);
    setTradeError(null);
    try {
      const res = await escrowApi.createP2POrder(token, {
        offerId: selectedOffer.id,
        cryptoAmount,
        paymentRail: selectedRail,
        settlementMode:
          paymentConfig?.allowUserModeSelection === false
            ? paymentConfig.defaultSettlementMode
            : settlementMode,
      });
      setSelectedOffer(null);
      onOrderCreated(res.escrow);
    } catch (err) {
      setTradeError(err instanceof Error ? err.message : 'Unable to lock P2P escrow');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleNewRail = (rail: PaymentRail) => {
    setNewRails((prev) => {
      if (prev.includes(rail)) {
        return prev.length > 1 ? prev.filter((r) => r !== rail) : prev;
      }
      if (prev.length >= 12) return prev;
      return [...prev, rail];
    });
  };

  const handlePublishOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    const minCheck = validateOfferMinimums({
      side: newSide,
      cryptoAsset: newAsset,
      availableCrypto: Number(newAvail),
      priceEtbPerUnit: Number(newPrice),
      availableAssetBalance: selectedAssetAvailable,
      availableUsdtBalance,
      referenceUsdtEtb,
    });
    if (!minCheck.ok) {
      setPublishError(minCheck.error);
      setNeedsPriceConfirm(false);
      return;
    }
    setSubmitting(true);
    setPublishError(null);
    try {
      const res = await escrowApi.createP2POffer(token, {
        side: newSide,
        cryptoAsset: newAsset,
        chain: newChain,
        priceEtbPerUnit: Number(newPrice),
        minEtb: Number(newMinEtb),
        maxEtb: Number(newMaxEtb),
        availableCrypto: Number(newAvail),
        paymentMethods: newRails,
        confirmExtremePrice: confirmExtremePrice || undefined,
      });
      setShowPublishModal(false);
      setNeedsPriceConfirm(false);
      setConfirmExtremePrice(false);
      setOfferActionNotice(
        res.offer.side === 'SELL_CRYPTO'
          ? `Offer live! ${res.offer.availableCrypto} ${res.offer.cryptoAsset} is safely locked while this ad is listed. Remove the offer anytime to unlock unused funds.`
          : `Buy offer published! Complete trades promptly to keep your account in good standing.`
      );
      onOfferCreated(res.offer, res.balanceBreakdown, res.claimableBalances);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to publish offer';
      setPublishError(msg);
      setNeedsPriceConfirm(msg.includes('Confirm unusual price'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleOffer = async (offer: P2POffer) => {
    if (!token) return;
    setOfferActionNotice(null);
    try {
      await escrowApi.updateP2POffer(token, offer.id, { isActive: !offer.isActive });
      onOffersRefresh();
    } catch (err) {
      setOfferActionNotice(err instanceof Error ? err.message : 'Unable to update offer right now.');
    }
  };

  const handleDeleteOffer = async (offerId: string) => {
    if (!token) return;
    setOfferActionNotice(null);
    try {
      const res = await escrowApi.deleteP2POffer(token, offerId);
      if (res.unlockedCrypto && res.unlockedCrypto > 0) {
        setOfferActionNotice(
          `Offer removed. ${res.unlockedCrypto} ${res.asset || ''} returned straight to your Available balance.`
        );
      } else {
        setOfferActionNotice('Offer removed.');
      }
      onOffersRefresh();
    } catch (err) {
      setOfferActionNotice(err instanceof Error ? err.message : 'Unable to remove offer right now.');
    }
  };

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-slate-900 p-5 text-white shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-200">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" />
              <span>Optional Digital Asset Exchange</span>
              <span aria-hidden="true">·</span>
              <span>Global &amp; Local Payment Rails</span>
            </div>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
              Buy and sell digital assets with locked escrow protection
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-emerald-100/90">
              Need to convert assets alongside your escrow deals? Choose an offer, pay using your preferred rail, and release only after confirming receipt. Posting a buy or sell offer requires at least 10 USDT available.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-200/90 tabular-nums">
              <span>0% Deposit</span>
              <span aria-hidden="true">·</span>
              <span>{Number(((paymentConfig?.cryptoSellerFeeRate ?? 0.01) * 100).toFixed(2))}% In-App Trade</span>
              <span aria-hidden="true">·</span>
              <span>
                {Number(((paymentConfig?.externalTransferFeeRate ?? 0.06) * 100).toFixed(2))}% External Withdrawal (+ gas, up to 48h)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!token) {
                  onRequireAuth();
                  return;
                }
                onOpenWalletAction?.('receive');
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-emerald-950 transition-colors hover:bg-emerald-50 whitespace-nowrap shrink-0"
            >
              <ArrowDownLeft className="h-4 w-4 shrink-0" />
              Deposit
            </button>
            {myOffers.length > 0 && (
              <button
                type="button"
                onClick={() => setShowMyOffers((v) => !v)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20 whitespace-nowrap shrink-0"
              >
                My Offers ({myOffers.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (!token) {
                  onRequireAuth();
                  return;
                }
                setShowPublishModal(true);
                setPublishError(null);
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4 shrink-0" />
              Post Offer
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-white/15 pt-4 text-xs text-emerald-100/90 sm:grid-cols-3">
          <div>
            <span className="font-semibold text-white">01. Real Balance Lock</span>
            <p className="mt-0.5 text-emerald-200/80">
              No trade can go live unless real funds are locked first.
            </p>
          </div>
          <div className="sm:border-x sm:border-white/15 sm:px-4">
            <span className="font-semibold text-white">02. One-Time Transaction ID Guard</span>
            <p className="mt-0.5 text-emerald-200/80">
              Every deposit and payout transaction ID is blocked from reuse everywhere.
            </p>
          </div>
          <div>
            <span className="font-semibold text-white">03. Atomic Settlement</span>
            <p className="mt-0.5 text-emerald-200/80">
              Releases, refunds, and disputes settle once with zero double-pay.
            </p>
          </div>
        </div>
      </section>

      {/* Active Safety Cooldown / Balance Status Banners */}
      {user && activeTradeCooldownMins > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="font-semibold">Temporary Trading Pause:</span> New orders and Buy ads are paused for about{' '}
          <span className="font-mono font-semibold">{activeTradeCooldownMins} min</span> due to recent unpaid order cancellations.
          You can still finish open trades or view your balances.
        </div>
      )}
      {user && activeWithdrawCooldownHrs > 0 && (
        <div className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          <span className="font-semibold">Security Hold on Withdrawals:</span> External withdrawals and transfers are paused for{' '}
          <span className="font-mono font-semibold">{activeWithdrawCooldownHrs} hr</span> ({user.withdrawCooldownReason || 'recent security change'}).
          Trading and deposits work normally.
        </div>
      )}
      {offerActionNotice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span>{offerActionNotice}</span>
          <button
            type="button"
            onClick={() => setOfferActionNotice(null)}
            aria-label="Dismiss notice"
            className="shrink-0 text-emerald-800 hover:text-emerald-950 dark:text-emerald-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Big, Bold Balance Hero (Funded assets prominent, zero-balance assets quiet below, hide/unhide toggle) */}
      <BalanceHeroPanel
        title="My Wallet Balance"
        subtitle="Deposit from Binance, Bybit, OKX, Trust, or MetaMask with 0% fee."
        assets={['USDT', 'USDC', 'ETH', 'BTC']}
        claimableBalances={claimableBalances}
        balanceBreakdown={balanceBreakdown}
        hideBalances={hideBalances}
        onToggleHideBalances={() => onToggleHideBalances?.()}
        signedIn={Boolean(user && token)}
        onRequireAuth={onRequireAuth}
        onDeposit={() => onOpenWalletAction?.('receive')}
        onWithdraw={() => onOpenWalletAction?.('send')}
        onHistory={() => onOpenWalletAction?.('history')}
      />

      {/* Simple 3-Step Safe Trading Strip */}
      <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3">
        <div>
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            01. Crypto is locked first
          </div>
          <p className="mt-0.5 text-slate-600 dark:text-slate-400">
            When you open a trade, the crypto stays frozen safely until Birr is sent.
          </p>
        </div>
        <div className="sm:border-x sm:border-slate-200 sm:px-4 dark:sm:border-slate-800">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            02. Pay with Telebirr or bank
          </div>
          <p className="mt-0.5 text-slate-600 dark:text-slate-400">
            Send the exact Birr amount with the order code and paste the receipt number.
          </p>
        </div>
        <div>
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            03. Check app &amp; release
          </div>
          <p className="mt-0.5 text-slate-600 dark:text-slate-400">
            Seller checks their own bank app (never trust screenshots) and releases crypto.
          </p>
        </div>
      </section>

      {/* Today's Best Prices */}
      <section className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-4">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Best USDT Buy Price</div>
          <div className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {marketBenchmarks.bestUsdtAsk ? `${marketBenchmarks.bestUsdtAsk.toFixed(2)} ETB` : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Best USDT Sell Price</div>
          <div className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {marketBenchmarks.bestUsdtBid ? `${marketBenchmarks.bestUsdtBid.toFixed(2)} ETB` : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Best USDC Buy Price</div>
          <div className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {marketBenchmarks.bestUsdcAsk ? `${marketBenchmarks.bestUsdcAsk.toFixed(2)} ETB` : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Best ETH Buy Price</div>
          <div className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {marketBenchmarks.bestEthAsk ? `${marketBenchmarks.bestEthAsk.toLocaleString()} ETB` : '—'}
          </div>
        </div>
      </section>

      {/* Merchant's Own Offers Management */}
      {showMyOffers && myOffers.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Your Published Exchange Offers
            </h2>
            <button
              type="button"
              onClick={() => setShowMyOffers(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              Hide
            </button>
          </div>
          <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {myOffers.map((offer) => (
              <div
                key={offer.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {offer.side === 'SELL_CRYPTO' ? 'Selling' : 'Buying'} {offer.cryptoAsset} ({offer.chain})
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {' '}
                    · {offer.priceEtbPerUnit} ETB · {offer.availableCrypto} {offer.cryptoAsset}{' '}
                    {offer.side === 'SELL_CRYPTO' && offer.lockedByOffer ? '(locked safely)' : 'avail'} ·{' '}
                    {offer.isActive ? 'Active' : 'Paused'}
                  </span>
                  {offer.side === 'SELL_CRYPTO' && offer.lockedByOffer && offer.availableCrypto > 0 && (
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Remove this offer anytime to return {offer.availableCrypto} {offer.cryptoAsset} straight to Available.
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleOffer(offer)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {offer.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {offer.isActive ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteOffer(offer.id)}
                    aria-label="Delete offer"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Segmented filters */}
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto sm:gap-3">
          <div className="flex w-full rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800 sm:inline-flex sm:w-auto">
            <button
              type="button"
              onClick={() => setUserSide('BUY')}
              className={`min-h-[40px] flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:flex-none sm:px-4 ${
                userSide === 'BUY'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              Buy Crypto
            </button>
            <button
              type="button"
              onClick={() => setUserSide('SELL')}
              className={`min-h-[40px] flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:flex-none sm:px-4 ${
                userSide === 'SELL'
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              Sell Crypto
            </button>
          </div>

          <div className="flex w-full flex-wrap gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800 sm:inline-flex sm:w-auto">
            {(['ALL', 'USDT', 'USDC', 'ETH', 'BTC'] as const).map((asset) => (
              <button
                key={asset}
                type="button"
                onClick={() => setAssetFilter(asset)}
                className={`min-h-[40px] flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:flex-none sm:px-3 ${
                  assetFilter === asset
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {asset === 'ALL' ? 'All Assets' : asset}
              </button>
            ))}
          </div>
        </div>

        <div className="flex w-full flex-col gap-1 sm:w-auto sm:flex-row sm:items-center sm:gap-2">
          <label htmlFor="rail-filter" className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Bank / Wallet:
          </label>
          <select
            id="rail-filter"
            value={railFilter}
            onChange={(e) => setRailFilter(e.target.value as 'ALL' | PaymentRail)}
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:w-auto sm:max-w-[260px]"
          >
            <option value="ALL">All Ethiopian Banks ({ETHIOPIAN_PAYMENT_RAILS.length})</option>
            {ETHIOPIAN_PAYMENT_RAILS.map((rail) => (
              <option key={rail} value={rail}>
                {PAYMENT_RAIL_LABELS[rail]}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Desktop Data Table + Mobile Touch Cards */}
      {filteredOffers.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <ArrowRightLeft className="mx-auto h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-900 dark:text-slate-100">
            {offers.length === 0 ? 'No live offers posted yet' : 'No offers match this filter'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {offers.length === 0
              ? 'Only real verified user offers appear here. Use Post Offer above to list the first live offer.'
              : 'Try picking All Coins, All Banks, or post a new offer.'}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                  <th className="px-5 py-3.5">Seller / Buyer</th>
                  <th className="px-4 py-3.5">Coin</th>
                  <th className="px-4 py-3.5 text-right">Price (Birr)</th>
                  <th className="px-4 py-3.5 text-right">Available / Limits</th>
                  <th className="px-4 py-3.5">Banks / Wallets</th>
                  <th className="px-5 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredOffers.map((offer) => (
                  <tr
                    key={offer.id}
                    className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                        <span>{offer.merchantName}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {offer.completionRate}% completion · {offer.completedTrades} trades · ~
                        {offer.avgReleaseMinutes}m release
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {offer.cryptoAsset}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{offer.chain}</div>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {offer.priceEtbPerUnit.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{' '}
                        ETB
                      </div>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                        {offer.availableCrypto.toLocaleString()} {offer.cryptoAsset}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {offer.minEtb.toLocaleString()} – {offer.maxEtb.toLocaleString()} ETB
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="text-xs text-slate-700 dark:text-slate-300">
                        {(offer.paymentMethods || [])
                          .map((m) => PAYMENT_RAIL_LABELS[m] || m)
                          .join(' · ')}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <button
                        type="button"
                        onClick={() => openTradeDrawer(offer)}
                        className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap"
                      >
                        {userSide === 'BUY' ? `Buy ${offer.cryptoAsset}` : `Sell ${offer.cryptoAsset}`}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {filteredOffers.map((offer) => (
              <div
                key={offer.id}
                className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                      <span>{offer.merchantName}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {offer.completionRate}% · {offer.completedTrades} trades · ~{offer.avgReleaseMinutes}m
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {offer.priceEtbPerUnit.toLocaleString(undefined, { minimumFractionDigits: 2 })} ETB
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {offer.cryptoAsset} · {offer.chain}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  <div>
                    <div className="font-mono tabular-nums">
                      Avail: {offer.availableCrypto.toLocaleString()} {offer.cryptoAsset}
                    </div>
                    <div className="mt-0.5">
                      {(offer.paymentMethods || [])
                        .map((m) => PAYMENT_RAIL_LABELS[m] || m)
                        .join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openTradeDrawer(offer)}
                    className="min-h-[44px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                  >
                    {userSide === 'BUY' ? `Buy ${offer.cryptoAsset}` : `Sell ${offer.cryptoAsset}`}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* P2P Trade Execution Modal with Two-Way Calculator */}
      {selectedOffer && (
        <div
          className="pb-safe pt-safe fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {userSide === 'BUY' ? 'Buy' : 'Sell'} {selectedOffer.cryptoAsset} ({selectedOffer.chain})
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Counterparty: {selectedOffer.merchantName} · {selectedOffer.priceEtbPerUnit} ETB
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOffer(null)}
                aria-label="Close trade modal"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmTrade} className="mt-4 space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <strong className="font-semibold">Stay Safe:</strong>{' '}
                {selectedOffer.side === 'SELL_CRYPTO'
                  ? 'Crypto is locked safely before you send Birr. Never cancel after paying, and only send from your own Telebirr or bank account.'
                  : 'Your crypto stays locked until you check your own Telebirr or bank app and confirm the full Birr payment arrived.'}
              </div>

              {tradeError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  {tradeError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Amount in {selectedOffer.cryptoAsset}
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.0001"
                    max={selectedOffer.availableCrypto}
                    required
                    value={cryptoAmountInput}
                    onChange={(e) => handleCryptoChange(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Amount in Birr (ETB)
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={etbAmountInput}
                    onChange={(e) => handleEtbChange(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  Limits: {selectedOffer.minEtb.toLocaleString()} – {selectedOffer.maxEtb.toLocaleString()} ETB
                </span>
                <span>Available: {selectedOffer.availableCrypto.toLocaleString()} {selectedOffer.cryptoAsset}</span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Choose Bank / Wallet
                </label>
                <select
                  value={selectedRail}
                  onChange={(e) => setSelectedRail(e.target.value as PaymentRail)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {(selectedOffer.paymentMethods || []).map((rail) => (
                    <option key={rail} value={rail}>
                      {PAYMENT_RAIL_LABELS[rail] || rail}
                    </option>
                  ))}
                </select>
              </div>

              {paymentConfig?.allowUserModeSelection !== false && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    How should Birr be paid?
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setSettlementMode('DIRECT_P2P')}
                      className={`min-h-[38px] rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                        settlementMode === 'DIRECT_P2P'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Direct Bank Pay
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettlementMode('OPERATOR_HOLDING')}
                      className={`min-h-[38px] rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                        settlementMode === 'OPERATOR_HOLDING'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Admin Holds Birr
                    </button>
                  </div>
                </div>
              )}

              {(paymentConfig?.allowUserModeSelection === false
                ? paymentConfig.defaultSettlementMode
                : settlementMode) === 'OPERATOR_HOLDING' &&
                paymentConfig?.activeHoldingAccount && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
                    Birr goes safely to Admin holding account ({paymentConfig.activeHoldingAccount.label}:{' '}
                    <span className="font-mono">{paymentConfig.activeHoldingAccount.accountNumber}</span>) until the trade finishes.
                  </div>
                )}

              {(() => {
                const gross = Number(cryptoAmountInput) || 0;
                const feeRate = paymentConfig?.cryptoSellerFeeRate ?? 0.01;
                const sellerFee = Number((gross * feeRate).toFixed(6));
                const netDelivered = Number((gross - sellerFee).toFixed(6));
                return (
                  <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>Trade Amount</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {gross} {selectedOffer.cryptoAsset}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>App Fee ({(feeRate * 100).toFixed(1)}%)</span>
                      <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        -{sellerFee} {selectedOffer.cryptoAsset}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold text-slate-900 dark:border-slate-700 dark:text-slate-100">
                      <span>Buyer Gets</span>
                      <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {netDelivered} {selectedOffer.cryptoAsset}
                      </span>
                    </div>
                  </div>
                );
              })()}

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Lock className="h-4 w-4" />
                {submitting ? 'Starting Trade...' : `Start Safe ${userSide === 'BUY' ? 'Buy' : 'Sell'}`}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Publish P2P Offer Modal */}
      {showPublishModal && (
        <div
          className="pb-safe pt-safe fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Post Exchange Offer
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {newSide === 'SELL_CRYPTO'
                    ? `Minimum ${MIN_OFFER_USDT} USDT required. Your offered ${newAsset} locks safely while this offer is live and unlocks immediately if removed.`
                    : `Minimum ${MIN_OFFER_USDT} USDT available balance required to post a Buy offer. Your balance stays free in your wallet while this ad is live.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                aria-label="Close publish modal"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePublishOffer} className="mt-4 space-y-3">
              {user && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  Shown on this offer as:{' '}
                  <strong className="font-semibold">{resolvePublicDisplayName(user)}</strong>{' '}
                  <span className="text-emerald-800/80 dark:text-emerald-300/80">
                    (your legal name stays private)
                  </span>
                </div>
              )}
              {publishError && (
                <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  <div>{publishError}</div>
                  {needsPriceConfirm && (
                    <label className="flex cursor-pointer items-center gap-2 font-medium text-red-900 dark:text-red-200">
                      <input
                        type="checkbox"
                        checked={confirmExtremePrice}
                        onChange={(e) => setConfirmExtremePrice(e.target.checked)}
                        className="h-4 w-4 rounded border-red-400 text-emerald-700"
                      />
                      Confirm unusual price (I double-checked for typos)
                    </label>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Merchant Side
                  </label>
                  <select
                    value={newSide}
                    onChange={(e) => setNewSide(e.target.value as 'SELL_CRYPTO' | 'BUY_CRYPTO')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="SELL_CRYPTO">Sell Crypto for ETB</option>
                    <option value="BUY_CRYPTO">Buy Crypto with ETB</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Asset
                  </label>
                  <select
                    value={newAsset}
                    onChange={(e) => setNewAsset(e.target.value as 'USDT' | 'USDC' | 'ETH' | 'BTC')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="USDT">USDT</option>
                    <option value="USDC">USDC</option>
                    <option value="ETH">ETH</option>
                    <option value="BTC">BTC</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Settlement Chain
                  </label>
                  <select
                    value={newChain}
                    onChange={(e) =>
                      setNewChain(
                        e.target.value as 'Polygon' | 'Arbitrum' | 'Tron TRC-20' | 'Ethereum' | 'BSC'
                      )
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="Polygon">Polygon</option>
                    <option value="Arbitrum">Arbitrum</option>
                    <option value="Tron TRC-20">Tron TRC-20</option>
                    <option value="Ethereum">Ethereum</option>
                    <option value="BSC">BSC</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Price (ETB per unit)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Min ETB
                  </label>
                  <input
                    type="number"
                    required
                    value={newMinEtb}
                    onChange={(e) => setNewMinEtb(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Max ETB
                  </label>
                  <input
                    type="number"
                    required
                    value={newMaxEtb}
                    onChange={(e) => setNewMaxEtb(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Available ({newAsset})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={newAsset === 'USDT' || newAsset === 'USDC' ? MIN_OFFER_USDT : undefined}
                    required
                    value={newAvail}
                    onChange={(e) => setNewAvail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              {newSide === 'SELL_CRYPTO' && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] ${
                    (newAsset === 'USDT' || newAsset === 'USDC') &&
                    selectedAssetAvailable + 1e-8 < MIN_OFFER_USDT
                      ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                  }`}
                >
                  Your available <span className="font-semibold">{newAsset}</span>:{' '}
                  <span className="font-mono font-semibold tabular-nums">{selectedAssetAvailable}</span>.{' '}
                  {(newAsset === 'USDT' || newAsset === 'USDC') &&
                  selectedAssetAvailable + 1e-8 < MIN_OFFER_USDT
                    ? `Insufficient balance — the minimum to have is ${MIN_OFFER_USDT} ${newAsset}${newAsset === 'USDC' ? ' (equivalent to 10 USDT)' : ''} to post a Sell offer. Deposit more in Wallet first.`
                    : selectedAssetAvailable > 0
                      ? `Minimum offer is ${MIN_OFFER_USDT} USDT (or equivalent). Only the amount you offer gets locked — the rest stays free to trade or withdraw.`
                      : `Deposit ${newAsset} first in Wallet before posting a Sell offer.`}
                </div>
              )}
              {newSide === 'BUY_CRYPTO' && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] ${
                    availableUsdtBalance + 1e-8 < MIN_OFFER_USDT
                      ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  Your available <span className="font-semibold">USDT</span>:{' '}
                  <span className="font-mono font-semibold tabular-nums">{availableUsdtBalance}</span>.{' '}
                  {availableUsdtBalance + 1e-8 < MIN_OFFER_USDT ? (
                    <span>
                      Insufficient balance — the minimum to have is{' '}
                      <strong>{MIN_OFFER_USDT} USDT</strong> to post a Buy offer. Deposit at least{' '}
                      {MIN_OFFER_USDT} USDT in Wallet first.
                    </span>
                  ) : (
                    <span>
                      Your balance meets the <strong>{MIN_OFFER_USDT} USDT minimum</strong> and stays
                      free in your wallet. Buyers have <span className="font-semibold">30 minutes</span>{' '}
                      to pay from an account in their own name.
                    </span>
                  )}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Accepted Ethiopian Payment Rails ({newRails.length}/12 selected)
                  </label>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    All Ethiopian banks &amp; wallets supported
                  </span>
                </div>
                <div className="mt-1.5 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                  {ETHIOPIAN_PAYMENT_RAILS.map((rail) => {
                    const active = newRails.includes(rail);
                    const disabled = !active && newRails.length >= 12;
                    return (
                      <button
                        key={rail}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleNewRail(rail)}
                        className={`min-h-[34px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                          active
                            ? 'border-emerald-700 bg-emerald-700 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {PAYMENT_RAIL_LABELS[rail]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="mt-2 flex min-h-[44px] w-full items-center justify-center rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {submitting ? 'Publishing...' : 'Publish Offer to Orderbook'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
