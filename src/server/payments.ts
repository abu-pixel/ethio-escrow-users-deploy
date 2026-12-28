import crypto from 'crypto';
import {
  createPublicClient,
  decodeEventLog,
  fallback,
  formatUnits,
  http,
  isAddress,
  type Address,
  type Chain,
} from 'viem';
import { arbitrum, base, polygon, polygonAmoy } from 'viem/chains';
import { validateAndNormalizeCryptoAddress } from '../lib/cryptoAddress.ts';
import { DEFAULT_EXTERNAL_FEE_RATE } from '../lib/cryptoFees.ts';
import { getActiveHoldingAccount, getAdminSettings } from './store.ts';
import type { CryptoTransferNetwork, CurrencyCode, EvmChainName, PaymentRail } from './types.ts';
import type { DepositNetworkStatus } from '../types/escrow.ts';

export interface ChainRuntimeConfig {
  name: EvmChainName;
  chainId: number;
  nativeSymbol: string;
  rpcUrls: string[];
  explorerUrl: string;
  vaultAddress: string | null;
  tokens: {
    USDT?: string;
    USDC?: string;
  };
  viemChain: Chain;
}

const ERC20_TRANSFER_ABI = [
  {
    type: 'event',
    name: 'Transfer',
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'value', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
] as const;

function buildRpcList(envOverride: string | undefined, defaults: string[]): string[] {
  const list = [envOverride?.trim(), ...defaults].filter(
    (u): u is string => Boolean(u && u.startsWith('http'))
  );
  return Array.from(new Set(list));
}

const CHAIN_REGISTRY: Record<EvmChainName, ChainRuntimeConfig> = {
  Polygon: {
    name: 'Polygon',
    chainId: 137,
    nativeSymbol: 'POL',
    rpcUrls: buildRpcList(process.env.POLYGON_RPC_URL, [
      'https://polygon-bor-rpc.publicnode.com',
      'https://polygon.drpc.org',
      'https://polygon.llamarpc.com',
    ]),
    explorerUrl: 'https://polygonscan.com',
    vaultAddress:
      process.env.VAULT_ADDRESS_POLYGON && isAddress(process.env.VAULT_ADDRESS_POLYGON)
        ? process.env.VAULT_ADDRESS_POLYGON
        : null,
    tokens: {
      USDT: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
      USDC: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
    },
    viemChain: polygon,
  },
  Arbitrum: {
    name: 'Arbitrum',
    chainId: 42161,
    nativeSymbol: 'ETH',
    rpcUrls: buildRpcList(process.env.ARBITRUM_RPC_URL, [
      'https://arbitrum-one-rpc.publicnode.com',
      'https://arb1.arbitrum.io/rpc',
      'https://arbitrum.drpc.org',
    ]),
    explorerUrl: 'https://arbiscan.io',
    vaultAddress:
      process.env.VAULT_ADDRESS_ARBITRUM && isAddress(process.env.VAULT_ADDRESS_ARBITRUM)
        ? process.env.VAULT_ADDRESS_ARBITRUM
        : null,
    tokens: {
      USDT: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
      USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    },
    viemChain: arbitrum,
  },
  Base: {
    name: 'Base',
    chainId: 8453,
    nativeSymbol: 'ETH',
    rpcUrls: buildRpcList(process.env.BASE_RPC_URL, [
      'https://base-rpc.publicnode.com',
      'https://mainnet.base.org',
      'https://base.drpc.org',
    ]),
    explorerUrl: 'https://basescan.org',
    vaultAddress:
      process.env.VAULT_ADDRESS_BASE && isAddress(process.env.VAULT_ADDRESS_BASE)
        ? process.env.VAULT_ADDRESS_BASE
        : null,
    tokens: {
      USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    },
    viemChain: base,
  },
  'Polygon Amoy': {
    name: 'Polygon Amoy',
    chainId: 80002,
    nativeSymbol: 'POL',
    rpcUrls: buildRpcList(process.env.POLYGON_AMOY_RPC_URL, [
      'https://polygon-amoy-bor-rpc.publicnode.com',
      'https://rpc-amoy.polygon.technology',
      'https://polygon-amoy.drpc.org',
    ]),
    explorerUrl: 'https://amoy.polygonscan.com',
    vaultAddress:
      process.env.VAULT_ADDRESS_POLYGON_AMOY && isAddress(process.env.VAULT_ADDRESS_POLYGON_AMOY)
        ? process.env.VAULT_ADDRESS_POLYGON_AMOY
        : null,
    tokens: {},
    viemChain: polygonAmoy,
  },
};

function createChainPublicClient(cfg: ChainRuntimeConfig) {
  return createPublicClient({
    chain: cfg.viemChain,
    transport: fallback(cfg.rpcUrls.map((url) => http(url, { timeout: 8_000 }))),
  });
}

function isTestnetsEnabled(): boolean {
  return process.env.ETHIO_ESCROW_ALLOW_TESTNETS === 'true';
}

export function getPublicPaymentCapabilities() {
  const allowTestnets = isTestnetsEnabled();
  const chains = Object.values(CHAIN_REGISTRY)
    .filter((c) => allowTestnets || c.name !== 'Polygon Amoy')
    .map((c) => ({
      name: c.name,
      chainId: c.chainId,
      nativeSymbol: c.nativeSymbol,
      explorerUrl: c.explorerUrl,
      vaultAddress: c.vaultAddress,
      tokens: c.tokens,
    }));
  const adminCfg = getAdminSettings();
  const activeHolding = getActiveHoldingAccount();

  return {
    smsWebhookConfigured: Boolean(
      process.env.ETHIO_ESCROW_WEBHOOK_SECRET &&
        process.env.ETHIO_ESCROW_WEBHOOK_SECRET.trim().length >= 8
    ),
    defaultChain: 'Polygon' as EvmChainName,
    chains,
    defaultSettlementMode: adminCfg.defaultSettlementMode,
    allowUserModeSelection: adminCfg.allowUserModeSelection,
    cryptoSellerFeeRate: adminCfg.cryptoSellerFeeRate,
    externalTransferFeeRate: adminCfg.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE,
    platformFrozen: Boolean(adminCfg.platformFrozen),
    platformFreezeReason: adminCfg.platformFreezeReason || '',
    allowSandboxDemo: Boolean(adminCfg.allowSandboxDemo),
    activeHoldingAccount: activeHolding,
    depositNetworks: getConfiguredDepositNetworks(false),
  };
}

export function getReadinessSummary() {
  const liveNetworks = getConfiguredDepositNetworks(false)
    .filter((n) => n.configured)
    .map((n) => n.network);
  const adminCfg = getAdminSettings();
  return {
    databaseMode: process.env.DATABASE_URL?.trim() ? 'postgres' : 'sqlite-local',
    depositNetworksLiveCount: liveNetworks.length,
    depositNetworksLive: liveNetworks,
    smsWebhookConfigured: Boolean(
      process.env.ETHIO_ESCROW_WEBHOOK_SECRET &&
        process.env.ETHIO_ESCROW_WEBHOOK_SECRET.trim().length >= 8
    ),
    demoModeEnabled: Boolean(adminCfg.allowSandboxDemo),
    testnetsEnabled: isTestnetsEnabled(),
  };
}

const DEPOSIT_NETWORK_ENV_KEYS: Record<CryptoTransferNetwork, { label: string; envKey: string; prefix: DepositNetworkStatus['addressPrefix']; autoVerify: boolean }> = {
  TRON_TRC20: {
    label: 'TRON (TRC-20)',
    envKey: 'ETHIO_ESCROW_DEPOSIT_TRON_TRC20',
    prefix: 'T',
    autoVerify: true,
  },
  POLYGON: {
    label: 'Polygon (PoS)',
    envKey: 'ETHIO_ESCROW_DEPOSIT_POLYGON',
    prefix: '0x',
    autoVerify: true,
  },
  BSC: {
    label: 'BNB Smart Chain (BEP-20)',
    envKey: 'ETHIO_ESCROW_DEPOSIT_BSC',
    prefix: '0x',
    autoVerify: true,
  },
  ARBITRUM: {
    label: 'Arbitrum One',
    envKey: 'ETHIO_ESCROW_DEPOSIT_ARBITRUM',
    prefix: '0x',
    autoVerify: true,
  },
  BASE: {
    label: 'Base',
    envKey: 'ETHIO_ESCROW_DEPOSIT_BASE',
    prefix: '0x',
    autoVerify: true,
  },
  ETHEREUM: {
    label: 'Ethereum (ERC-20)',
    envKey: 'ETHIO_ESCROW_DEPOSIT_ETHEREUM',
    prefix: '0x',
    autoVerify: true,
  },
  BITCOIN: {
    label: 'Bitcoin (Native)',
    envKey: 'ETHIO_ESCROW_DEPOSIT_BITCOIN',
    prefix: 'bc1',
    autoVerify: false,
  },
  TON: {
    label: 'TON Network',
    envKey: 'ETHIO_ESCROW_DEPOSIT_TON',
    prefix: 'UQ/EQ',
    autoVerify: false,
  },
  SOLANA: {
    label: 'Solana (SPL)',
    envKey: 'ETHIO_ESCROW_DEPOSIT_SOLANA',
    prefix: 'Base58',
    autoVerify: false,
  },
};

function maskAddressPreview(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

/**
 * Returns the real platform deposit address ONLY if explicitly configured in environment variables
 * and valid for the requested network. NEVER generates fake or keyless fallback addresses.
 */
export function getPlatformDepositAddress(network: CryptoTransferNetwork): string | null {
  const meta = DEPOSIT_NETWORK_ENV_KEYS[network];
  if (!meta) return null;
  const envVal = process.env[meta.envKey]?.trim();
  if (!envVal) return null;
  const check = validateAndNormalizeCryptoAddress(envVal, network);
  if (!check.valid || !check.normalizedAddress) return null;
  return check.normalizedAddress;
}

export function getSupportedDepositAssets(
  network: CryptoTransferNetwork
): Array<Exclude<CurrencyCode, 'ETB'>> {
  if (network === 'TRON_TRC20') return ['USDT', 'USDC'];
  if (network === 'POLYGON') return ['USDT', 'USDC'];
  if (network === 'BSC') return ['USDT', 'USDC'];
  if (network === 'ARBITRUM') return ['USDT', 'USDC', 'ETH'];
  if (network === 'BASE') return ['USDC', 'ETH'];
  if (network === 'ETHEREUM') return ['USDT', 'USDC', 'ETH'];
  return [];
}

/**
 * Checks whether a candidate wallet address matches ANY configured real platform treasury deposit
 * address (across all EVM chains when checking an EVM address). Used to block users from binding
 * the platform's own treasury address as their personal wallet or withdrawal destination.
 */
export function isConfiguredPlatformDepositAddress(
  rawAddress: string,
  network?: CryptoTransferNetwork
): boolean {
  const trimmed = rawAddress.trim();
  if (!trimmed) return false;
  const isEvmCandidate = /^0x[a-fA-F0-9]{40}$/.test(trimmed);
  const candidateLower = trimmed.toLowerCase();

  for (const key of Object.keys(DEPOSIT_NETWORK_ENV_KEYS) as CryptoTransferNetwork[]) {
    const treasury = getPlatformDepositAddress(key);
    if (!treasury) continue;
    const isEvmTreasury = /^0x[a-fA-F0-9]{40}$/.test(treasury);
    if (isEvmCandidate && isEvmTreasury) {
      if (treasury.toLowerCase() === candidateLower) return true;
      continue;
    }
    if ((!network || key === network) && treasury === trimmed) return true;
  }
  return false;
}

export function getConfiguredDepositNetworks(includeFullPreview = false): DepositNetworkStatus[] {
  return (Object.keys(DEPOSIT_NETWORK_ENV_KEYS) as CryptoTransferNetwork[]).map((network) => {
    const meta = DEPOSIT_NETWORK_ENV_KEYS[network];
    const addr = getPlatformDepositAddress(network);
    return {
      network,
      label: meta.label,
      envKey: meta.envKey,
      configured: Boolean(addr),
      autoVerifySupported: meta.autoVerify,
      supportedDepositAssets: getSupportedDepositAssets(network),
      addressPrefix: meta.prefix,
      ...(addr ? { depositAddressPreview: includeFullPreview ? addr : maskAddressPreview(addr) } : {}),
    };
  });
}

const TRON_OFFICIAL_TOKEN_CONTRACTS: Partial<Record<CurrencyCode, { address: string; decimals: number }>> = {
  USDT: { address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6 },
  USDC: { address: 'TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8', decimals: 6 },
};

const DEPOSIT_EVM_RPCS: Partial<Record<CryptoTransferNetwork, {
  chainId: number;
  rpcUrls: string[];
  explorerUrl: string;
  tokens: Partial<Record<CurrencyCode, { address: string; decimals: number }>>;
}>> = {
  POLYGON: {
    chainId: 137,
    rpcUrls: CHAIN_REGISTRY.Polygon.rpcUrls,
    explorerUrl: 'https://polygonscan.com',
    tokens: {
      USDT: { address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 },
      USDC: { address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
    },
  },
  ARBITRUM: {
    chainId: 42161,
    rpcUrls: CHAIN_REGISTRY.Arbitrum.rpcUrls,
    explorerUrl: 'https://arbiscan.io',
    tokens: {
      USDT: { address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
      USDC: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
    },
  },
  BASE: {
    chainId: 8453,
    rpcUrls: CHAIN_REGISTRY.Base.rpcUrls,
    explorerUrl: 'https://basescan.org',
    tokens: {
      USDC: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
    },
  },
  BSC: {
    chainId: 56,
    rpcUrls: buildRpcList(process.env.BSC_RPC_URL, [
      'https://bsc-rpc.publicnode.com',
      'https://bsc-dataseed.binance.org',
      'https://bsc.drpc.org',
    ]),
    explorerUrl: 'https://bscscan.com',
    tokens: {
      USDT: { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      USDC: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
    },
  },
  ETHEREUM: {
    chainId: 1,
    rpcUrls: buildRpcList(process.env.ETHEREUM_RPC_URL, [
      'https://ethereum-rpc.publicnode.com',
      'https://eth.drpc.org',
    ]),
    explorerUrl: 'https://etherscan.io',
    tokens: {
      USDT: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
      USDC: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
    },
  },
};

function tronHexToBase58(hexAddr: string): string | null {
  const clean = hexAddr.trim().toLowerCase().replace(/^0x/, '');
  const payloadHex = clean.length === 40 ? `41${clean}` : clean.length === 42 && clean.startsWith('41') ? clean : null;
  if (!payloadHex || !/^[0-9a-f]{42}$/.test(payloadHex)) return null;
  const payload = Buffer.from(payloadHex, 'hex');
  const hash1 = crypto.createHash('sha256').update(payload).digest();
  const hash2 = crypto.createHash('sha256').update(hash1).digest();
  const full = Buffer.concat([payload, hash2.subarray(0, 4)]);
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let value = BigInt('0x' + full.toString('hex'));
  let encoded = '';
  while (value > 0n) {
    encoded = ALPHABET[Number(value % 58n)] + encoded;
    value /= 58n;
  }
  for (let i = 0; i < full.length && full[i] === 0; i++) encoded = '1' + encoded;
  return encoded;
}

const TX_TIMESTAMP_SKEW_GRACE_MS = 5 * 60 * 1000; // 5 min clock-skew allowance

/**
 * Verifies a real TRON TRC-20 deposit transaction directly against TronGrid.
 * Checks confirmation/success, block timestamp against intent creation time (anti-replay),
 * exact official token contract (USDT/USDC), exact recipient matching our real T... treasury wallet,
 * and sums all matching Transfer events in case of batched exchange withdrawals.
 */
export async function verifyTronTrc20DepositTx(input: {
  txHash: string;
  expectedCurrency: CurrencyCode;
  expectedRecipient: string;
  minTimestampMs?: number;
}): Promise<{ txHash: string; to: string; verifiedAmount: number; explorerTxUrl: string; blockTimestampMs?: number }> {
  const cleanTx = input.txHash.trim().toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(cleanTx)) {
    throw new Error('INVALID_TRON_TX_HASH');
  }
  const tokenMeta = TRON_OFFICIAL_TOKEN_CONTRACTS[input.expectedCurrency];
  if (!tokenMeta) {
    throw new Error('UNSUPPORTED_TOKEN');
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  const apiKey = process.env.TRONGRID_API_KEY?.trim();
  if (apiKey) headers['TRON-PRO-API-KEY'] = apiKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const [txRes, evtRes] = await Promise.all([
      fetch(`https://api.trongrid.io/wallet/gettransactioninfobyid`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: cleanTx }),
        signal: controller.signal,
      }),
      fetch(`https://api.trongrid.io/v1/transactions/${cleanTx}/events`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      }),
    ]);

    if (!txRes.ok) throw new Error('TRON_API_ERROR');
    const txInfo = (await txRes.json()) as {
      id?: string;
      receipt?: { result?: string };
      blockNumber?: number;
      blockTimeStamp?: number;
    };
    if (!txInfo || (!txInfo.id && !txInfo.blockNumber)) {
      throw new Error('TX_NOT_FOUND');
    }
    if (txInfo.receipt?.result && txInfo.receipt.result !== 'SUCCESS') {
      throw new Error('TX_REVERTED');
    }
    if (
      typeof input.minTimestampMs === 'number' &&
      Number.isFinite(input.minTimestampMs) &&
      typeof txInfo.blockTimeStamp === 'number' &&
      txInfo.blockTimeStamp > 0 &&
      txInfo.blockTimeStamp < input.minTimestampMs - TX_TIMESTAMP_SKEW_GRACE_MS
    ) {
      throw new Error('TX_TOO_OLD');
    }

    if (!evtRes.ok) throw new Error('TRON_API_ERROR');
    const evtJson = (await evtRes.json()) as {
      data?: Array<{
        event_name?: string;
        contract_address?: string;
        result?: Record<string, string>;
      }>;
    };
    const events = Array.isArray(evtJson?.data) ? evtJson.data : [];
    if (events.length === 0) {
      throw new Error('TX_INDEXING');
    }

    let totalRaw = 0n;
    for (const ev of events) {
      if (ev.event_name !== 'Transfer') continue;
      const contractAddr = ev.contract_address
        ? ev.contract_address.startsWith('T')
          ? ev.contract_address
          : tronHexToBase58(ev.contract_address) || ev.contract_address
        : '';
      if (contractAddr !== tokenMeta.address) continue;
      const rawTo = ev.result?.to || ev.result?.['1'] || '';
      const toBase58 = rawTo.startsWith('T') ? rawTo : tronHexToBase58(rawTo);
      if (!toBase58 || toBase58 !== input.expectedRecipient) continue;
      const rawVal = ev.result?.value || ev.result?.['2'] || '0';
      try {
        const parsed = BigInt(rawVal);
        if (parsed > 0n) totalRaw += parsed;
      } catch {
        // Ignore malformed event value
      }
    }

    if (totalRaw <= 0n) {
      throw new Error('RECIPIENT_MISMATCH');
    }
    const verifiedAmount = Number(formatUnits(totalRaw, tokenMeta.decimals));
    if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0) {
      throw new Error('RECIPIENT_MISMATCH');
    }
    return {
      txHash: cleanTx,
      to: input.expectedRecipient,
      verifiedAmount,
      explorerTxUrl: `https://tronscan.org/#/transaction/${cleanTx}`,
      blockTimestampMs: txInfo.blockTimeStamp,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies a real EVM deposit transaction (Polygon, Arbitrum, Base, BSC, Ethereum)
 * directly on-chain, enforces anti-replay block timestamp checks, sums all matching
 * Transfer events, and returns the exact verified transferred amount.
 */
async function fetchReceiptOrThrowNotFound(
  client: ReturnType<typeof createPublicClient>,
  hash: `0x${string}`
) {
  try {
    const receipt = await client.getTransactionReceipt({ hash });
    if (!receipt) throw new Error('TX_NOT_FOUND');
    return receipt;
  } catch (err) {
    const e = err as { name?: string; message?: string; shortMessage?: string };
    const msg = `${e?.name || ''} ${e?.shortMessage || ''} ${e?.message || ''}`;
    if (
      e?.message === 'TX_NOT_FOUND' ||
      e?.name === 'TransactionReceiptNotFoundError' ||
      /TransactionReceiptNotFoundError|could not be found|not found/i.test(msg)
    ) {
      throw new Error('TX_NOT_FOUND');
    }
    throw err;
  }
}

export async function verifyEvmDepositTx(input: {
  network: CryptoTransferNetwork;
  txHash: `0x${string}`;
  expectedCurrency: CurrencyCode;
  expectedRecipient: string;
  minTimestampMs?: number;
}): Promise<{ txHash: string; to: string; verifiedAmount: number; explorerTxUrl: string; blockTimestampMs?: number }> {
  const cfg = DEPOSIT_EVM_RPCS[input.network];
  if (!cfg) throw new Error('UNSUPPORTED_CHAIN');

  const client = createPublicClient({
    transport: fallback(cfg.rpcUrls.map((url) => http(url, { timeout: 8_000 }))),
  });
  const receipt = await fetchReceiptOrThrowNotFound(client, input.txHash);
  if (receipt.status !== 'success') throw new Error('TX_REVERTED');

  let blockTimestampMs: number | undefined;
  if (typeof input.minTimestampMs === 'number' && Number.isFinite(input.minTimestampMs)) {
    const block = await client.getBlock({ blockNumber: receipt.blockNumber }).catch(() => null);
    if (block && typeof block.timestamp === 'bigint') {
      blockTimestampMs = Number(block.timestamp) * 1000;
      if (blockTimestampMs < input.minTimestampMs - TX_TIMESTAMP_SKEW_GRACE_MS) {
        throw new Error('TX_TOO_OLD');
      }
    }
  }

  const tokenMeta = cfg.tokens[input.expectedCurrency];
  if (tokenMeta) {
    let totalRaw = 0n;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== tokenMeta.address.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: ERC20_TRANSFER_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.eventName !== 'Transfer') continue;
        const toAddr = String(decoded.args.to);
        if (toAddr.toLowerCase() !== input.expectedRecipient.toLowerCase()) continue;
        if (decoded.args.value > 0n) totalRaw += decoded.args.value;
      } catch {
        // Ignore unrelated log entries
      }
    }
    if (totalRaw <= 0n) {
      throw new Error('RECIPIENT_MISMATCH');
    }
    const verifiedAmount = Number(formatUnits(totalRaw, tokenMeta.decimals));
    if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0) {
      throw new Error('RECIPIENT_MISMATCH');
    }
    return {
      txHash: receipt.transactionHash,
      to: input.expectedRecipient,
      verifiedAmount,
      explorerTxUrl: `${cfg.explorerUrl}/tx/${receipt.transactionHash}`,
      blockTimestampMs,
    };
  }

  if (input.expectedCurrency === 'ETH' && (input.network === 'ETHEREUM' || input.network === 'ARBITRUM' || input.network === 'BASE')) {
    const tx = await client.getTransaction({ hash: input.txHash }).catch(() => null);
    if (!tx || tx.to?.toLowerCase() !== input.expectedRecipient.toLowerCase()) {
      throw new Error('RECIPIENT_MISMATCH');
    }
    const verifiedAmount = Number(formatUnits(tx.value, 18));
    if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0) throw new Error('RECIPIENT_MISMATCH');
    return {
      txHash: receipt.transactionHash,
      to: tx.to,
      verifiedAmount,
      explorerTxUrl: `${cfg.explorerUrl}/tx/${receipt.transactionHash}`,
      blockTimestampMs,
    };
  }

  throw new Error('UNSUPPORTED_TOKEN');
}

