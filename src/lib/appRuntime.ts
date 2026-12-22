export type ClientRuntimeMode =
  | 'native-mobile'
  | 'desktop-app'
  | 'installed-pwa'
  | 'web-browser';

export function detectClientRuntime(): ClientRuntimeMode {
  if (typeof window === 'undefined') {
    return 'desktop-app';
  }

  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    cordova?: unknown;
    __TAURI__?: unknown;
    __TAURI_INTERNALS__?: unknown;
    electronAPI?: unknown;
    process?: { versions?: { electron?: string } };
  };

  if (
    w.Capacitor?.isNativePlatform?.() ||
    Boolean(w.cordova) ||
    (typeof document !== 'undefined' && document.referrer.startsWith('android-app://'))
  ) {
    return 'native-mobile';
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (
    Boolean(w.__TAURI__) ||
    Boolean(w.__TAURI_INTERNALS__) ||
    Boolean(w.electronAPI) ||
    Boolean(w.process?.versions?.electron) ||
    /\bElectron\b/i.test(ua)
  ) {
    return 'desktop-app';
  }

  const isStandaloneDisplay =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
    window.matchMedia?.('(display-mode: window-controls-overlay)')?.matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  if (isStandaloneDisplay) {
    return /android|iphone|ipad|ipod|mobile/i.test(ua) ? 'installed-pwa' : 'desktop-app';
  }

  return 'web-browser';
}

export function isInstalledAppRuntime(mode: ClientRuntimeMode = detectClientRuntime()): boolean {
  return mode !== 'web-browser';
}

export function getApiBaseUrl(): string {
  try {
    const envBase = (import.meta as unknown as { env?: { VITE_API_BASE_URL?: string } }).env
      ?.VITE_API_BASE_URL;
    if (envBase && typeof envBase === 'string') {
      return envBase.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore when import.meta.env is absent
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (!base || !path.startsWith('/')) return path;
  return `${base}${path}`;
}
