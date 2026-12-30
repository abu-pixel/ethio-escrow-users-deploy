import React, { useMemo } from 'react';
import { ArrowDownLeft, ArrowUpRight, Eye, EyeOff, History, Lock } from 'lucide-react';
import type { BalanceBreakdown, CurrencyCode } from '../types/escrow.ts';

interface BalanceHeroPanelProps {
  title?: string;
  subtitle?: string;
  assets?: CurrencyCode[];
  claimableBalances: Partial<Record<CurrencyCode, number>>;
  balanceBreakdown?: BalanceBreakdown | null;
  hideBalances: boolean;
  onToggleHideBalances: () => void;
  showActions?: boolean;
  onDeposit?: () => void;
  onWithdraw?: () => void;
  onHistory?: () => void;
  signedIn: boolean;
  onRequireAuth?: () => void;
  compact?: boolean;
}

const ASSET_LABELS: Record<CurrencyCode, string> = {
  USDT: 'Tether USD',
  USDC: 'USD Coin',
  ETH: 'Ethereum',
  BTC: 'Bitcoin',
  ETB: 'Ethiopian Birr',
};

function formatAmount(amount: number, asset: CurrencyCode): string {
  if (!Number.isFinite(amount)) return '0';
  if (asset === 'BTC' || asset === 'ETH') {
    if (amount === 0) return '0';
    return amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  }
  return amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

export const BalanceHeroPanel: React.FC<BalanceHeroPanelProps> = ({
  title = 'My Wallet Balance',
  subtitle,
  assets = ['USDT', 'USDC', 'ETH', 'BTC', 'ETB'],
  claimableBalances = {},
  balanceBreakdown = null,
  hideBalances,
  onToggleHideBalances,
  showActions = true,
  onDeposit,
  onWithdraw,
  onHistory,
  signedIn,
  onRequireAuth,
  compact = false,
}) => {
  const rows = useMemo(() => {
    return assets.map((asset) => {
      const available = Number(balanceBreakdown?.available?.[asset] ?? claimableBalances[asset] ?? 0);
      const lockedAds = Number(balanceBreakdown?.lockedInOffers?.[asset] ?? 0);
      const lockedTrades = Number(balanceBreakdown?.lockedInEscrows?.[asset] ?? 0);
      const lockedTotal = Number((lockedAds + lockedTrades).toFixed(8));
      const total = Number((available + lockedTotal).toFixed(8));
      return { asset, available, lockedTotal, total };
    });
  }, [assets, balanceBreakdown, claimableBalances]);

  const fundedRows = useMemo(
    () => rows.filter((r) => r.total > 0).sort((a, b) => b.total - a.total),
    [rows]
  );
  const zeroRows = useMemo(() => rows.filter((r) => r.total <= 0), [rows]);

  // Lead with the user's primary funded asset, or USDT when wallet is empty
  const primaryRow = fundedRows[0] || rows[0];
  const secondaryFunded = fundedRows.slice(1);

  return (
    <section
      className={`rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
        compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'
      }`}
    >
      {/* Top Row: Title + Hide/Unhide Toggle + Primary Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {title}
            </span>
            {signedIn && (
              <button
                type="button"
                onClick={onToggleHideBalances}
                aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
                title={hideBalances ? 'Show balances' : 'Hide balances'}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap"
              >
                {hideBalances ? (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>Show</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Hide</span>
                  </>
                )}
              </button>
            )}
          </div>

          {signedIn && primaryRow ? (
            <div className="mt-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="font-display text-4xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-5xl">
                  {hideBalances ? '••••••' : formatAmount(primaryRow.available, primaryRow.asset)}
                </span>
                <span className="font-display text-lg font-semibold text-emerald-700 dark:text-emerald-400 sm:text-xl">
                  {primaryRow.asset}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {primaryRow.available > 0
                    ? `${ASSET_LABELS[primaryRow.asset]} available to trade or withdraw`
                    : subtitle || 'Deposit USDT, USDC, ETH, or BTC with 0% deposit fee'}
                </span>
                {primaryRow.lockedTotal > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-medium text-amber-700 tabular-nums dark:text-amber-400">
                      <Lock className="h-3 w-3" />
                      {hideBalances ? '•••' : formatAmount(primaryRow.lockedTotal, primaryRow.asset)}{' '}
                      {primaryRow.asset} locked in trades
                    </span>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-1.5">
              <div className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
                Sign in to view your balance
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {subtitle || 'Deposit in under 15 seconds with 0% deposit fee and full balance privacy.'}
              </p>
            </div>
          )}
        </div>

        {showActions && (
          <div className="grid grid-cols-3 gap-2 sm:flex sm:shrink-0">
            <button
              type="button"
              onClick={() => (!signedIn ? onRequireAuth?.() : onDeposit?.())}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap"
            >
              <ArrowDownLeft className="h-4 w-4 shrink-0" />
              Deposit
            </button>
            <button
              type="button"
              onClick={() => (!signedIn ? onRequireAuth?.() : onWithdraw?.())}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <ArrowUpRight className="h-4 w-4 shrink-0" />
              Withdraw
            </button>
            <button
              type="button"
              onClick={() => (!signedIn ? onRequireAuth?.() : onHistory?.())}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <History className="h-4 w-4 shrink-0" />
              History
            </button>
          </div>
        )}
      </div>

      {/* Additional Funded Assets (Prominent full-width rows — never buried in a 4-box grid) */}
      {signedIn && secondaryFunded.length > 0 && (
        <div className="mt-5 divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {secondaryFunded.map((row) => (
            <div
              key={row.asset}
              className="flex flex-wrap items-center justify-between gap-2 py-3"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {row.asset}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                    {ASSET_LABELS[row.asset]}
                  </span>
                </div>
                {row.lockedTotal > 0 && (
                  <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 tabular-nums dark:text-amber-400">
                    <Lock className="h-3 w-3" />
                    {hideBalances ? '•••' : formatAmount(row.lockedTotal, row.asset)} locked
                  </div>
                )}
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-white">
                {hideBalances ? '•••••' : formatAmount(row.available, row.asset)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Zero-Balance Assets (Cleanly available in a quiet inline strip, never competing with funded money) */}
      {signedIn && zeroRows.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
            Other assets
          </span>
          {zeroRows.map((row) => (
            <span
              key={row.asset}
              className="inline-flex items-baseline gap-1.5 font-mono text-slate-600 tabular-nums dark:text-slate-400"
            >
              <span className="font-sans font-medium text-slate-700 dark:text-slate-300">
                {row.asset}
              </span>
              <span>{hideBalances ? '••' : '0.00'}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
};
