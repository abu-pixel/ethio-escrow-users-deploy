import { sha256, stringToBytes } from 'viem';
import { detectClientRuntime, getApiBaseUrl, resolveApiUrl } from './appRuntime.ts';
import { getDeviceDnaHash, getDeviceFingerprint } from './deviceId.ts';
import type {
  BalanceBreakdown,
  CounterpartySummary,
  CryptoAppId,
  CryptoTransferNetwork,
  CryptoTransferRecord,
  CurrencyCode,
  DepositIntentRecord,
  DepositNetworkStatus,
  EscrowOrder,
  EvmChainName,
  LinkedCryptoDestination,
  NicheCategory,
  P2POffer,
  PaymentCapabilities,
  PaymentRail,
  ReceivingRails,
  SettlementMode,
  SmsBridgeEvent,
  UserProfile,
  UserRole,
  UserSupportProfile,
  WithdrawalItem,
} from '../types/escrow.ts';

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ApiErrorMeta {
  code?: string;
  recoverableEmptyAccount?: boolean;
  canRecoverAccount?: boolean;
  canSignInExisting?: boolean;
  requiresPinForNewDevice?: boolean;
  matchedAccountStage?: string;
  maskedIdentifier?: string;
  fullNameHint?: string;
  reasonCode?: string;
  onePersonLock?: boolean;
}

export class ApiError extends Error {
  status?: number;
  code?: string;
  meta?: ApiErrorMeta;
  constructor(message: string, status?: number, meta?: ApiErrorMeta) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = meta?.code;
    this.meta = meta;
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    idempotent?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isRetryableGet = method === 'GET';
  const maxAttempts = isRetryableGet ? 3 : 1;
  const timeoutMs = options.timeoutMs ?? 15000;

  const runtime = detectClientRuntime();
  const apiBase = getApiBaseUrl();
  if (
    runtime === 'native-mobile' &&
    !apiBase &&
    path.startsWith('/api/') &&
    typeof window !== 'undefined' &&
    (window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'ionic:' ||
      (window.location.protocol === 'https:' && window.location.hostname === 'localhost'))
  ) {
    throw new Error(
      'This app build has no server address set (VITE_API_BASE_URL is blank). Set VITE_API_BASE_URL in .env, rebuild, sync Capacitor, and reinstall the APK.'
    );
  }

