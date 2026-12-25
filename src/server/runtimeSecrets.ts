import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const LOCAL_SECRET_FILE = path.resolve(
  process.env.ETHIO_ESCROW_DATA_DIR?.trim() || path.join(process.cwd(), 'data'),
  '.runtime-secrets.json'
);

let cachedLocalSecrets: Record<string, string> | null = null;

function readOrCreateLocalSecret(key: string): string {
  if (!cachedLocalSecrets) {
    try {
      if (fs.existsSync(LOCAL_SECRET_FILE)) {
        const raw = fs.readFileSync(LOCAL_SECRET_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          cachedLocalSecrets = parsed as Record<string, string>;
        }
      }
    } catch {
      cachedLocalSecrets = null;
    }
    if (!cachedLocalSecrets) {
      cachedLocalSecrets = {};
    }
  }

  if (cachedLocalSecrets[key] && cachedLocalSecrets[key].length >= 32) {
    return cachedLocalSecrets[key];
  }

  const generated = crypto.randomBytes(32).toString('hex');
  cachedLocalSecrets[key] = generated;
  try {
    fs.mkdirSync(path.dirname(LOCAL_SECRET_FILE), { recursive: true });
    fs.writeFileSync(LOCAL_SECRET_FILE, JSON.stringify(cachedLocalSecrets, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Read-only filesystem safe; secret still remains stable for this process lifetime
  }
  return generated;
}

/**
 * Resolves a persistent server-side secret so user sessions and blind identity hashes
 * NEVER break across Railway / container restarts even if optional env vars are omitted.
 *
 * Priority:
 *   1. Explicit environment variable (highest priority — recommended for production).
 *   2. Deterministic HMAC derived from DATABASE_URL (shared identically across restarts & split repos).
 *   3. Persisted local file under data/.runtime-secrets.json (0600 permissions) for local dev.
 */
export function resolvePersistentSecret(options: {
  envKeys: string[];
  domain: string;
  minLength?: number;
}): string {
  const minLength = options.minLength ?? 32;
  for (const envKey of options.envKeys) {
    const val = process.env[envKey]?.trim();
    if (val && val.length >= minLength) {
      return val;
    }
  }

  const dbUrl = process.env.DATABASE_URL?.trim();
  if (dbUrl) {
    return crypto
      .createHmac('sha256', dbUrl)
      .update(`ethio-escrow:${options.domain}:v1`)
      .digest('hex');
  }

  return readOrCreateLocalSecret(options.domain);
}
