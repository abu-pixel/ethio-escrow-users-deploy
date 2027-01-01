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

export interface ChainCapability {
  name: EvmChainName;
  chainId: number;
  nativeSymbol: string;
  explorerUrl: string;
  vaultAddress: string | null;
  tokens: {
    USDT?: string;
    USDC?: string;
  };
}

export type SettlementMode = 'DIRECT_P2P' | 'OPERATOR_HOLDING';

export type EscrowFeeSplitPayer = 'BUYER' | 'SELLER' | 'SPLIT_50_50';

export type AdminSecurityLevel = 'OPEN' | 'PATTERN' | 'PASSCODE' | 'BIOMETRIC' | 'FORTRESS';

export type HoldingEscrowStage =
  | 'NONE'
  | 'AWAITING_PAYMENT_TO_OPERATOR'
  | 'HELD_BY_OPERATOR'
  | 'DISPATCHED_TO_RECIPIENT';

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

export interface PaymentCapabilities {
  smsWebhookConfigured: boolean;
  defaultChain: EvmChainName;
  chains: ChainCapability[];
  defaultSettlementMode: SettlementMode;
  allowUserModeSelection: boolean;
  cryptoSellerFeeRate: number;
  externalTransferFeeRate?: number;
  platformFrozen?: boolean;
  depositNetworks?: DepositNetworkStatus[];
  platformFreezeReason?: string;
  allowSandboxDemo?: boolean;
  activeHoldingAccount: OperatorHoldingAccount | null;
}

export type UserRole = 'TRADER' | 'MERCHANT' | 'ARBITRATOR';

export interface ReceivingRails {
  telebirr?: string;
  cbeBirr?: string;
  cbeAccount?: string;
  abyssinia?: string;
  dashen?: string;
  awash?: string;
  coopBank?: string;
  oromiaBank?: string;
  tsehayBank?: string;
  mpesa?: string;
  otherBanks?: Partial<Record<PaymentRail, string>>;
}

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

export interface DepositNetworkStatus {
  network: CryptoTransferNetwork;
  label: string;
  envKey: string;
  configured: boolean;
  autoVerifySupported: boolean;
  supportedDepositAssets?: Array<Exclude<CurrencyCode, 'ETB'>>;
  addressPrefix: 'T' | '0x' | 'bc1' | 'UQ/EQ' | 'Base58';
  depositAddressPreview?: string;
}

export interface UserProfile {
  id: string;
  identifier: string;
  fullName: string;
  nickname?: string;
  role: UserRole;
  walletAddress: string;
  walletVerified?: boolean;
  receivingRails?: ReceivingRails;
  supportProfile?: UserSupportProfile;
  kycTier: 0 | 1 | 2;
  totpEnabled: boolean;
  hasRecoveryCode?: boolean;
  hasTelegramLinked?: boolean;
  telegramLinkedUsername?: string;
  telegramLinkedAt?: string;
  passwordResetCount?: number;
  lastSeenAt?: string;
  lastLoginAt?: string;
  lastLoginIp?: string;
  deviceResetCount?: number;
  ratingAvg: number;
  completedCount: number;
  isFrozen?: boolean;
  frozenReason?: string;
  isBanned?: boolean;
  bannedReason?: string;
  bannedAt?: string;
  spamStrikes24h?: number;
  tradeCooldownUntil?: string;
  withdrawCooldownUntil?: string;
  withdrawCooldownReason?: string;
  createdAt: string;
}

export interface BalanceBreakdown {
  available: Partial<Record<CurrencyCode, number>>;
  lockedInOffers: Partial<Record<CurrencyCode, number>>;
  lockedInEscrows: Partial<Record<CurrencyCode, number>>;
  lockedTotal: Partial<Record<CurrencyCode, number>>;
}

