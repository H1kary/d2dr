import { describe, expect, it } from 'vitest';
import heroesJson from '../../src/data/static/heroes.json';
import { isStale, localStorageKV, memoryKV, staleAfter } from '../../src/data/cache';
import { emptyMatrix } from '../../src/data/dataset';
import type { Fetcher } from '../../src/data/http';
import { coveredHeroes, packMatrix, unpackMatrix } from '../../src/data/matrix';
import { ExplorerTimeout, fetchHeroPairs, heroPairsSql, mergeHeroPairs } from '../../src/data/odExplorer';
import { fetchPlayerHeroes, heuristicPosShares, metaFromHeroStats, parseAccountId } from '../../src/data/opendota';
import type { Hero } from '../../src/types';

const heroes = heroesJson as Hero[];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

describe('OpenDota', () => {
  it('sums bracket tiers from /heroStats and estimates positions', () => {
    const rows = [{ id: 5, '5_pick': 100, '5_win': 52, '6_pick': 50, '6_win': 24, '1_pick': 999, '1_win': 0 }];
    const meta = metaFromHeroStats(rows, 'LEGEND_ANCIENT', heroes, '2026-10-20');
    expect(meta.hasPositions).toBe(false);
    expect(meta.heroes[5]!.n).toBe(150);
    expect(meta.heroes[5]!.w).toBe(76);
    const all = metaFromHeroStats(rows, 'ALL', heroes, '');
    expect(all.heroes[5]!.n).toBe(1149);
  });

  it('estimates positions from role levels', () => {
    const cm = heuristicPosShares(heroes.find((h) => h.key === 'crystal_maiden')!.roleLevels);
    const am = heuristicPosShares(heroes.find((h) => h.key === 'antimage')!.roleLevels);
    expect(cm.reduce((s, x) => s + x, 0)).toBeCloseTo(1);
    expect(cm[4]).toBeGreaterThan(cm[0]);
    expect(am[0]).toBeGreaterThan(am[4]);
  });

  it('parses Steam ids in every common form', () => {
    expect(parseAccountId('123456789')).toBe(123456789);
    expect(parseAccountId('76561198083722517')).toBe(123456789);
    expect(parseAccountId('https://www.dotabuff.com/players/123456789')).toBe(123456789);
    expect(parseAccountId('steamcommunity.com/profiles/76561198083722517/')).toBe(123456789);
    expect(parseAccountId('abc')).toBeNull();
  });

  it('reads personal hero stats', async () => {
    const fetcher: Fetcher = async () => json([{ hero_id: '14', games: 20, win: 12 }, { hero_id: 1, games: 0, win: 0 }]);
    expect(await fetchPlayerHeroes(fetcher, 1)).toEqual({ 14: { games: 20, wins: 12 } });
  });
});

describe('OpenDota explorer', () => {
  it('builds a safe query and merges both kinds of rows', () => {
    expect(heroPairsSql(14.7, 3)).toContain('ARRAY[14]');
    const m = emptyMatrix(20, 'snapshot', 'ALL', '');
    mergeHeroPairs(m, 14, [{ k: 'v', h: 1, n: 100, w: 60 }, { k: 'w', h: 2, n: 50, w: 20 }, { k: 'v', h: 14, n: 5, w: 5 }, { k: 'v', h: 99, n: 5, w: 5 }]);
    expect(m.vsN[14 * m.size + 1]).toBe(100);
    expect(m.withW[14 * m.size + 2]).toBe(20);
    expect(m.vsN[14 * m.size + 14]).toBe(0);
  });

  it('recognises query timeouts', async () => {
    const timeout: Fetcher = async () => json({ err: 'Error: Query read timeout' }, 400);
    await expect(fetchHeroPairs(timeout, 1, 3)).rejects.toBeInstanceOf(ExplorerTimeout);
    const ok: Fetcher = async () => json({ rows: [{ k: 'v', h: '2', n: '10', w: '6' }] });
    expect(await fetchHeroPairs(ok, 1, 3)).toEqual([{ k: 'v', h: 2, n: 10, w: 6 }]);
  });
});

describe('matrix packing', () => {
  it('round-trips through the sparse form', () => {
    const m = emptyMatrix(10, 'stratz', 'ALL', '2026-10-15');
    m.vsN[3 * m.size + 4] = 10;
    m.vsW[3 * m.size + 4] = 6;
    m.withN[4 * m.size + 3] = 7;
    const back = unpackMatrix(packMatrix(m));
    expect(back).toEqual(m);
    expect(packMatrix(m).pairs).toHaveLength(12);
    expect(coveredHeroes(m)).toBe(1);
  });
});

describe('cache freshness', () => {
  const at = (iso: string) => Date.parse(iso);

  it('keeps STRATZ data until the next Thursday 06:00 UTC', () => {
    // Monday
    expect(new Date(staleAfter('stratz', at('2026-10-19T12:00:00Z'))).toISOString()).toBe('2026-10-22T06:00:00.000Z');
    // Thursday before the recompute buffer ends
    expect(new Date(staleAfter('stratz', at('2026-10-22T03:00:00Z'))).toISOString()).toBe('2026-10-22T06:00:00.000Z');
    // Thursday after it
    expect(new Date(staleAfter('stratz', at('2026-10-22T07:00:00Z'))).toISOString()).toBe('2026-10-29T06:00:00.000Z');
    expect(isStale('stratz', at('2026-10-19T12:00:00Z'), at('2026-10-22T06:00:00Z'))).toBe(true);
    expect(isStale('stratz', at('2026-10-19T12:00:00Z'), at('2026-10-21T23:00:00Z'))).toBe(false);
  });

  it('refreshes OpenDota data daily', () => {
    expect(isStale('opendota', 0, 86_399_999)).toBe(false);
    expect(isStale('opendota', 0, 86_400_000)).toBe(true);
  });

  it('works without localStorage', async () => {
    const kv = localStorageKV('t:');
    await kv.set('a', { x: 1 });
    expect(await kv.get('a')).toEqual({ x: 1 });
    await kv.delete('a');
    expect(await kv.get('a')).toBeNull();
    const mem = memoryKV();
    expect(await mem.get('missing')).toBeNull();
  });
});
