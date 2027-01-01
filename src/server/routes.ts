import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { getAddress, verifyMessage } from 'viem';
import { z } from 'zod';
import {
  calculateExternalWithdrawalQuote,
  DEFAULT_EXTERNAL_FEE_RATE,
  EXTERNAL_NETWORK_FEE_POLICIES,
} from '../lib/cryptoFees.ts';
import {
  DEFAULT_REFERENCE_USDT_ETB,
  MIN_OFFER_USDT,
  validateOfferMinimums,
} from '../lib/offerRules.ts';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  authRateLimiter,
  computeCanonicalTermsHash,
  financialRateLimiter,
  generateUserRecoveryCode,
  getDeviceDnaHashFromRequest,
  getDeviceFingerprintHash,
  getRequestIp,
  hashPassword,
  idempotencyGuard,
  isEnvAdminEmailConfigured,
  isEnvAdminPasscodeConfigured,
  isEnvOwnerSealConfigured,
  maskIdentifierHint,
  maskNameHint,
  normalizeRecoveryCode,
  requireActivePlatformAndUser,
  requireAdmin,
  requireAdminDeviceBinding,
  requireAuth,
  resolveWebAuthnRp,
  signAdminAuthToken,
  signAuthToken,
  strictAdminAuthRateLimiter,
  verifyAdminAuthToken,
  verifyAuthToken,
  verifyEnvAdminEmail,
  verifyEnvAdminPasscode,
  verifyEnvOwnerSeal,
  verifyPassword,
  verifyWebhookHmac,
  verifyWebhookSharedSecret,
  type AuthedAdminRequest,
  type AuthedRequest,
} from './security.ts';
import {
  buildEtbPaymentMemo,
  buildReceiptVerificationUrl,
  extractReferenceFromEthiopianSms,
  findDepositOnOtherConfiguredEvmChain,
  getConfiguredDepositNetworks,
  getPlatformDepositAddress,
  getPublicPaymentCapabilities,
  getReadinessSummary,
  getSupportedDepositAssets,
  isConfiguredPlatformDepositAddress,
  isTrustedEthiopianBankSmsSender,
  verifyEvmDepositTx,
  verifyOnchainEscrowTx,
  verifyOnchainWalletBalance,
  verifyTronTrc20DepositTx,
} from './payments.ts';
import {
  detectSuspiciousReceiptUrl,
  verifyOfficialReceiptForEscrow,
} from './receiptVerifier.ts';
import {
  generateTelegramLinkToken,
  generateTelegramOtp,
  getTelegramBotConfig,
  isTelegramConfigured,
  sendTelegramMessage,
  verifyTelegramWebhookSecret,
} from './telegram.ts';
import {
  buildWalletDeepLinks,
  buildWalletLinkMessage,
  createWalletLinkTicket,
  isWalletTicketUsed,
  markWalletTicketUsed,
  resolvePublicServerOrigin,
  verifyWalletLinkTicket,
} from './walletBridge.ts';
import {
  addLinkedDestination,
  adjustP2POfferLiquidity,
  allocateOnchainId,
  applyUserRating,
  atomicCancelOrRefundEscrow,
  atomicReleaseEscrow,
  atomicResolveDisputeEscrow,
  banEntity,
  banUserAccount,
  clearAdminAuthStrikes,
  completeDepositIntent,
  completeDepositIntentByAdmin,
  consumeLockedOfferBalance,
  createDepositIntent,
  createFundedEscrowAtomic,
  createP2POffer,
  createUser,
  creditClaimableBalance,
  debitClaimableBalanceToLock,
  deleteP2POffer,
  deleteP2POfferByAdmin,
  deleteUserAccount,
  executeExternalCryptoTransfer,
  executeInternalCryptoTransfer,
  exportAdminDatabase,
  findAnyP2POfferById,
  findDepositIntent,
  findEscrowById,
  findEscrowByMemoOrId,
  findGlobalAddressOwner,
  findP2POfferById,
  findUserById,
  findUserByIdentifier,
  findUserByNickname,
  getActiveHoldingAccount,
  getAdminDatabaseDiagnostics,
  getAdminPasskeys,
  getAdminSettings,
  getClaimableBalances,
  getLockedBalances,
  getPublicStats,
  getUserBalanceBreakdown,
  getUserFullDossierForAdmin,
  isAccountIncompleteAndEmpty,
  isDepositTxHashUsedGlobally,
  isEntityBanned,
  isOnchainTxHashUsedElsewhere,
  isProofReferenceUsedElsewhere,
  issueAdminSession,
  listActiveAdminSessions,
  listAllCryptoTransfersForAdmin,
  listAllDepositIntentsForAdmin,
  listAllEscrows,
  listAllP2POffersForAdmin,
  listAllUsersForAdmin,
  listAllWithdrawalsForAdmin,
  listBannedEntities,
  listAllUsers,
  listCounterparties,
  listCryptoTransfers,
  listDepositIntents,
  listDisputedEscrows,
  listEscrowsForUser,
  listFeeRevenues,
  listGlobalActivityForAdmin,
  listLinkedDestinations,
  listMerchantP2POffers,
  listP2POffers,
  listSecurityEvents,
  listSmsBridgeEventsForAdmin,
  listSmsBridgeEventsForUser,
  listWithdrawals,
  lockBalanceForOffer,
  recordAdminAuthStrike,
  recordBuyerSpamStrike,
  recordFeeRevenue,
  recordSecurityEvent,
  recordSmsBridgeEvent,
  recordUserActivity,
  releaseAbandonedDeviceSetup,
  reserveP2POfferLiquidity,
  removeAdminPasskey,
  removeLinkedDestination,
  revokeAdminSession,
  revokeAllAdminSessions,
  revokeOtherAdminSessions,
  saveEscrow,
  settleWithdrawalByAdmin,
  syncMerchantOfferDisplayName,
  syncStateFromRemoteIfStale,
  syncStoreFromDisk,
  toggleP2POfferByAdmin,
  unbanEntity,
  unlockBalanceFromOffer,
  updateAdminSettings,
  updateP2POffer,
  updateUser,
  upsertAdminPasskey,
  withdrawClaimableBalance,
  withEscrowLock,
} from './store.ts';
import {
  generateSafeNickname,
  resolvePublicDisplayName,
  validatePublicNickname,
} from '../lib/nickname.ts';
import {
  detectWalletPasteMistake,
  extractCryptoPayloadFromScanOrPaste,
  extractTxHashFromInput,
  isAssetCompatibleWithNetwork,
  maskCryptoAddress,
  validateAndNormalizeCryptoAddress,
} from '../lib/cryptoAddress.ts';
import { CRYPTO_APP_CATALOG, CRYPTO_NETWORK_CATALOG } from '../types/escrow.ts';
import {
  areLikelySamePerson,
  canonicalizeIdentifier,
  checkOnePersonConflict,
  computeIdDocumentBlindHash,
  computePaymentRailBlindHashes,
  computePhoneBlindHash,
  detectScamChatWarning,
} from './antiFarm.ts';
import { registerCustomFeatures } from './features/index.ts';
import type {
  CryptoAppId,
  CryptoTransferNetwork,
  CurrencyCode,
  DepositIntentRecord,
  EscrowOrderRecord,
  EvmChainName,
  FeeCollectionWallet,
  LinkedCryptoDestinationRecord,
  NicheCategory,
  OperatorHoldingAccount,
  PaymentRail,
  PlatformAdminSettings,
  SettlementMode,
  UserRecord,
} from './types.ts';

export const apiRouter = Router();

const NICHE_CATEGORIES: [NicheCategory, ...NicheCategory[]] = [
  'P2P_CRYPTO_EXCHANGE',
  'FREELANCE_SOFTWARE',
  'DESIGN_MEDIA',
  'ECOMMERCE_GOODS',
  'REAL_ESTATE_RENTAL',
  'AUTOMOTIVE_MACHINERY',
  'AGRICULTURE_COMMODITIES',
  'DIGITAL_ASSETS_DOMAINS',
  'LOCAL_SERVICES',
  'LOGISTICS_FREIGHT',
  'CUSTOM',
];

const CURRENCIES: [CurrencyCode, ...CurrencyCode[]] = ['ETB', 'USDT', 'USDC', 'ETH', 'BTC'];
const PAYMENT_RAILS: [PaymentRail, ...PaymentRail[]] = [
  'ONCHAIN_VAULT',
  'TELEBIRR',
  'CBE_BIRR',
  'CBE_TRANSFER',
  'ABYSSINIA',
  'DASHEN_AMOLE',
  'AWASH_BIRR',
  'COOP_BANK',
  'OROMIA_BANK',
  'TSEHAY_BANK',
  'MPESA_ETHIOPIA',
  'WEGAGEN_BANK',
  'HIBRET_BANK',
  'NIB_BANK',
  'ZEMEN_BANK',
  'BUNNA_BANK',
  'BERHAN_BANK',
  'ABAY_BANK',
  'ENAT_BANK',
  'LION_BANK',
  'ADDIS_BANK',
  'GLOBAL_BANK',
  'ZAMZAM_BANK',
  'HIJRA_BANK',
  'SHABELLE_BANK',
  'SINQEE_BANK',
  'AHADU_BANK',
  'AMHARA_BANK',
  'TSIDEY_BANK',
  'GOH_BETOCH',
  'GADAA_BANK',
  'RAMMIS_BANK',
  'HELLO_CASH',
  'KACHA',
  'CHAPA',
];

function sanitizeUser(u: UserRecord, includeSupportProfile = false) {
  const base = {
    id: u.id,
    identifier: u.identifier,
    fullName: u.fullName,
    nickname: u.nickname || resolvePublicDisplayName(u),
    role: u.role,
    walletAddress: u.walletAddress,
    walletVerified: Boolean(u.walletVerified),
    receivingRails: u.receivingRails || {},
    kycTier: u.kycTier,
    totpEnabled: u.totpEnabled,
    hasRecoveryCode: Boolean(u.recoveryCodeHash && u.recoveryCodeSalt),
    hasTelegramLinked: Boolean(u.telegramChatId),
    telegramLinkedUsername: u.telegramUsername,
    telegramLinkedAt: u.telegramLinkedAt,
    passwordResetCount: u.passwordResetCount || 0,
    lastSeenAt: u.lastSeenAt || u.lastLoginAt,
    ratingAvg: u.ratingAvg,
    completedCount: u.completedCount,
    isFrozen: Boolean(u.isFrozen),
    frozenReason: u.frozenReason,
    isBanned: Boolean(u.isBanned),
    bannedReason: u.bannedReason,
    bannedAt: u.bannedAt,
    spamStrikes24h: (u.spamStrikeTimestamps || []).filter(
      (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) > Date.now() - 24 * 3600 * 1000
    ).length,
    tradeCooldownUntil: u.tradeCooldownUntil,
    withdrawCooldownUntil: u.withdrawCooldownUntil,
    withdrawCooldownReason: u.withdrawCooldownReason,
    createdAt: u.createdAt,
  };
  if (!includeSupportProfile) {
    return base;
  }
  return {
    ...base,
    lastLoginAt: u.lastLoginAt,
    lastLoginIp: u.lastLoginIp,
    deviceResetCount: u.deviceResetCount || 0,
    supportProfile: u.supportProfile
      ? {
          phoneNumber: u.supportProfile.phoneNumber,
          cityRegion: u.supportProfile.cityRegion,
          telegramHandle: u.supportProfile.telegramHandle,
          idDocumentType: u.supportProfile.idDocumentType,
          idNumberRef: u.supportProfile.idNumberRef,
          supportConsent: u.supportProfile.supportConsent,
          updatedAt: u.supportProfile.updatedAt,
        }
      : {},
  };
}

const SupportProfileSchema = z.object({
  phoneNumber: z.string().max(40).optional(),
  cityRegion: z.string().max(80).optional(),
  telegramHandle: z.string().max(60).optional(),
  idDocumentType: z.enum(['FAYDA', 'PASSPORT', 'DRIVING_LICENSE', 'KEBELE_ID', 'OTHER']).optional(),
  idNumberRef: z.string().max(80).optional(),
  supportConsent: z.boolean().optional(),
});

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'ethio-escrow',
    stats: getPublicStats(),
    readiness: {
      ...getReadinessSummary(),
      telegramConfigured: isTelegramConfigured(),
    },
  });
});

apiRouter.get('/p2p/offers', (_req, res) => {
  res.json({ offers: listP2POffers() });
});

apiRouter.get('/p2p/my-offers', requireAuth, (req: AuthedRequest, res) => {
  res.json({ offers: listMerchantP2POffers(req.user!.userId) });
});

apiRouter.get('/counterparties', (_req: AuthedRequest, res) => {
  const masked = listCounterparties().map((c) => ({
    ...c,
    identifier: maskIdentifierHint(c.identifier),
    walletAddress: '',
  }));
  res.json({ counterparties: masked });
});

const RegisterSchema = z.object({
  identifier: z.string().min(4).max(120),
  fullName: z.string().min(2).max(80),
  nickname: z.string().max(40).optional(),
  password: z.string().min(8).max(128),
  role: z.enum(['TRADER', 'MERCHANT']).default('TRADER'),
  kycTier: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(2),
  supportProfile: SupportProfileSchema.optional(),
  replaceAbandonedSetup: z.boolean().optional(),
});

const INSTALLED_APP_RUNTIMES = new Set(['installed-pwa', 'native-mobile', 'desktop-app']);

function isInstalledAppRequest(req: Request): boolean {
  const runtimeHeader = (req.header('x-app-runtime') || '').trim().toLowerCase();
  return INSTALLED_APP_RUNTIMES.has(runtimeHeader);
}

function verifyUserPin(user: UserRecord, rawPin?: string): boolean {
  if (!user.totpPinHash || !rawPin) return false;
  const pin = rawPin.trim();
  if (!/^\d{6}$/.test(pin)) return false;
  if (user.totpPinHash.includes(':')) {
    const [salt, storedHash] = user.totpPinHash.split(':');
    return Boolean(salt && storedHash && verifyPassword(pin, salt, storedHash));
  }
  const candidate = crypto.createHash('sha256').update(pin).digest();
  const stored = Buffer.from(user.totpPinHash, 'hex');
  return stored.length === candidate.length && crypto.timingSafeEqual(candidate, stored);
}

apiRouter.post('/auth/register', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error:
        'No web version exists. Download and install the Ethio-Escrow app on your phone or laptop to register.',
      appInstallRequired: true,
    });
  }

  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please check your name, email/phone, and password (at least 8 characters).' });
  }

  const { identifier, fullName, password, role, kycTier, supportProfile, replaceAbandonedSetup } = parsed.data;
  const deviceHash = getDeviceFingerprintHash(req);
  const deviceDnaHash = getDeviceDnaHashFromRequest(req);
  const ip = getRequestIp(req);
  let allUsers = listAllUsers();

  let onePersonConflict = checkOnePersonConflict({
    users: allUsers,
    identifier,
    deviceHash,
    deviceDnaHash,
    phoneNumber: supportProfile?.phoneNumber,
    supportProfile,
  });

  // Soft, safe recovery ONLY for completely empty unfinished setups on this exact device.
  // Never weakens protection for funded, verified, bank-bound, seed, frozen, or banned accounts!
  if (
    onePersonConflict &&
    (onePersonConflict.reasonCode === 'DUPLICATE_DEVICE_KEY' ||
      onePersonConflict.reasonCode === 'DUPLICATE_DEVICE_DNA') &&
    onePersonConflict.matchedUserId &&
    isAccountIncompleteAndEmpty(onePersonConflict.matchedUserId)
  ) {
    const matchedUser = findUserById(onePersonConflict.matchedUserId);
    const sameDeviceConfirmed = Boolean(
      matchedUser &&
        ((deviceHash && matchedUser.registeredDeviceHash === deviceHash) ||
          (deviceDnaHash && matchedUser.deviceDnaHash === deviceDnaHash))
    );
    if (matchedUser && sameDeviceConfirmed) {
      if (replaceAbandonedSetup === true) {
        const released = await releaseAbandonedDeviceSetup(
          matchedUser.id,
          `User restarted empty unfinished sign-up as ${identifier.trim()}`,
          ip
        );
        if (released) {
          await recordSecurityEvent({
            severity: 'LOW',
            type: 'ABANDONED_SETUP_REPLACED',
            ipAddress: ip,
            userId: matchedUser.id,
            deviceFingerprintHash: deviceHash,
            path: req.originalUrl,
            details: `Released empty unfinished setup (${matchedUser.id}) so the same device could restart sign-up cleanly.`,
            actionTaken: 'LOGGED',
          });
          allUsers = listAllUsers();
          onePersonConflict = checkOnePersonConflict({
            users: allUsers,
            identifier,
            deviceHash,
            deviceDnaHash,
            phoneNumber: supportProfile?.phoneNumber,
            supportProfile,
          });
        }
      } else {
        return res.status(409).json({
          error:
            'We found an unfinished empty sign-up on this phone (no money, no bank, no trades). You can recover it right now or start fresh in one tap.',
          reasonCode: onePersonConflict.reasonCode,
          onePersonLock: true,
          recoverableEmptyAccount: true,
          matchedAccountStage: 'INCOMPLETE',
          maskedIdentifier: maskIdentifierHint(matchedUser.identifier),
          fullNameHint: maskNameHint(matchedUser.fullName),
        });
      }
    }
  }

  if (onePersonConflict) {
    const matched = onePersonConflict.matchedUserId ? findUserById(onePersonConflict.matchedUserId) : undefined;
    await recordSecurityEvent({
      severity: 'HIGH',
      type: `ACCOUNT_FARMING_BLOCKED_${onePersonConflict.reasonCode}`,
      ipAddress: ip,
      deviceFingerprintHash: deviceHash,
      path: req.originalUrl,
      details: `Blocked duplicate registration (${onePersonConflict.reasonCode}) for ${identifier.trim()}.`,
      actionTaken: 'BLOCKED',
    });
    const canSignInExisting =
      onePersonConflict.reasonCode === 'DUPLICATE_IDENTIFIER' ||
      onePersonConflict.reasonCode === 'DUPLICATE_PHONE';
    return res.status(409).json({
      error: canSignInExisting
        ? 'An account with this email or phone already exists. Tap "Sign In & Move From Old Phone" below — signing in moves your account here and automatically signs out your old phone.'
        : onePersonConflict.message,
      reasonCode: onePersonConflict.reasonCode,
      onePersonLock: true,
      maskedIdentifier: matched ? maskIdentifierHint(matched.identifier) : undefined,
      canRecoverAccount: Boolean(matched),
      canSignInExisting,
    });
  }

  const now = new Date().toISOString();
  const { hash, salt } = hashPassword(password);
  const recoveryCode = generateUserRecoveryCode();
  const recoveryHashed = hashPassword(recoveryCode);
  const phoneHash = computePhoneBlindHash(supportProfile?.phoneNumber || identifier);
  const idDocumentHash = computeIdDocumentBlindHash(supportProfile);
  const takenNicknames = new Set(
    allUsers
      .map((u) => (u.nicknameNormalized || u.nickname || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const rawNick = parsed.data.nickname?.trim() || '';
  let assignedNickname: string;
  if (rawNick) {
    const nickCheck = validatePublicNickname(rawNick, fullName);
    if (!nickCheck.valid || !nickCheck.nickname || !nickCheck.normalized) {
      return res.status(400).json({
        error: nickCheck.reason || 'Please choose a different username.',
      });
    }
    if (takenNicknames.has(nickCheck.normalized)) {
      return res.status(409).json({
        error: 'That username is already taken. Please try another or select Suggest one.',
      });
    }
    assignedNickname = nickCheck.nickname;
  } else {
    assignedNickname = generateSafeNickname(fullName, takenNicknames);
  }

  const newUser: UserRecord = {
    id: 'usr_' + crypto.randomUUID().slice(0, 12),
    identifier: identifier.trim(),
    canonicalIdentifier: canonicalizeIdentifier(identifier),
    fullName: fullName.trim(),
    nickname: assignedNickname,
    nicknameNormalized: assignedNickname.toLowerCase(),
    role,
    walletAddress: '',
    registeredDeviceHash: deviceHash,
    deviceDnaHash,
    identityHashes: {
      phoneHash: phoneHash || undefined,
      idDocumentHash: idDocumentHash || undefined,
      paymentRailHashes: [],
    },
    supportProfile: supportProfile
      ? {
          phoneNumber: supportProfile.phoneNumber?.trim() || undefined,
          cityRegion: supportProfile.cityRegion?.trim() || undefined,
          telegramHandle: supportProfile.telegramHandle?.trim() || undefined,
          idDocumentType: supportProfile.idDocumentType,
          idNumberRef: supportProfile.idNumberRef?.trim() || undefined,
          supportConsent: Boolean(supportProfile.supportConsent),
          updatedAt: now,
        }
      : undefined,
    kycTier,
    totpEnabled: false,
    passwordHash: hash,
    passwordSalt: salt,
    recoveryCodeHash: recoveryHashed.hash,
    recoveryCodeSalt: recoveryHashed.salt,
    recoveryCodeUpdatedAt: now,
    passwordResetCount: 0,
    abandonedResetCount: 0,
    tokenVersion: 1,
    ratingAvg: 5.0,
    completedCount: 0,
    lastLoginAt: now,
    lastSeenAt: now,
    lastLoginIp: ip,
    loginCount: 1,
    deviceResetCount: 0,
    createdAt: now,
  };

  recordUserActivity(
    newUser,
    'REGISTER',
    `Created account as ${role} (${identifier.trim()})${replaceAbandonedSetup ? ' after releasing empty unfinished setup' : ''}`,
    ip
  );
  await createUser(newUser);
  const token = signAuthToken(newUser);
  return res.status(201).json({ token, user: sanitizeUser(newUser, true), recoveryCode });
});

const LoginSchema = z.object({
  identifier: z.string().min(4).max(120),
  password: z.string().min(1).max(128),
  pin: z.string().regex(/^\d{6}$/).optional(),
});

apiRouter.post('/auth/login', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error:
        'No web version exists. Open the downloaded Ethio-Escrow app on your phone or laptop.',
      appInstallRequired: true,
    });
  }

  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid credentials format.' });
  }

  const user = findUserByIdentifier(parsed.data.identifier);
  if (user?.loginLockedUntil) {
    const lockedUntilMs = Date.parse(user.loginLockedUntil);
    if (Number.isFinite(lockedUntilMs) && lockedUntilMs > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 60000));
      return res.status(429).json({
        error: `Too many wrong password attempts. Sign-in is paused for ${minsLeft} more minute(s) to protect your account (or use Forgot Password? to reset now).`,
        code: 'ACCOUNT_TEMPORARILY_LOCKED',
      });
    }
  }
  if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordSalt, user.passwordHash)) {
    if (user) {
      const nextFails = (user.failedLoginCount || 0) + 1;
      user.failedLoginCount = nextFails;
      if (nextFails >= 5) {
        user.loginLockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        user.failedLoginCount = 0;
        await recordSecurityEvent({
          severity: 'HIGH',
          type: 'LOGIN_LOCKED_BRUTE_FORCE',
          ipAddress: getRequestIp(req),
          userId: user.id,
          deviceFingerprintHash: getDeviceFingerprintHash(req),
          path: req.originalUrl,
          details: `Temporarily locked sign-in for ${user.fullName} (15 min) after 5 consecutive wrong password attempts.`,
          actionTaken: 'BLOCKED',
        });
        if (user.telegramChatId && isTelegramConfigured()) {
          void sendTelegramMessage(
            user.telegramChatId,
            '⚠️ Security Alert: Someone entered the wrong password on your Ethio-Escrow account 5 times. Sign-in is paused for 15 minutes for your safety. If this was not you, change your password right away.'
          ).catch(() => undefined);
        }
      }
      await updateUser(user);
    }
    return res.status(401).json({
      error: 'That email/phone or password did not match. Tap "Forgot email or password?" below to recover right away.',
    });
  }
  if (user.failedLoginCount || user.loginLockedUntil) {
    user.failedLoginCount = 0;
    user.loginLockedUntil = undefined;
  }

  const ban = isEntityBanned({
    ip: getRequestIp(req),
    deviceHash: getDeviceFingerprintHash(req),
    userId: user.id,
  });
  if (user.isBanned || ban) {
    return res.status(403).json({
      error: `Account permanently banned (${user.bannedReason || ban?.reason || 'Security policy violation'}).`,
      banned: true,
    });
  }

  const loginDeviceHash = getDeviceFingerprintHash(req);
  const loginDeviceDna = getDeviceDnaHashFromRequest(req);
  const loginIp = getRequestIp(req);
  const isRealHash = (value?: string | null): value is string =>
    Boolean(value && !value.startsWith('bypass_'));

  if (!user.canonicalIdentifier) {
    user.canonicalIdentifier = canonicalizeIdentifier(user.identifier);
  }

  const otherUsers = listAllUsers().filter((u) => u.id !== user.id);
  const hasExistingDevice =
    isRealHash(user.registeredDeviceHash) || isRealHash(user.deviceDnaHash);
  const sameDeviceHash =
    isRealHash(loginDeviceHash) &&
    isRealHash(user.registeredDeviceHash) &&
    loginDeviceHash === user.registeredDeviceHash;
  const sameDeviceDna =
    isRealHash(loginDeviceDna) &&
    isRealHash(user.deviceDnaHash) &&
    loginDeviceDna === user.deviceDnaHash;
  const incomingHasRealDevice = isRealHash(loginDeviceHash) || isRealHash(loginDeviceDna);
  const isDifferentDevice =
    hasExistingDevice && !sameDeviceHash && !sameDeviceDna && incomingHasRealDevice;

  let movedFromOldDevice = false;
  const now = new Date().toISOString();

  if (isDifferentDevice) {
    if (
      isRealHash(loginDeviceHash) &&
      otherUsers.some((u) => u.registeredDeviceHash === loginDeviceHash)
    ) {
      return res.status(409).json({
        error:
          'This phone already belongs to another account. One person can only use one account.',
        reasonCode: 'DEVICE_BELONGS_TO_OTHER_ACCOUNT',
      });
    }
    if (
      isRealHash(loginDeviceDna) &&
      otherUsers.some((u) => u.deviceDnaHash === loginDeviceDna)
    ) {
      return res.status(409).json({
        error:
          'This device hardware already belongs to another account. One person can only use one account.',
        reasonCode: 'DEVICE_BELONGS_TO_OTHER_ACCOUNT',
      });
    }

    if (user.totpEnabled && user.totpPinHash) {
      if (!parsed.data.pin || !verifyUserPin(user, parsed.data.pin)) {
        return res.status(409).json({
          error:
            'New phone detected. Enter your 6-digit security PIN to move your account here and sign out your old phone.',
          code: 'NEW_DEVICE_PIN_REQUIRED',
          requiresPinForNewDevice: true,
        });
      }
    }

    // Single active device: revoke every older session immediately and bind this new phone.
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    if (isRealHash(loginDeviceHash)) user.registeredDeviceHash = loginDeviceHash;
    if (isRealHash(loginDeviceDna)) user.deviceDnaHash = loginDeviceDna;
    user.deviceResetCount = (user.deviceResetCount || 0) + 1;
    user.withdrawCooldownUntil = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
    user.withdrawCooldownReason =
      'Account was moved to a new phone on sign-in (12-hour safety hold on withdrawals).';
    movedFromOldDevice = true;

    recordUserActivity(
      user,
      'MOVE_DEVICE',
      'Signed in on a new phone — moved account here and signed out all old devices',
      loginIp
    );
    await recordSecurityEvent({
      severity: 'LOW',
      type: 'USER_DEVICE_MOVED_LOST_PHONE',
      ipAddress: loginIp,
      userId: user.id,
      deviceFingerprintHash: loginDeviceHash,
      path: req.originalUrl,
      details: `${user.fullName} signed in on a new phone; old device sessions were automatically signed out.`,
      actionTaken: 'LOGGED',
    });

    if (user.telegramChatId && isTelegramConfigured()) {
      void sendTelegramMessage(
        user.telegramChatId,
        `🔐 Security Alert: Your Ethio-Escrow account was moved to a new phone and your old phone was signed out. Withdrawals are paused for 12 hours for safety. If this was not you, recover your account right away.`
      ).catch(() => undefined);
    }
  } else {
    if (
      isRealHash(loginDeviceHash) &&
      !user.registeredDeviceHash &&
      !otherUsers.some((u) => u.registeredDeviceHash === loginDeviceHash)
    ) {
      user.registeredDeviceHash = loginDeviceHash;
    }
    if (
      isRealHash(loginDeviceDna) &&
      !user.deviceDnaHash &&
      !otherUsers.some((u) => u.deviceDnaHash === loginDeviceDna)
    ) {
      user.deviceDnaHash = loginDeviceDna;
    }
    recordUserActivity(user, 'LOGIN', 'Signed in to the app', loginIp);
  }

  user.lastLoginAt = now;
  user.lastSeenAt = now;
  user.lastLoginIp = loginIp;
  user.loginCount = (user.loginCount || 0) + 1;
  await updateUser(user);

  // Sign AFTER any tokenVersion bump so the new phone gets the active session immediately.
  const token = signAuthToken(user);
  return res.json({
    token,
    user: sanitizeUser(user, true),
    movedFromOldDevice,
    message: movedFromOldDevice
      ? 'Your account moved to this phone and your old phone has been signed out automatically. Withdrawals are paused for 12 hours for your safety.'
      : undefined,
  });
});

apiRouter.post('/auth/logout', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const rawTok = authHeader.slice(7).trim();
    const payload = verifyAuthToken(rawTok);
    if (payload?.userId) {
      const user = findUserById(payload.userId);
      if (user && (user.tokenVersion || 1) === (payload.tokenVersion || 1)) {
        user.tokenVersion = (user.tokenVersion || 1) + 1;
        user.lastSeenAt = new Date().toISOString();
        recordUserActivity(user, 'LOGOUT', 'Signed out cleanly (session revoked)', getRequestIp(req));
        await updateUser(user);
      }
    }
  }
  return res.json({ loggedOut: true });
});

const LookupAccountSchema = z.object({
  identifier: z.string().max(120).optional(),
});

/**
 * Self-service masked account lookup ("Forgot Email / Phone / Unfinished Setup").
 * Never leaks raw emails, phone numbers, balances, or password hashes.
 */
apiRouter.post('/auth/lookup-account', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error: 'Open the installed Ethio-Escrow app to look up your account.',
      appInstallRequired: true,
    });
  }
  const parsed = LookupAccountSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please check what you typed and try again.' });
  }

  const deviceHash = getDeviceFingerprintHash(req);
  const deviceDnaHash = getDeviceDnaHashFromRequest(req);
  const queryId = parsed.data.identifier?.trim();
  const allUsers = listAllUsers();

  let matched: UserRecord | undefined;
  let matchedByDevice = false;

  if (queryId && queryId.length >= 4) {
    matched = findUserByIdentifier(queryId);
    if (!matched) {
      const incomingPhoneHash = computePhoneBlindHash(queryId);
      if (incomingPhoneHash) {
        matched = allUsers.find((u) => u.identityHashes?.phoneHash === incomingPhoneHash);
      }
    }
  }

  if (!matched && (deviceHash || deviceDnaHash)) {
    matched = allUsers.find(
      (u) =>
        (deviceHash && !deviceHash.startsWith('bypass_') && u.registeredDeviceHash === deviceHash) ||
        (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && u.deviceDnaHash === deviceDnaHash)
    );
    if (matched) matchedByDevice = true;
  }

  if (!matched) {
    return res.json({
      found: false,
      message: 'We did not find an account linked to this phone or email. You can create your account right away.',
    });
  }

  const isSameDevice = Boolean(
    matchedByDevice ||
      (deviceHash && !deviceHash.startsWith('bypass_') && matched.registeredDeviceHash === deviceHash) ||
      (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && matched.deviceDnaHash === deviceDnaHash)
  );
  const incomplete = isAccountIncompleteAndEmpty(matched.id);

  return res.json({
    found: true,
    matchedByDevice: isSameDevice,
    maskedIdentifier: maskIdentifierHint(matched.identifier),
    fullNameHint: maskNameHint(matched.fullName),
    hasRecoveryCode: Boolean(matched.recoveryCodeHash && matched.recoveryCodeSalt),
    hasTelegramLinked: Boolean(matched.telegramChatId),
    hasPin: Boolean(matched.totpEnabled),
    isIncompleteSetup: incomplete,
    canResetOnThisDevice: isSameDevice && !matched.isBanned,
    canReleaseEmptySetup: isSameDevice && incomplete,
    message: isSameDevice
      ? 'We found your account on this device. You can reset your password instantly right here.'
      : matched.telegramChatId
      ? 'We found your account. Send a 6-digit code to your linked Telegram or enter your Backup Recovery Code.'
      : 'We found your account. For your safety, enter your saved Backup Recovery Code to reset your password on a new device.',
  });
});

const ResetPasswordSchema = z.object({
  identifier: z.string().max(120).optional(),
  fullName: z.string().max(80).optional(),
  recoveryCode: z.string().max(40).optional(),
  telegramOtp: z.string().max(12).optional(),
  pin: z.string().max(12).optional(),
  newPassword: z.string().min(8).max(128),
});

/**
 * Hijack-proof self-service password reset.
 * Allowed ONLY via:
 *   1) Valid scrypt-hashed Backup Recovery Code (works from ANY device), OR
 *   2) Same bound device (deviceHash or deviceDnaHash matches) + matching full name (and 6-digit PIN if enabled).
 * Never lets a stranger on another device take over someone's account!
 */
apiRouter.post('/auth/reset-password', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error: 'Open the installed Ethio-Escrow app to reset your password.',
      appInstallRequired: true,
    });
  }
  const parsed = ResetPasswordSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter a new password with at least 8 characters.' });
  }

  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);
  const deviceDnaHash = getDeviceDnaHashFromRequest(req);
  const queryId = parsed.data.identifier?.trim();
  const providedCode = parsed.data.recoveryCode?.trim()
    ? normalizeRecoveryCode(parsed.data.recoveryCode)
    : '';
  const providedTelegramOtp = (parsed.data.telegramOtp || '').replace(/\D/g, '').trim();
  const allUsers = listAllUsers();

  let target: UserRecord | undefined;
  if (queryId && queryId.length >= 4) {
    target = findUserByIdentifier(queryId);
    if (!target) {
      const incomingPhoneHash = computePhoneBlindHash(queryId);
      if (incomingPhoneHash) {
        target = allUsers.find((u) => u.identityHashes?.phoneHash === incomingPhoneHash);
      }
    }
  }
  if (!target && (deviceHash || deviceDnaHash)) {
    target = allUsers.find(
      (u) =>
        (deviceHash && !deviceHash.startsWith('bypass_') && u.registeredDeviceHash === deviceHash) ||
        (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && u.deviceDnaHash === deviceDnaHash)
    );
  }

  if (!target) {
    return res.status(404).json({
      error: 'We could not find that account. Try checking this phone first or double-checking your email/phone.',
    });
  }

  const ban = isEntityBanned({ ip, deviceHash, userId: target.id });
  if (target.isBanned || ban) {
    return res.status(403).json({
      error: `Account permanently banned (${target.bannedReason || ban?.reason || 'Security policy violation'}).`,
      banned: true,
    });
  }

  const isSameDevice = Boolean(
    (deviceHash && !deviceHash.startsWith('bypass_') && target.registeredDeviceHash === deviceHash) ||
      (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && target.deviceDnaHash === deviceDnaHash)
  );

  let verifiedMethod: 'RECOVERY_CODE' | 'TELEGRAM_OTP' | 'SAME_DEVICE' | null = null;

  if (providedTelegramOtp) {
    const expMs = target.telegramOtpExpiresAt ? new Date(target.telegramOtpExpiresAt).getTime() : 0;
    const attempts = target.telegramOtpAttempts || 0;
    if (!target.telegramOtpHash || !target.telegramOtpSalt || !expMs || Date.now() > expMs) {
      target.telegramOtpHash = undefined;
      target.telegramOtpSalt = undefined;
      target.telegramOtpExpiresAt = undefined;
      target.telegramOtpAttempts = 0;
      await updateUser(target);
      return res.status(403).json({
        error: 'That Telegram code expired. Tap "Send 6-Digit Code to Telegram" to get a fresh one.',
      });
    }
    if (attempts >= 5) {
      target.telegramOtpHash = undefined;
      target.telegramOtpSalt = undefined;
      target.telegramOtpExpiresAt = undefined;
      target.telegramOtpAttempts = 0;
      await updateUser(target);
      return res.status(403).json({
        error: 'Too many wrong guesses. Request a brand-new 6-digit code in Telegram.',
      });
    }
    if (
      /^\d{6}$/.test(providedTelegramOtp) &&
      verifyPassword(providedTelegramOtp, target.telegramOtpSalt, target.telegramOtpHash)
    ) {
      verifiedMethod = 'TELEGRAM_OTP';
    } else {
      target.telegramOtpAttempts = attempts + 1;
      if (target.telegramOtpAttempts >= 5) {
        target.telegramOtpHash = undefined;
        target.telegramOtpSalt = undefined;
        target.telegramOtpExpiresAt = undefined;
        target.telegramOtpAttempts = 0;
      }
      await updateUser(target);
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'ACCOUNT_RECOVERY_BAD_TELEGRAM_OTP',
        ipAddress: ip,
        userId: target.id,
        deviceFingerprintHash: deviceHash,
        path: req.originalUrl,
        details: `Rejected password reset due to invalid Telegram OTP for ${target.id}.`,
        actionTaken: 'BLOCKED',
      });
      return res.status(403).json({
        error: 'That 6-digit Telegram code did not match. Please double-check your latest message.',
      });
    }
  } else if (providedCode) {
    if (
      target.recoveryCodeHash &&
      target.recoveryCodeSalt &&
      verifyPassword(providedCode, target.recoveryCodeSalt, target.recoveryCodeHash)
    ) {
      verifiedMethod = 'RECOVERY_CODE';
    } else {
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'ACCOUNT_RECOVERY_BAD_CODE',
        ipAddress: ip,
        userId: target.id,
        deviceFingerprintHash: deviceHash,
        path: req.originalUrl,
        details: `Rejected password reset due to invalid Backup Recovery Code for ${target.id}.`,
        actionTaken: 'BLOCKED',
      });
      return res.status(403).json({
        error: 'That Backup Recovery Code did not match. Please double-check the letters and try again.',
      });
    }
  } else if (isSameDevice) {
    const providedName = (parsed.data.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const storedName = target.fullName.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!providedName || providedName !== storedName) {
      return res.status(403).json({
        error: 'Please enter the exact full name saved on this account to confirm it is you.',
      });
    }
    if (target.totpEnabled && target.totpPinHash) {
      if (!verifyUserPin(target, parsed.data.pin)) {
        return res.status(403).json({
          error: 'Please enter your 6-digit security PIN to reset your password safely.',
        });
      }
    }
    verifiedMethod = 'SAME_DEVICE';
  } else {
    await recordSecurityEvent({
      severity: 'HIGH',
      type: 'ACCOUNT_RECOVERY_BLOCKED_NEW_DEVICE',
      ipAddress: ip,
      userId: target.id,
      deviceFingerprintHash: deviceHash,
      path: req.originalUrl,
      details: `Blocked password reset attempt from unrecognized device for ${target.id} (no recovery proof provided).`,
      actionTaken: 'BLOCKED',
    });
    return res.status(403).json({
      error:
        'For your safety, we cannot reset your password from a different phone without your Telegram code or Backup Recovery Code.',
    });
  }

  const now = new Date().toISOString();
  const nextPass = hashPassword(parsed.data.newPassword);
  const freshRecoveryCode = generateUserRecoveryCode();
  const freshRecoveryHashed = hashPassword(freshRecoveryCode);

  target.passwordHash = nextPass.hash;
  target.passwordSalt = nextPass.salt;
  target.recoveryCodeHash = freshRecoveryHashed.hash;
  target.recoveryCodeSalt = freshRecoveryHashed.salt;
  target.recoveryCodeUpdatedAt = now;
  target.telegramOtpHash = undefined;
  target.telegramOtpSalt = undefined;
  target.telegramOtpExpiresAt = undefined;
  target.telegramOtpAttempts = 0;
  target.tokenVersion = (target.tokenVersion || 1) + 1;
  target.passwordResetCount = (target.passwordResetCount || 0) + 1;
  target.failedLoginCount = 0;
  target.loginLockedUntil = undefined;
  target.withdrawCooldownUntil = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  target.withdrawCooldownReason = 'Password was recently reset (12-hour safety hold on withdrawals).';
  target.lastLoginAt = now;
  target.lastSeenAt = now;
  target.lastLoginIp = ip;

  // Bind new device cleanly when recovered via Telegram OTP or Backup Recovery Code
  if (verifiedMethod === 'RECOVERY_CODE' || verifiedMethod === 'TELEGRAM_OTP') {
    const others = listAllUsers().filter((u) => u.id !== target!.id);
    if (deviceHash && !deviceHash.startsWith('bypass_') && !others.some((u) => u.registeredDeviceHash === deviceHash)) {
      target.registeredDeviceHash = deviceHash;
    }
    if (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && !others.some((u) => u.deviceDnaHash === deviceDnaHash)) {
      target.deviceDnaHash = deviceDnaHash;
    }
  }

  recordUserActivity(
    target,
    'PASSWORD_RESET',
    `Reset password via ${
      verifiedMethod === 'TELEGRAM_OTP'
        ? 'Telegram 6-digit code'
        : verifiedMethod === 'RECOVERY_CODE'
        ? 'Backup Recovery Code'
        : 'same-device check'
    }; all old sessions revoked`,
    ip
  );
  await updateUser(target);

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'USER_PASSWORD_RESET',
    ipAddress: ip,
    userId: target.id,
    deviceFingerprintHash: deviceHash,
    path: req.originalUrl,
    details: `${target.fullName} reset their password securely via ${verifiedMethod}. Old sessions signed out.`,
    actionTaken: 'LOGGED',
  });

  const token = signAuthToken(target);
  return res.json({
    token,
    user: sanitizeUser(target, true),
    recoveryCode: freshRecoveryCode,
    message:
      'Your password is updated and you are signed back in. Save your new Backup Recovery Code somewhere safe.',
  });
});

apiRouter.post('/auth/recovery-code/rotate', requireAuth, authRateLimiter, async (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const now = new Date().toISOString();
  const recoveryCode = generateUserRecoveryCode();
  const hashed = hashPassword(recoveryCode);
  user.recoveryCodeHash = hashed.hash;
  user.recoveryCodeSalt = hashed.salt;
  user.recoveryCodeUpdatedAt = now;
  user.lastSeenAt = now;
  recordUserActivity(
    user,
    'RECOVERY_CODE_ROTATED',
    'Generated a new Backup Recovery Code (previous code invalidated)',
    getRequestIp(req)
  );
  await updateUser(user);
  return res.json({
    recoveryCode,
    user: sanitizeUser(user, true),
    message: 'New Backup Recovery Code ready. Write it down or save it safely—your old code no longer works.',
  });
});

apiRouter.get('/auth/telegram/status', (_req, res) => {
  const cfg = getTelegramBotConfig();
  return res.json({
    enabled: isTelegramConfigured(),
    botUsername: cfg.botUsername || null,
  });
});

apiRouter.post('/auth/telegram/link/start', requireAuth, authRateLimiter, async (req: AuthedRequest, res: Response) => {
  if (!isTelegramConfigured()) {
    return res.status(503).json({
      error: 'Telegram recovery is not turned on yet on this server.',
    });
  }
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const cfg = getTelegramBotConfig();
  const rawToken = generateTelegramLinkToken();
  const hashed = hashPassword(rawToken);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  user.telegramLinkTokenHash = hashed.hash;
  user.telegramLinkTokenSalt = hashed.salt;
  user.telegramLinkTokenExpiresAt = expiresAt;
  user.lastSeenAt = new Date().toISOString();
  await updateUser(user);

  return res.json({
    linkUrl: `https://t.me/${cfg.botUsername}?start=${rawToken}`,
    botUsername: cfg.botUsername,
    expiresAt,
    alreadyLinked: Boolean(user.telegramChatId),
  });
});

apiRouter.post('/auth/telegram/unlink', requireAuth, authRateLimiter, async (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  user.telegramChatId = undefined;
  user.telegramUsername = undefined;
  user.telegramLinkedAt = undefined;
  user.telegramLinkTokenHash = undefined;
  user.telegramLinkTokenSalt = undefined;
  user.telegramLinkTokenExpiresAt = undefined;
  user.telegramOtpHash = undefined;
  user.telegramOtpSalt = undefined;
  user.telegramOtpExpiresAt = undefined;
  user.telegramOtpAttempts = 0;
  recordUserActivity(user, 'TELEGRAM_UNLINKED', 'Unlinked Telegram backup recovery', getRequestIp(req));
  await updateUser(user);

  return res.json({
    unlinked: true,
    user: sanitizeUser(user, true),
    message: 'Telegram recovery unlinked from your account.',
  });
});

const TelegramSendOtpSchema = z.object({
  identifier: z.string().max(120).optional(),
});

apiRouter.post('/auth/telegram/send-otp', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error: 'Open the installed Ethio-Escrow app to request a recovery code.',
      appInstallRequired: true,
    });
  }
  if (!isTelegramConfigured()) {
    return res.status(503).json({
      error: 'Telegram recovery is not turned on yet on this server. Use Same Phone or Backup Recovery Code.',
    });
  }
  const parsed = TelegramSendOtpSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please check what you typed and try again.' });
  }

  const deviceHash = getDeviceFingerprintHash(req);
  const deviceDnaHash = getDeviceDnaHashFromRequest(req);
  const queryId = parsed.data.identifier?.trim();
  const allUsers = listAllUsers();

  let target: UserRecord | undefined;
  if (queryId && queryId.length >= 4) {
    target = findUserByIdentifier(queryId);
    if (!target) {
      const incomingPhoneHash = computePhoneBlindHash(queryId);
      if (incomingPhoneHash) {
        target = allUsers.find((u) => u.identityHashes?.phoneHash === incomingPhoneHash);
      }
    }
  }
  if (!target && (deviceHash || deviceDnaHash)) {
    target = allUsers.find(
      (u) =>
        (deviceHash && !deviceHash.startsWith('bypass_') && u.registeredDeviceHash === deviceHash) ||
        (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && u.deviceDnaHash === deviceDnaHash)
    );
  }

  // Neutral response protects against account enumeration if user is missing or unlinked
  const neutralMsg = 'If that account has Telegram linked, we sent a 6-digit recovery code to your Telegram bot chat.';
  if (!target || !target.telegramChatId || target.isBanned) {
    return res.json({ sent: true, cooldownSeconds: 60, message: neutralMsg });
  }

  const lastSentMs = target.telegramOtpSentAt ? new Date(target.telegramOtpSentAt).getTime() : 0;
  const elapsedSec = lastSentMs ? Math.floor((Date.now() - lastSentMs) / 1000) : 999;
  if (elapsedSec < 60) {
    const wait = 60 - elapsedSec;
    return res.status(429).json({
      error: `Please wait ${wait} second${wait === 1 ? '' : 's'} before requesting another Telegram code.`,
      cooldownSeconds: wait,
    });
  }

  const otp = generateTelegramOtp();
  const hashed = hashPassword(otp);
  const nowIso = new Date().toISOString();
  const expIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  target.telegramOtpHash = hashed.hash;
  target.telegramOtpSalt = hashed.salt;
  target.telegramOtpExpiresAt = expIso;
  target.telegramOtpSentAt = nowIso;
  target.telegramOtpAttempts = 0;
  await updateUser(target);

  const sendRes = await sendTelegramMessage(
    target.telegramChatId,
    `Your Ethio-Escrow recovery code is: ${otp}\n\nThis code expires in 10 minutes. Never share this code with anyone, including support.`
  );
  if (!sendRes.ok) {
    target.telegramOtpHash = undefined;
    target.telegramOtpSalt = undefined;
    target.telegramOtpExpiresAt = undefined;
    await updateUser(target);
    return res.status(502).json({
      error: 'Could not deliver the Telegram message right now. Open your Telegram bot chat once and try again.',
    });
  }

  recordUserActivity(target, 'TELEGRAM_OTP_SENT', 'Sent 6-digit recovery code to linked Telegram chat', getRequestIp(req));
  await updateUser(target);
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'TELEGRAM_RECOVERY_OTP_SENT',
    ipAddress: getRequestIp(req),
    userId: target.id,
    deviceFingerprintHash: deviceHash,
    path: req.originalUrl,
    details: `Sent 6-digit recovery OTP to linked Telegram for ${target.id}.`,
    actionTaken: 'LOGGED',
  });

  return res.json({ sent: true, cooldownSeconds: 60, message: neutralMsg });
});

const TelegramUpdateSchema = z.object({
  message: z
    .object({
      text: z.string().optional(),
      chat: z.object({
        id: z.union([z.number(), z.string()]),
        type: z.string().optional(),
        username: z.string().optional(),
      }),
      from: z
        .object({
          username: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

apiRouter.post('/webhooks/telegram', authRateLimiter, async (req, res) => {
  if (!isTelegramConfigured() || !verifyTelegramWebhookSecret(req.header('x-telegram-bot-api-secret-token'))) {
    return res.status(401).json({ error: 'Unauthorized Telegram webhook.' });
  }

  const parsed = TelegramUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success || !parsed.data.message) {
    return res.json({ ok: true });
  }

  const msg = parsed.data.message;
  if (msg.chat.type && msg.chat.type !== 'private') {
    return res.json({ ok: true });
  }

  const chatId = String(msg.chat.id);
  const text = (msg.text || '').trim();
  const tgUsername = msg.from?.username || msg.chat.username || undefined;

  if (!text.startsWith('/start ')) {
    if (text === '/start' || text === '/help') {
      await sendTelegramMessage(
        chatId,
        'Welcome to Ethio-Escrow Recovery Bot.\n\nTo link your account, open the Ethio-Escrow app -> Account -> Tap "Link Telegram" -> press Start.'
      );
    }
    return res.json({ ok: true });
  }

  const tokenArg = text.slice(7).trim();
  if (!tokenArg.startsWith('tg_') || tokenArg.length < 20) {
    await sendTelegramMessage(
      chatId,
      'That link looks incomplete or expired. Open the Ethio-Escrow app -> Account -> Tap "Link Telegram" to get a fresh link.'
    );
    return res.json({ ok: true });
  }

  const nowMs = Date.now();
  const allUsers = listAllUsers();
  const matched = allUsers.find((u) => {
    if (!u.telegramLinkTokenHash || !u.telegramLinkTokenSalt || !u.telegramLinkTokenExpiresAt) return false;
    const expMs = new Date(u.telegramLinkTokenExpiresAt).getTime();
    if (!expMs || nowMs > expMs) return false;
    return verifyPassword(tokenArg, u.telegramLinkTokenSalt, u.telegramLinkTokenHash);
  });

  if (!matched) {
    await sendTelegramMessage(
      chatId,
      'That link expired or was already used. Open the Ethio-Escrow app -> Account -> Tap "Link Telegram" to get a new one.'
    );
    return res.json({ ok: true });
  }

  const takenByOther = allUsers.find((u) => u.id !== matched.id && u.telegramChatId === chatId);
  if (takenByOther) {
    await sendTelegramMessage(
      chatId,
      'This Telegram account is already linked to another Ethio-Escrow account. One Telegram account can only protect one profile.'
    );
    return res.json({ ok: true });
  }

  const nowIso = new Date().toISOString();
  matched.telegramChatId = chatId;
  matched.telegramUsername = tgUsername;
  matched.telegramLinkedAt = nowIso;
  matched.telegramLinkTokenHash = undefined;
  matched.telegramLinkTokenSalt = undefined;
  matched.telegramLinkTokenExpiresAt = undefined;
  matched.lastSeenAt = nowIso;
  recordUserActivity(
    matched,
    'TELEGRAM_LINKED',
    `Linked Telegram backup recovery${tgUsername ? ` (@${tgUsername})` : ''}`,
    getRequestIp(req)
  );
  await updateUser(matched);
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'TELEGRAM_ACCOUNT_LINKED',
    ipAddress: getRequestIp(req),
    userId: matched.id,
    path: req.originalUrl,
    details: `${matched.fullName} linked a Telegram chat for free 6-digit recovery OTPs.`,
    actionTaken: 'LOGGED',
  });

  await sendTelegramMessage(
    chatId,
    `Linked successfully to your Ethio-Escrow account (${maskIdentifierHint(matched.identifier)}).\n\nIf you ever forget your email, password, or lose your phone, choose "Telegram Code" in the Recover tab to get back in safely.`
  );
  return res.json({ ok: true });
});

apiRouter.post('/auth/release-abandoned-device', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error: 'Open the installed Ethio-Escrow app to continue.',
      appInstallRequired: true,
    });
  }
  const deviceHash = getDeviceFingerprintHash(req);
  const deviceDnaHash = getDeviceDnaHashFromRequest(req);
  if (!deviceHash && !deviceDnaHash) {
    return res.status(400).json({ error: 'Could not read this device identifier.' });
  }
  const allUsers = listAllUsers();
  const matched = allUsers.find(
    (u) =>
      (deviceHash && !deviceHash.startsWith('bypass_') && u.registeredDeviceHash === deviceHash) ||
      (deviceDnaHash && !deviceDnaHash.startsWith('bypass_') && u.deviceDnaHash === deviceDnaHash)
  );
  if (!matched) {
    return res.json({ released: false, message: 'No unfinished setup is linked to this device.' });
  }
  if (!isAccountIncompleteAndEmpty(matched.id)) {
    return res.status(409).json({
      error:
        'This phone is linked to a real active account with saved info or history. Please use "Forgot email or password?" to recover it safely.',
      recoverableEmptyAccount: false,
      maskedIdentifier: maskIdentifierHint(matched.identifier),
    });
  }
  const ip = getRequestIp(req);
  await releaseAbandonedDeviceSetup(matched.id, 'User released empty unfinished setup from recovery menu', ip);
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ABANDONED_SETUP_REPLACED',
    ipAddress: ip,
    userId: matched.id,
    deviceFingerprintHash: deviceHash,
    path: req.originalUrl,
    details: `User released empty unfinished setup (${matched.id}) on the same device.`,
    actionTaken: 'LOGGED',
  });
  return res.json({
    released: true,
    message: 'Unfinished setup cleared. You can now create your account cleanly on this phone.',
  });
});

const SandboxSchema = z.object({
  persona: z.enum(['CLIENT', 'MERCHANT', 'ARBITRATOR']).default('CLIENT'),
});

/**
 * Issues a preview workspace session strictly when enabled by the Operator Admin.
 */
apiRouter.post('/auth/sandbox', authRateLimiter, async (req, res) => {
  if (!isInstalledAppRequest(req)) {
    return res.status(403).json({
      error:
        'No web version exists. Open the installed Ethio-Escrow app on your phone or laptop.',
      appInstallRequired: true,
    });
  }

  const settings = getAdminSettings();
  if (!settings.allowSandboxDemo) {
    return res.status(403).json({
      error: 'Instant demo accounts are disabled in production mode. Please sign in or create your own verified account.',
    });
  }

  const parsed = SandboxSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid persona selection.' });
  }

  const personaMap = {
    CLIENT: 'usr_client_selam',
    MERCHANT: 'usr_merchant_addisfx',
    ARBITRATOR: 'usr_arb_council',
  } as const;

  const user = findUserById(personaMap[parsed.data.persona]);
  if (!user) {
    return res.status(404).json({ error: 'Persona profile unavailable.' });
  }

  const ban = isEntityBanned({
    ip: getRequestIp(req),
    deviceHash: getDeviceFingerprintHash(req),
    userId: user.id,
  });
  if (user.isBanned || ban) {
    return res.status(403).json({
      error: `Account permanently banned (${user.bannedReason || ban?.reason || 'Security policy violation'}).`,
      banned: true,
    });
  }

  const token = signAuthToken(user);
  return res.json({ token, user: sanitizeUser(user, true) });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const remainingSeconds = (req.user?.exp || 0) - Math.floor(Date.now() / 1000);
  const refreshedToken = remainingSeconds < 60 * 60 * 24 * 89 ? signAuthToken(user) : undefined;
  return res.json({
    user: sanitizeUser(user, true),
    claimableBalances: getClaimableBalances(user.id),
    lockedBalances: getLockedBalances(user.id),
    balanceBreakdown: getUserBalanceBreakdown(user.id),
    withdrawals: listWithdrawals(user.id),
    ...(refreshedToken ? { refreshedToken } : {}),
  });
});

apiRouter.delete('/auth/me', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const userEscrows = listEscrowsForUser(user.id);
  const activeEscrows = userEscrows.filter(
    (e) => e.status === 'CREATED' || e.status === 'FUNDED' || e.status === 'PROOF_SUBMITTED' || e.status === 'DISPUTED'
  );
  if (activeEscrows.length > 0) {
    return res.status(409).json({
      error: `Complete or cancel your ${activeEscrows.length} active escrow(s) before deleting your account.`,
    });
  }

  const balances = getClaimableBalances(user.id);
  const hasFunds = Object.values(balances).some((v) => (v || 0) > 0);
  if (hasFunds) {
    return res.status(409).json({
      error: 'Please withdraw your remaining claimable balances before deleting your account.',
    });
  }

  const locked = getLockedBalances(user.id);
  const hasLocked = Object.values(locked).some((v) => (v || 0) > 0);
  if (hasLocked) {
    return res.status(409).json({
      error: 'You still have crypto locked in open Sell offers. Delete or close those offers first before deleting your account.',
    });
  }

  const pendingWithdrawals = listWithdrawals(user.id).filter(
    (w) => (w.status || 'PENDING_PAYOUT') === 'PENDING_PAYOUT'
  );
  if (pendingWithdrawals.length > 0) {
    return res.status(409).json({
      error: `You have ${pendingWithdrawals.length} pending withdrawal(s) waiting for payout (up to 48 hours). Wait until completed or refunded before deleting your account.`,
    });
  }

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'USER_ACCOUNT_DELETED',
    ipAddress: getRequestIp(req),
    userId: user.id,
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `${user.fullName} (${user.identifier}) permanently deleted their own account after clearing balances and active trades.`,
    actionTaken: 'LOGGED',
  });
  await deleteUserAccount(user.id);
  return res.json({ deleted: true });
});

const KycPinSchema = z.object({
  kycTier: z.union([z.literal(0), z.literal(1)]).optional(),
  nickname: z.string().max(40).optional(),
  enablePin: z.string().regex(/^\d{6}$/).optional(),
  disablePin: z.boolean().optional(),
  currentPin: z.string().regex(/^\d{6}$/).optional(),
  currentPassword: z.string().min(1).max(128).optional(),
  walletAddress: z.string().min(10).max(300).optional(),
  receivingRails: z
    .object({
      telebirr: z.string().max(80).optional(),
      cbeBirr: z.string().max(80).optional(),
      cbeAccount: z.string().max(80).optional(),
      abyssinia: z.string().max(80).optional(),
      dashen: z.string().max(80).optional(),
      awash: z.string().max(80).optional(),
      coopBank: z.string().max(80).optional(),
      oromiaBank: z.string().max(80).optional(),
      tsehayBank: z.string().max(80).optional(),
      mpesa: z.string().max(80).optional(),
      otherBanks: z.record(z.enum(PAYMENT_RAILS), z.string().max(80)).optional(),
    })
    .optional(),
  supportProfile: SupportProfileSchema.optional(),
});

apiRouter.post('/auth/security', requireAuth, authRateLimiter, async (req: AuthedRequest, res) => {
  const parsed = KycPinSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid security parameters (KYC Tier 2 requires Operator Admin verification).' });
  }

  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (parsed.data.kycTier !== undefined && user.kycTier < 2) {
    user.kycTier = parsed.data.kycTier;
  }
  const nextRails = parsed.data.receivingRails
    ? (() => {
        const incomingOther = parsed.data.receivingRails.otherBanks;
        let nextOther = user.receivingRails?.otherBanks ? { ...user.receivingRails.otherBanks } : undefined;
        if (incomingOther) {
          nextOther = { ...(nextOther || {}) };
          for (const [railKey, val] of Object.entries(incomingOther)) {
            const trimmed = typeof val === 'string' ? val.trim() : '';
            if (trimmed) {
              nextOther[railKey as PaymentRail] = trimmed;
            } else {
              delete nextOther[railKey as PaymentRail];
            }
          }
        }
        return {
          ...(user.receivingRails || {}),
          ...parsed.data.receivingRails,
          otherBanks: nextOther,
        };
      })()
    : user.receivingRails;

  const idLockedByAdmin = user.kycTier >= 2 && Boolean(user.supportProfile?.idNumberRef?.trim());
  const nextSupportProfile = parsed.data.supportProfile
    ? {
        ...(user.supportProfile || {}),
        phoneNumber: parsed.data.supportProfile.phoneNumber?.trim() ?? user.supportProfile?.phoneNumber,
        cityRegion: parsed.data.supportProfile.cityRegion?.trim() ?? user.supportProfile?.cityRegion,
        telegramHandle: parsed.data.supportProfile.telegramHandle?.trim() ?? user.supportProfile?.telegramHandle,
        idDocumentType: idLockedByAdmin
          ? user.supportProfile?.idDocumentType
          : (parsed.data.supportProfile.idDocumentType ?? user.supportProfile?.idDocumentType),
        idNumberRef: idLockedByAdmin
          ? user.supportProfile?.idNumberRef
          : (parsed.data.supportProfile.idNumberRef?.trim() ?? user.supportProfile?.idNumberRef),
        supportConsent:
          parsed.data.supportProfile.supportConsent !== undefined
            ? parsed.data.supportProfile.supportConsent
            : user.supportProfile?.supportConsent,
        updatedAt: new Date().toISOString(),
      }
    : user.supportProfile;

  let normalizedEvmWallet: string | undefined;
  if (parsed.data.walletAddress !== undefined) {
    const mistake = detectWalletPasteMistake(parsed.data.walletAddress);
    if (mistake) {
      return res.status(400).json({ error: mistake.message });
    }
    const extracted = extractCryptoPayloadFromScanOrPaste(parsed.data.walletAddress);
    if (!extracted || !/^0x[a-fA-F0-9]{40}$/.test(extracted.address)) {
      return res.status(400).json({
        error:
          'We could not find a valid 0x wallet address in what you pasted. Copy just your 0x... address and try again (or use TRC-20 / Bitcoin directly from the Bind Wallet card).',
      });
    }
    const evmCheck = validateAndNormalizeCryptoAddress(extracted.address, 'ETHEREUM');
    if (!evmCheck.valid || !evmCheck.normalizedAddress) {
      return res.status(400).json({
        error: evmCheck.reason || 'That 0x wallet address is invalid. Please copy it again.',
      });
    }
    normalizedEvmWallet = evmCheck.normalizedAddress;
  }

  // Enforce global One-Person uniqueness on wallet (primary + linkedDestinations), Telebirr/bank numbers, phone, and ID document
  const profileConflict = checkOnePersonConflict({
    users: listAllUsers(),
    excludeUserId: user.id,
    walletAddress: normalizedEvmWallet,
    receivingRails: parsed.data.receivingRails ? nextRails : undefined,
    phoneNumber: parsed.data.supportProfile?.phoneNumber,
    supportProfile: parsed.data.supportProfile ? nextSupportProfile : undefined,
  });
  if (profileConflict) {
    await recordSecurityEvent({
      severity: 'HIGH',
      type: `PROFILE_DUPLICATE_BLOCKED_${profileConflict.reasonCode}`,
      ipAddress: getRequestIp(req),
      userId: user.id,
      deviceFingerprintHash: getDeviceFingerprintHash(req),
      path: req.originalUrl,
      details: `Blocked duplicate identity/bank bind (${profileConflict.reasonCode}) for ${user.fullName}.`,
      actionTaken: 'BLOCKED',
    });
    return res.status(409).json({
      error: profileConflict.message,
      reasonCode: profileConflict.reasonCode,
      onePersonLock: true,
    });
  }
  if (normalizedEvmWallet) {
    const crossOwner = findGlobalAddressOwner(normalizedEvmWallet, 'ETHEREUM');
    if (crossOwner && crossOwner.ownerUserId !== user.id) {
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'CROSS_USER_ADDRESS_COLLISION_BLOCKED',
        ipAddress: getRequestIp(req),
        userId: user.id,
        deviceFingerprintHash: getDeviceFingerprintHash(req),
        path: req.originalUrl,
        details: `Blocked attempt by ${user.fullName} to bind an EVM address already linked to ${crossOwner.ownerName}.`,
        actionTaken: 'BLOCKED',
      });
      return res.status(409).json({
        error:
          'This crypto wallet address is already linked to another Ethio-Escrow account. One person may only have one account.',
        reasonCode: 'DUPLICATE_WALLET',
        onePersonLock: true,
      });
    }
  }

  if (normalizedEvmWallet) {
    if (isConfiguredPlatformDepositAddress(normalizedEvmWallet, 'ETHEREUM')) {
      return res.status(400).json({
        error:
          'You cannot bind an Ethio-Escrow platform deposit treasury address as your personal wallet.',
        reasonCode: 'PLATFORM_TREASURY_ADDRESS_FORBIDDEN',
      });
    }
    if (user.walletAddress?.toLowerCase() !== normalizedEvmWallet.toLowerCase()) {
      user.walletAddress = normalizedEvmWallet;
      user.walletVerified = false;
    }
  }
  if (parsed.data.receivingRails) {
    user.receivingRails = nextRails;
  }
  if (parsed.data.supportProfile) {
    user.supportProfile = nextSupportProfile;
  }

  let nicknameChanged = false;
  if (parsed.data.nickname !== undefined) {
    const nickCheck = validatePublicNickname(parsed.data.nickname, user.fullName);
    if (!nickCheck.valid || !nickCheck.nickname || !nickCheck.normalized) {
      return res.status(400).json({ error: nickCheck.reason || 'Please choose a different username.' });
    }
    const existingNickOwner = findUserByNickname(nickCheck.nickname, user.id);
    if (existingNickOwner) {
      return res.status(409).json({
        error: 'That username is already taken. Please try another or select Suggest one.',
      });
    }
    if (user.nickname !== nickCheck.nickname) {
      user.nickname = nickCheck.nickname;
      user.nicknameNormalized = nickCheck.normalized;
      nicknameChanged = true;
    }
  }

  // Refresh privacy-safe blind identity hashes
  user.canonicalIdentifier = user.canonicalIdentifier || canonicalizeIdentifier(user.identifier);
  user.identityHashes = {
    phoneHash:
      computePhoneBlindHash(user.supportProfile?.phoneNumber || user.identifier) ||
      user.identityHashes?.phoneHash,
    idDocumentHash:
      computeIdDocumentBlindHash(user.supportProfile) || user.identityHashes?.idDocumentHash,
    paymentRailHashes: computePaymentRailBlindHashes(user.receivingRails),
  };

  if (parsed.data.enablePin && parsed.data.disablePin) {
    return res.status(400).json({
      error: 'Choose either changing your PIN or turning off PIN protection, not both at once.',
    });
  }

  let pinReplaced = false;
  if (parsed.data.enablePin) {
    const replacingExistingPin = Boolean(user.totpEnabled && user.totpPinHash);
    if (replacingExistingPin) {
      const verifiedByPin = Boolean(parsed.data.currentPin && verifyUserPin(user, parsed.data.currentPin));
      const verifiedByPassword = Boolean(
        parsed.data.currentPassword &&
          user.passwordHash &&
          verifyPassword(parsed.data.currentPassword, user.passwordSalt, user.passwordHash)
      );
      if (!verifiedByPin && !verifiedByPassword) {
        await recordSecurityEvent({
          severity: 'HIGH',
          type: 'PIN_REPLACE_BLOCKED',
          ipAddress: getRequestIp(req),
          userId: user.id,
          deviceFingerprintHash: getDeviceFingerprintHash(req),
          path: req.originalUrl,
          details: `Blocked attempt to overwrite active 6-digit PIN without current PIN or password for ${user.id}.`,
          actionTaken: 'BLOCKED',
        });
        return res.status(403).json({
          error: 'Enter your current 6-digit PIN or account password before changing your PIN.',
          code: 'PIN_CHANGE_REQUIRES_AUTH',
        });
      }
      pinReplaced = true;
    }

    const { hash, salt } = hashPassword(parsed.data.enablePin, user.id);
    user.totpEnabled = true;
    user.totpPinHash = `${salt}:${hash}`;
    if (pinReplaced) {
      user.tokenVersion = (user.tokenVersion || 1) + 1;
      user.withdrawCooldownUntil = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
      user.withdrawCooldownReason = '6-digit security PIN changed';
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'PIN_REPLACED',
        ipAddress: getRequestIp(req),
        userId: user.id,
        deviceFingerprintHash: getDeviceFingerprintHash(req),
        path: req.originalUrl,
        details: `6-digit security PIN replaced for ${user.id}; other sessions revoked and 12h withdrawal hold applied.`,
        actionTaken: 'LOGGED',
      });
    }
    if (user.telegramChatId && isTelegramConfigured()) {
      void sendTelegramMessage(
        user.telegramChatId,
        pinReplaced
          ? '🔐 Security Update: Your 6-digit Ethio-Escrow security PIN was changed. Other devices were signed out and withdrawals are paused for 12 hours.'
          : '🔐 Security Update: Your 6-digit Ethio-Escrow security PIN was enabled.'
      ).catch(() => undefined);
    }
  }
  if (parsed.data.disablePin && user.totpEnabled) {
    const verifiedByPin = Boolean(parsed.data.currentPin && verifyUserPin(user, parsed.data.currentPin));
    const verifiedByPassword = Boolean(
      parsed.data.currentPassword &&
        user.passwordHash &&
        verifyPassword(parsed.data.currentPassword, user.passwordSalt, user.passwordHash)
    );
    if (!verifiedByPin && !verifiedByPassword) {
      return res.status(403).json({
        error: 'Enter your current 6-digit PIN or account password before turning off PIN protection.',
        code: 'PIN_DISABLE_REQUIRES_AUTH',
      });
    }
    user.totpEnabled = false;
    user.totpPinHash = undefined;
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    user.withdrawCooldownUntil = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
    user.withdrawCooldownReason = '6-digit security PIN turned off';
    await recordSecurityEvent({
      severity: 'HIGH',
      type: 'PIN_DISABLED',
      ipAddress: getRequestIp(req),
      userId: user.id,
      deviceFingerprintHash: getDeviceFingerprintHash(req),
      path: req.originalUrl,
      details: `6-digit security PIN disabled for ${user.id}; other sessions revoked and 12h withdrawal hold applied.`,
      actionTaken: 'LOGGED',
    });
    if (user.telegramChatId && isTelegramConfigured()) {
      void sendTelegramMessage(
        user.telegramChatId,
        '⚠️ Security Update: Your 6-digit Ethio-Escrow security PIN was turned off. Other devices were signed out and withdrawals are paused for 12 hours. If this was not you, change your password now.'
      ).catch(() => undefined);
    }
  }

  const updatedParts: string[] = [];
  if (nicknameChanged) updatedParts.push('public nickname');
  if (parsed.data.walletAddress) updatedParts.push('wallet');
  if (parsed.data.receivingRails) updatedParts.push('bank/Telebirr accounts');
  if (parsed.data.supportProfile) updatedParts.push('contact/ID info');
  if (parsed.data.enablePin) updatedParts.push(pinReplaced ? 'changed 6-digit PIN' : 'enabled 6-digit PIN');
  if (parsed.data.disablePin) updatedParts.push('disabled 6-digit PIN');
  if (parsed.data.kycTier !== undefined) updatedParts.push(`level ${parsed.data.kycTier}`);
  recordUserActivity(
    user,
    'SECURITY_UPDATED',
    `Updated ${updatedParts.length > 0 ? updatedParts.join(', ') : 'account settings'}`,
    getRequestIp(req)
  );
  await updateUser(user);
  if (nicknameChanged && user.nickname) {
    await syncMerchantOfferDisplayName(user.id, user.nickname);
  }
  const token = signAuthToken(user);
  return res.json({ token, user: sanitizeUser(user, true) });
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
  pin: z.string().regex(/^\d{6}$/).optional(),
});

// Exchange-standard in-app password change: revokes all other devices & sets 12h withdrawal hold
apiRouter.post('/auth/change-password', requireAuth, authRateLimiter, async (req: AuthedRequest, res: Response) => {
  const parsed = ChangePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter your current password and a new password (at least 8 characters).' });
  }
  if (parsed.data.newPassword === parsed.data.currentPassword) {
    return res.status(400).json({ error: 'Your new password must be different from your current password.' });
  }

  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  if (!user.passwordHash || !verifyPassword(parsed.data.currentPassword, user.passwordSalt, user.passwordHash)) {
    return res.status(401).json({ error: 'Your current password did not match.' });
  }
  if (user.totpEnabled && user.totpPinHash) {
    if (!parsed.data.pin || !verifyUserPin(user, parsed.data.pin)) {
      return res.status(403).json({
        error: 'Enter your 6-digit security PIN to change your password safely.',
        code: 'PIN_REQUIRED',
      });
    }
  }

  const now = new Date().toISOString();
  const ip = getRequestIp(req);
  const nextPass = hashPassword(parsed.data.newPassword);
  user.passwordHash = nextPass.hash;
  user.passwordSalt = nextPass.salt;
  user.tokenVersion = (user.tokenVersion || 1) + 1;
  user.passwordResetCount = (user.passwordResetCount || 0) + 1;
  user.failedLoginCount = 0;
  user.loginLockedUntil = undefined;
  user.withdrawCooldownUntil = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  user.withdrawCooldownReason = 'Password was recently changed (12-hour safety hold on withdrawals).';
  user.lastSeenAt = now;
  recordUserActivity(user, 'PASSWORD_CHANGED', 'Changed password and signed out all other sessions', ip);
  await updateUser(user);

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'USER_PASSWORD_CHANGED',
    ipAddress: ip,
    userId: user.id,
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `${user.fullName} changed their password; all other sessions were revoked.`,
    actionTaken: 'LOGGED',
  });

  if (user.telegramChatId && isTelegramConfigured()) {
    void sendTelegramMessage(
      user.telegramChatId,
      '🔐 Security Alert: Your Ethio-Escrow password was changed and all other devices were signed out. Withdrawals are paused for 12 hours for safety.'
    ).catch(() => undefined);
  }

  const token = signAuthToken(user);
  return res.json({
    token,
    user: sanitizeUser(user, true),
    message: 'Password updated. All other devices were signed out (12-hour withdrawal safety hold active).',
  });
});

// Exchange/Telegram-standard "Sign out all other devices" (keeps current device signed in)
apiRouter.post('/auth/revoke-other-sessions', requireAuth, authRateLimiter, async (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  const now = new Date().toISOString();
  const ip = getRequestIp(req);
  user.tokenVersion = (user.tokenVersion || 1) + 1;
  user.lastSeenAt = now;
  recordUserActivity(user, 'SESSIONS_REVOKED', 'Signed out all other devices from My Account', ip);
  await updateUser(user);

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'USER_OTHER_SESSIONS_REVOKED',
    ipAddress: ip,
    userId: user.id,
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `${user.fullName} signed out all other active sessions.`,
    actionTaken: 'LOGGED',
  });

  const token = signAuthToken(user);
  return res.json({
    token,
    user: sanitizeUser(user, true),
    message: 'Done. Every other device has been signed out while this phone stays signed in.',
  });
});

const MoveDeviceSchema = z.object({
  password: z.string().min(1).max(128),
});

// Self-service Lost Phone recovery: re-verifies password, kicks out old phone, and binds new device
apiRouter.post('/auth/move-device', requireAuth, authRateLimiter, async (req: AuthedRequest, res: Response) => {
  const parsed = MoveDeviceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter your current password to move your account to this phone.' });
  }

  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  if (!user.passwordHash || !verifyPassword(parsed.data.password, user.passwordSalt, user.passwordHash)) {
    return res.status(401).json({ error: 'Wrong password. Your old device was not disconnected.' });
  }

  const newDeviceHash = getDeviceFingerprintHash(req);
  const newDeviceDna = getDeviceDnaHashFromRequest(req);
  const otherUsers = listAllUsers().filter((u) => u.id !== user.id);

  if (newDeviceHash && !newDeviceHash.startsWith('bypass_') && otherUsers.some((u) => u.registeredDeviceHash === newDeviceHash)) {
    return res.status(409).json({
      error: 'This phone already belongs to another account. One person can only use one account.',
    });
  }
  if (newDeviceDna && !newDeviceDna.startsWith('bypass_') && otherUsers.some((u) => u.deviceDnaHash === newDeviceDna)) {
    return res.status(409).json({
      error: 'This device hardware already belongs to another account. One person can only use one account.',
    });
  }

  const now = new Date().toISOString();
  const ip = getRequestIp(req);
  user.tokenVersion = (user.tokenVersion || 1) + 1;
  if (newDeviceHash && !newDeviceHash.startsWith('bypass_')) user.registeredDeviceHash = newDeviceHash;
  if (newDeviceDna && !newDeviceDna.startsWith('bypass_')) user.deviceDnaHash = newDeviceDna;
  user.deviceResetCount = (user.deviceResetCount || 0) + 1;
  user.withdrawCooldownUntil = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  user.withdrawCooldownReason = 'Account was recently moved to a new phone (12-hour safety hold on withdrawals).';
  user.lastLoginAt = now;
  user.lastSeenAt = now;
  user.lastLoginIp = ip;
  recordUserActivity(
    user,
    'MOVE_DEVICE',
    'Moved account to this phone and signed out all old devices (lost phone protection)',
    ip
  );
  await updateUser(user);

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'USER_DEVICE_MOVED_LOST_PHONE',
    ipAddress: ip,
    userId: user.id,
    deviceFingerprintHash: newDeviceHash,
    path: req.originalUrl,
    details: `${user.fullName} moved their account to a new phone and logged out all old sessions.`,
    actionTaken: 'LOGGED',
  });

  const token = signAuthToken(user);
  return res.json({
    token,
    user: sanitizeUser(user, true),
    message: 'Your account is now locked to this phone. All old devices have been signed out.',
  });
});

const CreateOfferSchema = z.object({
  side: z.enum(['BUY_CRYPTO', 'SELL_CRYPTO']),
  cryptoAsset: z.enum(['USDT', 'USDC', 'ETH', 'BTC']),
  chain: z.enum(['Polygon', 'Arbitrum', 'Tron TRC-20', 'Ethereum', 'BSC']),
  priceEtbPerUnit: z.number().finite().positive().max(100_000_000),
  minEtb: z.number().finite().positive().max(100_000_000_000),
  maxEtb: z.number().finite().positive().max(100_000_000_000),
  availableCrypto: z.number().finite().positive().max(100_000_000),
  paymentMethods: z.array(z.enum(PAYMENT_RAILS)).min(1).max(12),
  confirmExtremePrice: z.boolean().optional(),
});

const DEFAULT_PRICE_BOUNDS_ETB: Record<'USDT' | 'USDC' | 'ETH' | 'BTC', [number, number]> = {
  USDT: [50, 400],
  USDC: [50, 400],
  ETH: [50_000, 2_500_000],
  BTC: [2_000_000, 50_000_000],
};

function notifyUserTelegram(userId: string, text: string): void {
  if (!isTelegramConfigured()) return;
  const target = findUserById(userId);
  if (!target?.telegramChatId) return;
  void sendTelegramMessage(target.telegramChatId, text).catch(() => {});
}

function notifyAdminTelegram(text: string): void {
  if (!isTelegramConfigured()) return;
  const adminChatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  if (!adminChatId) return;
  void sendTelegramMessage(adminChatId, text).catch(() => {});
}

function getReferenceUsdtEtbPrice(): number {
  const prices = listP2POffers()
    .filter((o) => o.cryptoAsset === 'USDT' && o.priceEtbPerUnit > 0)
    .map((o) => o.priceEtbPerUnit)
    .sort((a, b) => a - b);
  if (prices.length === 0) return DEFAULT_REFERENCE_USDT_ETB;
  const mid = Math.floor(prices.length / 2);
  return prices.length % 2 === 1 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
}

function checkOfferPriceSanity(
  cryptoAsset: 'USDT' | 'USDC' | 'ETH' | 'BTC',
  priceEtbPerUnit: number,
  excludeOfferId?: string
): { ok: true } | { ok: false; hardBlock: boolean; message: string; referencePrice?: number } {
  const peers = listP2POffers()
    .filter((o) => o.cryptoAsset === cryptoAsset && o.id !== excludeOfferId && o.priceEtbPerUnit > 0)
    .map((o) => o.priceEtbPerUnit)
    .sort((a, b) => a - b);

  if (peers.length > 0) {
    const mid = Math.floor(peers.length / 2);
    const median = peers.length % 2 === 1 ? peers[mid] : (peers[mid - 1] + peers[mid]) / 2;
    const minHard = Number((median * 0.25).toFixed(2));
    const maxHard = Number((median * 1.75).toFixed(2));
    if (priceEtbPerUnit < minHard || priceEtbPerUnit > maxHard) {
      return {
        ok: false,
        hardBlock: true,
        referencePrice: median,
        message: `Price looks like a typo (${priceEtbPerUnit.toLocaleString()} ETB vs. current ${median.toLocaleString()} ETB median for ${cryptoAsset}). Enter a price between ${minHard.toLocaleString()} and ${maxHard.toLocaleString()} ETB.`,
      };
    }
    const minSoft = Number((median * 0.6).toFixed(2));
    const maxSoft = Number((median * 1.4).toFixed(2));
    if (priceEtbPerUnit < minSoft || priceEtbPerUnit > maxSoft) {
      return {
        ok: false,
        hardBlock: false,
        referencePrice: median,
        message: `Heads up: ${priceEtbPerUnit.toLocaleString()} ETB is far from the current ${median.toLocaleString()} ETB median for ${cryptoAsset}. Double-check for a typo, or tick "Confirm unusual price" to post anyway.`,
      };
    }
    return { ok: true };
  }

  const [floor, ceil] = DEFAULT_PRICE_BOUNDS_ETB[cryptoAsset];
  if (priceEtbPerUnit < floor || priceEtbPerUnit > ceil) {
    return {
      ok: false,
      hardBlock: true,
      message: `Price looks like a typo for ${cryptoAsset}. Enter a realistic price between ${floor.toLocaleString()} and ${ceil.toLocaleString()} ETB.`,
    };
  }
  return { ok: true };
}

async function releaseLockedOrderFundsOnCancel(current: EscrowOrderRecord): Promise<void> {
  const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  if (current.fundingSource === 'OFFER_LOCKED') {
    if (current.offerSide === 'BUY_CRYPTO') {
      // On a BUY_CRYPTO offer order, the SELLER locked their own crypto directly, separate from the buyer's ad quota.
      await unlockBalanceFromOffer(current.sellerId, current.currency, current.amount);
      if (isP2P && current.terms?.offerId && findAnyP2POfferById(current.terms.offerId)) {
        await adjustP2POfferLiquidity(current.terms.offerId, current.amount);
      }
    } else if (isP2P && current.terms?.offerId && findAnyP2POfferById(current.terms.offerId)) {
      // On a SELL_CRYPTO offer order, returning to the live offer keeps it locked in the seller's ad.
      await adjustP2POfferLiquidity(current.terms.offerId, current.amount);
    } else {
      // Original SELL_CRYPTO offer was deleted — return straight to seller's Available balance.
      await unlockBalanceFromOffer(current.sellerId, current.currency, current.amount);
    }
  } else {
    const funderId = isP2P ? current.sellerId : current.buyerId;
    const isAdditiveLegacyEtb =
      current.currency === 'ETB' &&
      current.sellerServiceFeeAmount === undefined &&
      current.netRecipientAmount === current.amount;
    const refundAmt = isAdditiveLegacyEtb ? current.amount + current.feeAmount : current.amount;
    await creditClaimableBalance(funderId, current.currency, refundAmt);
    if (isP2P && current.terms?.offerId) {
      await adjustP2POfferLiquidity(current.terms.offerId, current.amount);
    }
  }
}

function generateUniqueEscrowId(prefix: string): string {
  for (let i = 0; i < 20; i += 1) {
    const candidate = `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    if (!findEscrowById(candidate)) return candidate;
  }
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

apiRouter.post(
  '/p2p/offers',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = CreateOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid exchange offer parameters', details: parsed.error.flatten() });
    }
    const user = findUserById(req.user!.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.kycTier < 1) {
      return res.status(403).json({ error: 'Complete basic account verification (Level 1) before posting offers.' });
    }
    const cooldownMs = user.tradeCooldownUntil ? Date.parse(user.tradeCooldownUntil) : 0;
    if (Number.isFinite(cooldownMs) && cooldownMs > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((cooldownMs - Date.now()) / 60000));
      return res.status(429).json({
        error: `Trading is paused for ${minsLeft} more minute(s) due to recent unpaid order cancellations.`,
      });
    }
    if (parsed.data.minEtb < 100) {
      return res.status(400).json({ error: 'Minimum order amount must be at least 100 ETB.' });
    }
    if (parsed.data.minEtb > parsed.data.maxEtb) {
      return res.status(400).json({ error: 'Minimum ETB limit cannot exceed maximum ETB limit.' });
    }
    if (parsed.data.side === 'BUY_CRYPTO' && user.kycTier < 2 && parsed.data.maxEtb > 250_000) {
      return res.status(400).json({
        error: 'New accounts (Level 1) can post Buy offers up to 250,000 ETB max per trade. Lower Max ETB or request Level 2 verification.',
      });
    }
    const maxActiveOffers = user.kycTier >= 2 ? 15 : 5;
    const activeOffersCount = listMerchantP2POffers(user.id).filter((o) => o.isActive).length;
    if (activeOffersCount >= maxActiveOffers) {
      return res.status(400).json({
        error: `You already have ${activeOffersCount} active offers (limit: ${maxActiveOffers}). Pause or remove one before posting another.`,
      });
    }
    const priceCheck = checkOfferPriceSanity(parsed.data.cryptoAsset, parsed.data.priceEtbPerUnit);
    if (!priceCheck.ok && (priceCheck.hardBlock || !parsed.data.confirmExtremePrice)) {
      return res.status(400).json({
        error: priceCheck.message,
        priceWarning: !priceCheck.hardBlock,
        referencePrice: priceCheck.referencePrice,
      });
    }

    const userBalances = getClaimableBalances(user.id);
    const minCheck = validateOfferMinimums({
      side: parsed.data.side,
      cryptoAsset: parsed.data.cryptoAsset,
      availableCrypto: parsed.data.availableCrypto,
      priceEtbPerUnit: parsed.data.priceEtbPerUnit,
      availableAssetBalance: userBalances[parsed.data.cryptoAsset] || 0,
      availableUsdtBalance: userBalances.USDT || 0,
      referenceUsdtEtb: getReferenceUsdtEtbPrice(),
    });
    if (!minCheck.ok) {
      return res.status(400).json({
        error: minCheck.error,
        code: minCheck.code,
        availableBalance: minCheck.availableBalance,
        minimumRequired: minCheck.minimumRequired,
        minimumAsset: minCheck.minimumAsset,
      });
    }

    const maxOfferEtb = parsed.data.availableCrypto * parsed.data.priceEtbPerUnit;
    if (maxOfferEtb + 0.01 < parsed.data.minEtb) {
      return res.status(400).json({
        error: 'Total offer value must be at least as large as your Minimum ETB limit so buyers can actually place orders.',
      });
    }

    // Deposit-and-Lock: Sellers MUST hold real deposited funds inside the app; they lock immediately while the offer is live.
    let lockedByOffer = false;
    if (parsed.data.side === 'SELL_CRYPTO') {
      const lockRes = await lockBalanceForOffer(
        user.id,
        parsed.data.cryptoAsset,
        parsed.data.availableCrypto
      );
      if (!lockRes.ok) {
        return res.status(400).json({
          error:
            lockRes.available + 1e-8 < MIN_OFFER_USDT && parsed.data.cryptoAsset === 'USDT'
              ? `Insufficient balance. The minimum to have to post a sell offer is ${MIN_OFFER_USDT} USDT (you currently have ${lockRes.available} USDT available). Deposit at least ${MIN_OFFER_USDT} USDT first.`
              : `Insufficient balance. You have ${lockRes.available} ${parsed.data.cryptoAsset} available to sell. Deposit more ${parsed.data.cryptoAsset} first, or lower your offer amount to ${lockRes.available} or less.`,
          code: 'INSUFFICIENT_BALANCE',
          availableBalance: lockRes.available,
        });
      }
      lockedByOffer = true;
    }

    const userTrades = listEscrowsForUser(user.id).filter(
      (e) => e.status === 'COMPLETED' || e.status === 'REFUNDED' || e.status === 'CANCELLED'
    );
    const completedTradesCount = userTrades.filter((e) => e.status === 'COMPLETED').length;
    const realCompletionRate =
      userTrades.length > 0
        ? Number(((completedTradesCount / userTrades.length) * 100).toFixed(1))
        : 100;

    let offer;
    try {
      offer = await createP2POffer({
        id: 'p2p-offer-' + crypto.randomUUID().slice(0, 8),
        merchantId: user.id,
        merchantName: resolvePublicDisplayName(user),
        completionRate: realCompletionRate,
        completedTrades: Math.max(user.completedCount, completedTradesCount),
        avgReleaseMinutes: 5,
        side: parsed.data.side,
        cryptoAsset: parsed.data.cryptoAsset,
        chain: parsed.data.chain,
        priceEtbPerUnit: parsed.data.priceEtbPerUnit,
        minEtb: parsed.data.minEtb,
        maxEtb: parsed.data.maxEtb,
        availableCrypto: parsed.data.availableCrypto,
        lockedByOffer,
        lockedCryptoAmount: lockedByOffer ? parsed.data.availableCrypto : undefined,
        paymentMethods: parsed.data.paymentMethods,
        isActive: true,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      if (lockedByOffer) {
        await unlockBalanceFromOffer(user.id, parsed.data.cryptoAsset, parsed.data.availableCrypto);
      }
      throw err;
    }

    recordUserActivity(
      user,
      'OFFER_CREATED',
      `Posted ${parsed.data.side === 'BUY_CRYPTO' ? 'Buy' : 'Sell'} offer: ${parsed.data.availableCrypto} ${parsed.data.cryptoAsset} at ${parsed.data.priceEtbPerUnit} ETB${lockedByOffer ? ' (funds locked)' : ''}`,
      getRequestIp(req)
    );
    await updateUser(user);

    return res.status(201).json({
      offer,
      claimableBalances: getClaimableBalances(user.id),
      lockedBalances: getLockedBalances(user.id),
      balanceBreakdown: getUserBalanceBreakdown(user.id),
    });
  }
);

const UpdateOfferSchema = z.object({
  isActive: z.boolean().optional(),
  priceEtbPerUnit: z.number().finite().positive().optional(),
  availableCrypto: z.number().finite().min(0).optional(),
  confirmExtremePrice: z.boolean().optional(),
});

apiRouter.patch(
  '/p2p/offers/:id',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    const parsed = UpdateOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid offer update fields.' });
    }
    try {
      const updated = await withEscrowLock(`offer:${req.params.id}`, async () => {
        const offer = findAnyP2POfferById(req.params.id);
        if (!offer) throw new Error('NOT_FOUND');
        if (offer.merchantId !== req.user!.userId) throw new Error('FORBIDDEN');

        const nextPrice = parsed.data.priceEtbPerUnit ?? offer.priceEtbPerUnit;
        const nextAvail = parsed.data.availableCrypto ?? offer.availableCrypto;

        if (parsed.data.priceEtbPerUnit !== undefined) {
          const priceCheck = checkOfferPriceSanity(offer.cryptoAsset, nextPrice, offer.id);
          if (!priceCheck.ok && (priceCheck.hardBlock || !parsed.data.confirmExtremePrice)) {
            throw new Error(`PRICE:${priceCheck.message}`);
          }
        }

        if (parsed.data.isActive === true && !offer.isActive) {
          const owner = findUserById(offer.merchantId);
          const cooldownMs = owner?.tradeCooldownUntil ? Date.parse(owner.tradeCooldownUntil) : 0;
          if (Number.isFinite(cooldownMs) && cooldownMs > Date.now()) {
            const minsLeft = Math.max(1, Math.ceil((cooldownMs - Date.now()) / 60000));
            throw new Error(`COOLDOWN:${minsLeft}`);
          }
          if (offer.side === 'BUY_CRYPTO') {
            const ownerBalances = getClaimableBalances(offer.merchantId);
            const buyerMinCheck = validateOfferMinimums({
              side: 'BUY_CRYPTO',
              cryptoAsset: offer.cryptoAsset,
              availableCrypto: nextAvail,
              priceEtbPerUnit: nextPrice,
              availableAssetBalance: ownerBalances[offer.cryptoAsset] || 0,
              availableUsdtBalance: ownerBalances.USDT || 0,
              referenceUsdtEtb: getReferenceUsdtEtbPrice(),
            });
            if (!buyerMinCheck.ok) {
              throw new Error(`MIN:${buyerMinCheck.error}`);
            }
          }
        }

        if (parsed.data.availableCrypto !== undefined && nextAvail > 0) {
          const ownerBalances = getClaimableBalances(offer.merchantId);
          const minAmountCheck = validateOfferMinimums({
            side: offer.side,
            cryptoAsset: offer.cryptoAsset,
            availableCrypto: nextAvail,
            priceEtbPerUnit: nextPrice,
            availableAssetBalance: ownerBalances[offer.cryptoAsset] || 0,
            availableUsdtBalance: ownerBalances.USDT || 0,
            referenceUsdtEtb: getReferenceUsdtEtbPrice(),
            skipBalanceCheck: offer.side === 'SELL_CRYPTO',
          });
          if (!minAmountCheck.ok) {
            throw new Error(`MIN:${minAmountCheck.error}`);
          }
        }

        if (parsed.data.availableCrypto !== undefined && offer.side === 'SELL_CRYPTO' && offer.lockedByOffer) {
          const delta = Number((nextAvail - offer.availableCrypto).toFixed(8));
          if (delta > 0) {
            const lockRes = await lockBalanceForOffer(offer.merchantId, offer.cryptoAsset, delta);
            if (!lockRes.ok) {
              const err = new Error(`INSUFFICIENT_LOCK:${lockRes.available}`);
              throw err;
            }
          } else if (delta < 0) {
            await unlockBalanceFromOffer(offer.merchantId, offer.cryptoAsset, Math.abs(delta));
          }
          offer.lockedCryptoAmount = nextAvail;
        }

        if (parsed.data.isActive !== undefined) offer.isActive = parsed.data.isActive;
        offer.priceEtbPerUnit = nextPrice;
        offer.availableCrypto = nextAvail;

        return updateP2POffer(offer);
      });
      return res.json({
        offer: updated,
        claimableBalances: getClaimableBalances(req.user!.userId),
        lockedBalances: getLockedBalances(req.user!.userId),
        balanceBreakdown: getUserBalanceBreakdown(req.user!.userId),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'NOT_FOUND') return res.status(404).json({ error: 'Offer not found.' });
      if (msg === 'FORBIDDEN') return res.status(403).json({ error: 'Only the offer owner can modify this offer.' });
      if (msg.startsWith('PRICE:')) {
        return res.status(400).json({ error: msg.slice('PRICE:'.length) });
      }
      if (msg.startsWith('MIN:')) {
        return res.status(400).json({ error: msg.slice('MIN:'.length) });
      }
      if (msg.startsWith('COOLDOWN:')) {
        const mins = msg.split(':')[1] || '1';
        return res.status(429).json({
          error: `Trading is paused for ${mins} more minute(s) due to recent unpaid cancellations.`,
        });
      }
      if (msg.startsWith('INSUFFICIENT_LOCK:')) {
        const avail = msg.split(':')[1] || '0';
        return res.status(400).json({
          error: `Only ${avail} extra available to add to this offer. Deposit more first.`,
        });
      }
      return res.status(500).json({ error: 'Unable to update offer.' });
    }
  }
);

apiRouter.delete(
  '/p2p/offers/:id',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    try {
      const result = await withEscrowLock(`offer:${req.params.id}`, async () => {
        const offer = findAnyP2POfferById(req.params.id);
        if (!offer) throw new Error('NOT_FOUND');
        if (offer.merchantId !== req.user!.userId) throw new Error('FORBIDDEN');
        let unlockedCrypto = 0;
        if (offer.side === 'SELL_CRYPTO' && offer.lockedByOffer && offer.availableCrypto > 0) {
          unlockedCrypto = offer.availableCrypto;
          await unlockBalanceFromOffer(offer.merchantId, offer.cryptoAsset, unlockedCrypto);
        }
        await deleteP2POffer(offer.id);
        return { id: offer.id, asset: offer.cryptoAsset, unlockedCrypto };
      });
      return res.json({
        deleted: true,
        id: result.id,
        unlockedCrypto: result.unlockedCrypto,
        asset: result.asset,
        claimableBalances: getClaimableBalances(req.user!.userId),
        lockedBalances: getLockedBalances(req.user!.userId),
        balanceBreakdown: getUserBalanceBreakdown(req.user!.userId),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'NOT_FOUND') return res.status(404).json({ error: 'Offer not found.' });
      if (msg === 'FORBIDDEN') return res.status(403).json({ error: 'Only the offer owner can delete this offer.' });
      return res.status(500).json({ error: 'Unable to remove offer.' });
    }
  }
);

const CreateP2POrderSchema = z.object({
  offerId: z.string().min(3),
  cryptoAmount: z.number().finite().positive().max(100_000_000),
  paymentRail: z.enum(PAYMENT_RAILS),
  settlementMode: z.enum(['DIRECT_P2P', 'OPERATOR_HOLDING']).optional(),
});

apiRouter.post(
  '/p2p/orders',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = CreateP2POrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid P2P order payload' });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found' });
    if (actor.kycTier < 1) {
      return res.status(403).json({ error: 'KYC Tier 1+ verification required for exchange orders.' });
    }

    const cooldownMs = actor.tradeCooldownUntil ? Date.parse(actor.tradeCooldownUntil) : 0;
    if (Number.isFinite(cooldownMs) && cooldownMs > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((cooldownMs - Date.now()) / 60000));
      return res.status(429).json({
        error: `Your account is on a temporary ${minsLeft}-minute trading pause due to recent unpaid order cancellations.`,
        tradeCooldownUntil: actor.tradeCooldownUntil,
      });
    }

    const offer = findP2POfferById(parsed.data.offerId);
    if (!offer) return res.status(404).json({ error: 'P2P offer not found or inactive.' });
    const merchantUser = findUserById(offer.merchantId);
    if (
      offer.merchantId === actor.id ||
      areLikelySamePerson(
        actor,
        merchantUser,
        getDeviceFingerprintHash(req),
        getDeviceDnaHashFromRequest(req)
      )
    ) {
      return res.status(403).json({
        error: 'Trade blocked: Both accounts appear to belong to the same person or device.',
      });
    }
    if (parsed.data.cryptoAmount > offer.availableCrypto) {
      return res.status(409).json({ error: 'Requested amount exceeds available merchant liquidity.' });
    }

    const fiatEtb = Number((parsed.data.cryptoAmount * offer.priceEtbPerUnit).toFixed(2));
    if (fiatEtb < offer.minEtb || fiatEtb > offer.maxEtb) {
      return res.status(400).json({
        error: `Order total (${fiatEtb.toLocaleString()} ETB) must fall between ${offer.minEtb.toLocaleString()} and ${offer.maxEtb.toLocaleString()} ETB.`,
      });
    }
    if (offer.side === 'SELL_CRYPTO' && actor.completedCount === 0 && actor.kycTier < 2 && fiatEtb > 100_000) {
      return res.status(400).json({
        error: 'First-time buyers can place up to 100,000 ETB on their first trade. Complete one trade to unlock higher limits.',
      });
    }

    const merchantLegalName = merchantUser?.fullName || offer.merchantName;
    const sellerId = offer.side === 'SELL_CRYPTO' ? offer.merchantId : actor.id;
    const sellerName = offer.side === 'SELL_CRYPTO' ? merchantLegalName : actor.fullName;
    const buyerId = offer.side === 'SELL_CRYPTO' ? actor.id : offer.merchantId;
    const buyerName = offer.side === 'SELL_CRYPTO' ? actor.fullName : merchantLegalName;

    // Prevent one buyer from griefing multiple sellers with simultaneous unpaid orders
    if (actor.id === buyerId) {
      const maxOpenUnpaid = actor.kycTier >= 2 && actor.completedCount >= 3 ? 5 : 2;
      const openUnpaidCount = listEscrowsForUser(actor.id).filter(
        (e) =>
          e.nicheCategory === 'P2P_CRYPTO_EXCHANGE' &&
          e.buyerId === actor.id &&
          (e.status === 'CREATED' || e.status === 'FUNDED')
      ).length;
      if (openUnpaidCount >= maxOpenUnpaid) {
        return res.status(429).json({
          error: `You already have ${openUnpaidCount} open unpaid order(s) (limit: ${maxOpenUnpaid}). Finish or cancel one before starting another.`,
        });
      }
    }

    // Lock the seller's crypto upfront when accepting a BUY_CRYPTO offer too!
    let lockedSellerCryptoOnAccept = false;
    if (offer.side === 'BUY_CRYPTO') {
      const lockRes = await lockBalanceForOffer(actor.id, offer.cryptoAsset, parsed.data.cryptoAmount);
      if (!lockRes.ok) {
        return res.status(400).json({
          error: `You have ${lockRes.available} ${offer.cryptoAsset} available to sell. Deposit more ${offer.cryptoAsset} first before selling into this Buy offer.`,
          availableBalance: lockRes.available,
        });
      }
      lockedSellerCryptoOnAccept = true;
    }

    const adminCfg = getAdminSettings();
    const resolvedMode: SettlementMode = adminCfg.allowUserModeSelection
      ? parsed.data.settlementMode || adminCfg.defaultSettlementMode
      : adminCfg.defaultSettlementMode;
    const holdingAccount =
      resolvedMode === 'OPERATOR_HOLDING' ? getActiveHoldingAccount(parsed.data.paymentRail) : null;

    const sellerServiceFeeRate = adminCfg.cryptoSellerFeeRate;
    const sellerServiceFeeAmount = Number((parsed.data.cryptoAmount * sellerServiceFeeRate).toFixed(8));
    const netRecipientAmount = Number((parsed.data.cryptoAmount - sellerServiceFeeAmount).toFixed(8));
    const feeAmount = sellerServiceFeeAmount;

    const title = `P2P ${offer.cryptoAsset} ↔ ${fiatEtb.toLocaleString()} ETB (${offer.chain})`;
    const terms: Record<string, string> = {
      offerId: offer.id,
      asset: `${parsed.data.cryptoAmount} ${offer.cryptoAsset} on ${offer.chain}`,
      rateEtb: `${offer.priceEtbPerUnit} ETB / ${offer.cryptoAsset}`,
      fiatTotalEtb: `${fiatEtb} ETB`,
      paymentRail: parsed.data.paymentRail,
      settlementRoute:
        resolvedMode === 'OPERATOR_HOLDING'
          ? 'Operator Holding Account -> Verified Recipient Dispatch'
          : 'Direct P2P Counterparty Settlement',
      cryptoSellerServiceCharge: `${(sellerServiceFeeRate * 100).toFixed(2)}% (${sellerServiceFeeAmount} ${offer.cryptoAsset} deducted; ${netRecipientAmount} ${offer.cryptoAsset} net to buyer)`,
      protection: 'Deposit-locked escrow; 30-minute payment window; Telebirr/bank sender name must match account name.',
    };

    const termsHash = computeCanonicalTermsHash({
      title,
      nicheCategory: 'P2P_CRYPTO_EXCHANGE',
      terms,
      currency: offer.cryptoAsset,
      amount: parsed.data.cryptoAmount,
      buyerId,
      sellerId,
    });

    const now = new Date().toISOString();
    const escrowId = generateUniqueEscrowId('ESC-P2P');
    const etbPaymentMemo = buildEtbPaymentMemo(escrowId);
    const isOfferLocked =
      (offer.side === 'SELL_CRYPTO' && Boolean(offer.lockedByOffer)) || lockedSellerCryptoOnAccept;

    const sellerUser = findUserById(sellerId);
    const order: EscrowOrderRecord = {
      id: escrowId,
      onchainEscrowId: allocateOnchainId(),
      buyerId,
      buyerName,
      sellerId,
      sellerName,
      sellerReceivingRails: sellerUser?.receivingRails,
      nicheCategory: 'P2P_CRYPTO_EXCHANGE',
      title,
      terms,
      termsHash,
      currency: offer.cryptoAsset,
      amount: parsed.data.cryptoAmount,
      feeAmount,
      sellerServiceFeeRate,
      sellerServiceFeeAmount,
      netRecipientAmount,
      fiatEquivalentEtb: fiatEtb,
      paymentRail: parsed.data.paymentRail,
      settlementMode: resolvedMode,
      operatorHoldingAccountId: holdingAccount?.id,
      operatorHoldingAccountSnapshot: holdingAccount
        ? {
            label: holdingAccount.label,
            rail: holdingAccount.rail,
            accountName: holdingAccount.accountName,
            accountNumber: holdingAccount.accountNumber,
            notes: holdingAccount.notes,
          }
        : undefined,
      operatorHoldingStage:
        resolvedMode === 'OPERATOR_HOLDING' ? 'AWAITING_PAYMENT_TO_OPERATOR' : 'NONE',
      etbPaymentMemo,
      fundingSource: isOfferLocked ? 'OFFER_LOCKED' : 'DIRECT_LEDGER',
      offerSide: offer.side,
      custodyVerification: 'LEDGER_RESERVED',
      status: 'FUNDED',
      // 30-minute payment window keeps seller's locked crypto safe from long freezes
      fundingDeadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      createdAt: now,
      updatedAt: now,
      auditLogs: [
        {
          id: crypto.randomUUID(),
          escrowId,
          actorId: actor.id,
          actorName: actor.fullName,
          action: offer.side === 'SELL_CRYPTO' ? 'P2P_OFFER_RESERVED_IN_VAULT' : 'P2P_SELLER_CRYPTO_LOCKED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            offerId: offer.id,
            offerSide: offer.side,
            fiatEtb,
            termsHash,
            settlementMode: resolvedMode,
            fundingSource: isOfferLocked ? 'OFFER_LOCKED' : 'DIRECT_LEDGER',
            sellerServiceFeeAmount,
            netRecipientAmount,
          },
          createdAt: now,
        },
      ],
    };

    const reserved = await reserveP2POfferLiquidity(offer.id, parsed.data.cryptoAmount);
    if (!reserved.ok) {
      if (lockedSellerCryptoOnAccept) {
        await unlockBalanceFromOffer(actor.id, offer.cryptoAsset, parsed.data.cryptoAmount);
      }
      return res.status(409).json({ error: 'Requested amount exceeds available merchant liquidity right now.' });
    }
    try {
      await saveEscrow(order);
      recordUserActivity(
        actor,
        'P2P_ORDER_CREATED',
        `Started ${offer.side === 'SELL_CRYPTO' ? 'Buy' : 'Sell'} trade: ${parsed.data.cryptoAmount} ${offer.cryptoAsset} (${fiatEtb.toLocaleString()} ETB)`,
        getRequestIp(req)
      );
      await updateUser(actor);
    } catch (err) {
      await adjustP2POfferLiquidity(offer.id, parsed.data.cryptoAmount);
      if (lockedSellerCryptoOnAccept) {
        await unlockBalanceFromOffer(actor.id, offer.cryptoAsset, parsed.data.cryptoAmount);
      }
      throw err;
    }

    const counterpartyId = actor.id === buyerId ? sellerId : buyerId;
    notifyUserTelegram(
      counterpartyId,
      `Ethio-Escrow Alert: New P2P trade ${escrowId}\n${parsed.data.cryptoAmount} ${offer.cryptoAsset} for ${fiatEtb.toLocaleString()} ETB (${parsed.data.paymentRail}).\nCrypto is safely locked in escrow. Payment window: 30 minutes.`
    );

    return res.status(201).json({ escrow: attachParticipantWallets(order) });
  }
);

function attachParticipantWallets(order: EscrowOrderRecord) {
  const buyer = findUserById(order.buyerId);
  const seller = findUserById(order.sellerId);
  return {
    ...order,
    buyerWalletAddress: buyer?.walletAddress || undefined,
    sellerWalletAddress: seller?.walletAddress || undefined,
  };
}

function parseInspectionWindowMs(raw?: string): number {
  const defaultMs = 48 * 3600 * 1000;
  if (!raw || typeof raw !== 'string') return defaultMs;
  const match = raw.toLowerCase().match(/(\d+(?:\.\d+)?)\s*(min|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks)\b/);
  if (!match) return defaultMs;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return defaultMs;
  const unit = match[2];
  const ms = unit.startsWith('min')
    ? value * 60 * 1000
    : unit.startsWith('week')
    ? value * 7 * 24 * 3600 * 1000
    : unit.startsWith('day')
    ? value * 24 * 3600 * 1000
    : value * 3600 * 1000;
  return Math.min(Math.max(ms, 3600 * 1000), 30 * 24 * 3600 * 1000);
}

apiRouter.get('/escrows', requireAuth, (req: AuthedRequest, res) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const escrows = listEscrowsForUser(user.id, user.role === 'ARBITRATOR').map(attachParticipantWallets);
  return res.json({
    escrows,
    claimableBalances: getClaimableBalances(user.id),
    lockedBalances: getLockedBalances(user.id),
    balanceBreakdown: getUserBalanceBreakdown(user.id),
  });
});

apiRouter.get('/arbitration/cases', requireAuth, (req: AuthedRequest, res) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.role === 'ARBITRATOR') {
    return res.json({ cases: listDisputedEscrows().map(attachParticipantWallets) });
  }
  const ownDisputes = listEscrowsForUser(user.id)
    .filter((e) => e.status === 'DISPUTED')
    .map(attachParticipantWallets);
  return res.json({ cases: ownDisputes });
});

const CreateEscrowSchema = z.object({
  counterpartyId: z.string().min(3),
  role: z.enum(['BUYER', 'SELLER']),
  nicheCategory: z.enum(NICHE_CATEGORIES),
  title: z.string().min(4).max(120),
  terms: z.record(z.string(), z.string().max(500)),
  currency: z.enum(CURRENCIES),
  amount: z.number().finite().positive().max(100_000_000),
  paymentRail: z.enum(PAYMENT_RAILS).default('TELEBIRR'),
  settlementMode: z.enum(['DIRECT_P2P', 'OPERATOR_HOLDING']).optional(),
  feeSplitPayer: z.enum(['BUYER', 'SELLER', 'SPLIT_50_50']).default('SELLER'),
  expiresInHours: z.number().int().min(1).max(2160).default(72),
  fundImmediately: z.boolean().default(false),
});

apiRouter.post(
  '/escrows',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = CreateEscrowSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid escrow parameters', details: parsed.error.flatten() });
    }

    const actor = findUserById(req.user!.userId);
    const counterparty = findUserById(parsed.data.counterpartyId);
    if (!actor || !counterparty) {
      return res.status(404).json({ error: 'Counterparty account not found.' });
    }
    if (actor.id === counterparty.id) {
      return res.status(400).json({ error: 'Self-escrow is prohibited.' });
    }
    if (
      areLikelySamePerson(
        actor,
        counterparty,
        getDeviceFingerprintHash(req),
        getDeviceDnaHashFromRequest(req)
      )
    ) {
      return res.status(403).json({
        error: 'Trade blocked: Both accounts appear to belong to the same person or device.',
      });
    }
    if (counterparty.isBanned) {
      return res.status(403).json({ error: 'Cannot create an escrow with a banned account.' });
    }
    if (parsed.data.nicheCategory === 'P2P_CRYPTO_EXCHANGE' && actor.kycTier < 1) {
      return res.status(403).json({ error: 'KYC Tier 1 verification required for digital asset exchange escrow.' });
    }

    const buyer = parsed.data.role === 'BUYER' ? actor : counterparty;
    const seller = parsed.data.role === 'SELLER' ? actor : counterparty;

    const adminCfg = getAdminSettings();
    const resolvedMode: SettlementMode = adminCfg.allowUserModeSelection
      ? parsed.data.settlementMode || adminCfg.defaultSettlementMode
      : adminCfg.defaultSettlementMode;
    const holdingAccount =
      resolvedMode === 'OPERATOR_HOLDING'
        ? getActiveHoldingAccount(parsed.data.currency === 'ETB' ? parsed.data.paymentRail : undefined)
        : null;

    // Unified in-app service fee (configurable in Admin) with Buyer / Seller / 50-50 split support
    const sellerServiceFeeRate = adminCfg.cryptoSellerFeeRate;
    const totalServiceFee = Number((parsed.data.amount * sellerServiceFeeRate).toFixed(8));
    const feeSplitPayer =
      parsed.data.nicheCategory === 'P2P_CRYPTO_EXCHANGE' ? 'SELLER' : parsed.data.feeSplitPayer;
    const buyerFeeShare =
      feeSplitPayer === 'BUYER'
        ? totalServiceFee
        : feeSplitPayer === 'SPLIT_50_50'
        ? Number((totalServiceFee / 2).toFixed(8))
        : 0;
    const sellerFeeShare = Number((totalServiceFee - buyerFeeShare).toFixed(8));
    const buyerTotalDue = Number((parsed.data.amount + buyerFeeShare).toFixed(8));
    const netRecipientAmount = Number((parsed.data.amount - sellerFeeShare).toFixed(8));
    const sellerServiceFeeAmount = totalServiceFee;
    const feeAmount = totalServiceFee;

    const sealedTerms: Record<string, string> = {
      ...parsed.data.terms,
      ...(feeSplitPayer !== 'SELLER'
        ? {
            feeSplit:
              feeSplitPayer === 'BUYER'
                ? 'Buyer pays 100% of escrow fee'
                : 'Buyer and Seller split escrow fee 50/50',
          }
        : {}),
    };

    const termsHash = computeCanonicalTermsHash({
      title: parsed.data.title.trim(),
      nicheCategory: parsed.data.nicheCategory,
      terms: sealedTerms,
      currency: parsed.data.currency,
      amount: parsed.data.amount,
      buyerId: buyer.id,
      sellerId: seller.id,
    });

    const now = new Date().toISOString();
    const escrowId = generateUniqueEscrowId(`ESC-${new Date().getFullYear()}`);
    const canImmediatelyFund =
      parsed.data.fundImmediately &&
      ((parsed.data.nicheCategory !== 'P2P_CRYPTO_EXCHANGE' && actor.id === buyer.id) ||
        (parsed.data.nicheCategory === 'P2P_CRYPTO_EXCHANGE' && actor.id === seller.id));

    const order: EscrowOrderRecord = {
      id: escrowId,
      onchainEscrowId: allocateOnchainId(),
      buyerId: buyer.id,
      buyerName: buyer.fullName,
      sellerId: seller.id,
      sellerName: seller.fullName,
      sellerReceivingRails: seller.receivingRails,
      nicheCategory: parsed.data.nicheCategory,
      title: parsed.data.title.trim(),
      terms: sealedTerms,
      termsHash,
      currency: parsed.data.currency,
      amount: parsed.data.amount,
      feeAmount,
      sellerServiceFeeRate,
      sellerServiceFeeAmount,
      feeSplitPayer,
      buyerFeeShare,
      sellerFeeShare,
      buyerTotalDue,
      netRecipientAmount,
      paymentRail: parsed.data.currency === 'ETB' ? parsed.data.paymentRail : 'ONCHAIN_VAULT',
      settlementMode: resolvedMode,
      operatorHoldingAccountId: holdingAccount?.id,
      operatorHoldingAccountSnapshot: holdingAccount
        ? {
            label: holdingAccount.label,
            rail: holdingAccount.rail,
            accountName: holdingAccount.accountName,
            accountNumber: holdingAccount.accountNumber,
            notes: holdingAccount.notes,
          }
        : undefined,
      operatorHoldingStage:
        resolvedMode === 'OPERATOR_HOLDING' ? 'AWAITING_PAYMENT_TO_OPERATOR' : 'NONE',
      etbPaymentMemo: parsed.data.currency === 'ETB' ? buildEtbPaymentMemo(escrowId) : undefined,
      custodyVerification: 'NONE',
      status: 'CREATED',
      fundingDeadline: new Date(Date.now() + parsed.data.expiresInHours * 3600 * 1000).toISOString(),
      createdAt: now,
      updatedAt: now,
      auditLogs: [
        {
          id: crypto.randomUUID(),
          escrowId,
          actorId: actor.id,
          actorName: actor.fullName,
          action: canImmediatelyFund ? 'ESCROW_CREATED_AND_FUNDED' : 'ESCROW_CREATED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            nicheCategory: parsed.data.nicheCategory,
            currency: parsed.data.currency,
            amount: parsed.data.amount,
            termsHash,
            settlementMode: resolvedMode,
            sellerServiceFeeAmount,
          },
          createdAt: now,
        },
      ],
    };

    if (canImmediatelyFund) {
      const lockResult = await createFundedEscrowAtomic({
        order,
        lockFunderId: actor.id,
      });
      if (!lockResult.ok) {
        const requiredLock =
          order.nicheCategory === 'P2P_CRYPTO_EXCHANGE'
            ? order.amount
            : (order.buyerTotalDue ?? order.amount);
        return res.status(400).json({
          error: `Insufficient ${order.currency} balance to fund immediately (${lockResult.available} ${order.currency} available, ${requiredLock} ${order.currency} required). Deposit first or uncheck "Lock funds from my wallet right now".`,
          availableBalance: lockResult.available,
        });
      }
      return res.status(201).json({
        escrow: attachParticipantWallets(lockResult.escrow),
        claimableBalances: getClaimableBalances(actor.id),
        lockedBalances: getLockedBalances(actor.id),
        balanceBreakdown: getUserBalanceBreakdown(actor.id),
      });
    }

    await saveEscrow(order);
    return res.status(201).json({ escrow: attachParticipantWallets(order) });
  }
);

const TransitionSchema = z.object({
  action: z.enum(['MARK_FUNDED', 'SUBMIT_PROOF', 'RELEASE', 'CANCEL_OR_TIMEOUT', 'DISPUTE']),
  proofReference: z.string().max(240).optional(),
  proofNotes: z.string().max(600).optional(),
  disputeReason: z.string().min(8).max(500).optional(),
  evidenceNote: z.string().max(500).optional(),
  securityPin: z.string().regex(/^\d{6}$/).optional(),
  sellerConfirmedBankApp: z.boolean().optional(),
  buyerNameMatchConfirmed: z.boolean().optional(),
});

apiRouter.post(
  '/escrows/:id/transition',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = TransitionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid state transition request', details: parsed.error.flatten() });
    }

    const escrowId = req.params.id;
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found' });

    try {
      let strikeNotice: { strikesIn24h: number; cooldownMinutes: number; cooldownUntil?: string; bannedNow: boolean; message: string } | null = null;
      const updated = await withEscrowLock(escrowId, async () => {
        const current = findEscrowById(escrowId);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId !== actor.id && current.sellerId !== actor.id) {
          throw new Error('FORBIDDEN');
        }

        const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
        const now = new Date().toISOString();
        const {
          action,
          proofReference,
          proofNotes,
          disputeReason,
          evidenceNote,
          securityPin,
          sellerConfirmedBankApp,
          buyerNameMatchConfirmed,
        } = parsed.data;

        let persistedAtomically = false;
        if (action === 'MARK_FUNDED') {
          if (current.status !== 'CREATED') throw new Error('INVALID_STATE');
          const requiredFunder = isP2P ? current.sellerId : current.buyerId;
          if (actor.id !== requiredFunder) {
            throw new Error(isP2P ? 'ONLY_SELLER_FUNDS_P2P' : 'ONLY_BUYER_FUNDS_UNIVERSAL');
          }
          const alreadyBacked =
            current.fundingSource === 'OFFER_LOCKED' ||
            current.custodyVerification === 'ETB_SMS_VERIFIED' ||
            current.custodyVerification === 'ONCHAIN_TX' ||
            current.custodyVerification === 'OPERATOR_BANK_HELD';
          if (!alreadyBacked) {
            const requiredLock = isP2P ? current.amount : (current.buyerTotalDue ?? current.amount);
            const lockRes = await debitClaimableBalanceToLock(
              requiredFunder,
              current.currency,
              requiredLock
            );
            if (!lockRes.ok) {
              throw new Error('INSUFFICIENT_BALANCE');
            }
            current.lockedAmount = requiredLock;
            current.fundingSource = 'DIRECT_LEDGER';
            current.custodyVerification = 'LEDGER_RESERVED';
          }
          current.status = 'FUNDED';
        } else if (action === 'SUBMIT_PROOF') {
          if (current.status !== 'FUNDED') throw new Error('INVALID_STATE');
          const requiredProver = isP2P ? current.buyerId : current.sellerId;
          if (actor.id !== requiredProver) {
            throw new Error(isP2P ? 'ONLY_BUYER_MARKS_FIAT_PAID' : 'ONLY_SELLER_SUBMITS_WORK_PROOF');
          }
          if (!proofReference || proofReference.trim().length < 4) {
            throw new Error('PROOF_REF_REQUIRED');
          }
          if (isP2P) {
            const urlScan = detectSuspiciousReceiptUrl(proofReference);
            if (urlScan.suspicious) {
              throw new Error('UNOFFICIAL_RECEIPT_URL');
            }
          }
          const parsedSms = extractReferenceFromEthiopianSms(proofReference);
          const cleanRef = (parsedSms.reference || proofReference).replace(/[\r\n\t\x00-\x1f]/g, ' ').trim();
          if (cleanRef.length < 4) {
            throw new Error('PROOF_REF_REQUIRED');
          }
          if ((isP2P || current.currency === 'ETB') && isProofReferenceUsedElsewhere(cleanRef, current.id)) {
            throw new Error('DUPLICATE_REFERENCE');
          }
          current.status = 'PROOF_SUBMITTED';
          current.proofReference = cleanRef;
          if (isP2P && buyerNameMatchConfirmed !== undefined) {
            current.buyerNameMatchConfirmed = buyerNameMatchConfirmed;
          }
          current.receiptVerificationUrl = isP2P
            ? buildReceiptVerificationUrl(
                current.paymentRail,
                cleanRef,
                current.sellerReceivingRails?.cbeAccount
              )
            : undefined;
          current.proofNotes = proofNotes?.trim();
          const inspectionMs = isP2P
            ? 48 * 3600 * 1000
            : parseInspectionWindowMs(current.terms?.inspectionWindow);
          current.inspectionDeadline = new Date(Date.now() + inspectionMs).toISOString();
          notifyUserTelegram(
            isP2P ? current.sellerId : current.buyerId,
            isP2P
              ? `Ethio-Escrow Alert: Buyer marked ${current.fiatEquivalentEtb?.toLocaleString() || ''} ETB paid on ${current.id} (Ref: ${cleanRef}).\nOpen your own Telebirr/bank app to verify receipt before releasing ${current.amount} ${current.currency}.`
              : `Ethio-Escrow Alert: Proof submitted on escrow ${current.id} (Ref: ${cleanRef}). Review and release when satisfied.`
          );
        } else if (action === 'RELEASE') {
          if (current.status !== 'FUNDED' && current.status !== 'PROOF_SUBMITTED') {
            throw new Error('INVALID_STATE');
          }
          const expectedHash = computeCanonicalTermsHash({
            title: current.title,
            nicheCategory: current.nicheCategory,
            terms: current.terms,
            currency: current.currency,
            amount: current.amount,
            buyerId: current.buyerId,
            sellerId: current.sellerId,
          });
          if (expectedHash !== current.termsHash) {
            throw new Error('TERMS_INTEGRITY_MISMATCH');
          }
          const requiredReleaser = isP2P ? current.sellerId : current.buyerId;
          if (actor.id !== requiredReleaser) {
            throw new Error(isP2P ? 'ONLY_SELLER_RELEASES_CRYPTO' : 'ONLY_BUYER_RELEASES_UNIVERSAL');
          }
          if (isP2P && actor.id === current.sellerId && sellerConfirmedBankApp !== true) {
            throw new Error('SELLER_BANK_CONFIRM_REQUIRED');
          }
          if (
            current.settlementMode === 'OPERATOR_HOLDING' &&
            current.operatorHoldingStage !== 'HELD_BY_OPERATOR'
          ) {
            throw new Error('HOLDING_CONFIRMATION_REQUIRED');
          }
          if (actor.totpEnabled && actor.totpPinHash) {
            if (!verifyUserPin(actor, securityPin)) {
              throw new Error('PIN_REQUIRED');
            }
          }

          const recipientId = isP2P ? current.buyerId : current.sellerId;
          const payoutAmount = current.netRecipientAmount ?? current.amount;
          current.status = 'COMPLETED';
          if (current.settlementMode === 'OPERATOR_HOLDING') {
            current.operatorHoldingStage = 'DISPATCHED_TO_RECIPIENT';
            current.operatorDispatchedAt = now;
          }
          current.updatedAt = now;
          current.auditLogs.unshift({
            id: crypto.randomUUID(),
            escrowId: current.id,
            actorId: actor.id,
            actorName: actor.fullName,
            action: `ESCROW_${action}`,
            ipAddress: req.ip || '127.0.0.1',
            metadata: {
              newStatus: current.status,
              proofReference: current.proofReference,
            },
            createdAt: now,
          });
          await atomicReleaseEscrow({
            escrow: current,
            recipientId,
            payoutAmount,
            feeEntry:
              (current.sellerServiceFeeAmount || 0) > 0
                ? {
                    id: 'rev-' + crypto.randomUUID().slice(0, 8),
                    escrowId: current.id,
                    currency: current.currency,
                    grossAmount: current.amount,
                    feeRate: current.sellerServiceFeeRate ?? 0.01,
                    feeAmount: current.sellerServiceFeeAmount!,
                    netAmount: payoutAmount,
                    sellerId: current.sellerId,
                    sellerName: current.sellerName,
                    createdAt: now,
                  }
                : undefined,
          });
          persistedAtomically = true;
          notifyUserTelegram(
            recipientId,
            `Ethio-Escrow Alert: ${payoutAmount} ${current.currency} has been released to your Available balance from trade ${current.id}.`
          );
        } else if (action === 'CANCEL_OR_TIMEOUT') {
          const orderAgeMs = Date.now() - Date.parse(current.createdAt);
          if (current.status === 'CREATED') {
            current.status = 'CANCELLED';
            current.updatedAt = now;
            current.auditLogs.unshift({
              id: crypto.randomUUID(),
              escrowId: current.id,
              actorId: actor.id,
              actorName: actor.fullName,
              action: `ESCROW_${action}`,
              ipAddress: req.ip || '127.0.0.1',
              metadata: {
                newStatus: current.status,
                proofReference: current.proofReference,
              },
              createdAt: now,
            });
            await atomicCancelOrRefundEscrow({ escrow: current });
            persistedAtomically = true;
          } else if (current.status === 'FUNDED') {
            const funderId = isP2P ? current.sellerId : current.buyerId;
            const counterpartyId = isP2P ? current.buyerId : current.sellerId;
            const deadlinePassed = Date.now() > new Date(current.fundingDeadline).getTime();

            if (actor.id !== counterpartyId && !(actor.id === funderId && deadlinePassed)) {
              throw new Error('TIMEOUT_NOT_REACHED');
            }
            if (
              current.settlementMode === 'OPERATOR_HOLDING' &&
              (current.operatorHoldingStage === 'HELD_BY_OPERATOR' ||
                current.operatorHoldingStage === 'DISPATCHED_TO_RECIPIENT')
            ) {
              throw new Error('HOLDING_REQUIRES_ADMIN_REFUND');
            }
            current.status = 'REFUNDED';
            current.updatedAt = now;
            current.auditLogs.unshift({
              id: crypto.randomUUID(),
              escrowId: current.id,
              actorId: actor.id,
              actorName: actor.fullName,
              action: `ESCROW_${action}`,
              ipAddress: req.ip || '127.0.0.1',
              metadata: {
                newStatus: current.status,
                proofReference: current.proofReference,
              },
              createdAt: now,
            });
            await atomicCancelOrRefundEscrow({ escrow: current });
            persistedAtomically = true;

            // Escalating 3-strike anti-spam rule for unpaid P2P buyer cancels (grace window: 2 minutes)
            if (isP2P) {
              const buyerCancelledAfterGrace = actor.id === current.buyerId && orderAgeMs > 2 * 60 * 1000;
              const sellerCancelledExpiredUnpaid = actor.id === current.sellerId && deadlinePassed;
              if (buyerCancelledAfterGrace || sellerCancelledExpiredUnpaid) {
                strikeNotice = await recordBuyerSpamStrike(
                  current.buyerId,
                  buyerCancelledAfterGrace
                    ? `Cancelled unpaid P2P order ${current.id} after ${Math.floor(orderAgeMs / 60000)}m`
                    : `Let P2P order ${current.id} expire unpaid past 30m window`,
                  getRequestIp(req)
                );
              }
            }
            notifyUserTelegram(
              actor.id === current.buyerId ? current.sellerId : current.buyerId,
              `Ethio-Escrow Alert: Trade ${current.id} (${current.amount} ${current.currency}) was cancelled/expired unpaid. Any locked funds have been safely returned.`
            );
          } else if (current.status === 'PROOF_SUBMITTED') {
            if (isP2P) {
              throw new Error('P2P_REQUIRES_ARBITRATION');
            }
            const inspectionPassed =
              current.inspectionDeadline && Date.now() > new Date(current.inspectionDeadline).getTime();
            if (actor.id !== current.sellerId || !inspectionPassed) {
              throw new Error('TIMEOUT_NOT_REACHED');
            }
            const payoutAmount = current.netRecipientAmount ?? current.amount;
            current.status = 'COMPLETED';
            current.updatedAt = now;
            current.auditLogs.unshift({
              id: crypto.randomUUID(),
              escrowId: current.id,
              actorId: actor.id,
              actorName: actor.fullName,
              action: `ESCROW_${action}`,
              ipAddress: req.ip || '127.0.0.1',
              metadata: {
                newStatus: current.status,
                proofReference: current.proofReference,
              },
              createdAt: now,
            });
            await atomicReleaseEscrow({
              escrow: current,
              recipientId: current.sellerId,
              payoutAmount,
              feeEntry:
                (current.sellerServiceFeeAmount || 0) > 0
                  ? {
                      id: 'rev-' + crypto.randomUUID().slice(0, 8),
                      escrowId: current.id,
                      currency: current.currency,
                      grossAmount: current.amount,
                      feeRate: current.sellerServiceFeeRate ?? 0.01,
                      feeAmount: current.sellerServiceFeeAmount!,
                      netAmount: payoutAmount,
                      sellerId: current.sellerId,
                      sellerName: current.sellerName,
                      createdAt: now,
                    }
                  : undefined,
            });
            persistedAtomically = true;
          } else {
            throw new Error('INVALID_STATE');
          }
        } else if (action === 'DISPUTE') {
          if (current.status !== 'FUNDED' && current.status !== 'PROOF_SUBMITTED') {
            throw new Error('INVALID_STATE');
          }
          if (!disputeReason) throw new Error('MISSING_REASON');
          current.status = 'DISPUTED';
          current.dispute = {
            id: 'dsp-' + crypto.randomUUID().slice(0, 8),
            escrowId: current.id,
            openedById: actor.id,
            openedByName: actor.fullName,
            reason: disputeReason.trim(),
            evidenceNote: evidenceNote?.trim() || 'Submitted via Ethio-Escrow Vault.',
            createdAt: now,
          };
          notifyUserTelegram(
            actor.id === current.buyerId ? current.sellerId : current.buyerId,
            `Ethio-Escrow Alert: Dispute opened on trade ${current.id}. Funds are frozen safely while Support reviews both sides.`
          );
        }

        if (!persistedAtomically) {
          current.updatedAt = now;
          current.auditLogs.unshift({
            id: crypto.randomUUID(),
            escrowId: current.id,
            actorId: actor.id,
            actorName: actor.fullName,
            action: `ESCROW_${action}`,
            ipAddress: req.ip || '127.0.0.1',
            metadata: {
              newStatus: current.status,
              proofReference: current.proofReference,
            },
            createdAt: now,
          });
          await saveEscrow(current);
        }
        recordUserActivity(
          actor,
          `TRADE_${action}`,
          `${current.title} (${current.amount} ${current.currency}) -> ${current.status}`,
          getRequestIp(req)
        );
        await updateUser(actor);
        return current;
      });

      if (
        parsed.data.action === 'SUBMIT_PROOF' &&
        updated.nicheCategory === 'P2P_CRYPTO_EXCHANGE' &&
        updated.proofReference
      ) {
        const expectedEtb = Number((updated.fiatEquivalentEtb || 0).toFixed(2));
        const receiptVerification = await verifyOfficialReceiptForEscrow({
          rail: updated.paymentRail,
          reference: updated.proofReference,
          rawReceiptUrl: updated.receiptVerificationUrl,
          expectedAmountEtb: expectedEtb,
          expectedReceiverAccount:
            updated.settlementMode === 'OPERATOR_HOLDING'
              ? updated.operatorHoldingAccountSnapshot?.accountNumber
              : updated.paymentRail === 'TELEBIRR'
              ? updated.sellerReceivingRails?.telebirr
              : updated.sellerReceivingRails?.cbeAccount,
          expectedReceiverName:
            updated.settlementMode === 'OPERATOR_HOLDING'
              ? updated.operatorHoldingAccountSnapshot?.accountName
              : updated.sellerName,
          expectedSenderName: updated.buyerName,
          orderCreatedAtIso: updated.createdAt,
        });
        const withReceipt = await withEscrowLock(updated.id, async () => {
          const cur = findEscrowById(updated.id);
          if (!cur) return updated;
          cur.receiptVerification = receiptVerification;
          cur.updatedAt = new Date().toISOString();
          cur.auditLogs.unshift({
            id: crypto.randomUUID(),
            escrowId: cur.id,
            actorId: 'system_receipt_verifier',
            actorName: 'Official Bank Receipt Guard',
            action:
              receiptVerification.status === 'VERIFIED'
                ? 'ETB_RECEIPT_PORTAL_VERIFIED'
                : receiptVerification.status === 'MISMATCH'
                ? 'ETB_RECEIPT_PORTAL_MISMATCH'
                : 'ETB_RECEIPT_PORTAL_CHECKED',
            ipAddress: req.ip || '127.0.0.1',
            metadata: {
              status: receiptVerification.status,
              source: receiptVerification.source,
              checks: receiptVerification.checks,
              mismatchReasons: receiptVerification.mismatchReasons,
            },
            createdAt: cur.updatedAt,
          });
          await saveEscrow(cur);
          return cur;
        });
        if (receiptVerification.status === 'MISMATCH') {
          notifyUserTelegram(
            withReceipt.sellerId,
            `Ethio-Escrow WARNING on ${withReceipt.id}: Official bank receipt check found a mismatch!\n${receiptVerification.mismatchReasons.join(' ')}\nDo NOT release crypto until checked manually.`
          );
        } else if (receiptVerification.status === 'VERIFIED') {
          notifyUserTelegram(
            withReceipt.sellerId,
            `Ethio-Escrow Info on ${withReceipt.id}: Official bank receipt matched online. Still open your own bank app to confirm funds arrived before releasing.`
          );
        }
        return res.json({
          escrow: attachParticipantWallets(withReceipt),
          claimableBalances: getClaimableBalances(actor.id),
          lockedBalances: getLockedBalances(actor.id),
          balanceBreakdown: getUserBalanceBreakdown(actor.id),
          ...(strikeNotice ? { strikeNotice } : {}),
        });
      }

      return res.json({
        escrow: attachParticipantWallets(updated),
        claimableBalances: getClaimableBalances(actor.id),
        lockedBalances: getLockedBalances(actor.id),
        balanceBreakdown: getUserBalanceBreakdown(actor.id),
        ...(strikeNotice ? { strikeNotice } : {}),
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      const errorMap: Record<string, [number, string]> = {
        NOT_FOUND: [404, 'Escrow not found.'],
        FORBIDDEN: [403, 'You are not a party to this escrow.'],
        INVALID_STATE: [409, 'Action is not permitted in the current escrow state.'],
        ONLY_SELLER_FUNDS_P2P: [403, 'In P2P Crypto, only the crypto seller locks funds in escrow.'],
        ONLY_BUYER_FUNDS_UNIVERSAL: [403, 'In Universal Escrow, the buyer funds the contract.'],
        ONLY_BUYER_MARKS_FIAT_PAID: [403, 'Only the ETB buyer can submit fiat payment proof.'],
        ONLY_SELLER_SUBMITS_WORK_PROOF: [403, 'Only the seller/provider can submit delivery proof.'],
        PROOF_REF_REQUIRED: [400, 'Provide a payment reference or delivery link/notes.'],
        UNOFFICIAL_RECEIPT_URL: [400, 'Unofficial or lookalike receipt link blocked. Use only official Telebirr (transactioninfo.ethiotelecom.et) or CBE (apps.cbe.com.et) receipt links.'],
        DUPLICATE_REFERENCE: [409, 'This payment reference has already been used on another escrow.'],
        TERMS_INTEGRITY_MISMATCH: [409, 'Escrow contract terms integrity check failed. Freeze & contact Admin.'],
        HOLDING_CONFIRMATION_REQUIRED: [409, 'Operator Admin must confirm holding in bank before payout release.'],
        HOLDING_REQUIRES_ADMIN_REFUND: [409, 'Funds are held in Operator bank; request Admin or Arbitration refund.'],
        ONLY_SELLER_RELEASES_CRYPTO: [403, 'Only the crypto seller can confirm Birr receipt and release crypto.'],
        SELLER_BANK_CONFIRM_REQUIRED: [400, 'Please open your own Telebirr or bank app and tick the confirmation box before releasing crypto.'],
        ONLY_BUYER_RELEASES_UNIVERSAL: [403, 'Only the buyer can authorize release of universal escrow funds.'],
        PIN_REQUIRED: [403, 'Valid 6-digit security PIN required to release funds.'],
        TIMEOUT_NOT_REACHED: [409, 'Deadline has not expired yet for timeout reclaim.'],
        P2P_REQUIRES_ARBITRATION: [409, 'P2P crypto never auto-releases on timeout. Raise a dispute for arbitration.'],
        MISSING_REASON: [400, 'A dispute reason (min 8 chars) is required.'],
        INSUFFICIENT_BALANCE: [400, 'Insufficient available balance to fund this escrow. Deposit funds first.'],
        UNBACKED_ESCROW: [409, 'This escrow has no verified locked/held funds backing it, so ledger funds cannot be released. Contact Admin.'],
        STATE_CONFLICT: [409, 'Another update just finished at the same moment. Refresh and try again—your balance is safe.'],
        DATABASE_WRITE_FAILED: [503, 'Database is temporarily busy. Nothing was charged or changed—please try again.'],
      };
      const [status, message] = errorMap[code] || [500, 'Unexpected state transition error.'];
      return res.status(status).json({ error: message });
    }
  }
);

const ReportFraudSchema = z.object({
  reason: z.string().min(8).max(400),
});

apiRouter.post(
  '/escrows/:id/report',
  requireAuth,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    const parsed = ReportFraudSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Describe the suspicious activity (min 8 chars).' });
    }
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found' });

    try {
      const frozen = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId !== actor.id && current.sellerId !== actor.id) {
          throw new Error('FORBIDDEN');
        }
        if (current.status === 'COMPLETED' || current.status === 'REFUNDED' || current.status === 'CANCELLED') {
          throw new Error('ALREADY_FINALIZED');
        }

        const now = new Date().toISOString();
        current.status = 'DISPUTED';
        current.dispute = current.dispute || {
          id: 'dsp-' + crypto.randomUUID().slice(0, 8),
          escrowId: current.id,
          openedById: actor.id,
          openedByName: actor.fullName,
          reason: `[SCAM ALERT] ${parsed.data.reason.trim()}`,
          evidenceNote: 'Instant anti-scam freeze triggered by party.',
          createdAt: now,
        };
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: actor.id,
          actorName: actor.fullName,
          action: 'SCAM_ALERT_FROZEN',
          ipAddress: getRequestIp(req),
          metadata: { reason: parsed.data.reason.trim() },
          createdAt: now,
        });
        await saveEscrow(current);
        return current;
      });

      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'SCAM_ALERT_REPORTED',
        ipAddress: getRequestIp(req),
        userId: actor.id,
        deviceFingerprintHash: getDeviceFingerprintHash(req),
        path: req.originalUrl,
        details: `Party ${actor.fullName} froze escrow ${frozen.id}: ${parsed.data.reason.trim()}`,
        actionTaken: 'BLOCKED',
      });

      notifyUserTelegram(
        actor.id === frozen.buyerId ? frozen.sellerId : frozen.buyerId,
        `Ethio-Escrow Alert: Scam-freeze triggered on trade ${frozen.id}. Funds are locked while Admin reviews.`
      );

      return res.json({ escrow: attachParticipantWallets(frozen) });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
      if (code === 'FORBIDDEN') return res.status(403).json({ error: 'Only escrow participants can freeze this trade.' });
      if (code === 'ALREADY_FINALIZED') return res.status(409).json({ error: 'Escrow is already finalized.' });
      return res.status(500).json({ error: 'Unable to freeze escrow.' });
    }
  }
);

const ResolveDisputeSchema = z.object({
  buyerBps: z.number().int().min(0).max(10000),
  resolutionSummary: z.string().min(8).max(500),
});

apiRouter.post(
  '/escrows/:id/resolve',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = ResolveDisputeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid arbitration split parameters.' });
    }

    const arbitrator = findUserById(req.user!.userId);
    if (!arbitrator || arbitrator.role !== 'ARBITRATOR') {
      return res.status(403).json({ error: 'ARBITRATOR_ROLE required to resolve disputed escrows.' });
    }

    try {
      const resolved = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId === arbitrator.id || current.sellerId === arbitrator.id) {
          throw new Error('CONFLICT_OF_INTEREST');
        }
        const buyerProfile = findUserById(current.buyerId);
        const sellerProfile = findUserById(current.sellerId);
        if (
          areLikelySamePerson(arbitrator, buyerProfile) ||
          areLikelySamePerson(arbitrator, sellerProfile)
        ) {
          throw new Error('CONFLICT_OF_INTEREST');
        }
        if (current.status !== 'DISPUTED') throw new Error('INVALID_STATE');

        const expectedHash = computeCanonicalTermsHash({
          title: current.title,
          nicheCategory: current.nicheCategory,
          terms: current.terms,
          currency: current.currency,
          amount: current.amount,
          buyerId: current.buyerId,
          sellerId: current.sellerId,
        });
        if (expectedHash !== current.termsHash) {
          throw new Error('TERMS_INTEGRITY_MISMATCH');
        }

        const buyerShare = Number(((current.amount * parsed.data.buyerBps) / 10000).toFixed(8));
        const sellerShare = Number((current.amount - buyerShare).toFixed(8));

        const now = new Date().toISOString();
        current.status = parsed.data.buyerBps === 10000 ? 'REFUNDED' : 'COMPLETED';
        current.updatedAt = now;
        if (current.dispute) {
          current.dispute.buyerBps = parsed.data.buyerBps;
          current.dispute.resolution = parsed.data.resolutionSummary.trim();
          current.dispute.resolvedById = arbitrator.id;
          current.dispute.resolvedAt = now;
        }
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: arbitrator.id,
          actorName: arbitrator.fullName,
          action: 'ARBITRATION_RESOLVED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            buyerBps: parsed.data.buyerBps,
            buyerShare,
            sellerShare,
            resolutionSummary: parsed.data.resolutionSummary.trim(),
          },
          createdAt: now,
        });

        await atomicResolveDisputeEscrow({
          escrow: current,
          buyerShare,
          sellerShare,
        });
        return current;
      });

      return res.json({ escrow: attachParticipantWallets(resolved) });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Disputed escrow not found.' });
      if (code === 'CONFLICT_OF_INTEREST') {
        return res.status(403).json({ error: 'Arbitrator cannot adjudicate an escrow in which they are a participant.' });
      }
      if (code === 'TERMS_INTEGRITY_MISMATCH') {
        return res.status(409).json({ error: 'Escrow terms integrity mismatch. Escalated to Operator Admin.' });
      }
      if (code === 'UNBACKED_ESCROW') {
        return res.status(409).json({ error: 'This escrow has no verified locked/held funds backing it, so ledger funds cannot be credited.' });
      }
      if (code === 'STATE_CONFLICT') {
        return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh and try again.' });
      }
      if (code === 'DATABASE_WRITE_FAILED') {
        return res.status(503).json({ error: 'Database is temporarily busy. Nothing was credited—please try again.' });
      }
      if (code === 'INVALID_STATE') return res.status(409).json({ error: 'Escrow is not in DISPUTED state.' });
      return res.status(500).json({ error: 'Arbitration execution failed.' });
    }
  }
);

const CRYPTO_APPS: [CryptoAppId, ...CryptoAppId[]] = [
  'BYBIT',
  'MEXC',
  'BINANCE',
  'OKX',
  'KUCOIN',
  'GATEIO',
  'BITGET',
  'KRAKEN',
  'COINBASE',
  'HTX',
  'BINGX',
  'COINEX',
  'CRYPTO_COM',
  'BITFINEX',
  'TELEGRAM_WALLET',
  'METAMASK',
  'TRUST_WALLET',
  'COINBASE_WALLET',
  'PHANTOM',
  'RABBY',
  'LEDGER',
  'TREZOR',
  'SAFEPAL',
  'EXODUS',
  'OTHER_CRYPTO_APP',
];

const CRYPTO_NETWORKS: [CryptoTransferNetwork, ...CryptoTransferNetwork[]] = [
  'POLYGON',
  'ARBITRUM',
  'BASE',
  'ETHEREUM',
  'BSC',
  'TRON_TRC20',
  'BITCOIN',
  'TON',
  'SOLANA',
];

const CRYPTO_ASSETS: [Exclude<CurrencyCode, 'ETB'>, ...Exclude<CurrencyCode, 'ETB'>[]] = [
  'USDT',
  'USDC',
  'ETH',
  'BTC',
];

function getCryptoAppName(appId: CryptoAppId): string {
  return CRYPTO_APP_CATALOG.find((a) => a.id === appId)?.name || appId;
}

const WithdrawSchema = z.object({
  currency: z.enum(CURRENCIES),
  destination: z.string().min(4).max(160).optional(),
  linkedDestinationId: z.string().min(4).max(80).optional(),
  securityPin: z.string().regex(/^\d{6}$/).optional(),
});

apiRouter.post(
  '/balances/withdraw',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = WithdrawSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide currency and valid withdrawal destination.' });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const wdCooldownMs = actor.withdrawCooldownUntil ? Date.parse(actor.withdrawCooldownUntil) : 0;
    if (Number.isFinite(wdCooldownMs) && wdCooldownMs > Date.now()) {
      const hrsLeft = Math.ceil((wdCooldownMs - Date.now()) / 3600000);
      return res.status(403).json({
        error: `Withdrawals are paused for ${hrsLeft} more hour(s) for your safety (${actor.withdrawCooldownReason || 'recent security change'}). You can still view and trade safely.`,
        withdrawCooldownUntil: actor.withdrawCooldownUntil,
      });
    }

    if (actor.totpEnabled && actor.totpPinHash) {
      if (!verifyUserPin(actor, parsed.data.securityPin)) {
        return res.status(403).json({ error: 'Valid 6-digit security PIN required to withdraw funds.' });
      }
    }

    const balances = getClaimableBalances(actor.id);
    const available = balances[parsed.data.currency] || 0;
    if (available <= 0) {
      return res.status(400).json({ error: 'No claimable balance available in that currency.' });
    }

    try {
      if (parsed.data.currency !== 'ETB') {
        if (!parsed.data.linkedDestinationId) {
          return res.status(400).json({
            error:
              'Direct typing of raw crypto addresses is blocked to prevent wiring mistakes. Select a verified QR/Wallet-linked destination or link one in Wallet.',
          });
        }
        const linked = listLinkedDestinations(actor.id).find(
          (d) => d.id === parsed.data.linkedDestinationId
        );
        if (!linked) {
          return res.status(404).json({ error: 'Verified crypto destination not found in your address book.' });
        }
        if (linked.asset !== parsed.data.currency) {
          return res.status(400).json({
            error: `Selected destination is verified for ${linked.asset}, not ${parsed.data.currency}.`,
          });
        }
        const cfg = getAdminSettings();
        const feeRate = cfg.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE;
        const quote = calculateExternalWithdrawalQuote({
          currency: parsed.data.currency,
          network: linked.network,
          grossAmount: available,
          feeRate,
        });
        if (!quote.valid) {
          return res.status(400).json({ error: quote.errorMessage || 'Withdrawal amount is too small.' });
        }
        const { withdrawal } = await executeExternalCryptoTransfer({
          user: actor,
          destination: linked,
          amount: available,
          feeRate,
        });
        recordUserActivity(
          actor,
          'WITHDRAWAL',
          `Requested ${withdrawal.amount} ${parsed.data.currency} net withdrawal (${withdrawal.grossAmount} gross) to ${linked.appName} (${linked.maskedAddress})`,
          getRequestIp(req)
        );
        await updateUser(actor);
        notifyUserTelegram(
          actor.id,
          `Ethio-Escrow Alert: Withdrawal requested for ${withdrawal.amount} ${parsed.data.currency} net (${withdrawal.grossAmount} gross; ${withdrawal.feeAmount} total fee incl. ${withdrawal.networkFeeAmount ?? 0} gas) to ${linked.appName} (${linked.maskedAddress}). Status: Pending operator payout (may be delayed up to 48 hours).`
        );
        notifyAdminTelegram(
          `PENDING WITHDRAWAL (${withdrawal.id}): ${actor.fullName} requested ${withdrawal.amount} ${parsed.data.currency} net (${withdrawal.grossAmount} gross; service ${withdrawal.serviceFeeAmount ?? 0} + gas ${withdrawal.networkFeeAmount ?? 0}) to ${linked.appName} (${linked.network}) ${linked.address}${linked.memoTag ? ` Memo: ${linked.memoTag}` : ''}. Open Admin → Mark Paid after sending.`
        );
        return res.json({
          withdrawal,
          claimableBalances: getClaimableBalances(actor.id),
        });
      }

      if (!parsed.data.destination || parsed.data.destination.trim().length < 4) {
        return res.status(400).json({ error: 'Select or provide your verified Ethiopian ETB payout account.' });
      }

      const withdrawal = await withdrawClaimableBalance(
        actor.id,
        'ETB',
        parsed.data.destination.trim(),
        { feeRate: 0 }
      );
      recordUserActivity(
        actor,
        'WITHDRAWAL',
        `Withdrew ${withdrawal.amount} ETB to ${parsed.data.destination.trim()}`,
        getRequestIp(req)
      );
      await updateUser(actor);
      notifyUserTelegram(
        actor.id,
        `Ethio-Escrow Alert: ETB withdrawal requested for ${withdrawal.amount.toLocaleString()} ETB to ${parsed.data.destination.trim()}. Status: Pending operator payout.`
      );
      notifyAdminTelegram(
        `PENDING ETB WITHDRAWAL (${withdrawal.id}): ${actor.fullName} requested ${withdrawal.amount.toLocaleString()} ETB to ${parsed.data.destination.trim()}. Open Admin → Mark Paid after sending.`
      );
      return res.json({
        withdrawal,
        claimableBalances: getClaimableBalances(actor.id),
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'NO_BALANCE' || code === 'INSUFFICIENT_BALANCE') {
        return res.status(400).json({ error: 'No claimable balance available in that currency.' });
      }
      if (code === 'BELOW_MINIMUM' || code === 'AMOUNT_TOO_SMALL') {
        return res.status(400).json({ error: 'Withdrawal amount is too small for this network fee and minimum withdrawal.' });
      }
      if (code === 'STATE_CONFLICT') {
        return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh and try again—your balance is safe.' });
      }
      if (code === 'DATABASE_WRITE_FAILED') {
        return res.status(503).json({ error: 'Database is temporarily busy. Nothing was deducted—please try again.' });
      }
      return res.status(500).json({ error: 'Withdrawal failed.' });
    }
  }
);

// ---------------- External Crypto App Bridge & Zero-Mistake Transfer Routes ----------------

apiRouter.get('/transfers/overview', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const cfg = getAdminSettings();
  return res.json({
    linkedDestinations: listLinkedDestinations(user.id),
    transfers: listCryptoTransfers(user.id),
    depositIntents: listDepositIntents(user.id),
    claimableBalances: getClaimableBalances(user.id),
    lockedBalances: getLockedBalances(user.id),
    balanceBreakdown: getUserBalanceBreakdown(user.id),
    feePolicy: {
      inAppFeeRate: cfg.cryptoSellerFeeRate,
      externalTransferFeeRate: cfg.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE,
      depositFeeRate: 0,
      networkFeePolicies: EXTERNAL_NETWORK_FEE_POLICIES,
    },
    depositNetworks: getConfiguredDepositNetworks(false),
  });
});

const LinkDestinationSchema = z.object({
  appId: z.enum(CRYPTO_APPS),
  label: z.string().min(2).max(80),
  network: z.enum(CRYPTO_NETWORKS),
  asset: z.enum(CRYPTO_ASSETS),
  rawScannedOrPasted: z.string().min(10).max(500),
  memoTag: z.string().max(120).optional(),
  verificationMethod: z.enum(['WEB3_SIGNATURE', 'QR_SCAN', 'CLIPBOARD_VERIFIED']),
  signature: z.string().optional(),
  challengeMessage: z.string().optional(),
});

apiRouter.post(
  '/transfers/linked-destinations',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = LinkDestinationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid external crypto destination details.' });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const { appId, label, network, asset, rawScannedOrPasted, memoTag, verificationMethod } =
      parsed.data;

    if (!isAssetCompatibleWithNetwork(asset, network)) {
      return res.status(400).json({
        error: `${asset} cannot be routed over the ${network} network. Choose a compatible network to prevent permanent loss.`,
      });
    }

    const mistake = detectWalletPasteMistake(rawScannedOrPasted);
    if (mistake) {
      return res.status(400).json({ error: mistake.message });
    }

    const extracted = extractCryptoPayloadFromScanOrPaste(rawScannedOrPasted);
    if (!extracted) {
      return res.status(400).json({
        error: 'Could not extract a valid crypto receiver address from the scanned QR code or pasted payload.',
      });
    }
    if (
      extracted.detectedNetwork &&
      extracted.detectedNetwork !== network &&
      !(
        CRYPTO_NETWORK_CATALOG.find((n) => n.id === extracted.detectedNetwork)?.isEvm &&
        CRYPTO_NETWORK_CATALOG.find((n) => n.id === network)?.isEvm
      )
    ) {
      return res.status(400).json({
        error: `This address looks like ${extracted.detectedNetwork.replace('_', ' ')}, not ${network.replace('_', ' ')}. Choose the matching network to avoid losing funds.`,
      });
    }
    const validation = validateAndNormalizeCryptoAddress(extracted.address, network);
    if (!validation.valid || !validation.normalizedAddress) {
      return res.status(400).json({
        error:
          validation.reason ||
          `Address failed ${network} format and cryptographic checksum verification.`,
      });
    }

    const normalizedAddress = validation.normalizedAddress;
    const isEvmNetwork = Boolean(CRYPTO_NETWORK_CATALOG.find((n) => n.id === network)?.isEvm);

    if (verificationMethod === 'WEB3_SIGNATURE') {
      if (!isEvmNetwork || !parsed.data.signature || !parsed.data.challengeMessage) {
        return res.status(400).json({
          error: 'Web3 wallet cryptographic signature and challenge message are required.',
        });
      }
      const lowerChallenge = parsed.data.challengeMessage.toLowerCase();
      if (
        !parsed.data.challengeMessage.includes(actor.id) ||
        !lowerChallenge.includes(normalizedAddress.toLowerCase())
      ) {
        return res.status(400).json({
          error: 'Signature challenge message does not match your account and wallet address.',
        });
      }
      const isoMatch = parsed.data.challengeMessage.match(
        /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/
      );
      if (isoMatch) {
        const tsMs = Date.parse(isoMatch[0]);
        if (
          !Number.isFinite(tsMs) ||
          Date.now() - tsMs > 15 * 60 * 1000 ||
          tsMs - Date.now() > 5 * 60 * 1000
        ) {
          return res.status(400).json({
            error: 'Signature challenge expired. Please request a fresh wallet signature and try again.',
          });
        }
      }
      try {
        const sigValid = await verifyMessage({
          address: getAddress(normalizedAddress),
          message: parsed.data.challengeMessage,
          signature: parsed.data.signature as `0x${string}`,
        });
        if (!sigValid) {
          return res.status(401).json({
            error: 'Cryptographic wallet ownership signature failed verification.',
          });
        }
      } catch {
        return res.status(401).json({ error: 'Unable to verify Web3 wallet signature.' });
      }
    }

    if (isConfiguredPlatformDepositAddress(normalizedAddress, network)) {
      return res.status(400).json({
        error:
          'This is the platform treasury deposit address and cannot be saved as your personal withdrawal wallet. Link your own wallet/exchange receive address instead.',
      });
    }

    const globalOwner = findGlobalAddressOwner(normalizedAddress, network);
    if (globalOwner && globalOwner.ownerUserId !== actor.id) {
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'CROSS_USER_ADDRESS_COLLISION_BLOCKED',
        ipAddress: getRequestIp(req),
        userId: actor.id,
        deviceFingerprintHash: getDeviceFingerprintHash(req),
        path: req.originalUrl,
        details: `Blocked attempt by ${actor.fullName} to link an external address already owned by ${globalOwner.ownerName}.`,
        actionTaken: 'BLOCKED',
      });
      return res.status(409).json({
        error:
          'Security lock: This crypto address is already registered to another Ethio-Escrow account. You cannot send external withdrawals to someone else’s linked address.',
      });
    }

    const safeMemo = (memoTag?.trim() || extracted.memoTag || '')
      .replace(/[\r\n\t\x00-\x1f]/g, '')
      .trim()
      .slice(0, 120);

    const record: LinkedCryptoDestinationRecord = {
      id: 'dst_' + crypto.randomUUID().slice(0, 10),
      userId: actor.id,
      appId,
      appName: getCryptoAppName(appId),
      label: label.trim(),
      network,
      asset,
      address: normalizedAddress,
      maskedAddress: maskCryptoAddress(normalizedAddress),
      memoTag: safeMemo || undefined,
      verificationMethod,
      createdAt: new Date().toISOString(),
    };

    try {
      const linkedDestinations = await addLinkedDestination(record);
      return res.status(201).json({ destination: record, linkedDestinations });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_LINKED_SELF') {
        return res.status(409).json({
          error: `This ${asset} (${network}) address is already saved in your verified address book.`,
        });
      }
      return res.status(500).json({ error: 'Unable to link crypto destination.' });
    }
  }
);

apiRouter.delete(
  '/transfers/linked-destinations/:id',
  requireAuth,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    try {
      const linkedDestinations = await removeLinkedDestination(req.user!.userId, req.params.id);
      return res.json({ linkedDestinations });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        return res.status(404).json({ error: 'Linked destination not found.' });
      }
      return res.status(500).json({ error: 'Unable to remove linked destination.' });
    }
  }
);

const SendCryptoTransferSchema = z.discriminatedUnion('routeType', [
  z.object({
    routeType: z.literal('EXTERNAL_APP'),
    linkedDestinationId: z.string().min(4).max(80).optional(),
    directAddress: z.string().min(10).max(300).optional(),
    network: z.enum(CRYPTO_NETWORKS).optional(),
    appId: z.enum(CRYPTO_APPS).optional(),
    memoTag: z.string().max(120).optional(),
    label: z.string().max(80).optional(),
    saveAddress: z.boolean().optional(),
    currency: z.enum(CRYPTO_ASSETS),
    amount: z.number().finite().positive(),
    confirmReceiverOwnership: z.literal(true),
    securityPin: z.string().regex(/^\d{6}$/).optional(),
  }),
  z.object({
    routeType: z.literal('INTERNAL_USER'),
    recipientUserId: z.string().min(3).max(80),
    currency: z.enum(CURRENCIES),
    amount: z.number().finite().positive(),
    securityPin: z.string().regex(/^\d{6}$/).optional(),
  }),
]);

apiRouter.post(
  '/transfers/send',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = SendCryptoTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error:
          'Please check the amount, pick your network, paste a valid wallet address, and tick the confirmation box.',
      });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const wdCooldownMs = actor.withdrawCooldownUntil ? Date.parse(actor.withdrawCooldownUntil) : 0;
    if (Number.isFinite(wdCooldownMs) && wdCooldownMs > Date.now()) {
      const hrsLeft = Math.ceil((wdCooldownMs - Date.now()) / 3600000);
      return res.status(403).json({
        error: `Transfers are paused for ${hrsLeft} more hour(s) for your safety (${actor.withdrawCooldownReason || 'recent security change'}).`,
        withdrawCooldownUntil: actor.withdrawCooldownUntil,
      });
    }

    if (actor.totpEnabled && actor.totpPinHash) {
      if (!verifyUserPin(actor, parsed.data.securityPin)) {
        return res.status(403).json({ error: 'Valid 6-digit security PIN required to authorize transfer.' });
      }
    }

    const cfg = getAdminSettings();

    try {
      if (parsed.data.routeType === 'INTERNAL_USER') {
        const recipient = findUserById(parsed.data.recipientUserId);
        if (!recipient) {
          return res.status(404).json({ error: 'Recipient Ethio-Escrow user not found.' });
        }
        if (recipient.id === actor.id) {
          return res.status(400).json({ error: 'Cannot transfer funds to yourself.' });
        }
        if (recipient.isBanned || recipient.isFrozen) {
          return res.status(403).json({ error: 'Recipient account is currently restricted.' });
        }

        const feeRate = cfg.cryptoSellerFeeRate; // default 1.0%
        const { transfer } = await executeInternalCryptoTransfer({
          fromUser: actor,
          recipientUser: recipient,
          currency: parsed.data.currency,
          amount: parsed.data.amount,
          feeRate,
        });

        recordUserActivity(
          actor,
          'TRANSFER_INTERNAL',
          `Sent ${parsed.data.amount} ${parsed.data.currency} in-app to ${resolvePublicDisplayName(recipient)}`,
          getRequestIp(req)
        );
        await updateUser(actor);

        return res.status(201).json({
          transfer,
          transfers: listCryptoTransfers(actor.id),
          claimableBalances: getClaimableBalances(actor.id),
        });
      }

      const extData = parsed.data;
      let dest: LinkedCryptoDestinationRecord | undefined;
      let savedDestinations: LinkedCryptoDestinationRecord[] | undefined;

      if (extData.linkedDestinationId) {
        dest = listLinkedDestinations(actor.id).find(
          (d) => d.id === extData.linkedDestinationId
        );
        if (!dest) {
          return res.status(404).json({
            error: 'That saved wallet address was not found. Paste your wallet address directly or pick another saved one.',
          });
        }
        if (dest.asset !== extData.currency) {
          return res.status(400).json({
            error: `That saved address is for ${dest.asset}, not ${extData.currency}. Please match the coin and address.`,
          });
        }
      } else if (extData.directAddress) {
        if (!extData.network) {
          return res.status(400).json({
            error: 'Please choose the network for your wallet address first.',
          });
        }
        if (!isAssetCompatibleWithNetwork(extData.currency, extData.network)) {
          return res.status(400).json({
            error: `${extData.currency} cannot be sent on ${extData.network.replace(/_/g, ' ')}. Pick a matching network.`,
          });
        }
        const mistake = detectWalletPasteMistake(extData.directAddress);
        if (mistake) {
          return res.status(400).json({ error: mistake.message });
        }
        const extracted = extractCryptoPayloadFromScanOrPaste(extData.directAddress);
        const targetAddressRaw = extracted?.address || extData.directAddress.trim();
        const check = validateAndNormalizeCryptoAddress(targetAddressRaw, extData.network);
        if (!check.valid || !check.normalizedAddress) {
          return res.status(400).json({
            error:
              check.reason ||
              `That does not look like a valid ${extData.network.replace(/_/g, ' ')} wallet address. Double-check every character.`,
          });
        }
        const normalizedAddress = check.normalizedAddress;
        if (isConfiguredPlatformDepositAddress(normalizedAddress, extData.network)) {
          return res.status(400).json({
            error:
              'That is the app deposit address, not your personal wallet. Paste your own wallet or exchange address.',
          });
        }
        const globalOwner = findGlobalAddressOwner(normalizedAddress, extData.network);
        if (globalOwner && globalOwner.ownerUserId !== actor.id) {
          await recordSecurityEvent({
            severity: 'HIGH',
            type: 'CROSS_USER_ADDRESS_COLLISION_BLOCKED',
            ipAddress: getRequestIp(req),
            userId: actor.id,
            deviceFingerprintHash: getDeviceFingerprintHash(req),
            path: req.originalUrl,
            details: `Blocked direct withdrawal by ${actor.fullName} to an address linked to ${globalOwner.ownerName}.`,
            actionTaken: 'BLOCKED',
          });
          return res.status(409).json({
            error:
              'That wallet address belongs to another account. Use In-App Send instead or paste your own wallet address.',
          });
        }
        const safeMemo = (extData.memoTag?.trim() || extracted?.memoTag || '')
          .replace(/[\r\n\t\x00-\x1f]/g, '')
          .trim()
          .slice(0, 120);
        const appId = extData.appId || 'OTHER_CRYPTO_APP';
        const appName = getCryptoAppName(appId);
        const createdDest: LinkedCryptoDestinationRecord = {
          id: 'dir_' + crypto.randomUUID().slice(0, 10),
          userId: actor.id,
          appId,
          appName,
          label: (extData.label?.trim() || `${appName} ${extData.currency}`).slice(0, 80),
          network: extData.network,
          asset: extData.currency,
          address: normalizedAddress,
          maskedAddress: maskCryptoAddress(normalizedAddress),
          memoTag: safeMemo || undefined,
          verificationMethod: 'CLIPBOARD_VERIFIED',
          createdAt: new Date().toISOString(),
        };
        dest = createdDest;

        if (extData.saveAddress) {
          try {
            savedDestinations = await addLinkedDestination({
              ...createdDest,
              id: 'dst_' + crypto.randomUUID().slice(0, 10),
            });
          } catch (saveErr) {
            if (!(saveErr instanceof Error && saveErr.message === 'ALREADY_LINKED_SELF')) {
              // Non-fatal: still proceed with the validated withdrawal
            }
          }
        }
      } else {
        return res.status(400).json({
          error: 'Paste or type your wallet address, or choose one of your saved addresses.',
        });
      }

      if (!dest) {
        return res.status(400).json({
          error: 'Paste or type your wallet address, or choose one of your saved addresses.',
        });
      }
      const finalDest = dest;
      const recheck = validateAndNormalizeCryptoAddress(finalDest.address, finalDest.network);
      if (!recheck.valid) {
        return res.status(400).json({
          error: recheck.reason || 'That wallet address failed our safety check. Please check it again.',
        });
      }
      if (isConfiguredPlatformDepositAddress(finalDest.address, finalDest.network)) {
        return res.status(400).json({
          error: 'Cannot withdraw to the app deposit address. Paste your own personal wallet address.',
        });
      }
      const owner = findGlobalAddressOwner(finalDest.address, finalDest.network);
      if (owner && owner.ownerUserId !== actor.id) {
        return res.status(409).json({
          error: 'That wallet address belongs to another user account and is blocked.',
        });
      }

      const feeRate = cfg.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE; // default 6.0% external send-out fee + gas buffer
      const quote = calculateExternalWithdrawalQuote({
        currency: extData.currency,
        network: finalDest.network,
        grossAmount: extData.amount,
        feeRate,
      });
      if (!quote.valid) {
        return res.status(400).json({ error: quote.errorMessage || 'Amount is too small for this network fee.' });
      }
      const { transfer, withdrawal } = await executeExternalCryptoTransfer({
        user: actor,
        destination: finalDest,
        amount: extData.amount,
        feeRate,
      });

      recordUserActivity(
        actor,
        'TRANSFER_EXTERNAL',
        `Withdrew ${extData.amount} ${extData.currency} to ${finalDest.appName} (${finalDest.maskedAddress})`,
        getRequestIp(req)
      );
      await updateUser(actor);
      notifyUserTelegram(
        actor.id,
        `Ethio-Escrow Alert: Withdrawal of ${extData.amount} ${extData.currency} (${withdrawal.netAmount} received after ${withdrawal.feeAmount} total fee incl. ${withdrawal.networkFeeAmount ?? 0} gas) to ${finalDest.appName} (${finalDest.maskedAddress}) submitted. It may take up to 48 hours for safety review and payout.`
      );
      notifyAdminTelegram(
        `PENDING EXTERNAL PAYOUT (${withdrawal.id}): ${actor.fullName} withdrew ${withdrawal.netAmount} ${extData.currency} net (${withdrawal.grossAmount} gross; service ${withdrawal.serviceFeeAmount ?? 0} + gas ${withdrawal.networkFeeAmount ?? 0}) to ${finalDest.appName} (${finalDest.network}) ${finalDest.address}${finalDest.memoTag ? ` Memo: ${finalDest.memoTag}` : ''}. Open Admin → Mark Paid after broadcasting.`
      );

      return res.status(201).json({
        transfer,
        withdrawal,
        transfers: listCryptoTransfers(actor.id),
        linkedDestinations: savedDestinations || listLinkedDestinations(actor.id),
        claimableBalances: getClaimableBalances(actor.id),
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_BALANCE') {
        return res.status(400).json({ error: 'You do not have enough available balance for this amount.' });
      }
      if (code === 'BELOW_MINIMUM' || code === 'AMOUNT_TOO_SMALL') {
        return res.status(400).json({ error: 'Amount is too small after the app fee and network gas fee.' });
      }
      if (code === 'STATE_CONFLICT') {
        return res.status(409).json({ error: 'Your balance updated at the same moment. Please try again.' });
      }
      if (code === 'DATABASE_WRITE_FAILED') {
        return res.status(503).json({ error: 'Temporary database issue. Nothing was deducted — please try again.' });
      }
      return res.status(500).json({ error: 'Unable to send your withdrawal right now. Please try again.' });
    }
  }
);

const CreateDepositIntentSchema = z.object({
  sourceAppId: z.enum(CRYPTO_APPS),
  network: z.enum(CRYPTO_NETWORKS),
  currency: z.enum(CRYPTO_ASSETS),
  expectedAmount: z.number().finite().positive().optional(),
});

function buildDepositQrPayload(
  network: CryptoTransferNetwork,
  depositAddress: string,
  memo: string,
  expectedAmount?: number
): string {
  // Exchange QR scanners (Binance, Bybit, OKX, KuCoin, MEXC, Bitget) expect the plain raw address
  // for TRON and EVM chains; URI prefixes like "ethereum:" or "tron:" often fail to scan.
  if (network === 'BITCOIN') {
    return expectedAmount ? `bitcoin:${depositAddress}?amount=${expectedAmount}` : `bitcoin:${depositAddress}`;
  }
  if (network === 'SOLANA') {
    return expectedAmount ? `solana:${depositAddress}?amount=${expectedAmount}` : `solana:${depositAddress}`;
  }
  if (network === 'TON') {
    return `ton://transfer/${depositAddress}?text=${encodeURIComponent(memo)}`;
  }
  return depositAddress;
}

apiRouter.post(
  '/transfers/deposit-intent',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = CreateDepositIntentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid deposit intent parameters.' });
    }
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const { sourceAppId, network, currency, expectedAmount } = parsed.data;
    if (!isAssetCompatibleWithNetwork(currency, network)) {
      return res.status(400).json({
        error: `${currency} is not supported on ${network}. Choose a matching network before depositing.`,
      });
    }

    const depositAddress = getPlatformDepositAddress(network);
    if (!depositAddress) {
      return res.status(503).json({
        error: `Deposits on ${network} are temporarily paused because no real treasury wallet is configured for this network yet. Do NOT send funds.`,
      });
    }
    const netMeta = getConfiguredDepositNetworks(false).find((n) => n.network === network);
    if (!netMeta?.autoVerifySupported) {
      return res.status(503).json({
        error: `Deposits on ${network} are paused until automated blockchain verification is enabled for this network. Use TRON (TRC-20), Polygon, BSC, Arbitrum, Base, or Ethereum.`,
      });
    }
    const verifiableAssets = getSupportedDepositAssets(network);
    if (!verifiableAssets.includes(currency)) {
      return res.status(400).json({
        error: `${currency} is not supported for automated deposit verification on ${network}. Supported assets: ${verifiableAssets.join(', ')}.`,
      });
    }
    const allIntents = listDepositIntents(actor.id);
    const activePending = allIntents.filter(
      (i) => i.status === 'AWAITING_TX' && (!i.expiresAt || Date.parse(i.expiresAt) > Date.now())
    );
    // Double-tap / repeat-click protection: reuse an existing fresh matching deposit instruction
    const reusable = activePending.find(
      (i) =>
        i.sourceAppId === sourceAppId &&
        i.network === network &&
        i.currency === currency &&
        i.depositAddress === depositAddress &&
        (i.expectedAmount ?? null) === (expectedAmount ?? null)
    );
    if (reusable) {
      return res.status(200).json({ intent: reusable, depositIntents: allIntents, reused: true });
    }
    if (activePending.length >= 10) {
      return res.status(429).json({
        error: 'You already have 10 open deposit instructions waiting. Tap Open on one of them below, or wait for old ones to expire.',
      });
    }
    const depositMemo = 'EE-DEP-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const nowMs = Date.now();
    const intent: DepositIntentRecord = {
      id: 'DEP-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      userId: actor.id,
      sourceAppId,
      sourceAppName: getCryptoAppName(sourceAppId),
      network,
      currency,
      depositAddress,
      depositMemo,
      qrPayload: buildDepositQrPayload(network, depositAddress, depositMemo, expectedAmount),
      expectedAmount,
      status: 'AWAITING_TX',
      expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
    };
    const depositIntents = await createDepositIntent(intent);
    return res.status(201).json({ intent, depositIntents });
  }
);

const ConfirmDepositIntentSchema = z.object({
  intentId: z.string().min(4).max(80),
  txHash: z.string().min(8).max(240),
  amount: z.number().finite().positive().optional(),
  verificationMethod: z.enum(['EXCHANGE_WITHDRAWAL_RECEIPT', 'ONCHAIN_TX']).default('ONCHAIN_TX'),
});

apiRouter.post(
  '/transfers/deposit-confirm',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = ConfirmDepositIntentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please paste your full transaction ID from your wallet or exchange.' });
    }
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const { intentId, txHash, amount, verificationMethod } = parsed.data;
    const intent = findDepositIntent(actor.id, intentId);
    if (!intent) {
      return res.status(404).json({ error: 'That deposit screen could not be found. Please start a fresh deposit.' });
    }
    if (intent.status === 'CREDITED') {
      return res.status(409).json({ error: 'Good news — this deposit was already added to your balance!' });
    }
    const expiresMs = intent.expiresAt ? Date.parse(intent.expiresAt) : NaN;
    if (intent.status === 'EXPIRED' || (Number.isFinite(expiresMs) && expiresMs < Date.now())) {
      return res.status(400).json({
        error: 'This deposit address expired (over 24 hours old). Please make a new one before sending money. If you already sent money, message support with your transaction ID and we will help you.',
      });
    }

    // Fail closed: confirm the platform still has a REAL configured wallet for this intent's network
    const liveDepositAddress = getPlatformDepositAddress(intent.network);
    if (!liveDepositAddress || liveDepositAddress !== intent.depositAddress) {
      return res.status(503).json({
        error: 'This deposit address is paused right now. Please pick a live network before sending any money.',
      });
    }

    // Block unverified self-crediting via internal exchange withdrawal IDs
    if (verificationMethod === 'EXCHANGE_WITHDRAWAL_RECEIPT') {
      return res.status(400).json({
        error: 'Order numbers cannot add money automatically. Please paste your real transaction ID from your withdrawal details.',
      });
    }

    const rawExtracted = extractTxHashFromInput(txHash);
    const isEvmIntent =
      intent.network === 'POLYGON' ||
      intent.network === 'ARBITRUM' ||
      intent.network === 'BASE' ||
      intent.network === 'BSC' ||
      intent.network === 'ETHEREUM';
    // Forgiving normalization: add missing "0x" for EVM 64-hex hashes, strip extra "0x" for TRON 64-hex hashes
    const cleanTx =
      isEvmIntent && /^[a-fA-F0-9]{64}$/.test(rawExtracted)
        ? `0x${rawExtracted}`
        : intent.network === 'TRON_TRC20' && /^0x[a-fA-F0-9]{64}$/i.test(rawExtracted)
        ? rawExtracted.slice(2)
        : rawExtracted;

    if (isDepositTxHashUsedGlobally(cleanTx)) {
      return res.status(409).json({ error: 'This transaction ID has already been used and added before.' });
    }

    const createdMs = Date.parse(intent.createdAt);
    const minTimestampMs = Number.isFinite(createdMs) ? createdMs : undefined;

    let verifiedAmount = 0;
    let verifiedTxHash = cleanTx;
    let explorerTxUrl = '';

    try {
      if (intent.network === 'TRON_TRC20') {
        const resTron = await verifyTronTrc20DepositTx({
          txHash: cleanTx,
          expectedCurrency: intent.currency,
          expectedRecipient: liveDepositAddress,
          minTimestampMs,
        });
        verifiedAmount = resTron.verifiedAmount;
        verifiedTxHash = resTron.txHash;
        explorerTxUrl = resTron.explorerTxUrl;
      } else if (isEvmIntent) {
        if (!/^0x[a-fA-F0-9]{64}$/.test(cleanTx)) {
          return res.status(400).json({
            error: `That does not look like a complete transaction ID for ${intent.network.replace(/_/g, ' ')}. Open your wallet's History, tap the payment you sent, and copy the long transaction ID (or link).`,
          });
        }
        const resEvm = await verifyEvmDepositTx({
          network: intent.network,
          txHash: cleanTx as `0x${string}`,
          expectedCurrency: intent.currency,
          expectedRecipient: liveDepositAddress,
          minTimestampMs,
        });
        verifiedAmount = resEvm.verifiedAmount;
        verifiedTxHash = resEvm.txHash;
        explorerTxUrl = resEvm.explorerTxUrl;
      } else {
        return res.status(503).json({
          error: `Automatic payment checking is not turned on for ${intent.network.replace(/_/g, ' ')} yet. Please pick a live network.`,
        });
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INVALID_TRON_TX_HASH') {
        return res.status(400).json({
          error: 'That does not look like a complete TRON transaction ID. Open your wallet History, tap the payment you sent, and copy the long transaction ID (or Tronscan link).',
        });
      }
      if (code === 'TX_TOO_OLD') {
        return res.status(400).json({
          error: 'That payment happened before you opened this deposit screen. Please make a fresh deposit address first, then send your payment.',
        });
      }
      if (code === 'TX_INDEXING') {
        return res.status(409).json({
          error: 'We see your payment on TRON! It just needs 20–30 more seconds to finish syncing. Wait a moment and tap Check My Payment again.',
        });
      }
      if (code === 'TX_NOT_FOUND' || code === 'RECIPIENT_MISMATCH') {
        if (isEvmIntent && /^0x[a-fA-F0-9]{64}$/.test(cleanTx)) {
          const otherChain = await findDepositOnOtherConfiguredEvmChain({
            selectedNetwork: intent.network,
            txHash: cleanTx as `0x${string}`,
            expectedCurrency: intent.currency,
          }).catch(() => null);
          if (otherChain) {
            return res.status(400).json({
              error: `Don't worry — we found your ${intent.currency} payment on ${otherChain.label} instead of ${intent.network.replace(/_/g, ' ')}. Please DO NOT send again. Message support with your transaction ID (${cleanTx}) and we will add it for you.`,
              detectedNetwork: otherChain.network,
              explorerTxUrl: otherChain.explorerTxUrl,
            });
          }
        }
        if (code === 'TX_NOT_FOUND') {
          return res.status(404).json({
            error: 'Your payment is not showing up yet — this is normal right after sending. Wait 1–2 minutes and tap Check My Payment again.',
          });
        }
        return res.status(400).json({
          error: `We checked that transaction ID, and it did not send ${intent.currency} on ${intent.network.replace(/_/g, ' ')} to the deposit address shown above. Double-check you copied the right payment.`,
        });
      }
      if (code === 'TX_REVERTED') {
        return res.status(400).json({
          error: 'That payment failed inside your wallet app and never left. Nothing was charged from us — please check your wallet and try sending again.',
        });
      }
      if (code === 'UNSUPPORTED_TOKEN') {
        return res.status(400).json({
          error: `${intent.currency} cannot be checked automatically on ${intent.network.replace(/_/g, ' ')}. Please pick one of the supported coins.`,
        });
      }
      return res.status(502).json({
        error: 'The network checker is briefly busy. Your money is safe — wait a few seconds and tap Check My Payment again.',
      });
    }

    if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0) {
      return res.status(400).json({ error: 'We checked that payment, and the amount received was 0.' });
    }
    if (amount !== undefined && amount > verifiedAmount + 0.01) {
      return res.status(400).json({
        error: `The amount you typed (${amount} ${intent.currency}) is higher than what arrived (${verifiedAmount} ${intent.currency}). You can leave the amount box empty and we will read the exact amount automatically.`,
      });
    }

    try {
      // ALWAYS credit the exact REAL on-chain verifiedAmount — never trust user-typed amounts
      const { intent: updatedIntent, transfer } = await completeDepositIntent({
        user: actor,
        intentId,
        txHash: verifiedTxHash,
        creditedAmount: verifiedAmount,
      });
      notifyUserTelegram(
        actor.id,
        `Ethio-Escrow Deposit Verified: +${verifiedAmount} ${intent.currency} on ${intent.network} added to your balance (0% fee).\nLink: ${explorerTxUrl || verifiedTxHash}`
      );
      notifyAdminTelegram(
        `VERIFIED DEPOSIT (${intent.id}): ${actor.fullName} deposited +${verifiedAmount} ${intent.currency} on ${intent.network}.\nTX: ${explorerTxUrl || verifiedTxHash}`
      );
      return res.json({
        intent: updatedIntent,
        transfer,
        verifiedAmount,
        explorerTxUrl,
        depositIntents: listDepositIntents(actor.id),
        transfers: listCryptoTransfers(actor.id),
        claimableBalances: getClaimableBalances(actor.id),
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'DUPLICATE_TX_HASH') {
        return res.status(409).json({ error: 'This transaction ID has already been used.' });
      }
      if (code === 'ALREADY_CREDITED') {
        return res.status(409).json({ error: 'Good news — this deposit was already added to your balance!' });
      }
      if (code === 'STATE_CONFLICT') {
        return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh to check your balance before trying again.' });
      }
      if (code === 'DATABASE_WRITE_FAILED') {
        return res.status(503).json({ error: 'Our server is briefly busy. Your money was NOT lost — tap Check My Payment again in a few seconds.' });
      }
      return res.status(500).json({ error: 'We could not finish adding your deposit right now. Please try again in a moment.' });
    }
  }
);

apiRouter.post('/webhooks/fiat-callback', (req, res) => {
  const sig = req.headers['x-ethio-signature'];
  if (typeof sig !== 'string' || !sig) {
    return res.status(401).json({ error: 'Missing X-Ethio-Signature header.' });
  }
  const rawBody = JSON.stringify(req.body || {});
  if (!verifyWebhookHmac(rawBody, sig)) {
    return res.status(401).json({ error: 'Invalid webhook HMAC signature.' });
  }
  return res.json({ verified: true });
});

const MessageSchema = z.object({
  body: z.string().min(1).max(600),
});

apiRouter.post(
  '/escrows/:id/messages',
  requireAuth,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    const parsed = MessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Message must be 1 to 600 characters.' });
    }
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found' });

    try {
      const updated = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        const isParty = current.buyerId === actor.id || current.sellerId === actor.id;
        const isArbOnDispute = actor.role === 'ARBITRATOR' && current.status === 'DISPUTED';
        if (!isParty && !isArbOnDispute) throw new Error('FORBIDDEN');

        if ((current.messages || []).length >= 500) {
          throw new Error('MESSAGE_LIMIT');
        }
        const scamWarning = detectScamChatWarning(parsed.data.body) || undefined;
        const msg = {
          id: 'msg-' + crypto.randomUUID().slice(0, 8),
          escrowId: current.id,
          senderId: actor.id,
          senderName:
            current.nicheCategory === 'P2P_CRYPTO_EXCHANGE'
              ? actor.fullName
              : resolvePublicDisplayName(actor),
          senderRole: actor.role,
          body: parsed.data.body.trim(),
          scamWarning,
          createdAt: new Date().toISOString(),
        };
        current.messages = [...(current.messages || []), msg];
        current.updatedAt = msg.createdAt;
        await saveEscrow(current);
        return current;
      });
      const scamWarning = detectScamChatWarning(parsed.data.body);
      return res.status(201).json({ escrow: attachParticipantWallets(updated), scamWarning });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
      if (code === 'FORBIDDEN') return res.status(403).json({ error: 'Not authorized to message in this escrow.' });
      if (code === 'MESSAGE_LIMIT') return res.status(429).json({ error: 'Message limit reached for this deal. Contact Support if needed.' });
      return res.status(500).json({ error: 'Unable to send message.' });
    }
  }
);

const EvidenceSchema = z.object({
  reference: z.string().min(3).max(160),
  statement: z.string().min(8).max(600),
});

apiRouter.post(
  '/escrows/:id/evidence',
  requireAuth,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = EvidenceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid evidence reference and statement (min 8 chars).' });
    }
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found' });

    try {
      const updated = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId !== actor.id && current.sellerId !== actor.id) throw new Error('FORBIDDEN');
        if (current.status !== 'DISPUTED' || !current.dispute) throw new Error('INVALID_STATE');
        if ((current.dispute.evidenceItems || []).length >= 50) {
          throw new Error('EVIDENCE_LIMIT');
        }

        const now = new Date().toISOString();
        const item = {
          id: 'evd-' + crypto.randomUUID().slice(0, 8),
          submittedById: actor.id,
          submittedByName:
            current.nicheCategory === 'P2P_CRYPTO_EXCHANGE'
              ? actor.fullName
              : resolvePublicDisplayName(actor),
          reference: parsed.data.reference.trim(),
          statement: parsed.data.statement.trim(),
          createdAt: now,
        };
        current.dispute.evidenceItems = [...(current.dispute.evidenceItems || []), item];
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: actor.id,
          actorName: actor.fullName,
          action: 'DISPUTE_EVIDENCE_SUBMITTED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: { reference: item.reference },
          createdAt: now,
        });
        await saveEscrow(current);
        return current;
      });
      return res.status(201).json({ escrow: attachParticipantWallets(updated) });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
      if (code === 'FORBIDDEN') return res.status(403).json({ error: 'Only parties can submit evidence.' });
      if (code === 'INVALID_STATE') return res.status(409).json({ error: 'Evidence can only be added while DISPUTED.' });
      if (code === 'EVIDENCE_LIMIT') return res.status(429).json({ error: 'Evidence limit reached for this dispute (max 50 items).' });
      return res.status(500).json({ error: 'Failed to attach dispute evidence.' });
    }
  }
);

const RateSchema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().max(240).optional(),
});

apiRouter.post(
  '/escrows/:id/rate',
  requireAuth,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    const parsed = RateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
    }
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found' });

    try {
      const updated = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId !== actor.id && current.sellerId !== actor.id) throw new Error('FORBIDDEN');
        if (current.status !== 'COMPLETED') throw new Error('INVALID_STATE');
        if ((current.ratings || []).some((r) => r.fromUserId === actor.id)) {
          throw new Error('ALREADY_RATED');
        }

        const targetUserId = actor.id === current.buyerId ? current.sellerId : current.buyerId;
        const targetUser = findUserById(targetUserId);
        if (areLikelySamePerson(actor, targetUser)) {
          throw new Error('SELF_RATING_BLOCKED');
        }
        const now = new Date().toISOString();
        current.ratings = [
          ...(current.ratings || []),
          {
            fromUserId: actor.id,
            toUserId: targetUserId,
            score: parsed.data.score,
            comment: parsed.data.comment?.trim(),
            createdAt: now,
          },
        ];
        current.updatedAt = now;
        await applyUserRating(targetUserId, parsed.data.score);
        await saveEscrow(current);
        return current;
      });
      return res.status(201).json({ escrow: attachParticipantWallets(updated) });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
      if (code === 'FORBIDDEN') return res.status(403).json({ error: 'Not a party to this escrow.' });
      if (code === 'INVALID_STATE') return res.status(409).json({ error: 'Ratings are enabled only after COMPLETED.' });
      if (code === 'ALREADY_RATED') return res.status(409).json({ error: 'You have already rated this trade.' });
      if (code === 'SELF_RATING_BLOCKED') return res.status(403).json({ error: 'Ratings between linked accounts are blocked to keep reviews fair.' });
      return res.status(500).json({ error: 'Unable to submit rating.' });
    }
  }
);

// ---------------- Direct Ethiopian Receipt & SMS Auto-Verifier + EVM Verification ----------------

apiRouter.get('/payments/config', (_req, res) => {
  res.json(getPublicPaymentCapabilities());
});

const VerifyWalletSchema = z.object({
  walletAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  message: z.string().min(20).max(500),
  signature: z.string().regex(/^0x[a-fA-F0-9]+$/),
});

apiRouter.post(
  '/auth/verify-wallet',
  requireAuth,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    const parsed = VerifyWalletSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid wallet signature payload.' });
    }
    const user = findUserById(req.user!.userId);
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (user.isBanned) return res.status(403).json({ error: 'Account is suspended.' });

    const evmCheck = validateAndNormalizeCryptoAddress(parsed.data.walletAddress, 'ETHEREUM');
    if (!evmCheck.valid || !evmCheck.normalizedAddress) {
      return res.status(400).json({ error: evmCheck.reason || 'Invalid wallet address.' });
    }
    const checksummed = evmCheck.normalizedAddress;
    if (!parsed.data.message.includes(user.id) || !parsed.data.message.toLowerCase().includes(checksummed.toLowerCase())) {
      return res.status(400).json({ error: 'Wallet challenge message does not match your account.' });
    }
    const tsMatch = parsed.data.message.match(/Timestamp:\s*([^\n\r]+)/);
    if (tsMatch) {
      const parsedTs = Date.parse(tsMatch[1].trim());
      if (!Number.isFinite(parsedTs) || Date.now() - parsedTs > 15 * 60 * 1000 || parsedTs - Date.now() > 5 * 60 * 1000) {
        return res.status(400).json({ error: 'Wallet verification challenge expired. Please try again.' });
      }
    }

    try {
      const valid = await verifyMessage({
        address: checksummed as `0x${string}`,
        message: parsed.data.message,
        signature: parsed.data.signature as `0x${string}`,
      });
      if (!valid) {
        return res.status(401).json({ error: 'Wallet cryptographic signature check failed.' });
      }
      const conflict = checkOnePersonConflict({
        users: listAllUsers(),
        excludeUserId: user.id,
        walletAddress: checksummed,
      });
      const crossOwner = findGlobalAddressOwner(checksummed, 'ETHEREUM');
      if (conflict || (crossOwner && crossOwner.ownerUserId !== user.id)) {
        await recordSecurityEvent({
          severity: 'HIGH',
          type: 'CROSS_USER_ADDRESS_COLLISION_BLOCKED',
          ipAddress: getRequestIp(req),
          userId: user.id,
          deviceFingerprintHash: getDeviceFingerprintHash(req),
          path: req.originalUrl,
          details: `Blocked attempt by ${user.fullName} to verify a wallet already linked to another account.`,
          actionTaken: 'BLOCKED',
        });
        return res.status(409).json({
          error:
            conflict?.message ||
            'This crypto wallet address is already linked to another Ethio-Escrow account. One person may only have one account.',
          reasonCode: 'DUPLICATE_WALLET',
          onePersonLock: true,
        });
      }
      if (isConfiguredPlatformDepositAddress(checksummed, 'ETHEREUM')) {
        return res.status(400).json({
          error:
            'You cannot bind an Ethio-Escrow platform deposit treasury address as your personal wallet.',
          reasonCode: 'PLATFORM_TREASURY_ADDRESS_FORBIDDEN',
        });
      }
      user.walletAddress = checksummed;
      user.walletVerified = true;
      recordUserActivity(user, 'WALLET_VERIFIED_BROWSER', `Verified wallet ${checksummed.slice(0, 6)}...${checksummed.slice(-4)}`, getRequestIp(req));
      await updateUser(user);
      return res.json({ user: sanitizeUser(user, true) });
    } catch {
      return res.status(400).json({ error: 'Malformed wallet signature.' });
    }
  }
);

// --- Browser Wallet-Connect Bridge (fixes MetaMask ERR_CONNECTION_REFUSED in APK) ---
apiRouter.post('/auth/wallet-link/start', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  if (user.isBanned) return res.status(403).json({ error: 'Account is suspended.' });

  const { ticket, expiresInSeconds } = createWalletLinkTicket(user.id);
  const { origin, isPublicHttps } = resolvePublicServerOrigin(req);
  const connectUrl = origin ? `${origin}/connect-wallet?ticket=${encodeURIComponent(ticket)}` : '';

  return res.json({
    ticket,
    connectUrl,
    isPublicHttps,
    expiresInSeconds,
    deepLinks: connectUrl ? buildWalletDeepLinks(connectUrl) : null,
  });
});

apiRouter.post('/auth/wallet-link/challenge', authRateLimiter, (req: Request, res: Response) => {
  const schema = z.object({
    ticket: z.string().min(20).max(500),
    walletAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid wallet connection link or address.' });
  }
  const payload = verifyWalletLinkTicket(parsed.data.ticket);
  if (!payload || isWalletTicketUsed(payload.nonce)) {
    return res.status(401).json({
      error: 'This wallet link expired or was already used. Return to the app to get a fresh link.',
    });
  }
  const evmCheck = validateAndNormalizeCryptoAddress(parsed.data.walletAddress, 'ETHEREUM');
  if (!evmCheck.valid || !evmCheck.normalizedAddress) {
    return res.status(400).json({ error: evmCheck.reason || 'Invalid wallet address.' });
  }
  const checksummed = evmCheck.normalizedAddress;
  if (isConfiguredPlatformDepositAddress(checksummed, 'ETHEREUM')) {
    return res.status(400).json({
      error: 'That is the platform treasury deposit address and cannot be bound as a personal wallet.',
    });
  }
  const message = buildWalletLinkMessage({
    userId: payload.userId,
    walletAddress: checksummed,
    nonce: payload.nonce,
  });
  return res.json({ message, walletAddress: checksummed });
});

apiRouter.post('/auth/wallet-link/complete', authRateLimiter, async (req: Request, res: Response) => {
  const schema = z.object({
    ticket: z.string().min(20).max(500),
    walletAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
    signature: z.string().regex(/^0x[a-fA-F0-9]+$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid wallet verification payload.' });
  }
  const payload = verifyWalletLinkTicket(parsed.data.ticket);
  if (!payload || isWalletTicketUsed(payload.nonce)) {
    return res.status(401).json({
      error: 'This wallet link expired or was already used. Return to the app to get a fresh link.',
    });
  }

  await syncStateFromRemoteIfStale(true);
  const user = findUserById(payload.userId);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  if (user.isBanned) return res.status(403).json({ error: 'Account is suspended.' });

  const evmCheck = validateAndNormalizeCryptoAddress(parsed.data.walletAddress, 'ETHEREUM');
  if (!evmCheck.valid || !evmCheck.normalizedAddress) {
    return res.status(400).json({ error: evmCheck.reason || 'Invalid wallet address.' });
  }
  const checksummed = evmCheck.normalizedAddress;
  if (isConfiguredPlatformDepositAddress(checksummed, 'ETHEREUM')) {
    return res.status(400).json({
      error: 'That is the platform treasury deposit address and cannot be bound as a personal wallet.',
    });
  }
  const message = buildWalletLinkMessage({
    userId: payload.userId,
    walletAddress: checksummed,
    nonce: payload.nonce,
  });

  try {
    const valid = await verifyMessage({
      address: checksummed as `0x${string}`,
      message,
      signature: parsed.data.signature as `0x${string}`,
    });
    if (!valid) {
      return res.status(401).json({ error: 'Wallet signature check failed. Please try signing again.' });
    }
  } catch {
    return res.status(400).json({ error: 'Malformed wallet signature.' });
  }

  const conflict = checkOnePersonConflict({
    users: listAllUsers(),
    excludeUserId: user.id,
    walletAddress: checksummed,
  });
  const crossOwner = findGlobalAddressOwner(checksummed, 'ETHEREUM');
  if (conflict || (crossOwner && crossOwner.ownerUserId !== user.id)) {
    await recordSecurityEvent({
      severity: 'HIGH',
      type: 'CROSS_USER_ADDRESS_COLLISION_BLOCKED',
      ipAddress: getRequestIp(req),
      userId: user.id,
      deviceFingerprintHash: getDeviceFingerprintHash(req),
      path: req.originalUrl,
      details: `Blocked browser wallet-link attempt by ${user.fullName} on an address already owned by another account.`,
      actionTaken: 'BLOCKED',
    });
    return res.status(409).json({
      error:
        conflict?.message ||
        'This crypto wallet address is already linked to another Ethio-Escrow account. One person may only have one account.',
      reasonCode: 'DUPLICATE_WALLET',
      onePersonLock: true,
    });
  }

  user.walletAddress = checksummed;
  user.walletVerified = true;
  recordUserActivity(user, 'WALLET_VERIFIED_BROWSER', `Verified wallet ${checksummed.slice(0, 6)}...${checksummed.slice(-4)} via browser`, getRequestIp(req));
  await updateUser(user);
  markWalletTicketUsed(payload.nonce, payload.exp);

  return res.json({ verified: true, walletAddress: checksummed });
});

apiRouter.get('/auth/wallet-link/status', requireAuth, async (req: AuthedRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  return res.json({
    walletVerified: Boolean(user.walletVerified),
    walletAddress: user.walletAddress,
    user: sanitizeUser(user, true),
  });
});

const SubmitSmsReceiptSchema = z.object({
  smsOrReference: z.string().min(6).max(1200),
  notes: z.string().max(400).optional(),
});

apiRouter.post(
  '/escrows/:id/submit-sms-receipt',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = SubmitSmsReceiptSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Paste your Telebirr/CBE SMS confirmation or transaction reference (min 6 chars).' });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const urlScan = detectSuspiciousReceiptUrl(parsed.data.smsOrReference);
    if (urlScan.suspicious) {
      return res.status(400).json({
        error:
          urlScan.reason ||
          'Unofficial or lookalike receipt link blocked. Use only official Telebirr or CBE links.',
      });
    }

    const extracted = extractReferenceFromEthiopianSms(parsed.data.smsOrReference);
    if (!extracted.reference) {
      return res.status(400).json({
        error: 'Could not extract a valid Telebirr or CBE transaction ID. Paste the full bank SMS or FT/TX reference code.',
      });
    }

    try {
      const updated = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId !== actor.id) throw new Error('ONLY_BUYER');

        if (isProofReferenceUsedElsewhere(extracted.reference!, current.id)) {
          throw new Error('DUPLICATE_REFERENCE');
        }

        const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
        const expectedEtb = isP2P
          ? Number((current.fiatEquivalentEtb || 0).toFixed(2))
          : Number((current.amount + current.feeAmount).toFixed(2));

        if (extracted.amountEtb !== null && extracted.amountEtb + 0.01 < expectedEtb) {
          throw new Error('AMOUNT_TOO_LOW');
        }

        const railUsed = extracted.detectedRail || current.paymentRail;
        const verificationUrl =
          urlScan.officialUrl ||
          buildReceiptVerificationUrl(
            railUsed,
            extracted.reference!,
            current.sellerReceivingRails?.cbeAccount
          );
        const now = new Date().toISOString();

        if (isP2P) {
          if (current.status !== 'FUNDED') throw new Error('INVALID_STATE');
          current.status = 'PROOF_SUBMITTED';
          current.proofReference = extracted.reference!;
          current.receiptVerificationUrl = verificationUrl;
          current.proofNotes =
            parsed.data.notes?.trim() ||
            `Direct ${railUsed} receipt attached (${extracted.amountEtb ? `${extracted.amountEtb.toLocaleString()} ETB` : 'awaiting bank-portal check'}).`;
          current.inspectionDeadline = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
        } else {
          if (current.currency !== 'ETB' || current.status !== 'CREATED') {
            throw new Error('INVALID_STATE');
          }
          current.status = 'FUNDED';
          current.custodyVerification = 'ETB_SMS_VERIFIED';
          current.proofReference = extracted.reference!;
          current.receiptVerificationUrl = verificationUrl;
          current.proofNotes = parsed.data.notes?.trim() || `Direct ${railUsed} transfer reference attached.`;
        }

        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: actor.id,
          actorName: actor.fullName,
          action: 'ETB_RECEIPT_SUBMITTED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            reference: extracted.reference,
            detectedAmountEtb: extracted.amountEtb,
            verificationUrl,
            fromOfficialQrOrUrl: Boolean(urlScan.officialUrl),
          },
          createdAt: now,
        });
        await saveEscrow(current);
        return current;
      });

      const isP2POrder = updated.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
      const expectedEtbTotal = isP2POrder
        ? Number((updated.fiatEquivalentEtb || 0).toFixed(2))
        : Number((updated.amount + updated.feeAmount).toFixed(2));
      const railForCheck = extracted.detectedRail || updated.paymentRail;
      const receiptVerification = await verifyOfficialReceiptForEscrow({
        rail: railForCheck,
        reference: extracted.reference!,
        rawReceiptUrl: updated.receiptVerificationUrl,
        expectedAmountEtb: expectedEtbTotal,
        expectedReceiverAccount:
          updated.settlementMode === 'OPERATOR_HOLDING'
            ? updated.operatorHoldingAccountSnapshot?.accountNumber
            : railForCheck === 'TELEBIRR'
            ? updated.sellerReceivingRails?.telebirr
            : updated.sellerReceivingRails?.cbeAccount,
        expectedReceiverName:
          updated.settlementMode === 'OPERATOR_HOLDING'
            ? updated.operatorHoldingAccountSnapshot?.accountName
            : updated.sellerName,
        expectedSenderName: updated.buyerName,
        orderCreatedAtIso: updated.createdAt,
      });

      const finalEscrow = await withEscrowLock(updated.id, async () => {
        const cur = findEscrowById(updated.id);
        if (!cur) return updated;
        cur.receiptVerification = receiptVerification;
        cur.updatedAt = new Date().toISOString();
        cur.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: cur.id,
          actorId: 'system_receipt_verifier',
          actorName: 'Official Bank Receipt Guard',
          action:
            receiptVerification.status === 'VERIFIED'
              ? 'ETB_RECEIPT_PORTAL_VERIFIED'
              : receiptVerification.status === 'MISMATCH'
              ? 'ETB_RECEIPT_PORTAL_MISMATCH'
              : 'ETB_RECEIPT_PORTAL_CHECKED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            status: receiptVerification.status,
            source: receiptVerification.source,
            checks: receiptVerification.checks,
            mismatchReasons: receiptVerification.mismatchReasons,
          },
          createdAt: cur.updatedAt,
        });
        await saveEscrow(cur);
        return cur;
      });

      if (isP2POrder) {
        if (receiptVerification.status === 'MISMATCH') {
          notifyUserTelegram(
            finalEscrow.sellerId,
            `Ethio-Escrow WARNING on ${finalEscrow.id}: Buyer submitted receipt ${extracted.reference}, but the official bank check found a mismatch!\n${receiptVerification.mismatchReasons.join(' ')}\nDo NOT release crypto until checked manually.`
          );
        } else if (receiptVerification.status === 'VERIFIED') {
          notifyUserTelegram(
            finalEscrow.sellerId,
            `Ethio-Escrow Alert on ${finalEscrow.id}: Buyer receipt ${extracted.reference} was verified directly on the official bank portal. Still open your own bank app to confirm funds arrived before releasing.`
          );
        } else {
          notifyUserTelegram(
            finalEscrow.sellerId,
            `Ethio-Escrow Alert on ${finalEscrow.id}: Buyer attached payment reference ${extracted.reference}. Official portal check needs manual confirmation — open your own bank app before releasing.`
          );
        }
      }

      return res.json({ escrow: attachParticipantWallets(finalEscrow), receiptVerification });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
      if (code === 'ONLY_BUYER') return res.status(403).json({ error: 'Only the ETB payer can submit bank receipts.' });
      if (code === 'DUPLICATE_REFERENCE') {
        return res.status(409).json({ error: 'This Telebirr/CBE transaction reference has already been claimed on another escrow.' });
      }
      if (code === 'AMOUNT_TOO_LOW') {
        return res.status(400).json({ error: 'Detected SMS ETB amount is less than the required escrow total.' });
      }
      if (code === 'INVALID_STATE') {
        return res.status(409).json({ error: 'Escrow is not in the expected state for ETB receipt submission.' });
      }
      return res.status(500).json({ error: 'Unable to attach ETB receipt.' });
    }
  }
);

apiRouter.post(
  '/escrows/:id/verify-receipt',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });
    const escrow = findEscrowById(req.params.id);
    if (!escrow) return res.status(404).json({ error: 'Escrow not found.' });
    if (escrow.buyerId !== actor.id && escrow.sellerId !== actor.id && actor.role !== 'ARBITRATOR') {
      return res.status(403).json({ error: 'Only parties to this escrow can re-verify its receipt.' });
    }
    if (!escrow.proofReference) {
      return res.status(400).json({ error: 'No payment reference has been submitted yet for this escrow.' });
    }
    const isP2POrder = escrow.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
    const expectedEtbTotal = isP2POrder
      ? Number((escrow.fiatEquivalentEtb || 0).toFixed(2))
      : Number((escrow.amount + escrow.feeAmount).toFixed(2));
    const urlToCheck =
      escrow.receiptVerificationUrl ||
      buildReceiptVerificationUrl(
        escrow.paymentRail,
        escrow.proofReference,
        escrow.sellerReceivingRails?.cbeAccount
      );
    const receiptVerification = await verifyOfficialReceiptForEscrow({
      rail: escrow.paymentRail,
      reference: escrow.proofReference,
      rawReceiptUrl: urlToCheck,
      expectedAmountEtb: expectedEtbTotal,
      expectedReceiverAccount:
        escrow.settlementMode === 'OPERATOR_HOLDING'
          ? escrow.operatorHoldingAccountSnapshot?.accountNumber
          : escrow.paymentRail === 'TELEBIRR'
          ? escrow.sellerReceivingRails?.telebirr
          : escrow.sellerReceivingRails?.cbeAccount,
      expectedReceiverName:
        escrow.settlementMode === 'OPERATOR_HOLDING'
          ? escrow.operatorHoldingAccountSnapshot?.accountName
          : escrow.sellerName,
      expectedSenderName: escrow.buyerName,
      orderCreatedAtIso: escrow.createdAt,
    });
    const updated = await withEscrowLock(escrow.id, async () => {
      const cur = findEscrowById(escrow.id);
      if (!cur) return escrow;
      cur.receiptVerificationUrl = urlToCheck;
      cur.receiptVerification = receiptVerification;
      cur.updatedAt = new Date().toISOString();
      cur.auditLogs.unshift({
        id: crypto.randomUUID(),
        escrowId: cur.id,
        actorId: actor.id,
        actorName: actor.fullName,
        action:
          receiptVerification.status === 'VERIFIED'
            ? 'ETB_RECEIPT_PORTAL_VERIFIED'
            : receiptVerification.status === 'MISMATCH'
            ? 'ETB_RECEIPT_PORTAL_MISMATCH'
            : 'ETB_RECEIPT_PORTAL_CHECKED',
        ipAddress: req.ip || '127.0.0.1',
        metadata: {
          status: receiptVerification.status,
          source: receiptVerification.source,
          checks: receiptVerification.checks,
          mismatchReasons: receiptVerification.mismatchReasons,
          manualRecheck: true,
        },
        createdAt: cur.updatedAt,
      });
      await saveEscrow(cur);
      return cur;
    });
    return res.json({ escrow: attachParticipantWallets(updated), receiptVerification });
  }
);

const EtbSmsWebhookSchema = z
  .object({
    smsText: z.string().max(1200).optional(),
    text: z.string().max(1200).optional(),
    message: z.string().max(1200).optional(),
    msg: z.string().max(1200).optional(),
    content: z.string().max(1200).optional(),
    body: z.string().max(1200).optional(),
    sender: z.string().max(80).optional(),
    from: z.string().max(80).optional(),
    escrowId: z.string().max(60).optional(),
  })
  .refine(
    (d) =>
      [d.smsText, d.text, d.message, d.msg, d.content, d.body].some(
        (v) => typeof v === 'string' && v.trim().length >= 8
      ),
    { message: 'Provide smsText (or text/message/msg/content/body) with at least 8 characters.' }
  );

async function processIncomingEtbSms(input: {
  smsText: string;
  sender?: string;
  escrowId?: string;
  source: 'ANDROID_WEBHOOK' | 'SIMULATOR';
  ipAddress: string;
}): Promise<
  | { ok: true; escrow: EscrowOrderRecord; reference: string; amountEtb: number }
  | { ok: false; statusCode: number; error: string }
> {
  const escrow = input.escrowId
    ? findEscrowById(input.escrowId)
    : findEscrowByMemoOrId(input.smsText);

  const extracted = extractReferenceFromEthiopianSms(input.smsText);
  const now = new Date().toISOString();

  // Reject spoofed/unofficial SMS sender IDs on live Android SMS Bridge webhooks
  const senderTrusted = isTrustedEthiopianBankSmsSender(input.sender);
  if (input.source === 'ANDROID_WEBHOOK' && !senderTrusted) {
    await recordSmsBridgeEvent({
      id: crypto.randomUUID(),
      escrowId: escrow?.id || input.escrowId || 'UNMATCHED',
      etbPaymentMemo: escrow?.etbPaymentMemo,
      sender: input.sender,
      detectedRail: extracted.detectedRail || escrow?.paymentRail,
      reference: extracted.reference || undefined,
      amountEtb: extracted.amountEtb,
      status: 'REJECTED',
      reason: 'Untrusted SMS sender ID — only official Ethiopian bank shortcodes (e.g. 127, CBE, MPESA) are accepted.',
      source: input.source,
      createdAt: now,
    });
    return {
      ok: false,
      statusCode: 403,
      error: 'Untrusted SMS sender ID. Forwarded SMS must come from an official Ethiopian bank shortcode.',
    };
  }

  // Block phishing / unofficial URLs embedded in forwarded SMS text
  const smsUrlScan = detectSuspiciousReceiptUrl(input.smsText);
  if (smsUrlScan.suspicious) {
    await recordSmsBridgeEvent({
      id: crypto.randomUUID(),
      escrowId: escrow?.id || input.escrowId || 'UNMATCHED',
      etbPaymentMemo: escrow?.etbPaymentMemo,
      sender: input.sender,
      detectedRail: extracted.detectedRail || escrow?.paymentRail,
      reference: extracted.reference || undefined,
      amountEtb: extracted.amountEtb,
      status: 'REJECTED',
      reason: smsUrlScan.reason || 'Unofficial or lookalike receipt link blocked in SMS.',
      source: input.source,
      createdAt: now,
    });
    return {
      ok: false,
      statusCode: 400,
      error: smsUrlScan.reason || 'Unofficial or lookalike receipt link blocked in SMS.',
    };
  }

  if (!escrow) {
    await recordSmsBridgeEvent({
      id: crypto.randomUUID(),
      escrowId: input.escrowId || 'UNMATCHED',
      sender: input.sender,
      detectedRail: extracted.detectedRail || undefined,
      reference: extracted.reference || undefined,
      amountEtb: extracted.amountEtb,
      status: 'REJECTED',
      reason: 'No matching active escrow found by memo code (EE-XXXX-XXXX) or escrow ID.',
      source: input.source,
      createdAt: now,
    });
    return {
      ok: false,
      statusCode: 404,
      error: 'No matching escrow found by ID or ETB payment memo.',
    };
  }

  if (!extracted.reference) {
    await recordSmsBridgeEvent({
      id: crypto.randomUUID(),
      escrowId: escrow.id,
      etbPaymentMemo: escrow.etbPaymentMemo,
      sender: input.sender,
      amountEtb: extracted.amountEtb,
      status: 'REJECTED',
      reason: 'Could not extract Telebirr/CBE transaction reference from SMS.',
      source: input.source,
      createdAt: now,
    });
    return {
      ok: false,
      statusCode: 400,
      error: 'Could not extract Telebirr/CBE transaction reference from SMS.',
    };
  }

  if (isProofReferenceUsedElsewhere(extracted.reference, escrow.id)) {
    await recordSmsBridgeEvent({
      id: crypto.randomUUID(),
      escrowId: escrow.id,
      etbPaymentMemo: escrow.etbPaymentMemo,
      sender: input.sender,
      detectedRail: extracted.detectedRail || escrow.paymentRail,
      reference: extracted.reference,
      amountEtb: extracted.amountEtb,
      status: 'REJECTED',
      reason: 'Duplicate Telebirr/CBE transaction reference already claimed on another escrow.',
      source: input.source,
      createdAt: now,
    });
    return {
      ok: false,
      statusCode: 409,
      error: 'This Telebirr/CBE transaction reference was already used on another escrow.',
    };
  }

  const isP2P = escrow.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  const expectedEtb = isP2P
    ? Number((escrow.fiatEquivalentEtb || 0).toFixed(2))
    : Number((escrow.amount + escrow.feeAmount).toFixed(2));

  if (extracted.amountEtb === null || extracted.amountEtb + 0.01 < expectedEtb) {
    await recordSmsBridgeEvent({
      id: crypto.randomUUID(),
      escrowId: escrow.id,
      etbPaymentMemo: escrow.etbPaymentMemo,
      sender: input.sender,
      detectedRail: extracted.detectedRail || escrow.paymentRail,
      reference: extracted.reference,
      amountEtb: extracted.amountEtb,
      status: 'REJECTED',
      reason: `Detected ETB (${extracted.amountEtb ?? 'missing'}) is below expected total (${expectedEtb} ETB).`,
      source: input.source,
      createdAt: now,
    });
    return {
      ok: false,
      statusCode: 409,
      error: 'SMS ETB amount missing or below expected escrow total.',
    };
  }

  try {
    const updated = await withEscrowLock(escrow.id, async () => {
      const current = findEscrowById(escrow.id);
      if (!current) throw new Error('NOT_FOUND');

      const railUsed = extracted.detectedRail || current.paymentRail;
      const verificationUrl = buildReceiptVerificationUrl(
        railUsed,
        extracted.reference!,
        current.sellerReceivingRails?.cbeAccount
      );

      // Idempotent repeat delivery of same verified TX
      if (
        current.smsVerified &&
        current.proofReference?.toUpperCase() === extracted.reference!.toUpperCase()
      ) {
        return current;
      }

      if (isP2P) {
        if (current.status !== 'FUNDED') throw new Error('INVALID_STATE');
        current.status = 'PROOF_SUBMITTED';
        current.inspectionDeadline = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
      } else {
        if (current.currency !== 'ETB' || current.status !== 'CREATED') {
          throw new Error('INVALID_STATE');
        }
        current.status = 'FUNDED';
        current.custodyVerification = 'ETB_SMS_VERIFIED';
      }

      current.smsVerified = true;
      current.smsSender = input.sender;
      current.smsSenderVerified = senderTrusted;
      current.proofReference = extracted.reference!;
      current.receiptVerificationUrl = smsUrlScan.officialUrl || verificationUrl;
      current.proofNotes = `Auto-verified via ${input.source === 'SIMULATOR' ? 'SMS Bridge Simulator' : 'Android SMS Bridge'}${input.sender ? ` [${input.sender}${senderTrusted ? ' · official shortcode' : ''}]` : ''} (${extracted.amountEtb!.toLocaleString()} ETB). Seller must still confirm funds in bank app before releasing.`;
      current.updatedAt = now;
      current.auditLogs.unshift({
        id: crypto.randomUUID(),
        escrowId: current.id,
        actorId: current.sellerId,
        actorName:
          input.source === 'SIMULATOR' ? 'Solo SMS Bridge (Simulator)' : 'Android ETB SMS Bridge',
        action: 'ETB_SMS_AUTO_VERIFIED',
        ipAddress: input.ipAddress,
        metadata: {
          reference: extracted.reference,
          amountEtb: extracted.amountEtb,
          sender: input.sender,
          senderTrusted,
          memo: current.etbPaymentMemo,
          verificationUrl: current.receiptVerificationUrl,
        },
        createdAt: now,
      });

      await saveEscrow(current);
      await recordSmsBridgeEvent({
        id: crypto.randomUUID(),
        escrowId: current.id,
        etbPaymentMemo: current.etbPaymentMemo,
        sender: input.sender,
        detectedRail: railUsed,
        reference: extracted.reference!,
        amountEtb: extracted.amountEtb!,
        verificationUrl: current.receiptVerificationUrl,
        status: 'VERIFIED',
        reason: `Verified shortcode SMS ${extracted.amountEtb!.toLocaleString()} ETB via ${railUsed}`,
        source: input.source,
        createdAt: now,
      });
      return current;
    });

    const portalVerification = await verifyOfficialReceiptForEscrow({
      rail: extracted.detectedRail || updated.paymentRail,
      reference: extracted.reference!,
      rawReceiptUrl: updated.receiptVerificationUrl,
      expectedAmountEtb: expectedEtb,
      expectedReceiverAccount:
        updated.settlementMode === 'OPERATOR_HOLDING'
          ? updated.operatorHoldingAccountSnapshot?.accountNumber
          : updated.paymentRail === 'TELEBIRR'
          ? updated.sellerReceivingRails?.telebirr
          : updated.sellerReceivingRails?.cbeAccount,
      expectedReceiverName:
        updated.settlementMode === 'OPERATOR_HOLDING'
          ? updated.operatorHoldingAccountSnapshot?.accountName
          : updated.sellerName,
      expectedSenderName: updated.buyerName,
      orderCreatedAtIso: updated.createdAt,
    });
    const finalSmsEscrow = await withEscrowLock(updated.id, async () => {
      const cur = findEscrowById(updated.id);
      if (!cur) return updated;
      cur.receiptVerification = portalVerification;
      cur.updatedAt = new Date().toISOString();
      await saveEscrow(cur);
      return cur;
    });

    return {
      ok: true,
      escrow: finalSmsEscrow,
      reference: extracted.reference!,
      amountEtb: extracted.amountEtb!,
    };
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN';
    if (code === 'INVALID_STATE') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Escrow is no longer awaiting ETB payment confirmation.',
      };
    }
    return {
      ok: false,
      statusCode: 500,
      error: 'Failed to process ETB SMS verification.',
    };
  }
}

/**
 * Zero-license Solo Operator Webhook:
 * Receives forwarded Telebirr/CBE SMS alerts from Android SMS-Forwarder apps
 * authenticated with either:
 *   1. X-Ethio-Signature (HMAC-SHA256 hex digest of raw body)
 *   2. X-Ethio-Secret / Authorization: Bearer (constant-time match against ETHIO_ESCROW_WEBHOOK_SECRET)
 */
apiRouter.post('/webhooks/etb-sms', financialRateLimiter, async (req: Request, res: Response) => {
  const sig =
    typeof req.headers['x-ethio-signature'] === 'string' ? req.headers['x-ethio-signature'] : '';
  const sharedHeader =
    typeof req.headers['x-ethio-secret'] === 'string'
      ? req.headers['x-ethio-secret']
      : typeof req.headers['x-ethio-webhook-secret'] === 'string'
      ? req.headers['x-ethio-webhook-secret']
      : typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : '';

  const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
  const hmacOk = Boolean(sig && verifyWebhookHmac(rawBody, sig));
  const secretOk = Boolean(sharedHeader && verifyWebhookSharedSecret(sharedHeader));

  if (!hmacOk && !secretOk) {
    return res.status(401).json({
      error: 'Unauthorized webhook. Provide a valid X-Ethio-Signature HMAC or X-Ethio-Secret header.',
    });
  }

  const parsed = EtbSmsWebhookSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide smsText (or text/message/msg/content) in webhook payload.' });
  }

  const smsText = (
    parsed.data.smsText ||
    parsed.data.text ||
    parsed.data.message ||
    parsed.data.msg ||
    parsed.data.content ||
    parsed.data.body ||
    ''
  ).trim();
  const sender = (parsed.data.sender || parsed.data.from || '').trim() || undefined;

  const result = await processIncomingEtbSms({
    smsText,
    sender,
    escrowId: parsed.data.escrowId,
    source: 'ANDROID_WEBHOOK',
    ipAddress: req.ip || '127.0.0.1',
  });

  if (!result.ok) {
    return res.status(result.statusCode).json({ error: result.error });
  }

  return res.json({
    verified: true,
    escrowId: result.escrow.id,
    etbPaymentMemo: result.escrow.etbPaymentMemo,
    reference: result.reference,
    amountEtb: result.amountEtb,
    status: result.escrow.status,
    receiptVerificationUrl: result.escrow.receiptVerificationUrl,
  });
});

apiRouter.get('/webhooks/etb-sms/events', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = findUserById(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const events = listSmsBridgeEventsForUser(
    user.id,
    user.role === 'ARBITRATOR' || user.role === 'MERCHANT'
  );
  return res.json({ events });
});

apiRouter.post(
  '/webhooks/etb-sms/test',
  requireAuth,
  financialRateLimiter,
  async (req: AuthedRequest, res: Response) => {
    if (!getAdminSettings().allowSandboxDemo) {
      return res.status(403).json({
        error: 'Simulated SMS testing is turned off in live mode to protect real trades.',
      });
    }
    const user = findUserById(req.user!.userId);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const parsed = EtbSmsWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide smsText (min 8 chars) to test the SMS bridge.' });
    }

    const smsText = (
      parsed.data.smsText ||
      parsed.data.text ||
      parsed.data.message ||
      parsed.data.msg ||
      parsed.data.content ||
      parsed.data.body ||
      ''
    ).trim();
    const sender = (parsed.data.sender || parsed.data.from || 'Telebirr (127)').trim();

    const targetEscrow = parsed.data.escrowId
      ? findEscrowById(parsed.data.escrowId)
      : findEscrowByMemoOrId(smsText);

    if (!targetEscrow) {
      return res.status(404).json({
        error: 'No active escrow matched that memo code (EE-XXXX-XXXX) or escrow ID.',
      });
    }

    if (targetEscrow.sellerId !== user.id && user.role !== 'ARBITRATOR') {
      return res.status(403).json({
        error: 'Only the receiving seller (or arbitrator) can simulate incoming SMS verification on this escrow.',
      });
    }

    const result = await processIncomingEtbSms({
      smsText,
      sender,
      escrowId: targetEscrow.id,
      source: 'SIMULATOR',
      ipAddress: req.ip || '127.0.0.1',
    });

    if (!result.ok) {
      return res.status(result.statusCode).json({ error: result.error });
    }

    return res.json({
      verified: true,
      escrow: result.escrow,
      reference: result.reference,
      amountEtb: result.amountEtb,
    });
  }
);

const VerifyOnchainSchema = z.object({
  chain: z.enum(['Polygon', 'Arbitrum', 'Base']),
  txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  customVaultAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional(),
  purpose: z.enum(['FUND', 'SETTLE_PAYOUT']).default('FUND'),
});

apiRouter.post(
  '/escrows/:id/verify-onchain',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = VerifyOnchainSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid mainnet chain (Polygon, Arbitrum, or Base) and 0x transaction hash.' });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    try {
      const escrowSnapshot = findEscrowById(req.params.id);
      if (!escrowSnapshot) {
        return res.status(404).json({ error: 'Escrow not found.' });
      }
      if (escrowSnapshot.buyerId !== actor.id && escrowSnapshot.sellerId !== actor.id) {
        return res.status(403).json({ error: 'Only a trade participant can verify an on-chain receipt for this escrow.' });
      }
      if (isOnchainTxHashUsedElsewhere(parsed.data.txHash, escrowSnapshot.id)) {
        return res.status(409).json({ error: 'This on-chain transaction hash has already been claimed on another escrow.' });
      }

      const recipientUser =
        parsed.data.purpose === 'SETTLE_PAYOUT'
          ? findUserById(escrowSnapshot.buyerId)
          : findUserById(escrowSnapshot.sellerId);
      const minAmount =
        parsed.data.purpose === 'SETTLE_PAYOUT'
          ? (escrowSnapshot.netRecipientAmount ?? escrowSnapshot.amount)
          : escrowSnapshot.amount;
      const createdAtMs = Date.parse(escrowSnapshot.createdAt);

      const receiptInfo = await verifyOnchainEscrowTx({
        chain: parsed.data.chain as EvmChainName,
        txHash: parsed.data.txHash as `0x${string}`,
        expectedCurrency: escrowSnapshot.currency,
        expectedRecipient: recipientUser?.walletAddress,
        customVaultAddress: parsed.data.customVaultAddress,
        minAmount,
        minTimestampMs: Number.isFinite(createdAtMs) ? createdAtMs : undefined,
      });

      const updated = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        if (current.buyerId !== actor.id && current.sellerId !== actor.id) {
          throw new Error('FORBIDDEN');
        }

        const expectedHash = computeCanonicalTermsHash({
          title: current.title,
          nicheCategory: current.nicheCategory,
          terms: current.terms,
          currency: current.currency,
          amount: current.amount,
          buyerId: current.buyerId,
          sellerId: current.sellerId,
        });
        if (expectedHash !== current.termsHash) {
          throw new Error('TERMS_INTEGRITY_MISMATCH');
        }

        const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
        const now = new Date().toISOString();

        if (parsed.data.purpose === 'SETTLE_PAYOUT') {
          if (!isP2P || actor.id !== current.sellerId) {
            throw new Error('ONLY_FUNDER_CAN_LOCK');
          }
          if (current.status !== 'FUNDED' && current.status !== 'PROOF_SUBMITTED') {
            throw new Error('INVALID_STATE');
          }
          current.status = 'COMPLETED';
          current.custodyVerification = 'ONCHAIN_TX';
          current.onchainTxHash = receiptInfo.txHash;
          current.onchainChain = receiptInfo.chain;
          current.onchainContractAddress = receiptInfo.to;
          current.updatedAt = now;
          if ((current.sellerServiceFeeAmount || 0) > 0) {
            await recordFeeRevenue({
              id: 'rev-' + crypto.randomUUID().slice(0, 8),
              escrowId: current.id,
              currency: current.currency,
              grossAmount: current.amount,
              feeRate: current.sellerServiceFeeRate ?? 0.01,
              feeAmount: current.sellerServiceFeeAmount!,
              netAmount: current.netRecipientAmount ?? current.amount,
              sellerId: current.sellerId,
              sellerName: current.sellerName,
              createdAt: now,
            });
          }
          current.auditLogs.unshift({
            id: crypto.randomUUID(),
            escrowId: current.id,
            actorId: actor.id,
            actorName: actor.fullName,
            action: 'ONCHAIN_PAYOUT_SETTLED',
            ipAddress: req.ip || '127.0.0.1',
            metadata: receiptInfo,
            createdAt: now,
          });
          await saveEscrow(current);
          return current;
        }

        const expectedFunder = isP2P ? current.sellerId : current.buyerId;
        if (actor.id !== expectedFunder) {
          throw new Error('ONLY_FUNDER_CAN_LOCK');
        }
        if (current.status !== 'CREATED' && current.status !== 'FUNDED') {
          throw new Error('INVALID_STATE');
        }

        current.status = 'FUNDED';
        current.custodyVerification = 'ONCHAIN_TX';
        current.onchainTxHash = receiptInfo.txHash;
        current.onchainChain = receiptInfo.chain;
        current.onchainContractAddress = receiptInfo.to;
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: actor.id,
          actorName: actor.fullName,
          action: 'ONCHAIN_RECEIPT_VERIFIED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: receiptInfo,
          createdAt: now,
        });
        await saveEscrow(current);
        return current;
      });

      return res.json({ escrow: attachParticipantWallets(updated), receipt: receiptInfo });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
      if (code === 'FORBIDDEN' || code === 'ONLY_FUNDER_CAN_LOCK') {
        return res.status(403).json({ error: 'Only the authorized party can attach this on-chain receipt.' });
      }
      if (code === 'INVALID_STATE') return res.status(409).json({ error: 'Escrow state is not valid for this on-chain step.' });
      if (code === 'TX_NOT_FOUND') {
        return res.status(404).json({ error: 'Transaction hash was not found on the selected network yet.' });
      }
      if (code === 'TX_REVERTED') {
        return res.status(400).json({ error: 'On-chain transaction reverted and did not transfer funds.' });
      }
      if (code === 'CONTRACT_MISMATCH') {
        return res.status(400).json({ error: 'Transaction target does not match the server-configured EthioEscrowVault contract.' });
      }
      if (code === 'RECIPIENT_MISMATCH') {
        return res.status(400).json({ error: 'On-chain transfer logs did not match the counterparty wallet address.' });
      }
      if (code === 'RECIPIENT_WALLET_MISSING') {
        return res.status(400).json({ error: 'The counterparty must connect and verify their own EVM wallet address before direct on-chain verification can run.' });
      }
      if (code === 'INSUFFICIENT_TX_AMOUNT') {
        return res.status(400).json({ error: 'On-chain transfer amount is lower than the required escrow amount.' });
      }
      if (code === 'TX_TOO_OLD') {
        return res.status(400).json({ error: 'That transaction was confirmed before this escrow was created and cannot be reused.' });
      }
      if (code === 'TESTNET_DISABLED') {
        return res.status(400).json({ error: 'Testnet transactions are disabled on this live platform.' });
      }
      if (code === 'UNSUPPORTED_ASSET_ON_CHAIN') {
        return res.status(400).json({ error: 'This coin is not supported for direct on-chain verification on the selected network.' });
      }
      return res.status(502).json({ error: 'Unable to verify transaction on the selected RPC network.' });
    }
  }
);

const VerifyOnchainBalanceLockSchema = z.object({
  chain: z.enum(['Polygon', 'Arbitrum', 'Base']),
  walletAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  message: z.string().min(20).max(600),
  signature: z.string().regex(/^0x[a-fA-F0-9]+$/),
});

apiRouter.post(
  '/escrows/:id/verify-onchain-lock',
  requireAuth,
  requireActivePlatformAndUser,
  financialRateLimiter,
  idempotencyGuard,
  async (req: AuthedRequest, res: Response) => {
    const parsed = VerifyOnchainBalanceLockSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid wallet balance lock signature payload.' });
    }

    const actor = findUserById(req.user!.userId);
    if (!actor) return res.status(404).json({ error: 'User not found.' });

    const checksummed = getAddress(parsed.data.walletAddress);
    const snapshot = findEscrowById(req.params.id);
    if (!snapshot) return res.status(404).json({ error: 'Escrow not found.' });
    const snapshotIsP2P = snapshot.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
    const snapshotExpectedFunder = snapshotIsP2P ? snapshot.sellerId : snapshot.buyerId;
    if (actor.id !== snapshotExpectedFunder) {
      return res.status(403).json({ error: 'Only the crypto funder can sign this balance lock.' });
    }

    if (
      !parsed.data.message.includes(snapshot.id) ||
      !parsed.data.message.toLowerCase().includes(checksummed.toLowerCase())
    ) {
      return res.status(400).json({ error: 'Lock challenge message does not match this escrow and wallet.' });
    }

    try {
      const valid = await verifyMessage({
        address: checksummed,
        message: parsed.data.message,
        signature: parsed.data.signature as `0x${string}`,
      });
      if (!valid) {
        return res.status(401).json({ error: 'Wallet cryptographic signature verification failed.' });
      }

      const balCheck = await verifyOnchainWalletBalance({
        chain: parsed.data.chain as EvmChainName,
        walletAddress: checksummed,
        currency: snapshot.currency,
        minAmount: snapshot.amount,
      });
      if (!balCheck.sufficient) {
        return res.status(400).json({
          error: `Insufficient ${snapshot.currency} on ${parsed.data.chain}. Wallet holds ${balCheck.balanceFormatted} ${snapshot.currency}, needs ${snapshot.amount}.`,
        });
      }

      const updated = await withEscrowLock(req.params.id, async () => {
        const current = findEscrowById(req.params.id);
        if (!current) throw new Error('NOT_FOUND');
        const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
        const expectedFunder = isP2P ? current.sellerId : current.buyerId;
        if (actor.id !== expectedFunder) throw new Error('ONLY_FUNDER');
        if (current.status !== 'CREATED' && current.status !== 'FUNDED') {
          throw new Error('INVALID_STATE');
        }

        const now = new Date().toISOString();
        current.status = 'FUNDED';
        current.custodyVerification = 'ONCHAIN_BALANCE_LOCK';
        current.onchainChain = parsed.data.chain as EvmChainName;
        current.onchainContractAddress = checksummed;
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: actor.id,
          actorName: actor.fullName,
          action: 'ONCHAIN_BALANCE_PROOF_LOCKED',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            chain: parsed.data.chain,
            walletAddress: checksummed,
            verifiedBalance: balCheck.balanceFormatted,
            currency: current.currency,
          },
          createdAt: now,
        });
        await saveEscrow(current);
        return current;
      });

      return res.json({
        escrow: updated,
        balanceVerified: balCheck.balanceFormatted,
        chain: parsed.data.chain,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'UNKNOWN';
      if (code === 'ONLY_FUNDER') {
        return res.status(403).json({ error: 'Only the crypto funder can sign this balance lock.' });
      }
      if (code === 'INVALID_STATE') {
        return res.status(409).json({ error: 'Escrow is already past the funding state.' });
      }
      if (code === 'TESTNET_DISABLED') {
        return res.status(400).json({ error: 'Testnet balance locks are disabled on this live platform.' });
      }
      if (code === 'UNSUPPORTED_ASSET_ON_CHAIN') {
        return res.status(400).json({ error: 'This coin is not supported on the selected network.' });
      }
      return res.status(502).json({ error: 'Unable to verify live wallet balance on RPC network.' });
    }
  }
);

// ---------------- Secure Master Operator Admin Portal Routes ----------------

apiRouter.use('/admin', requireAdminDeviceBinding);

interface PendingWebAuthnChallenge {
  challengeId: string;
  challenge: string;
  purpose: 'BOOTSTRAP' | 'AUTH' | 'ADD_DEVICE';
  ip: string;
  deviceHash: string;
  rpID: string;
  expectedOrigin: string[];
  expiresAt: number;
  tempEmail?: string;
  tempPasscode?: string;
  deviceLabel?: string;
}

const pendingWebAuthnChallenges = new Map<string, PendingWebAuthnChallenge>();

function pruneChallenges() {
  const now = Date.now();
  for (const [k, v] of pendingWebAuthnChallenges.entries()) {
    if (v.expiresAt <= now) {
      pendingWebAuthnChallenges.delete(k);
    }
  }
}

function consumeChallenge(
  challengeId: string,
  expectedPurpose: PendingWebAuthnChallenge['purpose'],
  _ip: string,
  deviceHash?: string
): PendingWebAuthnChallenge | null {
  pruneChallenges();
  const entry = pendingWebAuthnChallenges.get(challengeId);
  if (!entry) return null;
  pendingWebAuthnChallenges.delete(challengeId);
  if (
    !deviceHash ||
    !entry.deviceHash ||
    entry.purpose !== expectedPurpose ||
    entry.expiresAt <= Date.now() ||
    entry.deviceHash !== deviceHash
  ) {
    return null;
  }
  return entry;
}

function maskEmailHint(email?: string): string | null {
  if (!email || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

async function createTrackedAdminSession(
  req: Request,
  opts: { adminLabel: string; credentialId?: string }
): Promise<string> {
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);
  const { token, jti, expiresAt } = signAdminAuthToken(opts);
  await issueAdminSession({
    jti,
    credentialId: opts.credentialId,
    deviceFingerprintHash: deviceHash,
    ipAddress: ip,
    adminLabel: opts.adminLabel,
    createdAt: new Date().toISOString(),
    expiresAt,
    revoked: false,
  });
  clearAdminAuthStrikes(ip, deviceHash);
  return token;
}

function sanitizePasskeysForClient(settings: PlatformAdminSettings) {
  return (settings.passkeys || []).map((p) => ({
    id: p.id,
    deviceLabel: p.deviceLabel,
    credentialDeviceType: p.credentialDeviceType,
    credentialBackedUp: p.credentialBackedUp,
    userVerified: p.userVerified,
    counter: p.counter,
    createdAt: p.createdAt,
    lastUsedAt: p.lastUsedAt,
  }));
}

function sanitizeAdminSettings(settings: PlatformAdminSettings) {
  return {
    defaultSettlementMode: settings.defaultSettlementMode,
    allowUserModeSelection: settings.allowUserModeSelection,
    cryptoSellerFeeRate: settings.cryptoSellerFeeRate,
    externalTransferFeeRate: settings.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE,
    adminSecurityLevel: settings.adminSecurityLevel || 'OPEN',
    allowAnyAdminDevice: settings.allowAnyAdminDevice !== false,
    hasRecoveryKey: Boolean(settings.recoveryCodeHash && settings.recoveryCodeSalt),
    hasPasscodeConfigured:
      isEnvAdminPasscodeConfigured() ||
      Boolean(settings.adminPasscodeHash && settings.adminPasscodeSalt),
    hasPatternConfigured: Boolean(settings.adminPatternHash && settings.adminPatternSalt),
    adminPatternLength: settings.adminPatternLength || 0,
    adminAutoLockMinutes: settings.adminAutoLockMinutes ?? 5,
    platformFrozen: Boolean(settings.platformFrozen),
    platformFreezeReason: settings.platformFreezeReason || '',
    allowSandboxDemo: Boolean(settings.allowSandboxDemo),
    activeHoldingAccountId: settings.activeHoldingAccountId,
    holdingAccounts: settings.holdingAccounts,
    feeCollectionWallets: settings.feeCollectionWallets || [],
    masterEmailHint: maskEmailHint(settings.masterEmail || process.env.ETHIO_ESCROW_ADMIN_EMAIL),
    masterEnrollmentLocked: Boolean(settings.masterEnrollmentLocked),
    envOwnerSealConfigured: isEnvOwnerSealConfigured(),
    updatedAt: settings.updatedAt,
  };
}

apiRouter.get('/admin/status', async (_req: Request, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  syncStoreFromDisk();
  const cfg = getAdminSettings();
  const passkeys = cfg.passkeys || [];
  return res.json({
    securityLevel: cfg.adminSecurityLevel || 'OPEN',
    allowAnyAdminDevice: cfg.allowAnyAdminDevice !== false,
    hasRecoveryKey: Boolean(cfg.recoveryCodeHash && cfg.recoveryCodeSalt),
    hasPasscodeConfigured:
      isEnvAdminPasscodeConfigured() || Boolean(cfg.adminPasscodeHash && cfg.adminPasscodeSalt),
    hasPatternConfigured: Boolean(cfg.adminPatternHash && cfg.adminPatternSalt),
    adminPatternLength: cfg.adminPatternLength || 0,
    adminAutoLockMinutes: cfg.adminAutoLockMinutes ?? 5,
    envPasscodeConfigured: isEnvAdminPasscodeConfigured(),
    envEmailConfigured: isEnvAdminEmailConfigured(),
    envOwnerSealConfigured: isEnvOwnerSealConfigured(),
    bootstrapClaimed: Boolean(cfg.adminPasscodeHash && cfg.adminPasscodeSalt),
    masterEnrollmentLocked: Boolean(cfg.masterEnrollmentLocked || passkeys.length > 0),
    hasHardwarePasskeys: passkeys.length > 0,
  });
});

// 0) Instant Open-Access Entry (Enabled while adminSecurityLevel === 'OPEN')
apiRouter.post('/admin/quick-enter', strictAdminAuthRateLimiter, async (req: Request, res: Response) => {
  syncStoreFromDisk();
  const cfg = getAdminSettings();
  const level = cfg.adminSecurityLevel || 'OPEN';
  if (level !== 'OPEN') {
    return res.status(403).json({
      error: `Open instant entry is disabled (current security level: ${level}). Sign in with your Admin credentials.`,
      securityLevel: level,
    });
  }
  const token = await createTrackedAdminSession(req, {
    adminLabel: 'Owner (Open Access)',
  });
  return res.json({ token, securityLevel: level });
});

// 1) One-Time Master Operator Hardware Biometric + Recovery Enrollment
const PasskeyBootstrapOptionsSchema = z.object({
  email: z.string().email().max(120).optional(),
  recoveryPasscode: z.string().min(8).max(128),
  ownerSeal: z.string().max(160).optional(),
  deviceLabel: z.string().min(2).max(60).optional(),
});

apiRouter.post(
  '/admin/passkey/bootstrap-options',
  strictAdminAuthRateLimiter,
  async (req: Request, res: Response) => {
    const ip = getRequestIp(req);
    const deviceHash = getDeviceFingerprintHash(req);
    const cfg = getAdminSettings();
    const passkeys = cfg.passkeys || [];

    if (cfg.masterEnrollmentLocked || passkeys.length > 0 || (cfg.adminPasscodeHash && cfg.adminPasscodeSalt)) {
      await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Attempted unauthorized biometric re-enrollment while Master Operator is locked',
        path: req.originalUrl,
        immediateBan: true,
      });
      return res.status(403).json({
        error: 'Master Operator hardware biometrics are already enrolled and locked. Device and IP permanently banned.',
        banned: true,
      });
    }

    const parsed = PasskeyBootstrapOptionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid backup recovery password.',
      });
    }

    if (isEnvOwnerSealConfigured() && !verifyEnvOwnerSeal(parsed.data.ownerSeal || '')) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Invalid ETHIO_ESCROW_OWNER_SEAL during Master Operator enrollment',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow
          ? 'Permanently banned after invalid Owner Seal enrollment attempt.'
          : 'Owner Seal key does not match server ETHIO_ESCROW_OWNER_SEAL.',
        banned: strike.bannedNow,
      });
    }

    if (!isEnvAdminPasscodeConfigured() && parsed.data.recoveryPasscode.trim().length < 12) {
      return res.status(400).json({
        error: 'Backup recovery password must be at least 12 characters.',
      });
    }

    if (isEnvAdminEmailConfigured() && !verifyEnvAdminEmail(parsed.data.email || '')) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Email mismatch during Master Operator enrollment',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow
          ? 'Permanently banned after repeated failed enrollment attempts.'
          : 'Operator email does not match ETHIO_ESCROW_ADMIN_EMAIL.',
        banned: strike.bannedNow,
      });
    }

    if (isEnvAdminPasscodeConfigured() && !verifyEnvAdminPasscode(parsed.data.recoveryPasscode)) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Passcode mismatch against ETHIO_ESCROW_ADMIN_PASSCODE during enrollment',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow
          ? 'Permanently banned after repeated failed enrollment attempts.'
          : 'Passcode must match ETHIO_ESCROW_ADMIN_PASSCODE configured on the server.',
        banned: strike.bannedNow,
      });
    }

    const { rpID, expectedOrigin } = resolveWebAuthnRp(req);
    const ownerEmail =
      parsed.data.email?.trim().toLowerCase() ||
      process.env.ETHIO_ESCROW_ADMIN_EMAIL?.trim().toLowerCase() ||
      'master-operator@ethio-escrow';

    const options = await generateRegistrationOptions({
      rpName: 'Ethio-Escrow Master Operator',
      rpID,
      userName: ownerEmail,
      userDisplayName: 'Ethio-Escrow Owner',
      timeout: 90_000,
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
      },
    });

    const challengeId = 'wac_' + crypto.randomUUID();
    pendingWebAuthnChallenges.set(challengeId, {
      challengeId,
      challenge: options.challenge,
      purpose: 'BOOTSTRAP',
      ip,
      deviceHash: deviceHash || '',
      rpID,
      expectedOrigin,
      expiresAt: Date.now() + 5 * 60 * 1000,
      tempEmail: ownerEmail,
      tempPasscode: parsed.data.recoveryPasscode.trim(),
      deviceLabel: parsed.data.deviceLabel?.trim() || 'Primary Owner Device',
    });

    return res.json({ challengeId, options });
  }
);

const PasskeyVerifySchema = z.object({
  challengeId: z.string().min(8).max(120),
  response: z.record(z.string(), z.unknown()),
  deviceLabel: z.string().min(2).max(60).optional(),
});

apiRouter.post(
  '/admin/passkey/bootstrap-verify',
  strictAdminAuthRateLimiter,
  async (req: Request, res: Response) => {
    const ip = getRequestIp(req);
    const deviceHash = getDeviceFingerprintHash(req);
    const parsed = PasskeyVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid WebAuthn enrollment payload.' });
    }

    const pending = consumeChallenge(parsed.data.challengeId, 'BOOTSTRAP', ip, deviceHash);
    if (!pending) {
      return res.status(400).json({ error: 'Enrollment challenge expired, invalid, or device mismatch. Retry setup.' });
    }

    const cfg = getAdminSettings();
    if (cfg.masterEnrollmentLocked || (cfg.passkeys && cfg.passkeys.length > 0)) {
      await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Unauthorized bootstrap-verify probe while Master Operator is already locked',
        path: req.originalUrl,
        immediateBan: true,
      });
      return res.status(403).json({ error: 'Master Operator biometrics are already enrolled and locked.', banned: true });
    }

    try {
      const verification = await verifyRegistrationResponse({
        response: parsed.data.response as unknown as RegistrationResponseJSON,
        expectedChallenge: pending.challenge,
        expectedOrigin: pending.expectedOrigin,
        expectedRPID: pending.rpID,
        requireUserVerification: true,
      });

      if (!verification.verified || !verification.registrationInfo || !verification.registrationInfo.userVerified) {
        const strike = await recordAdminAuthStrike({
          ip,
          deviceHash,
          reason: 'Biometric userVerification check failed during Master enrollment',
          path: req.originalUrl,
        });
        return res.status(strike.bannedNow ? 403 : 401).json({
          error: 'Hardware biometric verification failed (Face ID / Fingerprint required).',
        });
      }

      const info = verification.registrationInfo;
      const now = new Date().toISOString();
      const recoveryKey = 'EE-OP-' + crypto.randomBytes(12).toString('hex').toUpperCase();
      const { hash: passHash, salt: passSalt } = hashPassword(pending.tempPasscode || crypto.randomBytes(24).toString('hex'));
      const { hash: recHash, salt: recSalt } = hashPassword(recoveryKey);

      const passkeyRecord = {
        id: info.credential.id,
        publicKeyBase64: Buffer.from(info.credential.publicKey).toString('base64'),
        counter: info.credential.counter,
        transports: info.credential.transports,
        deviceLabel: parsed.data.deviceLabel?.trim() || pending.deviceLabel || 'Primary Owner Device',
        deviceFingerprintHash: deviceHash || 'unbound',
        userVerified: info.userVerified,
        credentialDeviceType: info.credentialDeviceType,
        credentialBackedUp: info.credentialBackedUp,
        createdAt: now,
        lastUsedAt: now,
      };

      await updateAdminSettings((s) => {
        s.adminPasscodeHash = passHash;
        s.adminPasscodeSalt = passSalt;
        s.recoveryCodeHash = recHash;
        s.recoveryCodeSalt = recSalt;
        s.masterEmail = pending.tempEmail;
        s.passkeys = [passkeyRecord];
        s.masterEnrollmentLocked = true;
      });

      await recordSecurityEvent({
        severity: 'LOW',
        type: 'MASTER_BIOMETRIC_ENROLLED',
        ipAddress: ip,
        deviceFingerprintHash: deviceHash,
        path: req.originalUrl,
        details: `Master Operator enrolled hardware passkey "${passkeyRecord.deviceLabel}" and locked enrollment.`,
        actionTaken: 'LOGGED',
      });

      const token = await createTrackedAdminSession(req, {
        adminLabel: `Master Operator (${passkeyRecord.deviceLabel})`,
        credentialId: passkeyRecord.id,
      });

      return res.status(201).json({
        token,
        recoveryKey,
        passkey: {
          id: passkeyRecord.id,
          deviceLabel: passkeyRecord.deviceLabel,
          credentialDeviceType: passkeyRecord.credentialDeviceType,
          createdAt: passkeyRecord.createdAt,
        },
      });
    } catch {
      await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Malformed or forged WebAuthn attestation during enrollment',
        path: req.originalUrl,
      });
      return res.status(401).json({ error: 'Biometric attestation could not be verified for this origin.' });
    }
  }
);

// 2) Automatic / 1-Tap Biometric Recognition Authentication
apiRouter.post(
  '/admin/passkey/auth-options',
  strictAdminAuthRateLimiter,
  async (req: Request, res: Response) => {
    const ip = getRequestIp(req);
    const deviceHash = getDeviceFingerprintHash(req);
    const passkeys = getAdminPasskeys();

    if (passkeys.length === 0) {
      return res.status(400).json({ error: 'No biometric passkeys enrolled yet.' });
    }

    const { rpID, expectedOrigin } = resolveWebAuthnRp(req);
    const options = await generateAuthenticationOptions({
      rpID,
      timeout: 90_000,
      userVerification: 'required',
      allowCredentials: passkeys.map((p) => ({
        id: p.id,
        transports: p.transports,
      })),
    });

    const challengeId = 'waa_' + crypto.randomUUID();
    pendingWebAuthnChallenges.set(challengeId, {
      challengeId,
      challenge: options.challenge,
      purpose: 'AUTH',
      ip,
      deviceHash: deviceHash || '',
      rpID,
      expectedOrigin,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    return res.json({ challengeId, options });
  }
);

apiRouter.post(
  '/admin/passkey/auth-verify',
  strictAdminAuthRateLimiter,
  async (req: Request, res: Response) => {
    const ip = getRequestIp(req);
    const deviceHash = getDeviceFingerprintHash(req);
    const parsed = PasskeyVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid biometric verification payload.' });
    }

    const pending = consumeChallenge(parsed.data.challengeId, 'AUTH', ip, deviceHash);
    if (!pending) {
      return res.status(400).json({ error: 'Biometric challenge expired, device mismatched, or already used.' });
    }

    const authResp = parsed.data.response as unknown as AuthenticationResponseJSON;
    const passkeys = getAdminPasskeys();
    const matched = passkeys.find((p) => p.id === authResp.id);

    if (!matched) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Unknown or spoofed biometric credential ID presented at Admin login',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow
          ? 'Permanently banned after unrecognized credential attempts.'
          : 'Unrecognized biometric credential.',
        banned: strike.bannedNow,
      });
    }

    try {
      const verification = await verifyAuthenticationResponse({
        response: authResp,
        expectedChallenge: pending.challenge,
        expectedOrigin: pending.expectedOrigin,
        expectedRPID: pending.rpID,
        requireUserVerification: true,
        credential: {
          id: matched.id,
          publicKey: new Uint8Array(Buffer.from(matched.publicKeyBase64, 'base64')),
          counter: matched.counter,
          transports: matched.transports,
        },
      });

      if (!verification.verified || !verification.authenticationInfo.userVerified) {
        const strike = await recordAdminAuthStrike({
          ip,
          deviceHash,
          reason: 'Biometric signature or Face ID / Fingerprint userVerification failed',
          path: req.originalUrl,
        });
        return res.status(strike.bannedNow ? 403 : 401).json({
          error: strike.bannedNow
            ? 'Permanently banned after repeated failed biometric checks.'
            : 'Biometric verification failed.',
          banned: strike.bannedNow,
        });
      }

      const newCounter = verification.authenticationInfo.newCounter;
      if (matched.counter > 0 && newCounter <= matched.counter) {
        await revokeAllAdminSessions();
        await recordAdminAuthStrike({
          ip,
          deviceHash,
          reason: `Cloned or replayed biometric authenticator counter detected (${newCounter} <= ${matched.counter})`,
          path: req.originalUrl,
          immediateBan: true,
        });
        return res.status(403).json({
          error: 'Cloned authenticator counter detected. All sessions revoked and device permanently banned.',
          banned: true,
        });
      }

      matched.counter = newCounter;
      matched.lastUsedAt = new Date().toISOString();
      await upsertAdminPasskey(matched);

      const token = await createTrackedAdminSession(req, {
        adminLabel: `Master Operator (${matched.deviceLabel})`,
        credentialId: matched.id,
      });

      return res.json({
        token,
        recognizedDevice: matched.deviceLabel,
      });
    } catch {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Cryptographic assertion verification error on Admin biometric login',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow
          ? 'Permanently banned after repeated invalid biometric assertions.'
          : 'Biometric signature verification failed.',
        banned: strike.bannedNow,
      });
    }
  }
);

// 3) Emergency Backup Recovery Login (requires passcode + recovery key + optional ownerSeal)
const AdminRecoveryLoginSchema = z.object({
  passcode: z.string().min(6).max(128),
  recoveryKey: z.string().max(128).optional(),
  email: z.string().max(120).optional(),
  ownerSeal: z.string().max(160).optional(),
});

apiRouter.post(
  '/admin/auth/recovery-login',
  strictAdminAuthRateLimiter,
  async (req: Request, res: Response) => {
    const ip = getRequestIp(req);
    const deviceHash = getDeviceFingerprintHash(req);
    const parsed = AdminRecoveryLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid recovery credentials format.' });
    }

    if (isEnvOwnerSealConfigured() && !verifyEnvOwnerSeal(parsed.data.ownerSeal || '')) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Invalid ETHIO_ESCROW_OWNER_SEAL during Admin recovery login',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow ? 'Permanently banned.' : 'Invalid Owner Seal or recovery credentials.',
        banned: strike.bannedNow,
      });
    }

    const cfg = getAdminSettings();
    if (isEnvAdminEmailConfigured() && !verifyEnvAdminEmail(parsed.data.email || '')) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Invalid operator email during Admin recovery login',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow ? 'Permanently banned.' : 'Invalid recovery credentials.',
        banned: strike.bannedNow,
      });
    }

    const candidatePass = parsed.data.passcode.trim();
    const hasUiPasscode = Boolean(cfg.adminPasscodeHash && cfg.adminPasscodeSalt);
    const uiPassValid = hasUiPasscode
      ? verifyPassword(candidatePass, cfg.adminPasscodeSalt!, cfg.adminPasscodeHash!)
      : false;
    const envPassValid = isEnvAdminPasscodeConfigured() ? verifyEnvAdminPasscode(candidatePass) : false;
    const passOk = uiPassValid || envPassValid;

    const hasRecCode = Boolean(cfg.recoveryCodeHash && cfg.recoveryCodeSalt);
    const recOk =
      !hasRecCode ||
      Boolean(
        parsed.data.recoveryKey &&
          verifyPassword(parsed.data.recoveryKey.trim(), cfg.recoveryCodeSalt!, cfg.recoveryCodeHash!)
      );

    if (!passOk || !recOk) {
      const strike = await recordAdminAuthStrike({
        ip,
        deviceHash,
        reason: 'Failed Admin emergency recovery login attempt',
        path: req.originalUrl,
      });
      return res.status(strike.bannedNow ? 403 : 401).json({
        error: strike.bannedNow
          ? 'Permanently banned after failed Admin recovery attempts.'
          : 'Invalid recovery password or Master Recovery Key.',
        banned: strike.bannedNow,
      });
    }

    await recordSecurityEvent({
      severity: 'HIGH',
      type: 'ADMIN_RECOVERY_LOGIN',
      ipAddress: ip,
      deviceFingerprintHash: deviceHash,
      path: req.originalUrl,
      details: 'Emergency recovery login used to access Operator Admin Console.',
      actionTaken: 'LOGGED',
    });

    const token = await createTrackedAdminSession(req, {
      adminLabel: 'Master Operator (Recovery)',
    });
    return res.json({ token });
  }
);

// Legacy bootstrap/login preserved strictly for pre-passkey fallback only; blocked once biometrics or env secrets are set
const AdminBootstrapSchema = z.object({
  passcode: z.string().min(12).max(128),
  ownerSeal: z.string().max(160).optional(),
});

apiRouter.post('/admin/bootstrap', strictAdminAuthRateLimiter, async (req: Request, res: Response) => {
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);
  const cfg = getAdminSettings();
  if (
    isEnvAdminPasscodeConfigured() ||
    isEnvAdminEmailConfigured() ||
    isEnvOwnerSealConfigured() ||
    cfg.masterEnrollmentLocked ||
    (cfg.passkeys && cfg.passkeys.length > 0) ||
    (cfg.adminPasscodeHash && cfg.adminPasscodeSalt)
  ) {
    await recordAdminAuthStrike({
      ip,
      deviceHash,
      reason: 'Unauthorized legacy Admin bootstrap probe after owner lock or env protection',
      path: req.originalUrl,
      immediateBan: true,
    });
    return res.status(403).json({ error: 'Admin access is locked to Owner enrollment. Device permanently banned.', banned: true });
  }

  const parsed = AdminBootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Admin password must be at least 12 characters.' });
  }
  const { hash, salt } = hashPassword(parsed.data.passcode.trim());
  await updateAdminSettings((s) => {
    s.adminPasscodeHash = hash;
    s.adminPasscodeSalt = salt;
    s.masterEnrollmentLocked = true;
  });
  const token = await createTrackedAdminSession(req, { adminLabel: 'Solo Operator Admin' });
  return res.status(201).json({ token });
});

const AdminPatternLoginSchema = z.object({
  pattern: z.array(z.number().int().min(0).max(8)).min(5).max(9),
});

apiRouter.post('/admin/pattern-login', strictAdminAuthRateLimiter, async (req: Request, res: Response) => {
  syncStoreFromDisk();
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);
  const cfg = getAdminSettings();
  const activeLevel = cfg.adminSecurityLevel || 'OPEN';
  if (activeLevel !== 'PATTERN') {
    return res.status(403).json({
      error: 'Pattern lock is not active right now. Sign in with your current Admin lock method.',
    });
  }

  const parsed = AdminPatternLoginSchema.safeParse(req.body);
  if (!parsed.success || new Set(parsed.data.pattern).size !== parsed.data.pattern.length) {
    return res.status(400).json({ error: 'Draw a valid pattern connecting at least 5 dots.' });
  }

  if (!cfg.adminPatternHash || !cfg.adminPatternSalt) {
    return res.status(403).json({
      error: 'Pattern lock is not set up yet. Unlock with your backup password instead.',
    });
  }

  const patternKey = parsed.data.pattern.join('-');
  const patternOk = verifyPassword(patternKey, cfg.adminPatternSalt, cfg.adminPatternHash);
  if (!patternOk) {
    const strike = await recordAdminAuthStrike({
      ip,
      deviceHash,
      reason: 'Invalid Admin draw pattern',
      path: req.originalUrl,
    });
    return res.status(strike.bannedNow ? 403 : 401).json({
      error: strike.bannedNow
        ? 'Too many wrong patterns. Try again later or contact recovery.'
        : 'Wrong pattern. Try again or tap "Use backup password instead".',
      banned: strike.bannedNow,
    });
  }

  const token = await createTrackedAdminSession(req, {
    adminLabel: 'Master Operator (Pattern Lock)',
  });
  return res.json({ token });
});

const AdminLoginSchema = z.object({
  passcode: z.string().min(1).max(128),
  email: z.string().max(120).optional(),
  ownerSeal: z.string().max(160).optional(),
});

apiRouter.post('/admin/login', strictAdminAuthRateLimiter, async (req: Request, res: Response) => {
  syncStoreFromDisk();
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);
  const cfg = getAdminSettings();
  const level = cfg.adminSecurityLevel || 'OPEN';

  const parsed = AdminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter your Admin password.' });
  }

  // Email verification enforced in BIOMETRIC / FORTRESS levels when configured
  const emailRequired = level === 'FORTRESS' || level === 'BIOMETRIC';
  if (emailRequired && isEnvAdminEmailConfigured() && !verifyEnvAdminEmail(parsed.data.email || '')) {
    const strike = await recordAdminAuthStrike({
      ip,
      deviceHash,
      reason: 'Invalid Operator Email on Admin login',
      path: req.originalUrl,
    });
    return res.status(strike.bannedNow ? 403 : 401).json({
      error: strike.bannedNow ? 'Too many failed attempts.' : 'Operator email does not match configured owner email.',
      banned: strike.bannedNow,
    });
  }

  // When Admin switches off "Any Device" mode in BIOMETRIC/FORTRESS and has passkeys enrolled,
  // password-only login is blocked to enforce strict approved-device-only access (use passkey or recovery key).
  if (
    cfg.allowAnyAdminDevice === false &&
    (level === 'BIOMETRIC' || level === 'FORTRESS') &&
    (cfg.passkeys || []).length > 0
  ) {
    await recordAdminAuthStrike({
      ip,
      deviceHash,
      reason: 'Password-only login blocked while Approved Devices Only lock is active',
      path: req.originalUrl,
    });
    return res.status(403).json({
      error:
        'Approved Devices Only mode is turned on. Sign in with Face ID / Fingerprint on an approved device, or use your backup Recovery Key.',
    });
  }

  // Hardware Owner Seal enforced strictly in FORTRESS level
  if (level === 'FORTRESS' && isEnvOwnerSealConfigured() && !verifyEnvOwnerSeal(parsed.data.ownerSeal || '')) {
    const strike = await recordAdminAuthStrike({
      ip,
      deviceHash,
      reason: 'Invalid Owner Seal on Admin login',
      path: req.originalUrl,
    });
    return res.status(strike.bannedNow ? 403 : 401).json({
      error: strike.bannedNow ? 'Too many failed attempts.' : 'Invalid Owner Seal or password.',
      banned: strike.bannedNow,
    });
  }

  const candidatePass = parsed.data.passcode.trim();
  const hasUiPasscode = Boolean(cfg.adminPasscodeHash && cfg.adminPasscodeSalt);
  const uiPassValid = hasUiPasscode
    ? verifyPassword(candidatePass, cfg.adminPasscodeSalt!, cfg.adminPasscodeHash!)
    : false;
  const envPassValid = isEnvAdminPasscodeConfigured() ? verifyEnvAdminPasscode(candidatePass) : false;

  if (!hasUiPasscode && !isEnvAdminPasscodeConfigured()) {
    return res.status(403).json({ error: 'Admin password is not configured yet.' });
  }

  // Accept UI-configured passcode OR env passcode cleanly
  if (!uiPassValid && !envPassValid) {
    const strike = await recordAdminAuthStrike({
      ip,
      deviceHash,
      reason: 'Invalid Admin password',
      path: req.originalUrl,
    });
    return res.status(strike.bannedNow ? 403 : 401).json({
      error: strike.bannedNow ? 'Too many failed attempts.' : 'Invalid Admin password.',
      banned: strike.bannedNow,
    });
  }

  const token = await createTrackedAdminSession(req, { adminLabel: 'Master Operator (Passcode)' });
  return res.json({ token });
});

const AdminSecurityLevelUpdateSchema = z.object({
  securityLevel: z.enum(['OPEN', 'PATTERN', 'PASSCODE', 'BIOMETRIC', 'FORTRESS']),
  allowAnyAdminDevice: z.boolean().optional(),
  newPasscode: z.string().min(6).max(128).optional(),
  newPattern: z.array(z.number().int().min(0).max(8)).min(5).max(9).optional(),
  autoLockMinutes: z.number().int().min(0).max(60).optional(),
  ownerEmail: z.string().email().max(120).optional(),
});

apiRouter.post('/admin/security-level', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminSecurityLevelUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Check your lock choice (password min 6 chars, pattern min 5 dots).',
    });
  }

  const cfg = getAdminSettings();
  const previousLevel = cfg.adminSecurityLevel || 'OPEN';
  const targetLevel = parsed.data.securityLevel;
  const rotatedPasscode = Boolean(parsed.data.newPasscode?.trim());
  const rotatedPattern = Boolean(
    parsed.data.newPattern && new Set(parsed.data.newPattern).size === parsed.data.newPattern.length
  );
  if (parsed.data.newPattern && !rotatedPattern) {
    return res.status(400).json({
      error: 'Draw a valid pattern without repeating dots (at least 5 dots).',
    });
  }
  const hasExistingPass =
    Boolean(cfg.adminPasscodeHash && cfg.adminPasscodeSalt) || isEnvAdminPasscodeConfigured();
  const hasExistingPattern = Boolean(cfg.adminPatternHash && cfg.adminPatternSalt);

  if (targetLevel !== 'OPEN' && !rotatedPasscode && !hasExistingPass) {
    return res.status(400).json({
      error: 'Set a backup Admin password (min 6 characters) before locking so you can never get locked out.',
    });
  }
  if (targetLevel === 'PATTERN' && !rotatedPattern && !hasExistingPattern) {
    return res.status(400).json({
      error: 'Draw and confirm your pattern (at least 5 dots) before turning on Pattern Lock.',
    });
  }

  const updated = await updateAdminSettings((s) => {
    if (parsed.data.newPasscode?.trim()) {
      const { hash, salt } = hashPassword(parsed.data.newPasscode.trim());
      s.adminPasscodeHash = hash;
      s.adminPasscodeSalt = salt;
    }
    if (parsed.data.newPattern && rotatedPattern) {
      const { hash, salt } = hashPassword(parsed.data.newPattern.join('-'));
      s.adminPatternHash = hash;
      s.adminPatternSalt = salt;
      s.adminPatternLength = parsed.data.newPattern.length;
    }
    if (parsed.data.autoLockMinutes !== undefined) {
      s.adminAutoLockMinutes = parsed.data.autoLockMinutes;
    } else if (targetLevel !== 'OPEN' && s.adminAutoLockMinutes === undefined) {
      s.adminAutoLockMinutes = 5;
    }
    if (parsed.data.ownerEmail?.trim()) {
      s.masterEmail = parsed.data.ownerEmail.trim().toLowerCase();
    }
    if (parsed.data.allowAnyAdminDevice !== undefined) {
      s.allowAnyAdminDevice = parsed.data.allowAnyAdminDevice;
    }
    s.adminSecurityLevel = targetLevel;
  });

  // When hardening from OPEN or rotating password/pattern, kick out all other old sessions
  // and immediately return a fresh token so the Admin's current phone never gets locked out.
  let freshToken: string | undefined;
  let revokedOthers = 0;
  if (
    (targetLevel !== 'OPEN' && previousLevel === 'OPEN') ||
    rotatedPasscode ||
    rotatedPattern ||
    parsed.data.allowAnyAdminDevice === false
  ) {
    freshToken = await createTrackedAdminSession(req, {
      adminLabel: `Admin (${targetLevel})`,
    });
    revokedOthers = await revokeOtherAdminSessions(verifyAdminAuthToken(freshToken).payload?.jti || '');
  }

  await recordSecurityEvent({
    severity: targetLevel === 'OPEN' ? 'HIGH' : 'LOW',
    type: 'ADMIN_SECURITY_LEVEL_CHANGED',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Admin security set to ${targetLevel}, anyDevice=${updated.allowAnyAdminDevice !== false}, autoLock=${updated.adminAutoLockMinutes ?? 5}m, rotatedPassword=${rotatedPasscode}, rotatedPattern=${rotatedPattern}, revokedOtherSessions=${revokedOthers}.`,
    actionTaken: 'LOGGED',
  });

  return res.json({
    settings: sanitizeAdminSettings(updated),
    token: freshToken,
    revokedOthers,
    adminSessions: listActiveAdminSessions(),
  });
});

apiRouter.post('/admin/recovery-key/rotate', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const rawKey = `EE-REC-${crypto.randomBytes(4).toString('hex').toUpperCase()}-${crypto
    .randomBytes(4)
    .toString('hex')
    .toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const { hash, salt } = hashPassword(rawKey);
  const updated = await updateAdminSettings((s) => {
    s.recoveryCodeHash = hash;
    s.recoveryCodeSalt = salt;
  });
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_RECOVERY_KEY_ROTATED',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: 'Admin generated a new one-time backup recovery key.',
    actionTaken: 'LOGGED',
  });
  return res.json({
    recoveryKey: rawKey,
    settings: sanitizeAdminSettings(updated),
  });
});

apiRouter.post('/admin/logout', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  if (req.admin?.jti) {
    await revokeAdminSession(req.admin.jti);
  }
  return res.json({ locked: true });
});

apiRouter.get('/admin/dashboard', requireAdmin, async (_req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const raw = getAdminSettings();
  return res.json({
    settings: sanitizeAdminSettings(raw),
    users: listAllUsersForAdmin(),
    escrows: listAllEscrows(),
    feeRevenues: listFeeRevenues(),
    passkeys: sanitizePasskeysForClient(raw),
    bannedEntities: listBannedEntities(),
    securityEvents: listSecurityEvents(),
    p2pOffers: listAllP2POffersForAdmin(),
    withdrawals: listAllWithdrawalsForAdmin(),
    cryptoTransfers: listAllCryptoTransfersForAdmin(),
    depositIntents: listAllDepositIntentsForAdmin(100),
    smsEvents: listSmsBridgeEventsForAdmin(),
    adminSessions: listActiveAdminSessions(),
    liveActivity: listGlobalActivityForAdmin(120),
    dbDiagnostics: getAdminDatabaseDiagnostics(),
    depositNetworks: getConfiguredDepositNetworks(true),
  });
});

const SettleWithdrawalSchema = z.object({
  action: z.enum(['MARK_PAID', 'REFUND']),
  payoutTxRef: z.string().max(160).optional(),
  reason: z.string().max(240).optional(),
});

apiRouter.post('/admin/withdrawals/:id/settle', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const parsed = SettleWithdrawalSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid withdrawal settlement action.' });
  }
  try {
    const { withdrawal } = await settleWithdrawalByAdmin({
      withdrawalId: req.params.id,
      action: parsed.data.action,
      payoutTxRef: parsed.data.payoutTxRef,
      reason: parsed.data.reason,
    });
    if (parsed.data.action === 'MARK_PAID') {
      await recordSecurityEvent({
        type: 'ADMIN_WITHDRAWAL_PAID',
        severity: 'LOW',
        userId: withdrawal.userId,
        ipAddress: getRequestIp(req),
        path: req.originalUrl,
        actionTaken: 'LOGGED',
        details: `Admin marked withdrawal ${withdrawal.id} PAID (${withdrawal.amount} ${withdrawal.currency}), ref ${withdrawal.payoutTxRef}`,
      });
      notifyUserTelegram(
        withdrawal.userId,
        `Ethio-Escrow Payout Sent: Your withdrawal (${withdrawal.id}) of ${withdrawal.amount} ${withdrawal.currency} has been sent.\nRef/TX: ${withdrawal.payoutTxRef}`
      );
    } else {
      const refundedAmt = withdrawal.grossAmount ?? withdrawal.amount + (withdrawal.feeAmount ?? 0);
      await recordSecurityEvent({
        type: 'ADMIN_WITHDRAWAL_REFUNDED',
        severity: 'LOW',
        userId: withdrawal.userId,
        ipAddress: getRequestIp(req),
        path: req.originalUrl,
        actionTaken: 'LOGGED',
        details: `Admin refunded withdrawal ${withdrawal.id} (+${refundedAmt} ${withdrawal.currency} gross). Reason: ${withdrawal.refundReason || 'Returned by operator'}`,
      });
      notifyUserTelegram(
        withdrawal.userId,
        `Ethio-Escrow Withdrawal Refunded: ${refundedAmt} ${withdrawal.currency} (${withdrawal.id}) was returned to your available balance. Reason: ${withdrawal.refundReason || 'Returned by operator'}.`
      );
    }
    return res.json({
      withdrawal,
      withdrawals: listAllWithdrawalsForAdmin(),
      cryptoTransfers: listAllCryptoTransfersForAdmin(),
      feeRevenues: listFeeRevenues(),
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Withdrawal not found.' });
    if (code === 'ALREADY_SETTLED') return res.status(409).json({ error: 'Withdrawal is already paid or refunded.' });
    if (code === 'DUPLICATE_PAYOUT_REF') {
      return res.status(409).json({ error: 'That TXID or bank reference was already used on another paid withdrawal. Check carefully before marking paid.' });
    }
    if (code === 'PAYOUT_REF_REQUIRED') {
      return res.status(400).json({ error: 'Enter the real outbound blockchain TXID or bank reference (min 4 characters).' });
    }
    if (code === 'STATE_CONFLICT') {
      return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh Withdrawals before settling.' });
    }
    if (code === 'DATABASE_WRITE_FAILED') {
      return res.status(503).json({ error: 'Database is temporarily busy. Nothing was changed—try again in a moment.' });
    }
    return res.status(500).json({ error: 'Unable to settle withdrawal.' });
  }
});

const AdminManualCreditDepositSchema = z.object({
  txHash: z.string().min(8).max(240),
  creditedAmount: z.number().finite().positive(),
  actualNetwork: z.enum(CRYPTO_NETWORKS).optional(),
  reason: z.string().max(240).optional(),
});

apiRouter.post('/admin/deposits/:intentId/credit', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const parsed = AdminManualCreditDepositSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide a valid TXID (min 8 chars) and positive verified amount.' });
  }
  const cleanTx = extractTxHashFromInput(parsed.data.txHash);
  try {
    const { intent, user: creditedUser } = await completeDepositIntentByAdmin({
      intentId: req.params.intentId,
      txHash: cleanTx,
      creditedAmount: parsed.data.creditedAmount,
      actualNetwork: parsed.data.actualNetwork,
    });
    await recordSecurityEvent({
      type: 'ADMIN_DEPOSIT_MANUAL_CREDIT',
      severity: 'LOW',
      userId: creditedUser.id,
      ipAddress: getRequestIp(req),
      path: req.originalUrl,
      actionTaken: 'LOGGED',
      details: `Admin manually credited deposit ${intent.id} (${creditedUser.identifier}): +${intent.creditedAmount} ${intent.currency} (${intent.network}), TX ${intent.txHash}${parsed.data.reason ? ` · Note: ${parsed.data.reason.trim()}` : ''}`,
    });
    notifyUserTelegram(
      creditedUser.id,
      `Ethio-Escrow Deposit Credited: +${intent.creditedAmount} ${intent.currency} on ${intent.network} (${intent.id}) was verified and credited to your balance by Admin.\nTX: ${intent.txHash}`
    );
    return res.json({
      intent,
      depositIntents: listAllDepositIntentsForAdmin(100),
      cryptoTransfers: listAllCryptoTransfersForAdmin(),
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'INTENT_NOT_FOUND' || code === 'USER_NOT_FOUND') {
      return res.status(404).json({ error: 'Deposit instruction not found.' });
    }
    if (code === 'ALREADY_CREDITED') {
      return res.status(409).json({ error: 'This deposit instruction has already been credited.' });
    }
    if (code === 'DUPLICATE_TX_HASH') {
      return res.status(409).json({ error: 'That TXID has already been used/credited on another deposit or trade.' });
    }
    if (code === 'INVALID_TX_HASH' || code === 'INVALID_AMOUNT') {
      return res.status(400).json({ error: 'Provide a valid TXID and positive verified amount.' });
    }
    if (code === 'STATE_CONFLICT') {
      return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh Deposits before crediting.' });
    }
    if (code === 'DATABASE_WRITE_FAILED') {
      return res.status(503).json({ error: 'Database is temporarily busy. Nothing was credited—try again in a moment.' });
    }
    return res.status(500).json({ error: 'Unable to manually credit deposit.' });
  }
});

apiRouter.get('/admin/activity', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 10), 300) : 150;
  return res.json({
    activity: listGlobalActivityForAdmin(limit),
    syncedAt: new Date().toISOString(),
  });
});

apiRouter.get('/admin/database/stats', requireAdmin, async (_req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  return res.json(getAdminDatabaseDiagnostics());
});

const AdminDbExportQuerySchema = z.object({
  dataset: z.enum(['all', 'users', 'support', 'escrows', 'incidents', 'withdrawals', 'security']).default('all'),
  format: z.enum(['json', 'csv']).default('csv'),
});

apiRouter.get('/admin/database/export', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const parsed = AdminDbExportQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid export dataset or format.' });
  }
  const out = exportAdminDatabase(parsed.data.dataset, parsed.data.format);
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_DATABASE_EXPORT',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Operator exported ${parsed.data.dataset} (${parsed.data.format.toUpperCase()}).`,
    actionTaken: 'LOGGED',
  });
  res.setHeader('Content-Type', out.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
  return res.send(out.body);
});

apiRouter.get('/admin/security', requireAdmin, async (_req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const raw = getAdminSettings();
  return res.json({
    passkeys: sanitizePasskeysForClient(raw),
    bannedEntities: listBannedEntities(),
    securityEvents: listSecurityEvents(),
    adminSessions: listActiveAdminSessions(),
  });
});

// Enroll additional trusted hardware device while authenticated as Master Operator
const AddPasskeyOptionsSchema = z.object({
  deviceLabel: z.string().min(2).max(60),
});

apiRouter.post(
  '/admin/passkeys/add-options',
  requireAdmin,
  async (req: AuthedAdminRequest, res: Response) => {
    const parsed = AddPasskeyOptionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a device label (e.g., iPhone 16 Face ID).' });
    }
    const cfg = getAdminSettings();
    const passkeys = cfg.passkeys || [];
    const { rpID, expectedOrigin } = resolveWebAuthnRp(req);
    const options = await generateRegistrationOptions({
      rpName: 'Ethio-Escrow Master Operator',
      rpID,
      userName: cfg.masterEmail || 'master-operator@ethio-escrow',
      userDisplayName: 'Ethio-Escrow Owner',
      timeout: 90_000,
      attestationType: 'none',
      excludeCredentials: passkeys.map((p) => ({ id: p.id, transports: p.transports })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
      },
    });
    const challengeId = 'wad_' + crypto.randomUUID();
    pendingWebAuthnChallenges.set(challengeId, {
      challengeId,
      challenge: options.challenge,
      purpose: 'ADD_DEVICE',
      ip: getRequestIp(req),
      deviceHash: getDeviceFingerprintHash(req) || '',
      rpID,
      expectedOrigin,
      expiresAt: Date.now() + 5 * 60 * 1000,
      deviceLabel: parsed.data.deviceLabel.trim(),
    });
    return res.json({ challengeId, options });
  }
);

apiRouter.post(
  '/admin/passkeys/add-verify',
  requireAdmin,
  async (req: AuthedAdminRequest, res: Response) => {
    const ip = getRequestIp(req);
    const deviceHash = getDeviceFingerprintHash(req);
    const parsed = PasskeyVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid WebAuthn device enrollment payload.' });
    }
    const pending = consumeChallenge(parsed.data.challengeId, 'ADD_DEVICE', ip, deviceHash);
    if (!pending) {
      return res.status(400).json({ error: 'Device enrollment challenge expired or hardware mismatch.' });
    }
    try {
      const verification = await verifyRegistrationResponse({
        response: parsed.data.response as unknown as RegistrationResponseJSON,
        expectedChallenge: pending.challenge,
        expectedOrigin: pending.expectedOrigin,
        expectedRPID: pending.rpID,
        requireUserVerification: true,
      });
      if (!verification.verified || !verification.registrationInfo || !verification.registrationInfo.userVerified) {
        return res.status(401).json({ error: 'Device biometric verification failed.' });
      }
      const info = verification.registrationInfo;
      const now = new Date().toISOString();
      const rec = {
        id: info.credential.id,
        publicKeyBase64: Buffer.from(info.credential.publicKey).toString('base64'),
        counter: info.credential.counter,
        transports: info.credential.transports,
        deviceLabel: parsed.data.deviceLabel?.trim() || pending.deviceLabel || 'Trusted Backup Device',
        deviceFingerprintHash: deviceHash || 'unbound',
        userVerified: info.userVerified,
        credentialDeviceType: info.credentialDeviceType,
        credentialBackedUp: info.credentialBackedUp,
        createdAt: now,
        lastUsedAt: now,
      };
      await upsertAdminPasskey(rec);
      await recordSecurityEvent({
        severity: 'LOW',
        type: 'TRUSTED_DEVICE_ADDED',
        ipAddress: ip,
        deviceFingerprintHash: deviceHash,
        path: req.originalUrl,
        details: `Master Operator added trusted biometric device "${rec.deviceLabel}".`,
        actionTaken: 'LOGGED',
      });
      return res.status(201).json({ passkeys: sanitizePasskeysForClient(getAdminSettings()) });
    } catch {
      return res.status(400).json({ error: 'Unable to verify new biometric device.' });
    }
  }
);

apiRouter.delete('/admin/passkeys/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const current = getAdminPasskeys();
  if (current.length <= 1) {
    return res.status(400).json({ error: 'Cannot remove your last remaining biometric passkey.' });
  }
  const removed = await removeAdminPasskey(req.params.id);
  if (!removed) {
    return res.status(404).json({ error: 'Passkey not found.' });
  }
  return res.json({ passkeys: sanitizePasskeysForClient(getAdminSettings()) });
});

const AdminBanSchema = z.object({
  type: z.enum(['USER', 'IP', 'DEVICE']),
  value: z.string().min(2).max(200),
  label: z.string().max(120).optional(),
  reason: z.string().min(4).max(300),
});

apiRouter.post('/admin/bans', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminBanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide entity type, target value, and permanent ban reason.' });
  }
  const reason = parsed.data.reason.trim();
  if (parsed.data.type === 'USER') {
    const bannedUser = await banUserAccount(parsed.data.value.trim(), reason);
    if (!bannedUser) {
      return res.status(404).json({ error: 'Target user account not found.' });
    }
  } else {
    await banEntity({
      type: parsed.data.type,
      value: parsed.data.value.trim(),
      label: parsed.data.label?.trim(),
      reason,
    });
  }
  await recordSecurityEvent({
    severity: 'CRITICAL',
    type: 'MANUAL_OPERATOR_PERMANENT_BAN',
    ipAddress: getRequestIp(req),
    userId: parsed.data.type === 'USER' ? parsed.data.value.trim() : undefined,
    path: req.originalUrl,
    details: `Operator permanently banned ${parsed.data.type} (${parsed.data.value}): ${reason}`,
    actionTaken: 'PERMANENT_BAN',
  });
  return res.status(201).json({
    bannedEntities: listBannedEntities(),
    users: listAllUsersForAdmin(),
    securityEvents: listSecurityEvents(),
  });
});

apiRouter.delete('/admin/bans/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const ok = await unbanEntity(req.params.id);
  if (!ok) {
    return res.status(404).json({ error: 'Ban record not found.' });
  }
  return res.json({
    bannedEntities: listBannedEntities(),
    users: listAllUsersForAdmin(),
  });
});

const AdminSettingsUpdateSchema = z.object({
  defaultSettlementMode: z.enum(['DIRECT_P2P', 'OPERATOR_HOLDING']).optional(),
  allowUserModeSelection: z.boolean().optional(),
  cryptoSellerFeeRate: z.number().min(0).max(0.25).optional(),
  externalTransferFeeRate: z.number().min(0).max(0.25).optional(),
  platformFrozen: z.boolean().optional(),
  platformFreezeReason: z.string().max(300).optional(),
  allowSandboxDemo: z.boolean().optional(),
  activeHoldingAccountId: z.string().min(3).max(80).optional(),
});

apiRouter.patch('/admin/settings', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminSettingsUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid Admin settings payload.' });
  }
  const wasFrozen = Boolean(getAdminSettings().platformFrozen);
  const updated = await updateAdminSettings((s) => {
    if (parsed.data.defaultSettlementMode !== undefined) {
      s.defaultSettlementMode = parsed.data.defaultSettlementMode;
    }
    if (parsed.data.allowUserModeSelection !== undefined) {
      s.allowUserModeSelection = parsed.data.allowUserModeSelection;
    }
    if (parsed.data.cryptoSellerFeeRate !== undefined) {
      s.cryptoSellerFeeRate = Number(parsed.data.cryptoSellerFeeRate.toFixed(5));
      s.feePolicyVersion = Math.max(s.feePolicyVersion || 0, 5);
    }
    if (parsed.data.externalTransferFeeRate !== undefined) {
      s.externalTransferFeeRate = Number(parsed.data.externalTransferFeeRate.toFixed(5));
      s.feePolicyVersion = Math.max(s.feePolicyVersion || 0, 5);
    }
    if (parsed.data.platformFrozen !== undefined) {
      s.platformFrozen = parsed.data.platformFrozen;
    }
    if (parsed.data.platformFreezeReason !== undefined) {
      s.platformFreezeReason = parsed.data.platformFreezeReason.trim();
    }
    if (parsed.data.allowSandboxDemo !== undefined) {
      s.allowSandboxDemo = parsed.data.allowSandboxDemo;
    }
    if (parsed.data.activeHoldingAccountId) {
      const target = s.holdingAccounts.find((a) => a.id === parsed.data.activeHoldingAccountId);
      if (target) {
        s.activeHoldingAccountId = target.id;
        s.holdingAccounts.forEach((a) => {
          if (a.id === target.id) a.isActive = true;
          else if (a.rail === target.rail) a.isActive = false;
        });
      }
    }
  });

  if (parsed.data.platformFrozen !== undefined && parsed.data.platformFrozen !== wasFrozen) {
    await recordSecurityEvent({
      severity: parsed.data.platformFrozen ? 'CRITICAL' : 'LOW',
      type: parsed.data.platformFrozen ? 'PLATFORM_EMERGENCY_FREEZE_ENABLED' : 'PLATFORM_EMERGENCY_FREEZE_LIFTED',
      ipAddress: getRequestIp(req),
      deviceFingerprintHash: getDeviceFingerprintHash(req),
      path: req.originalUrl,
      details: parsed.data.platformFrozen
        ? `Operator enabled global emergency freeze: ${updated.platformFreezeReason || 'Operator hold'}`
        : 'Operator lifted global platform freeze.',
      actionTaken: 'LOGGED',
    });
  }

  return res.json({ settings: sanitizeAdminSettings(updated) });
});

const CreateHoldingAccountSchema = z.object({
  label: z.string().min(2).max(80),
  rail: z.enum(PAYMENT_RAILS),
  accountName: z.string().min(2).max(80),
  accountNumber: z.string().min(4).max(120),
  notes: z.string().max(240).optional(),
  makeActive: z.boolean().default(true),
});

apiRouter.post('/admin/holding-accounts', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = CreateHoldingAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide label, rail, account holder name, and account number.' });
  }
  const newAcc: OperatorHoldingAccount = {
    id: 'hold_' + crypto.randomUUID().slice(0, 8),
    label: parsed.data.label.trim(),
    rail: parsed.data.rail,
    accountName: parsed.data.accountName.trim(),
    accountNumber: parsed.data.accountNumber.trim(),
    notes: parsed.data.notes?.trim() || undefined,
    isActive: parsed.data.makeActive,
    createdAt: new Date().toISOString(),
  };

  const updated = await updateAdminSettings((s) => {
    if (parsed.data.makeActive) {
      s.holdingAccounts.forEach((a) => {
        if (a.rail === newAcc.rail) a.isActive = false;
      });
      s.activeHoldingAccountId = newAcc.id;
    }
    s.holdingAccounts.unshift(newAcc);
  });

  return res.status(201).json({ account: newAcc, settings: sanitizeAdminSettings(updated) });
});

const UpdateHoldingAccountSchema = z.object({
  label: z.string().min(2).max(80).optional(),
  rail: z.enum(PAYMENT_RAILS).optional(),
  accountName: z.string().min(2).max(80).optional(),
  accountNumber: z.string().min(4).max(120).optional(),
  notes: z.string().max(240).optional(),
  isActive: z.boolean().optional(),
});

apiRouter.patch('/admin/holding-accounts/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = UpdateHoldingAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid holding account update fields.' });
  }

  let found = false;
  const updated = await updateAdminSettings((s) => {
    const acc = s.holdingAccounts.find((a) => a.id === req.params.id);
    if (!acc) return;
    found = true;
    if (parsed.data.label !== undefined) acc.label = parsed.data.label.trim();
    if (parsed.data.rail !== undefined) acc.rail = parsed.data.rail;
    if (parsed.data.accountName !== undefined) acc.accountName = parsed.data.accountName.trim();
    if (parsed.data.accountNumber !== undefined) acc.accountNumber = parsed.data.accountNumber.trim();
    if (parsed.data.notes !== undefined) acc.notes = parsed.data.notes.trim() || undefined;
    if (parsed.data.isActive !== undefined) {
      acc.isActive = parsed.data.isActive;
      if (parsed.data.isActive) {
        s.holdingAccounts.forEach((other) => {
          if (other.id !== acc.id && other.rail === acc.rail) other.isActive = false;
        });
        s.activeHoldingAccountId = acc.id;
      }
    }
  });

  if (!found) {
    return res.status(404).json({ error: 'Holding account not found.' });
  }
  return res.json({ settings: sanitizeAdminSettings(updated) });
});

const FeeWalletNetworkEnum = z.enum([
  'POLYGON',
  'ARBITRUM',
  'BASE',
  'ETHEREUM',
  'BSC',
  'TRON_TRC20',
  'BITCOIN',
  'TON',
  'SOLANA',
]);

const CreateFeeWalletSchema = z.object({
  label: z.string().trim().min(2).max(80),
  currency: z.enum(['USDT', 'USDC', 'ETH', 'BTC']),
  network: FeeWalletNetworkEnum,
  address: z.string().trim().min(10).max(160),
  notes: z.string().trim().max(240).optional(),
  isActive: z.boolean().optional(),
});

apiRouter.post('/admin/fee-wallets', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = CreateFeeWalletSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Fill in label, coin, network, and a valid crypto address.' });
  }
  const { label, currency, network, address, notes } = parsed.data;
  if (!isAssetCompatibleWithNetwork(currency, network)) {
    return res.status(400).json({
      error: `${currency} cannot be received on the ${network} network. Pick the matching network.`,
    });
  }
  const check = validateAndNormalizeCryptoAddress(address, network);
  if (!check.valid || !check.normalizedAddress) {
    return res.status(400).json({
      error: check.reason || `Invalid ${network} wallet address format.`,
    });
  }

  const wallet: FeeCollectionWallet = {
    id: 'fw_' + crypto.randomUUID().slice(0, 8),
    label,
    currency,
    network,
    address: check.normalizedAddress,
    notes: notes || undefined,
    isActive: parsed.data.isActive ?? true,
    createdAt: new Date().toISOString(),
  };

  const updated = await updateAdminSettings((s) => {
    if (!Array.isArray(s.feeCollectionWallets)) s.feeCollectionWallets = [];
    if (wallet.isActive) {
      s.feeCollectionWallets = s.feeCollectionWallets.map((w) =>
        w.currency === currency && w.network === network ? { ...w, isActive: false } : w
      );
    }
    s.feeCollectionWallets.unshift(wallet);
  });

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_FEE_WALLET_ADDED',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Admin added fee wallet "${label}" (${currency} · ${network}): ${wallet.address}`,
    actionTaken: 'LOGGED',
  });

  return res.status(201).json({ settings: sanitizeAdminSettings(updated), feeWallet: wallet });
});

const UpdateFeeWalletSchema = z.object({
  label: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(10).max(160).optional(),
  notes: z.string().trim().max(240).optional(),
  isActive: z.boolean().optional(),
});

apiRouter.patch('/admin/fee-wallets/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = UpdateFeeWalletSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid fee wallet update.' });
  }
  const existing = (getAdminSettings().feeCollectionWallets || []).find(
    (w) => w.id === req.params.id
  );
  if (!existing) {
    return res.status(404).json({ error: 'Fee wallet not found.' });
  }

  let normalizedAddress = existing.address;
  if (parsed.data.address !== undefined) {
    const check = validateAndNormalizeCryptoAddress(parsed.data.address, existing.network);
    if (!check.valid || !check.normalizedAddress) {
      return res.status(400).json({
        error: check.reason || `Invalid ${existing.network} wallet address format.`,
      });
    }
    normalizedAddress = check.normalizedAddress;
  }

  const updated = await updateAdminSettings((s) => {
    const list = s.feeCollectionWallets || [];
    if (parsed.data.isActive === true) {
      for (const item of list) {
        if (item.currency === existing.currency && item.network === existing.network) {
          item.isActive = item.id === existing.id;
        }
      }
    }
    const target = list.find((w) => w.id === existing.id);
    if (!target) return;
    if (parsed.data.label !== undefined) target.label = parsed.data.label;
    if (parsed.data.address !== undefined) target.address = normalizedAddress;
    if (parsed.data.notes !== undefined) target.notes = parsed.data.notes || undefined;
    if (parsed.data.isActive !== undefined) target.isActive = parsed.data.isActive;
  });

  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_FEE_WALLET_UPDATED',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Admin updated fee wallet "${existing.label}" (${existing.currency} · ${existing.network})`,
    actionTaken: 'LOGGED',
  });

  return res.json({ settings: sanitizeAdminSettings(updated) });
});

apiRouter.delete('/admin/fee-wallets/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const existing = (getAdminSettings().feeCollectionWallets || []).find(
    (w) => w.id === req.params.id
  );
  if (!existing) {
    return res.status(404).json({ error: 'Fee wallet not found.' });
  }
  const updated = await updateAdminSettings((s) => {
    s.feeCollectionWallets = (s.feeCollectionWallets || []).filter((w) => w.id !== req.params.id);
  });
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_FEE_WALLET_DELETED',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Admin removed fee wallet "${existing.label}" (${existing.currency} · ${existing.network})`,
    actionTaken: 'LOGGED',
  });
  return res.json({ settings: sanitizeAdminSettings(updated) });
});

apiRouter.delete('/admin/holding-accounts/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const current = getAdminSettings();
  if (current.holdingAccounts.length <= 1) {
    return res.status(400).json({ error: 'Keep at least one holding account configured.' });
  }
  if (!current.holdingAccounts.some((a) => a.id === req.params.id)) {
    return res.status(404).json({ error: 'Holding account not found.' });
  }

  const updated = await updateAdminSettings((s) => {
    s.holdingAccounts = s.holdingAccounts.filter((a) => a.id !== req.params.id);
    if (s.activeHoldingAccountId === req.params.id) {
      s.activeHoldingAccountId = s.holdingAccounts[0]?.id;
      if (s.holdingAccounts[0]) s.holdingAccounts[0].isActive = true;
    }
  });

  return res.json({ settings: sanitizeAdminSettings(updated) });
});

const AdminUserSupportSchema = z.object({
  kycTier: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  supportNotes: z.string().max(500).optional(),
  supportProfile: SupportProfileSchema.optional(),
});

apiRouter.patch('/admin/users/:id/support', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminUserSupportSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid user support update payload.' });
  }
  const target = findUserById(req.params.id);
  if (!target) {
    return res.status(404).json({ error: 'User not found.' });
  }

  if (parsed.data.kycTier !== undefined) {
    target.kycTier = parsed.data.kycTier;
  }
  target.supportProfile = {
    ...(target.supportProfile || {}),
    ...(parsed.data.supportProfile || {}),
    supportNotes:
      parsed.data.supportNotes !== undefined
        ? parsed.data.supportNotes.trim()
        : target.supportProfile?.supportNotes,
    updatedAt: new Date().toISOString(),
  };

  await updateUser(target);
  const updatedEntry = listAllUsersForAdmin().find((u) => u.id === target.id);
  return res.json({ user: updatedEntry });
});

apiRouter.get('/admin/users/:id/details', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const dossier = getUserFullDossierForAdmin(req.params.id);
  if (!dossier) {
    return res.status(404).json({ error: 'User not found.' });
  }
  return res.json(dossier);
});

apiRouter.get('/admin/users', requireAdmin, async (_req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  return res.json({ users: listAllUsersForAdmin() });
});

const AdminResetDeviceLockSchema = z.object({
  reason: z.string().max(300).optional(),
});

apiRouter.post('/admin/users/:id/reset-device-lock', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminResetDeviceLockSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid device lock reset payload.' });
  }

  await syncStateFromRemoteIfStale(true);
  const target = findUserById(req.params.id);
  if (!target) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const wasDeviceLocked = Boolean(target.registeredDeviceHash);
  const wasDeviceDnaLocked = Boolean(target.deviceDnaHash);
  const clearedFields: Array<'registeredDeviceHash' | 'deviceDnaHash'> = [];
  if (wasDeviceLocked) clearedFields.push('registeredDeviceHash');
  if (wasDeviceDnaLocked) clearedFields.push('deviceDnaHash');

  const previousDevicePrefix = target.registeredDeviceHash
    ? target.registeredDeviceHash.slice(0, 12)
    : undefined;
  const previousDnaPrefix = target.deviceDnaHash
    ? target.deviceDnaHash.slice(0, 12)
    : undefined;

  delete target.registeredDeviceHash;
  delete target.deviceDnaHash;
  target.tokenVersion = (target.tokenVersion || 1) + 1;
  target.deviceResetCount = (target.deviceResetCount || 0) + 1;

  const reason = parsed.data.reason?.trim();
  const detailParts = [
    clearedFields.length > 0
      ? `cleared ${clearedFields.join(', ')}`
      : 'no active device bindings were set (sessions still rotated)',
  ];
  if (previousDevicePrefix) detailParts.push(`prevDevice=${previousDevicePrefix}...`);
  if (previousDnaPrefix) detailParts.push(`prevDna=${previousDnaPrefix}...`);
  if (reason) detailParts.push(`reason=${reason}`);

  recordUserActivity(
    target,
    'ADMIN_DEVICE_RESET',
    `Admin explicitly reset device lock: ${detailParts.join('; ')}`,
    getRequestIp(req)
  );

  await updateUser(target);
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_DEVICE_LOCK_RESET',
    ipAddress: getRequestIp(req),
    userId: target.id,
    path: req.originalUrl,
    details: `Admin explicitly reset device lock for ${target.fullName} (${target.id}): ${detailParts.join('; ')}`,
    actionTaken: 'LOGGED',
  });

  const updatedEntry = listAllUsersForAdmin().find((u) => u.id === target.id);
  return res.json({
    reset: true,
    userId: target.id,
    wasDeviceLocked,
    wasDeviceDnaLocked,
    clearedFields,
    user: updatedEntry,
  });
});

const AdminUserControlSchema = z.object({
  role: z.enum(['TRADER', 'MERCHANT', 'ARBITRATOR']).optional(),
  kycTier: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  isFrozen: z.boolean().optional(),
  frozenReason: z.string().max(300).optional(),
  revokeSessions: z.boolean().optional(),
  resetDeviceLock: z.boolean().optional(),
  clearStrikesAndCooldown: z.boolean().optional(),
  supportNotes: z.string().max(500).optional(),
});

apiRouter.patch('/admin/users/:id/control', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminUserControlSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid user governance payload.' });
  }
  await syncStateFromRemoteIfStale(true);
  const target = findUserById(req.params.id);
  if (!target) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const actions: string[] = [];
  const clearedFields: Array<'registeredDeviceHash' | 'deviceDnaHash'> = [];
  const wasDeviceLocked = Boolean(target.registeredDeviceHash);
  const wasDeviceDnaLocked = Boolean(target.deviceDnaHash);
  if (parsed.data.role !== undefined) {
    target.role = parsed.data.role;
    actions.push(`role=${target.role}`);
  }
  if (parsed.data.kycTier !== undefined) {
    target.kycTier = parsed.data.kycTier;
    actions.push(`level=${target.kycTier}`);
  }
  if (parsed.data.isFrozen !== undefined) {
    target.isFrozen = parsed.data.isFrozen;
    target.frozenReason = parsed.data.isFrozen
      ? parsed.data.frozenReason?.trim() || 'Paused by Admin.'
      : undefined;
    actions.push(parsed.data.isFrozen ? 'paused account' : 'unpaused account');
  }
  if (parsed.data.revokeSessions) {
    target.tokenVersion = (target.tokenVersion || 1) + 1;
    actions.push('signed out all devices');
  }
  if (parsed.data.resetDeviceLock) {
    if (wasDeviceLocked) clearedFields.push('registeredDeviceHash');
    if (wasDeviceDnaLocked) clearedFields.push('deviceDnaHash');
    delete target.registeredDeviceHash;
    delete target.deviceDnaHash;
    target.tokenVersion = (target.tokenVersion || 1) + 1;
    target.deviceResetCount = (target.deviceResetCount || 0) + 1;
    actions.push(
      clearedFields.length > 0
        ? `reset phone lock (${clearedFields.join(', ')})`
        : 'reset phone lock (no active bindings; sessions rotated)'
    );
  }
  if (parsed.data.clearStrikesAndCooldown) {
    target.spamStrikeTimestamps = [];
    target.strikeCycleHits = [];
    target.tradeCooldownUntil = undefined;
    target.withdrawCooldownUntil = undefined;
    target.withdrawCooldownReason = undefined;
    actions.push('cleared strikes & cooldowns');
  }
  if (parsed.data.supportNotes !== undefined) {
    target.supportProfile = {
      ...(target.supportProfile || {}),
      supportNotes: parsed.data.supportNotes.trim(),
      updatedAt: new Date().toISOString(),
    };
    actions.push('updated support note');
  }

  if (actions.length > 0) {
    recordUserActivity(
      target,
      parsed.data.resetDeviceLock
        ? 'ADMIN_DEVICE_RESET'
        : parsed.data.revokeSessions
        ? 'ADMIN_LOGOUT_ALL'
        : 'ADMIN_UPDATED',
      `Admin action: ${actions.join(', ')}`,
      getRequestIp(req)
    );
  }

  await updateUser(target);
  await recordSecurityEvent({
    severity: parsed.data.isFrozen ? 'HIGH' : 'LOW',
    type: parsed.data.resetDeviceLock
      ? 'ADMIN_DEVICE_LOCK_RESET'
      : 'ADMIN_USER_GOVERNANCE_UPDATED',
    ipAddress: getRequestIp(req),
    userId: target.id,
    path: req.originalUrl,
    details: `Admin updated ${target.fullName}: ${actions.join(', ') || 'no changes'}`,
    actionTaken: 'LOGGED',
  });

  const updatedEntry = listAllUsersForAdmin().find((u) => u.id === target.id);
  return res.json({
    user: updatedEntry,
    ...(parsed.data.resetDeviceLock
      ? { wasDeviceLocked, wasDeviceDnaLocked, clearedFields }
      : {}),
  });
});

const AdminSwitchModeSchema = z.object({
  settlementMode: z.enum(['DIRECT_P2P', 'OPERATOR_HOLDING']),
});

apiRouter.patch('/admin/escrows/:id/settlement-mode', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminSwitchModeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid settlementMode.' });
  }
  try {
    const updated = await withEscrowLock(req.params.id, async () => {
      const current = findEscrowById(req.params.id);
      if (!current) throw new Error('NOT_FOUND');
      if (current.status === 'COMPLETED' || current.status === 'REFUNDED' || current.status === 'CANCELLED') {
        throw new Error('ALREADY_FINALIZED');
      }

      const now = new Date().toISOString();
      current.settlementMode = parsed.data.settlementMode;
      if (parsed.data.settlementMode === 'OPERATOR_HOLDING') {
        const holdAcc = getActiveHoldingAccount(
          current.currency === 'ETB' || current.nicheCategory === 'P2P_CRYPTO_EXCHANGE'
            ? current.paymentRail
            : undefined
        );
        current.operatorHoldingAccountId = holdAcc?.id;
        current.operatorHoldingAccountSnapshot = holdAcc
          ? {
              label: holdAcc.label,
              rail: holdAcc.rail,
              accountName: holdAcc.accountName,
              accountNumber: holdAcc.accountNumber,
              notes: holdAcc.notes,
            }
          : undefined;
        if (!current.operatorHoldingStage || current.operatorHoldingStage === 'NONE') {
          current.operatorHoldingStage = 'AWAITING_PAYMENT_TO_OPERATOR';
        }
      } else {
        current.operatorHoldingStage = 'NONE';
      }

      current.updatedAt = now;
      current.auditLogs.unshift({
        id: crypto.randomUUID(),
        escrowId: current.id,
        actorId: 'admin_operator',
        actorName: req.admin?.adminLabel || 'Solo Operator Admin',
        action: 'ADMIN_SWITCHED_SETTLEMENT_MODE',
        ipAddress: req.ip || '127.0.0.1',
        metadata: { settlementMode: parsed.data.settlementMode },
        createdAt: now,
      });

      await saveEscrow(current);
      return current;
    });
    return res.json({ escrow: updated });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN';
    if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
    if (code === 'ALREADY_FINALIZED') return res.status(409).json({ error: 'Finalized escrows cannot change mode.' });
    return res.status(500).json({ error: 'Unable to update escrow settlement mode.' });
  }
});

const AdminHoldingActionSchema = z.object({
  action: z.enum(['CONFIRM_HELD', 'DISPATCH_PAYOUT']),
  payoutReference: z.string().max(120).optional(),
  notes: z.string().max(400).optional(),
});

apiRouter.post('/admin/escrows/:id/holding-action', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const parsed = AdminHoldingActionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid Admin holding action payload.' });
  }

  try {
    const updated = await withEscrowLock(req.params.id, async () => {
      const current = findEscrowById(req.params.id);
      if (!current) throw new Error('NOT_FOUND');
      if (current.status === 'COMPLETED' || current.status === 'REFUNDED' || current.status === 'CANCELLED') {
        throw new Error('ALREADY_FINALIZED');
      }

      const now = new Date().toISOString();
      const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
      current.settlementMode = 'OPERATOR_HOLDING';

      if (!current.operatorHoldingAccountSnapshot) {
        const holdAcc = getActiveHoldingAccount(current.paymentRail);
        if (holdAcc) {
          current.operatorHoldingAccountId = holdAcc.id;
          current.operatorHoldingAccountSnapshot = {
            label: holdAcc.label,
            rail: holdAcc.rail,
            accountName: holdAcc.accountName,
            accountNumber: holdAcc.accountNumber,
            notes: holdAcc.notes,
          };
        }
      }

      if (parsed.data.action === 'CONFIRM_HELD') {
        current.operatorHoldingStage = 'HELD_BY_OPERATOR';
        current.custodyVerification = 'OPERATOR_BANK_HELD';
        if (current.status === 'CREATED') {
          current.status = 'FUNDED';
        } else if (isP2P && current.status === 'FUNDED') {
          current.status = 'PROOF_SUBMITTED';
        }
        if (parsed.data.notes?.trim()) {
          current.proofNotes = parsed.data.notes.trim();
        }
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: 'admin_operator',
          actorName: req.admin?.adminLabel || 'Solo Operator Admin',
          action: 'ADMIN_CONFIRMED_HELD_IN_BANK',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            holdingAccount: current.operatorHoldingAccountSnapshot?.accountNumber,
            notes: parsed.data.notes?.trim(),
          },
          createdAt: now,
        });
      } else {
        if (!parsed.data.payoutReference || parsed.data.payoutReference.trim().length < 4) {
          throw new Error('PAYOUT_REF_REQUIRED');
        }
        const payoutAmount = current.netRecipientAmount ?? current.amount;
        const recipientId = isP2P ? current.buyerId : current.sellerId;

        current.operatorHoldingStage = 'DISPATCHED_TO_RECIPIENT';
        current.operatorPayoutReference = parsed.data.payoutReference.trim();
        current.operatorDispatchedAt = now;
        current.status = 'COMPLETED';
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: 'admin_operator',
          actorName: req.admin?.adminLabel || 'Solo Operator Admin',
          action: 'ADMIN_DISPATCHED_PAYOUT',
          ipAddress: req.ip || '127.0.0.1',
          metadata: {
            payoutReference: current.operatorPayoutReference,
            recipientId,
            payoutAmount,
            feeDeducted: current.sellerServiceFeeAmount || 0,
          },
          createdAt: now,
        });
        await atomicReleaseEscrow({
          escrow: current,
          recipientId,
          payoutAmount,
          feeEntry:
            (current.sellerServiceFeeAmount || 0) > 0
              ? {
                  id: 'rev-' + crypto.randomUUID().slice(0, 8),
                  escrowId: current.id,
                  currency: current.currency,
                  grossAmount: current.amount,
                  feeRate: current.sellerServiceFeeRate ?? 0.01,
                  feeAmount: current.sellerServiceFeeAmount!,
                  netAmount: payoutAmount,
                  sellerId: current.sellerId,
                  sellerName: current.sellerName,
                  createdAt: now,
                }
              : undefined,
        });
        return current;
      }

      current.updatedAt = now;
      await saveEscrow(current);
      return current;
    });

    return res.json({ escrow: updated, feeRevenues: listFeeRevenues() });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN';
    if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
    if (code === 'ALREADY_FINALIZED') return res.status(409).json({ error: 'Escrow is already finalized.' });
    if (code === 'UNBACKED_ESCROW') {
      return res.status(409).json({ error: 'Escrow has no verified locked/held funds backing it.' });
    }
    if (code === 'STATE_CONFLICT') {
      return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh before retrying.' });
    }
    if (code === 'DATABASE_WRITE_FAILED') {
      return res.status(503).json({ error: 'Database is temporarily busy. Nothing was changed—try again in a moment.' });
    }
    if (code === 'PAYOUT_REF_REQUIRED') {
      return res.status(400).json({ error: 'Provide the outbound bank / wallet TX reference (min 4 chars) to dispatch payout.' });
    }
    return res.status(500).json({ error: 'Failed to execute Admin holding action.' });
  }
});

const AdminForceActionSchema = z.object({
  action: z.enum([
    'FREEZE_TO_DISPUTE',
    'APPROVE_PROOF',
    'FORCE_REFUND_BUYER',
    'FORCE_RELEASE_PAYOUT',
  ]),
  notes: z.string().max(400).optional(),
});

apiRouter.post('/admin/escrows/:id/verify-receipt', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const escrow = findEscrowById(req.params.id);
  if (!escrow) return res.status(404).json({ error: 'Escrow not found.' });
  if (!escrow.proofReference) {
    return res.status(400).json({ error: 'No payment reference submitted for this escrow yet.' });
  }
  const isP2POrder = escrow.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  const expectedEtbTotal = isP2POrder
    ? Number((escrow.fiatEquivalentEtb || 0).toFixed(2))
    : Number((escrow.amount + escrow.feeAmount).toFixed(2));
  const urlToCheck =
    escrow.receiptVerificationUrl ||
    buildReceiptVerificationUrl(
      escrow.paymentRail,
      escrow.proofReference,
      escrow.sellerReceivingRails?.cbeAccount
    );
  const receiptVerification = await verifyOfficialReceiptForEscrow({
    rail: escrow.paymentRail,
    reference: escrow.proofReference,
    rawReceiptUrl: urlToCheck,
    expectedAmountEtb: expectedEtbTotal,
    expectedReceiverAccount:
      escrow.settlementMode === 'OPERATOR_HOLDING'
        ? escrow.operatorHoldingAccountSnapshot?.accountNumber
        : escrow.paymentRail === 'TELEBIRR'
        ? escrow.sellerReceivingRails?.telebirr
        : escrow.sellerReceivingRails?.cbeAccount,
    expectedReceiverName:
      escrow.settlementMode === 'OPERATOR_HOLDING'
        ? escrow.operatorHoldingAccountSnapshot?.accountName
        : escrow.sellerName,
    expectedSenderName: escrow.buyerName,
    orderCreatedAtIso: escrow.createdAt,
  });
  const updated = await withEscrowLock(escrow.id, async () => {
    const cur = findEscrowById(escrow.id);
    if (!cur) return escrow;
    cur.receiptVerificationUrl = urlToCheck;
    cur.receiptVerification = receiptVerification;
    cur.updatedAt = new Date().toISOString();
    cur.auditLogs.unshift({
      id: crypto.randomUUID(),
      escrowId: cur.id,
      actorId: 'admin_operator',
      actorName: 'Admin Receipt Verification',
      action:
        receiptVerification.status === 'VERIFIED'
          ? 'ETB_RECEIPT_PORTAL_VERIFIED'
          : receiptVerification.status === 'MISMATCH'
          ? 'ETB_RECEIPT_PORTAL_MISMATCH'
          : 'ETB_RECEIPT_PORTAL_CHECKED',
      ipAddress: getRequestIp(req),
      metadata: {
        status: receiptVerification.status,
        source: receiptVerification.source,
        checks: receiptVerification.checks,
        mismatchReasons: receiptVerification.mismatchReasons,
        adminInitiated: true,
      },
      createdAt: cur.updatedAt,
    });
    await saveEscrow(cur);
    return cur;
  });
  return res.json({ escrow: updated, receiptVerification });
});

apiRouter.post('/admin/escrows/:id/force-action', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  await syncStateFromRemoteIfStale(true);
  const parsed = AdminForceActionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid Admin force-action payload.' });
  }

  try {
    const updated = await withEscrowLock(req.params.id, async () => {
      const current = findEscrowById(req.params.id);
      if (!current) throw new Error('NOT_FOUND');
      if (current.status === 'COMPLETED' || current.status === 'REFUNDED' || current.status === 'CANCELLED') {
        throw new Error('ALREADY_FINALIZED');
      }

      const now = new Date().toISOString();
      const isP2P = current.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
      const note = parsed.data.notes?.trim() || 'Executed directly by Master Operator Admin.';

      if (parsed.data.action === 'FREEZE_TO_DISPUTE') {
        current.status = 'DISPUTED';
        current.dispute = current.dispute || {
          id: 'dsp-' + crypto.randomUUID().slice(0, 8),
          escrowId: current.id,
          openedById: 'admin_operator',
          openedByName: req.admin?.adminLabel || 'Master Operator Admin',
          reason: `[ADMIN FREEZE] ${note}`,
          evidenceNote: 'Escrow frozen by Master Operator for compliance inspection.',
          createdAt: now,
        };
      } else if (parsed.data.action === 'APPROVE_PROOF') {
        if (current.status !== 'FUNDED' && current.status !== 'CREATED') {
          throw new Error('INVALID_STATE');
        }
        current.status = 'PROOF_SUBMITTED';
        current.proofNotes = note;
        current.inspectionDeadline = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
      } else if (parsed.data.action === 'FORCE_REFUND_BUYER') {
        current.status = 'REFUNDED';
        if (current.settlementMode === 'OPERATOR_HOLDING') {
          current.operatorHoldingStage = 'DISPATCHED_TO_RECIPIENT';
          current.operatorDispatchedAt = now;
        }
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: 'admin_operator',
          actorName: req.admin?.adminLabel || 'Master Operator Admin',
          action: `ADMIN_${parsed.data.action}`,
          ipAddress: getRequestIp(req),
          metadata: { notes: note },
          createdAt: now,
        });
        await atomicCancelOrRefundEscrow({ escrow: current });
        return current;
      } else if (parsed.data.action === 'FORCE_RELEASE_PAYOUT') {
        const recipientId = isP2P ? current.buyerId : current.sellerId;
        const payoutAmount = current.netRecipientAmount ?? current.amount;
        current.status = 'COMPLETED';
        if (current.settlementMode === 'OPERATOR_HOLDING') {
          current.operatorHoldingStage = 'DISPATCHED_TO_RECIPIENT';
          current.operatorDispatchedAt = now;
        }
        current.updatedAt = now;
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: 'admin_operator',
          actorName: req.admin?.adminLabel || 'Master Operator Admin',
          action: `ADMIN_${parsed.data.action}`,
          ipAddress: getRequestIp(req),
          metadata: { notes: note },
          createdAt: now,
        });
        await atomicReleaseEscrow({
          escrow: current,
          recipientId,
          payoutAmount,
          feeEntry:
            (current.sellerServiceFeeAmount || 0) > 0
              ? {
                  id: 'rev-' + crypto.randomUUID().slice(0, 8),
                  escrowId: current.id,
                  currency: current.currency,
                  grossAmount: current.amount,
                  feeRate: current.sellerServiceFeeRate ?? 0.01,
                  feeAmount: current.sellerServiceFeeAmount!,
                  netAmount: payoutAmount,
                  sellerId: current.sellerId,
                  sellerName: current.sellerName,
                  createdAt: now,
                }
              : undefined,
        });
        return current;
      }

      current.updatedAt = now;
      current.auditLogs.unshift({
        id: crypto.randomUUID(),
        escrowId: current.id,
        actorId: 'admin_operator',
        actorName: req.admin?.adminLabel || 'Master Operator Admin',
        action: `ADMIN_${parsed.data.action}`,
        ipAddress: getRequestIp(req),
        metadata: { notes: note },
        createdAt: now,
      });

      await saveEscrow(current);
      return current;
    });

    await recordSecurityEvent({
      severity: 'HIGH',
      type: `ADMIN_FORCE_${parsed.data.action}`,
      ipAddress: getRequestIp(req),
      deviceFingerprintHash: getDeviceFingerprintHash(req),
      path: req.originalUrl,
      details: `Operator executed ${parsed.data.action} on escrow ${updated.id}`,
      actionTaken: 'LOGGED',
    });

    return res.json({ escrow: updated, feeRevenues: listFeeRevenues() });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN';
    if (code === 'NOT_FOUND') return res.status(404).json({ error: 'Escrow not found.' });
    if (code === 'ALREADY_FINALIZED') return res.status(409).json({ error: 'Escrow is already finalized.' });
    if (code === 'INVALID_STATE') return res.status(409).json({ error: 'Cannot approve proof from current state.' });
    if (code === 'UNBACKED_ESCROW') {
      return res.status(409).json({ error: 'Escrow has no verified locked/held funds backing it.' });
    }
    if (code === 'STATE_CONFLICT') {
      return res.status(409).json({ error: 'Another update just finished at the same moment. Refresh before retrying.' });
    }
    if (code === 'DATABASE_WRITE_FAILED') {
      return res.status(503).json({ error: 'Database is temporarily busy. Nothing was changed—try again in a moment.' });
    }
    return res.status(500).json({ error: 'Failed to execute Admin force action.' });
  }
});

const AdminOfferControlSchema = z.object({
  action: z.enum(['PAUSE', 'RESUME', 'DELETE']),
});

apiRouter.patch('/admin/p2p-offers/:id', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const parsed = AdminOfferControlSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid P2P offer control action.' });
  }
  if (parsed.data.action === 'DELETE') {
    const deleted = await deleteP2POfferByAdmin(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'P2P offer not found.' });
  } else {
    const updated = await toggleP2POfferByAdmin(req.params.id, parsed.data.action === 'RESUME');
    if (!updated) return res.status(404).json({ error: 'P2P offer not found.' });
  }
  await recordSecurityEvent({
    severity: 'LOW',
    type: `ADMIN_P2P_OFFER_${parsed.data.action}`,
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Operator executed ${parsed.data.action} on P2P offer ${req.params.id}.`,
    actionTaken: 'LOGGED',
  });
  return res.json({ p2pOffers: listAllP2POffersForAdmin() });
});

apiRouter.post('/admin/sessions/revoke-others', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const currentJti = req.admin?.jti || '';
  const revokedCount = await revokeOtherAdminSessions(currentJti);
  await recordSecurityEvent({
    severity: 'HIGH',
    type: 'ADMIN_SESSIONS_REVOKED',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Operator revoked ${revokedCount} other active Admin session(s).`,
    actionTaken: 'LOGGED',
  });
  return res.json({ revokedCount, adminSessions: listActiveAdminSessions() });
});

apiRouter.delete('/admin/sessions/:jti', requireAdmin, async (req: AuthedAdminRequest, res: Response) => {
  const targetJti = req.params.jti?.trim();
  if (!targetJti) {
    return res.status(400).json({ error: 'Invalid session ID.' });
  }
  await revokeAdminSession(targetJti);
  await recordSecurityEvent({
    severity: 'LOW',
    type: 'ADMIN_SESSION_REVOKED_SINGLE',
    ipAddress: getRequestIp(req),
    deviceFingerprintHash: getDeviceFingerprintHash(req),
    path: req.originalUrl,
    details: `Admin signed out device session ${targetJti}.`,
    actionTaken: 'LOGGED',
  });
  return res.json({
    revoked: targetJti,
    adminSessions: listActiveAdminSessions(),
  });
});

let expirySweepRunning = false;

/**
 * Automatic 30-minute expiry sweeper:
 * Cancels unpaid P2P orders past fundingDeadline, returns seller's locked crypto immediately,
 * records buyer's unpaid strike, and notifies both parties on Telegram if linked.
 */
export async function sweepExpiredUnpaidP2POrders(): Promise<number> {
  if (expirySweepRunning) return 0;
  expirySweepRunning = true;
  let expiredCount = 0;
  try {
    const nowMs = Date.now();
    const candidates = listAllEscrows().filter((e) => {
      if (e.nicheCategory !== 'P2P_CRYPTO_EXCHANGE') return false;
      if (e.status !== 'FUNDED') return false;
      if (
        e.settlementMode === 'OPERATOR_HOLDING' &&
        (e.operatorHoldingStage === 'HELD_BY_OPERATOR' ||
          e.operatorHoldingStage === 'DISPATCHED_TO_RECIPIENT')
      ) {
        return false;
      }
      const deadlineMs = Date.parse(e.fundingDeadline);
      return Number.isFinite(deadlineMs) && nowMs > deadlineMs;
    });

    for (const candidate of candidates) {
      await withEscrowLock(candidate.id, async () => {
        const current = findEscrowById(candidate.id);
        if (!current || current.status !== 'FUNDED') return;
        const deadlineMs = Date.parse(current.fundingDeadline);
        if (!Number.isFinite(deadlineMs) || Date.now() <= deadlineMs) return;

        const nowIso = new Date().toISOString();
        current.status = 'REFUNDED';
        current.updatedAt = nowIso;
        await releaseLockedOrderFundsOnCancel(current);
        const strike = await recordBuyerSpamStrike(
          current.buyerId,
          `Order ${current.id} auto-expired unpaid past 30-minute window`,
          'system-auto-sweeper'
        );
        current.auditLogs.unshift({
          id: crypto.randomUUID(),
          escrowId: current.id,
          actorId: 'system_sweeper',
          actorName: 'Auto-Expiry Guard',
          action: 'ESCROW_AUTO_EXPIRED_UNPAID',
          ipAddress: 'system',
          metadata: {
            strikesIn24h: strike.strikesIn24h,
            cooldownMinutes: strike.cooldownMinutes,
            bannedNow: strike.bannedNow,
          },
          createdAt: nowIso,
        });
        await saveEscrow(current);
        expiredCount += 1;

        notifyUserTelegram(
          current.sellerId,
          `Ethio-Escrow Alert: Trade ${current.id} expired unpaid after 30 minutes. Your ${current.amount} ${current.currency} has been automatically unlocked.`
        );
        notifyUserTelegram(
          current.buyerId,
          `Ethio-Escrow Alert: Trade ${current.id} expired unpaid and was closed automatically.\n${strike.message}`
        );
      });
    }
  } finally {
    expirySweepRunning = false;
  }
  return expiredCount;
}

const expirySweepTimer = setInterval(() => {
  void sweepExpiredUnpaidP2POrders().catch(() => {});
}, 60_000);
expirySweepTimer.unref?.();

// Load plug-in backend features added under src/server/features/
registerCustomFeatures(apiRouter);

apiRouter.use((_req: Request, res: Response) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});


