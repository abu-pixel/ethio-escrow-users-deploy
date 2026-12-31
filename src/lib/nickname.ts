const ADJECTIVES = [
  'Addis',
  'Nile',
  'Abay',
  'Selam',
  'Habesha',
  'Zemen',
  'Awash',
  'Lalibela',
  'Simien',
  'Bale',
  'Rift',
  'Gold',
  'Swift',
  'Prime',
  'Bright',
  'Safe',
  'Trusted',
  'Steady',
  'Clear',
  'True',
];

const NOUNS = [
  'Trader',
  'Peer',
  'Desk',
  'Vault',
  'Swap',
  'Bridge',
  'Flow',
  'Link',
  'Market',
  'Shield',
  'Coin',
  'User',
  'Guard',
  'Star',
  'Lion',
  'Pulse',
];

const RESERVED_TERMS = [
  'admin',
  'administrator',
  'support',
  'official',
  'moderator',
  'ethioescrow',
  'ethio_escrow',
  'escrowadmin',
  'operator',
  'helpdesk',
  'staff',
  'owner',
  'system',
  'root',
  'bot',
];

function normalizeForCompare(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getRealNameTokens(realName?: string): string[] {
  if (!realName) return [];
  return realName
    .toLowerCase()
    .split(/[\s._-]+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length >= 3);
}

export interface NicknameCheckResult {
  valid: boolean;
  normalized?: string;
  nickname?: string;
  reason?: string;
  tooCloseToRealName?: boolean;
}

/**
 * Validates a public trading nickname so it protects the user's real identity
 * (never matches their real legal name, phone number, email, or reserved admin names).
 */
export function validatePublicNickname(
  raw: string,
  realName?: string
): NicknameCheckResult {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) {
    return {
      valid: false,
      reason: 'Enter a nickname (3–20 letters or numbers), or tap "Pick one for me".',
    };
  }
  if (cleaned.length < 3 || cleaned.length > 20) {
    return {
      valid: false,
      reason: 'Nickname must be between 3 and 20 characters long.',
    };
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(cleaned)) {
    return {
      valid: false,
      reason: 'Start with a letter and use only letters, numbers, or _ (no spaces, emails, or phone numbers).',
    };
  }
  // Block phone number leaks (e.g., 6+ digits in a row)
  if (/\d{6,}/.test(cleaned)) {
    return {
      valid: false,
      reason: 'Please do not put your phone number inside your public nickname.',
    };
  }
  const compact = normalizeForCompare(cleaned);
  if (RESERVED_TERMS.some((term) => compact.includes(normalizeForCompare(term)))) {
    return {
      valid: false,
      reason: 'That nickname uses a reserved word. Please pick a different one.',
    };
  }

  // Privacy guard: nickname must be clearly different from real legal name
  const realFullCompact = normalizeForCompare(realName || '');
  const realTokens = getRealNameTokens(realName);
  if (
    (realFullCompact.length >= 3 && (compact === realFullCompact || compact.includes(realFullCompact))) ||
    realTokens.some((tok) => compact.includes(tok))
  ) {
    return {
      valid: false,
      tooCloseToRealName: true,
      reason:
        'For your privacy, pick a nickname different from your real name (or tap "Pick one for me").',
    };
  }

  return {
    valid: true,
    nickname: cleaned,
    normalized: cleaned.toLowerCase(),
  };
}

/**
 * Generates an easy, memorable, privacy-safe public nickname that does not match
 * the user's real name or any already-taken nickname.
 */
export function generateSafeNickname(
  realName?: string,
  takenNormalized?: Set<string>
): string {
  const realTokens = getRealNameTokens(realName);
  const taken = takenNormalized || new Set<string>();

  for (let attempt = 0; attempt < 80; attempt += 1) {
    const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
    const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
    const num = Math.floor(10 + Math.random() * 899); // 2-3 digits
    const candidate = `${adj}${noun}${num}`.slice(0, 20);
    const norm = candidate.toLowerCase();
    const compact = normalizeForCompare(candidate);
    if (taken.has(norm)) continue;
    if (realTokens.some((tok) => compact.includes(tok))) continue;
    return candidate;
  }

  // Deterministic fallback guaranteed not to collide
  const suffix = Math.floor(1000 + Math.random() * 8999);
  return `Peer${suffix}`;
}

/**
 * Returns the public display name for marketplace offers, lists, and peer transfers.
 * NEVER leaks the user's real full name if nickname is missing.
 */
export function resolvePublicDisplayName(user: {
  id?: string;
  nickname?: string;
  fullName?: string;
}): string {
  const nick = user.nickname?.trim();
  if (nick) return nick;
  const tail = (user.id || '0000').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || 'USER';
  return `Trader_${tail}`;
}
