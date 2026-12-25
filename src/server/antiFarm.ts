import crypto from 'crypto';
import type { ReceivingRails, UserRecord, UserSupportProfile } from './types.ts';
import { resolvePersistentSecret } from './runtimeSecrets.ts';

/**
 * Keyed blind-hashing secret for privacy-safe one-person uniqueness checks.
 * Uses process.env secret when set; falls back to an in-memory key per runtime.
 * Raw bank numbers, phone numbers, and ID numbers are NEVER exposed in global duplicate indexes.
 */
const BLIND_HASH_SECRET = resolvePersistentSecret({
  envKeys: ['ETHIO_ESCROW_IDENTITY_PEPPER', 'ETHIO_ESCROW_JWT_SECRET'],
  domain: 'identity-pepper',
  minLength: 16,
});

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'dispostable.com',
  'fakeinbox.com',
  'getnada.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'maildrop.cc',
  'mailinator.com',
  'mohmal.com',
  'sharklasers.com',
  'temp-mail.org',
  'tempmail.com',
  'tempmailo.com',
  'throwaway.email',
  'trashmail.com',
  'yopmail.com',
]);

const PHONE_RAIL_KEYS = new Set(['telebirr', 'cbeBirr', 'mpesa', 'HELLO_CASH', 'KACHA']);

export function blindHash(namespace: string, normalizedValue: string): string {
  return crypto
    .createHmac('sha256', BLIND_HASH_SECRET)
    .update(`${namespace}:${normalizedValue}`)
    .digest('hex');
}

export function normalizeEthiopianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00251') && digits.length >= 14) {
    return '+251' + digits.slice(5);
  }
  if (digits.startsWith('251') && digits.length >= 12) {
    return '+' + digits;
  }
  if (digits.startsWith('09') && digits.length === 10) {
    return '+251' + digits.slice(1);
  }
  if (digits.startsWith('07') && digits.length === 10) {
    return '+251' + digits.slice(1);
  }
  if ((digits.startsWith('9') || digits.startsWith('7')) && digits.length === 9) {
    return '+251' + digits;
  }
  if (digits.length >= 9 && digits.length <= 15) {
    return '+' + digits;
  }
  return null;
}

/**
 * Normalizes emails and phone numbers to block dot/plus/format farming tricks:
 * - john.doe+1@googlemail.com -> johndoe@gmail.com
 * - 0911 22 33 44 -> +251911223344
 */
export function canonicalizeIdentifier(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes('@')) {
    const [localRaw, domainRaw] = trimmed.split('@');
    if (!localRaw || !domainRaw) return trimmed;
    const domain = domainRaw === 'googlemail.com' ? 'gmail.com' : domainRaw;
    let local = localRaw.split('+')[0] || localRaw;
    if (domain === 'gmail.com') {
      local = local.replace(/\./g, '');
    }
    return `${local}@${domain}`;
  }
  const phone = normalizeEthiopianPhone(trimmed);
  return phone || trimmed.replace(/\s+/g, '');
}

export function isDisposableEmail(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx < 0) return false;
  const domain = trimmed.slice(atIdx + 1).trim();
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

export function normalizePaymentAccountValue(railKey: string, rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (PHONE_RAIL_KEYS.has(railKey)) {
    const phone = normalizeEthiopianPhone(trimmed);
    if (phone && phone.length >= 10) return phone;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 6) return digits;
  const compact = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return compact.length >= 6 ? compact : null;
}

export function computePhoneBlindHash(rawPhone?: string): string | null {
  if (!rawPhone || rawPhone.includes('@')) return null;
  const norm = normalizeEthiopianPhone(rawPhone);
  if (!norm) return null;
  return blindHash('phone', norm);
}

export function computeIdDocumentBlindHash(supportProfile?: UserSupportProfile): string | null {
  const ref = supportProfile?.idNumberRef?.trim();
  if (!ref || ref.length < 4) return null;
  const docType = (supportProfile?.idDocumentType || 'OTHER').toUpperCase();
  const norm = ref.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (norm.length < 4) return null;
  return blindHash('id_doc', `${docType}:${norm}`);
}

export function computePaymentRailBlindHashes(rails?: ReceivingRails): string[] {
  if (!rails) return [];
  const hashes = new Set<string>();
  const directEntries: Array<[string, string | undefined]> = [
    ['telebirr', rails.telebirr],
    ['cbeBirr', rails.cbeBirr],
    ['cbeAccount', rails.cbeAccount],
    ['abyssinia', rails.abyssinia],
    ['dashen', rails.dashen],
    ['awash', rails.awash],
    ['coopBank', rails.coopBank],
    ['oromiaBank', rails.oromiaBank],
    ['tsehayBank', rails.tsehayBank],
    ['mpesa', rails.mpesa],
  ];
  for (const [k, val] of directEntries) {
    if (!val) continue;
    const norm = normalizePaymentAccountValue(k, val);
    if (norm) hashes.add(blindHash('rail', norm));
  }
  if (rails.otherBanks) {
    for (const [k, val] of Object.entries(rails.otherBanks)) {
      if (!val) continue;
      const norm = normalizePaymentAccountValue(k, val);
      if (norm) hashes.add(blindHash('rail', norm));
    }
  }
  return Array.from(hashes);
}

