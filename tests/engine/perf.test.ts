import { describe, expect, it } from 'vitest';
import heroesJson from '../../src/data/static/heroes.json';
import traitsJson from '../../src/data/static/hero_traits.json';
import { buildDataset, emptyMatrix } from '../../src/data/dataset';
import { suggestBans } from '../../src/engine/bans';
import { evaluateDraft } from '../../src/engine/evaluate';
import { suggest } from '../../src/engine/score';
import { DEFAULT_WEIGHTS } from '../../src/engine/weights';
import type { DraftState, Hero, HeroMeta, HeroTraits } from '../../src/types';

// Full hero pool with pseudo-random stats: checks speed and that nothing blows up on real traits.
function fullDataset() {
  const heroes = heroesJson as Hero[];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const maxId = Math.max(...heroes.map((h) => h.id));
  const m = emptyMatrix(maxId, 'mock', 'ALL', '2026-10-15');
  const meta: Record<number, HeroMeta> = {};
  for (const a of heroes) {
    const shares = [rnd(), rnd(), rnd(), rnd(), rnd()];
    const sum = shares.reduce((s, x) => s + x, 0);
    const n = 5000 + Math.floor(rnd() * 50000);
    meta[a.id] = { n, w: Math.round(n * (0.45 + rnd() * 0.1)), pos: shares.map((s) => ({ n: Math.round((n * s) / sum), w: Math.round((n * s) / sum / 2) })) as HeroMeta['pos'] };
    for (const b of heroes) {
      if (a.id === b.id) continue;
      const games = 500 + Math.floor(rnd() * 5000);
      m.vsN[a.id * m.size + b.id] = games;
      m.vsW[a.id * m.size + b.id] = Math.round(games * (0.4 + rnd() * 0.2));
      m.withN[a.id * m.size + b.id] = games;
      m.withW[a.id * m.size + b.id] = Math.round(games * (0.4 + rnd() * 0.2));
    }
  }
  return buildDataset(heroes, traitsJson as unknown as Record<number, HeroTraits>, { bracket: 'ALL', asOf: '', source: 'mock', hasPositions: true, heroes: meta }, m);
}

describe('engine on the full hero pool', () => {
  it('scores a mid-draft quickly', () => {
    const ds = fullDataset();
    const draft: DraftState = {
      ally: [{ hero: 1, pos: 1 }, { hero: 26, pos: null }, { hero: null, pos: null }, { hero: null, pos: null }, { hero: null, pos: null }],
      enemy: [{ hero: 44, pos: null }, { hero: 22, pos: null }, { hero: 29, pos: null }, { hero: null, pos: null }, { hero: null, pos: null }],
      bans: [14, 8],
    };
    const opts = { mode: 'team' as const, myPos: 2 as const, weights: DEFAULT_WEIGHTS };
    suggest(ds, draft, opts); // warm-up
    const t0 = performance.now();
    const picks = suggest(ds, draft, opts);
    const t1 = performance.now();
    const bans = suggestBans(ds, draft, opts);
    const ev = evaluateDraft(ds, draft);

    expect(picks.length).toBeGreaterThan(50);
    expect(picks.every((s) => Number.isFinite(s.total))).toBe(true);
    expect(bans.length).toBeGreaterThan(50);
    expect(ev.winProb).toBeGreaterThanOrEqual(20);
    expect(ev.winProb).toBeLessThanOrEqual(80);
    expect(t1 - t0).toBeLessThan(60);
  });
});
