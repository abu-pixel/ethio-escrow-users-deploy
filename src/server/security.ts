import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { UserRecord, UserRole } from './types.ts';
import { resolvePersistentSecret } from './runtimeSecrets.ts';
import {
  findUserById,
  getAdminSettings,
  getIdempotencyRecord,
  isAdminSessionActive,
  isEntityBanned,
  recordAdminAuthStrike,
  recordSecurityEvent,
  saveIdempotencyRecord,
  syncStateFromRemoteIfStale,
} from './store.ts';

// Persistent signing secret: uses env var first, then deterministic DATABASE_URL HMAC on Railway, then local data/.runtime-secrets.json
const RUNTIME_JWT_SECRET = resolvePersistentSecret({
  envKeys: ['ETHIO_ESCROW_JWT_SECRET'],
  domain: 'jwt-secret',
  minLength: 32,
});

const RUNTIME_WEBHOOK_SECRET = resolvePersistentSecret({
  envKeys: ['ETHIO_ESCROW_WEBHOOK_SECRET'],
  domain: 'webhook-secret',
  minLength: 8,
});

export interface AuthTokenPayload {
  userId: string;
  role: UserRole;
  kycTier: 0 | 1 | 2;
  tokenVersion: number;
  exp: number;
}

export interface AuthedRequest extends Request {
  user?: AuthTokenPayload;
}

export interface AdminTokenPayload {
  isAdmin: true;
  jti: string;
  credentialId?: string;
  adminLabel: string;
  exp: number;
}

export interface AuthedAdminRequest extends Request {
  admin?: AdminTokenPayload;
}

export const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded. Please retry shortly.' },
});

export const authRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 60 seconds.' },
});

export const strictAdminAuthRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many Admin verification attempts. Wait 60 seconds and retry.' },
});

export const financialRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many financial mutations. Please wait 60 seconds.' },
});

export function getRequestIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return (req.ip || req.socket?.remoteAddress || '127.0.0.1').trim();
}

export function getDeviceFingerprintHash(req: Request): string | undefined {
  const raw = req.headers['x-device-fingerprint'];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 256) return undefined;
  return crypto.createHash('sha256').update(trimmed).digest('hex');
}

export function getDeviceDnaHashFromRequest(req: Request): string | undefined {
  const raw = req.headers['x-device-dna'];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 256) return undefined;
  return crypto.createHash('sha256').update(`dna:${trimmed}`).digest('hex');
}

export function requireAdminDeviceBinding(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/status' || req.path === '/quick-enter') {
    return next();
  }
  const settings = getAdminSettings();
  const level = settings.adminSecurityLevel || 'OPEN';
  if (level === 'OPEN' || level === 'PASSCODE' || settings.allowAnyAdminDevice !== false) {
    return next();
  }
  const deviceHash = getDeviceFingerprintHash(req);
  if (!deviceHash) {
    return res.status(403).json({
      error: 'Hardware device fingerprint is required for Operator Command.',
    });
  }
  next();
}

