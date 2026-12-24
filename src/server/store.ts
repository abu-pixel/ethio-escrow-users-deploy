import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import {
  buildAdminDatabaseExport,
  getSqliteDiagnostics,
  initSqliteStore,
  loadStateFromSqlite,
  syncStateToSqlite,
  type ExportDataset,
  type SqliteDiagnostics,
} from './sqliteStore.ts';
import { canonicalizeIdentifier, normalizeReceiptReference } from './antiFarm.ts';
import type {
  AdminSessionRecord,
  BannedEntityRecord,
  CryptoTransferNetwork,
  CryptoTransferRecord,
  CurrencyCode,
  DatabaseState,
  DepositIntentRecord,
  EscrowOrderRecord,
  FeeRevenueRecord,
  IdempotencyRecord,
  LinkedCryptoDestinationRecord,
  OperatorHoldingAccount,
  OperatorPasskeyCredential,
  P2POfferRecord,
  PaymentRail,
  PlatformAdminSettings,
  SecurityThreatEvent,
  SmsBridgeEventRecord,
  UserRecord,
  WithdrawalRecord,
} from './types.ts';

const rawDatabaseUrl = process.env.DATABASE_URL?.trim() || '';

const pool = rawDatabaseUrl
  ? new pg.Pool({
      connectionString: rawDatabaseUrl,
      max: 5,
      connectionTimeoutMillis: 5000,
      query_timeout: 15000,
    })
  : null;
pool?.on('error', (err) => console.error('[postgres] idle client error:', err.message));

const sqlClient = pool
  ? {
      query: async (text: string, params: unknown[] = [], _options?: unknown) =>
        (await pool.query(text, params)).rows,
    }
  : null;

const dataDir = process.env.ETHIO_ESCROW_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data');
const jsonDbPath = path.join(dataDir, 'ethio-escrow-db.json');
const sqliteDbPath = path.join(dataDir, 'ethio-escrow.db');
const sqliteWalPath = path.join(dataDir, 'ethio-escrow.db-wal');

let writeChain: Promise<void> = Promise.resolve();
const escrowLocks = new Map<string, Promise<void>>();
const userLocks = new Map<string, Promise<void>>();
let neonReady = false;
let lastObservedDiskMtimeMs = 0;
let lastRemoteUpdatedAtMs = 0;
let lastRemoteSyncAttemptMs = 0;
let remoteSyncInFlight: Promise<void> | null = null;

function localHashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

function localCanonicalTermsHash(input: {
  title: string;
  nicheCategory: string;
  terms: Record<string, string>;
  currency: string;
  amount: number;
  buyerId: string;
  sellerId: string;
}): string {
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

  return '0x' + crypto.createHash('sha256').update(canonical).digest('hex');
}

function buildDefaultHoldingAccounts(now: string): OperatorHoldingAccount[] {
  return [
    {
      id: 'hold_telebirr_main',
      label: 'Operator Telebirr Holding Desk',
      rail: 'TELEBIRR',
      accountName: 'Ethio-Escrow Clearing Desk',
      accountNumber: '+251 900 000 000',
      notes: 'Include the EE-XXXX-XXXX memo code when sending to operator holding.',
      isActive: true,
      createdAt: now,
    },
    {
      id: 'hold_cbe_main',
      label: 'Operator CBE Clearing Account',
      rail: 'CBE_TRANSFER',
      accountName: 'Ethio-Escrow Clearing PLC',
      accountNumber: '1000492019482',
      notes: 'Commercial Bank of Ethiopia holding ledger for verified high-value escrows.',
      isActive: false,
      createdAt: now,
    },
  ];
}

