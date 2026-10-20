import type { Dataset, Hero, HeroId, HeroTraits, MatchupMatrix, MetaStats } from '../types';

export function buildDataset(
  heroes: Hero[],
  traits: Record<HeroId, HeroTraits>,
  meta: MetaStats,
  matchups: MatchupMatrix | null,
): Dataset {
  return { heroes, heroById: new Map(heroes.map((h) => [h.id, h])), traits, meta, matchups };
}

export function emptyMatrix(maxId: number, source: MatchupMatrix['source'], bracket: MatchupMatrix['bracket'], asOf: string): MatchupMatrix {
  const size = maxId + 1;
  const zeros = () => new Array<number>(size * size).fill(0);
  return { size, vsN: zeros(), vsW: zeros(), withN: zeros(), withW: zeros(), source, bracket, asOf };
}