function hasDangerousPayload(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (/<script\b|javascript:|onerror\s*=|onload\s*=/i.test(value)) {
      return 'Potential script injection string blocked';
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = hasDangerousPayload(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === 'object') {
    const keys = Object.getOwnPropertyNames(value);
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return `Prototype key "${key}" rejected`;
      }
      const hit = hasDangerousPayload((value as Record<string, unknown>)[key], depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

export function securityFirewallMiddleware(req: Request, res: Response, next: NextFunction) {
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);

  const ban = isEntityBanned({ ip, deviceHash });
  if (ban) {
    return res.status(403).json({
      error: `Access permanently banned by Ethio-Escrow Intrusion Firewall (${ban.reason}).`,
      banned: true,
      reason: ban.reason,
    });
  }

  const bodyThreat = hasDangerousPayload(req.body);
  const queryThreat = hasDangerousPayload(req.query);
  const threat = bodyThreat || queryThreat;
  if (threat) {
    recordSecurityEvent({
      severity: 'HIGH',
      type: 'MALICIOUS_PAYLOAD_BLOCKED',
      ipAddress: ip,
      deviceFingerprintHash: deviceHash,
      path: req.originalUrl,
      details: threat,
      actionTaken: 'BLOCKED',
    }).catch(() => undefined);
    return res.status(400).json({ error: 'Blocked malformed or unsafe request payload.' });
  }

  next();
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(normalized, 'base64').toString('utf8');
}

const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateUserRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `EE-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.startsWith('EE') && cleaned.length === 14) {
    return `EE-${cleaned.slice(2, 6)}-${cleaned.slice(6, 10)}-${cleaned.slice(10, 14)}`;
  }
  if (cleaned.length === 12) {
    return `EE-${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}`;
  }
  return raw.trim().toUpperCase();
}

export function maskIdentifierHint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    if (!domain) return '***';
    const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return `${visible}***@${domain}`;
  }
  const digits = trimmed.replace(/\s+/g, '');
  if (digits.length <= 6) return '***';
  return `${digits.slice(0, 5)}***${digits.slice(-3)}`;
}

export function maskNameHint(raw: string): string {
  const parts = raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '';
  return parts
    .map((p) => (p.length <= 2 ? `${p[0]}*` : `${p.slice(0, 2)}***`))
    .join(' ');
}

function getUserSessionTtlSeconds(): number {
  const rawDays = Number(process.env.ETHIO_ESCROW_SESSION_TTL_DAYS);
  const days =
    Number.isFinite(rawDays) && rawDays >= 7 && rawDays <= 365
      ? Math.floor(rawDays)
      : 90; // Stay signed in for 90 days unless user signs out or security revokes
  return 60 * 60 * 24 * days;
}

export function signAuthToken(user: UserRecord): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: AuthTokenPayload = {
    userId: user.id,
    role: user.role,
    kycTier: user.kycTier,
    tokenVersion: user.tokenVersion || 1,
    exp: Math.floor(Date.now() / 1000) + getUserSessionTtlSeconds(),
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${sig}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(`${header}.${payload}`).digest()
  );
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(base64UrlDecode(payload)) as AuthTokenPayload;
    if (!decoded.userId || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function isEnvAdminPasscodeConfigured(): boolean {
  return Boolean(
    process.env.ETHIO_ESCROW_ADMIN_PASSCODE &&
      process.env.ETHIO_ESCROW_ADMIN_PASSCODE.trim().length >= 8
  );
}

export function verifyEnvAdminPasscode(candidate: string): boolean {
  const configured = process.env.ETHIO_ESCROW_ADMIN_PASSCODE?.trim();
  if (!configured || configured.length < 8) return false;
  const a = crypto.createHash('sha256').update(candidate.trim()).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

export function isEnvAdminEmailConfigured(): boolean {
  return Boolean(
    process.env.ETHIO_ESCROW_ADMIN_EMAIL &&
      process.env.ETHIO_ESCROW_ADMIN_EMAIL.trim().includes('@')
  );
}

export function verifyEnvAdminEmail(candidate: string): boolean {
  const configured = process.env.ETHIO_ESCROW_ADMIN_EMAIL?.trim().toLowerCase();
  if (!configured) return false;
  const a = crypto.createHash('sha256').update(candidate.trim().toLowerCase()).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

export function isEnvOwnerSealConfigured(): boolean {
  return Boolean(
    process.env.ETHIO_ESCROW_OWNER_SEAL &&
      process.env.ETHIO_ESCROW_OWNER_SEAL.trim().length >= 16
  );
}

export function verifyEnvOwnerSeal(candidate: string): boolean {
  const configured = process.env.ETHIO_ESCROW_OWNER_SEAL?.trim();
  if (!configured || configured.length < 16) return false;
  const a = crypto.createHash('sha256').update(candidate.trim()).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

export function signAdminAuthToken(opts: {
  adminLabel?: string;
  credentialId?: string;
}): { token: string; jti: string; expiresAt: string } {
  const jti = 'adm_' + crypto.randomUUID();
  const ttlSeconds = 60 * 60 * 24 * 7; // 7-day operator session (revocable anytime)
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const expiresAt = new Date(exp * 1000).toISOString();

  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: AdminTokenPayload = {
    isAdmin: true,
    jti,
    credentialId: opts.credentialId,
    adminLabel: opts.adminLabel || 'Master Operator Admin',
    exp,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(`${header}.${payload}`).digest()
  );
  return { token: `${header}.${payload}.${sig}`, jti, expiresAt };
}

export function verifyAdminAuthToken(
  token: string
): { payload: AdminTokenPayload; reason?: never } | { payload: null; reason: 'INVALID' | 'EXPIRED' } {
  const parts = token.split('.');
  if (parts.length !== 3) return { payload: null, reason: 'INVALID' };
  const [header, payload, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(`${header}.${payload}`).digest()
  );
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { payload: null, reason: 'INVALID' };
  }
  try {
    const decoded = JSON.parse(base64UrlDecode(payload)) as AdminTokenPayload;
    if (!decoded.isAdmin || !decoded.jti) {
      return { payload: null, reason: 'INVALID' };
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) {
      return { payload: null, reason: 'EXPIRED' };
    }
    return { payload: decoded };
  } catch {
    return { payload: null, reason: 'INVALID' };
  }
}

export function resolveWebAuthnRp(req: Request): { rpID: string; expectedOrigin: string[] } {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const hostHeader = forwardedHost || req.get('host') || 'localhost:3000';
  const hostHostname = hostHeader.split(':')[0].toLowerCase();

  const origins = new Set<string>();
  const proto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol || 'https';

  if (hostHeader) {
    origins.add(`${proto}://${hostHeader}`);
    if (!hostHostname.includes('localhost') && hostHostname !== '127.0.0.1') {
      origins.add(`https://${hostHeader}`);
    }
  }

  let rpID = hostHostname || 'localhost';
  if (originHeader) {
    try {
      const parsedOrigin = new URL(originHeader);
      if (parsedOrigin.hostname.toLowerCase() === hostHostname || hostHostname === 'localhost') {
        origins.add(parsedOrigin.origin);
        rpID = parsedOrigin.hostname;
      }
    } catch {
      // Ignore invalid origin header
    }
  }

  if (process.env.APP_URL) {
    try {
      const appUrl = new URL(process.env.APP_URL);
      origins.add(appUrl.origin);
    } catch {
      // Ignore invalid APP_URL
    }
  }

  return { rpID, expectedOrigin: Array.from(origins) };
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Missing Bearer token.', code: 'MISSING_TOKEN' });
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyAuthToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Session expired or invalid token.', code: 'SESSION_EXPIRED' });
  }
  let user = findUserById(payload.userId);
  if (!user || (user.tokenVersion || 1) !== (payload.tokenVersion || 1)) {
    // Force a fresh remote DB check before ever returning 401 (prevents false logouts on Railway cold starts)
    try {
      await syncStateFromRemoteIfStale(true);
    } catch {
      return res.status(503).json({
        error: 'Database is waking up. Please try again in a second—you are still signed in.',
        code: 'DB_RETRY',
      });
    }
    user = findUserById(payload.userId);
  }
  if (!user) {
    return res.status(401).json({ error: 'Account no longer exists.', code: 'ACCOUNT_NOT_FOUND' });
  }
  if ((user.tokenVersion || 1) !== (payload.tokenVersion || 1)) {
    return res.status(401).json({
      error: 'Session has been revoked by security control. Please sign in again.',
      code: 'TOKEN_REVOKED',
    });
  }
  const ban = isEntityBanned({ ip, deviceHash, userId: user.id });
  if (ban || user.isBanned) {
    return res.status(403).json({
      error: `Your account has been permanently banned (${user.bannedReason || ban?.reason || 'Policy violation'}).`,
      banned: true,
    });
  }
  req.user = payload;
  next();
}

