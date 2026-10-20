import { z } from 'zod';
import type { Bracket, HeroMeta, MatchupMatrix, MetaStats } from '../types';
import { emptyMatrix } from './dataset';
import { type Fetcher, sleep as realSleep } from './http';
import { matchupBatchQuery, metaQuery, TOKEN_CHECK_QUERY } from './stratz.queries';

export type StratzErrorKind = 'auth' | 'rate' | 'complexity' | 'schema' | 'network' | 'server';

export class StratzError extends Error {
  constructor(message: string, readonly kind: StratzErrorKind) {
    super(message);
    this.name = 'StratzError';
  }
}

export interface StratzClient {
  token: string;
  url: string;
  fetcher: Fetcher;
  sleep?: (ms: number) => Promise<void>;
  /** Minimum gap between requests; STRATZ allows ~20/s but far fewer per minute. */
  minIntervalMs?: number;
}

const lastCall = new WeakMap<StratzClient, number>();

const gqlEnvelope = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

/** One GraphQL request with retries on rate limits and server hiccups. */
export async function stratzQuery(client: StratzClient, query: string): Promise<unknown> {
  const sleep = client.sleep ?? realSleep;
  const gap = client.minIntervalMs ?? 350;
  let attempt = 0;
  for (;;) {
    const wait = (lastCall.get(client) ?? 0) + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall.set(client, Date.now());

    let res: Response;
    try {
      res = await client.fetcher(client.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${client.token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'STRATZ_API',
          // Dropped by the desktop http plugin: Cloudflare in front of STRATZ dislikes app origins.
          Origin: '',
        },
        body: JSON.stringify({ query }),
      });
    } catch (e) {
      if (attempt++ < 2) {
        await sleep(1000 * attempt);
        continue;
      }
      throw new StratzError(`Нет связи со STRATZ: ${(e as Error).message}`, 'network');
    }

    if (res.status === 401 || res.status === 403) {
      throw new StratzError('STRATZ отклонил токен: проверьте его в настройках', 'auth');
    }
    if (res.status === 429) {
      if (attempt++ < 4) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt);
        continue;
      }
      throw new StratzError('Превышен лимит запросов STRATZ, попробуйте позже', 'rate');
    }
    if (res.status >= 500) {
      // Large batched queries can time out on the server: let the caller shrink the batch.
      if (attempt++ < 1) {
        await sleep(1500);
        continue;
      }
      throw new StratzError(`STRATZ: ошибка сервера ${res.status}`, 'server');
    }

    const text = await res.text();
    let body: z.infer<typeof gqlEnvelope>;
    try {
      body = gqlEnvelope.parse(JSON.parse(text));
    } catch {
      // Cloudflare challenge pages are HTML.
      throw new StratzError(`STRATZ вернул не JSON (HTTP ${res.status})`, res.status === 200 ? 'schema' : 'server');
    }
    if (body.errors?.length) {
      const msg = body.errors.map((e) => e.message).join('; ');
      const kind: StratzErrorKind = /complex|too many|depth|timeout|cost/i.test(msg) ? 'complexity' : 'schema';
      throw new StratzError(`STRATZ: ${msg}`, kind);
    }
    if (res.status >= 400) throw new StratzError(`STRATZ: HTTP ${res.status}`, 'schema');
    return body.data;
  }
}

export async function checkStratzToken(client: StratzClient): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await stratzQuery(client, TOKEN_CHECK_QUERY);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

// ---------- meta ----------

const statsRow = z.object({
  heroId: z.number(),
  position: z.string().nullable().optional(),
  matchCount: z.coerce.number(),
  winCount: z.coerce.number(),
});
const metaResponse = z.object({ heroStats: z.object({ stats: z.array(statsRow) }) });

const POSITION_INDEX: Record<string, number> = { POSITION_1: 0, POSITION_2: 1, POSITION_3: 2, POSITION_4: 3, POSITION_5: 4 };