/**
 * Read-only diagnostic: if an EVM deposit TXID wasn't found on the selected network,
 * quickly checks the other live EVM networks so the user immediately learns if they
 * accidentally sent funds to the same 0x address on the wrong chain.
 */
export async function findDepositOnOtherConfiguredEvmChain(input: {
  selectedNetwork: CryptoTransferNetwork;
  txHash: `0x${string}`;
  expectedCurrency: CurrencyCode;
}): Promise<{ network: CryptoTransferNetwork; label: string; explorerTxUrl: string } | null> {
  const candidates = (Object.keys(DEPOSIT_EVM_RPCS) as CryptoTransferNetwork[]).filter(
    (n) => n !== input.selectedNetwork
  );
  const checks = await Promise.allSettled(
    candidates.map(async (network) => {
      const treasury = getPlatformDepositAddress(network);
      if (!treasury) return null;
      const verified = await verifyEvmDepositTx({
        network,
        txHash: input.txHash,
        expectedCurrency: input.expectedCurrency,
        expectedRecipient: treasury,
      });
      return {
        network,
        label: DEPOSIT_NETWORK_ENV_KEYS[network]?.label || network,
        explorerTxUrl: verified.explorerTxUrl,
      };
    })
  );
  for (const res of checks) {
    if (res.status === 'fulfilled' && res.value) return res.value;
  }
  return null;
}