export function requireActivePlatformAndUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const settings = getAdminSettings();
  if (settings.platformFrozen) {
    return res.status(503).json({
      error:
        settings.platformFreezeReason?.trim() ||
        'Platform financial operations are temporarily paused by the Operator for protection.',
      platformFrozen: true,
    });
  }
  if (req.user?.userId) {
    const user = findUserById(req.user.userId);
    if (user?.isFrozen) {
      return res.status(403).json({
        error: user.frozenReason?.trim() || 'Your account is temporarily frozen pending Operator verification.',
        accountFrozen: true,
      });
    }
  }
  next();
}

export async function requireAdmin(req: AuthedAdminRequest, res: Response, next: NextFunction) {
  const ip = getRequestIp(req);
  const deviceHash = getDeviceFingerprintHash(req);

  const ban = isEntityBanned({ ip, deviceHash });
  if (ban) {
    return res.status(403).json({
      error: `Access permanently banned by Intrusion Firewall (${ban.reason}).`,
      banned: true,
    });
  }

  const adminSettings = getAdminSettings();
  const level = adminSettings.adminSecurityLevel || 'OPEN';
  if (
    !deviceHash &&
    adminSettings.allowAnyAdminDevice === false &&
    (level === 'BIOMETRIC' || level === 'FORTRESS')
  ) {
    await recordAdminAuthStrike({
      ip,
      reason: 'Missing hardware device fingerprint on protected Admin request',
      path: req.originalUrl,
    });
    return res.status(403).json({
      error: 'Hardware device fingerprint is required.',
    });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Admin session required.' });
  }
  const token = authHeader.slice(7).trim();
  const verification = verifyAdminAuthToken(token);

  if (!verification.payload) {
    const userProbe = verifyAuthToken(token);
    if (userProbe) {
      await recordAdminAuthStrike({
        ip,
        deviceHash,
        userId: userProbe.userId,
        reason: 'Unauthorized user privilege-escalation attempt against Operator Admin API',
        path: req.originalUrl,
        immediateBan: true,
      });
      return res.status(403).json({
        error: 'Unauthorized Admin probe detected. User account and device permanently banned.',
        banned: true,
      });
    }

    if (verification.reason === 'INVALID') {
      await recordSecurityEvent({
        severity: 'LOW',
        type: 'ADMIN_TOKEN_INVALIDATED',
        ipAddress: ip,
        deviceFingerprintHash: deviceHash,
        path: req.originalUrl,
        details: 'Admin session token signature mismatch or server restart key rotation; client prompted to re-authenticate.',
        actionTaken: 'BLOCKED',
      });
      return res.status(401).json({
        error: 'Admin session expired or server restarted. Please unlock again.',
      });
    }

    return res.status(401).json({ error: 'Admin session expired. Unlock again to continue.' });
  }

  const sessionCheck = isAdminSessionActive(verification.payload.jti, deviceHash, ip);
  if (!sessionCheck.valid) {
    if (sessionCheck.mismatchType === 'DEVICE') {
      await recordSecurityEvent({
        severity: 'HIGH',
        type: 'ADMIN_DEVICE_MISMATCH',
        ipAddress: ip,
        deviceFingerprintHash: deviceHash,
        path: req.originalUrl,
        details: sessionCheck.reason || 'Admin token presented from another browser or device profile.',
        actionTaken: 'BLOCKED',
      });
      return res.status(401).json({
        error: 'Session is bound to another browser/device. Unlock on this device to continue.',
      });
    }
    return res.status(401).json({ error: sessionCheck.reason || 'Admin session revoked or expired.' });
  }

  req.admin = verification.payload;
  next();
}

