// Generates src/data/static/{heroes,hero_traits}.json from the dota2.com datafeed and OpenDota,
// then applies hand-made fixes from data-src/overrides.json.
// Raw downloads are cached in scripts/.cache; delete it to refetch after a patch.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Attr, Hero, HeroTraits, RoleLevels } from '../src/types';
import { computeTraits, type DfHero, type DurationBin } from './traits';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts/.cache');
const OUT = join(ROOT, 'src/data/static');
const UA = 'Mozilla/5.0 (d2dr static data generator)';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cached<T>(file: string, url: string, delayMs = 300): Promise<T> {
  const path = join(CACHE, file);
  if (!existsSync(path)) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    writeFileSync(path, await res.text());
    await sleep(delayMs);
  }
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

interface DfHeroListEntry {
  id: number;
  name: string;
  name_english_loc: string;
}

const ATTR: Record<number, Attr> = { 0: 'str', 1: 'agi', 2: 'int', 3: 'all' };

type Override = Partial<Omit<HeroTraits, 'origin'>> & { note?: string };

async function main() {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const list = await cached<{ result: { data: { heroes: DfHeroListEntry[] } } }>(
    'df_herolist.json',
    'https://www.dota2.com/datafeed/herolist?language=english',
  );
  const odHeroes = await cached<Record<string, { id: number; attack_type: string }>>(
    'od_heroes.json',
    'https://api.opendota.com/api/constants/heroes',
  );
  const aliases = JSON.parse(readFileSync(join(ROOT, 'data-src/aliases.ru.json'), 'utf8')) as Record<string, string[]>;
  const overrides = JSON.parse(readFileSync(join(ROOT, 'data-src/overrides.json'), 'utf8')) as Record<string, Override>;

  const entries = [...list.result.data.heroes].sort((a, b) => a.id - b.id);
  const raw: { entry: DfHeroListEntry; hero: DfHero; durations: DurationBin[] }[] = [];
  for (const entry of entries) {
    const df = await cached<{ result: { data: { heroes: DfHero[] } } }>(
      `df_hero_${entry.id}.json`,
      `https://www.dota2.com/datafeed/herodata?language=english&hero_id=${entry.id}`,
    );
    const durations = await cached<DurationBin[]>(
      `od_dur_${entry.id}.json`,
      `https://api.opendota.com/api/heroes/${entry.id}/durations`,
      1100,
    );
    const hero = df.result.data.heroes[0];
    if (!hero) throw new Error(`no datafeed entry for hero ${entry.id}`);
    raw.push({ entry, hero, durations });
  }

  // Durability percentile: effective HP at level 1 plus strength growth.
  const ehp = raw.map(({ hero }) => hero.max_health * (1 + 0.06 * hero.armor) + 400 * hero.str_gain);
  const sorted = [...ehp].sort((a, b) => a - b);
  const percentile = (v: number) => sorted.indexOf(v) / (sorted.length - 1);

  const heroes: Hero[] = [];
  const traits: Record<number, HeroTraits> = {};
  const unusedOverrides = new Set(Object.keys(overrides));

  raw.forEach(({ entry, hero, durations }, i) => {
    const key = entry.name.replace('npc_dota_hero_', '');
    const roles = [...hero.role_levels.slice(0, 9)] as RoleLevels;
    while (roles.length < 9) roles.push(0);
    const od = Object.values(odHeroes).find((h) => h.id === entry.id);
    const attack = od ? (od.attack_type === 'Melee' ? 'melee' : 'ranged') : hero.attack_capability === 1 ? 'melee' : 'ranged';

    const heroAliases = aliases[key];
    if (!heroAliases) console.warn(`! no Russian aliases for ${key}`);
    heroes.push({
      id: entry.id,
      key,
      name: entry.name_english_loc,
      aliases: heroAliases ?? [],
      attr: ATTR[hero.primary_attr] ?? 'all',
      attack,
      roleLevels: roles,
      complexity: hero.complexity,
    });

    let t = computeTraits(hero, roles, percentile(ehp[i]!), durations);
    const ov = overrides[key];
    if (ov) {
      unusedOverrides.delete(key);
      const { note: _note, dmg, ...rest } = ov;
      t = { ...t, ...rest, dmg: dmg ? { ...t.dmg, ...dmg } : t.dmg, origin: 'override' };
    }
    traits[entry.id] = t;
  });

  for (const key of unusedOverrides) console.warn(`! override for unknown hero "${key}"`);

  writeFileSync(join(OUT, 'heroes.json'), JSON.stringify(heroes, null, 1) + '\n');
  writeFileSync(join(OUT, 'hero_traits.json'), JSON.stringify(traits, null, 1) + '\n');
  console.log(`heroes: ${heroes.length}, overrides applied: ${Object.keys(overrides).length - unusedOverrides.size}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
