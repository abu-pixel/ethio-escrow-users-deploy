import 'dotenv/config';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import { createExpressApp } from './src/server/app.ts';

async function startUsersServer() {
  const app = createExpressApp({ disableAdminPortal: true });
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(['/admin', '/admin.html', '/admin/*', '/admin-manifest.webmanifest', '/admin-sw.js'], (_req, res) => {
    return res.status(404).send('Not found');
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: 'custom',
    });

    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      try {
        const indexHtmlPath = path.resolve(process.cwd(), 'index.html');
        const raw = await fs.promises.readFile(indexHtmlPath, 'utf8');
        const html = await vite.transformIndexHtml(req.originalUrl, raw);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const distIndex = path.join(distDir, 'index.html');

    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(distIndex)) {
        return res
          .status(503)
          .send('Production build missing. Run "npm run build" first (or use "npm run dev").');
      }
      return res.sendFile(distIndex);
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Ethio-Escrow Users App listening on http://localhost:${PORT}`);
    const nets = os.networkInterfaces();
    for (const addrs of Object.values(nets)) {
      for (const addr of addrs || []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          console.log(`  Phone Wi-Fi URL : http://${addr.address}:${PORT}`);
        }
      }
    }
    console.log(`  Android USB App : adb reverse tcp:${PORT} tcp:${PORT} -> open http://localhost:${PORT}`);
  });
}

startUsersServer().catch((err) => {
  console.error('Failed to start Ethio-Escrow Users server:', err);
  process.exit(1);
});
