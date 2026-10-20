import type { Dataset, HeroId, MatchupMatrix, Pos } from '../types';

/** Pseudo-games that pull small pair samples toward "no effect". */
export const PAIR_PRIOR = 300;
/** Pseudo-games that pull a hero's win rate at one position toward its overall win rate. */
export const POS_PRIOR = 200;

const clamp01 = (x: number) => Math.min(0.99, Math.max(0.01, x));
const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Overall win rate of a hero in the selected bracket (0.5 when unknown). */
export function winrate(ds: Dataset, id: HeroId): number {
  const m = ds.meta.heroes[id];
  if (!m || m.n === 0) return 0.5;
  return (m.w + 50) / (m.n + 100);
}

/** Expected win rate of a against b if they had no special interaction (log5 / Bradley–Terry). */
export function expectedVs(wa: number, wb: number): number {
  const a = clamp01(wa);
  const b = clamp01(wb);
  return (a * (1 - b)) / (a * (1 - b) + b * (1 - a));
}

/** Expected win rate of a team containing both a and b, if they did not interact. */
export function expectedWith(wa: number, wb: number): number {
  return sigmoid(logit(clamp01(wa)) + logit(clamp01(wb)));
}

function cell(arr: number[], size: number, a: HeroId, b: HeroId): number {
  if (a >= size || b >= size) return 0;
  return arr[a * size + b] ?? 0;
}

const marginals = new WeakMap<MatchupMatrix, { vs: Float64Array; with: Float64Array }>();

function rowRates(m: MatchupMatrix, nArr: number[], wArr: number[], kind: 'vs' | 'with'): Float64Array {
  const wr = new Float64Array(m.size).fill(0.5);
  for (let a = 0; a < m.size; a++) {
    let n = 0;
    let w = 0;
    let colN = 0;
    let colW = 0;
    for (let b = 0; b < m.size; b++) {
      n += nArr[a * m.size + b] ?? 0;
      w += wArr[a * m.size + b] ?? 0;
      const games = nArr[b * m.size + a] ?? 0;
      colN += games;
      // Seen from the other side: opponents' wins are this hero's losses, teammates share the result.
      colW += kind === 'vs' ? games - (wArr[b * m.size + a] ?? 0) : (wArr[b * m.size + a] ?? 0);
    }
    // A hero whose own records failed to download still has everyone else's records about him.
    if (n > 0) wr[a] = (w + 50) / (n + 100);
    else if (colN > 0) wr[a] = (colW + 50) / (colN + 100);
  }
  return wr;
}

/**
 * A hero's overall win rate inside the matchup sample itself (from the same matrix the pair
 * record comes from). Pair expectations must come from the same games as the pair records:
 * the bracket meta can be a different slice (e.g. the bundled all-ranks snapshot vs a Divine
 * meta), and mixing them biases every matchup.
 */
export function pairBaseline(m: MatchupMatrix, id: HeroId, kind: 'vs' | 'with' = 'vs'): number {
  let rates = marginals.get(m);
  if (!rates) {
    rates = { vs: rowRates(m, m.vsN, m.vsW, 'vs'), with: rowRates(m, m.withN, m.withW, 'with') };
    marginals.set(m, rates);
  }
  return id < m.size ? rates[kind][id]! : 0.5;
}

export interface PairStat {
  /** Shrunk effect in win-rate percentage points. */
  value: number;
  /** Games behind it. */
  n: number;
}

/** How much better hero a does against hero e than their overall win rates predict. */
export function counterAdv(ds: Dataset, a: HeroId, e: HeroId): PairStat {
  const m = ds.matchups;
  if (!m) return { value: 0, n: 0 };
  const n = cell(m.vsN, m.size, a, e);
  const w = cell(m.vsW, m.size, a, e);
  if (n === 0) return { value: 0, n: 0 };
  const expected = expectedVs(pairBaseline(m, a), pairBaseline(m, e));
  return { value: (100 * (w - n * expected)) / (n + PAIR_PRIOR), n };
}

/** How much better heroes a and b do together than their overall win rates predict. */
export function synergy(ds: Dataset, a: HeroId, b: HeroId): PairStat {
  const m = ds.matchups;
  if (!m) return { value: 0, n: 0 };
  const n = cell(m.withN, m.size, a, b);
  const w = cell(m.withW, m.size, a, b);
  if (n === 0) return { value: 0, n: 0 };
  const expected = expectedWith(pairBaseline(m, a, 'with'), pairBaseline(m, b, 'with'));
  return { value: (100 * (w - n * expected)) / (n + PAIR_PRIOR), n };
}

/** Share (0..1) of the hero's games played at position p. */
export function posShare(ds: Dataset, id: HeroId, p: Pos): number {
  const m = ds.meta.heroes[id];
  if (!m) return 0.2;
  const total = m.pos.reduce((s, x) => s + x.n, 0);
  if (total === 0) return 0.2;
  return m.pos[p - 1]!.n / total;
}

/** Win rate at position p shrunk toward the overall win rate, as percentage points above 50%. */
export function metaAtPos(ds: Dataset, id: HeroId, p: Pos): PairStat {
  const m = ds.meta.heroes[id];
  if (!m) return { value: 0, n: 0 };
  const overall = winrate(ds, id);
  const ps = ds.meta.hasPositions ? m.pos[p - 1]! : { n: 0, w: 0 };
  const wr = (ps.w + POS_PRIOR * overall) / (ps.n + POS_PRIOR);
  return { value: 100 * (wr - 0.5), n: ds.meta.hasPositions ? ps.n : m.n };
}

/** Pick rate of the hero in the bracket relative to an average hero (1 = average). */
export function popularity(ds: Dataset, id: HeroId): number {
  const all = Object.values(ds.meta.heroes);
  const avg = all.reduce((s, h) => s + h.n, 0) / Math.max(1, all.length);
  return avg > 0 ? (ds.meta.heroes[id]?.n ?? 0) / avg : 1;
}
