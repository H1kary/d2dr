import { describe, expect, it } from 'vitest';
import heroesJson from '../../src/data/static/heroes.json';
import traitsJson from '../../src/data/static/hero_traits.json';
import { memoryKV, SCHEMA_VERSION } from '../../src/data/cache';
import { emptyMatrix } from '../../src/data/dataset';
import type { Fetcher } from '../../src/data/http';
import { packMatrix } from '../../src/data/matrix';
import { cacheKey, clearCache, loadCached, refresh, type RepoDeps, type Snapshot } from '../../src/data/repository';
import type { Bracket, Hero, HeroTraits, MetaStats } from '../../src/types';
import { BRACKETS } from '../../src/types';

const heroes = heroesJson as Hero[];
const traits = traitsJson as unknown as Record<number, HeroTraits>;
const NOW = Date.parse('2026-10-20T12:00:00Z');

function snapshot(): Snapshot {
  const m = emptyMatrix(155, 'snapshot', 'ALL', '2026-10-18');
  m.vsN[1 * m.size + 2] = 100;
  m.vsW[1 * m.size + 2] = 55;
  const meta = (b: Bracket): MetaStats => ({ bracket: b, asOf: '2026-10-18', source: 'snapshot', hasPositions: false, heroes: {} });
  return { asOf: '2026-10-18', matchups: packMatrix(m), meta: Object.fromEntries(BRACKETS.map((b) => [b, meta(b)])) as Record<Bracket, MetaStats> };
}

const heroStatsRows = heroes.map((h) => ({ id: h.id, '5_pick': 1000, '5_win': 510, '6_pick': 1000, '6_win': 490 }));

function stratzResponder(body: string): Response {
  if (body.includes('groupByPosition')) {
    const stats = heroes.flatMap((h) => [
      { heroId: h.id, position: 'POSITION_1', matchCount: 500, winCount: 260 },
      { heroId: h.id, position: 'POSITION_3', matchCount: 500, winCount: 240 },
    ]);
    return new Response(JSON.stringify({ data: { heroStats: { stats } } }));
  }
  const ids = [...body.matchAll(/h(\d+): heroVsHeroMatchup/g)].map((m) => Number(m[1]));
  const block = (id: number) => ({
    advantage: [{ heroId: id, vs: heroes.filter((o) => o.id !== id).map((o) => ({ heroId1: id, heroId2: o.id, matchCount: 1000, winCount: 500 })), with: [] }],
    disadvantage: [],
  });
  return new Response(JSON.stringify({ data: { heroStats: Object.fromEntries(ids.map((id) => [`h${id}`, block(id)])) } }));
}

function deps(over: Partial<RepoDeps> & { stratz?: (body: string) => Response; od?: () => Response } = {}): RepoDeps {
  const fetcher: Fetcher = async (url, init) => {
    if (url.includes('stratz')) return (over.stratz ?? stratzResponder)(String(init?.body ?? ''));
    if (url.endsWith('/heroStats')) return over.od ? over.od() : new Response(JSON.stringify(heroStatsRows));
    return new Response('not found', { status: 404 });
  };
  return { kv: memoryKV(), fetcher, stratzUrl: 'https://stratz.test/graphql', now: () => NOW, snapshot: snapshot(), heroes, traits, stratzGapMs: 0, ...over };
}

describe('repository', () => {
  it('starts from the bundled snapshot when nothing is cached', async () => {
    const d = deps();
    const { dataset, status } = await loadCached(d, 'ALL', null);
    expect(status.source).toBe('snapshot');
    expect(status.stale).toBe(true);
    expect(status.notice).toContain('встроенный снимок');
    expect(dataset.matchups!.vsN[1 * dataset.matchups!.size + 2]).toBe(100);
  });

  it('downloads STRATZ data with a token and serves it from the cache afterwards', async () => {
    const d = deps();
    const stages: string[] = [];
    const fresh = await refresh(d, 'LEGEND_ANCIENT', 'tok', (p) => stages.push(p.stage));
    expect(fresh.status.error).toBeNull();
    expect(fresh.status.source).toBe('stratz');
    expect(fresh.status.hasPositions).toBe(true);
    expect(fresh.status.notice).toBeNull();
    expect(stages[0]).toBe('meta');
    expect(stages).toContain('matchups');
    expect(fresh.dataset.meta.heroes[1]!.pos[0]).toEqual({ n: 500, w: 260 });

    const cached = await loadCached(d, 'LEGEND_ANCIENT', 'tok');
    expect(cached.status.source).toBe('stratz');
    expect(cached.status.stale).toBe(false);
    // A different bracket is not served from this cache.
    expect((await loadCached(d, 'ALL', 'tok')).status.source).toBe('snapshot');
  });

  it('uses OpenDota meta plus snapshot matchups without a token', async () => {
    const d = deps();
    const r = await refresh(d, 'LEGEND_ANCIENT', null);
    expect(r.status.source).toBe('opendota');
    expect(r.status.matchupSource).toBe('snapshot');
    expect(r.status.notice).toContain('токен STRATZ');
    expect(r.dataset.meta.heroes[1]!.n).toBe(2000);
    expect(await d.kv.get(cacheKey('LEGEND_ANCIENT', false))).not.toBeNull();
  });

  it('falls back to OpenDota when STRATZ rejects the token, and starts from that fallback next time', async () => {
    const d = deps({ stratz: () => new Response('', { status: 403 }) });
    const r = await refresh(d, 'ALL', 'bad');
    expect(r.status.source).toBe('opendota');
    expect(r.status.error).toMatch(/токен.*Показаны данные OpenDota/);
    const next = await loadCached(d, 'ALL', 'bad');
    expect(next.status.source).toBe('opendota');
    // STRATZ is retried, but not on every start within the hour.
    expect(next.status.stale).toBe(false);
    const later = await loadCached({ ...d, now: () => NOW + 3_600_000 }, 'ALL', 'bad');
    expect(later.status.stale).toBe(true);
  });

  it('prefers an older STRATZ download over fresh OpenDota data when STRATZ fails', async () => {
    const ok = deps();
    await refresh(ok, 'ALL', 'tok');
    const failing = { ...ok, fetcher: (async (url: string) => (url.includes('stratz') ? new Response('', { status: 500 }) : new Response('[]'))) as Fetcher };
    const r = await refresh(failing, 'ALL', 'tok');
    expect(r.status.source).toBe('stratz');
    expect(r.status.error).toContain('500');
  });

  it('keeps previous data when offline without a token', async () => {
    const d = deps({ od: () => new Response('down', { status: 503 }) });
    const r = await refresh(d, 'ALL', null);
    expect(r.status.source).toBe('snapshot');
    expect(r.status.error).toContain('503');
  });

  it('ignores cache entries from an older format and can be cleared', async () => {
    const d = deps();
    await d.kv.set(cacheKey('ALL', false), { schemaVersion: SCHEMA_VERSION - 1, bracket: 'ALL' });
    expect((await loadCached(d, 'ALL', null)).status.source).toBe('snapshot');
    await refresh(d, 'ALL', null);
    await clearCache(d.kv);
    expect(await d.kv.get(cacheKey('ALL', false))).toBeNull();
  });
});