export interface CounterpartySummary {
  id: string;
  fullName: string;
  nickname?: string;
  identifier: string;
  role: UserRole;
  walletAddress: string;
  kycTier: 0 | 1 | 2;
  ratingAvg: number;
  completedCount: number;
}

export interface P2POffer {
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

export interface AuditLogItem {
  id: string;
  escrowId: string;
  actorId: string;
  actorName: string;
  action: string;
  ipAddress: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface EscrowMessage {
  id: string;
  escrowId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  body: string;
  scamWarning?: string;
  createdAt: string;
}

export interface DisputeEvidenceItem {
  id: string;
  submittedById: string;
  submittedByName: string;
  reference: string;
  statement: string;
  createdAt: string;
}

export interface DisputeDetails {
  id: string;
  escrowId: string;
  openedById: string;
  openedByName: string;
  reason: string;
  evidenceNote: string;
  evidenceItems?: DisputeEvidenceItem[];
  resolution?: string;
  buyerBps?: number;
  resolvedById?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface EscrowRating {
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

export interface EscrowOrder {
  id: string;
  onchainEscrowId: number;
  buyerId: string;
  buyerName: string;
  buyerWalletAddress?: string;
  sellerId: string;
  sellerName: string;
  sellerWalletAddress?: string;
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
  feeSplitPayer?: EscrowFeeSplitPayer;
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
  dispute?: DisputeDetails;
  messages?: EscrowMessage[];
  ratings?: EscrowRating[];
  auditLogs: AuditLogItem[];
}

export interface FeeCollectionWalletItem {
  id: string;
  label: string;
  currency: Exclude<CurrencyCode, 'ETB'>;
  network: CryptoTransferNetwork;
  address: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

export interface FeeRevenueItem {
  id: string;
  escrowId: string;
  currency: CurrencyCode;
  grossAmount: number;
  feeRate: number;
  feeAmount: number;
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

export interface UserActivityItem {
  id: string;
  action: string;
  details: string;
  ipAddress?: string;
  createdAt: string;
}

export interface AdminUserDirectoryEntry extends UserProfile {
  canonicalIdentifier?: string;
  escrowCount: number;
  disputedCount: number;
  offersCount?: number;
  withdrawalsCount?: number;
  transfersCount?: number;
  linkedDestinationsCount?: number;
  securityAlertsCount?: number;
  lastLoginAt?: string;
  lastLoginIp?: string;
  loginCount?: number;
  deviceResetCount?: number;
  abandonedResetCount?: number;
  setupReleasedAt?: string;
  deviceLocked?: boolean;
  deviceDnaLocked?: boolean;
  isIncompleteSetup?: boolean;
  strikeCycleHits7d?: number;
  identityLockCounts?: {
    phone: boolean;
    idDocument: boolean;
    paymentRails: number;
  };
  claimableBalances?: Partial<Record<CurrencyCode, number>>;
  activityLog?: UserActivityItem[];
}

export interface AdminLiveActivityItem {
  id: string;
  source: 'USER_ACTION' | 'SECURITY_EVENT';
  userId?: string;
  userName?: string;
  identifier?: string;
  action: string;
  details: string;
  severity?: 'LOW' | 'HIGH' | 'CRITICAL';
  ipAddress?: string;
  createdAt: string;
}

export interface AdminUserDossier {
  user: AdminUserDirectoryEntry;
  balances: Partial<Record<CurrencyCode, number>>;
  escrows: EscrowOrder[];
  p2pOffers: P2POffer[];
  withdrawals: WithdrawalItem[];
  linkedDestinations: LinkedCryptoDestination[];
  cryptoTransfers: CryptoTransferRecord[];
  depositIntents: DepositIntentRecord[];
  securityEvents: SecurityThreatItem[];
}

export interface OperatorPasskeyInfo {
  id: string;
  deviceLabel: string;
  credentialDeviceType: 'singleDevice' | 'multiDevice';
  credentialBackedUp: boolean;
  userVerified: boolean;
  counter: number;
  createdAt: string;
  lastUsedAt: string;
}

export interface BannedEntityItem {
  id: string;
  type: 'IP' | 'DEVICE' | 'USER';
  value: string;
  label?: string;
  reason: string;
  permanent: boolean;
  createdAt: string;
}

export interface SecurityThreatItem {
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

export interface WithdrawalItem {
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
  linkedDestinationId?: string;
  appName?: string;
  network?: string;
  destination: string;
  txReference: string;
  status?: 'PENDING_PAYOUT' | 'PAID' | 'REFUNDED';
  payoutTxRef?: string;
  settledAt?: string;
  refundReason?: string;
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

export interface LinkedCryptoDestination {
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

export interface AdminDepositIntentItem extends DepositIntentRecord {
  userName: string;
  userIdentifier: string;
}

export interface SmsBridgeEvent {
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

export interface AdminWithdrawalItem extends WithdrawalItem {
  userName: string;
  userIdentifier: string;
  destinationAddress?: string;
  memoTag?: string;
}

export interface AdminSessionItem {
  jti: string;
  credentialId?: string;
  deviceFingerprintHash?: string;
  ipAddress: string;
  adminLabel: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
}

export interface NicheCatalogEntry {
  id: NicheCategory;
  label: string;
  shortDesc: string;
  defaultTerms: {
    deliverable: string;
    inspectionWindow: string;
    acceptanceCriteria: string;
  };
}

export const NICHE_CATALOG: NicheCatalogEntry[] = [
  {
    id: 'FREELANCE_SOFTWARE',
    label: 'Software & Freelance Work',
    shortDesc: 'Milestone code delivery, SaaS builds, audits, and agency contracts.',
    defaultTerms: {
      deliverable: 'Source repository commit, staging build, and handoff documentation',
      inspectionWindow: '72 hours post-delivery',
      acceptanceCriteria: 'Agreed feature checklist verified and automated checks passing',
    },
  },
  {
    id: 'DIGITAL_ASSETS_DOMAINS',
    label: 'Domains, Websites & IP',
    shortDesc: 'Domain transfers, online businesses, SaaS assets, and licenses.',
    defaultTerms: {
      deliverable: 'EPP authorization code, registrar push, and signed IP transfer',
      inspectionWindow: '48 hours post-registrar confirmation',
      acceptanceCriteria: 'Full DNS, admin access, and ownership transferred to buyer',
    },
  },
  {
    id: 'ECOMMERCE_GOODS',
    label: 'Goods & Online Purchases',
    shortDesc: 'Electronics, luxury items, wholesale inventory, and shipped orders.',
    defaultTerms: {
      deliverable: 'Tracked shipment delivered to buyer with carrier proof of delivery',
      inspectionWindow: '72 hours after tracked delivery',
      acceptanceCriteria: 'Condition, serial numbers, and quantity match invoice & photos',
    },
  },
  {
    id: 'AUTOMOTIVE_MACHINERY',
    label: 'Vehicles & Equipment',
    shortDesc: 'Cars, motorcycles, heavy machinery, and independent inspection holds.',
    defaultTerms: {
      deliverable: 'Vehicle or equipment with verified VIN/serial and title documents',
      inspectionWindow: '5 days for independent mechanical inspection',
      acceptanceCriteria: 'Inspection report, diagnostics, and title transfer cleared',
    },
  },
  {
    id: 'REAL_ESTATE_RENTAL',
    label: 'Real Estate & Deposits',
    shortDesc: 'Rental deposits, booking holds, title milestones, and brokerage.',
    defaultTerms: {
      deliverable: 'Signed lease or title verification document & key handoff',
      inspectionWindow: '72 hours post-document verification',
      acceptanceCriteria: 'Condition checklist and closing documents signed by both sides',
    },
  },
  {
    id: 'DESIGN_MEDIA',
    label: 'Design, Video & Creative',
    shortDesc: 'Brand systems, commercial video, photography, and usage rights.',
    defaultTerms: {
      deliverable: 'Final layered source files, exports, and commercial license',
      inspectionWindow: '48 hours post-delivery',
      acceptanceCriteria: 'Matches approved brief, resolution, and revision scope',
    },
  },
  {
    id: 'LOCAL_SERVICES',
    label: 'Services & Contracting',
    shortDesc: 'Consulting, renovations, solar, events, and on-site installations.',
    defaultTerms: {
      deliverable: 'Completed service scope per written proposal or work order',
      inspectionWindow: '48 hours post-completion',
      acceptanceCriteria: 'Work inspected and signed off against agreed checklist',
    },
  },
  {
    id: 'AGRICULTURE_COMMODITIES',
    label: 'Trade & Bulk Commodities',
    shortDesc: 'Agricultural lots, raw materials, export orders, and lab checks.',
    defaultTerms: {
      deliverable: 'Lot delivered to agreed warehouse or port with weight ticket',
      inspectionWindow: '48 hours for quality, weight, and lab inspection',
      acceptanceCriteria: 'Independent grade, quantity, and quality certificate verified',
    },
  },
  {
    id: 'LOGISTICS_FREIGHT',
    label: 'Shipping, Freight & Customs',
    shortDesc: 'Cross-border freight, customs clearance, and carrier release holds.',
    defaultTerms: {
      deliverable: 'Cleared shipment released at destination with bill of lading',
      inspectionWindow: '48 hours at destination receiving dock',
      acceptanceCriteria: 'Container seal, manifest, and customs receipt verified intact',
    },
  },
  {
    id: 'CUSTOM',
    label: 'Custom Protected Agreement',
    shortDesc: 'Any peer-to-peer payment, private sale, or international contract.',
    defaultTerms: {
      deliverable: 'Custom goods, funds, or milestone deliverables defined by both parties',
      inspectionWindow: '72 hours post-submission',
      acceptanceCriteria: 'Written confirmation or signed proof of completion',
    },
  },
];

export const GLOBAL_PAYMENT_METHOD_OPTIONS = [
  { id: 'BANK_WIRE_SWIFT', label: 'Bank Wire / SWIFT', region: 'Global' },
  { id: 'SEPA', label: 'SEPA Bank Transfer', region: 'Europe' },
  { id: 'ACH_US', label: 'ACH / Domestic Bank', region: 'North America' },
  { id: 'CARD_WALLET', label: 'Card / Apple Pay / Google Pay', region: 'Global' },
  { id: 'WISE_REVOLUT', label: 'Wise / Revolut / Multi-Currency', region: 'Global' },
  { id: 'PAYPAL', label: 'PayPal', region: 'Global' },
  { id: 'STABLECOIN_VAULT', label: 'Digital Dollar / Smart Vault (USDT, USDC, ETH, BTC)', region: 'Global' },
  { id: 'LOCAL_MOBILE_MONEY', label: 'Regional Mobile Money (M-Pesa, Telebirr, Local Banks)', region: 'Africa & Emerging' },
] as const;

export const ETHIOPIAN_PAYMENT_RAILS: PaymentRail[] = [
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

export const PAYMENT_RAIL_LABELS: Record<PaymentRail, string> = {
  ONCHAIN_VAULT: 'On-Chain Smart Vault',
  TELEBIRR: 'Telebirr',
  CBE_BIRR: 'CBE Birr',
  CBE_TRANSFER: 'CBE (Commercial Bank of Ethiopia)',
  ABYSSINIA: 'Bank of Abyssinia (BOA)',
  DASHEN_AMOLE: 'Dashen Bank / Amole',
  AWASH_BIRR: 'Awash Bank / AwashBirr',
  COOP_BANK: 'Cooperative Bank of Oromia (Coopbank)',
  OROMIA_BANK: 'Oromia Bank (OrooDigital)',
  TSEHAY_BANK: 'Tsehay Bank',
  MPESA_ETHIOPIA: 'M-PESA Ethiopia (Safaricom)',
  WEGAGEN_BANK: 'Wegagen Bank',
  HIBRET_BANK: 'Hibret Bank',
  NIB_BANK: 'Nib International Bank (NIB)',
  ZEMEN_BANK: 'Zemen Bank',
  BUNNA_BANK: 'Bunna Bank',
  BERHAN_BANK: 'Berhan Bank',
  ABAY_BANK: 'Abay Bank',
  ENAT_BANK: 'Enat Bank',
  LION_BANK: 'Lion International Bank (Anbesa)',
  ADDIS_BANK: 'Addis International Bank',
  GLOBAL_BANK: 'Global Bank Ethiopia (Debub Global)',
  ZAMZAM_BANK: 'ZamZam Bank (Interest-Free)',
  HIJRA_BANK: 'Hijra Bank (Interest-Free)',
  SHABELLE_BANK: 'Shabelle Bank',
  SINQEE_BANK: 'Siinqee Bank',
  AHADU_BANK: 'Ahadu Bank',
  AMHARA_BANK: 'Amhara Bank',
  TSIDEY_BANK: 'Tsedey Bank',
  GOH_BETOCH: 'Goh Betoch Bank',
  GADAA_BANK: 'Gadaa Bank',
  RAMMIS_BANK: 'Rammis Bank (Interest-Free)',
  HELLO_CASH: 'HelloCash',
  KACHA: 'Kacha Mobile Money',
  CHAPA: 'Chapa / ArifPay Bank Rail',
};

export function formatReceivingRailsEntries(
  rails?: ReceivingRails
): Array<{ railKey: string; label: string; value: string }> {
  if (!rails) return [];
  const entries: Array<{ railKey: string; label: string; value: string }> = [];
  if (rails.telebirr) entries.push({ railKey: 'TELEBIRR', label: 'Telebirr', value: rails.telebirr });
  if (rails.cbeAccount) entries.push({ railKey: 'CBE_TRANSFER', label: 'CBE Account', value: rails.cbeAccount });
  if (rails.cbeBirr) entries.push({ railKey: 'CBE_BIRR', label: 'CBE Birr', value: rails.cbeBirr });
  if (rails.abyssinia) entries.push({ railKey: 'ABYSSINIA', label: 'Abyssinia', value: rails.abyssinia });
  if (rails.dashen) entries.push({ railKey: 'DASHEN_AMOLE', label: 'Dashen / Amole', value: rails.dashen });
  if (rails.awash) entries.push({ railKey: 'AWASH_BIRR', label: 'Awash / AwashBirr', value: rails.awash });
  if (rails.coopBank) entries.push({ railKey: 'COOP_BANK', label: 'Coopbank', value: rails.coopBank });
  if (rails.oromiaBank) entries.push({ railKey: 'OROMIA_BANK', label: 'Oromia Bank', value: rails.oromiaBank });
  if (rails.tsehayBank) entries.push({ railKey: 'TSEHAY_BANK', label: 'Tsehay Bank', value: rails.tsehayBank });
  if (rails.mpesa) entries.push({ railKey: 'MPESA_ETHIOPIA', label: 'M-PESA Ethiopia', value: rails.mpesa });
  if (rails.otherBanks) {
    for (const [k, v] of Object.entries(rails.otherBanks)) {
      if (!v) continue;
      const label = PAYMENT_RAIL_LABELS[k as PaymentRail] || k;
      if (!entries.some((e) => e.railKey === k)) {
        entries.push({ railKey: k, label, value: v });
      }
    }
  }
  return entries;
}

export function getNicheLabel(niche: NicheCategory): string {
  if (niche === 'P2P_CRYPTO_EXCHANGE') return 'P2P Crypto <-> ETB';
  return NICHE_CATALOG.find((n) => n.id === niche)?.label || niche;
}

export const CRYPTO_APP_CATALOG: Array<{
  id: CryptoAppId;
  name: string;
  category: 'EXCHANGE' | 'WALLET';
  supportsMemoTag?: boolean;
}> = [
  { id: 'BYBIT', name: 'Bybit', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'MEXC', name: 'MEXC Global', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'BINANCE', name: 'Binance', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'OKX', name: 'OKX', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'KUCOIN', name: 'KuCoin', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'GATEIO', name: 'Gate.io', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'BITGET', name: 'Bitget', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'KRAKEN', name: 'Kraken', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'COINBASE', name: 'Coinbase', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'HTX', name: 'HTX (Huobi)', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'BINGX', name: 'BingX', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'COINEX', name: 'CoinEx', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'CRYPTO_COM', name: 'Crypto.com', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'BITFINEX', name: 'Bitfinex', category: 'EXCHANGE', supportsMemoTag: true },
  { id: 'TELEGRAM_WALLET', name: 'Telegram Wallet (TON / USDT)', category: 'WALLET', supportsMemoTag: true },
  { id: 'METAMASK', name: 'MetaMask', category: 'WALLET' },
  { id: 'TRUST_WALLET', name: 'Trust Wallet', category: 'WALLET' },
  { id: 'COINBASE_WALLET', name: 'Coinbase Wallet', category: 'WALLET' },
  { id: 'PHANTOM', name: 'Phantom Wallet', category: 'WALLET' },
  { id: 'RABBY', name: 'Rabby Wallet', category: 'WALLET' },
  { id: 'LEDGER', name: 'Ledger Live', category: 'WALLET' },
  { id: 'TREZOR', name: 'Trezor Suite', category: 'WALLET' },
  { id: 'SAFEPAL', name: 'SafePal Wallet', category: 'WALLET' },
  { id: 'EXODUS', name: 'Exodus Wallet', category: 'WALLET' },
  { id: 'OTHER_CRYPTO_APP', name: 'Other External Crypto App', category: 'WALLET', supportsMemoTag: true },
];

export const CRYPTO_NETWORK_CATALOG: Array<{
  id: CryptoTransferNetwork;
  label: string;
  shortTag: string;
  isEvm: boolean;
  supportedAssets: Array<Exclude<CurrencyCode, 'ETB'>>;
}> = [
  { id: 'TRON_TRC20', label: 'Tron (TRC-20)', shortTag: 'TRC-20', isEvm: false, supportedAssets: ['USDT', 'USDC'] },
  { id: 'POLYGON', label: 'Polygon PoS', shortTag: 'POL', isEvm: true, supportedAssets: ['USDT', 'USDC', 'ETH'] },
  { id: 'ARBITRUM', label: 'Arbitrum One', shortTag: 'ARB', isEvm: true, supportedAssets: ['USDT', 'USDC', 'ETH'] },
  { id: 'BASE', label: 'Base Mainnet', shortTag: 'BASE', isEvm: true, supportedAssets: ['USDC', 'ETH'] },
  { id: 'ETHEREUM', label: 'Ethereum (ERC-20)', shortTag: 'ERC-20', isEvm: true, supportedAssets: ['USDT', 'USDC', 'ETH'] },
  { id: 'BSC', label: 'BNB Smart Chain (BEP-20)', shortTag: 'BEP-20', isEvm: true, supportedAssets: ['USDT', 'USDC', 'ETH'] },
  { id: 'TON', label: 'TON Network', shortTag: 'TON', isEvm: false, supportedAssets: ['USDT'] },
  { id: 'SOLANA', label: 'Solana (SPL)', shortTag: 'SOL', isEvm: false, supportedAssets: ['USDT', 'USDC'] },
  { id: 'BITCOIN', label: 'Bitcoin Mainnet', shortTag: 'BTC', isEvm: false, supportedAssets: ['BTC'] },
];
