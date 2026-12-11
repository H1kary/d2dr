import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import heroesJson from '../../src/data/static/heroes.json';
import traitsJson from '../../src/data/static/hero_traits.json';
import portraitRefs from '../../src/data/static/portrait_refs.json';
import snapshotJson from '../../src/data/static/snapshot.json';
import { type PackedMatrix, unpackMatrix } from '../../src/data/matrix';
import type { Hero, HeroTraits } from '../../src/types';

const heroes = heroesJson as Hero[];
const traits = traitsJson as unknown as Record<string, HeroTraits>;
const byKey = (key: string) => {
  const h = heroes.find((x) => x.key === key);
  if (!h) throw new Error(`no hero ${key}`);
  return { hero: h, t: traits[h.id]! };
};

describe('generated hero data', () => {
  it('has every hero once, with traits, aliases and a portrait', () => {
    expect(heroes.length).toBeGreaterThanOrEqual(127);
    expect(new Set(heroes.map((h) => h.id)).size).toBe(heroes.length);
    expect(new Set(heroes.map((h) => h.key)).size).toBe(heroes.length);
    for (const h of heroes) {
      expect(traits[h.id], h.key).toBeDefined();
      expect(h.aliases.length, h.key).toBeGreaterThan(0);
      expect(h.roleLevels).toHaveLength(9);
      expect(existsSync(join(import.meta.dirname, '../../public/heroes', `${h.key}.webp`)), h.key).toBe(true);
    }
  });

  it('bundles matchups and meta for every hero (regenerate the snapshot after a new hero)', () => {
    const snap = snapshotJson as unknown as { matchups: PackedMatrix; meta: Record<string, { heroes: Record<string, unknown> }> };
    const m = unpackMatrix(snap.matchups);
    for (const h of heroes) {
      const row = m.vsN.slice(h.id * m.size, (h.id + 1) * m.size);
      expect(row.some((n) => n > 0), `${h.key}: no matchups in the snapshot`).toBe(true);
      for (const [bracket, meta] of Object.entries(snap.meta)) expect(meta.heroes[h.id], `${h.key} in ${bracket}`).toBeDefined();
    }
  });

  it('counts the swapped-in abilities of heroes that change their ability set', () => {
    // Since 7.42 the datafeed marks them hidden; dropping them left Invoker with no control at all.
    for (const key of ['invoker', 'kez', 'largo', 'bex']) expect(byKey(key).t.control, key).toBeGreaterThan(0.5);
  });

  it('keeps every trait in its range', () => {
    for (const h of heroes) {
      const t = traits[h.id]!;
      expect(t.dmg.phys + t.dmg.mag + t.dmg.pure, h.key).toBeCloseTo(1, 1);
      for (const k of ['bkbPierce', 'initiation', 'save', 'push', 'waveclear', 'durability', 'sustain', 'escape', 'dispel'] as const) {
        expect(t[k], `${h.key}.${k}`).toBeGreaterThanOrEqual(0);
        expect(t[k], `${h.key}.${k}`).toBeLessThanOrEqual(3);
      }
      expect(t.lateness).toBeGreaterThanOrEqual(-1);
      expect(t.lateness).toBeLessThanOrEqual(1);
      expect(t.control).toBeGreaterThanOrEqual(0);
    }
  });

  it('matches well-known hero identities', () => {
    expect(byKey('faceless_void').t.bkbPierce).toBeGreaterThanOrEqual(2);
    expect(byKey('magnataur').t.bkbPierce).toBeGreaterThanOrEqual(1.5);
    expect(byKey('enigma').t.bkbPierce).toBeGreaterThanOrEqual(2);
    expect(byKey('lion').t.control).toBeGreaterThan(byKey('antimage').t.control + 3);
    expect(byKey('zuus').t.dmg.mag).toBeGreaterThan(0.7);
    expect(byKey('phantom_assassin').t.dmg.phys).toBeGreaterThan(0.8);
    expect(byKey('dazzle').t.save).toBe(3);
    expect(byKey('oracle').t.save).toBe(3);
    expect(byKey('tidehunter').t.initiation).toBeGreaterThanOrEqual(2.5);
    expect(byKey('sniper').hero.attack).toBe('ranged');
    expect(byKey('axe').hero.attack).toBe('melee');
    expect(byKey('centaur').t.durability).toBeGreaterThan(byKey('crystal_maiden').t.durability + 1.5);
    expect(byKey('antimage').t.lateness).toBeGreaterThan(byKey('crystal_maiden').t.lateness);
  });
});

describe('top bar recognition data', () => {
  const root = join(import.meta.dirname, '../..');
  const read = (path: string) => readFileSync(join(root, path), 'utf8');

  it('has a portrait reference for every hero (rerun scripts/gen-portrait-refs.py after new heroes)', () => {
    expect(portraitRefs.heroes.map((h) => h.id).sort((a, b) => a - b)).toEqual(heroes.map((h) => h.id).sort((a, b) => a - b));
    for (const h of portraitRefs.heroes) expect(atob(h.g).length).toBe(portraitRefs.w * portraitRefs.h);
  });

  it('keeps the capture geometry the same in TS, Rust and the fixture script', () => {
    const lines = (src: string, re: RegExp) => Number(src.match(re)?.[1]);
    const ts = read('src/engine/topbar.ts');
    const rust = read('src-tauri/src/capture.rs');
    const py = read('scripts/gen-portrait-refs.py');
    const tsLines = lines(ts, /export const STRIP_LINES = (\d+);/);
    expect(tsLines).toBeGreaterThan(0);
    expect(lines(rust, /pub const STRIP_LINES: usize = (\d+);/)).toBe(tsLines);
    expect(lines(py, /^STRIP_LINES = (\d+)$/m)).toBe(tsLines);
    const slots = (src: string, re: RegExp) => src.match(re)?.[1]?.replace(/\s/g, '');
    expect(slots(py, /^SLOT_X = \[([^\]]+)\]/m)).toBe(slots(ts, /const SLOT_X = \[([^\]]+)\]/));
    // The fixture script erases player names in the same area the recognizer reads them from.
    const pair = (src: string, re: RegExp) => src.match(re)?.slice(1, 3).join(',');
    expect(pair(py, /^NAME_Y0, NAME_Y1 = (-?\d+), (-?\d+)$/m)).toBe(pair(ts, /const NAME_Y0 = (-?\d+), NAME_Y1 = (-?\d+)/));
    expect(pair(py, /^NAME_X0, NAME_X1 = (-?\d+), (-?\d+)$/m)).toBe(pair(ts, /NAME_X0 = (-?\d+), NAME_X1 = (-?\d+)/));
    expect(pair(ts, /const NAME_Y0 = (-?\d+), NAME_Y1 = (-?\d+)/)).toBe('82,104');
    expect(read('src/data/native.ts')).toContain(`CAPTURE_COVERED = '${rust.match(/pub const COVERED: &str = "(\w+)";/)?.[1]}'`);
  });
});