export interface OnePersonConflict {
  reasonCode:
    | 'DUPLICATE_IDENTIFIER'
    | 'DISPOSABLE_EMAIL'
    | 'DUPLICATE_DEVICE_KEY'
    | 'DUPLICATE_DEVICE_DNA'
    | 'DUPLICATE_PHONE'
    | 'DUPLICATE_PAYMENT_ACCOUNT'
    | 'DUPLICATE_ID_DOCUMENT'
    | 'DUPLICATE_WALLET';
  message: string;
  matchedUserId?: string;
}

export function checkOnePersonConflict(params: {
  users: UserRecord[];
  excludeUserId?: string;
  identifier?: string;
  deviceHash?: string;
  deviceDnaHash?: string;
  phoneNumber?: string;
  receivingRails?: ReceivingRails;
  supportProfile?: UserSupportProfile;
  walletAddress?: string;
}): OnePersonConflict | null {
  const {
    users,
    excludeUserId,
    identifier,
    deviceHash,
    deviceDnaHash,
    phoneNumber,
    receivingRails,
    supportProfile,
    walletAddress,
  } = params;

  const others = users.filter((u) => u.id !== excludeUserId);

  if (identifier) {
    if (isDisposableEmail(identifier)) {
      return {
        reasonCode: 'DISPOSABLE_EMAIL',
        message: 'Temporary or fake email addresses are blocked. Please use your real personal email or phone number.',
      };
    }
    const canon = canonicalizeIdentifier(identifier);
    const idMatch = others.find(
      (u) => (u.canonicalIdentifier || canonicalizeIdentifier(u.identifier)) === canon
    );
    if (idMatch) {
      return {
        reasonCode: 'DUPLICATE_IDENTIFIER',
        message: 'This email or phone number already has an account. One person may only use one account — please sign in.',
        matchedUserId: idMatch.id,
      };
    }
  }

  if (deviceHash && !deviceHash.startsWith('bypass_')) {
    const devMatch = others.find((u) => u.registeredDeviceHash === deviceHash);
    if (devMatch) {
      return {
        reasonCode: 'DUPLICATE_DEVICE_KEY',
        message: 'This phone or laptop already has an Ethio-Escrow account. One person may only have one account — please sign in instead.',
        matchedUserId: devMatch.id,
      };
    }
  }

  if (deviceDnaHash && !deviceDnaHash.startsWith('bypass_')) {
    const dnaMatch = others.find((u) => u.deviceDnaHash === deviceDnaHash);
    if (dnaMatch) {
      return {
        reasonCode: 'DUPLICATE_DEVICE_DNA',
        message: 'Another account is already linked to this same device. One person may only have one account — please sign in instead.',
        matchedUserId: dnaMatch.id,
      };
    }
  }

  const incomingPhoneHash = computePhoneBlindHash(phoneNumber || supportProfile?.phoneNumber);
  if (incomingPhoneHash) {
    const phoneMatch = others.find((u) => {
      if (u.identityHashes?.phoneHash === incomingPhoneHash) return true;
      const legacyHash = computePhoneBlindHash(u.supportProfile?.phoneNumber);
      return legacyHash === incomingPhoneHash;
    });
    if (phoneMatch) {
      return {
        reasonCode: 'DUPLICATE_PHONE',
        message: 'This phone number is already linked to another account. One person may only have one account.',
        matchedUserId: phoneMatch.id,
      };
    }
  }

  const incomingRailHashes = computePaymentRailBlindHashes(receivingRails);
  if (incomingRailHashes.length > 0) {
    const railSet = new Set(incomingRailHashes);
    for (const u of others) {
      const existing = new Set([
        ...(u.identityHashes?.paymentRailHashes || []),
        ...computePaymentRailBlindHashes(u.receivingRails),
      ]);
      for (const h of railSet) {
        if (existing.has(h)) {
          return {
            reasonCode: 'DUPLICATE_PAYMENT_ACCOUNT',
            message: 'This Telebirr or bank account number is already linked to another account. One person may only have one account.',
            matchedUserId: u.id,
          };
        }
      }
    }
  }

  const incomingIdHash = computeIdDocumentBlindHash(supportProfile);
  if (incomingIdHash) {
    const docMatch = others.find((u) => {
      if (u.identityHashes?.idDocumentHash === incomingIdHash) return true;
      return computeIdDocumentBlindHash(u.supportProfile) === incomingIdHash;
    });
    if (docMatch) {
      return {
        reasonCode: 'DUPLICATE_ID_DOCUMENT',
        message: 'This ID document is already registered to another account. One person may only have one account.',
        matchedUserId: docMatch.id,
      };
    }
  }

  if (walletAddress) {
    const normWallet = walletAddress.trim().toLowerCase();
    const walletMatch = others.find(
      (u) => u.walletAddress && u.walletAddress.trim().toLowerCase() === normWallet
    );
    if (walletMatch) {
      return {
        reasonCode: 'DUPLICATE_WALLET',
        message: 'This crypto wallet address is already linked to another account. One person may only have one account.',
        matchedUserId: walletMatch.id,
      };
    }
  }

  return null;
}

