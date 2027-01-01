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
import {
  calculateExternalWithdrawalQuote,
  DEFAULT_EXTERNAL_FEE_RATE,
  DEFAULT_IN_APP_FEE_RATE,
} from '../lib/cryptoFees.ts';
import {
  generateSafeNickname,
  resolvePublicDisplayName,
} from '../lib/nickname.ts';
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
let lastRemoteVersion = 0;
let lastRemoteSyncAttemptMs = 0;
let remoteSyncInFlight: Promise<void> | null = null;
let activeWritesCount = 0;
let lastCommittedSnapshotJson = '';
let needsMigrationPersist = false;

const SYNTHETIC_SEED_USER_IDS = new Set([
  'usr_client_selam',
  'usr_merchant_addisfx',
  'usr_arb_council',
]);

const SYNTHETIC_SEED_OFFER_IDS = new Set([
  'p2p_usdt_poly_1',
  'p2p_usdc_arb_1',
  'p2p_eth_trc_buy_1',
  'p2p_btc_1',
]);

const SYNTHETIC_SEED_ESCROW_IDS = new Set(['ESC-2026-1042']);

const SYNTHETIC_PLACEHOLDER_HOLDING_NUMBERS = new Set([
  '+251 900 000 000',
  '+251900000000',
  '1000492019482',
]);