function buildInitialState(): DatabaseState {
  const now = new Date().toISOString();
  const demoPass = localHashPassword('EthioDemo@2026');
  const merchantPass = localHashPassword('AddisFX@2026');
  const arbPass = localHashPassword('Arbitrator@2026');

  const users: Record<string, UserRecord> = {
    usr_client_selam: {
      id: 'usr_client_selam',
      identifier: 'selam@ethioescrow.et',
      fullName: 'Selamawit Tadesse',
      role: 'TRADER',
      walletAddress: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      walletVerified: true,
      receivingRails: {
        telebirr: '+251911245890',
        cbeAccount: '1000284910294',
        dashen: '50192837461',
      },
      supportProfile: {
        phoneNumber: '+251911245890',
        cityRegion: 'Addis Ababa / Bole',
        telegramHandle: '@selam_tadesse',
        idDocumentType: 'FAYDA',
        idNumberRef: 'FAY-8841-2026',
        supportConsent: true,
        updatedAt: now,
      },
      kycTier: 1,
      totpEnabled: false,
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      tokenVersion: 1,
      ratingAvg: 4.95,
      completedCount: 18,
      createdAt: now,
    },
    usr_merchant_addisfx: {
      id: 'usr_merchant_addisfx',
      identifier: 'addisfx@ethioescrow.et',
      fullName: 'AddisFX Verified Liquidity',
      role: 'MERCHANT',
      walletAddress: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
      walletVerified: true,
      receivingRails: {
        telebirr: '+251912990112',
        cbeBirr: '+251912990112',
        cbeAccount: '1000112233445',
        abyssinia: '88291034',
        dashen: '55102938471',
        awash: '0132098765400',
        coopBank: '1000084756321',
        oromiaBank: '1049283746501',
        tsehayBank: '2019485726101',
        mpesa: '+251712990112',
      },
      supportProfile: {
        phoneNumber: '+251912990112',
        cityRegion: 'Addis Ababa / Kazanchis',
        telegramHandle: '@addisfx_desk',
        idDocumentType: 'PASSPORT',
        idNumberRef: 'EP-449102',
        supportConsent: true,
        updatedAt: now,
      },
      kycTier: 2,
      totpEnabled: false,
      passwordHash: merchantPass.hash,
      passwordSalt: merchantPass.salt,
      tokenVersion: 1,
      ratingAvg: 4.98,
      completedCount: 312,
      createdAt: now,
    },
    usr_arb_council: {
      id: 'usr_arb_council',
      identifier: 'arbitrator@ethioescrow.et',
      fullName: 'Hana Girma (Lead Arbitrator)',
      role: 'ARBITRATOR',
      walletAddress: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
      walletVerified: true,
      receivingRails: {
        telebirr: '+251911550088',
        cbeAccount: '1000998877665',
      },
      kycTier: 2,
      totpEnabled: false,
      passwordHash: arbPass.hash,
      passwordSalt: arbPass.salt,
      tokenVersion: 1,
      ratingAvg: 5.0,
      completedCount: 94,
      createdAt: now,
    },
  };

  const p2pOffers: P2POfferRecord[] = [
    {
      id: 'p2p_usdt_poly_1',
      merchantId: 'usr_merchant_addisfx',
      merchantName: 'AddisFX Verified Liquidity',
      completionRate: 99.4,
      completedTrades: 312,
      avgReleaseMinutes: 6,
      side: 'SELL_CRYPTO',
      cryptoAsset: 'USDT',
      chain: 'Polygon',
      priceEtbPerUnit: 132.5,
      minEtb: 2500,
      maxEtb: 450000,
      availableCrypto: 18500,
      paymentMethods: [
        'TELEBIRR',
        'CBE_TRANSFER',
        'CBE_BIRR',
        'DASHEN_AMOLE',
        'AWASH_BIRR',
        'ABYSSINIA',
        'COOP_BANK',
        'OROMIA_BANK',
        'TSEHAY_BANK',
        'MPESA_ETHIOPIA',
      ],
      isActive: true,
      createdAt: now,
    },
    {
      id: 'p2p_usdc_arb_1',
      merchantId: 'usr_merchant_addisfx',
      merchantName: 'AddisFX Verified Liquidity',
      completionRate: 99.4,
      completedTrades: 312,
      avgReleaseMinutes: 7,
      side: 'SELL_CRYPTO',
      cryptoAsset: 'USDC',
      chain: 'Arbitrum',
      priceEtbPerUnit: 132.2,
      minEtb: 3000,
      maxEtb: 300000,
      availableCrypto: 12000,
      paymentMethods: [
        'CBE_TRANSFER',
        'TELEBIRR',
        'DASHEN_AMOLE',
        'COOP_BANK',
        'OROMIA_BANK',
        'TSEHAY_BANK',
      ],
      isActive: true,
      createdAt: now,
    },
    {
      id: 'p2p_eth_trc_buy_1',
      merchantId: 'usr_merchant_addisfx',
      merchantName: 'AddisFX Verified Liquidity',
      completionRate: 99.4,
      completedTrades: 312,
      avgReleaseMinutes: 8,
      side: 'BUY_CRYPTO',
      cryptoAsset: 'USDT',
      chain: 'Tron TRC-20',
      priceEtbPerUnit: 129.8,
      minEtb: 5000,
      maxEtb: 500000,
      availableCrypto: 25000,
      paymentMethods: ['TELEBIRR', 'CBE_TRANSFER', 'AWASH_BIRR', 'ABYSSINIA', 'DASHEN_AMOLE'],
      isActive: true,
      createdAt: now,
    },
    {
      id: 'p2p_btc_1',
      merchantId: 'usr_merchant_addisfx',
      merchantName: 'AddisFX Verified Liquidity',
      completionRate: 99.4,
      completedTrades: 312,
      avgReleaseMinutes: 12,
      side: 'SELL_CRYPTO',
      cryptoAsset: 'BTC',
      chain: 'Ethereum',
      priceEtbPerUnit: 11850000,
      minEtb: 15000,
      maxEtb: 1500000,
      availableCrypto: 0.85,
      paymentMethods: ['CBE_TRANSFER', 'DASHEN_AMOLE', 'ABYSSINIA', 'AWASH_BIRR', 'ZEMEN_BANK'],
      isActive: true,
      createdAt: now,
    },
  ];

  const sampleEscrowId = 'ESC-2026-1042';
  const sampleTerms = {
    deliverable: 'Full React + SaaS payment dashboard milestone delivery',
    inspectionWindow: '72 hours post-submission',
    acceptanceCriteria: 'Clean repository commit + passing verification checklist',
  };

  const sampleEscrow: EscrowOrderRecord = {
    id: sampleEscrowId,
    onchainEscrowId: 1001,
    buyerId: 'usr_client_selam',
    buyerName: 'Selamawit Tadesse',
    sellerId: 'usr_merchant_addisfx',
    sellerName: 'AddisFX Verified Liquidity',
    sellerReceivingRails: users.usr_merchant_addisfx.receivingRails,
    nicheCategory: 'FREELANCE_SOFTWARE',
    title: 'Addis FinTech Portal Phase-2 UI Delivery',
    terms: sampleTerms,
    termsHash: localCanonicalTermsHash({
      title: 'Addis FinTech Portal Phase-2 UI Delivery',
      nicheCategory: 'FREELANCE_SOFTWARE',
      terms: sampleTerms,
      currency: 'ETB',
      amount: 45000,
      buyerId: 'usr_client_selam',
      sellerId: 'usr_merchant_addisfx',
    }),
    currency: 'ETB',
    amount: 45000,
    feeAmount: 450,
    sellerServiceFeeRate: 0.01,
    sellerServiceFeeAmount: 450,
    netRecipientAmount: 44550,
    paymentRail: 'CBE_TRANSFER',
    settlementMode: 'DIRECT_P2P',
    operatorHoldingStage: 'NONE',
    etbPaymentMemo: 'EE-1042-A8C1',
    custodyVerification: 'LEDGER_RESERVED',
    status: 'FUNDED',
    fundingDeadline: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
    createdAt: now,
    updatedAt: now,
    auditLogs: [
      {
        id: crypto.randomUUID(),
        escrowId: sampleEscrowId,
        actorId: 'usr_client_selam',
        actorName: 'Selamawit Tadesse',
        action: 'ESCROW_CREATED_AND_FUNDED',
        ipAddress: '127.0.0.1',
        metadata: { amount: 45000, currency: 'ETB', feeRate: 0.01 },
        createdAt: now,
      },
    ],
  };

  const holdingAccounts = buildDefaultHoldingAccounts(now);

  const adminSettings: PlatformAdminSettings = {
    defaultSettlementMode: 'DIRECT_P2P',
    allowUserModeSelection: true,
    cryptoSellerFeeRate: 0.01,
    externalTransferFeeRate: 0.015,
    adminSecurityLevel: 'OPEN',
    allowAnyAdminDevice: true,
    platformFrozen: false,
    platformFreezeReason: '',
    allowSandboxDemo: process.env.ETHIO_ESCROW_ENABLE_DEMO !== 'false',
    activeHoldingAccountId: holdingAccounts[0].id,
    holdingAccounts,
    passkeys: [],
    masterEnrollmentLocked: false,
    feePolicyVersion: 3,
    updatedAt: now,
  };

  return {
    nextOnchainId: 1002,
    users,
    p2pOffers,
    escrows: {
      [sampleEscrowId]: sampleEscrow,
    },
    claimableBalances: {
      usr_client_selam: {
        ETB: 75000,
        USDT: 1250,
        USDC: 450,
        ETH: 0.35,
        BTC: 0.015,
      },
      usr_merchant_addisfx: {
        ETB: 180000,
        USDT: 4500,
        USDC: 1500,
      },
    },
    withdrawals: [],
    idempotency: {},
    smsBridgeEvents: [],
    adminSettings,
    feeRevenues: [],
    bannedEntities: [],
    securityEvents: [],
    adminSessions: {},
    linkedDestinations: {},
    cryptoTransfers: [],
    depositIntents: {},
  };
}

