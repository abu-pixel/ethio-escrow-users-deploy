export type NicheCategory =
  | 'P2P_CRYPTO_EXCHANGE'
  | 'FREELANCE_SOFTWARE'
  | 'DESIGN_MEDIA'
  | 'ECOMMERCE_GOODS'
  | 'REAL_ESTATE_RENTAL'
  | 'AUTOMOTIVE_MACHINERY'
  | 'AGRICULTURE_COMMODITIES'
  | 'DIGITAL_ASSETS_DOMAINS'
  | 'LOCAL_SERVICES'
  | 'LOGISTICS_FREIGHT'
  | 'CUSTOM';

export type EscrowStatus =
  | 'CREATED'
  | 'FUNDED'
  | 'PROOF_SUBMITTED'
  | 'DISPUTED'
  | 'COMPLETED'
  | 'REFUNDED'
  | 'CANCELLED';

export type CurrencyCode = 'ETB' | 'USDT' | 'USDC' | 'ETH' | 'BTC';

export type PaymentRail =
  | 'ONCHAIN_VAULT'
  | 'TELEBIRR'
  | 'CBE_BIRR'
  | 'CBE_TRANSFER'
  | 'ABYSSINIA'
  | 'DASHEN_AMOLE'
  | 'AWASH_BIRR'
  | 'COOP_BANK'
  | 'OROMIA_BANK'
  | 'TSEHAY_BANK'
  | 'MPESA_ETHIOPIA'
  | 'WEGAGEN_BANK'
  | 'HIBRET_BANK'
  | 'NIB_BANK'
  | 'ZEMEN_BANK'
  | 'BUNNA_BANK'
  | 'BERHAN_BANK'
  | 'ABAY_BANK'
  | 'ENAT_BANK'
  | 'LION_BANK'
  | 'ADDIS_BANK'
  | 'GLOBAL_BANK'
  | 'ZAMZAM_BANK'
  | 'HIJRA_BANK'
  | 'SHABELLE_BANK'
  | 'SINQEE_BANK'
  | 'AHADU_BANK'
  | 'AMHARA_BANK'
  | 'TSIDEY_BANK'
  | 'GOH_BETOCH'
  | 'GADAA_BANK'
  | 'RAMMIS_BANK'
  | 'HELLO_CASH'
  | 'KACHA'
  | 'CHAPA';

export type EvmChainName = 'Polygon' | 'Arbitrum' | 'Base' | 'Polygon Amoy';

export type UserRole = 'TRADER' | 'MERCHANT' | 'ARBITRATOR';

export interface ReceivingRails {
  telebirr?: string;
  cbeAccount?: string;
  cbeBirr?: string;
  abyssinia?: string;
  dashen?: string;
  awash?: string;
  coopBank?: string;
  oromiaBank?: string;
  tsehayBank?: string;
  mpesa?: string;
  otherBanks?: Partial<Record<PaymentRail, string>>;
}

export type SettlementMode = 'DIRECT_P2P' | 'OPERATOR_HOLDING';

export type AdminSecurityLevel = 'OPEN' | 'PATTERN' | 'PASSCODE' | 'BIOMETRIC' | 'FORTRESS';

export type HoldingEscrowStage =
  | 'NONE'
  | 'AWAITING_PAYMENT_TO_OPERATOR'
  | 'HELD_BY_OPERATOR'
  | 'DISPATCHED_TO_RECIPIENT';

export interface UserSupportProfile {
  phoneNumber?: string;
  cityRegion?: string;
  telegramHandle?: string;
  idDocumentType?: 'FAYDA' | 'PASSPORT' | 'DRIVING_LICENSE' | 'KEBELE_ID' | 'OTHER';
  idNumberRef?: string;
  supportNotes?: string;
  supportConsent?: boolean;
  updatedAt?: string;
}

export interface UserIdentityHashes {
  phoneHash?: string;
  idDocumentHash?: string;
  paymentRailHashes?: string[];
}