export async function verifyOnchainEscrowTx(input: {
  chain: EvmChainName;
  txHash: `0x${string}`;
  expectedCurrency?: CurrencyCode;
  expectedRecipient?: string;
  customVaultAddress?: string;
  minAmount?: number;
  minTimestampMs?: number;
}) {
  if (input.chain === 'Polygon Amoy' && !isTestnetsEnabled()) {
    throw new Error('TESTNET_DISABLED');
  }
  const cfg = CHAIN_REGISTRY[input.chain];
  if (!cfg) {
    throw new Error('UNSUPPORTED_CHAIN');
  }

  // Never trust an arbitrary client-supplied vault contract address.
  if (input.customVaultAddress) {
    if (
      !cfg.vaultAddress ||
      !isAddress(input.customVaultAddress) ||
      input.customVaultAddress.toLowerCase() !== cfg.vaultAddress.toLowerCase()
    ) {
      throw new Error('CONTRACT_MISMATCH');
    }
  }

  const client = createChainPublicClient(cfg);
  const receipt = await fetchReceiptOrThrowNotFound(client, input.txHash);
  if (receipt.status !== 'success') {
    throw new Error('TX_REVERTED');
  }

  const enforcedVault = cfg.vaultAddress;
  if (enforcedVault && (!receipt.to || receipt.to.toLowerCase() !== enforcedVault.toLowerCase())) {
    throw new Error('CONTRACT_MISMATCH');
  }

  if (input.minTimestampMs && Number.isFinite(input.minTimestampMs) && input.minTimestampMs > 0) {
    const block = await client.getBlock({ blockNumber: receipt.blockNumber }).catch(() => null);
    if (block) {
      const blockTimestampMs = Number(block.timestamp) * 1000;
      if (blockTimestampMs < input.minTimestampMs - 5 * 60 * 1000) {
        throw new Error('TX_TOO_OLD');
      }
    }
  }

  let verifiedTransfer: { token: string; to: string; formattedAmount: string } | undefined;

  // In Direct Wallet Settlement mode (no server-configured vault contract), strictly verify recipient, asset, and amount
  if (!enforcedVault) {
    if (!input.expectedRecipient || !isAddress(input.expectedRecipient)) {
      throw new Error('RECIPIENT_WALLET_MISSING');
    }
    const targetRecipient = input.expectedRecipient.toLowerCase();

    if (input.expectedCurrency === 'USDT' || input.expectedCurrency === 'USDC') {
      const tokenAddr =
        input.expectedCurrency === 'USDT' ? cfg.tokens.USDT : cfg.tokens.USDC;
      if (!tokenAddr) {
        throw new Error('UNSUPPORTED_ASSET_ON_CHAIN');
      }

      let totalRaw = 0n;
      let matchedTo: string = input.expectedRecipient;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== tokenAddr.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({
            abi: ERC20_TRANSFER_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === 'Transfer') {
            const toAddr = String(decoded.args.to);
            if (toAddr.toLowerCase() !== targetRecipient) continue;
            totalRaw += decoded.args.value;
            matchedTo = toAddr;
          }
        } catch {
          // Ignore unrelated log topics
        }
      }

      if (totalRaw <= 0n) {
        throw new Error('RECIPIENT_MISMATCH');
      }

      const decimals = await client
        .readContract({
          address: tokenAddr as Address,
          abi: ERC20_TRANSFER_ABI,
          functionName: 'decimals',
        })
        .catch(() => 6);
      const formattedAmount = formatUnits(totalRaw, Number(decimals));
      const numericAmount = Number(formattedAmount);
      if (
        input.minAmount &&
        Number.isFinite(input.minAmount) &&
        input.minAmount > 0 &&
        (!Number.isFinite(numericAmount) || numericAmount + 0.01 < input.minAmount)
      ) {
        throw new Error('INSUFFICIENT_TX_AMOUNT');
      }

      verifiedTransfer = {
        token: input.expectedCurrency,
        to: matchedTo,
        formattedAmount,
      };
    } else if (input.expectedCurrency === 'ETH') {
      if (cfg.nativeSymbol !== 'ETH') {
        throw new Error('UNSUPPORTED_ASSET_ON_CHAIN');
      }
      const tx = await client.getTransaction({ hash: input.txHash }).catch(() => null);
      if (!tx || !tx.to || tx.to.toLowerCase() !== targetRecipient) {
        throw new Error('RECIPIENT_MISMATCH');
      }
      const formattedAmount = formatUnits(tx.value, 18);
      const numericAmount = Number(formattedAmount);
      if (
        input.minAmount &&
        Number.isFinite(input.minAmount) &&
        input.minAmount > 0 &&
        (!Number.isFinite(numericAmount) || numericAmount + 1e-6 < input.minAmount)
      ) {
        throw new Error('INSUFFICIENT_TX_AMOUNT');
      }
      verifiedTransfer = {
        token: cfg.nativeSymbol,
        to: tx.to,
        formattedAmount,
      };
    } else {
      throw new Error('UNSUPPORTED_ASSET_ON_CHAIN');
    }
  }

  return {
    chain: cfg.name,
    chainId: cfg.chainId,
    txHash: receipt.transactionHash,
    blockNumber: receipt.blockNumber.toString(),
    from: receipt.from,
    to: receipt.to || enforcedVault || undefined,
    explorerTxUrl: `${cfg.explorerUrl}/tx/${receipt.transactionHash}`,
    verifiedTransfer,
  };
}

