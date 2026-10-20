import { describe, expect, it } from 'vitest';
import { counterAdv, expectedVs, expectedWith, metaAtPos, PAIR_PRIOR, posShare, synergy, winrate } from '../../src/engine/stats';
import { AM, AXE, CM, LION, miniDataset, PA, ZEUS } from '../fixtures/mini';

describe('pair statistics', () => {
  it('computes shrunk counter advantage in percentage points', () => {
    const ds = miniDataset({ vs: [[AXE, PA, 2000, 1150]] });
    // Both heroes win 50% overall, so the expected head-to-head is exactly 50%.
    expect(counterAdv(ds, AXE, PA).value).toBeCloseTo((100 * (1150 - 1000)) / (2000 + PAIR_PRIOR), 6);
    expect(counterAdv(ds, PA, AXE).value).toBeCloseTo((100 * (850 - 1000)) / (2000 + PAIR_PRIOR), 6);
    expect(counterAdv(ds, AXE, PA).n).toBe(2000);
  });

  it('returns zero for pairs without games and without a matrix', () => {
    const ds = miniDataset({ vs: [[AM, ZEUS, 0, 0]] });
    expect(counterAdv(ds, AM, ZEUS)).toEqual({ value: 0, n: 0 });
    expect(counterAdv({ ...ds, matchups: null }, AXE, PA)).toEqual({ value: 0, n: 0 });
    expect(synergy({ ...ds, matchups: null }, AXE, PA)).toEqual({ value: 0, n: 0 });
  });

  it('grows with wins and shrinks small samples', () => {
    const more = miniDataset({ vs: [[AM, ZEUS, 2000, 1200]] });
    const less = miniDataset({ vs: [[AM, ZEUS, 2000, 1100]] });
    expect(counterAdv(more, AM, ZEUS).value).toBeGreaterThan(counterAdv(less, AM, ZEUS).value);
    const tiny = miniDataset({ vs: [[AM, ZEUS, 20, 16]] });
    // 80% over 20 games is mostly noise: the estimate stays small.
    expect(counterAdv(tiny, AM, ZEUS).value).toBeLessThan(3);
  });

  it('measures synergy against the independent expectation', () => {
    const ds = miniDataset({ with: [[CM, AM, 2000, 1100]] });
    expect(synergy(ds, CM, AM).value).toBeCloseTo((100 * (1100 - 1000)) / (2000 + PAIR_PRIOR), 6);
    expect(synergy(ds, AM, CM).value).toBeCloseTo(synergy(ds, CM, AM).value, 9);
  });

  it('accounts for overall strength in the expectation', () => {
    expect(expectedVs(0.5, 0.5)).toBeCloseTo(0.5);
    expect(expectedVs(0.55, 0.45)).toBeGreaterThan(0.55);
    expect(expectedWith(0.5, 0.5)).toBeCloseTo(0.5);
    expect(expectedWith(0.55, 0.55)).toBeGreaterThan(0.55);
    const strong = miniDataset({}, { [ZEUS]: { n: 10000, w: 5600, pos: [{ n: 0, w: 0 }, { n: 4000, w: 2240 }, { n: 0, w: 0 }, { n: 3000, w: 1680 }, { n: 3000, w: 1680 }] } });
    expect(winrate(strong, ZEUS)).toBeGreaterThan(0.55);
    // Zeus wins more in general, so an even 1000/2000 record against him is an advantage for AM.
    expect(counterAdv(strong, AM, ZEUS).value).toBeGreaterThan(0);
  });

  it('reads position share and shrinks position win rate toward the overall one', () => {
    const ds = miniDataset();
    expect(posShare(ds, AM, 1)).toBeCloseTo(0.95);
    expect(posShare(ds, LION, 1)).toBe(0);
    expect(metaAtPos(ds, AM, 1).value).toBeCloseTo(0, 6);
    expect(posShare(ds, 999, 1)).toBe(0.2);
    expect(metaAtPos(ds, 999, 1)).toEqual({ value: 0, n: 0 });
  });
});
