// Public-match counters and synergy computed with SQL on OpenDota's explorer
// (table public_matches: radiant_team/dire_team int[], radiant_win, lobby_type, game_mode).
import { z } from 'zod';
import type { MatchupMatrix } from '../types';
import { type Fetcher, OPENDOTA_URL } from './http';

const RANKED = 7;
const ALL_PICK = 22;

/** One query returns both records of a hero: vs every enemy ('v') and with every ally ('w'). */
export function heroPairsSql(hero: number, days: number): string {
  const id = Math.trunc(hero);
  return `WITH s AS (SELECT (radiant_team @> ARRAY[${id}]) AS rad, radiant_win, radiant_team, dire_team FROM public_matches
 WHERE start_time > extract(epoch from now() - interval '${Math.trunc(days)} day')::int AND lobby_type = ${RANKED} AND game_mode = ${ALL_PICK}
 AND (radiant_team @> ARRAY[${id}] OR dire_team @> ARRAY[${id}]))
SELECT 'v' AS k, e AS h, count(*) AS n, sum(CASE WHEN rad = radiant_win THEN 1 ELSE 0 END) AS w
 FROM s, unnest(CASE WHEN rad THEN dire_team ELSE radiant_team END) e GROUP BY e
UNION ALL
SELECT 'w', a, count(*), sum(CASE WHEN rad = radiant_win THEN 1 ELSE 0 END)
 FROM s, unnest(CASE WHEN rad THEN radiant_team ELSE dire_team END) a WHERE a <> ${id} GROUP BY a`;
}

const row = z.object({ k: z.enum(['v', 'w']), h: z.coerce.number(), n: z.coerce.number(), w: z.coerce.number() });
const response = z.object({ rows: z.array(row).nullable().optional(), err: z.unknown().optional() });

export class ExplorerTimeout extends Error {}

export async function fetchHeroPairs(fetcher: Fetcher, hero: number, days: number): Promise<z.infer<typeof row>[]> {
  const res = await fetcher(`${OPENDOTA_URL}/explorer?sql=${encodeURIComponent(heroPairsSql(hero, days))}`);
  const body = response.safeParse(await res.json().catch(() => ({})));
  const err = body.success ? body.data.err : undefined;
  if (err && /timeout/i.test(String(err))) throw new ExplorerTimeout(String(err));
  if (!res.ok || !body.success || err) throw new Error(`OpenDota explorer: HTTP ${res.status} ${String(err ?? '')}`);
  return body.data.rows ?? [];
}

export function mergeHeroPairs(m: MatchupMatrix, hero: number, rows: z.infer<typeof row>[]): void {
  for (const r of rows) {
    if (r.h <= 0 || r.h >= m.size || hero >= m.size || r.h === hero) continue;
    const i = hero * m.size + r.h;
    if (r.k === 'v') {
      m.vsN[i] = r.n;
      m.vsW[i] = r.w;
    } else {
      m.withN[i] = r.n;
      m.withW[i] = r.w;
    }
  }
}