function normalizeDatabaseState(raw: DatabaseState): DatabaseState {
  const now = new Date().toISOString();
  const s = raw;
  if (!s.users) s.users = {};
  if (!Array.isArray(s.p2pOffers)) s.p2pOffers = [];
  if (!s.escrows) s.escrows = {};
  if (!s.claimableBalances) s.claimableBalances = {};
  if (!Array.isArray(s.withdrawals)) s.withdrawals = [];
  if (!s.idempotency) s.idempotency = {};
  if (!Array.isArray(s.smsBridgeEvents)) s.smsBridgeEvents = [];
  if (!Array.isArray(s.feeRevenues)) s.feeRevenues = [];
  if (!Array.isArray(s.bannedEntities)) s.bannedEntities = [];
  if (!Array.isArray(s.securityEvents)) s.securityEvents = [];
  if (!s.adminSessions) s.adminSessions = {};
  if (!s.linkedDestinations) s.linkedDestinations = {};
  if (!Array.isArray(s.cryptoTransfers)) s.cryptoTransfers = [];
  if (!s.depositIntents) s.depositIntents = {};

  if (!s.adminSettings) {
    const holdingAccounts = buildDefaultHoldingAccounts(now);
    s.adminSettings = {
      defaultSettlementMode: 'DIRECT_P2P',
      allowUserModeSelection: true,
      cryptoSellerFeeRate: 0.01,
      externalTransferFeeRate: 0.015,
      adminSecurityLevel: 'OPEN',
      allowAnyAdminDevice: true,
      platformFrozen: false,
      platformFreezeReason: '',
      allowSandboxDemo: process.env.ETHIO_ESCROW_ENABLE_DEMO !== 'false',
      activeHoldingAccountId: holdingAccounts[0].id,
      holdingAccounts,
      passkeys: [],
      masterEnrollmentLocked: false,
      feePolicyVersion: 4,
      updatedAt: now,
    };
  }

  const cfg = s.adminSettings;
  if (!Array.isArray(cfg.passkeys)) cfg.passkeys = [];
  if (!Array.isArray(cfg.feeCollectionWallets)) cfg.feeCollectionWallets = [];
  if (!Array.isArray(cfg.holdingAccounts) || cfg.holdingAccounts.length === 0) {
    cfg.holdingAccounts = buildDefaultHoldingAccounts(now);
    cfg.activeHoldingAccountId = cfg.holdingAccounts[0].id;
  }
  if (!cfg.adminSecurityLevel) {
    cfg.adminSecurityLevel = 'OPEN';
  }
  if (cfg.allowAnyAdminDevice === undefined) {
    cfg.allowAnyAdminDevice = true;
  }
  if (cfg.allowSandboxDemo === undefined) {
    cfg.allowSandboxDemo = process.env.ETHIO_ESCROW_ENABLE_DEMO !== 'false';
  }

  if ((cfg.feePolicyVersion || 1) < 4) {
    if (
      cfg.cryptoSellerFeeRate === 0.012 ||
      cfg.cryptoSellerFeeRate === 0.05 ||
      cfg.cryptoSellerFeeRate === 0.1 ||
      cfg.cryptoSellerFeeRate === undefined
    ) {
      cfg.cryptoSellerFeeRate = 0.01;
    }
    if (cfg.externalTransferFeeRate === 0.1 || cfg.externalTransferFeeRate === undefined) {
      cfg.externalTransferFeeRate = 0.015;
    }
    cfg.feePolicyVersion = 4;
    cfg.updatedAt = now;
  }
  if (cfg.externalTransferFeeRate === undefined) {
    cfg.externalTransferFeeRate = 0.015;
  }

  return s;
}

