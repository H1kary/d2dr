// Deterministic fake statistics over the real hero list: lets the UI run in a browser and in
// end-to-end tests without network access or a STRATZ token (VITE_DATA=mock).
import { expectedVs, expectedWith } from '../engine/stats';
import type { Bracket, Hero, HeroId, HeroMeta, HeroTraits } from '../types';
import { buildDataset, emptyMatrix } from './dataset';
import { heuristicPosShares } from './opendota';
import type { Loaded } from './repository';

export function mockLoaded(heroes: Hero[], traits: Record<HeroId, HeroTraits>, bracket: Bracket = 'ALL'): Loaded {
  let seed = 12345;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const maxId = Math.max(...heroes.map((h) => h.id));
  const m = emptyMatrix(maxId, 'mock', bracket, '2026-10-15');
  const meta: Record<HeroId, HeroMeta> = {};

  for (const h of heroes) {
    const n = 20000 + Math.floor(rnd() * 80000);
    const wr = 0.46 + rnd() * 0.08;
    const shares = heuristicPosShares(h.roleLevels);
    meta[h.id] = {
      n,
      w: Math.round(n * wr),
      pos: shares.map((s) => {
        const pn = Math.round(n * s);
        return { n: pn, w: Math.round(pn * (wr - 0.01 + rnd() * 0.02)) };
      }) as HeroMeta['pos'],
    };
  }
  const wr = (id: HeroId) => meta[id]!.w / meta[id]!.n;
  for (const a of heroes) {
    for (const b of heroes) {
      if (a.id >= b.id) continue;
      // Pair results deviate from what the overall win rates predict by at most ±3 points.
      const games = 1000 + Math.floor(rnd() * 9000);
      const edge = (rnd() - 0.5) * 0.06;
      const aWins = Math.round(games * (expectedVs(wr(a.id), wr(b.id)) + edge));
      m.vsN[a.id * m.size + b.id] = games;
      m.vsW[a.id * m.size + b.id] = aWins;
      m.vsN[b.id * m.size + a.id] = games;
      m.vsW[b.id * m.size + a.id] = games - aWins;
      const together = 800 + Math.floor(rnd() * 6000);
      const syn = Math.round(together * (expectedWith(wr(a.id), wr(b.id)) + (rnd() - 0.5) * 0.05));
      m.withN[a.id * m.size + b.id] = together;
      m.withW[a.id * m.size + b.id] = syn;
      m.withN[b.id * m.size + a.id] = together;
      m.withW[b.id * m.size + a.id] = syn;
    }
  }
  return {
    dataset: buildDataset(heroes, traits, { bracket, asOf: '2026-10-15', source: 'mock', hasPositions: true, heroes: meta }, m),
    status: {
      source: 'mock', bracket, asOf: '2026-10-15', stale: false, hasPositions: true, matchupSource: 'mock',
      missingHeroes: 0, notice: 'Демо-режим: статистика сгенерирована случайно.', error: null,
    },
  };
}
