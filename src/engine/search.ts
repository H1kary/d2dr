import type { Hero } from '../types';

const RU = 'йцукенгшщзхъфывапролджэячсмитьбю';
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const RU_TO_EN = new Map([...RU].map((c, i) => [c, EN[i]!]));
const EN_TO_RU = new Map([...EN].map((c, i) => [c, RU[i]!]));

/** Text typed with the wrong keyboard layout, re-read in the other one. */
export const toLatinLayout = (s: string) => [...s].map((c) => RU_TO_EN.get(c) ?? c).join('');
export const toCyrillicLayout = (s: string) => [...s].map((c) => EN_TO_RU.get(c) ?? c).join('');

const compact = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-z0-9а-я]/g, '');
const words = (s: string) => s.toLowerCase().replace(/ё/g, 'е').split(/[^a-z0-9а-я]+/).filter(Boolean);

interface Entry {
  hero: Hero;
  full: string[];
  words: string[];
}

export interface HeroIndex {
  entries: Entry[];
}

export function buildIndex(heroes: Hero[]): HeroIndex {
  return {
    entries: heroes.map((hero) => {
      const names = [hero.name, hero.key.replace(/_/g, ' '), ...hero.aliases];
      const nameWords = words(hero.name);
      const initials = nameWords.map((w) => w[0]).join('');
      // "Nature's Prophet" -> "np", not "nsp": drop the possessive "s" word.
      const initialsNoS = words(hero.name.replace(/'s\b/g, '')).map((w) => w[0]).join('');
      return {
        hero,
        full: [...new Set([...names.map(compact), initials, initialsNoS].filter((x) => x.length > 0))],
        words: [...new Set(names.flatMap(words))],
      };
    }),
  };
}

function scoreEntry(e: Entry, q: string): number {
  if (e.full.includes(q)) return 100;
  if (e.full.some((n) => n.startsWith(q))) return 80;
  if (e.words.some((w) => w.startsWith(q))) return 70;
  if (q.length >= 3 && e.full.some((n) => n.includes(q))) return 50;
  return 0;
}

/** Heroes matching the query, best first; an empty query returns everything alphabetically. */
export function searchHeroes(index: HeroIndex, query: string): Hero[] {
  const q = compact(query);
  const byName = (a: Hero, b: Hero) => a.name.localeCompare(b.name);
  if (!q) return index.entries.map((e) => e.hero).sort(byName);
  // Layout conversion can turn letters into punctuation ("ж" -> ";"), leaving an empty variant
  // that would match every hero.
  const variants = [...new Set([q, compact(toLatinLayout(query.toLowerCase())), compact(toCyrillicLayout(query.toLowerCase()))])].filter(Boolean);
  return index.entries
    .map((e) => ({ hero: e.hero, score: Math.max(...variants.map((v) => scoreEntry(e, v))) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || byName(a.hero, b.hero))
    .map((x) => x.hero);
}