export interface UserActivityEntry {
  id: string;
  action: string;
  details: string;
  ipAddress?: string;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  identifier: string; // email or +251 phone
  canonicalIdentifier?: string; // normalized form blocking dot/plus/format tricks
  fullName: string;
  nickname?: string;
  nicknameNormalized?: string;
  role: UserRole;
  walletAddress: string;
  walletVerified?: boolean;
  registeredDeviceHash?: string;
  deviceDnaHash?: string;
  identityHashes?: UserIdentityHashes;
  receivingRails?: ReceivingRails;
  supportProfile?: UserSupportProfile;
  kycTier: 0 | 1 | 2;
  totpEnabled: boolean;
  totpPinHash?: string;
  passwordHash: string;
  passwordSalt: string;
  recoveryCodeHash?: string;
  recoveryCodeSalt?: string;
  recoveryCodeUpdatedAt?: string;
  telegramChatId?: string;
  telegramUsername?: string;
  telegramLinkedAt?: string;
  telegramLinkTokenHash?: string;
  telegramLinkTokenSalt?: string;
  telegramLinkTokenExpiresAt?: string;
  telegramOtpHash?: string;
  telegramOtpSalt?: string;
  telegramOtpExpiresAt?: string;
  telegramOtpSentAt?: string;
  telegramOtpAttempts?: number;
  passwordResetCount?: number;
  abandonedResetCount?: number;
  setupReleasedAt?: string;
  tokenVersion?: number;
  ratingAvg: number;
  completedCount: number;
  isFrozen?: boolean;
  frozenReason?: string;
  isBanned?: boolean;
  bannedReason?: string;
  bannedAt?: string;
  lastLoginAt?: string;
  lastSeenAt?: string;
  lastLoginIp?: string;
  loginCount?: number;
  failedLoginCount?: number;
  loginLockedUntil?: string;
  deviceResetCount?: number;
  spamStrikeTimestamps?: string[];
  strikeCycleHits?: string[];
  tradeCooldownUntil?: string;
  withdrawCooldownUntil?: string;
  withdrawCooldownReason?: string;
  activityLog?: UserActivityEntry[];
  createdAt: string;
}