export async function fetchStratzMeta(client: StratzClient, bracket: Bracket, asOf: string): Promise<MetaStats> {
  const parsed = metaResponse.safeParse(await stratzQuery(client, metaQuery(bracket)));
  if (!parsed.success) throw new StratzError('STRATZ: неожиданный формат статистики героев', 'schema');
  const heroes: Record<number, HeroMeta> = {};
  for (const row of parsed.data.heroStats.stats) {
    const idx = row.position ? POSITION_INDEX[row.position] : undefined;
    if (idx === undefined) continue;
    const h = (heroes[row.heroId] ??= { n: 0, w: 0, pos: [0, 1, 2, 3, 4].map(() => ({ n: 0, w: 0 })) as HeroMeta['pos'] });
    h.pos[idx]!.n += row.matchCount;
    h.pos[idx]!.w += row.winCount;
    h.n += row.matchCount;
    h.w += row.winCount;
  }
  if (Object.keys(heroes).length < 50) throw new StratzError('STRATZ вернул слишком мало героев', 'schema');
  return { bracket, asOf, source: 'stratz', hasPositions: true, heroes };
}

// ---------- matchups ----------

const pair = z.object({
  heroId1: z.number(),
  heroId2: z.number(),
  matchCount: z.coerce.number(),
  winCount: z.coerce.number(),
});
const dryad = z.object({
  heroId: z.number().nullable().optional(),
  vs: z.array(pair).nullable().optional(),
  with: z.array(pair).nullable().optional(),
});
const heroMatchup = z.object({
  advantage: z.array(dryad).nullable().optional(),
  disadvantage: z.array(dryad).nullable().optional(),
});

export interface MatchupProgress {
  done: number;
  total: number;
}

/** Writes one hero's records into the matrix, always from that hero's point of view. */
export function mergeHeroMatchups(m: MatchupMatrix, hero: number, data: z.infer<typeof heroMatchup>): void {
  const lists = [...(data.advantage ?? []), ...(data.disadvantage ?? [])];
  const put = (n: number[], w: number[], p: z.infer<typeof pair>) => {
    const [other, wins] = p.heroId1 === hero ? [p.heroId2, p.winCount] : p.heroId2 === hero ? [p.heroId1, p.matchCount - p.winCount] : [-1, 0];
    if (other < 0 || other >= m.size || hero >= m.size || other === hero) return;
    n[hero * m.size + other] = p.matchCount;
    w[hero * m.size + other] = wins;
  };
  for (const d of lists) {
    for (const p of d.vs ?? []) put(m.vsN, m.vsW, p);
    for (const p of d.with ?? []) put(m.withN, m.withW, p);
  }
}

/**
 * Downloads head-to-head and same-team records for all heroes. Heroes are batched into one
 * GraphQL request via aliases; when STRATZ rejects a batch as too heavy the batch is halved.
 * Returns the matrix and the heroes that could not be loaded.
 */
export async function fetchStratzMatchups(
  client: StratzClient,
  bracket: Bracket,
  heroIds: number[],
  asOf: string,
  onProgress?: (p: MatchupProgress) => void,
  initialBatch = 8,
): Promise<{ matrix: MatchupMatrix; missing: number[] }> {
  const matrix = emptyMatrix(Math.max(...heroIds), 'stratz', bracket, asOf);
  const missing: number[] = [];
  let batch = initialBatch;
  let i = 0;
  while (i < heroIds.length) {
    const ids = heroIds.slice(i, i + batch);
    try {
      const data = (await stratzQuery(client, matchupBatchQuery(ids, bracket))) as { heroStats?: Record<string, unknown> } | null;
      for (const id of ids) {
        const parsed = heroMatchup.safeParse(data?.heroStats?.[`h${id}`]);
        if (parsed.success) mergeHeroMatchups(matrix, id, parsed.data);
        else missing.push(id);
      }
      i += ids.length;
      onProgress?.({ done: i, total: heroIds.length });
    } catch (e) {
      const kind = e instanceof StratzError ? e.kind : 'network';
      if ((kind === 'complexity' || kind === 'server') && batch > 1) {
        batch = Math.max(1, Math.floor(batch / 2));
        continue;
      }
      if (kind === 'auth' || kind === 'rate' || kind === 'network') throw e;
      // A single hero keeps failing: skip it rather than losing the whole download.
      missing.push(...ids);
      i += ids.length;
      onProgress?.({ done: i, total: heroIds.length });
    }
  }
  return { matrix, missing };
}
