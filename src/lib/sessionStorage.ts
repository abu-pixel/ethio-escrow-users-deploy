import type { UserProfile } from '../types/escrow.ts';

const USER_SESSION_KEY = 'ethio-escrow-session-v1';
const IDB_NAME = 'ethio_escrow_auth';
const IDB_STORE = 'session';
const IDB_KEY = 'current';

export interface PersistedSession {
  token: string | null;
  user: UserProfile | null;
}

function isValidSessionPayload(raw: unknown): raw is { token: string; user: UserProfile } {
  if (!raw || typeof raw !== 'object') return false;
  const parsed = raw as { token?: unknown; user?: unknown };
  return (
    typeof parsed.token === 'string' &&
    parsed.token.length > 20 &&
    Boolean(parsed.user) &&
    typeof parsed.user === 'object' &&
    'id' in (parsed.user as Record<string, unknown>)
  );
}

function openSessionDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbSession(): Promise<{ token: string; user: UserProfile } | null> {
  const db = await openSessionDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        db.close();
        resolve(isValidSessionPayload(req.result) ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeIdbSession(payload: { token: string; user: UserProfile } | null): Promise<void> {
  const db = await openSessionDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (!payload) {
        store.delete(IDB_KEY);
      } else {
        store.put(payload, IDB_KEY);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Ask Android/Chrome WebView to protect this app's storage from automatic low-space eviction.
 */
export function requestPersistentAppStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => undefined);
    }
  } catch {
    // Ignore on runtimes without StorageManager
  }
}

/**
 * Synchronous read from localStorage for instant zero-flash app boot.
 */
export function readPersistedSessionSync(): PersistedSession {
  try {
    const raw = localStorage.getItem(USER_SESSION_KEY);
    if (!raw) return { token: null, user: null };
    const parsed = JSON.parse(raw);
    if (isValidSessionPayload(parsed)) {
      return { token: parsed.token, user: parsed.user };
    }
    return { token: null, user: null };
  } catch {
    return { token: null, user: null };
  }
}

/**
 * Async fallback recovery from IndexedDB if Android WebView cleared localStorage.
 * Also re-mirrors the recovered session back into localStorage.
 */
export async function restoreSessionFromBackup(): Promise<PersistedSession> {
  const fromLocal = readPersistedSessionSync();
  if (fromLocal.token && fromLocal.user) {
    // Keep IndexedDB mirror fresh
    void writeIdbSession({ token: fromLocal.token, user: fromLocal.user });
    return fromLocal;
  }
  const fromIdb = await readIdbSession();
  if (fromIdb) {
    try {
      localStorage.setItem(USER_SESSION_KEY, JSON.stringify(fromIdb));
    } catch {
      // Ignore quota errors
    }
    return fromIdb;
  }
  return { token: null, user: null };
}

/**
 * Write or clear the session across BOTH localStorage and IndexedDB simultaneously.
 */
export function writePersistedSession(token: string | null, user: UserProfile | null): void {
  try {
    if (!token || !user) {
      localStorage.removeItem(USER_SESSION_KEY);
    } else {
      localStorage.setItem(USER_SESSION_KEY, JSON.stringify({ token, user }));
    }
  } catch {
    // Ignore quota errors cleanly
  }
  void writeIdbSession(token && user ? { token, user } : null);
}
