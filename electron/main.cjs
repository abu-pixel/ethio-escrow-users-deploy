const path = require('path');
const { app, BrowserWindow } = require('electron');

const APP_TARGET = process.env.ETHIO_ESCROW_DESKTOP_APP === 'admin' ? 'admin' : 'users';
const SERVER_URL =
  process.env.ETHIO_ESCROW_APP_URL ||
  (APP_TARGET === 'admin' ? 'http://localhost:3001' : 'http://localhost:3000');

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 380,
    minHeight: 620,
    title: APP_TARGET === 'admin' ? 'EE Command (Admin)' : 'Ethio-Escrow',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Identify explicitly as Electron desktop-app runtime
  const baseUa = win.webContents.getUserAgent();
  if (!/\bElectron\b/i.test(baseUa)) {
    win.webContents.setUserAgent(`${baseUa} Electron EthioEscrowDesktop/1.0`);
  }

  const distHtml =
    APP_TARGET === 'admin'
      ? path.resolve(__dirname, '..', 'dist-admin', 'admin.html')
      : path.resolve(__dirname, '..', 'dist', 'index.html');

  // Block unexpected popup windows inside the desktop app shell
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Show a calm retry screen instead of a blank page if the local server isn't running yet
  win.webContents.on('did-fail-load', (_event, errorCode) => {
    if (errorCode === -3) return; // Ignore benign aborted navigations
    const retryTarget = SERVER_URL.replace(/"/g, '&quot;');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Ethio-Escrow</title></head>
      <body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
        <div style="max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center;">
          <h1 style="font-size:20px;margin:0 0 8px;">Can&apos;t reach the app right now</h1>
          <p style="font-size:13px;line-height:1.5;color:#475569;margin:0 0 18px;">Check that your internet or local app server is running, then tap Try Again.</p>
          <a href="${retryTarget}" style="display:inline-block;background:#047857;color:#fff;text-decoration:none;padding:10px 20px;border-radius:10px;font-size:13px;font-weight:600;">Try Again</a>
        </div>
      </body></html>`;
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  });

  if (process.env.ETHIO_ESCROW_LOAD_DIST === 'true') {
    win.loadFile(distHtml);
  } else {
    win.loadURL(SERVER_URL);
  }
}

app.whenReady().then(() => {
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
