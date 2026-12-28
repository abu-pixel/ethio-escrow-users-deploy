import { getAddress, isAddress, sha256, toHex } from 'viem';
import {
  CRYPTO_NETWORK_CATALOG,
  type CryptoTransferNetwork,
  type CurrencyCode,
} from '../types/escrow.ts';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map<string, number>(
  Array.from(BASE58_ALPHABET).map((ch, idx) => [ch, idx])
);

function encodeBase58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) {
    zeros += 1;
  }
  const digits: number[] = [0];
  for (let i = zeros; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = '1'.repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58_ALPHABET[digits[i]];
  }
  return out;
}

function decodeBase58(input: string): Uint8Array | null {
  if (!input || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(input)) return null;
  const bytes: number[] = [0];
  for (const ch of input) {
    const val = BASE58_MAP.get(ch);
    if (val === undefined) return null;
    let carry = val;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  for (let i = 0; i < input.length && input[i] === '1'; i += 1) {
    leadingZeros += 1;
  }
  const result = new Uint8Array(leadingZeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    result[result.length - 1 - i] = bytes[i];
  }
  return result;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function utf8ToHex(str: string): `0x${string}` {
  const bytes = new TextEncoder().encode(str);
  return toHex(bytes);
}

function verifyBase58Check(input: string): boolean {
  const decoded = decodeBase58(input);
  if (!decoded || decoded.length < 5) return false;
  const payload = decoded.slice(0, decoded.length - 4);
  const checksum = decoded.slice(decoded.length - 4);
  const firstHash = sha256(toHex(payload));
  const secondHash = hexToBytes(sha256(firstHash));
  return (
    checksum[0] === secondHash[0] &&
    checksum[1] === secondHash[1] &&
    checksum[2] === secondHash[2] &&
    checksum[3] === secondHash[3]
  );
}

function encodeBase58Check(payload: Uint8Array): string {
  const firstHash = sha256(toHex(payload));
  const secondHash = hexToBytes(sha256(firstHash));
  const full = new Uint8Array(payload.length + 4);
  full.set(payload, 0);
  full.set(secondHash.slice(0, 4), payload.length);
  return encodeBase58(full);
}

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function bech32Polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) {
      if ((top >> i) & 1) chk ^= GEN[i];
    }
  }
  return chk;
}

function bech32HrpExpand(hrp: string): number[] {
  return [
    ...Array.from(hrp).map((c) => c.charCodeAt(0) >> 5),
    0,
    ...Array.from(hrp).map((c) => c.charCodeAt(0) & 31),
  ];
}

function verifyBitcoinBech32(addr: string): boolean {
  const lower = addr.toLowerCase();
  if (addr !== lower && addr !== addr.toUpperCase()) return false;
  if (!lower.startsWith('bc1') || lower.length < 14 || lower.length > 90) return false;
  const pos = lower.lastIndexOf('1');
  if (pos < 1 || pos + 7 > lower.length) return false;
  const hrp = lower.slice(0, pos);
  const dataPart = lower.slice(pos + 1);
  const data: number[] = [];
  for (const ch of dataPart) {
    const idx = BECH32_CHARSET.indexOf(ch);
    if (idx === -1) return false;
    data.push(idx);
  }
  const mod = bech32Polymod([...bech32HrpExpand(hrp), ...data]);
  // Bech32 constant = 1 (v0), Bech32m constant = 0x2bc830a3 (Taproot v1+)
  return mod === 1 || mod === 0x2bc830a3;
}

function encodeBitcoinBech32V0(hash20: Uint8Array): string {
  const hrp = 'bc';
  const fiveBitGroups: number[] = [0]; // witness version 0
  let acc = 0;
  let bits = 0;
  for (const b of hash20) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      fiveBitGroups.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) {
    fiveBitGroups.push((acc << (5 - bits)) & 31);
  }
  const values = [...bech32HrpExpand(hrp), ...fiveBitGroups, 0, 0, 0, 0, 0, 0];
  const polymod = bech32Polymod(values) ^ 1;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    checksum.push((polymod >> (5 * (5 - i))) & 31);
  }
  return (
    hrp +
    '1' +
    [...fiveBitGroups, ...checksum].map((v) => BECH32_CHARSET[v]).join('')
  );
}