export interface P2POfferRecord {
  id: string;
  merchantId: string;
  merchantName: string;
  completionRate: number;
  completedTrades: number;
  avgReleaseMinutes: number;
  side: 'BUY_CRYPTO' | 'SELL_CRYPTO';
  cryptoAsset: 'USDT' | 'USDC' | 'ETH' | 'BTC';
  chain: 'Polygon' | 'Arbitrum' | 'Tron TRC-20' | 'Ethereum' | 'BSC';
  priceEtbPerUnit: number;
  minEtb: number;
  maxEtb: number;
  availableCrypto: number;
  lockedByOffer?: boolean;
  lockedCryptoAmount?: number;
  paymentMethods: PaymentRail[];
  isActive: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  escrowId: string;
  actorId: string;
  actorName: string;
  action: string;
  ipAddress: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface EscrowMessageRecord {
  id: string;
  escrowId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  body: string;
  createdAt: string;
}

export interface DisputeEvidenceRecord {
  id: string;
  submittedById: string;
  submittedByName: string;
  reference: string;
  statement: string;
  createdAt: string;
}

export interface DisputeRecord {
  id: string;
  escrowId: string;
  openedById: string;
  openedByName: string;
  reason: string;
  evidenceNote: string;
  evidenceItems?: DisputeEvidenceRecord[];
  resolution?: string;
  buyerBps?: number;
  resolvedById?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface EscrowRatingRecord {
  fromUserId: string;
  toUserId: string;
  score: number;
  comment?: string;
  createdAt: string;
}

export type CustodyVerificationType =
  | 'NONE'
  | 'LEDGER_RESERVED'
  | 'ONCHAIN_TX'
  | 'ONCHAIN_BALANCE_LOCK'
  | 'ETB_SMS_VERIFIED'
  | 'OPERATOR_BANK_HELD';

export type ReceiptVerificationStatus =
  | 'VERIFIED'
  | 'MISMATCH'
  | 'UNREACHABLE'
  | 'MANUAL_REQUIRED'
  | 'BLOCKED_DOMAIN';

export interface ReceiptVerificationResult {
  status: ReceiptVerificationStatus;
  source: 'TELEBIRR_PORTAL' | 'CBE_PDF' | 'DOMAIN_GUARD' | 'MANUAL_FALLBACK';
  checkedAt: string;
  officialUrl?: string;
  parsedReference?: string;
  parsedAmountEtb?: number;
  parsedReceiver?: string;
  parsedSenderName?: string;
  parsedTimestamp?: string;
  checks: {
    domainAllowlisted: boolean;
    referenceMatched: boolean | null;
    amountMatched: boolean | null;
    receiverMatched: boolean | null;
    senderNameMatched: boolean | null;
    timestampAfterOrder: boolean | null;
  };
  summary: string;
  mismatchReasons: string[];
}

export interface EscrowOrderRecord {
  id: string;
  onchainEscrowId: number;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  sellerName: string;
  sellerReceivingRails?: ReceivingRails;
  nicheCategory: NicheCategory;
  title: string;
  terms: Record<string, string>;
  termsHash: string;
  currency: CurrencyCode;
  amount: number;
  feeAmount: number;
  sellerServiceFeeRate?: number;
  sellerServiceFeeAmount?: number;
  feeSplitPayer?: 'BUYER' | 'SELLER' | 'SPLIT_50_50';
  buyerFeeShare?: number;
  sellerFeeShare?: number;
  buyerTotalDue?: number;
  lockedAmount?: number;
  netRecipientAmount?: number;
  fiatEquivalentEtb?: number;
  paymentRail: PaymentRail;
  settlementMode?: SettlementMode;
  operatorHoldingAccountId?: string;
  operatorHoldingAccountSnapshot?: {
    label: string;
    rail: PaymentRail;
    accountName: string;
    accountNumber: string;
    notes?: string;
  };
  operatorHoldingStage?: HoldingEscrowStage;
  operatorPayoutReference?: string;
  operatorDispatchedAt?: string;
  proofReference?: string;
  proofNotes?: string;
  etbPaymentMemo?: string;
  receiptVerificationUrl?: string;
  receiptVerification?: ReceiptVerificationResult;
  smsVerified?: boolean;
  smsSender?: string;
  smsSenderVerified?: boolean;
  buyerNameMatchConfirmed?: boolean;
  fundingSource?: 'OFFER_LOCKED' | 'DIRECT_LEDGER' | 'ONCHAIN';
  offerSide?: 'BUY_CRYPTO' | 'SELL_CRYPTO';
  custodyVerification?: CustodyVerificationType;
  onchainTxHash?: string;
  onchainChain?: EvmChainName;
  onchainContractAddress?: string;
  status: EscrowStatus;
  fundingDeadline: string;
  inspectionDeadline?: string;
  createdAt: string;
  updatedAt: string;
  dispute?: DisputeRecord;
  messages?: EscrowMessageRecord[];
  ratings?: EscrowRatingRecord[];
  auditLogs: AuditLogEntry[];
}

export interface IdempotencyRecord {
  key: string;
  userId: string;
  endpoint: string;
  responseCode: number;
  responseBody: unknown;
  createdAt: string;
}

export type CryptoAppId =
  | 'BYBIT'
  | 'MEXC'
  | 'BINANCE'
  | 'OKX'
  | 'KUCOIN'
  | 'GATEIO'
  | 'BITGET'
  | 'KRAKEN'
  | 'COINBASE'
  | 'HTX'
  | 'BINGX'
  | 'COINEX'
  | 'CRYPTO_COM'
  | 'BITFINEX'
  | 'TELEGRAM_WALLET'
  | 'METAMASK'
  | 'TRUST_WALLET'
  | 'COINBASE_WALLET'
  | 'PHANTOM'
  | 'RABBY'
  | 'LEDGER'
  | 'TREZOR'
  | 'SAFEPAL'
  | 'EXODUS'
  | 'OTHER_CRYPTO_APP';

export type CryptoTransferNetwork =
  | 'POLYGON'
  | 'ARBITRUM'
  | 'BASE'
  | 'ETHEREUM'
  | 'BSC'
  | 'TRON_TRC20'
  | 'BITCOIN'
  | 'TON'
  | 'SOLANA';

export interface LinkedCryptoDestinationRecord {
  id: string;
  userId: string;
  appId: CryptoAppId;
  appName: string;
  label: string;
  network: CryptoTransferNetwork;
  asset: Exclude<CurrencyCode, 'ETB'>;
  address: string;
  maskedAddress: string;
  memoTag?: string;
  verificationMethod: 'WEB3_SIGNATURE' | 'QR_SCAN' | 'CLIPBOARD_VERIFIED';
  createdAt: string;
  lastUsedAt?: string;
}

export interface CryptoTransferRecord {
  id: string;
  userId: string;
  userName: string;
  direction: 'RECEIVE_EXTERNAL' | 'SEND_EXTERNAL' | 'INTERNAL';
  appId?: CryptoAppId;
  appName?: string;
  network?: CryptoTransferNetwork;
  currency: CurrencyCode;
  grossAmount: number;
  feeRate: number;
  feeAmount: number;
  serviceFeeAmount?: number;
  networkFeeAmount?: number;
  netAmount: number;
  destinationAddress?: string;
  maskedDestination?: string;
  memoTag?: string;
  recipientUserId?: string;
  recipientUserName?: string;
  depositAddress?: string;
  depositMemo?: string;
  txReference: string;
  status: 'PENDING_PAYOUT' | 'COMPLETED' | 'REFUNDED';
  createdAt: string;
}

export interface DepositIntentRecord {
  id: string;
  userId: string;
  sourceAppId: CryptoAppId;
  sourceAppName: string;
  network: CryptoTransferNetwork;
  currency: Exclude<CurrencyCode, 'ETB'>;
  depositAddress: string;
  depositMemo: string;
  qrPayload: string;
  expectedAmount?: number;
  txHash?: string;
  creditedAmount?: number;
  status: 'AWAITING_TX' | 'CREDITED' | 'EXPIRED';
  expiresAt?: string;
  createdAt: string;
  creditedAt?: string;
}

export interface WithdrawalRecord {
  id: string;
  userId: string;
  currency: CurrencyCode;
  amount: number;
  grossAmount?: number;
  feeRate?: number;
  feeAmount?: number;
  serviceFeeAmount?: number;
  networkFeeAmount?: number;
  netAmount?: number;
  destination: string;
  linkedDestinationId?: string;
  appName?: string;
  network?: CryptoTransferNetwork;
  txReference: string;
  status?: 'PENDING_PAYOUT' | 'PAID' | 'REFUNDED';
  payoutTxRef?: string;
  settledAt?: string;
  refundReason?: string;
  createdAt: string;
}

export interface SmsBridgeEventRecord {
  id: string;
  escrowId: string;
  etbPaymentMemo?: string;
  sender?: string;
  detectedRail?: PaymentRail;
  reference?: string;
  amountEtb?: number | null;
  verificationUrl?: string;
  status: 'VERIFIED' | 'REJECTED';
  reason: string;
  source: 'ANDROID_WEBHOOK' | 'SIMULATOR';
  createdAt: string;
}

export interface OperatorHoldingAccount {
  id: string;
  label: string;
  rail: PaymentRail;
  accountName: string;
  accountNumber: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

export interface FeeCollectionWallet {
  id: string;
  label: string;
  currency: Exclude<CurrencyCode, 'ETB'>;
  network: CryptoTransferNetwork;
  address: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

export interface FeeRevenueRecord {
  id: string;
  escrowId: string;
  currency: CurrencyCode;
  grossAmount: number;
  feeRate: number;
  feeAmount: number;
  serviceFeeAmount?: number;
  networkFeeAmount?: number;
  netAmount: number;
  sellerId: string;
  sellerName: string;
  sourceType?: 'ESCROW_P2P' | 'INTERNAL_SEND' | 'EXTERNAL_SEND' | 'WITHDRAWAL';
  feeWalletId?: string;
  feeWalletLabel?: string;
  feeWalletAddress?: string;
  feeWalletNetwork?: CryptoTransferNetwork;
  createdAt: string;
}

export interface OperatorPasskeyCredential {
  id: string; // Base64URL credential ID
  publicKeyBase64: string;
  counter: number;
  transports?: string[];
  deviceLabel: string;
  deviceFingerprintHash: string;
  userVerified: boolean;
  credentialDeviceType: 'singleDevice' | 'multiDevice';
  credentialBackedUp: boolean;
  createdAt: string;
  lastUsedAt: string;
}

export interface BannedEntityRecord {
  id: string;
  type: 'IP' | 'DEVICE' | 'USER';
  value: string;
  label?: string;
  reason: string;
  permanent: boolean;
  createdAt: string;
}

export interface SecurityThreatEvent {
  id: string;
  severity: 'LOW' | 'HIGH' | 'CRITICAL';
  type: string;
  ipAddress: string;
  userId?: string;
  deviceFingerprintHash?: string;
  path: string;
  details: string;
  actionTaken: 'LOGGED' | 'BLOCKED' | 'PERMANENT_BAN';
  createdAt: string;
}

export interface AdminSessionRecord {
  jti: string;
  credentialId?: string;
  deviceFingerprintHash?: string;
  ipAddress: string;
  adminLabel: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
}

export interface PlatformAdminSettings {
  defaultSettlementMode: SettlementMode;
  allowUserModeSelection: boolean;
  cryptoSellerFeeRate: number; // Default 0.01 (1.0% balanced in-app P2P/escrow/peer fee)
  externalTransferFeeRate?: number; // Default 0.06 (6.0% external send-out fee + network gas buffer)
  adminSecurityLevel?: AdminSecurityLevel;
  allowAnyAdminDevice?: boolean;
  platformFrozen?: boolean;
  platformFreezeReason?: string;
  allowSandboxDemo?: boolean;
  sandboxDemoPolicyVersion?: number;
  seedDataPurgedVersion?: number;
  activeHoldingAccountId?: string;
  holdingAccounts: OperatorHoldingAccount[];
  feeCollectionWallets?: FeeCollectionWallet[];
  adminPasscodeHash?: string;
  adminPasscodeSalt?: string;
  adminPatternHash?: string;
  adminPatternSalt?: string;
  adminPatternLength?: number;
  adminAutoLockMinutes?: number;
  masterEmail?: string;
  passkeys?: OperatorPasskeyCredential[];
  recoveryCodeHash?: string;
  recoveryCodeSalt?: string;
  masterEnrollmentLocked?: boolean;
  feePolicyVersion?: number;
  updatedAt: string;
}

export interface DatabaseState {
  nextOnchainId: number;
  users: Record<string, UserRecord>;
  p2pOffers: P2POfferRecord[];
  escrows: Record<string, EscrowOrderRecord>;
  claimableBalances: Record<string, Partial<Record<CurrencyCode, number>>>;
  lockedBalances?: Record<string, Partial<Record<CurrencyCode, number>>>;
  withdrawals: WithdrawalRecord[];
  idempotency: Record<string, IdempotencyRecord>;
  smsBridgeEvents?: SmsBridgeEventRecord[];
  adminSettings?: PlatformAdminSettings;
  feeRevenues?: FeeRevenueRecord[];
  bannedEntities?: BannedEntityRecord[];
  securityEvents?: SecurityThreatEvent[];
  adminSessions?: Record<string, AdminSessionRecord>;
  linkedDestinations?: Record<string, LinkedCryptoDestinationRecord[]>;
  cryptoTransfers?: CryptoTransferRecord[];
  depositIntents?: Record<string, DepositIntentRecord[]>;
}
