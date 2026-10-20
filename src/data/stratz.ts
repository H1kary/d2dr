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
  timeoutMs?: number;
}

/** Shared by every client with the same token, so parallel downloads still respect the gap. */
const lastCall = new Map<string, number>();
const MAX_RETRY_AFTER_S = 60;

const gqlEnvelope = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

const short = (s: string) => (s.length > 200 ? `${s.slice(0, 200)}…` : s);

function isCloudflareBlock(res: Response, text: string): boolean {
  return res.headers.get('cf-mitigated') === 'challenge' || /<html|just a moment|cf-chl|cloudflare/i.test(text);
}

/** POST with one deadline covering both the response headers and the body. */
async function post(client: StratzClient, query: string): Promise<{ res: Response; text: string }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), client.timeoutMs ?? 30_000);
  try {
    const res = await client.fetcher(client.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${client.token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'STRATZ_API',
        // Dropped by the desktop http plugin: Cloudflare in front of STRATZ dislikes app origins.
        Origin: '',
      },
      body: JSON.stringify({ query }),
      signal: abort.signal,
    });
    return { res, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

/** One GraphQL request with retries on rate limits and server hiccups. */
export async function stratzQuery(client: StratzClient, query: string): Promise<unknown> {
  const sleep = client.sleep ?? realSleep;
  const gap = client.minIntervalMs ?? 350;
  const limiterKey = `${client.url}|${client.token}`;
  let netTries = 0;
  let rateTries = 0;
  let serverTries = 0;
  for (;;) {
    const wait = (lastCall.get(limiterKey) ?? 0) + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall.set(limiterKey, Date.now());

    let res: Response;
    let text: string;
    try {
      ({ res, text } = await post(client, query));
    } catch (e) {
      if (netTries++ < 2) {
        await sleep(1000 * netTries);
        continue;
      }
      throw new StratzError(`Нет связи со STRATZ: ${short((e as Error).message)}`, 'network');
    }

    if (res.status === 401 || res.status === 403) {
      if (isCloudflareBlock(res, text)) {
        throw new StratzError('Cloudflare не пропускает запрос к STRATZ (токен тут ни при чём). Попробуйте позже', 'network');
      }
      throw new StratzError('STRATZ отклонил токен: проверьте его в настройках', 'auth');
    }
    if (res.status === 429) {
      if (rateTries++ < 4) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, MAX_RETRY_AFTER_S) : 2 * 2 ** rateTries;
        await sleep(seconds * 1000);
        continue;
      }
      throw new StratzError('Превышен лимит запросов STRATZ, попробуйте позже', 'rate');
    }
    if (res.status >= 500) {
      // Large batched queries can time out on the server: let the caller shrink the batch.
      if (serverTries++ < 1) {
        await sleep(1500);
        continue;
      }
      throw new StratzError(`STRATZ: ошибка сервера ${res.status}`, 'server');
    }

    let body: z.infer<typeof gqlEnvelope>;
    try {
      body = gqlEnvelope.parse(JSON.parse(text));
    } catch {
      if (isCloudflareBlock(res, text)) {
        throw new StratzError('Cloudflare не пропускает запрос к STRATZ. Попробуйте позже', 'network');
      }
      throw new StratzError(`STRATZ вернул не JSON (HTTP ${res.status})`, res.status === 200 ? 'schema' : 'server');
    }
    if (body.errors?.length) {
      const msg = short(body.errors.map((e) => e.message).join('; '));
      if (/complex|too many|depth|timeout|cost/i.test(msg)) throw new StratzError(`STRATZ: ${msg}`, 'complexity');
      // A partial answer: callers validate every field and keep the ones that came back.
      if (body.data && typeof body.data === 'object') return body.data;
      throw new StratzError(`STRATZ: ${msg}`, 'schema');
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
const batchEnvelope = z.object({ heroStats: z.record(z.string(), z.unknown()).nullable().optional() }).nullable();

export interface MatchupProgress {
  done: number;
  total: number;
}

/** Writes one hero's records into the matrix, always from that hero's point of view. */
export function mergeHeroMatchups(m: MatchupMatrix, hero: number, data: z.infer<typeof heroMatchup>): void {
  const lists = [...(data.advantage ?? []), ...(data.disadvantage ?? [])];
  // Opponents' wins are the hero's losses; teammates share their wins, so "with" never flips.
  const put = (n: number[], w: number[], p: z.infer<typeof pair>, flip: boolean) => {
    const [other, wins] = p.heroId1 === hero
      ? [p.heroId2, p.winCount]
      : p.heroId2 === hero ? [p.heroId1, flip ? p.matchCount - p.winCount : p.winCount] : [-1, 0];
    if (other < 0 || other >= m.size || hero >= m.size || other === hero) return;
    n[hero * m.size + other] = p.matchCount;
    w[hero * m.size + other] = wins;
  };
  for (const d of lists) {
    for (const p of d.vs ?? []) put(m.vsN, m.vsW, p, true);
    for (const p of d.with ?? []) put(m.withN, m.withW, p, false);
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
  const matrix = emptyMatrix(Math.max(0, ...heroIds), 'stratz', bracket, asOf);
  const missing: number[] = [];
  let batch = initialBatch;
  let failuresInRow = 0;
  let i = 0;
  while (i < heroIds.length) {
    const ids = heroIds.slice(i, i + batch);
    try {
      const raw = await stratzQuery(client, matchupBatchQuery(ids, bracket));
      const data = batchEnvelope.safeParse(raw);
      for (const id of ids) {
        const parsed = heroMatchup.safeParse(data.success ? data.data?.heroStats?.[`h${id}`] : undefined);
        if (parsed.success && parsed.data) mergeHeroMatchups(matrix, id, parsed.data);
        else missing.push(id);
      }
      i += ids.length;
      failuresInRow = 0;
      onProgress?.({ done: i, total: heroIds.length });
    } catch (e) {
      const kind = e instanceof StratzError ? e.kind : 'network';
      if (kind === 'auth' || kind === 'rate' || kind === 'network') throw e;
      if (batch > 1) {
        // Too heavy, or one hero breaks the whole batch: retry the same heroes in smaller groups.
        batch = Math.max(1, Math.floor(batch / 2));
        continue;
      }
      // Several single heroes in a row failing means STRATZ itself is down: give up quickly.
      if (++failuresInRow >= 3) throw e;
      missing.push(...ids);
      i += ids.length;
      onProgress?.({ done: i, total: heroIds.length });
    }
  }
  return { matrix, missing };
}
