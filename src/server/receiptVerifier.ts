import zlib from 'zlib';
import type { PaymentRail, ReceiptVerificationResult } from './types.ts';

const ALLOWED_TELEBIRR_HOSTS = new Set(['transactioninfo.ethiotelecom.et']);
const ALLOWED_CBE_HOSTS = new Set(['apps.cbe.com.et']);
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB cap
const FETCH_TIMEOUT_MS = 6_000;
const CLOCK_SKEW_GRACE_MS = 5 * 60 * 1000; // 5-minute buffer for minor bank clock skew

export interface OfficialReceiptUrlCheck {
  valid: boolean;
  blockedReason?: string;
  normalizedUrl?: string;
  portal?: 'TELEBIRR_PORTAL' | 'CBE_PDF';
  referenceFromUrl?: string;
}

function isIpOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim();
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) return true;
  if (lower.includes(':')) return true; // IPv6 literal
  return false;
}

/**
 * Validates that a URL points strictly to an official Ethiopian bank receipt portal.
 * Blocks unofficial domains, lookalike phishing links, credentials in URLs, IP literals,
 * and non-HTTPS schemes.
 */
export function validateOfficialReceiptUrl(rawUrl: string): OfficialReceiptUrlCheck {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, blockedReason: 'Malformed receipt URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      blockedReason: 'Only HTTPS links from official Telebirr or CBE receipt portals are allowed.',
    };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, blockedReason: 'URLs containing embedded credentials are blocked.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (isIpOrLocalhost(host)) {
    return { valid: false, blockedReason: 'Direct IP or local network links are blocked.' };
  }

  if (ALLOWED_TELEBIRR_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== '443') {
      return { valid: false, blockedReason: 'Unexpected port on Telebirr receipt URL.' };
    }
    const match = parsed.pathname.match(/^\/receipt\/([A-Za-z0-9_-]{6,32})\/?$/);
    if (!match) {
      return {
        valid: false,
        blockedReason: 'Telebirr link must follow the official /receipt/<TX_ID> format.',
      };
    }
    return {
      valid: true,
      portal: 'TELEBIRR_PORTAL',
      referenceFromUrl: match[1],
      normalizedUrl: `https://transactioninfo.ethiotelecom.et/receipt/${encodeURIComponent(match[1])}`,
    };
  }

  if (ALLOWED_CBE_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== '100' && parsed.port !== '443') {
      return { valid: false, blockedReason: 'Unexpected port on CBE receipt URL.' };
    }
    const idParam = (parsed.searchParams.get('id') || '').trim();
    if (parsed.pathname !== '/' || !/^FT[A-Za-z0-9]{8,38}$/i.test(idParam)) {
      return {
        valid: false,
        blockedReason: 'CBE link must follow the official https://apps.cbe.com.et:100/?id=FT... format.',
      };
    }
    const portSuffix = parsed.port === '443' ? '' : ':100';
    return {
      valid: true,
      portal: 'CBE_PDF',
      referenceFromUrl: idParam.toUpperCase(),
      normalizedUrl: `https://apps.cbe.com.et${portSuffix}/?id=${encodeURIComponent(idParam)}`,
    };
  }

  return {
    valid: false,
    blockedReason:
      'Unofficial or lookalike receipt link blocked. Only official Telebirr (transactioninfo.ethiotelecom.et) and CBE (apps.cbe.com.et) links are accepted.',
  };
}

/**
 * Scans free-form SMS/reference text for any embedded web URL.
 * If a URL is present and NOT on the official Telebirr/CBE allowlist, returns a warning reason.
 */
export function detectSuspiciousReceiptUrl(rawText: string): {
  suspicious: boolean;
  blockedUrl?: string;
  officialUrl?: string;
  reason?: string;
} {
  const urls = rawText.match(/https?:\/\/[^\s<>"{}|\\^`]+/gi) || [];
  for (const raw of urls) {
    const cleaned = raw.replace(/[),.;]+$/, '');
    const check = validateOfficialReceiptUrl(cleaned);
    if (!check.valid) {
      return {
        suspicious: true,
        blockedUrl: cleaned,
        reason: check.blockedReason || 'Unofficial receipt link blocked.',
      };
    }
    return {
      suspicious: false,
      officialUrl: check.normalizedUrl,
    };
  }
  return { suspicious: false };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : ' ';
    });
}