function crc16Xmodem(data: Uint8Array): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function decodeBase64Url(input: string): Uint8Array | null {
  try {
    const std = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (std.length % 4)) % 4;
    const padded = std + '='.repeat(padLen);
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(padded, 'base64'));
    }
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function encodeBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64url');
  }
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function verifyTonFriendlyAddress(addr: string): boolean {
  if (!/^(?:UQ|EQ)[A-Za-z0-9_-]{46}$/.test(addr)) return false;
  const decoded = decodeBase64Url(addr);
  if (!decoded || decoded.length !== 36) return false;
  const tag = decoded[0];
  if (tag !== 0x11 && tag !== 0x51 && tag !== 0x91 && tag !== 0xd1) return false;
  const body = decoded.slice(0, 34);
  const expectedCrc = (decoded[34] << 8) | decoded[35];
  return crc16Xmodem(body) === expectedCrc;
}

export function isAssetCompatibleWithNetwork(
  asset: Exclude<CurrencyCode, 'ETB'>,
  network: CryptoTransferNetwork
): boolean {
  const entry = CRYPTO_NETWORK_CATALOG.find((n) => n.id === network);
  return Boolean(entry && entry.supportedAssets.includes(asset));
}

export function maskCryptoAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 14) return trimmed;
  return `${trimmed.slice(0, 6)} ···· ${trimmed.slice(-6)}`;
}

export interface ParsedCryptoPayload {
  address: string;
  memoTag?: string;
  detectedNetwork?: CryptoTransferNetwork;
}

const BLOCKED_EVM_ADDRESSES = new Set([
  '0x0000000000000000000000000000000000000000',
  '0x000000000000000000000000000000000000dead',
  '0xffffffffffffffffffffffffffffffffffffffff',
]);

export function isBlockedSpecialEvmAddress(address: string): boolean {
  const lower = address.trim().toLowerCase();
  if (BLOCKED_EVM_ADDRESSES.has(lower)) return true;
  // Block Ethereum precompile addresses (0x000...0001 through 0x000...000a)
  if (/^0x0{39}[0-9a-f]$/.test(lower)) return true;
  return false;
}

export type WalletPasteMistake =
  | { kind: 'SEED_PHRASE'; message: string }
  | { kind: 'TX_OR_PRIVATE_KEY'; message: string }
  | { kind: 'ZERO_OR_BURN'; message: string };

/**
 * Detects dangerous or common beginner paste mistakes BEFORE sending anything
 * to the server (e.g. secret recovery phrases, private keys, transaction hashes,
 * or zero/burn addresses).
 */
export function detectWalletPasteMistake(raw: string): WalletPasteMistake | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const compactHex = cleaned.replace(/^0x/i, '');
  // 64 hex chars (with or without 0x) is a private key or transaction ID — never a wallet address.
  if (/^[a-fA-F0-9]{64}$/.test(compactHex)) {
    return {
      kind: 'TX_OR_PRIVATE_KEY',
      message:
        'STOP — that looks like a transaction ID or private key, not your wallet address. Never share a private key. Copy only your public Receive / Deposit address.',
    };
  }

  // Embedded 66-char 0x tx hash (0x + 64 hex) with no standalone 40-hex address.
  if (/(?<![a-fA-F0-9])0x[a-fA-F0-9]{64}(?![a-fA-F0-9])/.test(cleaned)) {
    return {
      kind: 'TX_OR_PRIVATE_KEY',
      message:
        'That looks like a transaction ID (hash), not a wallet address. Open your wallet and copy your Receive / Deposit address instead.',
    };
  }

  // 12, 15, 18, 21, or 24 plain alphabetic words -> likely a secret recovery / seed phrase!
  const normalizedWords = cleaned
    .replace(/^\d+[.)]\s+/gm, '')
    .split(/[\s,;\n]+/)
    .filter(Boolean);
  if (
    (normalizedWords.length === 12 ||
      normalizedWords.length === 15 ||
      normalizedWords.length === 18 ||
      normalizedWords.length === 21 ||
      normalizedWords.length === 24) &&
    normalizedWords.every((w) => /^[a-z]{3,12}$/i.test(w))
  ) {
    return {
      kind: 'SEED_PHRASE',
      message:
        'STOP — never paste your 12 or 24 secret recovery words anywhere! We cleared it immediately for your safety. Only paste your public Receive / Deposit address.',
    };
  }

  // Known zero / burn / precompile EVM address
  const standaloneEvm = cleaned.match(/(?<![a-fA-F0-9])0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/);
  if (standaloneEvm && isBlockedSpecialEvmAddress(standaloneEvm[0])) {
    return {
      kind: 'ZERO_OR_BURN',
      message:
        'That is a zero/burn address where funds would be lost forever. Copy your real personal Receive / Deposit address instead.',
    };
  }

  return null;
}