function getLatestDiskMtimeMs(): number {
  let maxMtime = 0;
  for (const p of [sqliteDbPath, sqliteWalPath, jsonDbPath]) {
    try {
      if (fs.existsSync(p)) {
        const m = fs.statSync(p).mtimeMs;
        if (m > maxMtime) maxMtime = m;
      }
    } catch {
      // ignore
    }
  }
  return maxMtime;
}

function readLocalStateSync(): DatabaseState | null {
  try {
    initSqliteStore(dataDir);
    const fromSqlite = loadStateFromSqlite(dataDir);
    if (fromSqlite) return fromSqlite;
  } catch {
    // ignore
  }
  try {
    if (fs.existsSync(jsonDbPath)) {
      const raw = fs.readFileSync(jsonDbPath, 'utf8');
      const parsed = JSON.parse(raw) as DatabaseState;
      if (parsed && typeof parsed === 'object' && parsed.users && parsed.escrows) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function writeLocalStateSync(snapshot: DatabaseState): void {
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    syncStateToSqlite(dataDir, snapshot);
    const tmpPath = `${jsonDbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmpPath, jsonDbPath);
    lastObservedDiskMtimeMs = getLatestDiskMtimeMs();
  } catch {
    // read-only safe
  }
}

let state: DatabaseState = normalizeDatabaseState(readLocalStateSync() || buildInitialState());
lastObservedDiskMtimeMs = getLatestDiskMtimeMs();
if (!readLocalStateSync()) {
  writeLocalStateSync(state);
}

export function syncStoreFromDisk(): void {
  if (sqlClient && neonReady) return;
  const diskMtime = getLatestDiskMtimeMs();
  if (diskMtime <= lastObservedDiskMtimeMs) return;
  const loaded = readLocalStateSync();
  if (loaded) {
    state = normalizeDatabaseState(loaded);
    lastObservedDiskMtimeMs = diskMtime;
  }
}

async function neonQueryWithTimeout<T>(
  queryFn: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 15000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('timed out'), timeoutMs);
  try {
    return await queryFn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function loadStateFromNeon(): Promise<DatabaseState | null> {
  if (!sqlClient) return null;
  const run = async () => {
    await neonQueryWithTimeout(
      (signal) =>
        sqlClient.query(
          `CREATE TABLE IF NOT EXISTS ethio_escrow_state (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          [],
          { fetchOptions: { signal } }
        ),
      15000
    );
    return neonQueryWithTimeout(
      (signal) =>
        sqlClient.query('SELECT data, updated_at FROM ethio_escrow_state WHERE id = $1', ['main'], {
          fetchOptions: { signal },
        }),
      15000
    );
  };

  try {
    let rows: Array<{ data?: DatabaseState; updated_at?: string | Date }>;
    try {
      rows = (await run()) as Array<{ data?: DatabaseState; updated_at?: string | Date }>;
    } catch {
      await new Promise((r) => setTimeout(r, 1200));
      rows = (await run()) as Array<{ data?: DatabaseState; updated_at?: string | Date }>;
    }
    neonReady = true;
    if (rows.length > 0 && rows[0].data) {
      if (rows[0].updated_at) {
        const ts = new Date(rows[0].updated_at).getTime();
        if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
      }
      return normalizeDatabaseState(rows[0].data);
    }
    const inserted = (await neonQueryWithTimeout(
      (signal) =>
        sqlClient.query(
          `INSERT INTO ethio_escrow_state (id, data, updated_at)
           VALUES ('main', $1::jsonb, NOW())
           ON CONFLICT (id) DO NOTHING
           RETURNING updated_at`,
          [JSON.stringify(state)],
          { fetchOptions: { signal } }
        ),
      15000
    )) as Array<{ updated_at?: string | Date }>;
    if (inserted.length > 0 && inserted[0].updated_at) {
      const ts = new Date(inserted[0].updated_at).getTime();
      if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
    }
    return state;
  } catch (err) {
    console.error(
      '[store] Failed to load state from remote Postgres:',
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

let initPromise: Promise<void> | null = null;

function ensureInit(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      if (sqlClient) {
        const remote = await loadStateFromNeon();
        if (remote) {
          state = remote;
          writeLocalStateSync(state);
        }
      }
    })();
  }
  return initPromise;
}

export async function syncStateFromRemoteIfStale(force = false): Promise<void> {
  if (!sqlClient) return;
  await ensureInit();
  const nowMs = Date.now();
  if (!force && nowMs - lastRemoteSyncAttemptMs < 1500) {
    return;
  }
  if (remoteSyncInFlight) {
    return remoteSyncInFlight;
  }
  remoteSyncInFlight = (async () => {
    lastRemoteSyncAttemptMs = Date.now();
    try {
      const rows = (await neonQueryWithTimeout(
        (signal) =>
          sqlClient.query('SELECT updated_at FROM ethio_escrow_state WHERE id = $1', ['main'], {
            fetchOptions: { signal },
          }),
        6000
      )) as Array<{ updated_at?: string | Date }>;
      if (rows.length === 0) return;
      const remoteUpdatedMs = rows[0].updated_at
        ? new Date(rows[0].updated_at).getTime()
        : 0;
      if (!Number.isNaN(remoteUpdatedMs) && remoteUpdatedMs > lastRemoteUpdatedAtMs) {
        const dataRows = (await neonQueryWithTimeout(
          (signal) =>
            sqlClient.query(
              'SELECT data, updated_at FROM ethio_escrow_state WHERE id = $1',
              ['main'],
              { fetchOptions: { signal } }
            ),
          10000
        )) as Array<{ data?: DatabaseState; updated_at?: string | Date }>;
        if (dataRows.length > 0 && dataRows[0].data) {
          state = normalizeDatabaseState(dataRows[0].data);
          const confirmedTs = dataRows[0].updated_at
            ? new Date(dataRows[0].updated_at).getTime()
            : remoteUpdatedMs;
          if (!Number.isNaN(confirmedTs)) {
            lastRemoteUpdatedAtMs = confirmedTs;
          }
          neonReady = true;
          writeLocalStateSync(state);
        }
      }
    } catch {
      // Keep local/in-memory state if remote staleness check times out
    } finally {
      remoteSyncInFlight = null;
    }
  })();
  return remoteSyncInFlight;
}

async function persistState(): Promise<void> {
  writeChain = writeChain.then(async () => {
    writeLocalStateSync(state);
    if (!sqlClient) return;
    try {
      const payload = JSON.stringify(state);
      const write = () =>
        neonQueryWithTimeout(
          (signal) =>
            sqlClient.query(
              `INSERT INTO ethio_escrow_state (id, data, updated_at)
               VALUES ('main', $1::jsonb, NOW())
               ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
               RETURNING updated_at`,
              [payload],
              { fetchOptions: { signal } }
            ),
          15000
        ) as Promise<Array<{ updated_at?: string | Date }>>;
      let writtenRows: Array<{ updated_at?: string | Date }>;
      try {
        writtenRows = await write();
        neonReady = true;
      } catch {
        await new Promise((r) => setTimeout(r, 1200));
        writtenRows = await write();
        neonReady = true;
      }
      if (writtenRows.length > 0 && writtenRows[0].updated_at) {
        const ts = new Date(writtenRows[0].updated_at).getTime();
        if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
      }
    } catch (err) {
      console.error(
        '[store] Failed to persist state to remote Postgres (kept local copy only):',
        err instanceof Error ? err.message : String(err)
      );
      // keep local state
    }
  });
  return writeChain;
}

export async function withEscrowLock<T>(escrowId: string, fn: () => Promise<T>): Promise<T> {
  await ensureInit();
  const prev = escrowLocks.get(escrowId) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  escrowLocks.set(escrowId, prev.then(() => gate));
  await prev;
  try { return await fn(); } finally { release(); }
}

export async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await ensureInit();
  const prev = userLocks.get(userId) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  userLocks.set(userId, prev.then(() => gate));
  await prev;
  try { return await fn(); } finally { release(); }
}

