import type { Bracket, DataSource, MetaStats } from '../types';
import { isTauri } from './http';
import type { PackedMatrix } from './matrix';

/** Bump when the cached shape or the hero set changes (a new hero needs fresh matchups): older entries are then ignored. */
export const SCHEMA_VERSION = 2;

export interface CacheEntry {
  schemaVersion: number;
  source: DataSource;
  bracket: Bracket;
  fetchedAt: number;
  meta: MetaStats;
  matchups: PackedMatrix | null;
  missing: number[];
}

export interface KV {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export function memoryKV(): KV {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => (m.has(k) ? (m.get(k) as T) : null),
    set: async (k, v) => void m.set(k, v),
    delete: async (k) => void m.delete(k),
  };
}

/** Browser storage can be missing or throw (private mode): fall back to memory silently. */
export function localStorageKV(prefix: string): KV {
  const mem = memoryKV();
  return {
    async get<T>(k: string) {
      try {
        const raw = localStorage.getItem(prefix + k);
        return raw === null ? null : (JSON.parse(raw) as T);
      } catch {
        return mem.get<T>(k);
      }
    },
    async set(k, v) {
      try {
        localStorage.setItem(prefix + k, JSON.stringify(v));
      } catch {
        await mem.set(k, v);
      }
    },
    async delete(k) {
      try {
        localStorage.removeItem(prefix + k);
      } catch {
        await mem.delete(k);
      }
    },
  };
}

async function tauriKV(file: string): Promise<KV> {
  const { LazyStore } = await import('@tauri-apps/plugin-store');
  const store = new LazyStore(file);
  return {
    get: async <T>(k: string) => ((await store.get<T>(k)) ?? null),
    set: async (k, v) => {
      await store.set(k, v);
      await store.save();
    },
    delete: async (k) => {
      await store.delete(k);
      await store.save();
    },
  };
}

const stores = new Map<string, Promise<KV>>();

/** Persistent key-value store: %APPDATA%\com.d2dr.app\<name>.json in the app, localStorage in a browser. */
export function getKV(name: 'cache' | 'settings'): Promise<KV> {
  let kv = stores.get(name);
  if (!kv) {
    kv = isTauri() ? tauriKV(`${name}.json`) : Promise.resolve(localStorageKV(`d2dr:${name}:`));
    stores.set(name, kv);
  }
  return kv;
}

const DAY = 86_400_000;

/**
 * STRATZ recomputes its weekly tables on Thursday 00:00 UTC, so its data stays fresh until the
 * next Thursday 06:00 UTC (a buffer for the recompute). OpenDota hero stats roll daily.
 */
export function staleAfter(source: DataSource, fetchedAt: number): number {
  if (source !== 'stratz') return fetchedAt + DAY;
  const d = new Date(fetchedAt);
  const daysToThursday = (4 - d.getUTCDay() + 7) % 7;
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysToThursday, 6);
  return thursday > fetchedAt ? thursday : thursday + 7 * DAY;
}

export const isStale = (source: DataSource, fetchedAt: number, now: number) => now >= staleAfter(source, fetchedAt);