  let lastError: Error = new Error('Network request failed.');

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const [deviceId, deviceDna] = await Promise.all([
        getDeviceFingerprint().catch(() => ''),
        getDeviceDnaHash().catch(() => ''),
      ]);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-App-Runtime': detectClientRuntime(),
      };
      if (deviceId) {
        headers['X-Device-Fingerprint'] = deviceId;
      }
      if (deviceDna) {
        headers['X-Device-Dna'] = deviceDna;
      }
      if (options.token) {
        headers['Authorization'] = `Bearer ${options.token}`;
      }
      if (options.idempotent) {
        headers['Idempotency-Key'] = createIdempotencyKey();
      }

      const res = await fetch(resolveApiUrl(path), {
        method,
        headers,
        signal: controller.signal,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });

      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();
      let parsed: (T & ApiErrorMeta & { error?: string }) | null = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as T & ApiErrorMeta & { error?: string };
        } catch {
          parsed = null;
        }
      }

      if (!res.ok) {
        const friendlyStatusMsg =
          res.status === 429
            ? 'Too many taps in a row. Please wait a few seconds and try again.'
            : res.status === 401
            ? parsed?.error || 'Please sign in again to continue.'
            : res.status >= 500
            ? 'Our server is busy for a moment. Please try again in a few seconds.'
            : parsed?.error || 'Could not finish that step. Please check your details and try again.';
        const err = new ApiError(
          friendlyStatusMsg,
          res.status,
          parsed
            ? {
                code: parsed.code,
                recoverableEmptyAccount: parsed.recoverableEmptyAccount,
                canRecoverAccount: parsed.canRecoverAccount,
                matchedAccountStage: parsed.matchedAccountStage,
                maskedIdentifier: parsed.maskedIdentifier,
                fullNameHint: parsed.fullNameHint,
                reasonCode: parsed.reasonCode,
                onePersonLock: parsed.onePersonLock,
              }
            : undefined
        );
        if (isRetryableGet && res.status >= 500 && attempt < maxAttempts) {
          lastError = err;
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        throw err;
      }
      if (!parsed || typeof parsed !== 'object' || !contentType.toLowerCase().includes('application/json')) {
        throw new Error('Could not read the server reply. Please check your internet and try again.');
      }
      return parsed;
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      const msg = offlineNow
        ? 'No internet connection right now. Reconnect and try again.'
        : err instanceof Error && err.name === 'AbortError'
        ? 'Your connection feels slow right now. Please tap to try again.'
        : err instanceof Error && /failed to fetch|networkerror|load failed/i.test(err.message)
        ? 'Could not reach the app server. Please check your internet connection.'
        : err instanceof Error
        ? err.message
        : 'Something went wrong. Please try again.';
      lastError = new Error(msg);
      if (isRetryableGet && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

export async function computeTermsSha256(input: {
  title: string;
  nicheCategory: string;
  terms: Record<string, string>;
  currency: string;
  amount: number;
  buyerId: string;
  sellerId: string;
}): Promise<string> {
  const sortedTerms = Object.keys(input.terms)
    .sort()
    .reduce<Record<string, string>>((acc, k) => {
      acc[k] = input.terms[k];
      return acc;
    }, {});

  const canonical = JSON.stringify({
    amount: input.amount.toFixed(8),
    buyerId: input.buyerId,
    currency: input.currency,
    nicheCategory: input.nicheCategory,
    sellerId: input.sellerId,
    terms: sortedTerms,
    title: input.title,
  });

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(canonical);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return (
      '0x' +
      Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    );
  }
  return sha256(stringToBytes(canonical));
}

export const escrowApi = {
  getP2POffers: () => requestJson<{ offers: P2POffer[] }>('/api/p2p/offers'),

  getCounterparties: () =>
    requestJson<{ counterparties: CounterpartySummary[] }>('/api/counterparties'),

  register: (payload: {
    identifier: string;
    fullName: string;
    nickname?: string;
    password: string;
    role: Extract<UserRole, 'TRADER' | 'MERCHANT'>;
    kycTier: 0 | 1 | 2;
    supportProfile?: UserSupportProfile;
    replaceAbandonedSetup?: boolean;
  }) =>
    requestJson<{ token: string; user: UserProfile; recoveryCode?: string }>('/api/auth/register', {
      method: 'POST',
      body: payload,
    }),

  login: (payload: { identifier: string; password: string; pin?: string }) =>
    requestJson<{
      token: string;
      user: UserProfile;
      movedFromOldDevice?: boolean;
      message?: string;
    }>('/api/auth/login', {
      method: 'POST',
      body: payload,
    }),

  logout: (token?: string | null) =>
    requestJson<{ loggedOut: boolean }>('/api/auth/logout', {
      method: 'POST',
      token: token || undefined,
    }),

  lookupAccount: (identifier?: string) =>
    requestJson<{
      found: boolean;
      matchedByDevice?: boolean;
      maskedIdentifier?: string;
      fullNameHint?: string;
      hasRecoveryCode?: boolean;
      hasTelegramLinked?: boolean;
      hasPin?: boolean;
      isIncompleteSetup?: boolean;
      canResetOnThisDevice?: boolean;
      canReleaseEmptySetup?: boolean;
      message: string;
    }>('/api/auth/lookup-account', {
      method: 'POST',
      body: { identifier: identifier?.trim() || undefined },
    }),

  resetPassword: (payload: {
    identifier?: string;
    fullName?: string;
    recoveryCode?: string;
    telegramOtp?: string;
    pin?: string;
    newPassword: string;
  }) =>
    requestJson<{
      token: string;
      user: UserProfile;
      recoveryCode: string;
      message: string;
    }>('/api/auth/reset-password', {
      method: 'POST',
      body: payload,
    }),

  rotateRecoveryCode: (token: string) =>
    requestJson<{
      recoveryCode: string;
      user: UserProfile;
      message: string;
    }>('/api/auth/recovery-code/rotate', {
      method: 'POST',
      token,
    }),

  getTelegramStatus: () =>
    requestJson<{
      enabled: boolean;
      botUsername: string | null;
    }>('/api/auth/telegram/status', {
      method: 'GET',
    }),

  startTelegramLink: (token: string) =>
    requestJson<{
      linkUrl: string;
      botUsername: string;
      expiresAt: string;
      alreadyLinked: boolean;
    }>('/api/auth/telegram/link/start', {
      method: 'POST',
      token,
    }),

  unlinkTelegram: (token: string) =>
    requestJson<{
      unlinked: boolean;
      user: UserProfile;
      message: string;
    }>('/api/auth/telegram/unlink', {
      method: 'POST',
      token,
    }),

  sendTelegramOtp: (identifier?: string) =>
    requestJson<{
      sent: boolean;
      cooldownSeconds?: number;
      message: string;
    }>('/api/auth/telegram/send-otp', {
      method: 'POST',
      body: { identifier: identifier?.trim() || undefined },
    }),

  releaseAbandonedDevice: () =>
    requestJson<{
      released: boolean;
      message: string;
    }>('/api/auth/release-abandoned-device', {
      method: 'POST',
    }),

  sandboxSignIn: (persona: 'CLIENT' | 'MERCHANT' | 'ARBITRATOR') =>
    requestJson<{ token: string; user: UserProfile }>('/api/auth/sandbox', {
      method: 'POST',
      body: { persona },
    }),

  getProfile: (token: string) =>
    requestJson<{
      user: UserProfile;
      claimableBalances: Partial<Record<CurrencyCode, number>>;
      lockedBalances?: Partial<Record<CurrencyCode, number>>;
      balanceBreakdown?: BalanceBreakdown;
      withdrawals: WithdrawalItem[];
      refreshedToken?: string;
    }>('/api/auth/me', { token }),

  deleteAccount: (token: string) =>
    requestJson<{ deleted: boolean }>('/api/auth/me', {
      method: 'DELETE',
      token,
    }),

  updateSecurity: (
    token: string,
    payload: {
      kycTier?: 0 | 1;
      nickname?: string;
      enablePin?: string;
      disablePin?: boolean;
      currentPin?: string;
      currentPassword?: string;
      walletAddress?: string;
      receivingRails?: ReceivingRails;
      supportProfile?: UserSupportProfile;
    }
  ) =>
    requestJson<{ token: string; user: UserProfile }>('/api/auth/security', {
      method: 'POST',
      token,
      body: payload,
    }),

  changePassword: (
    token: string,
    payload: { currentPassword: string; newPassword: string; pin?: string }
  ) =>
    requestJson<{ token: string; user: UserProfile; message: string }>('/api/auth/change-password', {
      method: 'POST',
      token,
      body: payload,
    }),

  revokeOtherSessions: (token: string) =>
    requestJson<{ token: string; user: UserProfile; message: string }>(
      '/api/auth/revoke-other-sessions',
      {
        method: 'POST',
        token,
      }
    ),

  moveAccountToThisDevice: (token: string, password: string) =>
    requestJson<{ token: string; user: UserProfile; message: string }>('/api/auth/move-device', {
      method: 'POST',
      token,
      body: { password },
    }),

  getMyP2POffers: (token: string) =>
    requestJson<{ offers: P2POffer[] }>('/api/p2p/my-offers', { token }),

  createP2POffer: (
    token: string,
    payload: {
      side: 'BUY_CRYPTO' | 'SELL_CRYPTO';
      cryptoAsset: 'USDT' | 'USDC' | 'ETH' | 'BTC';
      chain: 'Polygon' | 'Arbitrum' | 'Tron TRC-20' | 'Ethereum' | 'BSC';
      priceEtbPerUnit: number;
      minEtb: number;
      maxEtb: number;
      availableCrypto: number;
      paymentMethods: PaymentRail[];
      confirmExtremePrice?: boolean;
    }
  ) =>
    requestJson<{
      offer: P2POffer;
      claimableBalances?: Partial<Record<CurrencyCode, number>>;
      lockedBalances?: Partial<Record<CurrencyCode, number>>;
      balanceBreakdown?: BalanceBreakdown;
    }>('/api/p2p/offers', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  updateP2POffer: (
    token: string,
    offerId: string,
    payload: {
      isActive?: boolean;
      priceEtbPerUnit?: number;
      availableCrypto?: number;
      confirmExtremePrice?: boolean;
    }
  ) =>
    requestJson<{
      offer: P2POffer;
      claimableBalances?: Partial<Record<CurrencyCode, number>>;
      lockedBalances?: Partial<Record<CurrencyCode, number>>;
      balanceBreakdown?: BalanceBreakdown;
    }>(`/api/p2p/offers/${offerId}`, {
      method: 'PATCH',
      token,
      body: payload,
    }),

  deleteP2POffer: (token: string, offerId: string) =>
    requestJson<{
      deleted: boolean;
      id: string;
      unlockedCrypto?: number;
      asset?: string;
      claimableBalances?: Partial<Record<CurrencyCode, number>>;
      lockedBalances?: Partial<Record<CurrencyCode, number>>;
      balanceBreakdown?: BalanceBreakdown;
    }>(`/api/p2p/offers/${offerId}`, {
      method: 'DELETE',
      token,
    }),

  createP2POrder: (
    token: string,
    payload: {
      offerId: string;
      cryptoAmount: number;
      paymentRail: PaymentRail;
      settlementMode?: SettlementMode;
    }
  ) =>
    requestJson<{ escrow: EscrowOrder }>('/api/p2p/orders', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  getEscrows: (token: string) =>
    requestJson<{
      escrows: EscrowOrder[];
      claimableBalances: Partial<Record<CurrencyCode, number>>;
      lockedBalances?: Partial<Record<CurrencyCode, number>>;
      balanceBreakdown?: BalanceBreakdown;
    }>('/api/escrows', { token }),

  getArbitrationCases: (token: string) =>
    requestJson<{ cases: EscrowOrder[] }>('/api/arbitration/cases', { token }),

  createEscrow: (
    token: string,
    payload: {
      counterpartyId: string;
      role: 'BUYER' | 'SELLER';
      nicheCategory: NicheCategory;
      title: string;
      terms: Record<string, string>;
      currency: CurrencyCode;
      amount: number;
      paymentRail: PaymentRail;
      settlementMode?: SettlementMode;
      feeSplitPayer?: 'BUYER' | 'SELLER' | 'SPLIT_50_50';
      expiresInHours: number;
      fundImmediately: boolean;
    }
  ) =>
    requestJson<{ escrow: EscrowOrder }>('/api/escrows', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  transitionEscrow: (
    token: string,
    escrowId: string,
    payload: {
      action: 'MARK_FUNDED' | 'SUBMIT_PROOF' | 'RELEASE' | 'CANCEL_OR_TIMEOUT' | 'DISPUTE';
      proofReference?: string;
      proofNotes?: string;
      disputeReason?: string;
      evidenceNote?: string;
      securityPin?: string;
      sellerConfirmedBankApp?: boolean;
      buyerNameMatchConfirmed?: boolean;
    }
  ) =>
    requestJson<{
      escrow: EscrowOrder;
      claimableBalances: Partial<Record<CurrencyCode, number>>;
      lockedBalances?: Partial<Record<CurrencyCode, number>>;
      balanceBreakdown?: BalanceBreakdown;
      strikeNotice?: {
        strikesIn24h: number;
        cooldownMinutes: number;
        cooldownUntil?: string;
        bannedNow: boolean;
        message: string;
      };
    }>(`/api/escrows/${escrowId}/transition`, {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  reportEscrowFraud: (token: string, escrowId: string, reason: string) =>
    requestJson<{ escrow: EscrowOrder }>(`/api/escrows/${escrowId}/report`, {
      method: 'POST',
      token,
      body: { reason },
    }),

  sendEscrowMessage: (token: string, escrowId: string, body: string) =>
    requestJson<{ escrow: EscrowOrder; scamWarning?: string | null }>(
      `/api/escrows/${escrowId}/messages`,
      {
        method: 'POST',
        token,
        body: { body },
      }
    ),

  submitDisputeEvidence: (
    token: string,
    escrowId: string,
    payload: { reference: string; statement: string }
  ) =>
    requestJson<{ escrow: EscrowOrder }>(`/api/escrows/${escrowId}/evidence`, {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  rateEscrow: (
    token: string,
    escrowId: string,
    payload: { score: number; comment?: string }
  ) =>
    requestJson<{ escrow: EscrowOrder }>(`/api/escrows/${escrowId}/rate`, {
      method: 'POST',
      token,
      body: payload,
    }),

  resolveDispute: (
    token: string,
    escrowId: string,
    payload: { buyerBps: number; resolutionSummary: string }
  ) =>
    requestJson<{ escrow: EscrowOrder }>(`/api/escrows/${escrowId}/resolve`, {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  withdrawBalance: (
    token: string,
    payload: {
      currency: CurrencyCode;
      destination?: string;
      linkedDestinationId?: string;
      securityPin?: string;
    }
  ) =>
    requestJson<{
      withdrawal: WithdrawalItem;
      claimableBalances: Partial<Record<CurrencyCode, number>>;
    }>('/api/balances/withdraw', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  getTransfersOverview: (token: string) =>
    requestJson<{
      linkedDestinations: LinkedCryptoDestination[];
      transfers: CryptoTransferRecord[];
      depositIntents: DepositIntentRecord[];
      claimableBalances: Partial<Record<CurrencyCode, number>>;
      feePolicy: {
        inAppFeeRate: number;
        externalTransferFeeRate: number;
        depositFeeRate: number;
      };
      depositNetworks?: DepositNetworkStatus[];
    }>('/api/transfers/overview', { token }),

  linkCryptoDestination: (
    token: string,
    payload: {
      appId: CryptoAppId;
      label: string;
      network: CryptoTransferNetwork;
      asset: Exclude<CurrencyCode, 'ETB'>;
      rawScannedOrPasted: string;
      memoTag?: string;
      verificationMethod: 'WEB3_SIGNATURE' | 'QR_SCAN' | 'CLIPBOARD_VERIFIED';
      signature?: string;
      challengeMessage?: string;
    }
  ) =>
    requestJson<{
      destination: LinkedCryptoDestination;
      linkedDestinations: LinkedCryptoDestination[];
    }>('/api/transfers/linked-destinations', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  removeLinkedCryptoDestination: (token: string, id: string) =>
    requestJson<{ linkedDestinations: LinkedCryptoDestination[] }>(
      `/api/transfers/linked-destinations/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        token,
      }
    ),

  sendCryptoTransfer: (
    token: string,
    payload:
      | {
          routeType: 'EXTERNAL_APP';
          linkedDestinationId?: string;
          directAddress?: string;
          network?: CryptoTransferNetwork;
          appId?: CryptoAppId;
          memoTag?: string;
          label?: string;
          saveAddress?: boolean;
          currency: Exclude<CurrencyCode, 'ETB'>;
          amount: number;
          confirmReceiverOwnership: true;
          securityPin?: string;
        }
      | {
          routeType: 'INTERNAL_USER';
          recipientUserId: string;
          currency: CurrencyCode;
          amount: number;
          securityPin?: string;
        }
  ) =>
    requestJson<{
      transfer: CryptoTransferRecord;
      withdrawal?: WithdrawalItem;
      transfers: CryptoTransferRecord[];
      linkedDestinations?: LinkedCryptoDestination[];
      claimableBalances: Partial<Record<CurrencyCode, number>>;
    }>('/api/transfers/send', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  createDepositIntent: (
    token: string,
    payload: {
      sourceAppId: CryptoAppId;
      network: CryptoTransferNetwork;
      currency: Exclude<CurrencyCode, 'ETB'>;
      expectedAmount?: number;
    }
  ) =>
    requestJson<{
      intent: DepositIntentRecord;
      depositIntents: DepositIntentRecord[];
    }>('/api/transfers/deposit-intent', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  confirmDepositIntent: (
    token: string,
    payload: {
      intentId: string;
      txHash: string;
      amount?: number;
      verificationMethod: 'EXCHANGE_WITHDRAWAL_RECEIPT' | 'ONCHAIN_TX';
      evmChain?: EvmChainName;
    }
  ) =>
    requestJson<{
      intent: DepositIntentRecord;
      transfer: CryptoTransferRecord;
      verifiedAmount?: number;
      explorerTxUrl?: string;
      depositIntents: DepositIntentRecord[];
      transfers: CryptoTransferRecord[];
      claimableBalances: Partial<Record<CurrencyCode, number>>;
    }>('/api/transfers/deposit-confirm', {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  getPaymentConfig: () => requestJson<PaymentCapabilities>('/api/payments/config'),

  verifyWalletOwnership: (
    token: string,
    payload: { walletAddress: string; message: string; signature: string }
  ) =>
    requestJson<{ user: UserProfile }>('/api/auth/verify-wallet', {
      method: 'POST',
      token,
      body: payload,
    }),

  startWalletLink: (token: string) =>
    requestJson<{
      ticket: string;
      connectUrl: string;
      isPublicHttps: boolean;
      expiresInSeconds: number;
      deepLinks: { metamask: string; trust: string; coinbase: string } | null;
    }>('/api/auth/wallet-link/start', {
      method: 'POST',
      token,
    }),

  getWalletLinkStatus: (token: string) =>
    requestJson<{
      walletVerified: boolean;
      walletAddress: string;
      user: UserProfile;
    }>('/api/auth/wallet-link/status', {
      token,
    }),

  submitSmsReceipt: (
    token: string,
    escrowId: string,
    payload: { smsOrReference: string; notes?: string }
  ) =>
    requestJson<{ escrow: EscrowOrder; receiptVerification?: EscrowOrder['receiptVerification'] }>(
      `/api/escrows/${escrowId}/submit-sms-receipt`,
      {
        method: 'POST',
        token,
        body: payload,
        idempotent: true,
      }
    ),

  verifyEscrowReceipt: (token: string, escrowId: string) =>
    requestJson<{ escrow: EscrowOrder; receiptVerification: NonNullable<EscrowOrder['receiptVerification']> }>(
      `/api/escrows/${escrowId}/verify-receipt`,
      {
        method: 'POST',
        token,
        body: {},
      }
    ),

  verifyOnchainEscrowReceipt: (
    token: string,
    escrowId: string,
    payload: {
      chain: EvmChainName;
      txHash: string;
      customVaultAddress?: string;
      purpose?: 'FUND' | 'SETTLE_PAYOUT';
    }
  ) =>
    requestJson<{
      escrow: EscrowOrder;
      receipt: {
        chain: EvmChainName;
        chainId: number;
        txHash: string;
        blockNumber: string;
        explorerTxUrl: string;
      };
    }>(`/api/escrows/${escrowId}/verify-onchain`, {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  verifyOnchainBalanceLock: (
    token: string,
    escrowId: string,
    payload: {
      chain: EvmChainName;
      walletAddress: string;
      message: string;
      signature: string;
    }
  ) =>
    requestJson<{
      escrow: EscrowOrder;
      balanceVerified: string;
      chain: EvmChainName;
    }>(`/api/escrows/${escrowId}/verify-onchain-lock`, {
      method: 'POST',
      token,
      body: payload,
      idempotent: true,
    }),

  getSmsBridgeEvents: (token: string) =>
    requestJson<{ events: SmsBridgeEvent[] }>('/api/webhooks/etb-sms/events', { token }),

  testSmsBridge: (
    token: string,
    payload: { smsText: string; sender?: string; escrowId?: string }
  ) =>
    requestJson<{
      verified: boolean;
      escrow: EscrowOrder;
      reference: string;
      amountEtb: number;
    }>('/api/webhooks/etb-sms/test', {
      method: 'POST',
      token,
      body: payload,
    }),
};
