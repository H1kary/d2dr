import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, normalizeWeights, WEIGHT_MAX } from '../../src/engine/weights';
import { fmtGames, fmtPp } from '../../src/engine/explain';

describe('weights', () => {
  it('fills missing values with defaults and clamps the rest', () => {
    expect(normalizeWeights({})).toEqual(DEFAULT_WEIGHTS);
    const w = normalizeWeights({ counter: 5, synergy: -1, meta: Number.NaN, comfort: 0.5 });
    expect(w.counter).toBe(WEIGHT_MAX);
    expect(w.synergy).toBe(0);
    expect(w.meta).toBe(DEFAULT_WEIGHTS.meta);
    expect(w.comfort).toBe(0.5);
  });
});

describe('russian formatting', () => {
  it('formats percentage points and game counts', () => {
    expect(fmtPp(3.44)).toBe('+3,4%');
    expect(fmtPp(-2.06)).toBe('−2,1%');
    expect(fmtGames(1)).toBe('1 игра');
    expect(fmtGames(3)).toBe('3 игры');
    expect(fmtGames(11)).toBe('11 игр');
    expect(fmtGames(2140)).toMatch(/^2\s140 игр$/);
  });
});
