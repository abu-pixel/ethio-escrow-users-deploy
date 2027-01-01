import express from 'express';
import helmet from 'helmet';
import { buildPcExtensionZip } from './extensionZip.ts';
import { apiRouter } from './routes.ts';
import { globalApiLimiter, securityFirewallMiddleware } from './security.ts';
import { syncStateFromRemoteIfStale, syncStoreFromDisk } from './store.ts';
import {
  isWalletTicketUsed,
  renderWalletConnectHtml,
  resolvePublicServerOrigin,
  verifyWalletLinkTicket,
} from './walletBridge.ts';

export interface ExpressAppOptions {
  adminOnly?: boolean;
  disableAdminPortal?: boolean;
  isProduction?: boolean;
}

export function createExpressApp(options: ExpressAppOptions = {}) {
  const app = express();
  const disableAdminPortal =
    Boolean(options.disableAdminPortal) || process.env.DISABLE_PUBLIC_ADMIN_PORTAL === 'true';

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  // Enable WebAuthn Face ID / Touch ID / Fingerprint credentials across iframe & standalone origins
  app.use((_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'publickey-credentials-get=(self), publickey-credentials-create=(self)'
    );
    next();
  });

  // Allow downloaded Mobile (Capacitor/Ionic/TWA) & Desktop (Electron/Tauri) apps to reach API routes cleanly
  const extraAppOrigins = new Set(
    (process.env.ALLOWED_APP_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const nativeOriginPatterns = [
    /^capacitor:\/\/localhost$/i,
    /^ionic:\/\/localhost$/i,
    /^app:\/\/localhost$/i,
    /^https?:\/\/localhost(:\d+)?$/i,
    /^https?:\/\/127\.0\.0\.1(:\d+)?$/i,
  ];
  app.use('/api', (req, res, next) => {
    const origin = req.header('origin') || '';
    if (
      origin &&
      (extraAppOrigins.has(origin) || nativeOriginPatterns.some((re) => re.test(origin)))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Device-Fingerprint, X-Device-Dna, X-App-Runtime, Idempotency-Key'
      );
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }
    next();
  });

  // Strict no-cache & noindex headers on Admin Portal & Admin APIs
  app.use(['/admin', '/api/admin'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  if (options.adminOnly) {
    app.use((req, res, next) => {
      const p = req.path.toLowerCase();
      const isStaticPwaAsset =
        p === '/admin-manifest.webmanifest' ||
        p === '/sw.js' ||
        p === '/dev-sw.js' ||
        p === '/admin-sw.js' ||
        p.startsWith('/workbox-') ||
        p.startsWith('/assets/') ||
        /\.(png|svg|ico|woff2?|css|js)$/.test(p);

      if (isStaticPwaAsset) {
        res.setHeader('Cache-Control', 'no-cache');
      } else {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      }
      res.setHeader('Pragma', isStaticPwaAsset ? '' : 'no-cache');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (isStaticPwaAsset) {
        res.removeHeader('Pragma');
      }
      next();
    });

    // Standalone Admin PWA manifest scoped cleanly to root "/"
    app.get('/admin-manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      return res.json({
        id: '/?app=ee-admin',
        name: 'Ethio-Escrow Operator Command',
        short_name: 'EE Command',
        description: 'Standalone Operator Command & Live Monitoring Console for Ethio-Escrow.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        prefer_related_applications: false,
        background_color: '#020617',
        theme_color: '#022c22',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
    });
    app.get('/api/download/pc-extension', (req, res) => {
      try {
        const resolved = resolvePublicServerOrigin(req);
        const origin = resolved.origin || `${req.protocol}://${req.get('host') || ''}`;
        const zipBuffer = buildPcExtensionZip(origin);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="ethio-escrow-pc-extension.zip"');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Length', String(zipBuffer.length));
        return res.status(200).send(zipBuffer);
      } catch {
        return res.status(404).json({ error: 'PC browser extension package is not available right now.' });
      }
    });
  }

  app.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Google Play Store Trusted Web Activity (TWA) Digital Asset Links verification
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const candidatePkg = process.env.ANDROID_TWA_PACKAGE_NAME?.trim() || '';
    const packageName = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(candidatePkg)
      ? candidatePkg
      : 'et.ethioescrow.twa';

    const rawFingerprints =
      process.env.ANDROID_TWA_SHA256_FINGERPRINT?.trim() || '';
    const sha256CertFingerprints = rawFingerprints
      ? rawFingerprints
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((fp) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fp))
      : [];

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: sha256CertFingerprints,
        },
      },
    ]);
  });

  if (disableAdminPortal && !options.adminOnly) {
    app.use('/api/admin', (_req, res) => {
      return res.status(404).json({ error: 'API endpoint not found.' });
    });
  }

  if (options.adminOnly) {
    app.use('/api', (req, res, next) => {
      if (req.path !== '/health' && !req.path.startsWith('/admin')) {
        return res.status(404).json({ error: 'Standalone Admin server only exposes Admin APIs.' });
      }
      next();
    });
  }

  const INSTALLED_APP_RUNTIMES = new Set(['installed-pwa', 'native-mobile', 'desktop-app']);

  // Browser-accessible wallet connection page (opened inside MetaMask / Trust Wallet / Coinbase Wallet / Chrome)
  if (!options.adminOnly) {
    app.get('/connect-wallet', (req, res) => {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
      const payload = verifyWalletLinkTicket(ticket);
      const alreadyUsed = Boolean(payload && isWalletTicketUsed(payload.nonce));
      const isValid = Boolean(payload && !alreadyUsed);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.status(isValid ? 200 : 400).send(
        renderWalletConnectHtml({
          ticket,
          valid: isValid,
          expiredOrInvalidReason: alreadyUsed
            ? 'This one-time wallet link was already used. Go back to the Ethio-Escrow app to get a fresh link if you need to change wallets.'
            : undefined,
        })
      );
    });
  }

  app.use(
    '/api',
    async (req, res, next) => {
      syncStoreFromDisk();
      await syncStateFromRemoteIfStale(req.method !== 'GET' && req.method !== 'HEAD');

      if (
        req.path === '/health' ||
        req.path === '/webhooks/etb-sms' ||
        req.path === '/webhooks/telegram' ||
        req.path === '/auth/wallet-link/challenge' ||
        req.path === '/auth/wallet-link/complete'
      ) {
        return next();
      }

      const runtime = (req.header('x-app-runtime') || '').trim().toLowerCase();
      if (!INSTALLED_APP_RUNTIMES.has(runtime)) {
        return res.status(403).json({
          error:
            'No web version exists. Download and open the Ethio-Escrow app on your phone or laptop to use this service.',
          appInstallRequired: true,
        });
      }

      next();
    },
    securityFirewallMiddleware,
    globalApiLimiter,
    apiRouter
  );

  // Global JSON error handler: guarantees clean plain-English JSON on malformed input or unexpected errors
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        return next(err);
      }
      if (err?.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'The request format was invalid. Please try again.' });
      }
      if (err?.type === 'entity.too.large') {
        return res.status(413).json({ error: 'That message or upload is too large. Please make it shorter.' });
      }
      if (err?.message === 'STATE_CONFLICT') {
        return res.status(409).json({
          error: 'Another update just finished at the same moment. Please refresh and try again—your balance and trades are safe.',
        });
      }
      if (err?.message === 'DATABASE_WRITE_FAILED') {
        return res.status(503).json({
          error: 'Database is temporarily busy. Nothing was charged or changed—please try again in a few seconds.',
        });
      }
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({
        error:
          status < 500 && err?.message
            ? err.message
            : 'Something went wrong on our side. Your balance and trades are safe—please try again.',
      });
    }
  );

  return app;
}