export async function verifyOnchainWalletBalance(input: {
  chain: EvmChainName;
  walletAddress: Address;
  currency: CurrencyCode;
  minAmount: number;
}): Promise<{ balanceFormatted: string; sufficient: boolean }> {
  if (input.chain === 'Polygon Amoy' && !isTestnetsEnabled()) {
    throw new Error('TESTNET_DISABLED');
  }
  const cfg = CHAIN_REGISTRY[input.chain];
  if (!cfg) {
    throw new Error('UNSUPPORTED_CHAIN');
  }

  const client = createChainPublicClient(cfg);
  if (input.currency === 'USDT' || input.currency === 'USDC') {
    const tokenAddr =
      input.currency === 'USDT' ? cfg.tokens.USDT : cfg.tokens.USDC;
    if (!tokenAddr) {
      throw new Error('UNSUPPORTED_ASSET_ON_CHAIN');
    }
    const [rawBal, decimals] = await Promise.all([
      client.readContract({
        address: tokenAddr as Address,
        abi: ERC20_TRANSFER_ABI,
        functionName: 'balanceOf',
        args: [input.walletAddress],
      }),
      client
        .readContract({
          address: tokenAddr as Address,
          abi: ERC20_TRANSFER_ABI,
          functionName: 'decimals',
        })
        .catch(() => 6),
    ]);
    const formatted = formatUnits(rawBal, Number(decimals));
    return {
      balanceFormatted: formatted,
      sufficient: Number(formatted) + 1e-8 >= input.minAmount,
    };
  }

  if (input.currency === 'ETH') {
    if (cfg.nativeSymbol !== 'ETH') {
      throw new Error('UNSUPPORTED_ASSET_ON_CHAIN');
    }
    const nativeBal = await client.getBalance({ address: input.walletAddress });
    const formatted = formatUnits(nativeBal, 18);
    return {
      balanceFormatted: formatted,
      sufficient: Number(formatted) + 1e-8 >= input.minAmount,
    };
  }

  throw new Error('UNSUPPORTED_ASSET_ON_CHAIN');
}

