import {
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  parseEther,
  parseUnits,
  type Address,
  type Chain,
} from 'viem';
import { arbitrum, base, polygon, polygonAmoy } from 'viem/chains';
import type { ChainCapability, EscrowOrder, EvmChainName } from '../types/escrow.ts';

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

export interface DiscoveredWallet {
  uuid: string;
  name: string;
  provider: Eip1193Provider;
}

const VIEM_CHAINS: Record<EvmChainName, Chain> = {
  Polygon: polygon,
  Arbitrum: arbitrum,
  Base: base,
  'Polygon Amoy': polygonAmoy,
};

export const ETHIO_ESCROW_VAULT_ABI = [
  {
    type: 'function',
    name: 'createAndFundEscrow',
    stateMutability: 'payable',
    inputs: [
      { name: 'buyer', type: 'address' },
      { name: 'seller', type: 'address' },
      { name: 'token', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'escrowType', type: 'uint8' },
      { name: 'actionWindowSeconds', type: 'uint64' },
      { name: 'offchainTermsHash', type: 'bytes32' },
    ],
    outputs: [{ name: 'escrowId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'withdraw',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'token', type: 'address' }],
    outputs: [],
  },
] as const;

export const ERC20_ABI = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
] as const;

function isLocalOrPrivateUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return true;
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      /^192\.168\.\d+\.\d+$/.test(h) ||
      /^10\.\d+\.\d+\.\d+$/.test(h)
    );
  } catch {
    return true;
  }
}

export function getPublicWalletTargetUrl(currentUrl: string): string | null {
  if (currentUrl && !isLocalOrPrivateUrl(currentUrl)) {
    return currentUrl;
  }
  try {
    const envBase = (import.meta as unknown as { env?: { VITE_API_BASE_URL?: string } }).env
      ?.VITE_API_BASE_URL?.trim()
      .replace(/\/+$/, '');
    if (envBase && !isLocalOrPrivateUrl(envBase)) {
      return envBase;
    }
  } catch {
    // Ignore when import.meta.env is absent
  }
  return null;
}

export function getMobileWalletDeepLinks(currentUrl: string) {
  const safeTarget = getPublicWalletTargetUrl(currentUrl);
  if (!safeTarget) return [];
  const clean = safeTarget.replace(/^https?:\/\//i, '');
  return [
    {
      label: 'MetaMask',
      href: `https://metamask.app.link/dapp/${clean}`,
    },
    {
      label: 'Trust Wallet',
      href: `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(safeTarget)}`,
    },
    {
      label: 'Coinbase Wallet',
      href: `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(safeTarget)}`,
    },
  ];
}

export function discoverInjectedWallets(): Promise<DiscoveredWallet[]> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve([]);
      return;
    }

    const found: DiscoveredWallet[] = [];
    const seen = new Set<string>();

    const onAnnounce = (event: Event) => {
      const customEvent = event as CustomEvent<{
        info?: { uuid?: string; name?: string };
        provider?: Eip1193Provider;
      }>;
      const uuid = customEvent.detail?.info?.uuid;
      const name = customEvent.detail?.info?.name;
      const provider = customEvent.detail?.provider;
      if (uuid && name && provider && !seen.has(uuid)) {
        seen.add(uuid);
        found.push({ uuid, name, provider });
      }
    };

    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));

    setTimeout(() => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
      const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
      if (found.length === 0 && eth) {
        found.push({ uuid: 'window-ethereum', name: 'Browser / Mobile Wallet', provider: eth });
      }
      resolve(found);
    }, 180);
  });
}

export async function connectWalletProvider(provider?: Eip1193Provider): Promise<{
  address: Address;
  chainId: number;
  provider: Eip1193Provider;
}> {
  const target =
    provider || (await discoverInjectedWallets())[0]?.provider ||
    (typeof window !== 'undefined'
      ? (window as unknown as { ethereum?: Eip1193Provider }).ethereum
      : undefined);

  if (!target) {
    throw new Error(
      'No Web3 wallet detected in this browser. Install MetaMask / Rabby on desktop or open this page inside MetaMask / Trust Wallet on Android or iOS.'
    );
  }

  const accounts = (await target.request({ method: 'eth_requestAccounts' })) as string[];
  if (!accounts || accounts.length === 0) {
    throw new Error('Wallet connection request was declined.');
  }
  const chainHex = (await target.request({ method: 'eth_chainId' })) as string;
  return {
    address: getAddress(accounts[0]),
    chainId: Number.parseInt(chainHex, 16),
    provider: target,
  };
}

export async function switchToEvmChain(provider: Eip1193Provider, chainCap: ChainCapability) {
  const hexChainId = '0x' + chainCap.chainId.toString(16);
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      const chainDef = VIEM_CHAINS[chainCap.name];
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: chainDef.name,
            nativeCurrency: chainDef.nativeCurrency,
            rpcUrls: chainDef.rpcUrls.default.http,
            blockExplorerUrls: [chainCap.explorerUrl],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function signOwnershipChallenge(
  provider: Eip1193Provider,
  address: Address,
  userId: string
): Promise<{ message: string; signature: string }> {
  const timestamp = new Date().toISOString();
  const message = `Ethio-Escrow Wallet Binding\nAccount: ${userId}\nWallet: ${address}\nTimestamp: ${timestamp}`;
  const hexMessage =
    '0x' +
    Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, '0')).join('');
  let signature: string;
  try {
    signature = (await provider.request({
      method: 'personal_sign',
      params: [hexMessage, address],
    })) as string;
  } catch (err) {
    if ((err as { code?: number })?.code === 4001) throw err;
    signature = (await provider.request({
      method: 'personal_sign',
      params: [message, address],
    })) as string;
  }
  return { message, signature };
}