export function extractCryptoPayloadFromScanOrPaste(raw: string): ParsedCryptoPayload | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  let working = cleaned;
  let detectedNetwork: CryptoTransferNetwork | undefined;
  let memoTag: string | undefined;

  // Handle common wallet/exchange URI schemes (e.g. ethereum:0x...@137, tron:T..., bitcoin:bc1..., ton://transfer/UQ...?text=...)
  const schemeMatch = working.match(
    /^(ethereum|eth|bnb|bsc|polygon|matic|arbitrum|base|tron|trc20|bitcoin|btc|solana|sol|ton|usdt):(?:\/\/transfer\/)?([^?]+)(?:\?(.*))?$/i
  );
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    working = schemeMatch[2].split('@')[0].trim();
    const query = schemeMatch[3];
    if (query) {
      const params = new URLSearchParams(query);
      const rawMemo =
        params.get('memo') ||
        params.get('tag') ||
        params.get('dt') ||
        params.get('text') ||
        undefined;
      if (rawMemo) {
        const safeMemo = rawMemo.replace(/[\r\n\t\x00-\x1f]/g, '').trim().slice(0, 120);
        if (safeMemo) memoTag = safeMemo;
      }
    }
    if (scheme === 'tron' || scheme === 'trc20') detectedNetwork = 'TRON_TRC20';
    else if (scheme === 'bitcoin' || scheme === 'btc') detectedNetwork = 'BITCOIN';
    else if (scheme === 'solana' || scheme === 'sol') detectedNetwork = 'SOLANA';
    else if (scheme === 'ton') detectedNetwork = 'TON';
    else if (scheme === 'polygon' || scheme === 'matic') detectedNetwork = 'POLYGON';
    else if (scheme === 'arbitrum') detectedNetwork = 'ARBITRUM';
    else if (scheme === 'base') detectedNetwork = 'BASE';
    else if (scheme === 'bnb' || scheme === 'bsc') detectedNetwork = 'BSC';
    else if (scheme === 'ethereum' || scheme === 'eth') detectedNetwork = 'ETHEREUM';
  }

  // Extract standalone address token if user copied a full exchange deposit notice block.
  // Strict lookaround boundaries prevent silently slicing a 64-hex tx hash into a fake 40-hex address!
  const evmMatch = working.match(/(?<![a-fA-F0-9])0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/);
  if (evmMatch) {
    return { address: evmMatch[0], memoTag, detectedNetwork };
  }
  const tronMatch = working.match(/(?<![1-9A-HJ-NP-Za-km-z])T[1-9A-HJ-NP-Za-km-z]{33}(?![1-9A-HJ-NP-Za-km-z])/);
  if (tronMatch) {
    return { address: tronMatch[0], memoTag, detectedNetwork: 'TRON_TRC20' };
  }
  const btcBechMatch = working.match(/(?<![a-zA-Z0-9])bc1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{11,87}(?![a-zA-Z0-9])/i);
  if (btcBechMatch) {
    return { address: btcBechMatch[0].toLowerCase(), memoTag, detectedNetwork: 'BITCOIN' };
  }
  const btcLegacyMatch = working.match(/(?<![1-9A-HJ-NP-Za-km-z])[13][1-9A-HJ-NP-Za-km-z]{25,34}(?![1-9A-HJ-NP-Za-km-z])/);
  if (btcLegacyMatch) {
    return { address: btcLegacyMatch[0], memoTag, detectedNetwork: 'BITCOIN' };
  }
  const tonMatch = working.match(/(?:^|[^A-Za-z0-9_-])((?:UQ|EQ)[A-Za-z0-9_-]{46})(?:[^A-Za-z0-9_-]|$)/);
  if (tonMatch) {
    return { address: tonMatch[1], memoTag, detectedNetwork: 'TON' };
  }
  // Do not match a substring inside a 64-char hex tx hash / private key as a Solana address
  if (!/^[a-fA-F0-9]{45,}$/.test(working.replace(/^0x/i, ''))) {
    const solMatch = working.match(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/);
    if (solMatch && !/^0x/i.test(solMatch[0])) {
      return { address: solMatch[0], memoTag, detectedNetwork: 'SOLANA' };
    }
  }

  return null;
}

