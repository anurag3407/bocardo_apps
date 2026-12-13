import type { Session } from '@supabase/supabase-js';
import Storage from 'expo-sqlite/kv-store';
import {
  defaultAuthStorageKey,
  isPrimaryAuthStorageKey,
  isValidStoredSession,
} from '../auth/auth-policy';
import { env } from '../config/env';

// Initialize SQLite synchronously once before any async read/write so sync stores
// (preferences/consent/telemetry) and async stores (auth/cart) share an already-migrated DB.
try {
  Storage.getLengthSync();
} catch {
  // Ignore outside native environments; async operations open on demand.
}

/** Persistent key-value storage (SQLite-backed; survives restarts and app updates). */
export const kv = Storage;

/** JSON helpers for Zustand persistence. */
export const jsonStorage = {
  getItem: (name: string) => Storage.getItem(name),
  setItem: (name: string, value: string) => Storage.setItem(name, value),
  removeItem: (name: string) => Storage.removeItem(name),
};

let activeAuthKey = defaultAuthStorageKey(env.supabaseUrl);
const chains = new Map<string, Promise<unknown>>();
const fallbackCache = new Map<string, string>();

function trackAuthKey(key: string) {
  if (isPrimaryAuthStorageKey(key)) {
    activeAuthKey = key;
  }
}

function enqueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, settled);
  void settled.finally(() => {
    if (chains.get(key) === settled) chains.delete(key);
  });
  return next;
}

/**
 * Serialized, fault-tolerant Supabase Auth storage over SQLite.
 * Preserves the default storage key so app updates never orphan existing sessions,
 * and falls back to synchronous SQLite writes so rotated refresh tokens are never dropped.
 */
export const authStorage = {
  getItem(key: string): Promise<string | null> {
    trackAuthKey(key);
    return enqueue(key, async () => {
      try {
        const value = await Storage.getItem(key);
        if (value !== null) fallbackCache.set(key, value);
        return value;
      } catch {
        try {
          const syncValue = Storage.getItemSync(key);
          if (syncValue !== null) fallbackCache.set(key, syncValue);
          return syncValue;
        } catch {
          return fallbackCache.get(key) ?? null;
        }
      }
    });
  },
  setItem(key: string, value: string): Promise<void> {
    trackAuthKey(key);
    return enqueue(key, async () => {
      fallbackCache.set(key, value);
      try {
        await Storage.setItem(key, value);
      } catch {
        try {
          await Storage.setItem(key, value);
        } catch {
          try {
            Storage.setItemSync(key, value);
          } catch {
            // Keep fallbackCache populated for this session if SQLite transiently refuses writes.
          }
        }
      }
    });
  },
  removeItem(key: string): Promise<void> {
    trackAuthKey(key);
    return enqueue(key, async () => {
      fallbackCache.delete(key);
      try {
        await Storage.removeItem(key);
      } catch {
        try {
          Storage.removeItemSync(key);
        } catch {
          // Best-effort cleanup.
        }
      }
    });
  },
};

/** Reads the persisted Supabase session directly from local storage without triggering network refresh. */
export async function readPersistedSession(): Promise<Session | null> {
  const raw = await authStorage.getItem(activeAuthKey);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidStoredSession(parsed) ? (parsed as Session) : null;
  } catch {
    return null;
  }
}
