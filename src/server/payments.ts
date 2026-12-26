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
import {
  deriveChecksumValidCustodyAddress,
  validateAndNormalizeCryptoAddress,
} from '../lib/cryptoAddress.ts';
import { getActiveHoldingAccount, getAdminSettings } from './store.ts';
import type { CryptoTransferNetwork, CurrencyCode, EvmChainName, PaymentRail } from './types.ts';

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

export function getPublicPaymentCapabilities() {
  const chains = Object.values(CHAIN_REGISTRY).map((c) => ({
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
    externalTransferFeeRate: adminCfg.externalTransferFeeRate ?? 0.015,
    platformFrozen: Boolean(adminCfg.platformFrozen),
    platformFreezeReason: adminCfg.platformFreezeReason || '',
    allowSandboxDemo: Boolean(adminCfg.allowSandboxDemo),
    activeHoldingAccount: activeHolding,
  };
}

export function getPlatformDepositAddress(network: CryptoTransferNetwork): string {
  const envKey = `ETHIO_ESCROW_DEPOSIT_${network}`;
  const envVal = process.env[envKey]?.trim();
  if (envVal) {
    const check = validateAndNormalizeCryptoAddress(envVal, network);
    if (check.valid && check.normalizedAddress) {
      return check.normalizedAddress;
    }
  }
  return deriveChecksumValidCustodyAddress(network, 'ethio-escrow-custody-v1');
}

export async function verifyOnchainEscrowTx(input: {
  chain: EvmChainName;
  txHash: `0x${string}`;
  expectedCurrency?: CurrencyCode;
  expectedRecipient?: string;
  customVaultAddress?: string;
}) {
  const cfg = CHAIN_REGISTRY[input.chain];
  if (!cfg) {
    throw new Error('UNSUPPORTED_CHAIN');
  }

  const client = createChainPublicClient(cfg);
  const receipt = await client.getTransactionReceipt({ hash: input.txHash });
  if (!receipt) {
    throw new Error('TX_NOT_FOUND');
  }
  if (receipt.status !== 'success') {
    throw new Error('TX_REVERTED');
  }

  const enforcedVault =
    input.customVaultAddress && isAddress(input.customVaultAddress)
      ? input.customVaultAddress
      : cfg.vaultAddress;

  if (enforcedVault && receipt.to && receipt.to.toLowerCase() !== enforcedVault.toLowerCase()) {
    throw new Error('CONTRACT_MISMATCH');
  }

  let verifiedTransfer: { token: string; to: string; formattedAmount: string } | undefined;

  // In Direct Wallet Settlement mode (no vault contract), inspect ERC-20 Transfer log or native value
  if (!enforcedVault) {
    const tokenAddr =
      input.expectedCurrency === 'USDT'
        ? cfg.tokens.USDT
        : input.expectedCurrency === 'USDC'
        ? cfg.tokens.USDC
        : undefined;

    if (tokenAddr) {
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
            if (
              input.expectedRecipient &&
              isAddress(input.expectedRecipient) &&
              toAddr.toLowerCase() !== input.expectedRecipient.toLowerCase()
            ) {
              continue;
            }
            const decimals = await client
              .readContract({
                address: tokenAddr as Address,
                abi: ERC20_TRANSFER_ABI,
                functionName: 'decimals',
              })
              .catch(() => 6);
            verifiedTransfer = {
              token: input.expectedCurrency || 'ERC20',
              to: toAddr,
              formattedAmount: formatUnits(decoded.args.value, Number(decimals)),
            };
            break;
          }
        } catch {
          // Ignore unrelated log topics
        }
      }
      if (!verifiedTransfer && input.expectedRecipient) {
        throw new Error('RECIPIENT_MISMATCH');
      }
    } else if (input.expectedCurrency === 'ETH') {
      const tx = await client.getTransaction({ hash: input.txHash }).catch(() => null);
      if (
        tx &&
        input.expectedRecipient &&
        isAddress(input.expectedRecipient) &&
        tx.to?.toLowerCase() !== input.expectedRecipient.toLowerCase()
      ) {
        throw new Error('RECIPIENT_MISMATCH');
      }
      if (tx) {
        verifiedTransfer = {
          token: cfg.nativeSymbol,
          to: tx.to || '',
          formattedAmount: formatUnits(tx.value, 18),
        };
      }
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
  const cfg = CHAIN_REGISTRY[input.chain];
  if (!cfg) {
    throw new Error('UNSUPPORTED_CHAIN');
  }

  const client = createChainPublicClient(cfg);
  const tokenAddr =
    input.currency === 'USDT'
      ? cfg.tokens.USDT
      : input.currency === 'USDC'
      ? cfg.tokens.USDC
      : undefined;

  if (tokenAddr) {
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

  const nativeBal = await client.getBalance({ address: input.walletAddress });
  const formatted = formatUnits(nativeBal, 18);
  return {
    balanceFormatted: formatted,
    sufficient: Number(formatted) + 1e-8 >= input.minAmount,
  };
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