export function validateAndNormalizeCryptoAddress(
  rawAddress: string,
  network: CryptoTransferNetwork
): { valid: boolean; normalizedAddress?: string; reason?: string } {
  const trimmed = rawAddress.trim();
  const netInfo = CRYPTO_NETWORK_CATALOG.find((n) => n.id === network);
  if (!netInfo) {
    return { valid: false, reason: 'Unsupported transfer network.' };
  }

  if (netInfo.isEvm) {
    if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      return {
        valid: false,
        reason: `${netInfo.label} requires a valid 42-character 0x EVM address.`,
      };
    }
    if (isBlockedSpecialEvmAddress(trimmed)) {
      return {
        valid: false,
        reason: 'Zero, burn, and system contract addresses cannot be bound to your account.',
      };
    }
    const isAllLower = trimmed === trimmed.toLowerCase();
    const isAllUpper = trimmed.slice(2) === trimmed.slice(2).toUpperCase();
    if (!isAllLower && !isAllUpper && !isAddress(trimmed, { strict: true })) {
      return {
        valid: false,
        reason:
          'EVM address checksum failed (invalid capitalization). Copy or scan the address again.',
      };
    }
    return { valid: true, normalizedAddress: getAddress(trimmed) };
  }

  if (network === 'TRON_TRC20') {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed) || !verifyBase58Check(trimmed)) {
      return {
        valid: false,
        reason: 'Invalid Tron TRC-20 address checksum. Scan the official TRC-20 deposit QR code.',
      };
    }
    return { valid: true, normalizedAddress: trimmed };
  }

  if (network === 'BITCOIN') {
    if (trimmed.toLowerCase().startsWith('bc1')) {
      if (!verifyBitcoinBech32(trimmed)) {
        return {
          valid: false,
          reason: 'Invalid Bitcoin Bech32 (bc1) address checksum.',
        };
      }
      return { valid: true, normalizedAddress: trimmed.toLowerCase() };
    }
    if (!/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(trimmed) || !verifyBase58Check(trimmed)) {
      return {
        valid: false,
        reason: 'Invalid Bitcoin address checksum.',
      };
    }
    return { valid: true, normalizedAddress: trimmed };
  }

  if (network === 'TON') {
    if (!verifyTonFriendlyAddress(trimmed)) {
      return {
        valid: false,
        reason: 'Invalid TON friendly address checksum (expected 48-character UQ/EQ address).',
      };
    }
    return { valid: true, normalizedAddress: trimmed };
  }

  if (network === 'SOLANA') {
    const decoded = decodeBase58(trimmed);
    if (!decoded || decoded.length !== 32) {
      return {
        valid: false,
        reason: 'Invalid Solana SPL wallet address (must decode to 32 bytes).',
      };
    }
    return { valid: true, normalizedAddress: trimmed };
  }

  return { valid: false, reason: 'Unsupported network address format.' };
}

/**
 * Extracts a clean blockchain transaction hash (0x-prefixed 66-char EVM hash or 64-char TRON hex)
 * from either a raw TXID or a pasted block explorer link (Tronscan, Polygonscan, Basescan, Arbiscan, BscScan, Etherscan).
 */
export function extractTxHashFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const evmMatch = trimmed.match(/0x[a-fA-F0-9]{64}/);
  if (evmMatch) return evmMatch[0];
  const bareMatch = trimmed.match(/\b([a-fA-F0-9]{64})\b/);
  if (bareMatch) return bareMatch[1];
  return trimmed;
}

/**
 * Builds a strict https:// block-explorer URL for a validated blockchain TXID.
 * Returns null for internal/ledger references or invalid hashes.
 */
export function getTxExplorerUrl(
  network: string | undefined,
  txHash: string | undefined
): string | null {
  if (!network || !txHash) return null;
  const clean = txHash.trim();
  if (network === 'TRON_TRC20') {
    const bare = clean.replace(/^0x/i, '');
    return /^[0-9a-fA-F]{64}$/.test(bare)
      ? `https://tronscan.org/#/transaction/${bare.toLowerCase()}`
      : null;
  }
  if (network === 'BITCOIN') {
    return /^[0-9a-fA-F]{64}$/.test(clean) ? `https://mempool.space/tx/${clean}` : null;
  }
  if (network === 'SOLANA') {
    return /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(clean) ? `https://solscan.io/tx/${clean}` : null;
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) return null;
  const evmBase: Record<string, string> = {
    POLYGON: 'https://polygonscan.com/tx/',
    ARBITRUM: 'https://arbiscan.io/tx/',
    BASE: 'https://basescan.org/tx/',
    BSC: 'https://bscscan.com/tx/',
    ETHEREUM: 'https://etherscan.io/tx/',
  };
  return Object.prototype.hasOwnProperty.call(evmBase, network)
    ? `${evmBase[network]}${clean}`
    : null;
}

// NOTE: Deterministic/hash-derived fallback custody address generation was intentionally removed
// because those addresses have no private key and permanently burn real user deposits.
// Always configure real operator wallet addresses via ETHIO_ESCROW_DEPOSIT_<NETWORK> env vars.
