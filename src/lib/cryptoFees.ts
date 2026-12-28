import type { CryptoTransferNetwork, CurrencyCode } from '../types/escrow.ts';

export const DEFAULT_IN_APP_FEE_RATE = 0.01; // 1.0% balanced in-app P2P / escrow / peer transfer fee
export const DEFAULT_EXTERNAL_FEE_RATE = 0.06; // 6.0% external withdrawal / send-out fee

export interface NetworkWithdrawalFeePolicy {
  network: CryptoTransferNetwork;
  /** Flat gas buffer charged on stablecoin withdrawals (USDT / USDC) to protect treasury gas costs */
  gasFeeStable: number;
  /** Minimum gross withdrawal amount for stablecoins (USDT / USDC) on this network */
  minWithdrawStable: number;
  /** Flat gas buffer charged when withdrawing native ETH on this network */
  gasFeeEth?: number;
  /** Minimum gross withdrawal amount for ETH on this network */
  minWithdrawEth?: number;
  /** Flat gas buffer charged when withdrawing BTC on Bitcoin Mainnet */
  gasFeeBtc?: number;
  /** Minimum gross withdrawal amount for BTC on Bitcoin Mainnet */
  minWithdrawBtc?: number;
  /** Plain-language tip shown to users when selecting this network */
  gasNote: string;
}

export const EXTERNAL_NETWORK_FEE_POLICIES: Record<CryptoTransferNetwork, NetworkWithdrawalFeePolicy> = {
  BASE: {
    network: 'BASE',
    gasFeeStable: 0.1,
    minWithdrawStable: 2,
    gasFeeEth: 0.0001,
    minWithdrawEth: 0.001,
    gasNote: 'Lowest gas network (recommended for small withdrawals).',
  },
  POLYGON: {
    network: 'POLYGON',
    gasFeeStable: 0.1,
    minWithdrawStable: 2,
    gasFeeEth: 0.0001,
    minWithdrawEth: 0.001,
    gasNote: 'Low gas network (recommended for small withdrawals).',
  },
  SOLANA: {
    network: 'SOLANA',
    gasFeeStable: 0.1,
    minWithdrawStable: 2,
    gasNote: 'Low gas network.',
  },
  ARBITRUM: {
    network: 'ARBITRUM',
    gasFeeStable: 0.15,
    minWithdrawStable: 2,
    gasFeeEth: 0.0001,
    minWithdrawEth: 0.001,
    gasNote: 'Low L2 gas network.',
  },
  BSC: {
    network: 'BSC',
    gasFeeStable: 0.15,
    minWithdrawStable: 2,
    gasFeeEth: 0.0001,
    minWithdrawEth: 0.001,
    gasNote: 'Low BEP-20 gas network.',
  },
  TON: {
    network: 'TON',
    gasFeeStable: 0.15,
    minWithdrawStable: 2,
    gasNote: 'Low TON gas network.',
  },
  TRON_TRC20: {
    network: 'TRON_TRC20',
    gasFeeStable: 2.5,
    minWithdrawStable: 10,
    gasNote: 'TRC-20 TRX gas is higher — Base or Polygon is cheaper for small amounts.',
  },
  ETHEREUM: {
    network: 'ETHEREUM',
    gasFeeStable: 3.5,
    minWithdrawStable: 15,
    gasFeeEth: 0.0012,
    minWithdrawEth: 0.005,
    gasNote: 'Ethereum gas is high — Base or Polygon is much cheaper for small amounts.',
  },
  BITCOIN: {
    network: 'BITCOIN',
    gasFeeStable: 0,
    minWithdrawStable: 0,
    gasFeeBtc: 0.00005,
    minWithdrawBtc: 0.0002,
    gasNote: 'Bitcoin network miner fee applies on withdrawals.',
  },
};

export function getNetworkWithdrawalPolicy(network: CryptoTransferNetwork): NetworkWithdrawalFeePolicy {
  return EXTERNAL_NETWORK_FEE_POLICIES[network] || EXTERNAL_NETWORK_FEE_POLICIES.POLYGON;
}

