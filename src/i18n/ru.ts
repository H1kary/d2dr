import type { Attr, AutoStatus, Bracket, Pos, Team } from '../types';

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

/** Short status of the automatic pick detection for the top bar, with a longer explanation for the tooltip. */
export function autoStatusText(s: AutoStatus): { text: string; hint: string; tone: 'ok' | 'idle' | 'warn' } | null {
  switch (s.kind) {
    // In the browser build the settings explain it; no need for a chip.
    case 'off':
    case 'unsupported':
      return null;
    case 'error':
      return { text: 'GSI не запустился', hint: s.message, tone: 'warn' };
    case 'waiting':
      return {
        text: 'GSI: ждём Dota 2',
        hint: 'Данные от игры не приходят. Установите конфиг GSI в настройках и перезапустите Dota 2.',
        tone: 'idle',
      };
    case 'idle':
      return { text: 'GSI: подключено', hint: 'Пики начнут считываться на стадии выбора героев', tone: 'ok' };
    case 'reading':
      if (!s.side) return { text: 'GSI: команда не определена', hint: 'Не удалось понять, за какую команду вы играете', tone: 'warn' };
      if (s.unknown > 0) {
        return {
          text: `GSI: не распознано ${s.unknown}`,
          hint:
            'Портрет героя в наборе предметов может отличаться от стандартного, а новых героев d2dr узнает только ' +
            'после обновления: добавьте такого героя вручную',
          tone: 'warn',
        };
      }
      return { text: 'GSI: читаем пики', hint: 'Пики с верхней полосы экрана попадают в драфт автоматически', tone: 'ok' };
    case 'covered':
      return {
        text: 'GSI: Dota 2 не на экране',
        hint: 'Окно игры свёрнуто или закрыто другим окном. Пики продолжат считываться, когда вы вернётесь в игру.',
        tone: 'idle',
      };
    case 'not-found':
      return {
        text: 'GSI: пики на экране не найдены',
        hint:
          'Верхняя полоса с героями не нашлась там, где ожидалось. Распознавание откалибровано на экранах 16:9 и ' +
          'игре во весь экран. Сохраните диагностику в настройках d2dr — по ней можно поправить разметку.',
        tone: 'warn',
      };
    case 'blank':
      return {
        text: 'Захват: чёрный кадр',
        hint:
          'Захват экрана не видит игру. Попробуйте режим «Окно без рамки» (Настройки Dota 2 → Видео) и сохраните ' +
          'диагностику в настройках d2dr: по ней видно, что именно приходит с экрана.',
        tone: 'warn',
      };
    case 'capture-error':
      return { text: 'Захват экрана не работает', hint: s.message, tone: 'warn' };
  }
}
