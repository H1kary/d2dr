// Every STRATZ GraphQL query lives here, so a schema change is fixed in one file.
// Field names follow the public STRATZ schema (heroStats.heroVsHeroMatchup / heroStats.stats).
import type { Bracket } from '../types';

/** Our brackets map 1:1 onto STRATZ RankBracketBasicEnum values. */
export const STRATZ_BRACKET: Record<Bracket, string> = {
  ALL: 'ALL',
  HERALD_GUARDIAN: 'HERALD_GUARDIAN',
  CRUSADER_ARCHON: 'CRUSADER_ARCHON',
  LEGEND_ANCIENT: 'LEGEND_ANCIENT',
  DIVINE_IMMORTAL: 'DIVINE_IMMORTAL',
};

/** Cheapest query that still needs a valid token. */
export const TOKEN_CHECK_QUERY = '{ heroStats { stats(heroIds: [1], bracketBasicIds: [ALL]) { heroId matchCount } } }';

/** Games and wins of every hero at every position for one bracket (current week). */
export function metaQuery(bracket: Bracket): string {
  return `{ heroStats { stats(bracketBasicIds: [${STRATZ_BRACKET[bracket]}], groupByPosition: true) { heroId position matchCount winCount } } }`;
}

const PAIR = 'heroId1 heroId2 matchCount winCount';
const DRYAD = `heroId vs { ${PAIR} } with { ${PAIR} }`;

/** Head-to-head and same-team records for several heroes at once, one alias per hero. */
export function matchupBatchQuery(heroIds: number[], bracket: Bracket): string {
  const b = STRATZ_BRACKET[bracket];
  const fields = heroIds
    .map((id) => `h${id}: heroVsHeroMatchup(heroId: ${id}, bracketBasicIds: [${b}], take: 200) { advantage { ${DRYAD} } disadvantage { ${DRYAD} } }`)
    .join(' ');
  return `{ heroStats { ${fields} } }`;
}
