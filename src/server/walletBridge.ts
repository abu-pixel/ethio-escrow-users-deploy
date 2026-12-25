import crypto from 'crypto';
import type { Request } from 'express';
import { resolvePersistentSecret } from './runtimeSecrets.ts';

const WALLET_LINK_SECRET = resolvePersistentSecret({
  envKeys: ['ETHIO_ESCROW_JWT_SECRET'],
  domain: 'wallet-link-ticket',
  minLength: 32,
});

const WALLET_LINK_TTL_SECONDS = 15 * 60; // 15 minutes
const usedNonces = new Map<string, number>();

export interface WalletLinkTicketPayload {
  userId: string;
  nonce: string;
  exp: number;
}

function b64uEncode(value: string | Buffer): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function b64uDecode(value: string): string {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

export function createWalletLinkTicket(userId: string): {
  ticket: string;
  payload: WalletLinkTicketPayload;
  expiresInSeconds: number;
} {
  const payload: WalletLinkTicketPayload = {
    userId,
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: Math.floor(Date.now() / 1000) + WALLET_LINK_TTL_SECONDS,
  };
  const body = b64uEncode(JSON.stringify(payload));
  const sig = b64uEncode(crypto.createHmac('sha256', WALLET_LINK_SECRET).update(body).digest());
  return {
    ticket: `${body}.${sig}`,
    payload,
    expiresInSeconds: WALLET_LINK_TTL_SECONDS,
  };
}

export function verifyWalletLinkTicket(ticket: string): WalletLinkTicketPayload | null {
  if (!ticket || typeof ticket !== 'string') return null;
  const parts = ticket.trim().split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expected = b64uEncode(crypto.createHmac('sha256', WALLET_LINK_SECRET).update(body).digest());
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(b64uDecode(body)) as WalletLinkTicketPayload;
    if (!parsed.userId || !parsed.nonce || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isWalletTicketUsed(nonce: string): boolean {
  const now = Math.floor(Date.now() / 1000);
  if (usedNonces.size > 2000) {
    for (const [k, exp] of usedNonces.entries()) {
      if (exp < now) usedNonces.delete(k);
    }
  }
  return usedNonces.has(nonce);
}

export function markWalletTicketUsed(nonce: string, exp: number): void {
  usedNonces.set(nonce, exp);
}

export function buildWalletLinkMessage(input: {
  userId: string;
  walletAddress: string;
  nonce: string;
}): string {
  return [
    'Ethio-Escrow Wallet Connection',
    `Account: ${input.userId}`,
    `Wallet: ${input.walletAddress}`,
    `Code: ${input.nonce}`,
  ].join('\n');
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h.endsWith('.local') ||
    /^192\.168\.\d+\.\d+$/.test(h) ||
    /^10\.\d+\.\d+\.\d+$/.test(h)
  );
}

/**
 * Resolves the real public server base URL for mobile wallet deep links so MetaMask,
 * Trust Wallet, and Coinbase Wallet NEVER try to open https://localhost (ERR_CONNECTION_REFUSED).
 */
export function resolvePublicServerOrigin(req: Request): { origin: string; isPublicHttps: boolean } {
  const envUrl = (
    process.env.PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.VITE_API_BASE_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '')
  )
    .trim()
    .replace(/\/+$/, '');

  if (envUrl) {
    try {
      const parsed = new URL(envUrl.startsWith('http') ? envUrl : `https://${envUrl}`);
      if (!isLocalHostname(parsed.hostname)) {
        return { origin: parsed.origin, isPublicHttps: parsed.protocol === 'https:' };
      }
    } catch {
      // Fall through to request host headers
    }
  }

  const rawFwdHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim()
    : '';
  const host = rawFwdHost || req.get('host') || '';
  const rawFwdProto = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0].trim()
    : '';
  const proto = rawFwdProto || (isLocalHostname(host.split(':')[0] || '') ? req.protocol || 'http' : 'https');

  if (host) {
    try {
      const parsed = new URL(`${proto}://${host}`);
      return {
        origin: parsed.origin,
        isPublicHttps: parsed.protocol === 'https:' && !isLocalHostname(parsed.hostname),
      };
    } catch {
      // Ignore malformed host
    }
  }

  return { origin: '', isPublicHttps: false };
}

