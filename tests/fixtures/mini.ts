// Eight hand-made heroes with round numbers so engine results can be checked by hand.
import { buildDataset, emptyMatrix } from '../../src/data/dataset';
import type { Dataset, Hero, HeroMeta, HeroTraits, RoleLevels } from '../../src/types';

export const AM = 1, AXE = 2, CM = 5, ZEUS = 22, LION = 26, TIDE = 29, PA = 44, DAZZLE = 50;

const hero = (id: number, key: string, name: string, attr: Hero['attr'], attack: Hero['attack'], roleLevels: RoleLevels): Hero =>
  ({ id, key, name, aliases: [], attr, attack, roleLevels, complexity: 1 });

export const heroes: Hero[] = [
  hero(AM, 'antimage', 'Anti-Mage', 'agi', 'melee', [3, 0, 1, 0, 0, 0, 3, 0, 0]),
  hero(AXE, 'axe', 'Axe', 'str', 'melee', [0, 0, 0, 2, 2, 3, 0, 0, 3]),
  hero(CM, 'crystal_maiden', 'Crystal Maiden', 'int', 'ranged', [0, 3, 2, 2, 1, 0, 0, 0, 0]),
  hero(ZEUS, 'zuus', 'Zeus', 'int', 'ranged', [0, 0, 3, 0, 0, 0, 0, 0, 0]),
  hero(LION, 'lion', 'Lion', 'int', 'ranged', [0, 2, 3, 3, 0, 0, 0, 0, 2]),
  hero(TIDE, 'tidehunter', 'Tidehunter', 'str', 'melee', [0, 0, 1, 2, 0, 3, 0, 0, 3]),
  hero(PA, 'phantom_assassin', 'Phantom Assassin', 'agi', 'melee', [3, 0, 0, 0, 0, 0, 1, 0, 0]),
  hero(DAZZLE, 'dazzle', 'Dazzle', 'all', 'ranged', [0, 3, 1, 1, 0, 0, 0, 0, 0]),
];

const traits = (t: Partial<HeroTraits>): HeroTraits => ({
  dmg: { phys: 0.5, mag: 0.5, pure: 0 }, control: 0, hardSeconds: 0, controlParts: [], bkbPierce: 0, initiation: 0,
  save: 0, push: 0, waveclear: 1, durability: 1, sustain: 0, escape: 0, dispel: 0, lateness: 0, origin: 'auto', ...t,
});

export const heroTraits: Record<number, HeroTraits> = {
  [AM]: traits({ dmg: { phys: 0.8, mag: 0.2, pure: 0 }, control: 0.5, lateness: 0.8, escape: 3, waveclear: 1 }),
  [AXE]: traits({ dmg: { phys: 0.4, mag: 0, pure: 0.6 }, control: 4, hardSeconds: 3, initiation: 3, durability: 2.6, bkbPierce: 3,
    controlParts: [{ ability: "Berserker's Call", type: 'taunt', dur: 3, aoe: true, bkb: true, value: 4 }] }),
  [CM]: traits({ dmg: { phys: 0.2, mag: 0.8, pure: 0 }, control: 3.5, hardSeconds: 3, waveclear: 2, durability: 0.1, lateness: -0.3 }),
  [ZEUS]: traits({ dmg: { phys: 0.25, mag: 0.75, pure: 0 }, control: 0.5, waveclear: 3, durability: 0.2 }),
  [LION]: traits({ dmg: { phys: 0.25, mag: 0.75, pure: 0 }, control: 9, hardSeconds: 5.4, initiation: 2, durability: 0.3,
    controlParts: [{ ability: 'Hex', type: 'hex', dur: 3.2, aoe: false, bkb: false, value: 4.5 }] }),
  [TIDE]: traits({ dmg: { phys: 0.55, mag: 0.45, pure: 0 }, control: 4, hardSeconds: 2.4, initiation: 3, durability: 2.9 }),
  [PA]: traits({ dmg: { phys: 1, mag: 0, pure: 0 }, control: 0.5, lateness: 0.8, durability: 0.3, waveclear: 0 }),
  [DAZZLE]: traits({ dmg: { phys: 1, mag: 0, pure: 0 }, control: 1.5, save: 3, durability: 0.3, lateness: -0.3 }),
};

const meta = (n: number, wr: number, shares: [number, number, number, number, number]): HeroMeta => ({
  n,
  w: Math.round(n * wr),
  pos: shares.map((s) => ({ n: Math.round(n * s), w: Math.round(n * s * wr) })) as HeroMeta['pos'],
});

export const heroMeta: Record<number, HeroMeta> = {
  [AM]: meta(10000, 0.5, [0.95, 0.05, 0, 0, 0]),
  [AXE]: meta(10000, 0.5, [0, 0.05, 0.8, 0.15, 0]),
  [CM]: meta(10000, 0.5, [0, 0, 0, 0.3, 0.7]),
  [ZEUS]: meta(10000, 0.5, [0, 0.4, 0, 0.3, 0.3]),
  [LION]: meta(10000, 0.5, [0, 0, 0, 0.5, 0.5]),
  [TIDE]: meta(10000, 0.5, [0, 0, 0.85, 0.15, 0]),
  [PA]: meta(10000, 0.5, [0.9, 0.1, 0, 0, 0]),
  [DAZZLE]: meta(10000, 0.5, [0, 0, 0, 0.2, 0.8]),
};

export interface PairSpec {
  vs?: [number, number, number, number][];
  with?: [number, number, number, number][];
}

/** Builds a dataset where every pair played 2000 even games unless overridden. */
export function miniDataset(spec: PairSpec = {}, metaOverride: Record<number, HeroMeta> = {}): Dataset {
  const m = emptyMatrix(60, 'mock', 'ALL', '2026-10-15');
  const set = (n: number[], w: number[], a: number, b: number, games: number, wins: number) => {
    n[a * m.size + b] = games;
    w[a * m.size + b] = wins;
  };
  for (const a of heroes) {
    for (const b of heroes) {
      if (a.id === b.id) continue;
      set(m.vsN, m.vsW, a.id, b.id, 2000, 1000);
      set(m.withN, m.withW, a.id, b.id, 2000, 1000);
    }
  }
  for (const [a, b, games, wins] of spec.vs ?? []) {
    set(m.vsN, m.vsW, a, b, games, wins);
    set(m.vsN, m.vsW, b, a, games, games - wins);
  }
  for (const [a, b, games, wins] of spec.with ?? []) {
    set(m.withN, m.withW, a, b, games, wins);
    set(m.withN, m.withW, b, a, games, wins);
  }
  return buildDataset(heroes, heroTraits, {
    bracket: 'ALL', asOf: '2026-10-15', source: 'mock', hasPositions: true, heroes: { ...heroMeta, ...metaOverride },
  }, m);
}

export const slot = (hero: number | null, pos: 1 | 2 | 3 | 4 | 5 | null = null) => ({ hero, pos });
export const emptySlots = () => Array.from({ length: 5 }, () => slot(null));