/**
 * Checks whether buyer and seller appear to be the same person trying to self-trade
 * or create fake completed trade reviews.
 */
export function areLikelySamePerson(
  a?: UserRecord,
  b?: UserRecord,
  actorDeviceHash?: string,
  actorDeviceDnaHash?: string
): boolean {
  if (!a || !b) return false;
  if (a.id === b.id) return true;
  if (
    a.registeredDeviceHash &&
    b.registeredDeviceHash &&
    !a.registeredDeviceHash.startsWith('bypass_') &&
    a.registeredDeviceHash === b.registeredDeviceHash
  ) {
    return true;
  }
  if (
    a.deviceDnaHash &&
    b.deviceDnaHash &&
    !a.deviceDnaHash.startsWith('bypass_') &&
    a.deviceDnaHash === b.deviceDnaHash
  ) {
    return true;
  }
  if (
    actorDeviceHash &&
    !actorDeviceHash.startsWith('bypass_') &&
    a.registeredDeviceHash === actorDeviceHash &&
    b.registeredDeviceHash === actorDeviceHash
  ) {
    return true;
  }
  if (
    actorDeviceDnaHash &&
    !actorDeviceDnaHash.startsWith('bypass_') &&
    a.deviceDnaHash === actorDeviceDnaHash &&
    b.deviceDnaHash === actorDeviceDnaHash
  ) {
    return true;
  }
  if (
    a.identityHashes?.idDocumentHash &&
    b.identityHashes?.idDocumentHash &&
    a.identityHashes.idDocumentHash === b.identityHashes.idDocumentHash
  ) {
    return true;
  }
  if (
    a.identityHashes?.phoneHash &&
    b.identityHashes?.phoneHash &&
    a.identityHashes.phoneHash === b.identityHashes.phoneHash
  ) {
    return true;
  }
  const railsA = new Set(a.identityHashes?.paymentRailHashes || []);
  for (const h of b.identityHashes?.paymentRailHashes || []) {
    if (railsA.has(h)) return true;
  }
  return false;
}

/**
 * Detects common P2P chat scam tricks (pushing trades off-app, fake SMS/screenshots, "release first").
 */
const SCAM_CHAT_PATTERNS: Array<{ pattern: RegExp; warning: string }> = [
  {
    pattern: /(t\.me\/|telegram|whatsapp|wa\.me\/|signal|viber|call me outside|text me outside)/i,
    warning: 'Safety Warning: Never move this trade to Telegram, WhatsApp, or phone calls. Stay inside Ethio-Escrow so you stay protected.',
  },
  {
    pattern: /(release first|unlock first|trust me i sent|i will pay after you release)/i,
    warning: 'Safety Warning: Never release crypto before opening your own Telebirr or bank app and confirming the full Birr payment arrived.',
  },
  {
    pattern: /(screenshot|look at the sms|check sms only|my friend paid|third party|3rd party|brother sent)/i,
    warning: 'Safety Warning: Never trust screenshots or SMS alone, and never accept payment from a different person’s bank account.',
  },
  {
    pattern: /(gift card|itunes|steam card|send password|otp|pin code|verification code)/i,
    warning: 'Safety Warning: Never share passwords, PIN codes, or one-time codes with anyone.',
  },
];

export function detectScamChatWarning(messageBody: string): string | null {
  for (const rule of SCAM_CHAT_PATTERNS) {
    if (rule.pattern.test(messageBody)) {
      return rule.warning;
    }
  }
  return null;
}

/**
 * Stronger receipt normalization: strips ALL spaces, dashes, slashes, and symbols
 * so scammers cannot reuse the same receipt code by adding "-" or spaces.
 */
export function normalizeReceiptReference(reference: string): string {
  return reference.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}