export async function idempotencyGuard(req: AuthedRequest, res: Response, next: NextFunction) {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 16 || key.length > 128) {
    return res.status(400).json({ error: 'Valid Idempotency-Key header (16-128 chars) is required.' });
  }

  const userId = req.user?.userId || 'anon';
  const existing = getIdempotencyRecord(key);
  if (existing) {
    if (existing.userId !== userId || existing.endpoint !== req.originalUrl) {
      return res.status(409).json({ error: 'Idempotency-Key conflict with different request.' });
    }
    return res.status(existing.responseCode).json(existing.responseBody);
  }

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 500) {
      saveIdempotencyRecord({
        key,
        userId,
        endpoint: req.originalUrl,
        responseCode: res.statusCode,
        responseBody: body,
        createdAt: new Date().toISOString(),
      }).catch(() => undefined);
    }
    return originalJson(body);
  }) as typeof res.json;

  next();
}

export function computeCanonicalTermsHash(input: {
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

export function verifyWebhookHmac(rawPayload: string, signatureHex: string): boolean {
  const cleanSig = signatureHex.trim().replace(/^sha256=/i, '');
  const expected = crypto
    .createHmac('sha256', RUNTIME_WEBHOOK_SECRET)
    .update(rawPayload)
    .digest('hex');
  const a = Buffer.from(cleanSig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyWebhookSharedSecret(candidateSecret: string): boolean {
  const trimmed = candidateSecret.trim();
  if (!trimmed) return false;
  const a = crypto.createHash('sha256').update(trimmed).digest();
  const b = crypto.createHash('sha256').update(RUNTIME_WEBHOOK_SECRET).digest();
  return crypto.timingSafeEqual(a, b);
}

export function generateDemoTxHash(): string {
  return '0x' + crypto.randomBytes(32).toString('hex');
}

export function generateWalletAddress(): string {
  return '0x' + crypto.randomBytes(20).toString('hex');
}
