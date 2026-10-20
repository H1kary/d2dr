import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../src/data/http';
import {
  checkStratzToken, fetchStratzMatchups, fetchStratzMeta, StratzError, stratzQuery, type StratzClient,
} from '../../src/data/stratz';

type Handler = (body: string, init: RequestInit) => Response;

function fakeClient(handlers: Handler[]) {
  const calls: { body: string; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  const fetcher: Fetcher = async (_url, init) => {
    const body = String(init?.body ?? '');
    calls.push({ body, headers: init?.headers as Record<string, string> });
    const h = handlers[Math.min(calls.length - 1, handlers.length - 1)]!;
    return h(body, init!);
  };
  const client: StratzClient = { token: 'tok', url: 'https://stratz.test/graphql', fetcher, minIntervalMs: 0, sleep: async (ms) => void sleeps.push(ms) };
  return { client, calls, sleeps };
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('stratzQuery', () => {
  it('sends the token and the User-Agent STRATZ requires', async () => {
    const { client, calls } = fakeClient([() => json({ data: { ok: 1 } })]);
    expect(await stratzQuery(client, '{ x }')).toEqual({ ok: 1 });
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    expect(calls[0]!.headers['User-Agent']).toBe('STRATZ_API');
    expect(JSON.parse(calls[0]!.body)).toEqual({ query: '{ x }' });
  });

  it('classifies failures', async () => {
    const kind = async (h: Handler) => {
      const { client } = fakeClient([h]);
      try {
        await stratzQuery(client, '{ x }');
        return 'ok';
      } catch (e) {
        return (e as StratzError).kind;
      }
    };
    expect(await kind(() => new Response('denied', { status: 403 }))).toBe('auth');
    expect(await kind(() => new Response('<html>Just a moment...</html>', { status: 200 }))).toBe('network');
    expect(await kind(() => new Response('not json at all', { status: 200 }))).toBe('schema');
    expect(await kind(() => json({ errors: [{ message: 'Query is too complex' }] }))).toBe('complexity');
    expect(await kind(() => json({ errors: [{ message: 'Cannot query field "foo"' }] }))).toBe('schema');
    expect(await kind(() => new Response('oops', { status: 502 }))).toBe('server');
  });

  it('waits and retries on rate limits', async () => {
    const { client, calls, sleeps } = fakeClient([
      () => new Response('slow down', { status: 429, headers: { 'retry-after': '3' } }),
      () => json({ data: { ok: true } }),
    ]);
    expect(await stratzQuery(client, '{ x }')).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
    expect(sleeps).toContain(3000);
  });

  it('tells a Cloudflare block apart from a bad token', async () => {
    const { client } = fakeClient([() => new Response('<html><title>Just a moment...</title></html>', { status: 403 })]);
    await expect(stratzQuery(client, '{ x }')).rejects.toMatchObject({ kind: 'network', message: expect.stringContaining('Cloudflare') });
  });

  it('caps Retry-After and keeps partial answers', async () => {
    const slow = fakeClient([
      () => new Response('', { status: 429, headers: { 'retry-after': '86400' } }),
      () => json({ data: { ok: 1 }, errors: [{ message: 'Field "h7" failed' }] }),
    ]);
    expect(await stratzQuery(slow.client, '{ x }')).toEqual({ ok: 1 });
    expect(Math.max(...slow.sleeps)).toBe(60_000);
  });

  it('gives up after repeated rate limits', async () => {
    const { client } = fakeClient([() => new Response('', { status: 429 })]);
    await expect(stratzQuery(client, '{ x }')).rejects.toMatchObject({ kind: 'rate' });
  });

  it('reports token problems in plain words', async () => {
    const bad = fakeClient([() => new Response('', { status: 401 })]);
    expect(await checkStratzToken(bad.client)).toEqual({ ok: false, message: expect.stringContaining('токен') });
    const good = fakeClient([() => json({ data: { heroStats: { stats: [] } } })]);
    expect(await checkStratzToken(good.client)).toEqual({ ok: true });
  });
});

describe('fetchStratzMeta', () => {
  it('sums games per position and ignores unknown positions', async () => {
    const stats: { heroId: number; position: string; matchCount: number; winCount: number }[] = [];
    for (let id = 1; id <= 60; id++) {
      stats.push({ heroId: id, position: 'POSITION_1', matchCount: 100, winCount: 55 });
      stats.push({ heroId: id, position: 'POSITION_5', matchCount: 300, winCount: 140 });
      stats.push({ heroId: id, position: 'UNKNOWN', matchCount: 999, winCount: 999 });
    }
    const { client } = fakeClient([() => json({ data: { heroStats: { stats } } })]);
    const meta = await fetchStratzMeta(client, 'LEGEND_ANCIENT', '2026-10-20');
    expect(meta.hasPositions).toBe(true);
    expect(meta.heroes[7]).toEqual({
      n: 400, w: 195,
      pos: [{ n: 100, w: 55 }, { n: 0, w: 0 }, { n: 0, w: 0 }, { n: 0, w: 0 }, { n: 300, w: 140 }],
    });
  });

  it('rejects an answer with almost no heroes', async () => {
    const { client } = fakeClient([() => json({ data: { heroStats: { stats: [{ heroId: 1, position: 'POSITION_1', matchCount: 1, winCount: 1 }] } } })]);
    await expect(fetchStratzMeta(client, 'ALL', '')).rejects.toMatchObject({ kind: 'schema' });
  });
});

describe('fetchStratzMatchups', () => {
  const heroBlock = (id: number) => ({
    advantage: [{ heroId: id, vs: [{ heroId1: id, heroId2: 99, matchCount: 1000, winCount: 560 }], with: [{ heroId1: id, heroId2: 98, matchCount: 500, winCount: 270 }] }],
    // Same pair reported from the other side: must be flipped to this hero's wins.
    disadvantage: [{ heroId: id, vs: [{ heroId1: 97, heroId2: id, matchCount: 800, winCount: 500 }], with: [] }],
  });

  it('batches heroes, halves the batch when STRATZ refuses, and merges both lists', async () => {
    const seenBatches: number[] = [];
    const { client } = fakeClient([
      (body) => {
        const ids = [...body.matchAll(/h(\d+): heroVsHeroMatchup/g)].map((m) => Number(m[1]));
        seenBatches.push(ids.length);
        if (ids.length > 2) return json({ errors: [{ message: 'Query is too complex' }] });
        return json({ data: { heroStats: Object.fromEntries(ids.map((id) => [`h${id}`, heroBlock(id)])) } });
      },
    ]);
    const progress: number[] = [];
    const { matrix, missing } = await fetchStratzMatchups(client, 'ALL', [1, 2, 3, 4, 5], '2026-10-20', (p) => progress.push(p.done), 8);
    expect(seenBatches).toEqual([5, 4, 2, 2, 1]);
    expect(missing).toEqual([]);
    expect(progress.at(-1)).toBe(5);
    const at = (arr: number[], a: number, b: number) => arr[a * matrix.size + b];
    // matrix size comes from the largest requested id, so the opponents 97..99 are out of range here
    expect(matrix.size).toBe(6);
    expect(at(matrix.vsN, 1, 2)).toBe(0);
  });

  it('flips records reported from the opponent side', async () => {
    const { client } = fakeClient([
      () => json({ data: { heroStats: { h10: heroBlock(10), h97: { advantage: [], disadvantage: [] }, h98: null, h99: { advantage: [], disadvantage: [] } } } }),
    ]);
    const { matrix, missing } = await fetchStratzMatchups(client, 'ALL', [10, 97, 98, 99], '', undefined, 8);
    const at = (arr: number[], a: number, b: number) => arr[a * matrix.size + b];
    expect(at(matrix.vsN, 10, 99)).toBe(1000);
    expect(at(matrix.vsW, 10, 99)).toBe(560);
    expect(at(matrix.vsN, 10, 97)).toBe(800);
    expect(at(matrix.vsW, 10, 97)).toBe(300);
    expect(at(matrix.withW, 10, 98)).toBe(270);
    // h98 came back null: reported as missing instead of failing everything.
    expect(missing).toEqual([98]);
  });

  it('never flips same-team records', async () => {
    const block = {
      advantage: [{ heroId: 10, vs: [], with: [{ heroId1: 7, heroId2: 10, matchCount: 1000, winCount: 600 }] }],
      disadvantage: [],
    };
    const { client } = fakeClient([() => json({ data: { heroStats: { h10: block } } })]);
    const { matrix } = await fetchStratzMatchups(client, 'ALL', [10], '', undefined, 8);
    expect(matrix.withW[10 * matrix.size + 7]).toBe(600);
  });

  it('keeps the heroes that came back when one alias fails', async () => {
    const { client } = fakeClient([
      () => json({ data: { heroStats: { h1: heroBlock(1), h2: null } }, errors: [{ message: 'Unexpected error resolving h2' }] }),
    ]);
    const { missing } = await fetchStratzMatchups(client, 'ALL', [1, 2], '', undefined, 8);
    expect(missing).toEqual([2]);
  });

  it('gives up quickly when STRATZ keeps failing', async () => {
    const { client, calls } = fakeClient([() => new Response('down', { status: 502 })]);
    await expect(fetchStratzMatchups(client, 'ALL', Array.from({ length: 40 }, (_, i) => i + 1), '', undefined, 8)).rejects.toMatchObject({ kind: 'server' });
    expect(calls.length).toBeLessThan(20);
  });

  it('stops on auth errors instead of skipping heroes', async () => {
    const { client } = fakeClient([() => new Response('', { status: 403 })]);
    await expect(fetchStratzMatchups(client, 'ALL', [1, 2], '')).rejects.toMatchObject({ kind: 'auth' });
  });
});