export function getNetworkGasFeeAndMin(
  network: CryptoTransferNetwork,
  currency: CurrencyCode
): { gasFee: number; minWithdraw: number; gasNote: string } {
  const policy = getNetworkWithdrawalPolicy(network);
  if (currency === 'ETB') {
    return { gasFee: 0, minWithdraw: 1, gasNote: '' };
  }
  if (currency === 'BTC') {
    return {
      gasFee: policy.gasFeeBtc ?? 0.00005,
      minWithdraw: policy.minWithdrawBtc ?? 0.0002,
      gasNote: policy.gasNote,
    };
  }
  if (currency === 'ETH') {
    return {
      gasFee: policy.gasFeeEth ?? 0.0001,
      minWithdraw: policy.minWithdrawEth ?? 0.001,
      gasNote: policy.gasNote,
    };
  }
  return {
    gasFee: policy.gasFeeStable,
    minWithdraw: policy.minWithdrawStable,
    gasNote: policy.gasNote,
  };
}

export interface ExternalWithdrawalQuote {
  currency: CurrencyCode;
  network: CryptoTransferNetwork;
  grossAmount: number;
  feeRate: number;
  serviceFeeAmount: number;
  networkFeeAmount: number;
  totalFeeAmount: number;
  netAmount: number;
  minWithdrawAmount: number;
  gasNote: string;
  valid: boolean;
  errorCode?: 'BELOW_MINIMUM' | 'AMOUNT_TOO_SMALL';
  errorMessage?: string;
}

export function calculateExternalWithdrawalQuote(input: {
  currency: CurrencyCode;
  network: CryptoTransferNetwork;
  grossAmount: number;
  feeRate: number;
}): ExternalWithdrawalQuote {
  const safeRate = Math.max(0, Math.min(0.25, Number.isFinite(input.feeRate) ? input.feeRate : DEFAULT_EXTERNAL_FEE_RATE));
  const grossAmount = Number(Math.max(0, Number.isFinite(input.grossAmount) ? input.grossAmount : 0).toFixed(8));
  const { gasFee, minWithdraw, gasNote } = getNetworkGasFeeAndMin(input.network, input.currency);

  const serviceFeeAmount = Number((grossAmount * safeRate).toFixed(8));
  const networkFeeAmount = Number(gasFee.toFixed(8));
  const totalFeeAmount = Number((serviceFeeAmount + networkFeeAmount).toFixed(8));
  const netAmount = Number((grossAmount - totalFeeAmount).toFixed(8));

  if (grossAmount > 0 && grossAmount + 1e-12 < minWithdraw) {
    return {
      currency: input.currency,
      network: input.network,
      grossAmount,
      feeRate: safeRate,
      serviceFeeAmount,
      networkFeeAmount,
      totalFeeAmount,
      netAmount: Math.max(0, netAmount),
      minWithdrawAmount: minWithdraw,
      gasNote,
      valid: false,
      errorCode: 'BELOW_MINIMUM',
      errorMessage: `Minimum withdrawal on ${input.network.replace(/_/g, ' ')} is ${minWithdraw} ${input.currency} (covers the ${networkFeeAmount} ${input.currency} network gas fee).`,
    };
  }

  if (grossAmount > 0 && netAmount <= 0) {
    return {
      currency: input.currency,
      network: input.network,
      grossAmount,
      feeRate: safeRate,
      serviceFeeAmount,
      networkFeeAmount,
      totalFeeAmount,
      netAmount: 0,
      minWithdrawAmount: minWithdraw,
      gasNote,
      valid: false,
      errorCode: 'AMOUNT_TOO_SMALL',
      errorMessage: `Withdrawal amount is too small after the ${(safeRate * 100).toFixed(1)}% fee and ${networkFeeAmount} ${input.currency} network gas fee.`,
    };
  }

  return {
    currency: input.currency,
    network: input.network,
    grossAmount,
    feeRate: safeRate,
    serviceFeeAmount,
    networkFeeAmount,
    totalFeeAmount,
    netAmount: Math.max(0, netAmount),
    minWithdrawAmount: minWithdraw,
    gasNote,
    valid: grossAmount > 0,
  };
}
