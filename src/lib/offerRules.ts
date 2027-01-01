export const MIN_OFFER_USDT = 10;
export const DEFAULT_REFERENCE_USDT_ETB = 130;

export type OfferAsset = 'USDT' | 'USDC' | 'ETH' | 'BTC';
export type OfferSide = 'SELL_CRYPTO' | 'BUY_CRYPTO';

export function formatOfferAmount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  return Number(value.toFixed(6)).toString();
}

export function getOfferUsdtEquivalent(params: {
  cryptoAsset: OfferAsset;
  availableCrypto: number;
  priceEtbPerUnit: number;
  referenceUsdtEtb?: number;
}): number {
  const { cryptoAsset, availableCrypto, priceEtbPerUnit } = params;
  if (!Number.isFinite(availableCrypto) || availableCrypto <= 0) return 0;
  if (cryptoAsset === 'USDT' || cryptoAsset === 'USDC') {
    return availableCrypto;
  }
  const refEtb =
    params.referenceUsdtEtb && Number.isFinite(params.referenceUsdtEtb) && params.referenceUsdtEtb > 0
      ? params.referenceUsdtEtb
      : DEFAULT_REFERENCE_USDT_ETB;
  if (!Number.isFinite(priceEtbPerUnit) || priceEtbPerUnit <= 0) return 0;
  return (availableCrypto * priceEtbPerUnit) / refEtb;
}

export function validateOfferMinimums(params: {
  side: OfferSide;
  cryptoAsset: OfferAsset;
  availableCrypto: number;
  priceEtbPerUnit: number;
  availableAssetBalance: number;
  availableUsdtBalance: number;
  referenceUsdtEtb?: number;
  skipBalanceCheck?: boolean;
}): { ok: true } | { ok: false; code: 'BELOW_MIN_OFFER' | 'INSUFFICIENT_BALANCE'; error: string; availableBalance: number; minimumRequired: number; minimumAsset: string } {
  const {
    side,
    cryptoAsset,
    availableCrypto,
    priceEtbPerUnit,
    availableAssetBalance,
    availableUsdtBalance,
    referenceUsdtEtb,
    skipBalanceCheck = false,
  } = params;

  const sideLabel = side === 'SELL_CRYPTO' ? 'sell' : 'buy';
  const usdtEq = getOfferUsdtEquivalent({
    cryptoAsset,
    availableCrypto,
    priceEtbPerUnit,
    referenceUsdtEtb,
  });

  if (cryptoAsset === 'USDT') {
    if (availableCrypto + 1e-8 < MIN_OFFER_USDT) {
      return {
        ok: false,
        code: 'BELOW_MIN_OFFER',
        error: `The minimum to post a ${sideLabel} offer is ${MIN_OFFER_USDT} USDT (you entered ${formatOfferAmount(availableCrypto)} USDT).`,
        availableBalance: side === 'SELL_CRYPTO' ? availableAssetBalance : availableUsdtBalance,
        minimumRequired: MIN_OFFER_USDT,
        minimumAsset: 'USDT',
      };
    }
  } else if (cryptoAsset === 'USDC') {
    if (availableCrypto + 1e-8 < MIN_OFFER_USDT) {
      return {
        ok: false,
        code: 'BELOW_MIN_OFFER',
        error: `The minimum to post a ${sideLabel} offer is ${MIN_OFFER_USDT} USDC (equivalent to ${MIN_OFFER_USDT} USDT).`,
        availableBalance: side === 'SELL_CRYPTO' ? availableAssetBalance : availableUsdtBalance,
        minimumRequired: MIN_OFFER_USDT,
        minimumAsset: 'USDC',
      };
    }
  } else if (usdtEq + 1e-6 < MIN_OFFER_USDT) {
    return {
      ok: false,
      code: 'BELOW_MIN_OFFER',
      error: `The minimum to post a ${sideLabel} offer is ${MIN_OFFER_USDT} USDT worth of ${cryptoAsset}.`,
      availableBalance: side === 'SELL_CRYPTO' ? availableAssetBalance : availableUsdtBalance,
      minimumRequired: MIN_OFFER_USDT,
      minimumAsset: 'USDT',
    };
  }

  if (skipBalanceCheck) {
    return { ok: true };
  }

  if (side === 'SELL_CRYPTO') {
    if (cryptoAsset === 'USDT' && availableAssetBalance + 1e-8 < MIN_OFFER_USDT) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Insufficient balance. The minimum to have to post a sell offer is ${MIN_OFFER_USDT} USDT (you currently have ${formatOfferAmount(availableAssetBalance)} USDT available). Deposit at least ${MIN_OFFER_USDT} USDT first.`,
        availableBalance: availableAssetBalance,
        minimumRequired: MIN_OFFER_USDT,
        minimumAsset: 'USDT',
      };
    }
    if (cryptoAsset === 'USDC' && availableAssetBalance + 1e-8 < MIN_OFFER_USDT) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Insufficient balance. The minimum to have to post a sell offer is ${MIN_OFFER_USDT} USDC (equivalent to ${MIN_OFFER_USDT} USDT; you currently have ${formatOfferAmount(availableAssetBalance)} USDC available). Deposit more first.`,
        availableBalance: availableAssetBalance,
        minimumRequired: MIN_OFFER_USDT,
        minimumAsset: 'USDC',
      };
    }
    if (availableAssetBalance + 1e-8 < availableCrypto) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Insufficient balance. You have ${formatOfferAmount(availableAssetBalance)} ${cryptoAsset} available to sell. Deposit more ${cryptoAsset} first, or lower your offer amount to ${formatOfferAmount(availableAssetBalance)} or less.`,
        availableBalance: availableAssetBalance,
        minimumRequired: Math.max(
          cryptoAsset === 'USDT' || cryptoAsset === 'USDC' ? MIN_OFFER_USDT : 0,
          availableCrypto
        ),
        minimumAsset: cryptoAsset,
      };
    }
  } else {
    if (availableUsdtBalance + 1e-8 < MIN_OFFER_USDT) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Insufficient balance. The minimum to have to post a buy offer is ${MIN_OFFER_USDT} USDT (you currently have ${formatOfferAmount(availableUsdtBalance)} USDT available). Deposit at least ${MIN_OFFER_USDT} USDT first.`,
        availableBalance: availableUsdtBalance,
        minimumRequired: MIN_OFFER_USDT,
        minimumAsset: 'USDT',
      };
    }
  }

  return { ok: true };
}
