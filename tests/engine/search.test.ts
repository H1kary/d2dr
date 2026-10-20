import { describe, expect, it } from 'vitest';
import heroesJson from '../../src/data/static/heroes.json';
import { buildIndex, searchHeroes, toCyrillicLayout, toLatinLayout } from '../../src/engine/search';
import type { Hero } from '../../src/types';

const index = buildIndex(heroesJson as Hero[]);
const first = (q: string) => searchHeroes(index, q)[0]?.key;

describe('hero search', () => {
  it('finds heroes by Russian nicknames', () => {
    expect(first('пудж')).toBe('pudge');
    expect(first('ам')).toBe('antimage');
    expect(first('войд')).toBe('faceless_void');
    expect(first('сф')).toBe('nevermore');
    expect(first('Инвок')).toBe('invoker');
  });

  it('finds heroes by English names, keys and initials', () => {
    expect(first('pudge')).toBe('pudge');
    expect(first('Shadow Fiend')).toBe('nevermore');
    expect(first('qop')).toBe('queenofpain');
    expect(first('np')).toBe('furion');
    expect(first('kotl')).toBe('keeper_of_the_light');
    expect(first('zeus')).toBe('zuus');
  });

  it('understands the wrong keyboard layout', () => {
    expect(toLatinLayout('згвпу')).toBe('pudge');
    expect(toCyrillicLayout('gel;')).toBe('пудж');
    expect(first('згвпу')).toBe('pudge');
    expect(first('gel;')).toBe('pudge');
  });

  it('matches prefixes and substrings, and returns everything for an empty query', () => {
    expect(searchHeroes(index, 'crys').map((h) => h.key)).toContain('crystal_maiden');
    expect(searchHeroes(index, 'maiden').map((h) => h.key)).toContain('crystal_maiden');
    expect(searchHeroes(index, '').length).toBe(heroesJson.length);
    expect(searchHeroes(index, 'zzzqqq')).toEqual([]);
  });

  it('does not match everyone on letters that convert to punctuation', () => {
    for (const q of ['ж', 'х', 'б', 'ю', 'э', 'бэ']) expect(searchHeroes(index, q).length, q).toBeLessThan(40);
    expect(first('б')).toBe('bane');
  });
});