export function buildWalletDeepLinks(connectUrl: string): {
  metamask: string;
  trust: string;
  coinbase: string;
} {
  const cleanHostAndPath = connectUrl.replace(/^https?:\/\//i, '');
  return {
    metamask: `https://metamask.app.link/dapp/${cleanHostAndPath}`,
    trust: `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(connectUrl)}`,
    coinbase: `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(connectUrl)}`,
  };
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Clean, zero-dependency HTML page opened inside MetaMask, Trust Wallet, Coinbase Wallet,
 * or any desktop/mobile browser. No app login password needed — authenticated strictly
 * by the 15-minute HMAC-signed ticket + EIP-191 cryptographic signature.
 */
export function renderWalletConnectHtml(options: {
  ticket: string;
  valid: boolean;
  expiredOrInvalidReason?: string;
}): string {
  const safeTicket = escapeHtmlAttr(options.ticket);
  const safeError = escapeHtmlAttr(
    options.expiredOrInvalidReason || 'This link has expired. Go back to the Ethio-Escrow app and tap Connect Wallet to get a fresh link.'
  );

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Connect Wallet — Ethio-Escrow</title>
  <link rel="icon" type="image/svg+xml" href="/users-icon.svg" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 20px;
      padding: 28px 24px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
      text-align: center;
    }
    .logo {
      width: 64px;
      height: 64px;
      margin: 0 auto 14px;
      display: block;
    }
    h1 {
      font-size: 22px;
      line-height: 1.25;
      margin: 0 0 8px;
      letter-spacing: -0.02em;
    }
    p {
      font-size: 14px;
      line-height: 1.55;
      color: #475569;
      margin: 0 0 18px;
    }
    .steps {
      text-align: left;
      background: #f1f5f9;
      border-radius: 14px;
      padding: 14px 16px;
      margin: 0 0 20px;
      font-size: 13px;
      color: #334155;
      line-height: 1.6;
    }
    .steps div { margin-bottom: 4px; }
    .steps div:last-child { margin-bottom: 0; }
    .btn {
      width: 100%;
      min-height: 52px;
      border: none;
      border-radius: 12px;
      background: #047857;
      color: #ffffff;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      padding: 12px 18px;
    }
    .btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn-secondary {
      margin-top: 10px;
      background: #ffffff;
      color: #065f46;
      border: 1px solid #a7f3d0;
    }
    .status {
      margin-top: 16px;
      padding: 12px 14px;
      border-radius: 12px;
      font-size: 13px;
      line-height: 1.5;
      display: none;
      text-align: left;
      word-break: break-word;
    }
    .status.ok {
      display: block;
      background: #ecfdf5;
      border: 1px solid #6ee7b7;
      color: #065f46;
    }
    .status.err {
      display: block;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
    }
    .status.info {
      display: block;
      background: #f0f9ff;
      border: 1px solid #bae6fd;
      color: #075985;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      font-weight: 600;
    }
    .note {
      margin-top: 18px;
      font-size: 12px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <main class="card">
    <svg class="logo" viewBox="0 0 512 512" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="wkBg" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#059669"/>
          <stop offset="100%" stop-color="#064E3B"/>
        </linearGradient>
        <linearGradient id="wkGold" x1="120" y1="120" x2="392" y2="392" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#FDE047"/>
          <stop offset="55%" stop-color="#FBBF24"/>
          <stop offset="100%" stop-color="#F59E0B"/>
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="url(#wkBg)"/>
      <g transform="translate(256 256) rotate(-45) translate(-256 -256)">
        <circle cx="174" cy="256" r="88" fill="url(#wkGold)"/>
        <rect x="234" y="226" width="184" height="60" rx="30" fill="url(#wkGold)"/>
        <rect x="312" y="266" width="34" height="66" rx="12" fill="url(#wkGold)"/>
        <rect x="364" y="266" width="34" height="50" rx="12" fill="url(#wkGold)"/>
        <circle cx="174" cy="256" r="34" fill="#057A55"/>
      </g>
    </svg>

    ${
      options.valid
        ? `
    <h1>Connect Your Wallet</h1>
    <p>Link your crypto wallet safely to your <strong>Ethio-Escrow</strong> account. This only proves you own the address—it never moves money or asks for your secret words.</p>
    <div class="steps">
      <div><strong>1.</strong> Tap the green button below</div>
      <div><strong>2.</strong> Tap <strong>Connect</strong> and <strong>Sign</strong> inside your wallet</div>
      <div><strong>3.</strong> Switch back to Ethio-Escrow — it updates automatically!</div>
    </div>
    <button id="connectBtn" class="btn" type="button">Connect My Wallet Now</button>
    <div id="statusBox" class="status"></div>
    <p class="note">No gas fee · No password needed · Safe one-time link</p>
    <script>
      (function () {
        var ticket = "${safeTicket}";
        var btn = document.getElementById('connectBtn');
        var box = document.getElementById('statusBox');
        var discovered = [];

        window.addEventListener('eip6963:announceProvider', function (ev) {
          if (ev && ev.detail && ev.detail.provider) {
            discovered.push(ev.detail.provider);
          }
        });
        window.dispatchEvent(new Event('eip6963:requestProvider'));

        function escHtml(s) {
          return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        }

        function setStatus(kind, html) {
          box.className = 'status ' + kind;
          box.innerHTML = html;
        }

        function getProvider() {
          return discovered[0] || window.ethereum || null;
        }

        function toHexMessage(text) {
          var bytes = new TextEncoder().encode(text);
          var hex = '0x';
          for (var i = 0; i < bytes.length; i++) {
            hex += bytes[i].toString(16).padStart(2, '0');
          }
          return hex;
        }

        function waitForProvider(timeoutMs) {
          return new Promise(function (resolve) {
            var existing = getProvider();
            if (existing) { resolve(existing); return; }
            var started = Date.now();
            var timer = setInterval(function () {
              var found = getProvider();
              if (found || Date.now() - started >= timeoutMs) {
                clearInterval(timer);
                resolve(found || null);
              }
            }, 120);
          });
        }

        async function signText(provider, message, walletAddress) {
          try {
            return await provider.request({
              method: 'personal_sign',
              params: [toHexMessage(message), walletAddress]
            });
          } catch (firstErr) {
            if (firstErr && firstErr.code === 4001) throw firstErr;
            return await provider.request({
              method: 'personal_sign',
              params: [message, walletAddress]
            });
          }
        }

        async function runConnect() {
          btn.disabled = true;
          btn.textContent = 'Opening your wallet...';
          setStatus('info', 'Waiting for your wallet confirmation...');

          try {
            var provider = await waitForProvider(2000);
            if (!provider) {
              setStatus('err', 'No wallet was found in this browser. Open this same link inside <strong>MetaMask</strong>, <strong>Trust Wallet</strong>, or <strong>Coinbase Wallet</strong> browser, then tap the button again.');
              btn.disabled = false;
              btn.textContent = 'Try Again';
              return;
            }

            var accounts = await provider.request({ method: 'eth_requestAccounts' });
            if (!accounts || !accounts[0]) {
              throw new Error('Wallet connection was cancelled.');
            }
            var walletAddress = String(accounts[0]);
            if (!/^0x[a-fA-F0-9]{40}$/.test(walletAddress) || /^0x0{39}[0-9a-fA-F]$/.test(walletAddress)) {
              throw new Error('Your wallet returned an invalid address. Switch to your main account and try again.');
            }

            setStatus('info', 'Wallet found: <span class="mono">' + escHtml(walletAddress) + '</span><br/>Now tap <strong>Sign</strong> in your wallet to confirm it belongs to you.');

            var prepRes = await fetch('/api/auth/wallet-link/challenge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ticket: ticket, walletAddress: walletAddress })
            });
            var prepData = await prepRes.json();
            if (!prepRes.ok) {
              throw new Error(prepData.error || 'Could not start verification.');
            }

            var signature = await signText(provider, prepData.message, walletAddress);

            btn.textContent = 'Saving to your account...';
            var doneRes = await fetch('/api/auth/wallet-link/complete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ticket: ticket,
                walletAddress: walletAddress,
                signature: signature
              })
            });
            var doneData = await doneRes.json();
            if (!doneRes.ok) {
              throw new Error(doneData.error || 'Could not save wallet verification.');
            }

            btn.textContent = 'Wallet Connected!';
            setStatus('ok', '<strong>Success! Your wallet is now connected &amp; verified.</strong><br/>Address: <span class="mono">' + escHtml(doneData.walletAddress) + '</span><br/><br/>You can now go straight back to the <strong>Ethio-Escrow app</strong> — it updates automatically!');
          } catch (err) {
            var msg = (err && err.message) ? err.message : 'Something went wrong. Please try again.';
            setStatus('err', escHtml(msg));
            btn.disabled = false;
            btn.textContent = 'Connect My Wallet Now';
          }
        }

        btn.addEventListener('click', runConnect);

        waitForProvider(2000).then(function (found) {
          if (found) {
            setStatus('info', 'Wallet app detected! Tap <strong>Connect My Wallet Now</strong> to link it in 2 seconds.');
          }
        });
      })();
    </script>
    `
        : `
    <h1>Link Expired</h1>
    <p>${safeError}</p>
    <div class="steps">
      <div><strong>1.</strong> Return to the <strong>Ethio-Escrow</strong> app</div>
      <div><strong>2.</strong> Open <strong>My Account &amp; Wallet</strong></div>
      <div><strong>3.</strong> Tap <strong>Connect With MetaMask / Trust / Coinbase</strong> again</div>
    </div>
    `
    }
  </main>
</body>
</html>`;
}