export function getPublicStats() {
  const allEscrows = Object.values(state.escrows);
  const activeOffers = state.p2pOffers.filter((o) => o.isActive);
  return {
    totalEscrows: allEscrows.length,
    disputedCount: allEscrows.filter((e) => e.status === 'DISPUTED').length,
    activeP2POffers: activeOffers.length,
    supportedNiches: 11,
  };
}

export function findUserById(id: string): UserRecord | undefined {
  return state.users[id];
}

export function listAllUsers(): UserRecord[] {
  return Object.values(state.users);
}

export function findUserByIdentifier(identifier: string): UserRecord | undefined {
  const raw = identifier.trim().toLowerCase();
  const canon = canonicalizeIdentifier(identifier);
  return Object.values(state.users).find(
    (u) =>
      u.identifier.toLowerCase() === raw ||
      (u.canonicalIdentifier || canonicalizeIdentifier(u.identifier)) === canon
  );
}

export function listCounterparties(excludeUserId?: string) {
  return Object.values(state.users)
    .filter((u) => u.id !== excludeUserId && u.role !== 'ARBITRATOR')
    .map((u) => ({
      id: u.id, fullName: u.fullName, identifier: u.identifier, role: u.role,
      walletAddress: u.walletAddress, kycTier: u.kycTier,
      ratingAvg: u.ratingAvg, completedCount: u.completedCount,
    }));
}