export async function signEscrowBalanceLock(input: {
  provider: Eip1193Provider;
  account: Address;
  chainCap: ChainCapability;
  escrow: EscrowOrder;
}): Promise<{ message: string; signature: string }> {
  await switchToEvmChain(input.provider, input.chainCap);
  const timestamp = new Date().toISOString();
  const message = [
    'Ethio-Escrow On-Chain Balance & Terms Lock',
    `Escrow: ${input.escrow.id}`,
    `Chain: ${input.chainCap.name} (${input.chainCap.chainId})`,
    `Amount: ${input.escrow.amount} ${input.escrow.currency}`,
    `TermsHash: ${input.escrow.termsHash}`,
    `Wallet: ${input.account}`,
    `Timestamp: ${timestamp}`,
  ].join('\n');
  const signature = (await input.provider.request({
    method: 'personal_sign',
    params: [message, input.account],
  })) as string;
  return { message, signature };
}

export async function signAndDepositEscrowOnchain(input: {
  provider: Eip1193Provider;
  account: Address;
  chainCap: ChainCapability;
  escrow: EscrowOrder;
  buyerAddress: Address;
  sellerAddress: Address;
  vaultAddressOverride?: Address;
  directRecipientAddress?: Address;
}): Promise<{ txHash: `0x${string}`; mode: 'VAULT_CONTRACT' | 'DIRECT_TRANSFER' }> {
  const vaultAddress = (input.vaultAddressOverride || input.chainCap.vaultAddress) as Address | null;

  await switchToEvmChain(input.provider, input.chainCap);
  const chain = VIEM_CHAINS[input.chainCap.name];

  const walletClient = createWalletClient({
    account: input.account,
    chain,
    transport: custom(input.provider),
  });
  const publicClient = createPublicClient({
    chain,
    transport: custom(input.provider),
  });

  const isNative = input.escrow.currency === 'ETH';
  const zeroAddr = '0x0000000000000000000000000000000000000000' as Address;
  const tokenAddr =
    isNative
      ? zeroAddr
      : input.escrow.currency === 'USDT'
        ? (input.chainCap.tokens.USDT as Address | undefined)
        : input.escrow.currency === 'USDC'
          ? (input.chainCap.tokens.USDC as Address | undefined)
          : undefined;

  if (!isNative && !tokenAddr) {
    throw new Error(`${input.escrow.currency} token contract is not listed on ${input.chainCap.name}.`);
  }

  let decimals = 18;
  if (!isNative && tokenAddr) {
    decimals = await publicClient.readContract({
      address: tokenAddr,
      abi: ERC20_ABI,
      functionName: 'decimals',
    });
  }

  const principalUnits = isNative
    ? parseEther(String(input.escrow.amount))
    : parseUnits(String(input.escrow.amount), decimals);
  const feeUnits = isNative
    ? parseEther(String(input.escrow.feeAmount))
    : parseUnits(String(input.escrow.feeAmount), decimals);
  const totalRequired = principalUnits + feeUnits;

  // Mode 1: Deployed EthioEscrowVault smart contract (if configured)
  if (vaultAddress) {
    if (!isNative && tokenAddr) {
      const approveHash = await walletClient.writeContract({
        address: tokenAddr,
        abi: ERC20_ABI,
        functionName: 'approve',
        args: [vaultAddress, totalRequired],
      });
      await publicClient.waitForTransactionReceipt({ hash: approveHash });
    }

    const escrowType = input.escrow.nicheCategory === 'P2P_CRYPTO_EXCHANGE' ? 1 : 0;
    const termsBytes32 = (
      input.escrow.termsHash.startsWith('0x') && input.escrow.termsHash.length === 66
        ? input.escrow.termsHash
        : '0x' + input.escrow.termsHash.replace(/^0x/, '').padEnd(64, '0').slice(0, 64)
    ) as `0x${string}`;

    const depositHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: ETHIO_ESCROW_VAULT_ABI,
      functionName: 'createAndFundEscrow',
      args: [
        input.buyerAddress,
        input.sellerAddress,
        tokenAddr || zeroAddr,
        principalUnits,
        escrowType,
        BigInt(24 * 3600),
        termsBytes32,
      ],
      value: isNative ? totalRequired : 0n,
    });

    await publicClient.waitForTransactionReceipt({ hash: depositHash });
    return { txHash: depositHash, mode: 'VAULT_CONTRACT' };
  }

  // Mode 2: Zero-Setup Direct Wallet Settlement (no deployed contract secret needed)
  const recipient = input.directRecipientAddress || input.sellerAddress;
  if (!isNative && tokenAddr) {
    const transferHash = await walletClient.writeContract({
      address: tokenAddr,
      abi: ERC20_ABI,
      functionName: 'transfer',
      args: [recipient, principalUnits],
    });
    await publicClient.waitForTransactionReceipt({ hash: transferHash });
    return { txHash: transferHash, mode: 'DIRECT_TRANSFER' };
  }

  const nativeHash = await walletClient.sendTransaction({
    to: recipient,
    value: principalUnits,
  });
  await publicClient.waitForTransactionReceipt({ hash: nativeHash });
  return { txHash: nativeHash, mode: 'DIRECT_TRANSFER' };
}

export async function connectInjectedWallet(chainName: EvmChainName = 'Polygon') {
  const conn = await connectWalletProvider();
  const targetChain = VIEM_CHAINS[chainName] || polygon;
  const walletClient = createWalletClient({
    account: conn.address,
    chain: targetChain,
    transport: custom(conn.provider),
  });
  return {
    address: conn.address,
    chainId: conn.chainId,
    provider: conn.provider,
    walletClient,
  };
}
