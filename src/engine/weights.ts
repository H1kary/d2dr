import type { Weights } from '../types';

export const DEFAULT_WEIGHTS: Weights = {
  counter: 1,
  synergy: 0.7,
  meta: 0.8,
  posFit: 1,
  composition: 1,
  comfort: 0,
};

/** Comfort counts only once the user has linked their Steam account. */
export const COMFORT_WEIGHT_WITH_ACCOUNT = 0.5;

export const WEIGHT_MIN = 0;
export const WEIGHT_MAX = 2;

export function normalizeWeights(w: Partial<Weights>): Weights {
  const out = { ...DEFAULT_WEIGHTS };
  for (const k of Object.keys(out) as (keyof Weights)[]) {
    const v = w[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, v));
  }
  return out;
}