export async function createUser(user: UserRecord): Promise<UserRecord> {
  await ensureInit();
  state.users[user.id] = { tokenVersion: 1, ...user };
  await persistState();
  return state.users[user.id];
}

export async function updateUser(user: UserRecord): Promise<UserRecord> {
  await ensureInit();
  state.users[user.id] = user;
  await persistState();
  return user;
}

export async function deleteUserAccount(userId: string): Promise<void> {
  await ensureInit();
  delete state.users[userId];
  delete state.claimableBalances[userId];
  if (state.linkedDestinations) delete state.linkedDestinations[userId];
  if (state.depositIntents) delete state.depositIntents[userId];
  state.p2pOffers = state.p2pOffers.filter((o) => o.merchantId !== userId);
  await persistState();
}

export function listP2POffers(): P2POfferRecord[] {
  return state.p2pOffers.filter((o) => o.isActive);
}

export function listMerchantP2POffers(merchantId: string): P2POfferRecord[] {
  return state.p2pOffers.filter((o) => o.merchantId === merchantId);
}

export function listAllP2POffersForAdmin(): P2POfferRecord[] {
  return [...state.p2pOffers];
}

export function findP2POfferById(id: string): P2POfferRecord | undefined {
  return state.p2pOffers.find((o) => o.id === id && o.isActive);
}

