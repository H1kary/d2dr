import type { Bracket, DataSource, MatchupMatrix } from '../types';
import { emptyMatrix } from './dataset';

/** Sparse form for storage: flat [a, b, vsN, vsW, withN, withW, ...] for every pair with games. */
export interface PackedMatrix {
  size: number;
  source: DataSource;
  bracket: Bracket;
  asOf: string;
  pairs: number[];
}

export function packMatrix(m: MatchupMatrix): PackedMatrix {
  const pairs: number[] = [];
  for (let a = 0; a < m.size; a++) {
    for (let b = 0; b < m.size; b++) {
      const i = a * m.size + b;
      if (m.vsN[i] || m.withN[i]) pairs.push(a, b, m.vsN[i]!, m.vsW[i]!, m.withN[i]!, m.withW[i]!);
    }
  }
  return { size: m.size, source: m.source, bracket: m.bracket, asOf: m.asOf, pairs };
}

export function unpackMatrix(p: PackedMatrix): MatchupMatrix {
  const m = emptyMatrix(p.size - 1, p.source, p.bracket, p.asOf);
  for (let k = 0; k + 5 < p.pairs.length; k += 6) {
    const i = p.pairs[k]! * m.size + p.pairs[k + 1]!;
    m.vsN[i] = p.pairs[k + 2]!;
    m.vsW[i] = p.pairs[k + 3]!;
    m.withN[i] = p.pairs[k + 4]!;
    m.withW[i] = p.pairs[k + 5]!;
  }
  return m;
}

/** Number of heroes that have any head-to-head data. */
export function coveredHeroes(m: MatchupMatrix): number {
  let n = 0;
  for (let a = 0; a < m.size; a++) {
    for (let b = 0; b < m.size; b++) {
      if (m.vsN[a * m.size + b]) {
        n++;
        break;
      }
    }
  }
  return n;
}
