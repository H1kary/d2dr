import type { Attr, Bracket, Pos, Team } from '../types';

export const BRACKET_LABEL: Record<Bracket, string> = {
  ALL: 'Все ранги',
  HERALD_GUARDIAN: 'Рекрут – Страж',
  CRUSADER_ARCHON: 'Рыцарь – Герой',
  LEGEND_ANCIENT: 'Легенда – Властелин',
  DIVINE_IMMORTAL: 'Божество – Титан',
};

export const POS_LABEL: Record<Pos, string> = {
  1: 'Керри',
  2: 'Мид',
  3: 'Хардлейн',
  4: 'Саппорт 4',
  5: 'Саппорт 5',
};

export const ATTR_LABEL: Record<Attr, string> = {
  str: 'Сила',
  agi: 'Ловкость',
  int: 'Интеллект',
  all: 'Универсальные',
};

export const TEAM_LABEL: Record<Team, string> = {
  ally: 'Союзники',
  enemy: 'Враги',
};

export const CONTROL_LABEL: Record<string, string> = {
  stun: 'оглушение',
  hex: 'хекс',
  disable: 'обездвиживание',
  taunt: 'таунт',
  fear: 'страх',
  sleep: 'сон',
  cyclone: 'подброс',
  root: 'рут',
  silence: 'безмолвие',
  disarm: 'обезоруживание',
  slow: 'замедление',
  bash: 'баш',
};

export const SOURCE_LABEL = {
  stratz: 'STRATZ',
  opendota: 'OpenDota',
  snapshot: 'Встроенный снимок',
  mock: 'Демо-данные',
} as const;

export function ruDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}.${m}` : iso;
}