export function buildEtbPaymentMemo(escrowId: string): string {
  const shortPart = escrowId.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase();
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `EE-${shortPart}-${suffix}`;
}

function detectBankRailFromText(text: string): PaymentRail | null {
  const lower = text.toLowerCase();
  if (/telebirr|ethiotelecom\.et/.test(lower)) return 'TELEBIRR';
  if (/cbe\s*birr/.test(lower)) return 'CBE_BIRR';
  if (/commercial bank of ethiopia|apps\.cbe\.com\.et|\bcbe\b/.test(lower)) return 'CBE_TRANSFER';
  if (/abyssinia|\bboa\b|apollo/.test(lower)) return 'ABYSSINIA';
  if (/dashen|amole/.test(lower)) return 'DASHEN_AMOLE';
  if (/awash|awashbirr/.test(lower)) return 'AWASH_BIRR';
  if (/coop\s*bank|coopay|cooperative bank of oromia/.test(lower)) return 'COOP_BANK';
  if (/oromia bank|oroodigital/.test(lower)) return 'OROMIA_BANK';
  if (/tsehay/.test(lower)) return 'TSEHAY_BANK';
  if (/m-?pesa|safaricom/.test(lower)) return 'MPESA_ETHIOPIA';
  if (/wegagen/.test(lower)) return 'WEGAGEN_BANK';
  if (/hibret|united bank/.test(lower)) return 'HIBRET_BANK';
  if (/\bnib\b|nib international/.test(lower)) return 'NIB_BANK';
  if (/zemen/.test(lower)) return 'ZEMEN_BANK';
  if (/bunna/.test(lower)) return 'BUNNA_BANK';
  if (/berhan/.test(lower)) return 'BERHAN_BANK';
  if (/abay/.test(lower)) return 'ABAY_BANK';
  if (/enat/.test(lower)) return 'ENAT_BANK';
  if (/lion|anbesa/.test(lower)) return 'LION_BANK';
  if (/addis international/.test(lower)) return 'ADDIS_BANK';
  if (/debub global|global bank/.test(lower)) return 'GLOBAL_BANK';
  if (/zamzam/.test(lower)) return 'ZAMZAM_BANK';
  if (/hijra/.test(lower)) return 'HIJRA_BANK';
  if (/shabelle/.test(lower)) return 'SHABELLE_BANK';
  if (/siinqee|sinqee/.test(lower)) return 'SINQEE_BANK';
  if (/ahadu/.test(lower)) return 'AHADU_BANK';
  if (/amhara bank/.test(lower)) return 'AMHARA_BANK';
  if (/tsedey|tsidey/.test(lower)) return 'TSIDEY_BANK';
  if (/goh betoch/.test(lower)) return 'GOH_BETOCH';
  if (/gadaa/.test(lower)) return 'GADAA_BANK';
  if (/rammis/.test(lower)) return 'RAMMIS_BANK';
  if (/hellocash/.test(lower)) return 'HELLO_CASH';
  if (/kacha/.test(lower)) return 'KACHA';
  if (/chapa|arifpay/.test(lower)) return 'CHAPA';
  return null;
}

