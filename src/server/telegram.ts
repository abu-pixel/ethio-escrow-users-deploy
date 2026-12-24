import crypto from 'crypto';

export interface TelegramBotConfig {
  token: string;
  botUsername: string;
  webhookSecret: string;
}

export function getTelegramBotConfig(): TelegramBotConfig {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const botUsername = (process.env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@+/, '');
  const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  return { token, botUsername, webhookSecret };
}

export function isTelegramConfigured(): boolean {
  const { token, botUsername } = getTelegramBotConfig();
  return Boolean(token && botUsername);
}

/**
 * Constant-time check against Telegram's X-Telegram-Bot-Api-Secret-Token header.
 * Fails closed whenever TELEGRAM_WEBHOOK_SECRET is unset or does not match.
 */
export function verifyTelegramWebhookSecret(headerValue?: string): boolean {
  const { webhookSecret } = getTelegramBotConfig();
  if (!webhookSecret || webhookSecret.length < 16) return false;
  const candidate = (headerValue || '').trim();
  if (!candidate) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(webhookSecret).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generates a URL-safe one-time Telegram /start link token (max 64 chars allowed by Telegram).
 */
export function generateTelegramLinkToken(): string {
  return 'tg_' + crypto.randomBytes(24).toString('base64url');
}

/**
 * Generates a CSPRNG 6-digit numeric OTP code for password recovery.
 */
export function generateTelegramOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export async function sendTelegramMessage(
  chatId: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const { token } = getTelegramBotConfig();
  if (!token) {
    return { ok: false, error: 'Telegram bot token is not configured.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.description || `Telegram API returned HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error && err.name === 'AbortError' ? 'Telegram timed out.' : 'Could not reach Telegram.',
    };
  } finally {
    clearTimeout(timer);
  }
}
