import type { Component, Dataset, HeroId, Pos, Reason } from '../types';
import type { QualityPart } from './composition';

/** "+3,4%" — signed percentage points with a Russian decimal comma. */
export function fmtPp(v: number): string {
  const s = Math.abs(v).toFixed(1).replace('.', ',');
  return `${v >= 0 ? '+' : '−'}${s}%`;
}

export function fmtGames(n: number): string {
  return `${Math.round(n).toLocaleString('ru-RU')} ${plural(n, 'игра', 'игры', 'игр')}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = Math.round(n) % 10;
  const m100 = Math.round(n) % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const name = (ds: Dataset, id: HeroId) => ds.heroById.get(id)?.name ?? `#${id}`;

export function counterReason(ds: Dataset, enemy: HeroId, raw: number, n: number, weighted: number): Reason | null {
  if (Math.abs(raw) < 0.8) return null;
  const text = raw > 0
    ? `Контрит ${name(ds, enemy)}: ${fmtPp(raw)} (${fmtGames(n)})`
    : `Слаб против ${name(ds, enemy)}: ${fmtPp(raw)} (${fmtGames(n)})`;
  return { text, value: weighted, component: 'counter' };
}

export function synergyReason(ds: Dataset, ally: HeroId, raw: number, weighted: number): Reason | null {
  if (Math.abs(raw) < 0.8) return null;
  const text = raw > 0
    ? `Синергия с ${name(ds, ally)}: ${fmtPp(raw)}`
    : `Плохо сочетается с ${name(ds, ally)}: ${fmtPp(raw)}`;
  return { text, value: weighted, component: 'synergy' };
}

export function metaReason(pos: Pos, raw: number, weighted: number, hasPositions: boolean): Reason | null {
  const wr = (50 + raw).toFixed(1).replace('.', ',');
  const where = hasPositions ? ` на поз. ${pos}` : '';
  if (raw >= 1.2) return { text: `Сильный в мете${where}: ${wr}% побед`, value: weighted, component: 'meta' };
  if (raw <= -1.5) return { text: `Слабый винрейт${where}: ${wr}%`, value: weighted, component: 'meta' };
  return null;
}

export function posFitReason(pos: Pos, share: number, weighted: number): Reason | null {
  if (share >= 0.2) return null;
  return { text: `Редко играют на поз. ${pos} (${Math.round(share * 100)}% игр)`, value: weighted, component: 'posFit' };
}

export interface CompositionContext {
  allyPhys: number;
  allyMagic: number;
  hardSeconds: number;
  controlNames: string[];
  bkbNames: string[];
}

export function compositionReasons(parts: Record<QualityPart, number>, weight: number, ctx: CompositionContext): Reason[] {
  const out: Reason[] = [];
  const add = (part: QualityPart, text: string, min = 0.25) => {
    const v = parts[part] * weight;
    if (Math.abs(v) >= min) out.push({ text, value: v, component: 'composition' });
  };
  if (parts.control > 0) {
    const what = ctx.controlNames.length ? ` (${ctx.controlNames.join(', ')})` : '';
    add('control', ctx.hardSeconds > 0 ? `Добавляет контроль: ${ctx.hardSeconds.toFixed(1).replace('.', ',')} с${what}` : `Добавляет контроль${what}`);
  }
  if (parts.initiation > 0) add('initiation', 'Даёт команде инициацию');
  if (parts.frontline > 0) add('frontline', 'Добавляет живучести на передней линии');
  if (parts.save > 0) add('save', 'Может спасать союзников');
  if (parts.waveclear > 0) add('waveclear', 'Чистит волны и защищает от пуша');
  if (parts.bkb > 0) add('bkb', `Контроль сквозь BKB${ctx.bkbNames.length ? `: ${ctx.bkbNames.join(', ')}` : ''}`);
  if (parts.damage > 0) {
    const lacking = ctx.allyPhys > ctx.allyMagic ? 'магического' : 'физического';
    const share = Math.round(Math.max(ctx.allyPhys, ctx.allyMagic) * 100);
    add('damage', `Команде не хватает ${lacking} урона (сейчас ${share}% ${lacking === 'магического' ? 'физ.' : 'маг.'})`);
  }
  if (parts.damage < 0) add('damage', 'Перекос по типу урона: противнику легче собрать защиту');
  if (parts.melee < 0) add('melee', 'Слишком много героев ближнего боя');
  if (parts.timing < 0) add('timing', 'Не совпадает по таймингу силы с командой');
  return out;
}

export function comfortReason(games: number, wins: number, weighted: number): Reason | null {
  if (games === 0) return null;
  const wr = Math.round((wins / games) * 100);
  return { text: `Ваша статистика: ${fmtGames(games)}, ${wr}% побед`, value: weighted, component: 'comfort' };
}

export function sortReasons(reasons: Reason[]): Reason[] {
  return [...reasons].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

export const COMPONENT_LABEL: Record<Component, string> = {
  counter: 'Контрпик',
  synergy: 'Синергия',
  meta: 'Мета',
  posFit: 'Позиция',
  composition: 'Состав',
  comfort: 'Комфорт',
};