export function extractHtmlText(html: string): string {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(tr|p|div|li|h[1-6])>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' : ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function unescapePdfString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_m, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractTextFromPdfStream(decoded: string): string[] {
  const chunks: string[] = [];
  // Matches literal strings inside (...) Tj or [...] TJ operators
  const tjMatches = decoded.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g);
  for (const m of tjMatches) {
    chunks.push(unescapePdfString(m[1]));
  }
  const tjArrayMatches = decoded.matchAll(/\[((?:\\.|[^\]])*?)\]\s*TJ/g);
  for (const m of tjArrayMatches) {
    const inner = m[1];
    const parts: string[] = [];
    for (const s of inner.matchAll(/\(((?:\\.|[^\\)])*)\)/g)) {
      parts.push(unescapePdfString(s[1]));
    }
    if (parts.length > 0) chunks.push(parts.join(''));
  }
  return chunks;
}

/**
 * Pure-Node zero-dependency PDF text extractor covering standard FlateDecode and uncompressed
 * text streams used by bank receipt PDFs (such as CBE FT receipts).
 */
export function extractPdfTextPureNode(buf: Buffer): string {
  const collected: string[] = [];
  const latin = buf.toString('latin1');
  let cursor = 0;

  while (cursor < buf.length) {
    const streamIdx = latin.indexOf('stream', cursor);
    if (streamIdx === -1) break;
    let dataStart = streamIdx + 6;
    if (latin[dataStart] === '\r' && latin[dataStart + 1] === '\n') dataStart += 2;
    else if (latin[dataStart] === '\n' || latin[dataStart] === '\r') dataStart += 1;
    else {
      cursor = streamIdx + 6;
      continue;
    }
    const endIdx = latin.indexOf('endstream', dataStart);
    if (endIdx === -1) break;
    const rawSlice = buf.subarray(dataStart, endIdx);
    const headerSlice = latin.slice(Math.max(0, streamIdx - 240), streamIdx);
    let content = '';
    if (/FlateDecode/i.test(headerSlice)) {
      try {
        content = zlib.inflateSync(rawSlice, { maxOutputLength: 2 * 1024 * 1024 }).toString('latin1');
      } catch {
        // Fallback: some PDFs append trailing newlines before endstream
        try {
          const trimmed = Buffer.from(rawSlice.toString('latin1').replace(/\r?\n$/, ''), 'latin1');
          content = zlib.inflateSync(trimmed, { maxOutputLength: 2 * 1024 * 1024 }).toString('latin1');
        } catch {
          content = '';
        }
      }
    } else {
      content = rawSlice.toString('latin1');
    }
    if (content) {
      collected.push(...extractTextFromPdfStream(content));
    }
    cursor = endIdx + 9;
  }

  // Fallback for plain text inside small PDFs without stream operators
  if (collected.length === 0) {
    collected.push(...extractTextFromPdfStream(latin));
  }

  return collected
    .map((c) => c.replace(/[^\x20-\x7E\n]/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function normalizePersonName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(ato|w\/ro|w\/t|mr|mrs|ms|dr|eng|sheik|haji|al|bin)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function namesReasonablyMatch(expectedName: string, receiptName: string): boolean {
  const expectedTokens = normalizePersonName(expectedName)
    .split(' ')
    .filter((t) => t.length >= 2);
  const receiptTokens = new Set(
    normalizePersonName(receiptName)
      .split(' ')
      .filter((t) => t.length >= 2)
  );
  if (expectedTokens.length === 0 || receiptTokens.size === 0) return false;
  let overlap = 0;
  for (const tok of expectedTokens) {
    if (receiptTokens.has(tok)) overlap += 1;
  }
  if (expectedTokens.length === 1) return overlap === 1;
  return overlap >= 2 || (Boolean(expectedTokens[0]) && receiptTokens.has(expectedTokens[0]) && overlap >= 1 && receiptTokens.size === 1);
}

/**
 * Parses common Telebirr / CBE timestamp formats into an ISO string (UTC-assumed if TZ omitted,
 * adjusted carefully for EAT UTC+3 when Ethiopian local time appears).
 */
export function parseBankReceiptTimestamp(text: string): string | null {
  // DD-MM-YYYY HH:mm:ss or DD/MM/YYYY HH:mm[:ss] [AM/PM]
  const dmy = text.match(
    /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\b/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    let hour = Number(dmy[4]);
    const minute = Number(dmy[5]);
    const second = Number(dmy[6] || 0);
    const ampm = (dmy[7] || '').toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour >= 0 && hour <= 23) {
      // Ethiopian bank receipts report EAT (UTC+03:00)
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+03:00`;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }

  // YYYY-MM-DD HH:mm:ss
  const ymd = text.match(
    /\b(20\d{2})-(\d{2})-(\d{2})[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\b/
  );
  if (ymd) {
    const iso = `${ymd[1]}-${ymd[2]}-${ymd[3]}T${String(Number(ymd[4])).padStart(2, '0')}:${ymd[5]}:${ymd[6] || '00'}+03:00`;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }

  // Named month: e.g. 12/26/2026 or Dec 26, 2026 14:30
  const named = text.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i
  );
  if (named) {
    const ms = Date.parse(named[0]);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return null;
}

export interface ParsedBankReceiptFields {
  reference?: string;
  amountEtb?: number;
  receiver?: string;
  senderName?: string;
  timestampIso?: string;
}

export function parseTelebirrReceiptText(text: string): ParsedBankReceiptFields {
  const refMatch =
    text.match(/(?:Invoice\s*No\.?|Receipt\s*No\.?|Transaction\s*(?:No\.?|Number|ID))\s*[:\-]?\s*([A-Z0-9_-]{6,32})/i) ||
    text.match(/\b([A-Z]{2,4}[A-Z0-9]{6,14})\b/);
  const amountMatch =
    text.match(/(?:Settled\s*Amount|Total\s*Paid\s*Amount|Transferred\s*Amount|Amount)\s*[:\-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:Birr|ETB)?/i) ||
    text.match(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:Birr|ETB)/i);
  const receiverMatch =
    text.match(/(?:Credited\s*Party\s*(?:name|account\s*no)?|Receiver(?:'s)?\s*(?:Name|Phone|Account)?|To)\s*[:\-]\s*([^\n]{3,80})/i);
  const receiverAcctMatch =
    text.match(/(?:Credited\s*(?:party\s*)?account\s*(?:no\.?|number)?|Receiver\s*(?:Phone|Account))\s*[:\-]\s*([*0-9+ \-]{6,22})/i);
  const senderMatch =
    text.match(/(?:Payer\s*Name|Sender(?:'s)?\s*Name|From)\s*[:\-]\s*([^\n]{3,80})/i);
  const dateLineMatch =
    text.match(/(?:Payment\s*date|Transaction\s*date|Date)\s*[:\-]\s*([^\n]{8,40})/i);

  const receiverParts = [
    receiverMatch?.[1]?.trim(),
    receiverAcctMatch?.[1]?.trim(),
  ].filter(Boolean);

  return {
    reference: refMatch?.[1]?.trim().toUpperCase(),
    amountEtb: amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : undefined,
    receiver: receiverParts.length > 0 ? receiverParts.join(' · ') : undefined,
    senderName: senderMatch?.[1]?.replace(/\s*[:\-]\s*$/, '').trim(),
    timestampIso: parseBankReceiptTimestamp(dateLineMatch?.[1] || text) || undefined,
  };
}

export function parseCbeReceiptText(text: string): ParsedBankReceiptFields {
  const refMatch =
    text.match(/\b(FT[A-Z0-9]{8,18})\b/i) ||
    text.match(/(?:Reference\s*(?:No\.?|Number)|Transaction\s*ID)\s*[:\-]?\s*([A-Z0-9]{8,24})/i);
  const amountMatch =
    text.match(/(?:Transferred\s*Amount|Total\s*Amount|Amount)\s*[:\-]?\s*(?:ETB|Birr)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
    text.match(/(?:ETB|Birr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  const receiverMatch =
    text.match(/(?:Receiver(?:'s)?\s*(?:Name)?|Beneficiary(?:\s*Name)?|Credited\s*(?:Party|Account))\s*[:\-]\s*([^\n]{3,80})/i);
  const receiverAcctMatch =
    text.match(/(?:Receiver\s*Account|Beneficiary\s*Account|To\s*Account)\s*[:\-]\s*([*0-9X \-]{6,26})/i);
  const senderMatch =
    text.match(/(?:Payer(?:'s)?\s*(?:Name)?|Sender(?:'s)?\s*(?:Name)?|Debited\s*(?:Party|Name))\s*[:\-]\s*([^\n]{3,80})/i);
  const dateLineMatch =
    text.match(/(?:Payment\s*Date(?:\s*&\s*Time)?|Transaction\s*Date|Date)\s*[:\-]\s*([^\n]{8,40})/i);

  const receiverParts = [
    receiverMatch?.[1]?.trim(),
    receiverAcctMatch?.[1]?.trim(),
  ].filter(Boolean);

  return {
    reference: refMatch?.[1]?.trim().toUpperCase(),
    amountEtb: amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : undefined,
    receiver: receiverParts.length > 0 ? receiverParts.join(' · ') : undefined,
    senderName: senderMatch?.[1]?.replace(/\s*[:\-]\s*$/, '').trim(),
    timestampIso: parseBankReceiptTimestamp(dateLineMatch?.[1] || text) || undefined,
  };
}

function accountSuffixMatches(expected: string | undefined, parsedReceiver: string | undefined): boolean | null {
  if (!expected || !parsedReceiver) return null;
  const expectedDigits = expected.replace(/\D/g, '');
  const parsedDigits = parsedReceiver.replace(/\D/g, '');
  if (expectedDigits.length < 4) return null;
  // Match last 4 digits (supports masked Telebirr/CBE numbers like 2519****5678 or 1****1234)
  if (parsedDigits.length >= 4 && parsedDigits.slice(-4) === expectedDigits.slice(-4)) {
    return true;
  }
  // Fallback: check full digit containment
  if (expectedDigits.length >= 8 && parsedDigits.includes(expectedDigits.slice(-8))) {
    return true;
  }
  return false;
}

async function fetchAllowlistedReceiptBytes(url: string): Promise<{
  ok: true;
  contentType: string;
  buffer: Buffer;
  finalUrl: string;
} | {
  ok: false;
  reason: string;
}> {
  let currentUrl = url;
  for (let hop = 0; hop < 3; hop++) {
    const urlCheck = validateOfficialReceiptUrl(currentUrl);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      return { ok: false, reason: urlCheck.blockedReason || 'Redirect left official bank domain.' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(urlCheck.normalizedUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'EthioEscrowReceiptVerifier/1.0',
          Accept: 'text/html,application/pdf,*/*;q=0.5',
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) return { ok: false, reason: 'Bank portal returned an empty redirect.' };
        currentUrl = new URL(loc, urlCheck.normalizedUrl).toString();
        continue;
      }
      if (!response.ok) {
        return {
          ok: false,
          reason: `Official bank portal returned HTTP ${response.status}.`,
        };
      }
      const lenHeader = Number(response.headers.get('content-length') || '0');
      if (Number.isFinite(lenHeader) && lenHeader > MAX_RESPONSE_BYTES) {
        return { ok: false, reason: 'Receipt response exceeded maximum safe size.' };
      }
      const reader = response.body?.getReader();
      if (!reader) {
        const ab = await response.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length > MAX_RESPONSE_BYTES) {
          return { ok: false, reason: 'Receipt response exceeded maximum safe size.' };
        }
        return {
          ok: true,
          contentType: (response.headers.get('content-type') || '').toLowerCase(),
          buffer: buf,
          finalUrl: urlCheck.normalizedUrl,
        };
      }
      const parts: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            await reader.cancel().catch(() => undefined);
            return { ok: false, reason: 'Receipt response exceeded maximum safe size.' };
          }
          parts.push(value);
        }
      }
      return {
        ok: true,
        contentType: (response.headers.get('content-type') || '').toLowerCase(),
        buffer: Buffer.concat(parts),
        finalUrl: urlCheck.normalizedUrl,
      };
    } catch (err) {
      const msg = err instanceof Error && err.name === 'AbortError'
        ? 'Official bank portal timed out.'
        : 'Official bank portal could not be reached from this server.';
      return { ok: false, reason: msg };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, reason: 'Too many redirects from official bank portal.' };
}

/**
 * Evaluates parsed bank receipt fields against the escrow order's exact 5 security checks.
 * Exported so unit/integration tests can verify every check deterministically without hitting live portals.
 */
export function evaluateParsedReceiptAgainstEscrow(input: {
  source: 'TELEBIRR_PORTAL' | 'CBE_PDF';
  officialUrl: string;
  parsed: ParsedBankReceiptFields;
  expectedReference: string;
  expectedAmountEtb: number;
  expectedReceiverAccount?: string;
  expectedReceiverName?: string;
  expectedSenderName?: string;
  orderCreatedAtIso: string;
}): ReceiptVerificationResult {
  const checkedAt = new Date().toISOString();
  const mismatchReasons: string[] = [];

  const cleanExpectedRef = input.expectedReference.trim().toUpperCase();
  const cleanParsedRef = input.parsed.reference?.trim().toUpperCase();

  let referenceMatched: boolean | null = null;
  if (cleanParsedRef) {
    // Allow CBE suffix where URL id includes trailing 8 account digits
    referenceMatched =
      cleanParsedRef === cleanExpectedRef ||
      cleanExpectedRef.startsWith(cleanParsedRef) ||
      cleanParsedRef.startsWith(cleanExpectedRef);
    if (!referenceMatched) {
      mismatchReasons.push(
        `Receipt reference (${cleanParsedRef}) does not match submitted reference (${cleanExpectedRef}).`
      );
    }
  }

  let amountMatched: boolean | null = null;
  if (typeof input.parsed.amountEtb === 'number' && Number.isFinite(input.parsed.amountEtb)) {
    amountMatched = input.parsed.amountEtb + 0.01 >= input.expectedAmountEtb;
    if (!amountMatched) {
      mismatchReasons.push(
        `Receipt amount (${input.parsed.amountEtb.toLocaleString()} ETB) is below expected order total (${input.expectedAmountEtb.toLocaleString()} ETB).`
      );
    }
  }

  let receiverMatched: boolean | null = null;
  if (input.parsed.receiver) {
    const acctMatch = accountSuffixMatches(input.expectedReceiverAccount, input.parsed.receiver);
    const nameMatch = input.expectedReceiverName
      ? namesReasonablyMatch(input.expectedReceiverName, input.parsed.receiver)
      : false;
    if (acctMatch === true || nameMatch) {
      receiverMatched = true;
    } else if (acctMatch === false || input.expectedReceiverName) {
      receiverMatched = false;
      mismatchReasons.push('Receipt receiver account/name does not match the seller on this order.');
    }
  }

  let senderNameMatched: boolean | null = null;
  if (input.parsed.senderName && input.expectedSenderName) {
    senderNameMatched = namesReasonablyMatch(input.expectedSenderName, input.parsed.senderName);
    if (!senderNameMatched) {
      mismatchReasons.push(
        `Receipt sender name (${input.parsed.senderName}) does not match the buyer's registered account name (${input.expectedSenderName}).`
      );
    }
  }

  let timestampAfterOrder: boolean | null = null;
  if (input.parsed.timestampIso) {
    const receiptMs = Date.parse(input.parsed.timestampIso);
    const orderMs = Date.parse(input.orderCreatedAtIso);
    if (Number.isFinite(receiptMs) && Number.isFinite(orderMs)) {
      timestampAfterOrder = receiptMs + CLOCK_SKEW_GRACE_MS >= orderMs;
      if (!timestampAfterOrder) {
        mismatchReasons.push('Receipt timestamp is BEFORE this order was created (possible old-receipt replay).');
      }
    }
  }

  const hasCoreData = Boolean(
    referenceMatched !== null || amountMatched !== null || input.parsed.receiver || input.parsed.senderName
  );
  if (!hasCoreData) {
    return {
      status: 'UNREACHABLE',
      source: input.source,
      checkedAt,
      officialUrl: input.officialUrl,
      checks: {
        domainAllowlisted: true,
        referenceMatched: null,
        amountMatched: null,
        receiverMatched: null,
        senderNameMatched: null,
        timestampAfterOrder: null,
      },
      summary: 'Bank portal responded, but the receipt page could not be parsed automatically. Check the official link manually.',
      mismatchReasons: [],
    };
  }

  if (mismatchReasons.length > 0) {
    return {
      status: 'MISMATCH',
      source: input.source,
      checkedAt,
      officialUrl: input.officialUrl,
      parsedReference: input.parsed.reference,
      parsedAmountEtb: input.parsed.amountEtb,
      parsedReceiver: input.parsed.receiver,
      parsedSenderName: input.parsed.senderName,
      parsedTimestamp: input.parsed.timestampIso,
      checks: {
        domainAllowlisted: true,
        referenceMatched,
        amountMatched,
        receiverMatched,
        senderNameMatched,
        timestampAfterOrder,
      },
      summary: `Official receipt check flagged ${mismatchReasons.length} mismatch(es). Do NOT release until verified manually.`,
      mismatchReasons,
    };
  }

  const allCoreVerified = amountMatched === true && (receiverMatched !== false) && (senderNameMatched !== false) && (timestampAfterOrder !== false);
  return {
    status: allCoreVerified ? 'VERIFIED' : 'UNREACHABLE',
    source: input.source,
    checkedAt,
    officialUrl: input.officialUrl,
    parsedReference: input.parsed.reference,
    parsedAmountEtb: input.parsed.amountEtb,
    parsedReceiver: input.parsed.receiver,
    parsedSenderName: input.parsed.senderName,
    parsedTimestamp: input.parsed.timestampIso,
    checks: {
      domainAllowlisted: true,
      referenceMatched,
      amountMatched,
      receiverMatched,
      senderNameMatched,
      timestampAfterOrder,
    },
    summary: allCoreVerified
      ? 'Official bank receipt verified directly from the bank portal. Seller must still confirm funds in their own bank app before releasing.'
      : 'Partial receipt details found — open the official link and confirm in your bank app before releasing.',
    mismatchReasons: [],
  };
}

/**
 * Fetches the official Telebirr HTML page or CBE PDF receipt directly from the bank portal
 * and verifies all 5 fields against the escrow order.
 * Gracefully returns UNREACHABLE on network errors/timeouts/CAPTCHAs and MANUAL_REQUIRED for
 * banks without a public receipt lookup portal.
 */
export async function verifyOfficialReceiptForEscrow(input: {
  rail: PaymentRail;
  reference: string;
  rawReceiptUrl?: string;
  expectedAmountEtb: number;
  expectedReceiverAccount?: string;
  expectedReceiverName?: string;
  expectedSenderName?: string;
  orderCreatedAtIso: string;
}): Promise<ReceiptVerificationResult> {
  const checkedAt = new Date().toISOString();

  if (!input.rawReceiptUrl) {
    return {
      status: 'MANUAL_REQUIRED',
      source: 'MANUAL_FALLBACK',
      checkedAt,
      checks: {
        domainAllowlisted: true,
        referenceMatched: null,
        amountMatched: null,
        receiverMatched: null,
        senderNameMatched: null,
        timestampAfterOrder: null,
      },
      summary:
        input.rail === 'TELEBIRR' || input.rail === 'CBE_TRANSFER'
          ? 'Receipt URL could not be built for this reference. Verify manually in the bank app.'
          : 'This bank does not expose a public online receipt portal. Seller must confirm directly in their bank app.',
      mismatchReasons: [],
    };
  }

  const urlCheck = validateOfficialReceiptUrl(input.rawReceiptUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl || !urlCheck.portal) {
    return {
      status: 'BLOCKED_DOMAIN',
      source: 'DOMAIN_GUARD',
      checkedAt,
      checks: {
        domainAllowlisted: false,
        referenceMatched: false,
        amountMatched: null,
        receiverMatched: null,
        senderNameMatched: null,
        timestampAfterOrder: null,
      },
      summary: urlCheck.blockedReason || 'Blocked unofficial or lookalike receipt link.',
      mismatchReasons: [urlCheck.blockedReason || 'Unofficial receipt domain blocked.'],
    };
  }

  const fetched = await fetchAllowlistedReceiptBytes(urlCheck.normalizedUrl);
  if (!fetched.ok) {
    return {
      status: 'UNREACHABLE',
      source: urlCheck.portal,
      checkedAt,
      officialUrl: urlCheck.normalizedUrl,
      checks: {
        domainAllowlisted: true,
        referenceMatched: null,
        amountMatched: null,
        receiverMatched: null,
        senderNameMatched: null,
        timestampAfterOrder: null,
      },
      summary: `${fetched.reason} Flagged for seller bank-app confirmation or manual Admin review.`,
      mismatchReasons: [],
    };
  }

  const isPdf =
    urlCheck.portal === 'CBE_PDF' ||
    fetched.contentType.includes('pdf') ||
    fetched.buffer.subarray(0, 5).toString('latin1') === '%PDF-';

  const extractedText = isPdf
    ? extractPdfTextPureNode(fetched.buffer)
    : extractHtmlText(fetched.buffer.toString('utf8'));

  const parsed =
    urlCheck.portal === 'CBE_PDF'
      ? parseCbeReceiptText(extractedText)
      : parseTelebirrReceiptText(extractedText);

  return evaluateParsedReceiptAgainstEscrow({
    source: urlCheck.portal,
    officialUrl: fetched.finalUrl,
    parsed,
    expectedReference: urlCheck.referenceFromUrl || input.reference,
    expectedAmountEtb: input.expectedAmountEtb,
    expectedReceiverAccount: input.expectedReceiverAccount,
    expectedReceiverName: input.expectedReceiverName,
    expectedSenderName: input.expectedSenderName,
    orderCreatedAtIso: input.orderCreatedAtIso,
  });
}
