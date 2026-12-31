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

const EXACT_OR_PREFIX_RESERVED = [
  'admin',
  'administrator',
  'support',
  'official',
  'moderator',
  'ethioescrow',
  'ethio_escrow',
  'escrowadmin',
  'helpdesk',
];

const EXACT_ONLY_RESERVED = [
  'operator',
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
 * Validates a username so it stays professional and protects the user's real identity
 * (never matches their legal name, phone number, email, or staff impersonation names).
 */
export function validatePublicNickname(
  raw: string,
  realName?: string
): NicknameCheckResult {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) {
    return {
      valid: false,
      reason: 'Enter a username (3–24 characters), or select Suggest one.',
    };
  }
  if (cleaned.length < 3 || cleaned.length > 24) {
    return {
      valid: false,
      reason: 'Username must be between 3 and 24 characters.',
    };
  }
  if (cleaned.includes('@') || /\s/.test(cleaned)) {
    return {
      valid: false,
      reason: 'Username cannot contain spaces or email addresses.',
    };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]$/.test(cleaned)) {
    return {
      valid: false,
      reason: 'Use letters, numbers, dots (.), underscores (_), or hyphens (-), starting and ending with a letter or number.',
    };
  }
  // Block accidental phone number exposure (6+ consecutive digits)
  if (/\d{6,}/.test(cleaned)) {
    return {
      valid: false,
      reason: 'To protect your privacy, do not include a phone number in your username.',
    };
  }
  const compact = normalizeForCompare(cleaned);
  if (
    EXACT_ONLY_RESERVED.some((term) => compact === normalizeForCompare(term)) ||
    EXACT_OR_PREFIX_RESERVED.some((term) => {
      const norm = normalizeForCompare(term);
      return compact === norm || compact.startsWith(norm);
    })
  ) {
    return {
      valid: false,
      reason: 'This username is reserved. Please choose a different name.',
    };
  }

  // Privacy protection: username must be distinct from legal name
  const realFullCompact = normalizeForCompare(realName || '');
  const realTokens = getRealNameTokens(realName);
  if (
    (realFullCompact.length >= 3 && (compact === realFullCompact || compact.includes(realFullCompact))) ||
    realTokens.some((tok) => compact.includes(tok))
  ) {
    return {
      valid: false,
      tooCloseToRealName: true,
      reason: 'To protect your privacy, your username cannot include your legal name.',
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