function buildInitialState(): DatabaseState {
  const now = new Date().toISOString();

  const adminSettings: PlatformAdminSettings = {
    defaultSettlementMode: 'DIRECT_P2P',
    allowUserModeSelection: true,
    cryptoSellerFeeRate: DEFAULT_IN_APP_FEE_RATE,
    externalTransferFeeRate: DEFAULT_EXTERNAL_FEE_RATE,
    adminSecurityLevel: 'OPEN',
    allowAnyAdminDevice: true,
    platformFrozen: false,
    platformFreezeReason: '',
    allowSandboxDemo: process.env.ETHIO_ESCROW_ENABLE_DEMO === 'true',
    sandboxDemoPolicyVersion: 1,
    seedDataPurgedVersion: 1,
    activeHoldingAccountId: undefined,
    holdingAccounts: [],
    passkeys: [],
    masterEnrollmentLocked: false,
    feePolicyVersion: 5,
    updatedAt: now,
  };

  return {
    nextOnchainId: 1001,
    users: {},
    p2pOffers: [],
    escrows: {},
    claimableBalances: {},
    lockedBalances: {},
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
  if (!s.lockedBalances) s.lockedBalances = {};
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
    s.adminSettings = {
      defaultSettlementMode: 'DIRECT_P2P',
      allowUserModeSelection: true,
      cryptoSellerFeeRate: DEFAULT_IN_APP_FEE_RATE,
      externalTransferFeeRate: DEFAULT_EXTERNAL_FEE_RATE,
      adminSecurityLevel: 'OPEN',
      allowAnyAdminDevice: true,
      platformFrozen: false,
      platformFreezeReason: '',
      allowSandboxDemo: process.env.ETHIO_ESCROW_ENABLE_DEMO === 'true',
      sandboxDemoPolicyVersion: 1,
      seedDataPurgedVersion: 1,
      activeHoldingAccountId: undefined,
      holdingAccounts: [],
      passkeys: [],
      masterEnrollmentLocked: false,
      feePolicyVersion: 5,
      updatedAt: now,
    };
  }

  const cfg = s.adminSettings;
  if (!Array.isArray(cfg.passkeys)) cfg.passkeys = [];
  if (!Array.isArray(cfg.feeCollectionWallets)) cfg.feeCollectionWallets = [];
  if (!Array.isArray(cfg.holdingAccounts)) {
    cfg.holdingAccounts = [];
  }
  if (!cfg.adminSecurityLevel) {
    cfg.adminSecurityLevel = 'OPEN';
  }
  if (cfg.allowAnyAdminDevice === undefined) {
    cfg.allowAnyAdminDevice = true;
  }
  if ((cfg.sandboxDemoPolicyVersion || 0) < 1) {
    cfg.allowSandboxDemo = process.env.ETHIO_ESCROW_ENABLE_DEMO === 'true';
    cfg.sandboxDemoPolicyVersion = 1;
    needsMigrationPersist = true;
  }
  if (cfg.allowSandboxDemo === undefined) {
    cfg.allowSandboxDemo = process.env.ETHIO_ESCROW_ENABLE_DEMO === 'true';
  }

  // One-time safe cleanup: purge synthetic seed offers, sample escrow, fake balances,
  // unedited placeholder holding numbers, and unused seed accounts from existing Railway/local DBs.
  // NEVER touches real users, real offers, real escrows, or real operator accounts.
  if ((cfg.seedDataPurgedVersion || 0) < 1) {
    const beforeOffers = s.p2pOffers.length;
    s.p2pOffers = s.p2pOffers.filter(
      (o) =>
        !SYNTHETIC_SEED_OFFER_IDS.has(o.id) &&
        !SYNTHETIC_SEED_USER_IDS.has(o.merchantId) &&
        o.merchantName !== 'AddisFX Verified Liquidity'
    );
    if (s.p2pOffers.length !== beforeOffers) {
      needsMigrationPersist = true;
    }

    for (const [escId, esc] of Object.entries(s.escrows)) {
      const bothSynthetic =
        SYNTHETIC_SEED_USER_IDS.has(esc.buyerId) && SYNTHETIC_SEED_USER_IDS.has(esc.sellerId);
      if (SYNTHETIC_SEED_ESCROW_IDS.has(escId) || bothSynthetic) {
        delete s.escrows[escId];
        needsMigrationPersist = true;
      }
    }

    // Track seed IDs referenced by any REAL trade so we never break real history
    const referencedSeedIds = new Set<string>();
    for (const esc of Object.values(s.escrows)) {
      if (SYNTHETIC_SEED_USER_IDS.has(esc.buyerId)) referencedSeedIds.add(esc.buyerId);
      if (SYNTHETIC_SEED_USER_IDS.has(esc.sellerId)) referencedSeedIds.add(esc.sellerId);
    }
    for (const w of s.withdrawals) {
      if (SYNTHETIC_SEED_USER_IDS.has(w.userId)) referencedSeedIds.add(w.userId);
    }
    for (const tr of s.cryptoTransfers) {
      if (SYNTHETIC_SEED_USER_IDS.has(tr.userId)) referencedSeedIds.add(tr.userId);
      if (tr.recipientUserId && SYNTHETIC_SEED_USER_IDS.has(tr.recipientUserId)) {
        referencedSeedIds.add(tr.recipientUserId);
      }
    }

    for (const seedId of SYNTHETIC_SEED_USER_IDS) {
      if (!referencedSeedIds.has(seedId)) {
        if (s.users[seedId]) {
          delete s.users[seedId];
          needsMigrationPersist = true;
        }
        if (s.claimableBalances[seedId]) {
          delete s.claimableBalances[seedId];
          needsMigrationPersist = true;
        }
      } else if (s.users[seedId]) {
        // Release any device locks from legacy seed accounts without deleting real trade refs
        delete s.users[seedId].registeredDeviceHash;
        delete s.users[seedId].deviceDnaHash;
        needsMigrationPersist = true;
      }
    }

    // Remove only UNEDITED fake placeholder holding accounts (+251 900 000 000 / 1000492019482)
    const beforeHoldings = cfg.holdingAccounts.length;
    cfg.holdingAccounts = cfg.holdingAccounts.filter((acc) => {
      const compact = (acc.accountNumber || '').replace(/\s+/g, '');
      return !SYNTHETIC_PLACEHOLDER_HOLDING_NUMBERS.has(acc.accountNumber) && !SYNTHETIC_PLACEHOLDER_HOLDING_NUMBERS.has(compact);
    });
    if (cfg.holdingAccounts.length !== beforeHoldings) {
      cfg.activeHoldingAccountId = cfg.holdingAccounts[0]?.id;
      needsMigrationPersist = true;
    }

    cfg.seedDataPurgedVersion = 1;
    cfg.updatedAt = now;
    needsMigrationPersist = true;
  }

  if ((cfg.feePolicyVersion || 1) < 5) {
    if (
      cfg.cryptoSellerFeeRate === 0.012 ||
      cfg.cryptoSellerFeeRate === 0.05 ||
      cfg.cryptoSellerFeeRate === 0.1 ||
      cfg.cryptoSellerFeeRate === undefined
    ) {
      cfg.cryptoSellerFeeRate = DEFAULT_IN_APP_FEE_RATE;
    }
    if (
      cfg.externalTransferFeeRate === 0.015 ||
      cfg.externalTransferFeeRate === 0.1 ||
      cfg.externalTransferFeeRate === undefined
    ) {
      cfg.externalTransferFeeRate = DEFAULT_EXTERNAL_FEE_RATE;
    }
    cfg.feePolicyVersion = 5;
    cfg.updatedAt = now;
    needsMigrationPersist = true;
  }
  if (cfg.externalTransferFeeRate === undefined) {
    cfg.externalTransferFeeRate = DEFAULT_EXTERNAL_FEE_RATE;
  }

  // Privacy backfill: ensure every existing user has a unique public nickname
  // different from their real legal name, and replace real names on live P2P offers.
  const takenNicks = new Set<string>();
  for (const u of Object.values(s.users)) {
    if (u.nickname?.trim()) {
      const norm = u.nickname.trim().toLowerCase();
      u.nicknameNormalized = norm;
      takenNicks.add(norm);
    }
  }
  for (const u of Object.values(s.users)) {
    if (!u.nickname?.trim()) {
      const generated = generateSafeNickname(u.fullName, takenNicks);
      u.nickname = generated;
      u.nicknameNormalized = generated.toLowerCase();
      takenNicks.add(u.nicknameNormalized);
      needsMigrationPersist = true;
    }
  }
  for (const offer of s.p2pOffers) {
    const merchant = s.users[offer.merchantId];
    if (merchant) {
      const pubName = resolvePublicDisplayName(merchant);
      if (offer.merchantName !== pubName) {
        offer.merchantName = pubName;
        needsMigrationPersist = true;
      }
    }
  }
  for (const tr of s.cryptoTransfers || []) {
    if (tr.direction === 'INTERNAL') {
      const sender = s.users[tr.userId];
      if (sender) {
        const pubSender = resolvePublicDisplayName(sender);
        if (tr.userName !== pubSender) {
          tr.userName = pubSender;
          needsMigrationPersist = true;
        }
      }
      if (tr.recipientUserId) {
        const recipient = s.users[tr.recipientUserId];
        if (recipient) {
          const pubRecipient = resolvePublicDisplayName(recipient);
          if (tr.recipientUserName !== pubRecipient) {
            tr.recipientUserName = pubRecipient;
            needsMigrationPersist = true;
          }
        }
      }
    }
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
lastCommittedSnapshotJson = JSON.stringify(state);
lastObservedDiskMtimeMs = getLatestDiskMtimeMs();
if (!readLocalStateSync() || needsMigrationPersist) {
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
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            version BIGINT NOT NULL DEFAULT 1
          )`,
          [],
          { fetchOptions: { signal } }
        ),
      15000
    );
    await neonQueryWithTimeout(
      (signal) =>
        sqlClient.query(
          `ALTER TABLE ethio_escrow_state
           ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1`,
          [],
          { fetchOptions: { signal } }
        ),
      15000
    );
    return neonQueryWithTimeout(
      (signal) =>
        sqlClient.query(
          'SELECT data, updated_at, version FROM ethio_escrow_state WHERE id = $1',
          ['main'],
          { fetchOptions: { signal } }
        ),
      15000
    );
  };

  try {
    let rows: Array<{ data?: DatabaseState; updated_at?: string | Date; version?: string | number }>;
    try {
      rows = (await run()) as Array<{ data?: DatabaseState; updated_at?: string | Date; version?: string | number }>;
    } catch {
      await new Promise((r) => setTimeout(r, 1200));
      rows = (await run()) as Array<{ data?: DatabaseState; updated_at?: string | Date; version?: string | number }>;
    }
    neonReady = true;
    if (rows.length > 0 && rows[0].data) {
      if (rows[0].updated_at) {
        const ts = new Date(rows[0].updated_at).getTime();
        if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
      }
      const ver = Number(rows[0].version || 1);
      if (Number.isFinite(ver) && ver > 0) lastRemoteVersion = ver;
      const loaded = normalizeDatabaseState(rows[0].data);
      lastCommittedSnapshotJson = JSON.stringify(loaded);
      return loaded;
    }
    const inserted = (await neonQueryWithTimeout(
      (signal) =>
        sqlClient.query(
          `INSERT INTO ethio_escrow_state (id, data, updated_at, version)
           VALUES ('main', $1::jsonb, NOW(), 1)
           ON CONFLICT (id) DO NOTHING
           RETURNING updated_at, version`,
          [JSON.stringify(state)],
          { fetchOptions: { signal } }
        ),
      15000
    )) as Array<{ updated_at?: string | Date; version?: string | number }>;
    if (inserted.length > 0) {
      if (inserted[0].updated_at) {
        const ts = new Date(inserted[0].updated_at).getTime();
        if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
      }
      const ver = Number(inserted[0].version || 1);
      if (Number.isFinite(ver) && ver > 0) lastRemoteVersion = ver;
    } else {
      const existing = (await neonQueryWithTimeout(
        (signal) =>
          sqlClient.query(
            'SELECT data, updated_at, version FROM ethio_escrow_state WHERE id = $1',
            ['main'],
            { fetchOptions: { signal } }
          ),
        15000
      )) as Array<{ data?: DatabaseState; updated_at?: string | Date; version?: string | number }>;
      if (existing.length > 0 && existing[0].data) {
        if (existing[0].updated_at) {
          const ts = new Date(existing[0].updated_at).getTime();
          if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
        }
        const ver = Number(existing[0].version || 1);
        if (Number.isFinite(ver) && ver > 0) lastRemoteVersion = ver;
        const loaded = normalizeDatabaseState(existing[0].data);
        lastCommittedSnapshotJson = JSON.stringify(loaded);
        return loaded;
      }
    }
    lastCommittedSnapshotJson = JSON.stringify(state);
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
          lastCommittedSnapshotJson = JSON.stringify(state);
          writeLocalStateSync(state);
          if (needsMigrationPersist) {
            needsMigrationPersist = false;
            await persistState({ critical: false });
          }
        } else {
          // Transient cold-start error on Railway Postgres — retry on next request instead of staying stuck on local empty state
          initPromise = null;
        }
      } else if (needsMigrationPersist) {
        needsMigrationPersist = false;
        writeLocalStateSync(state);
      }
    })();
  }
  return initPromise;
}

async function pullAuthoritativeRemoteState(): Promise<boolean> {
  if (!sqlClient) return false;
  const dataRows = (await neonQueryWithTimeout(
    (signal) =>
      sqlClient.query(
        'SELECT data, updated_at, version FROM ethio_escrow_state WHERE id = $1',
        ['main'],
        { fetchOptions: { signal } }
      ),
    10000
  )) as Array<{ data?: DatabaseState; updated_at?: string | Date; version?: string | number }>;
  if (dataRows.length > 0 && dataRows[0].data) {
    state = normalizeDatabaseState(dataRows[0].data);
    lastCommittedSnapshotJson = JSON.stringify(state);
    if (dataRows[0].updated_at) {
      const confirmedTs = new Date(dataRows[0].updated_at).getTime();
      if (!Number.isNaN(confirmedTs)) lastRemoteUpdatedAtMs = confirmedTs;
    }
    const confirmedVer = Number(dataRows[0].version || 0);
    if (Number.isFinite(confirmedVer) && confirmedVer > 0) {
      lastRemoteVersion = confirmedVer;
    }
    neonReady = true;
    writeLocalStateSync(state);
    return true;
  }
  return false;
}

function rollbackInMemoryStateToLastCommitted(): void {
  if (!lastCommittedSnapshotJson) return;
  try {
    state = normalizeDatabaseState(JSON.parse(lastCommittedSnapshotJson) as DatabaseState);
    writeLocalStateSync(state);
  } catch {
    // Keep current state if snapshot parsing somehow fails
  }
}

export async function syncStateFromRemoteIfStale(force = false): Promise<void> {
  if (!sqlClient) return;
  await ensureInit();
  const nowMs = Date.now();
  if (!force && neonReady && nowMs - lastRemoteSyncAttemptMs < 1500) {
    return;
  }
  if (remoteSyncInFlight) {
    await remoteSyncInFlight;
    if (!force) return;
  }
  remoteSyncInFlight = (async () => {
    // Wait for any queued local write before pulling remote state so we never clobber in-flight commits
    await writeChain.catch(() => {});
    if (activeWritesCount > 0) return;
    lastRemoteSyncAttemptMs = Date.now();
    try {
      const versionBefore = lastRemoteVersion;
      const rows = (await neonQueryWithTimeout(
        (signal) =>
          sqlClient.query(
            'SELECT updated_at, version FROM ethio_escrow_state WHERE id = $1',
            ['main'],
            { fetchOptions: { signal } }
          ),
        6000
      )) as Array<{ updated_at?: string | Date; version?: string | number }>;
      if (rows.length === 0) return;
      const remoteUpdatedMs = rows[0].updated_at
        ? new Date(rows[0].updated_at).getTime()
        : 0;
      const remoteVersion = Number(rows[0].version || 0);
      const isNewer =
        (Number.isFinite(remoteVersion) && remoteVersion > lastRemoteVersion) ||
        (!Number.isNaN(remoteUpdatedMs) && remoteUpdatedMs > lastRemoteUpdatedAtMs);
      if (isNewer && activeWritesCount === 0 && lastRemoteVersion === versionBefore) {
        const dataRows = (await neonQueryWithTimeout(
          (signal) =>
            sqlClient.query(
              'SELECT data, updated_at, version FROM ethio_escrow_state WHERE id = $1',
              ['main'],
              { fetchOptions: { signal } }
            ),
          10000
        )) as Array<{ data?: DatabaseState; updated_at?: string | Date; version?: string | number }>;
        if (
          dataRows.length > 0 &&
          dataRows[0].data &&
          activeWritesCount === 0 &&
          lastRemoteVersion === versionBefore
        ) {
          state = normalizeDatabaseState(dataRows[0].data);
          lastCommittedSnapshotJson = JSON.stringify(state);
          const confirmedTs = dataRows[0].updated_at
            ? new Date(dataRows[0].updated_at).getTime()
            : remoteUpdatedMs;
          if (!Number.isNaN(confirmedTs)) {
            lastRemoteUpdatedAtMs = confirmedTs;
          }
          const confirmedVer = Number(dataRows[0].version || remoteVersion || 0);
          if (Number.isFinite(confirmedVer) && confirmedVer > 0) {
            lastRemoteVersion = confirmedVer;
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

async function persistState(opts?: { critical?: boolean }): Promise<void> {
  const isCritical = opts?.critical !== false;
  activeWritesCount += 1;
  const op = writeChain
    .catch(() => {})
    .then(async () => {
      if (!sqlClient) {
        writeLocalStateSync(state);
        lastCommittedSnapshotJson = JSON.stringify(state);
        return;
      }

      const payload = JSON.stringify(state);
      const expectedVersion = lastRemoteVersion;
      const runCasWrite = async (): Promise<
        Array<{ updated_at?: string | Date; version?: string | number }>
      > => {
        if (expectedVersion > 0) {
          return (await neonQueryWithTimeout(
            (signal) =>
              sqlClient.query(
                `UPDATE ethio_escrow_state
                 SET data = $1::jsonb, updated_at = NOW(), version = version + 1
                 WHERE id = 'main' AND version = $2
                 RETURNING updated_at, version`,
                [payload, expectedVersion],
                { fetchOptions: { signal } }
              ),
            15000
          )) as Array<{ updated_at?: string | Date; version?: string | number }>;
        }
        return (await neonQueryWithTimeout(
          (signal) =>
            sqlClient.query(
              `INSERT INTO ethio_escrow_state (id, data, updated_at, version)
               VALUES ('main', $1::jsonb, NOW(), 1)
               ON CONFLICT (id) DO NOTHING
               RETURNING updated_at, version`,
              [payload],
              { fetchOptions: { signal } }
            ),
          15000
        )) as Array<{ updated_at?: string | Date; version?: string | number }>;
      };

      let writtenRows: Array<{ updated_at?: string | Date; version?: string | number }>;
      let lastErr: unknown = null;
      const backoffs = [0, 400, 1200];
      writtenRows = [];
      let querySucceeded = false;

      for (let attempt = 0; attempt < backoffs.length; attempt += 1) {
        if (backoffs[attempt] > 0) {
          await new Promise((r) => setTimeout(r, backoffs[attempt]));
        }
        try {
          writtenRows = await runCasWrite();
          querySucceeded = true;
          neonReady = true;
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!querySucceeded) {
        console.error(
          '[store] Failed to persist state to remote Postgres:',
          lastErr instanceof Error ? lastErr.message : String(lastErr)
        );
        if (isCritical) {
          rollbackInMemoryStateToLastCommitted();
          throw new Error('DATABASE_WRITE_FAILED');
        }
        return;
      }

      if (writtenRows.length === 0) {
        // Optimistic concurrency conflict: the other service committed a newer version.
        // Never overwrite the newer row — reload authoritative state and reject this stale write.
        console.warn(
          `[store] Optimistic concurrency conflict on ethio_escrow_state (expected version=${expectedVersion}). Reloading latest state.`
        );
        try {
          await pullAuthoritativeRemoteState();
        } catch {
          rollbackInMemoryStateToLastCommitted();
        }
        if (isCritical) {
          throw new Error('STATE_CONFLICT');
        }
        return;
      }

      if (writtenRows[0].updated_at) {
        const ts = new Date(writtenRows[0].updated_at).getTime();
        if (!Number.isNaN(ts)) lastRemoteUpdatedAtMs = ts;
      }
      const nextVer = Number(writtenRows[0].version || 0);
      if (Number.isFinite(nextVer) && nextVer > 0) {
        lastRemoteVersion = nextVer;
      }
      lastCommittedSnapshotJson = payload;
      writeLocalStateSync(state);
    })
    .finally(() => {
      activeWritesCount = Math.max(0, activeWritesCount - 1);
    });

  writeChain = op.catch(() => {});
  return op;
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

export function findUserByNickname(
  nickname: string,
  excludeUserId?: string
): UserRecord | undefined {
  const norm = nickname.trim().toLowerCase();
  if (!norm) return undefined;
  return Object.values(state.users).find(
    (u) => u.id !== excludeUserId && (u.nicknameNormalized || u.nickname?.toLowerCase()) === norm
  );
}

export async function syncMerchantOfferDisplayName(
  merchantId: string,
  displayName: string
): Promise<void> {
  await ensureInit();
  let changed = false;
  for (const offer of state.p2pOffers) {
    if (offer.merchantId === merchantId && offer.merchantName !== displayName) {
      offer.merchantName = displayName;
      changed = true;
    }
  }
  if (changed) {
    await persistState();
  }
}

export function listCounterparties(excludeUserId?: string) {
  return Object.values(state.users)
    .filter((u) => u.id !== excludeUserId && u.role !== 'ARBITRATOR')
    .map((u) => {
      const publicName = resolvePublicDisplayName(u);
      return {
        id: u.id,
        fullName: publicName,
        nickname: publicName,
        identifier: u.identifier,
        role: u.role,
        walletAddress: u.walletAddress,
        kycTier: u.kycTier,
        ratingAvg: u.ratingAvg,
        completedCount: u.completedCount,
      };
    });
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
  if (state.lockedBalances) delete state.lockedBalances[userId];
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
  const offer = state.p2pOffers.find((o) => o.id === offerId);
  if (!offer) return false;
  if (offer.side === 'SELL_CRYPTO' && offer.lockedByOffer && offer.availableCrypto > 0) {
    await unlockBalanceFromOffer(offer.merchantId, offer.cryptoAsset, offer.availableCrypto);
  }
  state.p2pOffers = state.p2pOffers.filter((o) => o.id !== offerId);
  await persistState();
  return true;
}

export async function deleteP2POffer(offerId: string): Promise<void> {
  await ensureInit();
  state.p2pOffers = state.p2pOffers.filter((o) => o.id !== offerId);
  await persistState();
}

export async function adjustP2POfferLiquidity(offerId: string, delta: number): Promise<void> {
  await withEscrowLock(`offer:${offerId}`, async () => {
    await ensureInit();
    const offer = state.p2pOffers.find((o) => o.id === offerId);
    if (offer) {
      offer.availableCrypto = Math.max(0, Number((offer.availableCrypto + delta).toFixed(8)));
      if (offer.lockedByOffer) {
        offer.lockedCryptoAmount = offer.availableCrypto;
      }
      await persistState();
    }
  });
}

export async function reserveP2POfferLiquidity(
  offerId: string,
  amount: number
): Promise<{ ok: boolean; remaining: number }> {
  return withEscrowLock(`offer:${offerId}`, async () => {
    await ensureInit();
    const offer = state.p2pOffers.find((o) => o.id === offerId && o.isActive);
    if (!offer || !Number.isFinite(amount) || amount <= 0 || amount > offer.availableCrypto + 1e-12) {
      return { ok: false, remaining: offer?.availableCrypto ?? 0 };
    }
    offer.availableCrypto = Math.max(0, Number((offer.availableCrypto - amount).toFixed(8)));
    if (offer.lockedByOffer) {
      offer.lockedCryptoAmount = offer.availableCrypto;
    }
    await persistState();
    return { ok: true, remaining: offer.availableCrypto };
  });
}

export async function applyUserRating(targetUserId: string, score: number): Promise<void> {
  await ensureInit();
  const target = state.users[targetUserId];
  if (!target) return;
  const totalWeight = target.completedCount + 1;
  target.ratingAvg = Number((((target.ratingAvg * target.completedCount) + score) / totalWeight).toFixed(2));
  target.completedCount = totalWeight;
  for (const offer of state.p2pOffers) {
    if (offer.merchantId === targetUserId) offer.completedTrades = target.completedCount;
  }
  await persistState();
}

export function listEscrowsForUser(userId: string, includeDisputedForArbitrator = false): EscrowOrderRecord[] {
  return Object.values(state.escrows)
    .filter((e) => {
      if (e.buyerId === userId || e.sellerId === userId) return true;
      if (includeDisputedForArbitrator && e.status === 'DISPUTED') return true;
      return false;
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function listDisputedEscrows(): EscrowOrderRecord[] {
  return Object.values(state.escrows)
    .filter((e) => e.status === 'DISPUTED')
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function findEscrowById(id: string): EscrowOrderRecord | undefined {
  const found = state.escrows[id];
  if (!found) return undefined;
  return {
    ...found,
    terms: found.terms ? { ...found.terms } : {},
    auditLogs: Array.isArray(found.auditLogs) ? [...found.auditLogs] : [],
    ...(found.dispute ? { dispute: { ...found.dispute } } : {}),
  };
}

export function findEscrowByMemoOrId(textOrId: string): EscrowOrderRecord | undefined {
  const upper = textOrId.toUpperCase();
  const sorted = Object.values(state.escrows).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  const activeMemoMatch = sorted.find(
    (e) => (e.status === 'FUNDED' || e.status === 'CREATED') &&
      e.etbPaymentMemo && upper.includes(e.etbPaymentMemo.toUpperCase())
  );
  if (activeMemoMatch) return activeMemoMatch;
  const activeIdMatch = sorted.find(
    (e) => (e.status === 'FUNDED' || e.status === 'CREATED') &&
      (e.id.toUpperCase() === upper || upper.includes(e.id.toUpperCase()))
  );
  if (activeIdMatch) return activeIdMatch;
  return sorted.find(
    (e) => e.id.toUpperCase() === upper ||
      (e.etbPaymentMemo && upper.includes(e.etbPaymentMemo.toUpperCase())) ||
      upper.includes(e.id.toUpperCase())
  );
}

export function isProofReferenceUsedElsewhere(reference: string, excludeEscrowId: string): boolean {
  const norm = normalizeReceiptReference(reference);
  if (!norm || norm.length < 3) return false;
  return Object.values(state.escrows).some(
    (e) =>
      e.id !== excludeEscrowId &&
      e.status !== 'CANCELLED' &&
      e.status !== 'REFUNDED' &&
      e.proofReference &&
      normalizeReceiptReference(e.proofReference) === norm
  );
}

export function isOnchainTxHashUsedElsewhere(txHash: string, excludeEscrowId: string): boolean {
  const norm = txHash.trim().toLowerCase();
  if (!norm) return false;
  return Object.values(state.escrows).some(
    (e) => e.id !== excludeEscrowId && e.status !== 'CANCELLED' && e.status !== 'REFUNDED' &&
      e.onchainTxHash?.trim().toLowerCase() === norm
  );
}

export async function saveEscrow(escrow: EscrowOrderRecord): Promise<EscrowOrderRecord> {
  await ensureInit();
  state.escrows[escrow.id] = escrow;
  await persistState();
  return escrow;
}

export function allocateOnchainId(): number {
  const id = state.nextOnchainId;
  state.nextOnchainId += 1;
  return id;
}

export function getClaimableBalances(userId: string): Partial<Record<CurrencyCode, number>> {
  return { ...(state.claimableBalances[userId] || {}) };
}

export function getLockedBalances(userId: string): Partial<Record<CurrencyCode, number>> {
  return { ...((state.lockedBalances || {})[userId] || {}) };
}

export function getUserBalanceBreakdown(userId: string): {
  available: Partial<Record<CurrencyCode, number>>;
  lockedInOffers: Partial<Record<CurrencyCode, number>>;
  lockedInEscrows: Partial<Record<CurrencyCode, number>>;
  lockedTotal: Partial<Record<CurrencyCode, number>>;
} {
  const available = getClaimableBalances(userId);
  const lockedInOffers: Partial<Record<CurrencyCode, number>> = {};
  const lockedInEscrows: Partial<Record<CurrencyCode, number>> = {};
  for (const offer of state.p2pOffers) {
    if (offer.merchantId === userId && offer.side === 'SELL_CRYPTO' && offer.lockedByOffer && offer.availableCrypto > 0) {
      lockedInOffers[offer.cryptoAsset] = Number(
        ((lockedInOffers[offer.cryptoAsset] || 0) + offer.availableCrypto).toFixed(8)
      );
    }
  }
  for (const esc of Object.values(state.escrows)) {
    if (
      esc.sellerId === userId &&
      esc.fundingSource === 'OFFER_LOCKED' &&
      (esc.status === 'CREATED' || esc.status === 'FUNDED' || esc.status === 'PROOF_SUBMITTED' || esc.status === 'DISPUTED')
    ) {
      lockedInEscrows[esc.currency] = Number(
        ((lockedInEscrows[esc.currency] || 0) + esc.amount).toFixed(8)
      );
    }
  }
  const lockedTotal = getLockedBalances(userId);
  return { available, lockedInOffers, lockedInEscrows, lockedTotal };
}

export async function lockBalanceForOffer(
  userId: string,
  currency: CurrencyCode,
  amount: number
): Promise<{ ok: boolean; available: number; locked: number }> {
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      available: state.claimableBalances[userId]?.[currency] || 0,
      locked: state.lockedBalances?.[userId]?.[currency] || 0,
    };
  }
  return withUserLock(userId, async () => {
    await ensureInit();
    if (!state.claimableBalances[userId]) state.claimableBalances[userId] = {};
    if (!state.lockedBalances) state.lockedBalances = {};
    if (!state.lockedBalances[userId]) state.lockedBalances[userId] = {};
    const avail = state.claimableBalances[userId]![currency] || 0;
    const locked = state.lockedBalances[userId]![currency] || 0;
    if (amount > avail + 1e-8) {
      return { ok: false, available: avail, locked };
    }
    const nextAvail = Math.max(0, Number((avail - amount).toFixed(8)));
    const nextLocked = Number((locked + amount).toFixed(8));
    state.claimableBalances[userId]![currency] = nextAvail;
    state.lockedBalances[userId]![currency] = nextLocked;
    await persistState();
    return { ok: true, available: nextAvail, locked: nextLocked };
  });
}

export async function unlockBalanceFromOffer(
  userId: string,
  currency: CurrencyCode,
  amount: number
): Promise<void> {
  if (!Number.isFinite(amount) || amount <= 0) return;
  await withUserLock(userId, async () => {
    await ensureInit();
    if (!state.claimableBalances[userId]) state.claimableBalances[userId] = {};
    if (!state.lockedBalances) state.lockedBalances = {};
    if (!state.lockedBalances[userId]) state.lockedBalances[userId] = {};
    const avail = state.claimableBalances[userId]![currency] || 0;
    const locked = state.lockedBalances[userId]![currency] || 0;
    const toUnlock = Math.min(amount, locked);
    if (toUnlock <= 0) return;
    state.lockedBalances[userId]![currency] = Math.max(0, Number((locked - toUnlock).toFixed(8)));
    state.claimableBalances[userId]![currency] = Number((avail + toUnlock).toFixed(8));
    await persistState();
  });
}

export async function consumeLockedOfferBalance(
  userId: string,
  currency: CurrencyCode,
  amount: number
): Promise<void> {
  if (!Number.isFinite(amount) || amount <= 0) return;
  await withUserLock(userId, async () => {
    await ensureInit();
    if (!state.lockedBalances) state.lockedBalances = {};
    if (!state.lockedBalances[userId]) state.lockedBalances[userId] = {};
    const locked = state.lockedBalances[userId]![currency] || 0;
    state.lockedBalances[userId]![currency] = Math.max(0, Number((locked - amount).toFixed(8)));
    await persistState();
  });
}

export function isEscrowBackedByRealFunds(escrow: EscrowOrderRecord): boolean {
  if (escrow.fundingSource === 'OFFER_LOCKED') return true;
  if (escrow.fundingSource === 'DIRECT_LEDGER' && escrow.custodyVerification === 'LEDGER_RESERVED') {
    return true;
  }
  return (
    escrow.custodyVerification === 'ETB_SMS_VERIFIED' ||
    escrow.custodyVerification === 'ONCHAIN_TX' ||
    escrow.custodyVerification === 'OPERATOR_BANK_HELD'
  );
}

export async function debitClaimableBalanceToLock(
  userId: string,
  currency: CurrencyCode,
  amount: number
): Promise<{ ok: boolean; available: number; locked: number }> {
  return lockBalanceForOffer(userId, currency, amount);
}

export async function createFundedEscrowAtomic(input: {
  order: EscrowOrderRecord;
  lockFunderId: string;
}): Promise<{ ok: true; escrow: EscrowOrderRecord } | { ok: false; available: number }> {
  return withUserLock(input.lockFunderId, async () => {
    await ensureInit();
    const { order, lockFunderId } = input;
    const isP2P = order.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
    const requiredLock = isP2P ? order.amount : (order.buyerTotalDue ?? order.amount);
    const avail = state.claimableBalances[lockFunderId]?.[order.currency] || 0;
    if (!Number.isFinite(requiredLock) || requiredLock <= 0 || avail + 1e-8 < requiredLock) {
      return { ok: false, available: avail };
    }
    if (!state.lockedBalances) state.lockedBalances = {};
    if (!state.lockedBalances[lockFunderId]) state.lockedBalances[lockFunderId] = {};
    const locked = state.lockedBalances[lockFunderId]![order.currency] || 0;
    state.claimableBalances[lockFunderId]![order.currency] = Math.max(
      0,
      Number((avail - requiredLock).toFixed(8))
    );
    state.lockedBalances[lockFunderId]![order.currency] = Number((locked + requiredLock).toFixed(8));
    order.lockedAmount = requiredLock;
    order.fundingSource = 'DIRECT_LEDGER';
    order.custodyVerification = 'LEDGER_RESERVED';
    order.status = 'FUNDED';
    state.escrows[order.id] = order;
    await persistState();
    return { ok: true, escrow: order };
  });
}

function consumeLockedBalanceInMemory(userId: string, currency: CurrencyCode, amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (!state.lockedBalances) state.lockedBalances = {};
  if (!state.lockedBalances[userId]) state.lockedBalances[userId] = {};
  const locked = state.lockedBalances[userId]![currency] || 0;
  state.lockedBalances[userId]![currency] = Math.max(0, Number((locked - amount).toFixed(8)));
}

function creditClaimableBalanceInMemory(userId: string, currency: CurrencyCode, amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (!state.claimableBalances[userId]) state.claimableBalances[userId] = {};
  const current = state.claimableBalances[userId]![currency] || 0;
  state.claimableBalances[userId]![currency] = Number((current + amount).toFixed(8));
}

function recordFeeRevenueInMemory(entry: FeeRevenueRecord): void {
  if (!entry.feeAmount || entry.feeAmount <= 0) return;
  if (!state.feeRevenues) state.feeRevenues = [];
  if (state.feeRevenues.some((r) => r.escrowId === entry.escrowId)) return;
  const wallet = entry.feeWalletAddress ? null : resolveActiveFeeWallet(entry.currency);
  state.feeRevenues.unshift({
    ...entry,
    feeWalletId: entry.feeWalletId || wallet?.id,
    feeWalletLabel: entry.feeWalletLabel || wallet?.label,
    feeWalletAddress: entry.feeWalletAddress || wallet?.address,
    feeWalletNetwork: entry.feeWalletNetwork || wallet?.network,
  });
}

function adjustOfferLiquidityInMemory(offerId: string, delta: number): void {
  const offer = state.p2pOffers.find((o) => o.id === offerId);
  if (!offer) return;
  const next = Math.max(0, Number((offer.availableCrypto + delta).toFixed(8)));
  offer.availableCrypto = next;
  if (next > 0 && offer.maxEtb < offer.minEtb) return;
}

export async function atomicReleaseEscrow(input: {
  escrow: EscrowOrderRecord;
  recipientId: string;
  payoutAmount: number;
  feeEntry?: FeeRevenueRecord;
  requireBackedFunds?: boolean;
}): Promise<EscrowOrderRecord> {
  const { escrow, recipientId, payoutAmount, feeEntry, requireBackedFunds = true } = input;
  const existing = state.escrows[escrow.id];
  if (!existing) throw new Error('NOT_FOUND');
  if (existing.status === 'COMPLETED' || existing.status === 'REFUNDED' || existing.status === 'CANCELLED') {
    throw new Error('INVALID_STATE');
  }
  if (requireBackedFunds && !isEscrowBackedByRealFunds(existing)) {
    throw new Error('UNBACKED_ESCROW');
  }

  const isP2P = existing.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  const funderId = isP2P ? existing.sellerId : existing.buyerId;
  const lockOwnerId =
    existing.fundingSource === 'OFFER_LOCKED' ? existing.sellerId : funderId;

  const lockIds = [lockOwnerId, recipientId].sort();
  const run = async () => {
    const live = state.escrows[escrow.id];
    if (!live) throw new Error('NOT_FOUND');
    if (live.status === 'COMPLETED' || live.status === 'REFUNDED' || live.status === 'CANCELLED') {
      throw new Error('INVALID_STATE');
    }
    if (requireBackedFunds && !isEscrowBackedByRealFunds(live)) {
      throw new Error('UNBACKED_ESCROW');
    }

    if (
      live.fundingSource === 'OFFER_LOCKED' ||
      (live.fundingSource === 'DIRECT_LEDGER' && live.custodyVerification === 'LEDGER_RESERVED')
    ) {
      consumeLockedBalanceInMemory(lockOwnerId, live.currency, live.lockedAmount ?? live.amount);
    }
    creditClaimableBalanceInMemory(recipientId, live.currency, payoutAmount);
    if (feeEntry && feeEntry.feeAmount > 0) {
      recordFeeRevenueInMemory(feeEntry);
    }

    escrow.status = 'COMPLETED';
    state.escrows[escrow.id] = escrow;
    await persistState();
    return escrow;
  };

  if (lockIds[0] === lockIds[1]) return withUserLock(lockIds[0], run);
  return withUserLock(lockIds[0], () => withUserLock(lockIds[1], run));
}

export async function atomicResolveDisputeEscrow(input: {
  escrow: EscrowOrderRecord;
  buyerShare: number;
  sellerShare: number;
  requireBackedFunds?: boolean;
}): Promise<EscrowOrderRecord> {
  const { escrow, buyerShare, sellerShare, requireBackedFunds = true } = input;
  const existing = state.escrows[escrow.id];
  if (!existing) throw new Error('NOT_FOUND');
  if (existing.status !== 'DISPUTED') throw new Error('INVALID_STATE');
  if (requireBackedFunds && !isEscrowBackedByRealFunds(existing)) {
    throw new Error('UNBACKED_ESCROW');
  }

  const [firstId, secondId] = [existing.buyerId, existing.sellerId].sort();
  const run = async () => {
    const live = state.escrows[escrow.id];
    if (!live) throw new Error('NOT_FOUND');
    if (live.status !== 'DISPUTED') throw new Error('INVALID_STATE');
    if (requireBackedFunds && !isEscrowBackedByRealFunds(live)) {
      throw new Error('UNBACKED_ESCROW');
    }

    const isP2P = live.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
    const funderId = isP2P ? live.sellerId : live.buyerId;
    const lockOwnerId = live.fundingSource === 'OFFER_LOCKED' ? live.sellerId : funderId;

    const lockedTotal = live.lockedAmount ?? live.amount;
    if (
      live.fundingSource === 'OFFER_LOCKED' ||
      (live.fundingSource === 'DIRECT_LEDGER' && live.custodyVerification === 'LEDGER_RESERVED')
    ) {
      consumeLockedBalanceInMemory(lockOwnerId, live.currency, lockedTotal);
    }
    const buyerFeeRefund = !isP2P ? Math.max(0, Number((lockedTotal - live.amount).toFixed(8))) : 0;
    if (buyerShare + buyerFeeRefund > 0) {
      creditClaimableBalanceInMemory(live.buyerId, live.currency, Number((buyerShare + buyerFeeRefund).toFixed(8)));
    }
    if (sellerShare > 0) {
      creditClaimableBalanceInMemory(live.sellerId, live.currency, sellerShare);
    }

    state.escrows[escrow.id] = escrow;
    await persistState();
    return escrow;
  };

  if (firstId === secondId) return withUserLock(firstId, run);
  return withUserLock(firstId, () => withUserLock(secondId, run));
}

export async function atomicCancelOrRefundEscrow(input: {
  escrow: EscrowOrderRecord;
}): Promise<EscrowOrderRecord> {
  const { escrow } = input;
  const existing = state.escrows[escrow.id];
  if (!existing) throw new Error('NOT_FOUND');
  if (existing.status === 'COMPLETED' || existing.status === 'REFUNDED' || existing.status === 'CANCELLED') {
    throw new Error('INVALID_STATE');
  }

  const isP2P = existing.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  const funderId = isP2P ? existing.sellerId : existing.buyerId;

  return withUserLock(funderId, async () => {
    const live = state.escrows[escrow.id];
    if (!live) throw new Error('NOT_FOUND');
    if (live.status === 'COMPLETED' || live.status === 'REFUNDED' || live.status === 'CANCELLED') {
      throw new Error('INVALID_STATE');
    }

    if (live.fundingSource === 'OFFER_LOCKED') {
      if (live.offerSide === 'BUY_CRYPTO') {
        const locked = state.lockedBalances?.[live.sellerId]?.[live.currency] || 0;
        const toUnlock = Math.min(live.amount, locked);
        if (toUnlock > 0) {
          state.lockedBalances![live.sellerId]![live.currency] = Math.max(
            0,
            Number((locked - toUnlock).toFixed(8))
          );
          creditClaimableBalanceInMemory(live.sellerId, live.currency, toUnlock);
        }
        if (isP2P && live.terms?.offerId) {
          adjustOfferLiquidityInMemory(live.terms.offerId, live.amount);
        }
      } else if (isP2P && live.terms?.offerId && state.p2pOffers.some((o) => o.id === live.terms.offerId)) {
        adjustOfferLiquidityInMemory(live.terms.offerId, live.amount);
      } else {
        const locked = state.lockedBalances?.[live.sellerId]?.[live.currency] || 0;
        const toUnlock = Math.min(live.amount, locked);
        if (toUnlock > 0) {
          state.lockedBalances![live.sellerId]![live.currency] = Math.max(
            0,
            Number((locked - toUnlock).toFixed(8))
          );
          creditClaimableBalanceInMemory(live.sellerId, live.currency, toUnlock);
        }
      }
    } else if (live.fundingSource === 'DIRECT_LEDGER' && live.custodyVerification === 'LEDGER_RESERVED') {
      // Only return funds that were actually deducted into lockedBalances — never mint phantom credits
      const locked = state.lockedBalances?.[funderId]?.[live.currency] || 0;
      const toUnlock = Math.min(live.lockedAmount ?? live.amount, locked);
      if (toUnlock > 0) {
        state.lockedBalances![funderId]![live.currency] = Math.max(
          0,
          Number((locked - toUnlock).toFixed(8))
        );
        creditClaimableBalanceInMemory(funderId, live.currency, toUnlock);
      }
      if (isP2P && live.terms?.offerId) {
        adjustOfferLiquidityInMemory(live.terms.offerId, live.amount);
      }
    } else if (
      live.custodyVerification === 'ETB_SMS_VERIFIED' ||
      live.custodyVerification === 'ONCHAIN_TX' ||
      live.custodyVerification === 'OPERATOR_BANK_HELD'
    ) {
      const isAdditiveLegacyEtb =
        live.currency === 'ETB' &&
        live.sellerServiceFeeAmount === undefined &&
        live.netRecipientAmount === live.amount;
      const refundAmt = isAdditiveLegacyEtb ? live.amount + live.feeAmount : live.amount;
      creditClaimableBalanceInMemory(funderId, live.currency, refundAmt);
      if (isP2P && live.terms?.offerId) {
        adjustOfferLiquidityInMemory(live.terms.offerId, live.amount);
      }
    }
    // Unfunded CREATED or unbacked escrows simply change status — zero phantom balance credited.

    state.escrows[escrow.id] = escrow;
    await persistState();
    return escrow;
  });
}

export async function creditClaimableBalance(userId: string, currency: CurrencyCode, amount: number): Promise<void> {
  if (amount <= 0) return;
  await withUserLock(userId, async () => {
    if (!state.claimableBalances[userId]) state.claimableBalances[userId] = {};
    const current = state.claimableBalances[userId][currency] || 0;
    state.claimableBalances[userId][currency] = Number((current + amount).toFixed(8));
    await persistState();
  });
}

export async function withdrawClaimableBalance(
  userId: string,
  currency: CurrencyCode,
  destination: string,
  opts?: {
    amount?: number;
    feeRate?: number;
    linkedDestinationId?: string;
    appName?: string;
    network?: CryptoTransferNetwork;
  }
): Promise<WithdrawalRecord> {
  return withUserLock(userId, async () => {
    const current = state.claimableBalances[userId]?.[currency] || 0;
    if (current <= 0) throw new Error('NO_BALANCE');

    const gross = opts?.amount !== undefined ? Number(opts.amount.toFixed(8)) : current;
    if (gross <= 0 || gross > current + 1e-8) throw new Error('INSUFFICIENT_BALANCE');

    const feeRate = Math.max(0, Math.min(0.25, opts?.feeRate ?? 0));
    const feeAmount = Number((gross * feeRate).toFixed(8));
    const netAmount = Number((gross - feeAmount).toFixed(8));
    const remaining = Number(Math.max(0, current - gross).toFixed(8));
    state.claimableBalances[userId]![currency] = remaining;

    const now = new Date().toISOString();
    const txReference = 'LEDGER-WD-' + crypto.randomBytes(6).toString('hex').toUpperCase();
    const withdrawal: WithdrawalRecord = {
      id: 'WD-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      userId,
      currency,
      amount: netAmount,
      grossAmount: gross,
      feeRate,
      feeAmount,
      netAmount,
      destination,
      linkedDestinationId: opts?.linkedDestinationId,
      appName: opts?.appName,
      network: opts?.network,
      txReference,
      status: 'PENDING_PAYOUT',
      createdAt: now,
    };
    state.withdrawals.unshift(withdrawal);

    if (feeAmount > 0) {
      const user = state.users[userId];
      const feeWallet = resolveActiveFeeWallet(currency);
      if (!state.feeRevenues) state.feeRevenues = [];
      state.feeRevenues.unshift({
        id: 'rev-' + crypto.randomUUID().slice(0, 8),
        escrowId: withdrawal.id,
        currency,
        grossAmount: gross,
        feeRate,
        feeAmount,
        netAmount,
        sellerId: userId,
        sellerName: user?.fullName || userId,
        sourceType: 'WITHDRAWAL',
        feeWalletId: feeWallet?.id,
        feeWalletLabel: feeWallet?.label,
        feeWalletAddress: feeWallet?.address,
        feeWalletNetwork: feeWallet?.network,
        createdAt: now,
      });
    }

    await persistState();
    return withdrawal;
  });
}

export function listWithdrawals(userId: string): WithdrawalRecord[] {
  return state.withdrawals.filter((w) => w.userId === userId);
}

export function listAllWithdrawalsForAdmin(): Array<
  WithdrawalRecord & {
    userName: string;
    userIdentifier: string;
    destinationAddress?: string;
    memoTag?: string;
  }
> {
  return state.withdrawals.map((w) => {
    const u = state.users[w.userId];
    const matchingTransfer = (state.cryptoTransfers || []).find(
      (t) =>
        t.userId === w.userId &&
        t.direction === 'SEND_EXTERNAL' &&
        (t.txReference === w.txReference || (w.payoutTxRef && t.txReference === w.payoutTxRef))
    );
    const matchingDest = w.linkedDestinationId
      ? (state.linkedDestinations?.[w.userId] || []).find((d) => d.id === w.linkedDestinationId)
      : undefined;
    return {
      ...w,
      userName: u?.fullName || w.userId,
      userIdentifier: u?.identifier || '',
      destinationAddress: matchingTransfer?.destinationAddress || matchingDest?.address,
      memoTag: matchingTransfer?.memoTag || matchingDest?.memoTag,
    };
  });
}

function normalizeComparableAddress(address: string, network: CryptoTransferNetwork): string {
  const isEvm =
    network === 'POLYGON' || network === 'ARBITRUM' || network === 'BASE' ||
    network === 'ETHEREUM' || network === 'BSC';
  return isEvm ? address.trim().toLowerCase() : address.trim();
}

export function findGlobalAddressOwner(
  address: string,
  network: CryptoTransferNetwork
): { ownerUserId: string; ownerName: string } | null {
  const targetNorm = normalizeComparableAddress(address, network);
  if (!targetNorm) return null;
  const isEvm =
    network === 'POLYGON' || network === 'ARBITRUM' || network === 'BASE' ||
    network === 'ETHEREUM' || network === 'BSC';

  for (const [uid, list] of Object.entries(state.linkedDestinations || {})) {
    for (const item of list || []) {
      const sameNetwork =
        item.network === network ||
        (isEvm &&
          (item.network === 'POLYGON' || item.network === 'ARBITRUM' ||
            item.network === 'BASE' || item.network === 'ETHEREUM' || item.network === 'BSC'));
      if (!sameNetwork) continue;
      if (normalizeComparableAddress(item.address, item.network) === targetNorm) {
        const owner = state.users[uid];
        return { ownerUserId: uid, ownerName: owner?.fullName || uid };
      }
    }
  }

  if (isEvm) {
    for (const u of Object.values(state.users)) {
      if (u.walletAddress && u.walletAddress.trim().toLowerCase() === targetNorm) {
        return { ownerUserId: u.id, ownerName: u.fullName };
      }
    }
  }
  return null;
}

export function listLinkedDestinations(userId: string): LinkedCryptoDestinationRecord[] {
  return [...(state.linkedDestinations?.[userId] || [])];
}

export async function addLinkedDestination(
  record: LinkedCryptoDestinationRecord
): Promise<LinkedCryptoDestinationRecord[]> {
  return withUserLock(record.userId, async () => {
    if (!state.linkedDestinations) state.linkedDestinations = {};
    if (!state.linkedDestinations[record.userId]) state.linkedDestinations[record.userId] = [];
    const existing = state.linkedDestinations[record.userId];
    const targetNorm = normalizeComparableAddress(record.address, record.network);
    const duplicateSelf = existing.find(
      (d) => d.network === record.network && d.asset === record.asset &&
        normalizeComparableAddress(d.address, d.network) === targetNorm
    );
    if (duplicateSelf) throw new Error('ALREADY_LINKED_SELF');
    existing.unshift(record);
    await persistState();
    return [...existing];
  });
}

export async function removeLinkedDestination(
  userId: string,
  id: string
): Promise<LinkedCryptoDestinationRecord[]> {
  return withUserLock(userId, async () => {
    if (!state.linkedDestinations) state.linkedDestinations = {};
    const current = state.linkedDestinations[userId] || [];
    const next = current.filter((d) => d.id !== id);
    if (next.length === current.length) throw new Error('NOT_FOUND');
    state.linkedDestinations[userId] = next;
    await persistState();
    return [...next];
  });
}

export async function executeInternalCryptoTransfer(input: {
  fromUser: UserRecord;
  recipientUser: UserRecord;
  currency: CurrencyCode;
  amount: number;
  feeRate: number;
}): Promise<{ transfer: CryptoTransferRecord }> {
  const { fromUser, recipientUser, currency, amount, feeRate } = input;
  if (fromUser.id === recipientUser.id) throw new Error('SELF_TRANSFER');
  const firstId = fromUser.id < recipientUser.id ? fromUser.id : recipientUser.id;
  const secondId = fromUser.id < recipientUser.id ? recipientUser.id : fromUser.id;

  return withUserLock(firstId, () =>
    withUserLock(secondId, async () => {
      const currentBal = state.claimableBalances[fromUser.id]?.[currency] || 0;
      if (amount <= 0 || amount > currentBal + 1e-8) throw new Error('INSUFFICIENT_BALANCE');
      const feeAmount = Number((amount * feeRate).toFixed(8));
      const netAmount = Number((amount - feeAmount).toFixed(8));
      if (netAmount <= 0) throw new Error('AMOUNT_TOO_SMALL');

      state.claimableBalances[fromUser.id]![currency] = Number(
        Math.max(0, currentBal - amount).toFixed(8)
      );
      if (!state.claimableBalances[recipientUser.id]) {
        state.claimableBalances[recipientUser.id] = {};
      }
      const recBal = state.claimableBalances[recipientUser.id][currency] || 0;
      state.claimableBalances[recipientUser.id][currency] = Number((recBal + netAmount).toFixed(8));

      const now = new Date().toISOString();
      const txReference = 'EE-INT-' + crypto.randomBytes(6).toString('hex').toUpperCase();
      const transfer: CryptoTransferRecord = {
        id: 'TXF-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
        userId: fromUser.id,
        userName: resolvePublicDisplayName(fromUser),
        direction: 'INTERNAL',
        currency,
        grossAmount: Number(amount.toFixed(8)),
        feeRate,
        feeAmount,
        netAmount,
        recipientUserId: recipientUser.id,
        recipientUserName: resolvePublicDisplayName(recipientUser),
        txReference,
        status: 'COMPLETED',
        createdAt: now,
      };

      if (!state.cryptoTransfers) state.cryptoTransfers = [];
      state.cryptoTransfers.unshift(transfer);

      if (feeAmount > 0) {
        const feeWallet = resolveActiveFeeWallet(currency);
        if (!state.feeRevenues) state.feeRevenues = [];
        state.feeRevenues.unshift({
          id: 'rev-' + crypto.randomUUID().slice(0, 8),
          escrowId: transfer.id,
          currency,
          grossAmount: transfer.grossAmount,
          feeRate,
          feeAmount,
          netAmount,
          sellerId: fromUser.id,
          sellerName: fromUser.fullName,
          sourceType: 'INTERNAL_SEND',
          feeWalletId: feeWallet?.id,
          feeWalletLabel: feeWallet?.label,
          feeWalletAddress: feeWallet?.address,
          feeWalletNetwork: feeWallet?.network,
          createdAt: now,
        });
      }

      await persistState();
      return { transfer };
    })
  );
}

export async function executeExternalCryptoTransfer(input: {
  user: UserRecord;
  destination: LinkedCryptoDestinationRecord;
  amount: number;
  feeRate: number;
}): Promise<{ transfer: CryptoTransferRecord; withdrawal: WithdrawalRecord }> {
  const { user, destination, amount, feeRate } = input;
  return withUserLock(user.id, async () => {
    const currency = destination.asset;
    const currentBal = state.claimableBalances[user.id]?.[currency] || 0;
    if (amount <= 0 || amount > currentBal + 1e-8) throw new Error('INSUFFICIENT_BALANCE');

    const quote = calculateExternalWithdrawalQuote({
      currency,
      network: destination.network,
      grossAmount: amount,
      feeRate,
    });
    if (!quote.valid) {
      throw new Error(quote.errorCode || 'AMOUNT_TOO_SMALL');
    }

    const { grossAmount, serviceFeeAmount, networkFeeAmount, totalFeeAmount: feeAmount, netAmount } = quote;

    state.claimableBalances[user.id]![currency] = Number(
      Math.max(0, currentBal - grossAmount).toFixed(8)
    );

    const now = new Date().toISOString();
    destination.lastUsedAt = now;
    const txReference = 'EE-EXT-' + crypto.randomBytes(6).toString('hex').toUpperCase();

    const transfer: CryptoTransferRecord = {
      id: 'TXF-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      userId: user.id,
      userName: user.fullName,
      direction: 'SEND_EXTERNAL',
      appId: destination.appId,
      appName: destination.appName,
      network: destination.network,
      currency,
      grossAmount,
      feeRate: quote.feeRate,
      feeAmount,
      serviceFeeAmount,
      networkFeeAmount,
      netAmount,
      destinationAddress: destination.address,
      maskedDestination: destination.maskedAddress,
      memoTag: destination.memoTag,
      txReference,
      status: 'PENDING_PAYOUT',
      createdAt: now,
    };

    const withdrawal: WithdrawalRecord = {
      id: 'WD-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      userId: user.id,
      currency,
      amount: netAmount,
      grossAmount,
      feeRate: quote.feeRate,
      feeAmount,
      serviceFeeAmount,
      networkFeeAmount,
      netAmount,
      destination: `${destination.appName} (${destination.network}) · ${destination.maskedAddress}`,
      linkedDestinationId: destination.id,
      appName: destination.appName,
      network: destination.network,
      txReference,
      status: 'PENDING_PAYOUT',
      createdAt: now,
    };

    if (!state.cryptoTransfers) state.cryptoTransfers = [];
    state.cryptoTransfers.unshift(transfer);
    state.withdrawals.unshift(withdrawal);

    if (feeAmount > 0) {
      const feeWallet = resolveActiveFeeWallet(currency, destination.network);
      if (!state.feeRevenues) state.feeRevenues = [];
      state.feeRevenues.unshift({
        id: 'rev-' + crypto.randomUUID().slice(0, 8),
        escrowId: transfer.id,
        currency,
        grossAmount,
        feeRate: quote.feeRate,
        feeAmount,
        serviceFeeAmount,
        networkFeeAmount,
        netAmount,
        sellerId: user.id,
        sellerName: user.fullName,
        sourceType: 'EXTERNAL_SEND',
        feeWalletId: feeWallet?.id,
        feeWalletLabel: feeWallet?.label,
        feeWalletAddress: feeWallet?.address,
        feeWalletNetwork: feeWallet?.network,
        createdAt: now,
      });
    }

    await persistState();
    return { transfer, withdrawal };
  });
}

export function listDepositIntents(userId: string): DepositIntentRecord[] {
  return [...(state.depositIntents?.[userId] || [])];
}

export function findDepositIntent(userId: string, intentId: string): DepositIntentRecord | undefined {
  return (state.depositIntents?.[userId] || []).find((i) => i.id === intentId);
}

export async function createDepositIntent(
  intent: DepositIntentRecord
): Promise<DepositIntentRecord[]> {
  return withUserLock(intent.userId, async () => {
    if (!state.depositIntents) state.depositIntents = {};
    if (!state.depositIntents[intent.userId]) state.depositIntents[intent.userId] = [];
    state.depositIntents[intent.userId].unshift(intent);
    if (state.depositIntents[intent.userId].length > 50) {
      const list = state.depositIntents[intent.userId];
      const credited = list.filter((i) => i.status === 'CREDITED');
      const nonCredited = list.filter((i) => i.status !== 'CREDITED');
      const keepNonCredited = Math.max(10, 50 - credited.length);
      state.depositIntents[intent.userId] = [...nonCredited.slice(0, keepNonCredited), ...credited].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );
    }
    await persistState();
    return [...state.depositIntents[intent.userId]];
  });
}

function normalizeTxHashForCompare(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (/^0x[0-9a-f]{64}$/.test(lower)) return lower.slice(2);
  return lower;
}

export function isDepositTxHashUsedGlobally(txHash: string): boolean {
  const norm = normalizeTxHashForCompare(txHash);
  if (!norm) return false;
  for (const list of Object.values(state.depositIntents || {})) {
    if (list.some((i) => i.txHash && normalizeTxHashForCompare(i.txHash) === norm)) return true;
  }
  if (
    (state.cryptoTransfers || []).some(
      (t) => t.txReference && normalizeTxHashForCompare(t.txReference) === norm
    )
  ) {
    return true;
  }
  if (
    (state.withdrawals || []).some(
      (w) => w.payoutTxRef && normalizeTxHashForCompare(w.payoutTxRef) === norm
    )
  ) {
    return true;
  }
  return (
    isOnchainTxHashUsedElsewhere(txHash, '__NONE__') ||
    isOnchainTxHashUsedElsewhere(`0x${norm}`, '__NONE__')
  );
}

export function listAllDepositIntentsForAdmin(limit = 100): Array<
  DepositIntentRecord & { userName: string; userIdentifier: string }
> {
  const rows: Array<DepositIntentRecord & { userName: string; userIdentifier: string }> = [];
  for (const [uid, list] of Object.entries(state.depositIntents || {})) {
    const u = state.users[uid];
    for (const intent of list || []) {
      rows.push({
        ...intent,
        userName: u?.fullName || uid,
        userIdentifier: u?.identifier || '',
      });
    }
  }
  rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return rows.slice(0, limit);
}

export async function settleWithdrawalByAdmin(input: {
  withdrawalId: string;
  action: 'MARK_PAID' | 'REFUND';
  payoutTxRef?: string;
  reason?: string;
}): Promise<{ withdrawal: WithdrawalRecord; transfer?: CryptoTransferRecord }> {
  const found = state.withdrawals.find((w) => w.id === input.withdrawalId);
  if (!found) throw new Error('NOT_FOUND');

  return withUserLock(found.userId, async () => {
    const w = state.withdrawals.find((x) => x.id === input.withdrawalId);
    if (!w) throw new Error('NOT_FOUND');
    if (w.status === 'PAID' || w.status === 'REFUNDED') {
      throw new Error('ALREADY_SETTLED');
    }

    const now = new Date().toISOString();
    const matchingTransfer = (state.cryptoTransfers || []).find(
      (t) => t.userId === w.userId && t.txReference === w.txReference && t.direction === 'SEND_EXTERNAL'
    );

    if (input.action === 'MARK_PAID') {
      const ref = (input.payoutTxRef || '').trim();
      if (ref.length < 4) throw new Error('PAYOUT_REF_REQUIRED');
      const normRef = normalizeTxHashForCompare(ref);
      const duplicatePaid = state.withdrawals.some(
        (other) =>
          other.id !== w.id &&
          other.status === 'PAID' &&
          other.payoutTxRef &&
          normalizeTxHashForCompare(other.payoutTxRef) === normRef
      );
      if (duplicatePaid) throw new Error('DUPLICATE_PAYOUT_REF');
      w.status = 'PAID';
      w.payoutTxRef = ref;
      w.settledAt = now;
      if (matchingTransfer) {
        matchingTransfer.status = 'COMPLETED';
        matchingTransfer.txReference = ref;
      }
      await persistState();
      return {
        withdrawal: { ...w },
        transfer: matchingTransfer ? { ...matchingTransfer } : undefined,
      };
    }

    // REFUND: atomically restore gross amount (fee + net) and remove the reversed fee revenue row
    const grossRefund = Number((w.grossAmount ?? w.amount + (w.feeAmount ?? 0)).toFixed(8));
    if (!state.claimableBalances[w.userId]) state.claimableBalances[w.userId] = {};
    const curBal = state.claimableBalances[w.userId]![w.currency] || 0;
    state.claimableBalances[w.userId]![w.currency] = Number((curBal + grossRefund).toFixed(8));

    w.status = 'REFUNDED';
    w.refundReason = (input.reason || 'Returned to available balance by Admin').trim().slice(0, 240);
    w.settledAt = now;
    if (matchingTransfer) {
      matchingTransfer.status = 'REFUNDED';
    }
    if (state.feeRevenues) {
      state.feeRevenues = state.feeRevenues.filter(
        (r) => r.escrowId !== w.id && (!matchingTransfer || r.escrowId !== matchingTransfer.id)
      );
    }

    await persistState();
    return {
      withdrawal: { ...w },
      transfer: matchingTransfer ? { ...matchingTransfer } : undefined,
    };
  });
}

export async function completeDepositIntent(input: {
  user: UserRecord;
  intentId: string;
  txHash: string;
  creditedAmount: number;
}): Promise<{ intent: DepositIntentRecord; transfer: CryptoTransferRecord }> {
  const { user, intentId, txHash, creditedAmount } = input;
  return withUserLock(user.id, async () => {
    const intents = state.depositIntents?.[user.id] || [];
    const intent = intents.find((i) => i.id === intentId);
    if (!intent) throw new Error('INTENT_NOT_FOUND');
    if (intent.status === 'CREDITED') throw new Error('ALREADY_CREDITED');
    if (isDepositTxHashUsedGlobally(txHash)) throw new Error('DUPLICATE_TX_HASH');

    const amount = Number(creditedAmount.toFixed(8));
    if (amount <= 0) throw new Error('INVALID_AMOUNT');

    const now = new Date().toISOString();
    intent.status = 'CREDITED';
    intent.txHash = normalizeTxHashForCompare(txHash).length === 64 && !txHash.trim().startsWith('0x')
      ? txHash.trim().toLowerCase()
      : txHash.trim();
    intent.creditedAmount = amount;
    intent.creditedAt = now;

    if (!state.claimableBalances[user.id]) state.claimableBalances[user.id] = {};
    const cur = state.claimableBalances[user.id][intent.currency] || 0;
    state.claimableBalances[user.id][intent.currency] = Number((cur + amount).toFixed(8));

    const transfer: CryptoTransferRecord = {
      id: 'TXF-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      userId: user.id,
      userName: user.fullName,
      direction: 'RECEIVE_EXTERNAL',
      appId: intent.sourceAppId,
      appName: intent.sourceAppName,
      network: intent.network,
      currency: intent.currency,
      grossAmount: amount,
      feeRate: 0,
      feeAmount: 0,
      netAmount: amount,
      depositAddress: intent.depositAddress,
      depositMemo: intent.depositMemo,
      txReference: txHash.trim(),
      status: 'COMPLETED',
      createdAt: now,
    };

    if (!state.cryptoTransfers) state.cryptoTransfers = [];
    state.cryptoTransfers.unshift(transfer);

    await persistState();
    return { intent: { ...intent }, transfer };
  });
}

export async function completeDepositIntentByAdmin(input: {
  intentId: string;
  txHash: string;
  creditedAmount: number;
  actualNetwork?: CryptoTransferNetwork;
}): Promise<{ intent: DepositIntentRecord; transfer: CryptoTransferRecord; user: UserRecord }> {
  let targetUserId: string | undefined;
  let foundIntent: DepositIntentRecord | undefined;
  for (const [uid, list] of Object.entries(state.depositIntents || {})) {
    const match = (list || []).find((i) => i.id === input.intentId);
    if (match) {
      targetUserId = uid;
      foundIntent = match;
      break;
    }
  }
  if (!targetUserId || !foundIntent) throw new Error('INTENT_NOT_FOUND');

  return withUserLock(targetUserId, async () => {
    const u = state.users[targetUserId!];
    if (!u) throw new Error('USER_NOT_FOUND');
    const intents = state.depositIntents?.[targetUserId!] || [];
    const intent = intents.find((i) => i.id === input.intentId);
    if (!intent) throw new Error('INTENT_NOT_FOUND');
    if (intent.status === 'CREDITED') throw new Error('ALREADY_CREDITED');
    const cleanHash = input.txHash.trim();
    if (cleanHash.length < 8) throw new Error('INVALID_TX_HASH');
    if (isDepositTxHashUsedGlobally(cleanHash)) throw new Error('DUPLICATE_TX_HASH');

    const amount = Number(input.creditedAmount.toFixed(8));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');

    const effectiveNetwork = input.actualNetwork || intent.network;
    const now = new Date().toISOString();
    intent.status = 'CREDITED';
    intent.network = effectiveNetwork;
    intent.txHash =
      normalizeTxHashForCompare(cleanHash).length === 64 && !cleanHash.startsWith('0x')
        ? cleanHash.toLowerCase()
        : cleanHash;
    intent.creditedAmount = amount;
    intent.creditedAt = now;

    if (!state.claimableBalances[targetUserId!]) state.claimableBalances[targetUserId!] = {};
    const cur = state.claimableBalances[targetUserId!][intent.currency] || 0;
    state.claimableBalances[targetUserId!][intent.currency] = Number((cur + amount).toFixed(8));

    const transfer: CryptoTransferRecord = {
      id: 'TXF-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      userId: u.id,
      userName: u.fullName,
      direction: 'RECEIVE_EXTERNAL',
      appId: intent.sourceAppId,
      appName: intent.sourceAppName,
      network: effectiveNetwork,
      currency: intent.currency,
      grossAmount: amount,
      feeRate: 0,
      feeAmount: 0,
      netAmount: amount,
      depositAddress: intent.depositAddress,
      depositMemo: intent.depositMemo,
      txReference: intent.txHash,
      status: 'COMPLETED',
      createdAt: now,
    };

    if (!state.cryptoTransfers) state.cryptoTransfers = [];
    state.cryptoTransfers.unshift(transfer);

    await persistState();
    return { intent: { ...intent }, transfer, user: u };
  });
}

export function listCryptoTransfers(userId: string): CryptoTransferRecord[] {
  return (state.cryptoTransfers || [])
    .filter((t) => t.userId === userId || t.recipientUserId === userId)
    .slice(0, 100);
}

export function listAllCryptoTransfersForAdmin(): CryptoTransferRecord[] {
  return [...(state.cryptoTransfers || [])].slice(0, 200);
}

export function getIdempotencyRecord(key: string): IdempotencyRecord | undefined {
  return state.idempotency[key];
}

export async function saveIdempotencyRecord(record: IdempotencyRecord): Promise<void> {
  await ensureInit();
  state.idempotency[record.key] = record;
  await persistState();
}

export async function recordSmsBridgeEvent(event: SmsBridgeEventRecord): Promise<void> {
  await ensureInit();
  if (!state.smsBridgeEvents) state.smsBridgeEvents = [];
  state.smsBridgeEvents.unshift(event);
  if (state.smsBridgeEvents.length > 100) state.smsBridgeEvents = state.smsBridgeEvents.slice(0, 100);
  await persistState();
}

export function listSmsBridgeEventsForUser(userId: string, includeAll = false): SmsBridgeEventRecord[] {
  const events = state.smsBridgeEvents || [];
  if (includeAll) return events.slice(0, 30);
  return events.filter((ev) => {
    const esc = state.escrows[ev.escrowId];
    return Boolean(esc && (esc.buyerId === userId || esc.sellerId === userId));
  }).slice(0, 30);
}

export function listSmsBridgeEventsForAdmin(): SmsBridgeEventRecord[] {
  return [...(state.smsBridgeEvents || [])].slice(0, 60);
}

export function getAdminSettings(): PlatformAdminSettings {
  state = normalizeDatabaseState(state);
  return state.adminSettings!;
}

export function getActiveHoldingAccount(preferredRail?: PaymentRail): OperatorHoldingAccount | null {
  const cfg = getAdminSettings();
  if (preferredRail) {
    const byRail = cfg.holdingAccounts.find((a) => a.rail === preferredRail && a.isActive);
    if (byRail) return byRail;
  }
  if (cfg.activeHoldingAccountId) {
    const explicit = cfg.holdingAccounts.find((a) => a.id === cfg.activeHoldingAccountId);
    if (explicit) return explicit;
  }
  return cfg.holdingAccounts.find((a) => a.isActive) || cfg.holdingAccounts[0] || null;
}

export async function updateAdminSettings(
  mutator: (current: PlatformAdminSettings) => void
): Promise<PlatformAdminSettings> {
  await ensureInit();
  const settings = getAdminSettings();
  mutator(settings);
  settings.updatedAt = new Date().toISOString();
  await persistState();
  return settings;
}

export function listAllEscrows(): EscrowOrderRecord[] {
  return Object.values(state.escrows).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function recordUserActivity(
  user: UserRecord,
  action: string,
  details: string,
  ipAddress?: string
): void {
  const safeDetails = details.slice(0, 280);
  const entry = {
    id: 'act_' + crypto.randomUUID().slice(0, 10),
    action: action.slice(0, 60),
    details: safeDetails,
    ipAddress: ipAddress ? ipAddress.slice(0, 64) : undefined,
    createdAt: new Date().toISOString(),
  };
  if (!Array.isArray(user.activityLog)) {
    user.activityLog = [];
  }
  user.activityLog.unshift(entry);
  if (user.activityLog.length > 60) {
    user.activityLog = user.activityLog.slice(0, 60);
  }
}

const SEED_ACCOUNT_IDS = new Set([
  'usr_client_selam',
  'usr_merchant_addisfx',
  'usr_arb_council',
]);

function hasSavedReceivingRails(rails?: UserRecord['receivingRails']): boolean {
  if (!rails) return false;
  const directValues = [
    rails.telebirr,
    rails.cbeBirr,
    rails.cbeAccount,
    rails.abyssinia,
    rails.dashen,
    rails.awash,
    rails.coopBank,
    rails.oromiaBank,
    rails.tsehayBank,
    rails.mpesa,
  ];
  if (directValues.some((v) => typeof v === 'string' && v.trim().length > 0)) {
    return true;
  }
  if (rails.otherBanks && Object.values(rails.otherBanks).some((v) => typeof v === 'string' && v.trim().length > 0)) {
    return true;
  }
  return false;
}

export function isAccountIncompleteAndEmpty(userId: string): boolean {
  const u = state.users[userId];
  if (!u) return false;
  if (SEED_ACCOUNT_IDS.has(u.id)) return false;
  if (u.role === 'ARBITRATOR') return false;
  if (u.kycTier >= 2 && Boolean(u.supportProfile?.idNumberRef?.trim())) return false;
  if (u.isFrozen || u.isBanned) return false;
  if (u.walletVerified) return false;
  if (u.supportProfile?.idNumberRef && u.supportProfile.idNumberRef.trim().length > 0) return false;
  if (hasSavedReceivingRails(u.receivingRails)) return false;

  const balances = getClaimableBalances(u.id);
  const locked = getLockedBalances(u.id);
  const hasAnyBalance =
    Object.values(balances).some((val) => Number(val || 0) > 0) ||
    Object.values(locked).some((val) => Number(val || 0) > 0);
  if (hasAnyBalance) return false;

  const hasEscrows = Object.values(state.escrows).some(
    (e) => e.buyerId === u.id || e.sellerId === u.id
  );
  if (hasEscrows) return false;
  if (listMerchantP2POffers(u.id).length > 0) return false;
  if (listWithdrawals(u.id).length > 0) return false;
  if (listCryptoTransfers(u.id).length > 0) return false;
  if (listDepositIntents(u.id).length > 0) return false;
  if (listLinkedDestinations(u.id).length > 0) return false;

  return true;
}

export async function releaseAbandonedDeviceSetup(
  oldUserId: string,
  reason: string,
  ipAddress?: string
): Promise<boolean> {
  await ensureInit();
  const target = state.users[oldUserId];
  if (!target || !isAccountIncompleteAndEmpty(oldUserId)) {
    return false;
  }
  const hadDevice = Boolean(target.registeredDeviceHash);
  const hadDna = Boolean(target.deviceDnaHash);
  delete target.registeredDeviceHash;
  delete target.deviceDnaHash;
  target.tokenVersion = (target.tokenVersion || 1) + 1;
  target.abandonedResetCount = (target.abandonedResetCount || 0) + 1;
  target.setupReleasedAt = new Date().toISOString();
  recordUserActivity(
    target,
    'ABANDONED_SETUP_REPLACED',
    `Released empty unfinished setup device link (${[
      hadDevice ? 'deviceKey' : '',
      hadDna ? 'deviceDna' : '',
    ]
      .filter(Boolean)
      .join(', ') || 'none'}): ${reason}`.slice(0, 260),
    ipAddress
  );
  await persistState();
  return true;
}

function buildAdminUserEntry(u: UserRecord) {
  const userEscrows = Object.values(state.escrows).filter(
    (e) => e.buyerId === u.id || e.sellerId === u.id
  );
  const offers = listMerchantP2POffers(u.id);
  const withdrawals = listWithdrawals(u.id);
  const transfers = listCryptoTransfers(u.id);
  const linked = listLinkedDestinations(u.id);
  const securityAlerts = (state.securityEvents || []).filter(
    (ev) =>
      ev.userId === u.id ||
      (Boolean(u.registeredDeviceHash) && ev.deviceFingerprintHash === u.registeredDeviceHash)
  );
  const balances = getClaimableBalances(u.id);

  return {
    id: u.id,
    identifier: u.identifier,
    canonicalIdentifier: u.canonicalIdentifier,
    fullName: u.fullName,
    nickname: u.nickname || resolvePublicDisplayName(u),
    role: u.role,
    walletAddress: u.walletAddress,
    walletVerified: Boolean(u.walletVerified),
    receivingRails: u.receivingRails || {},
    supportProfile: u.supportProfile || {},
    kycTier: u.kycTier,
    totpEnabled: u.totpEnabled,
    hasRecoveryCode: Boolean(u.recoveryCodeHash && u.recoveryCodeSalt),
    hasTelegramLinked: Boolean(u.telegramChatId),
    telegramLinkedUsername: u.telegramUsername,
    telegramLinkedAt: u.telegramLinkedAt,
    passwordResetCount: u.passwordResetCount || 0,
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
    strikeCycleHits7d: (u.strikeCycleHits || []).filter(
      (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) > Date.now() - 7 * 24 * 3600 * 1000
    ).length,
    tradeCooldownUntil: u.tradeCooldownUntil,
    withdrawCooldownUntil: u.withdrawCooldownUntil,
    withdrawCooldownReason: u.withdrawCooldownReason,
    lastLoginAt: u.lastLoginAt,
    lastSeenAt: u.lastSeenAt || u.lastLoginAt,
    lastLoginIp: u.lastLoginIp,
    loginCount: u.loginCount || 0,
    deviceResetCount: u.deviceResetCount || 0,
    abandonedResetCount: u.abandonedResetCount || 0,
    setupReleasedAt: u.setupReleasedAt,
    deviceLocked: Boolean(u.registeredDeviceHash),
    deviceDnaLocked: Boolean(u.deviceDnaHash),
    isIncompleteSetup: isAccountIncompleteAndEmpty(u.id),
    identityLockCounts: {
      phone: Boolean(u.identityHashes?.phoneHash),
      idDocument: Boolean(u.identityHashes?.idDocumentHash),
      paymentRails: u.identityHashes?.paymentRailHashes?.length || 0,
    },
    claimableBalances: balances,
    activityLog: (u.activityLog || []).slice(0, 60),
    createdAt: u.createdAt,
    escrowCount: userEscrows.length,
    disputedCount: userEscrows.filter((e) => e.status === 'DISPUTED').length,
    offersCount: offers.length,
    withdrawalsCount: withdrawals.length,
    transfersCount: transfers.length,
    linkedDestinationsCount: linked.length,
    securityAlertsCount: securityAlerts.length,
  };
}

export function listAllUsersForAdmin() {
  return Object.values(state.users)
    .map((u) => buildAdminUserEntry(u))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function listGlobalActivityForAdmin(limit = 150) {
  const items: Array<{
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
  }> = [];

  for (const u of Object.values(state.users)) {
    const log = Array.isArray(u.activityLog) ? u.activityLog : [];
    for (const act of log) {
      items.push({
        id: `${u.id}:${act.id}`,
        source: 'USER_ACTION',
        userId: u.id,
        userName: u.fullName,
        identifier: u.identifier,
        action: act.action,
        details: act.details,
        ipAddress: act.ipAddress,
        createdAt: act.createdAt,
      });
    }
  }

  for (const ev of (state.securityEvents || []).slice(0, 120)) {
    const matchedUser = ev.userId ? state.users[ev.userId] : undefined;
    items.push({
      id: `sec:${ev.id}`,
      source: 'SECURITY_EVENT',
      userId: ev.userId,
      userName: matchedUser?.fullName,
      identifier: matchedUser?.identifier,
      action: ev.type,
      details: ev.details,
      severity: ev.severity,
      ipAddress: ev.ipAddress,
      createdAt: ev.createdAt,
    });
  }

  return items
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, Math.max(10, Math.min(limit, 300)));
}

export function getUserFullDossierForAdmin(userId: string) {
  const u = state.users[userId];
  if (!u) return null;
  const userEscrows = Object.values(state.escrows)
    .filter((e) => e.buyerId === u.id || e.sellerId === u.id)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const securityEvents = (state.securityEvents || [])
    .filter(
      (ev) =>
        ev.userId === u.id ||
        (Boolean(u.registeredDeviceHash) && ev.deviceFingerprintHash === u.registeredDeviceHash)
    )
    .slice(0, 100);

  return {
    user: buildAdminUserEntry(u),
    balances: getClaimableBalances(u.id),
    escrows: userEscrows,
    p2pOffers: listMerchantP2POffers(u.id),
    withdrawals: listWithdrawals(u.id),
    linkedDestinations: listLinkedDestinations(u.id),
    cryptoTransfers: listCryptoTransfers(u.id),
    depositIntents: listDepositIntents(u.id),
    securityEvents,
  };
}

export function resolveActiveFeeWallet(
  currency: CurrencyCode,
  network?: string
) {
  if (currency === 'ETB') return undefined;
  const wallets = getAdminSettings().feeCollectionWallets || [];
  if (network) {
    const exact = wallets.find(
      (w) => w.isActive && w.currency === currency && w.network === network
    );
    if (exact) return exact;
  }
  const byCurrency = wallets.find((w) => w.isActive && w.currency === currency);
  if (byCurrency) return byCurrency;
  return undefined;
}

export async function recordFeeRevenue(entry: FeeRevenueRecord): Promise<void> {
  await ensureInit();
  if (!state.feeRevenues) state.feeRevenues = [];
  if (state.feeRevenues.some((r) => r.escrowId === entry.escrowId)) return;
  const feeWallet = entry.feeWalletAddress
    ? undefined
    : resolveActiveFeeWallet(entry.currency, entry.feeWalletNetwork);
  state.feeRevenues.unshift({
    ...entry,
    sourceType: entry.sourceType || 'ESCROW_P2P',
    feeWalletId: entry.feeWalletId || feeWallet?.id,
    feeWalletLabel: entry.feeWalletLabel || feeWallet?.label,
    feeWalletAddress: entry.feeWalletAddress || feeWallet?.address,
    feeWalletNetwork: entry.feeWalletNetwork || feeWallet?.network,
  });
  await persistState();
}

export function listFeeRevenues(): FeeRevenueRecord[] {
  return [...(state.feeRevenues || [])];
}

const adminAuthStrikes = new Map<string, { count: number; lastAttempt: number }>();

export function getAdminPasskeys(): OperatorPasskeyCredential[] {
  return [...(getAdminSettings().passkeys || [])];
}

export async function upsertAdminPasskey(cred: OperatorPasskeyCredential): Promise<void> {
  await updateAdminSettings((s) => {
    if (!s.passkeys) s.passkeys = [];
    const idx = s.passkeys.findIndex((p) => p.id === cred.id);
    if (idx >= 0) s.passkeys[idx] = cred; else s.passkeys.unshift(cred);
  });
}

export async function removeAdminPasskey(id: string): Promise<boolean> {
  let removed = false;
  await updateAdminSettings((s) => {
    const before = (s.passkeys || []).length;
    s.passkeys = (s.passkeys || []).filter((p) => p.id !== id);
    removed = s.passkeys.length < before;
  });
  return removed;
}

export function isEntityBanned(check: { ip?: string; deviceHash?: string; userId?: string }): BannedEntityRecord | null {
  const list = state.bannedEntities || [];
  if (check.userId) {
    const u = state.users[check.userId];
    if (u?.isBanned) {
      const existing = list.find((b) => b.type === 'USER' && b.value === check.userId);
      if (existing) return existing;
      return {
        id: 'ban_user_' + u.id, type: 'USER', value: u.id, label: u.fullName,
        reason: u.bannedReason || 'Account permanently banned by Intrusion Firewall.',
        permanent: true, createdAt: u.bannedAt || new Date().toISOString(),
      };
    }
  }
  for (const b of list) {
    if (b.type === 'IP' && check.ip && b.value === check.ip) return b;
    if (b.type === 'DEVICE' && check.deviceHash && b.value === check.deviceHash) return b;
    if (b.type === 'USER' && check.userId && b.value === check.userId) return b;
  }
  return null;
}

export async function banEntity(input: { type: 'IP' | 'DEVICE' | 'USER'; value: string; label?: string; reason: string }): Promise<BannedEntityRecord> {
  await ensureInit();
  if (!state.bannedEntities) state.bannedEntities = [];
  const normalizedValue = input.value.trim();
  const existing = state.bannedEntities.find((b) => b.type === input.type && b.value === normalizedValue);
  if (existing) { existing.reason = input.reason; await persistState(); return existing; }
  const now = new Date().toISOString();
  const rec: BannedEntityRecord = {
    id: 'ban_' + crypto.randomUUID().slice(0, 10), type: input.type, value: normalizedValue,
    label: input.label, reason: input.reason, permanent: true, createdAt: now,
  };
  state.bannedEntities.unshift(rec);
  if (input.type === 'USER' && state.users[normalizedValue]) {
    state.users[normalizedValue].isBanned = true;
    state.users[normalizedValue].bannedReason = input.reason;
    state.users[normalizedValue].bannedAt = now;
    state.users[normalizedValue].tokenVersion = (state.users[normalizedValue].tokenVersion || 1) + 1;
    recordUserActivity(
      state.users[normalizedValue],
      'ADMIN_BANNED',
      `Account banned by Admin: ${input.reason}`
    );
  }
  await persistState();
  return rec;
}

export async function unbanEntity(banId: string): Promise<boolean> {
  await ensureInit();
  if (!state.bannedEntities) return false;
  const target = state.bannedEntities.find((b) => b.id === banId);
  if (!target) return false;
  state.bannedEntities = state.bannedEntities.filter((b) => b.id !== banId);
  if (target.type === 'USER' && state.users[target.value]) {
    state.users[target.value].isBanned = false;
    state.users[target.value].bannedReason = undefined;
    state.users[target.value].bannedAt = undefined;
    recordUserActivity(state.users[target.value], 'ADMIN_UNBANNED', 'Account ban removed by Admin.');
  }
  if (target.type === 'IP') adminAuthStrikes.delete(`ip:${target.value}`);
  if (target.type === 'DEVICE') adminAuthStrikes.delete(`dev:${target.value}`);
  await persistState();
  return true;
}

export function listBannedEntities(): BannedEntityRecord[] {
  return [...(state.bannedEntities || [])];
}

export async function banUserAccount(userId: string, reason: string): Promise<UserRecord | null> {
  await ensureInit();
  const user = state.users[userId];
  if (!user) return null;
  const now = new Date().toISOString();
  user.isBanned = true; user.bannedReason = reason; user.bannedAt = now;
  user.tokenVersion = (user.tokenVersion || 1) + 1;
  await banEntity({ type: 'USER', value: userId, label: `${user.fullName} (${user.identifier})`, reason });
  return user;
}

export async function unbanUserAccount(userId: string): Promise<UserRecord | null> {
  await ensureInit();
  const user = state.users[userId];
  if (!user) return null;
  user.isBanned = false; user.bannedReason = undefined; user.bannedAt = undefined;
  user.spamStrikeTimestamps = [];
  user.strikeCycleHits = [];
  user.tradeCooldownUntil = undefined;
  if (state.bannedEntities) {
    state.bannedEntities = state.bannedEntities.filter((b) => !(b.type === 'USER' && b.value === userId));
  }
  await persistState();
  return user;
}

export interface SpamStrikeResult {
  strikesIn24h: number;
  cooldownMinutes: number;
  cooldownUntil?: string;
  pausedBuyOffers: number;
  bannedNow: boolean;
  message: string;
}

/**
 * Escalating 3-strike anti-spam ladder (per 24h rolling window):
 *   Strike 1: warning + 15 min cooldown
 *   Strike 2: final warning + 1 hour cooldown + pause active BUY_CRYPTO ads
 *   Strike 3: 24 hour trade freeze + pause BUY_CRYPTO ads + Admin alert
 *   Hitting 3 strikes twice in 7 days: permanent auto-ban
 */
export async function recordBuyerSpamStrike(
  userId: string,
  reason: string,
  ipAddress: string
): Promise<SpamStrikeResult> {
  await ensureInit();
  const user = state.users[userId];
  if (!user) {
    return { strikesIn24h: 0, cooldownMinutes: 0, pausedBuyOffers: 0, bannedNow: false, message: '' };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const dayAgoMs = nowMs - 24 * 3600 * 1000;
  const weekAgoMs = nowMs - 7 * 24 * 3600 * 1000;

  const recentStrikes = (user.spamStrikeTimestamps || []).filter(
    (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) > dayAgoMs
  );
  recentStrikes.push(nowIso);
  user.spamStrikeTimestamps = recentStrikes;

  const strikesIn24h = recentStrikes.length;
  let cooldownMinutes = 0;
  let pausedBuyOffers = 0;
  let bannedNow = false;
  let message = '';

  const pauseUserBuyOffers = () => {
    for (const offer of state.p2pOffers) {
      if (offer.merchantId === userId && offer.side === 'BUY_CRYPTO' && offer.isActive) {
        offer.isActive = false;
        pausedBuyOffers += 1;
      }
    }
  };

  if (strikesIn24h === 1) {
    cooldownMinutes = 15;
    user.tradeCooldownUntil = new Date(nowMs + cooldownMinutes * 60 * 1000).toISOString();
    message =
      'Strike 1 of 3 today: Please only open trades you are ready to pay for. Your account has a 15-minute trading pause.';
  } else if (strikesIn24h === 2) {
    cooldownMinutes = 60;
    user.tradeCooldownUntil = new Date(nowMs + cooldownMinutes * 60 * 1000).toISOString();
    pauseUserBuyOffers();
    message =
      'Final warning (Strike 2 of 3 today): Your account has a 1-hour trading pause and any open Buy offers were paused. One more unpaid cancel today triggers a 24-hour freeze.';
  } else {
    const recentCycles = (user.strikeCycleHits || []).filter(
      (ts) => Number.isFinite(Date.parse(ts)) && Date.parse(ts) > weekAgoMs
    );
    recentCycles.push(nowIso);
    user.strikeCycleHits = recentCycles;
    pauseUserBuyOffers();

    if (recentCycles.length >= 2) {
      bannedNow = true;
      user.tradeCooldownUntil = undefined;
      message =
        'Account permanently banned: Repeated unpaid/spam order cancellations (hit 3 strikes twice in 7 days). Contact support if you believe this was a mistake.';
      await banUserAccount(userId, 'Repeated P2P unpaid/spam order cancellations (2× 3-strike cycles in 7 days).');
      await recordSecurityEvent({
        severity: 'CRITICAL',
        type: 'BUYER_SPAM_AUTO_BAN',
        ipAddress,
        userId,
        path: '/api/escrows/transition',
        details: `${user.fullName} auto-banned after hitting 3 unpaid/spam strikes twice in 7 days. Last reason: ${reason}`,
        actionTaken: 'PERMANENT_BAN',
      });
    } else {
      cooldownMinutes = 24 * 60;
      user.tradeCooldownUntil = new Date(nowMs + cooldownMinutes * 60 * 1000).toISOString();
      message =
        'Strike 3 of 3 today: Trading is paused for 24 hours and your open Buy offers were paused. Admin has been notified. Repeating this within 7 days results in a permanent ban.';
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'BUYER_SPAM_24H_FREEZE',
        ipAddress,
        userId,
        path: '/api/escrows/transition',
        details: `${user.fullName} hit 3 unpaid/spam strikes in 24h (24h freeze applied). Last reason: ${reason}`,
        actionTaken: 'BLOCKED',
      });
    }
  }

  recordUserActivity(
    user,
    bannedNow ? 'SPAM_AUTO_BAN' : `SPAM_STRIKE_${strikesIn24h}`,
    `${reason}${cooldownMinutes ? ` (${cooldownMinutes}m pause)` : ''}`,
    ipAddress
  );
  await persistState();

  return {
    strikesIn24h,
    cooldownMinutes,
    cooldownUntil: user.tradeCooldownUntil,
    pausedBuyOffers,
    bannedNow,
    message,
  };
}

export async function recordSecurityEvent(event: Omit<SecurityThreatEvent, 'id' | 'createdAt'>): Promise<SecurityThreatEvent> {
  await ensureInit();
  if (!state.securityEvents) state.securityEvents = [];
  const full: SecurityThreatEvent = { ...event, id: 'sec_' + crypto.randomUUID().slice(0, 10), createdAt: new Date().toISOString() };
  state.securityEvents.unshift(full);
  if (state.securityEvents.length > 250) state.securityEvents = state.securityEvents.slice(0, 250);
  await persistState({ critical: false });
  return full;
}

export function listSecurityEvents(): SecurityThreatEvent[] {
  return [...(state.securityEvents || [])];
}

export async function recordAdminAuthStrike(input: {
  ip: string; deviceHash?: string; userId?: string; reason: string; path: string; immediateBan?: boolean;
}): Promise<{ strikes: number; bannedNow: boolean }> {
  await ensureInit();
  const level = getAdminSettings().adminSecurityLevel || 'OPEN';
  const now = Date.now();
  const keys = [`ip:${input.ip}`];
  if (input.deviceHash) keys.push(`dev:${input.deviceHash}`);
  let maxCount = 0;
  for (const k of keys) {
    const prev = adminAuthStrikes.get(k);
    const nextCount = prev && now - prev.lastAttempt < 30 * 60 * 1000 ? prev.count + 1 : 1;
    adminAuthStrikes.set(k, { count: nextCount, lastAttempt: now });
    if (nextCount > maxCount) maxCount = nextCount;
  }

  const strikeThreshold =
    level === 'FORTRESS' ? 3 : level === 'BIOMETRIC' ? 6 : level === 'PASSCODE' ? 10 : Number.POSITIVE_INFINITY;
  const shouldBan = level !== 'OPEN' && (Boolean(input.immediateBan) || maxCount >= strikeThreshold);

  if (shouldBan) {
    await banEntity({ type: 'IP', value: input.ip, reason: input.reason });
    if (input.deviceHash) await banEntity({ type: 'DEVICE', value: input.deviceHash, reason: input.reason });
    if (input.userId) await banUserAccount(input.userId, input.reason);
    await recordSecurityEvent({
      severity: 'CRITICAL', type: 'INTRUSION_PERMANENT_BAN', ipAddress: input.ip,
      userId: input.userId, deviceFingerprintHash: input.deviceHash, path: input.path,
      details: `${input.reason} (Strike #${maxCount}, level=${level})`, actionTaken: 'PERMANENT_BAN',
    });
  } else {
    await recordSecurityEvent({
      severity: 'HIGH', type: 'FAILED_ADMIN_AUTH', ipAddress: input.ip,
      userId: input.userId, deviceFingerprintHash: input.deviceHash, path: input.path,
      details: `${input.reason} (Attempt #${maxCount}, level=${level})`, actionTaken: 'BLOCKED',
    });
  }
  return { strikes: maxCount, bannedNow: shouldBan };
}

