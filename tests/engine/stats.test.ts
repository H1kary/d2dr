import { describe, expect, it } from 'vitest';
import { counterAdv, expectedVs, expectedWith, metaAtPos, PAIR_PRIOR, pairBaseline, posShare, synergy, winrate } from '../../src/engine/stats';
import { AM, AXE, CM, LION, miniDataset, PA, ZEUS } from '../fixtures/mini';

describe('pair statistics', () => {
  it('computes shrunk counter advantage in percentage points', () => {
    const ds = miniDataset({ vs: [[AXE, PA, 2000, 1150]] });
    const m = ds.matchups!;
    const e = expectedVs(pairBaseline(m, AXE), pairBaseline(m, PA));
    expect(counterAdv(ds, AXE, PA).value).toBeCloseTo((100 * (1150 - 2000 * e)) / (2000 + PAIR_PRIOR), 9);
    expect(counterAdv(ds, PA, AXE).value).toBeCloseTo((100 * (850 - 2000 * (1 - e))) / (2000 + PAIR_PRIOR), 9);
    expect(counterAdv(ds, AXE, PA).value).toBeGreaterThan(4);
    expect(counterAdv(ds, AXE, PA).n).toBe(2000);
  });

  it('takes the pair expectation from the matchup sample, not from the bracket meta', () => {
    // The bracket meta says Zeus is strong, but in the matchup sample everyone is even:
    // an even record against him must not turn into a fake counter.
    const zeusStrongInMeta = miniDataset({}, { [ZEUS]: { n: 10000, w: 5800, pos: [{ n: 0, w: 0 }, { n: 4000, w: 2320 }, { n: 0, w: 0 }, { n: 3000, w: 1740 }, { n: 3000, w: 1740 }] } });
    expect(counterAdv(zeusStrongInMeta, AM, ZEUS).value).toBeCloseTo(0, 9);
    expect(pairBaseline(zeusStrongInMeta.matchups!, ZEUS)).toBeCloseTo(0.5, 9);
  });

  it('falls back to other heroes’ records when a hero’s own row is missing', () => {
    // Zeus's own download failed (empty row), but everyone else lost 60% of their games to him.
    const ds = miniDataset({ vs: [AM, AXE, CM, LION, PA].map((x) => [ZEUS, x, 2000, 1200] as [number, number, number, number]) });
    const m = ds.matchups!;
    for (let b = 0; b < m.size; b++) {
      m.vsN[ZEUS * m.size + b] = 0;
      m.vsW[ZEUS * m.size + b] = 0;
    }
    expect(pairBaseline(m, ZEUS)).toBeGreaterThan(0.55);
    // AM lost 60% to Zeus: that is what a 60%-winrate hero should do to an average one, so no counter signal.
    expect(Math.abs(counterAdv(ds, AM, ZEUS).value)).toBeLessThan(2);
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
    const m = ds.matchups!;
    const e = expectedWith(pairBaseline(m, CM, 'with'), pairBaseline(m, AM, 'with'));
    expect(synergy(ds, CM, AM).value).toBeCloseTo((100 * (1100 - 2000 * e)) / (2000 + PAIR_PRIOR), 9);
    expect(synergy(ds, CM, AM).value).toBeGreaterThan(2);
    expect(synergy(ds, AM, CM).value).toBeCloseTo(synergy(ds, CM, AM).value, 9);
    // Same-team records do not move the head-to-head baselines.
    expect(pairBaseline(m, CM, 'vs')).toBeCloseTo(0.5, 9);
  });

  it('accounts for overall strength in the expectation', () => {
    expect(expectedVs(0.5, 0.5)).toBeCloseTo(0.5);
    expect(expectedVs(0.55, 0.45)).toBeGreaterThan(0.55);
    expect(expectedWith(0.5, 0.5)).toBeCloseTo(0.5);
    expect(expectedWith(0.55, 0.55)).toBeGreaterThan(0.55);
    // Zeus beats everyone except AM, who only goes even with him: that is an advantage for AM.
    const strong = miniDataset({ vs: [AXE, CM, LION, PA].map((x) => [ZEUS, x, 2000, 1200] as [number, number, number, number]) });
    expect(pairBaseline(strong.matchups!, ZEUS)).toBeGreaterThan(0.55);
    expect(counterAdv(strong, AM, ZEUS).value).toBeGreaterThan(0);
    expect(winrate(strong, ZEUS)).toBeCloseTo(0.5, 2);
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
