import { getNetworkWithdrawalPolicy } from './cryptoFees.ts';
import type { CryptoAppId, CryptoTransferNetwork } from '../types/escrow.ts';

export interface DepositNetworkRecommendation {
  network: CryptoTransferNetwork;
  tier: 'BEST' | 'LOW' | 'MODERATE' | 'HIGH';
  badgeLabel: string;
  feeSummary: string;
  sortRank: number;
  helperTip: string;
}

/**
 * Real-world fee guidance derived from the platform's own withdrawal/gas policy table
 * so deposit recommendations stay aligned with actual network costs.
 */
export function getDepositNetworkRecommendation(
  network: CryptoTransferNetwork
): DepositNetworkRecommendation {
  const policy = getNetworkWithdrawalPolicy(network);
  switch (network) {
    case 'BASE':
      return {
        network,
        tier: 'BEST',
        badgeLabel: 'Recommended · Lowest Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 1,
        helperTip: 'Fastest & cheapest option for USDC and ETH deposits.',
      };
    case 'POLYGON':
      return {
        network,
        tier: 'BEST',
        badgeLabel: 'Recommended · Lowest Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 2,
        helperTip: 'Very cheap fees for USDT, USDC, and ETH from most exchanges.',
      };
    case 'ARBITRUM':
      return {
        network,
        tier: 'LOW',
        badgeLabel: 'Recommended · Low Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 3,
        helperTip: 'Low Layer-2 gas fee and quick confirmations.',
      };
    case 'BSC':
      return {
        network,
        tier: 'LOW',
        badgeLabel: 'Low Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 4,
        helperTip: 'Widely supported on Binance, Bybit, Bitget & Trust Wallet.',
      };
    case 'SOLANA':
      return {
        network,
        tier: 'LOW',
        badgeLabel: 'Low Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 5,
        helperTip: 'Fast confirmations and very low network fee.',
      };
    case 'TON':
      return {
        network,
        tier: 'LOW',
        badgeLabel: 'Low Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 6,
        helperTip: 'Low fee for USDT transfers on TON.',
      };
    case 'TRON_TRC20':
      return {
        network,
        tier: 'MODERATE',
        badgeLabel: 'Higher Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)} est. gas`,
        sortRank: 7,
        helperTip: 'Reliable, but Polygon or BSC costs less for small amounts.',
      };
    case 'ETHEREUM':
      return {
        network,
        tier: 'HIGH',
        badgeLabel: 'High Gas Fee',
        feeSummary: `~$${policy.gasFeeStable.toFixed(2)}+ est. gas`,
        sortRank: 8,
        helperTip: 'Avoid for small amounts — Base, Polygon, or Arbitrum saves fees.',
      };
    case 'BITCOIN':
    default:
      return {
        network,
        tier: 'MODERATE',
        badgeLabel: 'Miner Fee Applies',
        feeSummary: 'BTC network fee',
        sortRank: 9,
        helperTip: 'Standard Bitcoin network confirmations required.',
      };
  }
}

export interface ExchangeTxidGuide {
  title: string;
  steps: [string, string, string];
  note?: string;
}

const DEFAULT_EXCHANGE_GUIDE: ExchangeTxidGuide = {
  title: 'Where to find your transaction ID',
  steps: [
    'Open your exchange or wallet and go to Withdrawal History.',
    'Tap the transfer you just sent to us.',
    'Copy the transaction ID (or the explorer link) and paste it here.',
  ],
};

