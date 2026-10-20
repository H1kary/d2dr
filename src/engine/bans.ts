import type { Component, Dataset, DraftState, HeroId, Pos, Reason, Suggestion } from '../types';
import { POSITIONS } from '../types';
import { fmtPp, sortReasons } from './explain';
import { draftContext, suggest, type SuggestOptions } from './score';
import { counterAdv, metaAtPos, popularity, posShare, synergy } from './stats';

const DENY_WEIGHT = 0.3;

/**
 * Heroes worth banning: what the enemy would gain by picking them (counters to our picks,
 * synergy with theirs, meta strength at a position they still need) plus how badly they
 * would counter our own best remaining options.
 */
export function suggestBans(ds: Dataset, draft: DraftState, opts: SuggestOptions): Suggestion[] {
  const ctx = draftContext(ds, draft, opts.myPos);
  if (ctx.enemies.length >= 5) return [];
  const w = opts.weights;
  const ourBest = suggest(ds, draft, { ...opts, mode: 'team' }).slice(0, 5).map((s) => s.hero);
  const enemyTargets: Pos[] = ctx.enemyOpen.length ? ctx.enemyOpen : [...POSITIONS];
  const name = (id: HeroId) => ds.heroById.get(id)?.name ?? `#${id}`;
  const emptyDraft = ctx.allies.length === 0 && ctx.enemies.length === 0;

  const out: Suggestion[] = [];
  for (const hero of ds.heroes) {
    if (ctx.taken.has(hero.id)) continue;
    const reasons: Reason[] = [];
    const parts: Record<Component, number> = { counter: 0, synergy: 0, meta: 0, posFit: 0, composition: 0, comfort: 0 };

    for (const a of ctx.allies) {
      const s = counterAdv(ds, hero.id, a);
      parts.counter += s.value * w.counter;
      if (s.value >= 0.8) reasons.push({ text: `Контрит вашего ${name(a)}: ${fmtPp(s.value)}`, value: s.value * w.counter, component: 'counter' });
    }
    for (const e of ctx.enemies) {
      const s = synergy(ds, hero.id, e);
      parts.synergy += s.value * w.synergy;
      if (s.value >= 0.8) reasons.push({ text: `Синергия с их ${name(e)}: ${fmtPp(s.value)}`, value: s.value * w.synergy, component: 'synergy' });
    }

    let bestPos: Pos = enemyTargets[0]!;
    let bestMeta = -Infinity;
    for (const p of enemyTargets) {
      const share = posShare(ds, hero.id, p);
      const v = metaAtPos(ds, hero.id, p).value * w.meta - 6 * Math.max(0, 1 - share / 0.2) * w.posFit;
      if (v > bestMeta) {
        bestMeta = v;
        bestPos = p;
      }
    }
    const meta = metaAtPos(ds, hero.id, bestPos).value;
    parts.meta = meta * w.meta;
    parts.posFit = bestMeta - parts.meta;
    if (meta >= 1.2) reasons.push({ text: `Сильный в мете на поз. ${bestPos}: ${(50 + meta).toFixed(1).replace('.', ',')}%`, value: parts.meta, component: 'meta' });

    if (emptyDraft) {
      // Before any pick, contested popular heroes are the usual first bans.
      const pop = Math.log2(Math.max(0.25, popularity(ds, hero.id)));
      parts.meta += pop;
      if (pop >= 0.6) reasons.push({ text: `Часто пикают: в ${popularity(ds, hero.id).toFixed(1).replace('.', ',')} раза чаще среднего`, value: pop, component: 'meta' });
    } else if (ourBest.length) {
      const denied = ourBest
        .map((c) => ({ c, adv: counterAdv(ds, hero.id, c).value }))
        .filter((x) => x.adv > 0);
      const deny = (DENY_WEIGHT * denied.reduce((s, x) => s + x.adv, 0) / ourBest.length) * w.counter;
      parts.counter += deny;
      if (deny >= 0.3) {
        reasons.push({
          text: `Опасен для ваших лучших вариантов: ${denied.sort((a, b) => b.adv - a.adv).slice(0, 2).map((x) => name(x.c)).join(', ')}`,
          value: deny,
          component: 'counter',
        });
      }
    }

    const total = Object.values(parts).reduce((s, x) => s + x, 0);
    out.push({ hero: hero.id, pos: bestPos, total, parts, reasons: sortReasons(reasons), confidence: 'mid' });
  }
  return out.sort((a, b) => b.total - a.total);
}
