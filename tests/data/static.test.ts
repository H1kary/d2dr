import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import heroesJson from '../../src/data/static/heroes.json';
import traitsJson from '../../src/data/static/hero_traits.json';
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
