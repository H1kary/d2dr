// Prints the top and bottom heroes for every trait so the heuristics can be eyeballed after regeneration.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hero, HeroTraits } from '../src/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const heroes = JSON.parse(readFileSync(join(ROOT, 'src/data/static/heroes.json'), 'utf8')) as Hero[];
const traits = JSON.parse(readFileSync(join(ROOT, 'src/data/static/hero_traits.json'), 'utf8')) as Record<number, HeroTraits>;
const N = Number(process.argv[2] ?? 12);

const rows = heroes.map((h) => ({ name: h.name, t: traits[h.id]! }));
const metrics: [string, (t: HeroTraits) => number][] = [
  ['control', (t) => t.control],
  ['hardSeconds', (t) => t.hardSeconds],
  ['bkbPierce', (t) => t.bkbPierce],
  ['magical+pure share', (t) => t.dmg.mag + t.dmg.pure],
  ['pure share', (t) => t.dmg.pure],
  ['initiation', (t) => t.initiation],
  ['save', (t) => t.save],
  ['waveclear', (t) => t.waveclear],
  ['durability', (t) => t.durability],
  ['sustain', (t) => t.sustain],
  ['dispel', (t) => t.dispel],
  ['lateness', (t) => t.lateness],
];

for (const [label, f] of metrics) {
  const s = [...rows].sort((a, b) => f(b.t) - f(a.t));
  const fmt = (r: (typeof rows)[number]) => `${r.name} ${f(r.t).toFixed(2)}`;
  console.log(`\n== ${label}\n  top: ${s.slice(0, N).map(fmt).join(', ')}\n  low: ${s.slice(-N).map(fmt).join(', ')}`);
}

const which = process.argv[3];
if (which) {
  const h = heroes.find((x) => x.name.toLowerCase().includes(which.toLowerCase()));
  if (h) console.log('\n', h.name, JSON.stringify(traits[h.id], null, 1));
}
