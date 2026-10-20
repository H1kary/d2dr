import { create } from 'zustand';
import { getKV } from '../data/cache';
import { getFetcher, stratzUrl } from '../data/http';
import { mockLoaded } from '../data/mock';
import { fetchPlayerHeroes, parseAccountId } from '../data/opendota';
import { clearCache, loadCached, type Loaded, type Progress, refresh, type RepoDeps, type Snapshot } from '../data/repository';
import heroesJson from '../data/static/heroes.json';
import traitsJson from '../data/static/hero_traits.json';
import snapshotJson from '../data/static/snapshot.json';
import { checkStratzToken } from '../data/stratz';
import type { ComfortStat } from '../engine/score';
import type { Bracket, Hero, HeroId, HeroTraits } from '../types';

export const heroes = heroesJson as Hero[];
const traits = traitsJson as unknown as Record<HeroId, HeroTraits>;
const MOCK = import.meta.env.VITE_DATA === 'mock';
const COMFORT_TTL = 86_400_000;

async function deps(): Promise<RepoDeps> {
  return {
    kv: await getKV('cache'),
    fetcher: await getFetcher(),
    stratzUrl: stratzUrl(),
    now: () => Date.now(),
    snapshot: snapshotJson as unknown as Snapshot,
    heroes,
    traits,
  };
}

interface DataStore {
  loaded: Loaded | null;
  progress: Progress | null;
  refreshing: boolean;
  comfort: Record<HeroId, ComfortStat> | null;
  comfortError: string | null;
  /** Shows cached data at once, then refreshes in the background if it is out of date. */
  open(bracket: Bracket, token: string): Promise<void>;
  refresh(bracket: Bracket, token: string): Promise<void>;
  clear(): Promise<void>;
  checkToken(token: string): Promise<{ ok: true } | { ok: false; message: string }>;
  loadComfort(steamId: string): Promise<void>;
}

// Ignores answers to requests that were superseded (e.g. the rank was switched mid-download).
let generation = 0;
let comfortGeneration = 0;
/**
 * Set before saving a new token: the reopen for that token downloads even if the cache is fresh.
 * Keyed by the token so an older open still in flight (with the old token) cannot consume it.
 */
let forceFor: string | null = null;

export function refreshOnNextOpen(token: string): void {
  forceFor = token.trim();
}

export const useData = create<DataStore>((set, get) => ({
  loaded: null,
  progress: null,
  refreshing: false,
  comfort: null,
  comfortError: null,

  async open(bracket, token) {
    const gen = ++generation;
    const force = forceFor !== null && forceFor === token;
    if (force) forceFor = null;
    // A download for the previous rank or token may still be running: its result will be ignored,
    // so its progress must not keep the spinner alive.
    set({ refreshing: false, progress: null });
    if (MOCK) {
      set({ loaded: mockLoaded(heroes, traits, bracket) });
      return;
    }
    const cached = await loadCached(await deps(), bracket, token || null);
    if (gen !== generation) return;
    set({ loaded: cached });
    if (cached.status.stale || force) await get().refresh(bracket, token);
  },

  async refresh(bracket, token) {
    if (MOCK) return;
    const gen = ++generation;
    set({ refreshing: true, progress: { stage: 'meta' } });
    try {
      const fresh = await refresh(await deps(), bracket, token || null, (p) => {
        if (gen === generation) set({ progress: p });
      });
      if (gen === generation) set({ loaded: fresh });
    } finally {
      if (gen === generation) set({ refreshing: false, progress: null });
    }
  },

  async clear() {
    await clearCache(await getKV('cache'));
  },

  async checkToken(token) {
    if (MOCK) return { ok: true };
    return checkStratzToken({ token: token.trim(), url: stratzUrl(), fetcher: await getFetcher() });
  },

  async loadComfort(steamId) {
    const gen = ++comfortGeneration;
    const id = parseAccountId(steamId);
    if (!steamId.trim()) {
      set({ comfort: null, comfortError: null });
      return;
    }
    if (id === null) {
      set({ comfort: null, comfortError: 'Не похоже на Steam ID: вставьте число или ссылку на профиль' });
      return;
    }
    // Answers for a Steam ID the user has since changed are dropped.
    const apply = (patch: Pick<DataStore, 'comfort' | 'comfortError'>) => gen === comfortGeneration && set(patch);
    const kv = await getKV('cache');
    const key = `comfort:${id}`;
    const cached = await kv.get<{ at: number; stats: Record<HeroId, ComfortStat> }>(key);
    if (cached && Date.now() - cached.at < COMFORT_TTL) {
      apply({ comfort: cached.stats, comfortError: null });
      return;
    }
    try {
      const stats = await fetchPlayerHeroes(await getFetcher(), id);
      if (!Object.keys(stats).length) {
        apply({ comfort: null, comfortError: 'Матчей не найдено: откройте в Dota 2 «Общедоступные данные матчей»' });
        return;
      }
      await kv.set(key, { at: Date.now(), stats });
      apply({ comfort: stats, comfortError: null });
    } catch (e) {
      apply({ comfort: cached?.stats ?? null, comfortError: `Не удалось загрузить статистику: ${(e as Error).message.slice(0, 200)}` });
    }
  },
}));
