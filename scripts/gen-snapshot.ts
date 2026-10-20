// Builds src/data/static/snapshot.json: the offline fallback shipped inside the app.
// - matchups: public ranked All Pick games of the last few days (OpenDota explorer, all ranks);
// - meta: OpenDota /heroStats per bracket (positions estimated from role levels).
// About 127 explorer queries at ~6 s each: expect 10-15 minutes. Progress is resumable via scripts/.cache.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import heroesJson from '../src/data/static/heroes.json';
import { emptyMatrix } from '../src/data/dataset';
import { packMatrix } from '../src/data/matrix';
import { ExplorerTimeout, fetchHeroPairs, mergeHeroPairs } from '../src/data/odExplorer';
import { metaFromHeroStats } from '../src/data/opendota';
import type { Bracket, Hero, MetaStats } from '../src/types';
import { BRACKETS } from '../src/types';

const ROOT = join(import.meta.dirname, '..');
const CACHE = join(ROOT, 'scripts/.cache/snapshot');
const heroes = heroesJson as Hero[];
const fetcher = (url: string) => fetch(url, { headers: { 'User-Agent': 'd2dr snapshot generator' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function heroRows(id: number) {
  const file = join(CACHE, `pairs_${id}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (const days of [3, 2, 1]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const rows = await fetchHeroPairs(fetcher, id, days);
        writeFileSync(file, JSON.stringify(rows));
        await sleep(1100);
        return rows;
      } catch (e) {
        if (e instanceof ExplorerTimeout) break;
        console.warn(`  hero ${id}: ${(e as Error).message}, retry`);
        await sleep(5000 * (attempt + 1));
      }
    }
    console.warn(`  hero ${id}: timeout at ${days} days, narrowing the window`);
  }
  throw new Error(`hero ${id}: no data`);
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const asOf = new Date().toISOString().slice(0, 10);
  const matrix = emptyMatrix(Math.max(...heroes.map((h) => h.id)), 'snapshot', 'ALL', asOf);
  const failed: number[] = [];
  for (const [i, h] of heroes.entries()) {
    try {
      mergeHeroPairs(matrix, h.id, await heroRows(h.id));
    } catch (e) {
      failed.push(h.id);
      console.warn((e as Error).message);
    }
    if (i % 10 === 0) console.log(`pairs ${i + 1}/${heroes.length}`);
  }

  const statsRes = await fetcher('https://api.opendota.com/api/heroStats');
  const stats = (await statsRes.json()) as { id: number }[];
  const meta = Object.fromEntries(
    BRACKETS.map((b: Bracket) => [b, { ...metaFromHeroStats(stats, b, heroes, asOf), source: 'snapshot' } satisfies MetaStats]),
  );

  writeFileSync(join(ROOT, 'src/data/static/snapshot.json'), JSON.stringify({ asOf, matchups: packMatrix(matrix), meta }) + '\n');
  console.log(`snapshot ${asOf}: ${heroes.length - failed.length}/${heroes.length} heroes${failed.length ? `, failed: ${failed.join(', ')}` : ''}`);
}

await main();
