import type { Bracket, Dataset, DataSource, Hero, HeroId, HeroTraits, MetaStats } from '../types';
import { type CacheEntry, isStale, type KV, SCHEMA_VERSION } from './cache';
import { buildDataset } from './dataset';
import type { Fetcher } from './http';
import { coveredHeroes, type PackedMatrix, packMatrix, unpackMatrix } from './matrix';
import { fetchOpenDotaMeta } from './opendota';
import { fetchStratzMatchups, fetchStratzMeta, type MatchupProgress, StratzError } from './stratz';

export interface Snapshot {
  asOf: string;
  matchups: PackedMatrix;
  meta: Record<Bracket, MetaStats>;
}

export interface RepoDeps {
  kv: KV;
  fetcher: Fetcher;
  stratzUrl: string;
  now: () => number;
  snapshot: Snapshot;
  heroes: Hero[];
  traits: Record<HeroId, HeroTraits>;
  /** Gap between STRATZ requests; tests set it to 0. */
  stratzGapMs?: number;
}

export interface DataStatus {
  source: DataSource;
  bracket: Bracket;
  /** Day the numbers describe, YYYY-MM-DD. */
  asOf: string;
  stale: boolean;
  hasPositions: boolean;
  matchupSource: DataSource | null;
  missingHeroes: number;
  notice: string | null;
  error: string | null;
}

export interface Loaded {
  dataset: Dataset;
  status: DataStatus;
}

export type Progress = { stage: 'meta' } | ({ stage: 'matchups' } & MatchupProgress);

export const cacheKey = (bracket: Bracket, withToken: boolean) => `data:${withToken ? 'stratz' : 'opendota'}:${bracket}`;

const ruDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}.${m}.${y}` : iso;
};

function notice(source: DataSource, matchupSource: DataSource | null, asOf: string, snapshotAsOf: string, missing: number): string | null {
  const parts: string[] = [];
  if (source === 'snapshot') parts.push(`Нет свежих данных: используется встроенный снимок от ${ruDate(asOf)}.`);
  if (source !== 'stratz' && source !== 'mock') {
    parts.push(`Контрпики — пабы всех рангов (снимок OpenDota от ${ruDate(snapshotAsOf)}), позиции оценены по ролям героя. Добавьте токен STRATZ для данных по вашему рангу и позициям.`);
  }
  if (matchupSource === null) parts.push('Матчапов нет: контрпики и синергия не учитываются.');
  if (missing > 0) parts.push(`Нет матчапов для ${missing} героев.`);
  return parts.length ? parts.join(' ') : null;
}

function fromEntry(deps: RepoDeps, e: CacheEntry, stale: boolean, error: string | null): Loaded {
  const matrix = e.matchups ? unpackMatrix(e.matchups) : null;
  return {
    dataset: buildDataset(deps.heroes, deps.traits, e.meta, matrix),
    status: {
      source: e.source,
      bracket: e.bracket,
      asOf: e.meta.asOf,
      stale,
      hasPositions: e.meta.hasPositions,
      matchupSource: matrix ? matrix.source : null,
      missingHeroes: e.missing.length,
      notice: notice(e.source, matrix?.source ?? null, e.meta.asOf, deps.snapshot.asOf, e.missing.length),
      error,
    },
  };
}

function snapshotEntry(deps: RepoDeps, bracket: Bracket): CacheEntry {
  return {
    schemaVersion: SCHEMA_VERSION,
    source: 'snapshot',
    bracket,
    fetchedAt: 0,
    meta: deps.snapshot.meta[bracket] ?? deps.snapshot.meta.ALL,
    matchups: deps.snapshot.matchups,
    missing: [],
  };
}

async function readEntry(deps: RepoDeps, bracket: Bracket, withToken: boolean): Promise<CacheEntry | null> {
  const e = await deps.kv.get<CacheEntry>(cacheKey(bracket, withToken));
  return e && e.schemaVersion === SCHEMA_VERSION && e.bracket === bracket ? e : null;
}

/** With a token, an OpenDota fallback is retried for STRATZ after this long. */
const STRATZ_RETRY_MS = 3_600_000;

/** Fast start: whatever is cached for this bracket, else the bundled snapshot (marked stale). */
export async function loadCached(deps: RepoDeps, bracket: Bracket, token: string | null): Promise<Loaded> {
  const stratz = token ? await readEntry(deps, bracket, true) : null;
  if (stratz) return fromEntry(deps, stratz, isStale(stratz.source, stratz.fetchedAt, deps.now()), null);
  // With a token whose download failed earlier, the OpenDota fallback is still better than the snapshot.
  const od = await readEntry(deps, bracket, false);
  if (od) {
    const stale = token ? deps.now() - od.fetchedAt >= STRATZ_RETRY_MS : isStale(od.source, od.fetchedAt, deps.now());
    return fromEntry(deps, od, stale, null);
  }
  return fromEntry(deps, snapshotEntry(deps, bracket), true, null);
}

/** Downloads fresh data. On failure keeps the previous data and reports the error. */
export async function refresh(
  deps: RepoDeps,
  bracket: Bracket,
  token: string | null,
  onProgress?: (p: Progress) => void,
): Promise<Loaded> {
  const asOf = new Date(deps.now()).toISOString().slice(0, 10);
  try {
    let entry: CacheEntry;
    onProgress?.({ stage: 'meta' });
    if (token) {
      const client = { token, url: deps.stratzUrl, fetcher: deps.fetcher, minIntervalMs: deps.stratzGapMs };
      const meta = await fetchStratzMeta(client, bracket, asOf);
      const ids = deps.heroes.map((h) => h.id);
      const { matrix, missing } = await fetchStratzMatchups(client, bracket, ids, asOf, (p) => onProgress?.({ stage: 'matchups', ...p }));
      if (coveredHeroes(matrix) < ids.length / 2) throw new StratzError('STRATZ не вернул матчапы', 'schema');
      entry = { schemaVersion: SCHEMA_VERSION, source: 'stratz', bracket, fetchedAt: deps.now(), meta, matchups: packMatrix(matrix), missing };
    } else {
      const meta = await fetchOpenDotaMeta(deps.fetcher, bracket, deps.heroes, asOf);
      entry = { schemaVersion: SCHEMA_VERSION, source: 'opendota', bracket, fetchedAt: deps.now(), meta, matchups: deps.snapshot.matchups, missing: [] };
    }
    await deps.kv.set(cacheKey(bracket, !!token), entry);
    return fromEntry(deps, entry, false, null);
  } catch (e) {
    const message = (e as Error).message || 'Не удалось обновить данные';
    if (token) {
      // An older STRATZ download beats fresh OpenDota data; without one, fall back to OpenDota.
      const previousStratz = await readEntry(deps, bracket, true);
      if (previousStratz) return fromEntry(deps, previousStratz, true, message);
      const od = await refresh(deps, bracket, null, onProgress);
      const shown = od.status.source === 'opendota' ? 'Показаны данные OpenDota.' : 'Показаны сохранённые данные.';
      return { ...od, status: { ...od.status, error: `${message}. ${shown}` } };
    }
    const previous = await loadCached(deps, bracket, token);
    return { ...previous, status: { ...previous.status, error: message } };
  }
}

export async function clearCache(kv: KV): Promise<void> {
  const brackets: Bracket[] = ['ALL', 'HERALD_GUARDIAN', 'CRUSADER_ARCHON', 'LEGEND_ANCIENT', 'DIVINE_IMMORTAL'];
  for (const b of brackets) {
    await kv.delete(cacheKey(b, true));
    await kv.delete(cacheKey(b, false));
  }
}