export function clearAdminAuthStrikes(ip: string, deviceHash?: string): void {
  adminAuthStrikes.delete(`ip:${ip}`);
  if (deviceHash) adminAuthStrikes.delete(`dev:${deviceHash}`);
}

export async function issueAdminSession(session: AdminSessionRecord): Promise<void> {
  await ensureInit();
  if (!state.adminSessions) state.adminSessions = {};
  const nowMs = Date.now();
  for (const [k, s] of Object.entries(state.adminSessions)) {
    if (s.revoked || new Date(s.expiresAt).getTime() <= nowMs) delete state.adminSessions[k];
  }
  state.adminSessions[session.jti] = session;
  await persistState();
}

export function isAdminSessionActive(
  jti?: string,
  deviceHash?: string,
  _ipAddress?: string
): { valid: boolean; reason?: string; mismatchType?: 'DEVICE' | 'IP'; session?: AdminSessionRecord } {
  if (!state.adminSessions) return { valid: false, reason: 'Session missing or revoked.' };
  if (!jti) return { valid: false, reason: 'Session missing or revoked.' };
  const session = state.adminSessions[jti];
  if (!session || session.revoked) return { valid: false, reason: 'Admin session has been revoked.' };
  if (new Date(session.expiresAt).getTime() <= Date.now()) return { valid: false, reason: 'Admin session expired.' };

  const level = getAdminSettings().adminSecurityLevel || 'OPEN';
  if (level === 'BIOMETRIC' || level === 'FORTRESS') {
    if (!deviceHash) return { valid: false, mismatchType: 'DEVICE', reason: 'Hardware device fingerprint header missing on Admin session.' };
    if (session.deviceFingerprintHash && session.deviceFingerprintHash !== deviceHash) {
      return { valid: false, mismatchType: 'DEVICE', reason: 'Device fingerprint mismatch (suspected token theft).' };
    }
  }
  return { valid: true, session };
}

