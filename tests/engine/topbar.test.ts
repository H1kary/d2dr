import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import refsJson from '../../src/data/static/portrait_refs.json';
import { buildRefs, parseStrip, recognizeTopBar, STRIP_LINES } from '../../src/engine/topbar';

const ALCHEMIST = 73;
const refs = buildRefs(refsJson);
const fixture = (name: string) => parseStrip(gunzipSync(readFileSync(new URL(`../fixtures/topbar/${name}.strip.gz`, import.meta.url))));

describe('top bar recognition', () => {
  // The same screen captured at 1920x1080, 2560x1440 and 3840x2160: we hover Alchemist, nobody has picked.
  for (const res of ['FHD', '2k', '4k']) {
    it(`reads our hover and the empty slots at ${res}`, () => {
      const strip = fixture(`hover-alchemist-${res}`);
      expect(strip.height).toBe(STRIP_LINES);
      const read = recognizeTopBar(strip, refs);
      expect(read.blank).toBe(false);
      expect(read.slots[0]).toMatchObject({ state: 'hero', hero: ALCHEMIST, kind: 'intent' });
      expect(read.slots.slice(1).every((s) => s.state === 'empty')).toBe(true);
      expect(read.ownSlot).toBe(0);
    });
  }

  it('reads a real ranked draft: nine picks, one still picking, one hero in a cosmetic set', () => {
    const read = recognizeTopBar(fixture('picks-2k'), refs);
    const heroes = read.slots.map((s) => (s.state === 'hero' ? `${s.hero}:${s.kind}` : s.state));
    expect(heroes).toEqual([
      '90:pick', // Keeper of the Light
      'empty', // still picking: rank card
      '85:pick', // Undying
      '104:pick', // Legion Commander
      'unknown', // Skywrath Mage with a set: the portrait differs from the default art
      '1:pick', // Anti-Mage
      '25:pick', // Lina
      '37:pick', // Warlock
      '7:pick', // Earthshaker
      '110:pick', // Phoenix
    ]);
    expect(read.ownSlot).toBe(9);
  });

  it('reports a black frame instead of guessing', () => {
    const strip = { width: 1920, height: STRIP_LINES, data: new Uint8Array(1920 * STRIP_LINES * 4) };
    const read = recognizeTopBar(strip, refs);
    expect(read.blank).toBe(true);
    expect(read.slots.every((s) => s.state === 'empty')).toBe(true);
  });

  it('rejects a payload with the wrong size', () => {
    const buf = new Uint8Array(8 + 4);
    new DataView(buf.buffer).setUint32(0, 2, true);
    new DataView(buf.buffer).setUint32(4, 1, true);
    expect(() => parseStrip(buf)).toThrow();
    expect(() => parseStrip(new Uint8Array(3))).toThrow();
  });
});
