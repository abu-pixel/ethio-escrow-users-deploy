const DB_NAME = 'ethio-escrow-device-id';
const STORE_NAME = 'identity';
const KEY_NAME = 'hardware_device_id';

let cachedDeviceId: string | null = null;
let pendingPromise: Promise<string> | null = null;
let cachedDnaHash: string | null = null;
let pendingDnaPromise: Promise<string> | null = null;

function generateRandomDeviceId(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const ua = typeof navigator !== 'undefined' ? navigator.platform || 'web' : 'web';
  return `dev_${ua.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}_${hex}`;
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Lightweight deterministic fallback hash if subtle crypto is unavailable
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function getWebGlRenderer(): string {
  try {
    if (typeof document === 'undefined') return 'no-gl';
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl || !('getExtension' in gl)) return 'no-gl';
    const webgl = gl as WebGLRenderingContext;
    const ext = webgl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      return `${webgl.getParameter(ext.UNMASKED_VENDOR_WEBGL)}|${webgl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}`;
    }
    return String(webgl.getParameter(webgl.RENDERER) || 'gl');
  } catch {
    return 'no-gl';
  }
}

function getCanvasSignature(): string {
  try {
    if (typeof document === 'undefined') return 'no-canvas';
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-canvas';
    ctx.textBaseline = 'top';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(4, 4, 60, 20);
    ctx.fillStyle = '#0f172a';
    ctx.fillText('EE-1PERSON-LOCK-v1', 8, 10);
    return canvas.toDataURL().slice(-64);
  } catch {
    return 'no-canvas';
  }
}

/**
 * Generates a persistent Device DNA hash from stable hardware/display/graphics signals.
 * Helps block multi-account farming even if someone clears app storage or switches emails.
 */
export async function getDeviceDnaHash(): Promise<string> {
  if (cachedDnaHash) return cachedDnaHash;
  if (pendingDnaPromise) return pendingDnaPromise;

  pendingDnaPromise = (async () => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
      cachedDnaHash = '';
      return '';
    }
    try {
      const tz = (() => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
        } catch {
          return 'unknown';
        }
      })();
      const navAny = navigator as Navigator & { deviceMemory?: number };
      const signals = [
        navigator.platform || 'p',
        String(navigator.hardwareConcurrency || 0),
        String(navAny.deviceMemory || 0),
        String(navigator.maxTouchPoints || 0),
        `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}`,
        String(window.devicePixelRatio || 1),
        tz,
        (navigator.languages || [navigator.language || 'en']).join(','),
        getWebGlRenderer(),
        getCanvasSignature(),
      ].join('||');
      cachedDnaHash = `dna_${await sha256Hex(signals)}`;
      return cachedDnaHash;
    } catch {
      cachedDnaHash = '';
      pendingDnaPromise = null;
      return '';
    }
  })();

  return pendingDnaPromise;
}

export async function getDeviceFingerprint(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  if (pendingPromise) return pendingPromise;

  pendingPromise = new Promise<string>((resolve) => {
    let settled = false;
    const finish = (id: string) => {
      if (settled) return;
      settled = true;
      cachedDeviceId = id;
      resolve(id);
    };

    if (typeof indexedDB === 'undefined') {
      finish(generateRandomDeviceId());
      return;
    }

    // Never let a stuck IndexedDB on restricted WebViews freeze the app
    const fallbackTimer = setTimeout(() => {
      finish(generateRandomDeviceId());
    }, 1500);

    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get(KEY_NAME);
          getReq.onsuccess = () => {
            clearTimeout(fallbackTimer);
            if (typeof getReq.result === 'string' && getReq.result.length >= 16) {
              finish(getReq.result);
            } else {
              const fresh = generateRandomDeviceId();
              try {
                store.put(fresh, KEY_NAME);
              } catch {
                // ignore storage write errors
              }
              finish(fresh);
            }
          };
          getReq.onerror = () => {
            clearTimeout(fallbackTimer);
            finish(generateRandomDeviceId());
          };
        } catch {
          clearTimeout(fallbackTimer);
          finish(generateRandomDeviceId());
        }
      };
      req.onerror = () => {
        clearTimeout(fallbackTimer);
        finish(generateRandomDeviceId());
      };
      req.onblocked = () => {
        clearTimeout(fallbackTimer);
        finish(generateRandomDeviceId());
      };
    } catch {
      clearTimeout(fallbackTimer);
      finish(generateRandomDeviceId());
    }
  });

  return pendingPromise;
}