const EXCHANGE_TXID_GUIDES: Partial<Record<CryptoAppId, ExchangeTxidGuide>> = {
  BINANCE: {
    title: 'Find your transaction ID in Binance',
    steps: [
      'Open Assets → Spot → History (clock icon) → Withdraw.',
      'Tap the transfer you just sent to this address.',
      'Tap Copy next to your transaction ID (not Order ID) and paste it below.',
    ],
    note: 'You can paste the ID alone or the full BscScan / Tronscan / Polygonscan link.',
  },
  BYBIT: {
    title: 'Find your transaction ID in Bybit',
    steps: [
      'Open Assets → Funding → Withdrawal Records.',
      'Tap your recent transfer once it shows Completed.',
      'Copy the long transaction ID (letters & numbers) and paste it below.',
    ],
  },
  OKX: {
    title: 'Find your transaction ID in OKX',
    steps: [
      'Open Assets → Funding → Transaction history → Withdrawals.',
      'Tap your withdrawal to open its details.',
      'Copy the transaction ID and paste it below.',
    ],
  },
  KUCOIN: {
    title: 'Find your transaction ID in KuCoin',
    steps: [
      'Open Assets → Funding → History → Withdraw.',
      'Select the transfer you just completed.',
      'Copy the transaction ID (sometimes labeled Hash) and paste it below.',
    ],
  },
  MEXC: {
    title: 'Find your transaction ID in MEXC',
    steps: [
      'Open Wallets → History icon → Withdraw.',
      'Tap the completed withdrawal entry.',
      'Copy the transaction ID (not the internal order number) and paste it below.',
    ],
  },
  BITGET: {
    title: 'Find your transaction ID in Bitget',
    steps: [
      'Open Assets → History → Withdrawals.',
      'Tap the withdrawal details screen.',
      'Copy the transaction ID and paste it below.',
    ],
  },
  GATEIO: {
    title: 'Find your transaction ID in Gate.io',
    steps: [
      'Open Wallet → Spot → History → Withdrawals.',
      'Tap your transfer to open details.',
      'Copy the transaction ID and paste it below.',
    ],
  },
  TRUST_WALLET: {
    title: 'Find your transaction ID in Trust Wallet',
    steps: [
      'Tap the coin you sent (USDT / USDC / ETH).',
      'Tap the latest outgoing transfer in the list.',
      'Tap More Details → copy the link or transaction ID and paste it below.',
    ],
    note: 'You can paste the full explorer link — we pull out your transaction ID automatically.',
  },
  METAMASK: {
    title: 'Find your transaction ID in MetaMask',
    steps: [
      'Open the Activity tab inside MetaMask.',
      'Tap the confirmed send transaction.',
      'Tap Copy Transaction ID (or the explorer link) and paste it below.',
    ],
  },
  COINBASE: {
    title: 'Find your transaction ID in Coinbase',
    steps: [
      'Open Assets and pick the coin you sent.',
      'Tap the withdrawal under Recent Transactions.',
      'Copy the transaction ID (or explorer link) and paste it below.',
    ],
  },
  COINBASE_WALLET: {
    title: 'Find your transaction ID in Coinbase Wallet',
    steps: [
      'Tap the clock (Transactions) icon.',
      'Select the send you just confirmed.',
      'Copy the transaction ID or share link and paste it below.',
    ],
  },
  RABBY: {
    title: 'Find your transaction ID in Rabby Wallet',
    steps: [
      'Open Transactions inside Rabby.',
      'Click the latest outgoing send.',
      'Copy the transaction ID or explorer link and paste it below.',
    ],
  },
  TELEGRAM_WALLET: {
    title: 'Find your transaction ID in Telegram Wallet',
    steps: [
      'Open Wallet → Transaction History.',
      'Tap the outgoing transfer.',
      'Copy the transaction ID or explorer link and paste it below.',
    ],
  },
  KRAKEN: {
    title: 'Find your transaction ID in Kraken',
    steps: [
      'Open Portfolio → History → Withdrawals.',
      'Tap your completed withdrawal.',
      'Copy the transaction ID and paste it below.',
    ],
  },
};

export function getExchangeTxidGuide(appId: CryptoAppId): ExchangeTxidGuide {
  return EXCHANGE_TXID_GUIDES[appId] || DEFAULT_EXCHANGE_GUIDE;
}

export function formatHiddenBalance(visible: boolean, value: string): string {
  return visible ? value : '••••••';
}