export function extractReferenceFromEthiopianSms(rawText: string): {
  reference: string | null;
  amountEtb: number | null;
  detectedRail: PaymentRail | null;
} {
  const text = rawText.trim();
  const keywordRail = detectBankRailFromText(text);

  // Official Telebirr receipt URL or TX ID (e.g. https://transactioninfo.ethiotelecom.et/receipt/BCH4920X1A or BCH4920X1A)
  const telebirrUrlMatch = text.match(/transactioninfo\.ethiotelecom\.et\/receipt\/([A-Za-z0-9_-]{6,32})/i);
  const genericTxIdMatch = text.match(
    /(?:transaction|txn|tx|ref(?:erence)?|receipt|voucher)\s*(?:number|no|id|code|ref)?\s*(?:is|:|#)?\s*([A-Z0-9_-]{6,30})/i
  );
  // CBE FT reference (e.g. FT26340ABC12 or apps.cbe.com.et:100/?id=FT26340ABC12)
  const cbeUrlMatch = text.match(/apps\.cbe\.com\.et(?::\d+)?\/\?id=([A-Za-z0-9]{8,40})/i);
  const cbeFtMatch = text.match(/\b(FT[A-Z0-9]{8,18})\b/i);

  const mpesaConfirmedMatch =
    text.match(/\b([A-Z0-9]{8,14})\s+confirmed\b/i) ||
    text.match(/\bconfirmed\s+([A-Z0-9]{8,14})\b/i);
  const mixedCodeMatch = text.match(/\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{8,18}\b/);

  const amountMatch = text.match(/(?:ETB|Birr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
    text.match(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr)/i);

  const amountEtb = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : null;

  if (telebirrUrlMatch) {
    return { reference: telebirrUrlMatch[1], amountEtb, detectedRail: 'TELEBIRR' };
  }
  if (cbeUrlMatch) {
    return { reference: cbeUrlMatch[1], amountEtb, detectedRail: 'CBE_TRANSFER' };
  }
  if (cbeFtMatch) {
    return { reference: cbeFtMatch[1].toUpperCase(), amountEtb, detectedRail: keywordRail || 'CBE_TRANSFER' };
  }
  if (genericTxIdMatch) {
    return {
      reference: genericTxIdMatch[1].toUpperCase(),
      amountEtb,
      detectedRail: keywordRail || 'TELEBIRR',
    };
  }
  if (mpesaConfirmedMatch) {
    return {
      reference: mpesaConfirmedMatch[1].toUpperCase(),
      amountEtb,
      detectedRail: keywordRail || 'MPESA_ETHIOPIA',
    };
  }
  if (mixedCodeMatch && keywordRail) {
    return {
      reference: mixedCodeMatch[0].toUpperCase(),
      amountEtb,
      detectedRail: keywordRail,
    };
  }

  // Fallback for direct transaction code pasted cleanly
  const cleanDirect = text.replace(/\s+/g, '');
  if (/^[A-Za-z0-9_-]{6,40}$/.test(cleanDirect)) {
    return {
      reference: cleanDirect,
      amountEtb,
      detectedRail: keywordRail || (cleanDirect.toUpperCase().startsWith('FT') ? 'CBE_TRANSFER' : null),
    };
  }

  return { reference: null, amountEtb, detectedRail: keywordRail };
}

export function buildReceiptVerificationUrl(
  rail: PaymentRail,
  reference: string,
  sellerCbeAccount?: string
): string | undefined {
  const cleanRef = reference.trim().replace(/[^A-Za-z0-9_-]/g, '');
  if (cleanRef.length < 6) return undefined;

  if (rail === 'TELEBIRR') {
    return `https://transactioninfo.ethiotelecom.et/receipt/${encodeURIComponent(cleanRef)}`;
  }

  if (rail === 'CBE_TRANSFER' && cleanRef.toUpperCase().startsWith('FT')) {
    const digitsOnly = (sellerCbeAccount || '').replace(/\D/g, '');
    const suffix = digitsOnly.length >= 8 ? digitsOnly.slice(-8) : '';
    return `https://apps.cbe.com.et:100/?id=${encodeURIComponent(cleanRef + suffix)}`;
  }

  // CBE_BIRR and other banks without verified public receipt URLs intentionally return undefined
  // so users are never redirected to the wrong bank's verification portal.
  return undefined;
}

const TRUSTED_ETHIOPIAN_SMS_SENDERS = new Set([
  '127',
  'TELEBIRR',
  'ETHIOTELECOM',
  'ETHIO-TELECOM',
  'CBE',
  'CBEBIRR',
  'CBE-BIRR',
  'COMMBANK',
  'MPESA',
  'M-PESA',
  'SAFARICOM',
  'ABYSSINIA',
  'BOA',
  'BANKOFABYSSINIA',
  'DASHEN',
  'DASHENBANK',
  'AMOLE',
  'AWASH',
  'AWASHBANK',
  'AWASHBIRR',
  'COOPBANK',
  'COOP',
  'OROMIABANK',
  'WEGAGEN',
  'HIBRET',
  'UNITEDBANK',
  'NIB',
  'ZEMEN',
  'BUNNA',
  'BERHAN',
  'ABAY',
  'ENAT',
  'LION',
  'ANBESA',
  'SINQEE',
  'SIINQEE',
  'AHADU',
  'AMHARA',
  'TSIDEY',
  'TSEDEY',
  'ZAMZAM',
  'HIJRA',
  'KACHA',
  'HELLOCASH',
]);

/**
 * Checks whether an incoming Android SMS Bridge sender ID matches an official Ethiopian bank
 * or mobile-money shortcode rather than a personal phone number or unknown spoofed sender.
 */
export function isTrustedEthiopianBankSmsSender(sender?: string): boolean {
  if (!sender) return false;
  const trimmed = sender.trim();
  if (!trimmed) return false;
  // Reject standard personal mobile numbers (+2519..., 09..., 07..., +2517...)
  if (/^(?:\+?251|0)?[79]\d{8}$/.test(trimmed.replace(/[\s\-]/g, ''))) {
    return false;
  }
  const normalized = trimmed.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (TRUSTED_ETHIOPIAN_SMS_SENDERS.has(normalized)) return true;
  // Allow alphanumeric official sender tags containing exact bank prefix (e.g. CBE-ALERT, TELEBIRR_ET)
  const stripped = normalized.replace(/-/g, '');
  return TRUSTED_ETHIOPIAN_SMS_SENDERS.has(stripped);
}

