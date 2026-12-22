import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { DatabaseState } from './types.ts';

export type ExportDataset =
  | 'all'
  | 'users'
  | 'support'
  | 'escrows'
  | 'incidents'
  | 'withdrawals'
  | 'security';

export interface SqliteDiagnostics {
  engine: 'SQLite WAL (node:sqlite)' | 'Atomic JSON Fallback';
  sqliteActive: boolean;
  dbFilePath: string;
  dbFileSizeBytes: number;
  lastSyncedAt: string | null;
  counts: {
    users: number;
    supportProfiles: number;
    escrows: number;
    incidents: number;
    activeOffers: number;
    withdrawals: number;
    cryptoTransfers: number;
    feeRevenues: number;
    securityEvents: number;
    bannedEntities: number;
  };
}

let dbInstance: DatabaseSyncType | null = null;
let currentDbFilePath = '';
let lastSyncedAt: string | null = null;
let sqliteUnavailableReason: string | null = null;

function openDatabase(dataDir: string): DatabaseSyncType | null {
  if (dbInstance) return dbInstance;
  if (sqliteUnavailableReason) return null;

  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite') as { DatabaseSync: new (p: string, opts?: { timeout?: number }) => DatabaseSyncType };
    const dbPath = path.join(dataDir, 'ethio-escrow.db');
    const db = new mod.DatabaseSync(dbPath, { timeout: 5000 });

    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;

      CREATE TABLE IF NOT EXISTS app_state_snapshot (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        identifier TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL,
        kyc_tier INTEGER NOT NULL,
        wallet_address TEXT NOT NULL,
        phone_number TEXT,
        city_region TEXT,
        telegram_handle TEXT,
        id_document_type TEXT,
        id_number_ref TEXT,
        support_consent INTEGER NOT NULL DEFAULT 0,
        is_frozen INTEGER NOT NULL DEFAULT 0,
        is_banned INTEGER NOT NULL DEFAULT 0,
        rating_avg REAL NOT NULL DEFAULT 5.0,
        completed_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS escrows (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        niche_category TEXT NOT NULL,
        settlement_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        buyer_id TEXT NOT NULL,
        buyer_name TEXT NOT NULL,
        seller_id TEXT NOT NULL,
        seller_name TEXT NOT NULL,
        currency TEXT NOT NULL,
        amount REAL NOT NULL,
        fee_amount REAL NOT NULL,
        fiat_equivalent_etb REAL,
        payment_rail TEXT,
        etb_payment_memo TEXT,
        dispute_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        escrow_id TEXT NOT NULL,
        opened_by_id TEXT NOT NULL,
        opened_by_name TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence_note TEXT,
        ruling TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS p2p_offers (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        merchant_name TEXT NOT NULL,
        side TEXT NOT NULL,
        crypto_asset TEXT NOT NULL,
        chain TEXT NOT NULL,
        price_etb REAL NOT NULL,
        available_crypto REAL NOT NULL,
        is_active INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS withdrawals (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        currency TEXT NOT NULL,
        amount REAL NOT NULL,
        destination TEXT NOT NULL,
        tx_reference TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS security_events (
        id TEXT PRIMARY KEY,
        severity TEXT NOT NULL,
        type TEXT NOT NULL,
        ip_address TEXT NOT NULL,
        user_id TEXT,
        action_taken TEXT NOT NULL,
        details TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_users_identifier ON users(identifier);
      CREATE INDEX IF NOT EXISTS idx_escrows_status ON escrows(status);
      CREATE INDEX IF NOT EXISTS idx_incidents_escrow ON incidents(escrow_id);
      CREATE INDEX IF NOT EXISTS idx_security_created ON security_events(created_at);
    `);

    currentDbFilePath = dbPath;
    dbInstance = db;
    return db;
  } catch (err) {
    sqliteUnavailableReason = err instanceof Error ? err.message : 'SQLite unavailable';
    return null;
  }
}

export function initSqliteStore(dataDir: string): boolean {
  return Boolean(openDatabase(dataDir));
}

export function loadStateFromSqlite(dataDir: string): DatabaseState | null {
  const db = openDatabase(dataDir);
  if (!db) return null;
  try {
    const row = db
      .prepare('SELECT state_json, updated_at FROM app_state_snapshot WHERE id = 1')
      .get() as { state_json?: string; updated_at?: string } | undefined;
    if (!row?.state_json) return null;
    const parsed = JSON.parse(row.state_json) as DatabaseState;
    if (row.updated_at) lastSyncedAt = row.updated_at;
    return parsed && typeof parsed === 'object' && parsed.users && parsed.escrows ? parsed : null;
  } catch {
    return null;
  }
}

export function syncStateToSqlite(dataDir: string, state: DatabaseState): boolean {
  const db = openDatabase(dataDir);
  if (!db) return false;

  const now = new Date().toISOString();
  try {
    db.exec('BEGIN IMMEDIATE');

    db.prepare(
      `INSERT INTO app_state_snapshot (id, state_json, updated_at)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`
    ).run(JSON.stringify(state), now);

    // Refresh indexed relational tables atomically for fast Admin inspection & export
    db.exec(`
      DELETE FROM users;
      DELETE FROM escrows;
      DELETE FROM incidents;
      DELETE FROM p2p_offers;
      DELETE FROM withdrawals;
      DELETE FROM security_events;
    `);

    const insertUser = db.prepare(`
      INSERT INTO users (
        id, identifier, full_name, role, kyc_tier, wallet_address,
        phone_number, city_region, telegram_handle, id_document_type,
        id_number_ref, support_consent, is_frozen, is_banned,
        rating_avg, completed_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const u of Object.values(state.users || {})) {
      insertUser.run(
        u.id,
        u.identifier,
        u.fullName,
        u.role,
        u.kycTier,
        u.walletAddress,
        u.supportProfile?.phoneNumber ?? null,
        u.supportProfile?.cityRegion ?? null,
        u.supportProfile?.telegramHandle ?? null,
        u.supportProfile?.idDocumentType ?? null,
        u.supportProfile?.idNumberRef ?? null,
        u.supportProfile?.supportConsent ? 1 : 0,
        u.isFrozen ? 1 : 0,
        u.isBanned ? 1 : 0,
        u.ratingAvg ?? 5,
        u.completedCount ?? 0,
        u.createdAt
      );
    }

    const insertEscrow = db.prepare(`
      INSERT INTO escrows (
        id, title, niche_category, settlement_mode, status,
        buyer_id, buyer_name, seller_id, seller_name, currency,
        amount, fee_amount, fiat_equivalent_etb, payment_rail,
        etb_payment_memo, dispute_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertIncident = db.prepare(`
      INSERT INTO incidents (
        id, escrow_id, opened_by_id, opened_by_name, reason,
        evidence_note, ruling, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const e of Object.values(state.escrows || {})) {
      insertEscrow.run(
        e.id,
        e.title,
        e.nicheCategory,
        e.settlementMode || 'DIRECT_P2P',
        e.status,
        e.buyerId,
        e.buyerName,
        e.sellerId,
        e.sellerName,
        e.currency,
        e.amount,
        e.feeAmount,
        e.fiatEquivalentEtb ?? null,
        e.paymentRail ?? null,
        e.etbPaymentMemo ?? null,
        e.dispute?.reason ?? null,
        e.createdAt,
        e.updatedAt
      );

      if (e.dispute) {
        insertIncident.run(
          e.dispute.id,
          e.id,
          e.dispute.openedById,
          e.dispute.openedByName,
          e.dispute.reason,
          e.dispute.evidenceNote ?? null,
          e.dispute.resolution ?? null,
          e.status,
          e.dispute.createdAt
        );
      }
    }

    const insertOffer = db.prepare(`
      INSERT INTO p2p_offers (
        id, merchant_id, merchant_name, side, crypto_asset, chain,
        price_etb, available_crypto, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const o of state.p2pOffers || []) {
      insertOffer.run(
        o.id,
        o.merchantId,
        o.merchantName,
        o.side,
        o.cryptoAsset,
        o.chain,
        o.priceEtbPerUnit,
        o.availableCrypto,
        o.isActive ? 1 : 0,
        o.createdAt
      );
    }

    const insertWithdrawal = db.prepare(`
      INSERT INTO withdrawals (
        id, user_id, currency, amount, destination, tx_reference, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const w of state.withdrawals || []) {
      insertWithdrawal.run(
        w.id,
        w.userId,
        w.currency,
        w.amount,
        w.destination,
        w.txReference,
        'COMPLETED',
        w.createdAt
      );
    }

    const insertSecurity = db.prepare(`
      INSERT INTO security_events (
        id, severity, type, ip_address, user_id, action_taken, details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ev of state.securityEvents || []) {
      insertSecurity.run(
        ev.id,
        ev.severity,
        ev.type,
        ev.ipAddress,
        ev.userId ?? null,
        ev.actionTaken,
        ev.details,
        ev.createdAt
      );
    }

    db.exec('COMMIT');
    lastSyncedAt = now;
    return true;
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction was not active
    }
    return false;
  }
}

export function getSqliteDiagnostics(dataDir: string, state: DatabaseState): SqliteDiagnostics {
  const db = openDatabase(dataDir);
  let dbFileSizeBytes = 0;
  if (currentDbFilePath && fs.existsSync(currentDbFilePath)) {
    try {
      dbFileSizeBytes = fs.statSync(currentDbFilePath).size;
    } catch {
      dbFileSizeBytes = 0;
    }
  }

  const usersList = Object.values(state.users || {});
  const escrowsList = Object.values(state.escrows || {});
  const incidentsCount = escrowsList.filter((e) => Boolean(e.dispute) || e.status === 'DISPUTED').length;

  return {
    engine: db ? 'SQLite WAL (node:sqlite)' : 'Atomic JSON Fallback',
    sqliteActive: Boolean(db),
    dbFilePath: currentDbFilePath || path.join(dataDir, 'ethio-escrow-db.json'),
    dbFileSizeBytes,
    lastSyncedAt,
    counts: {
      users: usersList.length,
      supportProfiles: usersList.filter(
        (u) =>
          Boolean(u.supportProfile?.phoneNumber) ||
          Boolean(u.supportProfile?.telegramHandle) ||
          Boolean(u.supportProfile?.cityRegion) ||
          Boolean(u.supportProfile?.idNumberRef)
      ).length,
      escrows: escrowsList.length,
      incidents: incidentsCount,
      activeOffers: (state.p2pOffers || []).filter((o) => o.isActive).length,
      withdrawals: (state.withdrawals || []).length,
      cryptoTransfers: (state.cryptoTransfers || []).length,
      feeRevenues: (state.feeRevenues || []).length,
      securityEvents: (state.securityEvents || []).length,
      bannedEntities: (state.bannedEntities || []).length,
    },
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection characters
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

export function buildAdminDatabaseExport(
  state: DatabaseState,
  dataset: ExportDataset,
  format: 'json' | 'csv'
): { contentType: string; filename: string; body: string } {
  const stamp = new Date().toISOString().slice(0, 10);
  const usersList = Object.values(state.users || {});
  const escrowsList = Object.values(state.escrows || {});

  if (format === 'json' || dataset === 'all') {
    const safeUsers = usersList.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      identifier: u.identifier,
      role: u.role,
      kycTier: u.kycTier,
      walletAddress: u.walletAddress,
      receivingRails: u.receivingRails,
      supportProfile: u.supportProfile,
      isFrozen: Boolean(u.isFrozen),
      frozenReason: u.frozenReason,
      isBanned: Boolean(u.isBanned),
      bannedReason: u.bannedReason,
      ratingAvg: u.ratingAvg,
      completedCount: u.completedCount,
      createdAt: u.createdAt,
    }));

    const payload =
      dataset === 'users' || dataset === 'support'
        ? safeUsers
        : dataset === 'escrows'
        ? escrowsList
        : dataset === 'incidents'
        ? escrowsList
            .filter((e) => Boolean(e.dispute) || e.status === 'DISPUTED')
            .map((e) => ({
              escrowId: e.id,
              title: e.title,
              status: e.status,
              amount: e.amount,
              currency: e.currency,
              buyerName: e.buyerName,
              sellerName: e.sellerName,
              dispute: e.dispute,
              updatedAt: e.updatedAt,
            }))
        : dataset === 'withdrawals'
        ? state.withdrawals || []
        : dataset === 'security'
        ? {
            bannedEntities: state.bannedEntities || [],
            securityEvents: state.securityEvents || [],
          }
        : {
            exportedAt: new Date().toISOString(),
            users: safeUsers,
            escrows: escrowsList,
            p2pOffers: state.p2pOffers || [],
            withdrawals: state.withdrawals || [],
            cryptoTransfers: state.cryptoTransfers || [],
            feeRevenues: state.feeRevenues || [],
            bannedEntities: state.bannedEntities || [],
            securityEvents: state.securityEvents || [],
            settingsSummary: {
              defaultSettlementMode: state.adminSettings?.defaultSettlementMode ?? 'DIRECT_P2P',
              allowUserModeSelection: state.adminSettings?.allowUserModeSelection ?? true,
              cryptoSellerFeeRate: state.adminSettings?.cryptoSellerFeeRate ?? 0.01,
              externalTransferFeeRate: state.adminSettings?.externalTransferFeeRate ?? 0.015,
              platformFrozen: Boolean(state.adminSettings?.platformFrozen),
            },
          };

    return {
      contentType: 'application/json; charset=utf-8',
      filename: `ethio-escrow-${dataset}-${stamp}.json`,
      body: JSON.stringify(payload, null, 2),
    };
  }

  if (dataset === 'users' || dataset === 'support') {
    const csv = toCsv(
      [
        'User ID',
        'Full Name',
        'Email / Identifier',
        'Role',
        'KYC Tier',
        'Phone',
        'City / Region',
        'Telegram',
        'ID Type',
        'ID Reference',
        'Support Consent',
        'Telebirr Rail',
        'CBE Account',
        'All Receiving Rails',
        'Frozen',
        'Banned',
        'Created At',
      ],
      usersList.map((u) => {
        const rails = u.receivingRails;
        const summaryParts: string[] = [];
        if (rails?.telebirr) summaryParts.push(`Telebirr:${rails.telebirr}`);
        if (rails?.cbeAccount) summaryParts.push(`CBE:${rails.cbeAccount}`);
        if (rails?.cbeBirr) summaryParts.push(`CBEBirr:${rails.cbeBirr}`);
        if (rails?.abyssinia) summaryParts.push(`BOA:${rails.abyssinia}`);
        if (rails?.dashen) summaryParts.push(`Dashen:${rails.dashen}`);
        if (rails?.awash) summaryParts.push(`Awash:${rails.awash}`);
        if (rails?.coopBank) summaryParts.push(`Coopbank:${rails.coopBank}`);
        if (rails?.oromiaBank) summaryParts.push(`Oromia:${rails.oromiaBank}`);
        if (rails?.tsehayBank) summaryParts.push(`Tsehay:${rails.tsehayBank}`);
        if (rails?.mpesa) summaryParts.push(`M-PESA:${rails.mpesa}`);
        if (rails?.otherBanks) {
          for (const [k, v] of Object.entries(rails.otherBanks)) {
            if (v) summaryParts.push(`${k}:${v}`);
          }
        }
        return [
          u.id,
          u.fullName,
          u.identifier,
          u.role,
          u.kycTier,
          u.supportProfile?.phoneNumber || '',
          u.supportProfile?.cityRegion || '',
          u.supportProfile?.telegramHandle || '',
          u.supportProfile?.idDocumentType || '',
          u.supportProfile?.idNumberRef || '',
          u.supportProfile?.supportConsent ? 'YES' : 'NO',
          u.receivingRails?.telebirr || '',
          u.receivingRails?.cbeAccount || '',
          summaryParts.join(' | '),
          u.isFrozen ? 'YES' : 'NO',
          u.isBanned ? 'YES' : 'NO',
          u.createdAt,
        ];
      })
    );
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `ethio-escrow-users-${stamp}.csv`,
      body: csv,
    };
  }

  if (dataset === 'incidents') {
    const disputed = escrowsList.filter((e) => Boolean(e.dispute) || e.status === 'DISPUTED');
    const csv = toCsv(
      [
        'Incident ID',
        'Escrow ID',
        'Title',
        'Status',
        'Amount',
        'Currency',
        'Buyer',
        'Seller',
        'Opened By',
        'Reason',
        'Evidence Note',
        'Ruling',
        'Created At',
      ],
      disputed.map((e) => [
        e.dispute?.id || `inc_${e.id}`,
        e.id,
        e.title,
        e.status,
        e.amount,
        e.currency,
        e.buyerName,
        e.sellerName,
        e.dispute?.openedByName || '',
        e.dispute?.reason || '',
        e.dispute?.evidenceNote || '',
        e.dispute?.resolution || '',
        e.dispute?.createdAt || e.updatedAt,
      ])
    );
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `ethio-escrow-incidents-${stamp}.csv`,
      body: csv,
    };
  }

  if (dataset === 'escrows') {
    const csv = toCsv(
      [
        'Escrow ID',
        'Title',
        'Category',
        'Settlement Mode',
        'Status',
        'Amount',
        'Currency',
        'Fee Amount',
        'ETB Equivalent',
        'Buyer',
        'Seller',
        'Payment Rail',
        'ETB Memo',
        'Created At',
      ],
      escrowsList.map((e) => [
        e.id,
        e.title,
        e.nicheCategory,
        e.settlementMode || 'DIRECT_P2P',
        e.status,
        e.amount,
        e.currency,
        e.feeAmount,
        e.fiatEquivalentEtb ?? '',
        e.buyerName,
        e.sellerName,
        e.paymentRail || '',
        e.etbPaymentMemo || '',
        e.createdAt,
      ])
    );
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `ethio-escrow-orders-${stamp}.csv`,
      body: csv,
    };
  }

  if (dataset === 'withdrawals') {
    const csv = toCsv(
      ['Withdrawal ID', 'User ID', 'User Name', 'Amount', 'Currency', 'Destination', 'Tx Ref', 'Status', 'Created At'],
      (state.withdrawals || []).map((w) => [
        w.id,
        w.userId,
        state.users[w.userId]?.fullName || w.userId,
        w.amount,
        w.currency,
        w.destination,
        w.txReference,
        'COMPLETED',
        w.createdAt,
      ])
    );
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `ethio-escrow-withdrawals-${stamp}.csv`,
      body: csv,
    };
  }

  const csv = toCsv(
    ['Event ID', 'Severity', 'Type', 'Action Taken', 'IP Address', 'User ID', 'Details', 'Time'],
    (state.securityEvents || []).map((ev) => [
      ev.id,
      ev.severity,
      ev.type,
      ev.actionTaken,
      ev.ipAddress,
      ev.userId || '',
      ev.details,
      ev.createdAt,
    ])
  );
  return {
    contentType: 'text/csv; charset=utf-8',
    filename: `ethio-escrow-security-${stamp}.csv`,
    body: csv,
  };
}