export function listActiveAdminSessions(): AdminSessionRecord[] {
  const nowMs = Date.now();
  return Object.values(state.adminSessions || {})
    .filter((s) => !s.revoked && new Date(s.expiresAt).getTime() > nowMs)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function revokeOtherAdminSessions(currentJti: string): Promise<number> {
  await ensureInit();
  let count = 0;
  if (state.adminSessions) {
    for (const s of Object.values(state.adminSessions)) {
      if (!s.revoked && s.jti !== currentJti) { s.revoked = true; count += 1; }
    }
    if (count > 0) await persistState();
  }
  return count;
}

export async function revokeAdminSession(jti: string): Promise<void> {
  await ensureInit();
  if (state.adminSessions?.[jti]) { state.adminSessions[jti].revoked = true; await persistState(); }
}

export async function revokeAllAdminSessions(): Promise<void> {
  await ensureInit();
  if (state.adminSessions) {
    for (const s of Object.values(state.adminSessions)) s.revoked = true;
    await persistState();
  }
}

export function getAdminDatabaseDiagnostics(): SqliteDiagnostics | {
  engine: 'Neon Serverless Postgres';
  sqliteActive: boolean;
  dbFilePath: string;
  dbFileSizeBytes: number;
  lastSyncedAt: string | null;
  counts: SqliteDiagnostics['counts'];
} {
  if (sqlClient && neonReady) {
    const usersList = Object.values(state.users || {});
    const escrowsList = Object.values(state.escrows || {});
    return {
      engine: 'Neon Serverless Postgres',
      sqliteActive: false,
      dbFilePath: 'Neon Postgres (ethio_escrow_state)',
      dbFileSizeBytes: Buffer.byteLength(JSON.stringify(state), 'utf8'),
      lastSyncedAt: state.adminSettings?.updatedAt || new Date().toISOString(),
      counts: {
        users: usersList.length,
        supportProfiles: usersList.filter(
          (u) => Boolean(u.supportProfile?.phoneNumber) || Boolean(u.supportProfile?.telegramHandle) ||
            Boolean(u.supportProfile?.cityRegion) || Boolean(u.supportProfile?.idNumberRef)
        ).length,
        escrows: escrowsList.length,
        incidents: escrowsList.filter((e) => Boolean(e.dispute) || e.status === 'DISPUTED').length,
        activeOffers: (state.p2pOffers || []).filter((o) => o.isActive).length,
        withdrawals: (state.withdrawals || []).length,
        cryptoTransfers: (state.cryptoTransfers || []).length,
        feeRevenues: (state.feeRevenues || []).length,
        securityEvents: (state.securityEvents || []).length,
        bannedEntities: (state.bannedEntities || []).length,
      },
    };
  }
  return getSqliteDiagnostics(dataDir, state);
}

export function exportAdminDatabase(
  dataset: ExportDataset,
  format: 'json' | 'csv'
): { contentType: string; filename: string; body: string } {
  return buildAdminDatabaseExport(state, dataset, format);
}

// Warm up optional remote Postgres on module load (non-blocking)
ensureInit().catch(() => {});