// Checks the live STRATZ API against what the app expects. Run once with a real token:
//   STRATZ_TOKEN=... npm run stratz:probe        (the token is never printed)
// Verifies: the token works, the meta query returns positions, batched matchup aliases are
// accepted, and whose wins winCount holds (symmetry: vsW[a][b] + vsW[b][a] ≈ games).
import heroesJson from '../src/data/static/heroes.json';
import type { Fetcher } from '../src/data/http';
import { checkStratzToken, fetchStratzMatchups, fetchStratzMeta, stratzQuery } from '../src/data/stratz';
import { matchupBatchQuery } from '../src/data/stratz.queries';
import type { Hero } from '../src/types';

const token = process.env.STRATZ_TOKEN?.trim();
if (!token) {
  console.error('Set STRATZ_TOKEN first: STRATZ_TOKEN=... npm run stratz:probe');
  process.exit(2);
}

// Node's fetch would send the empty Origin header literally; the desktop app drops it.
const fetcher: Fetcher = (url, init) => {
  const headers = { ...(init?.headers as Record<string, string>) };
  delete headers.Origin;
  return fetch(url, { ...init, headers });
};
const client = { token, url: 'https://api.stratz.com/graphql', fetcher };
const heroes = heroesJson as Hero[];
let failed = 0;
const check = (ok: boolean, what: string, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${detail ? ` — ${detail}` : ''}`);
};

async function main() {
  const t0 = Date.now();
  const auth = await checkStratzToken(client);
  check(auth.ok, 'token accepted', auth.ok ? '' : auth.message);
  if (!auth.ok) return;

  const meta = await fetchStratzMeta(client, 'ALL', new Date().toISOString().slice(0, 10));
  const ids = Object.keys(meta.heroes).map(Number);
  check(ids.length >= 120, 'meta covers the hero pool', `${ids.length} heroes`);
  const am = meta.heroes[1];
  const share = am ? am.pos.map((p) => Math.round((100 * p.n) / Math.max(1, am.n))) : [];
  check(!!am && share[0]! > 50, 'positions look sane (Anti-Mage mostly pos 1)', share.join('/'));
  const unknown = ids.filter((id) => !heroes.some((h) => h.id === id));
  check(unknown.length === 0, 'no heroes missing from the app', unknown.length ? `new ids: ${unknown.join(', ')}` : '');

  const first8 = heroes.slice(0, 8).map((h) => h.id);
  const raw = (await stratzQuery(client, matchupBatchQuery(first8, 'ALL'))) as { heroStats?: Record<string, { advantage?: { heroId: number; vs: { heroId1: number; heroId2: number }[]; with: unknown[] }[] } | null> };
  const aliases = first8.map((id) => raw.heroStats?.[`h${id}`]);
  check(aliases.every(Boolean), 'batch of 8 aliases accepted', `${aliases.filter(Boolean).length}/8 returned`);
  const block = aliases[0]?.advantage?.[0];
  const vsLen = block?.vs?.length ?? 0;
  check(vsLen >= 100, 'vs list has (almost) every opponent', `${vsLen} entries, with: ${block?.with?.length ?? 0}`);
  const ownFirst = (block?.vs ?? []).filter((p) => p.heroId1 === first8[0]).length;
  check(ownFirst === vsLen, 'heroId1 is the requested hero', `${ownFirst}/${vsLen}`);

  const sample = heroes.slice(0, 16).map((h) => h.id);
  const { matrix: m, missing } = await fetchStratzMatchups(client, 'ALL', sample, '', undefined, 8);
  check(missing.length === 0, 'matchups download without missing heroes', missing.join(', '));
  let pairs = 0;
  let worstVs = 0;
  let worstWith = 0;
  for (const a of sample) {
    for (const b of sample) {
      if (a >= b) continue;
      const n = m.vsN[a * m.size + b]!;
      if (!n) continue;
      pairs++;
      worstVs = Math.max(worstVs, Math.abs(m.vsW[a * m.size + b]! + m.vsW[b * m.size + a]! - n) / n);
      const wn = m.withN[a * m.size + b]!;
      if (wn) worstWith = Math.max(worstWith, Math.abs(m.withW[a * m.size + b]! - m.withW[b * m.size + a]!) / wn);
    }
  }
  check(pairs > 50 && worstVs < 0.02, 'winCount = wins of heroId1 (vs symmetry)', `${pairs} pairs, worst deviation ${(worstVs * 100).toFixed(2)}%`);
  check(worstWith < 0.02, 'same-team wins match from both sides', `worst deviation ${(worstWith * 100).toFixed(2)}%`);
  console.log(`\n${failed ? `${failed} check(s) failed` : 'all checks passed'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main()
  .catch((e) => {
    failed++;
    console.error('FAIL', (e as Error).message);
  })
  .finally(() => process.exit(failed ? 1 : 0));