export function findAnyP2POfferById(id: string): P2POfferRecord | undefined {
  return state.p2pOffers.find((o) => o.id === id);
}

export async function createP2POffer(offer: P2POfferRecord): Promise<P2POfferRecord> {
  await ensureInit();
  state.p2pOffers.unshift(offer);
  await persistState();
  return offer;
}

export async function updateP2POffer(offer: P2POfferRecord): Promise<P2POfferRecord> {
  await ensureInit();
  const idx = state.p2pOffers.findIndex((o) => o.id === offer.id);
  if (idx >= 0) { state.p2pOffers[idx] = offer; await persistState(); }
  return offer;
}

export async function toggleP2POfferByAdmin(offerId: string, isActive: boolean): Promise<P2POfferRecord | null> {
  await ensureInit();
  const offer = state.p2pOffers.find((o) => o.id === offerId);
  if (!offer) return null;
  offer.isActive = isActive;
  await persistState();
  return offer;
}

export async function deleteP2POfferByAdmin(offerId: string): Promise<boolean> {
  await ensureInit();
  const before = state.p2pOffers.length;
  state.p2pOffers = state.p2pOffers.filter((o) => o.id !== offerId);
  if (state.p2pOffers.length < before) {
    await persistState();
    return true;
  }
  return false;
}

export async function deleteP2POffer(offerId: string): Promise<void> {
  await ensureInit();
  state.p2pOffers = state.p2pOffers.filter((o) => o.id !== offerId);
  await persistState();
}

export async function adjustP2POfferLiquidity(offerId: string, delta: number): Promise<void> {
  await ensureInit();
  const offer = state.p2pOffers.find((o) => o.id === offerId);
  if (offer) {
    offer.availableCrypto = Math.max(0, Number((offer.availableCrypto + delta).toFixed(8)));
    await persistState();
  }