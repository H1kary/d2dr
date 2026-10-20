import type { Component, Dataset, DraftState, HeroId, Pos, Reason, Suggestion, Weights } from '../types';
import { POSITIONS } from '../types';
import { qualityDelta, teamProfile, type TeamProfile } from './composition';
import {
  comfortReason, compositionReasons, counterReason, metaReason, posFitReason, sortReasons, synergyReason,
} from './explain';
import { inferPositions } from './positions';
import { counterAdv, metaAtPos, posShare, synergy } from './stats';

/** Heroes played at a position in fewer than this share of their games are hidden by default. */
export const MIN_POS_SHARE = 0.03;

export interface ComfortStat {
  games: number;
  wins: number;
}

export interface SuggestOptions {
  /** 'me' scores for the user's own position; 'team' picks the best open position per hero. */
  mode: 'me' | 'team';
  myPos: Pos | null;
  weights: Weights;
  showOffRole?: boolean;
  comfort?: Record<HeroId, ComfortStat> | null;
}

export interface DraftContext {
  allies: HeroId[];
  enemies: HeroId[];
  taken: Set<HeroId>;
  enemyProfile: TeamProfile;
  /** Positions the allied team still needs, after inferring unset ones. */
  allyOpen: Pos[];
  enemyOpen: Pos[];
}

export function draftContext(ds: Dataset, draft: DraftState, myPos: Pos | null): DraftContext {
  const allies = heroesOf(draft.ally);
  const enemies = heroesOf(draft.enemy);
  const reserved = myPos !== null && !draft.ally.some((s) => s.hero !== null && s.pos === myPos) ? myPos : null;
  return {
    allies,
    enemies,
    taken: new Set([...allies, ...enemies, ...draft.bans]),
    enemyProfile: teamProfile(ds, enemies),
    allyOpen: inferPositions(ds, draft.ally, reserved).open,
    enemyOpen: inferPositions(ds, draft.enemy).open,
  };
}

const heroesOf = (slots: DraftState['ally']) => slots.map((s) => s.hero).filter((h): h is HeroId => h !== null);

function comfortPart(stat: ComfortStat | undefined): number {
  if (!stat || stat.games === 0) return 0;
  const experience = Math.min(3, Math.log2(1 + stat.games) / 2);
  const delta = (100 * (stat.wins - stat.games * 0.5)) / (stat.games + 20);
  return Math.max(-3, Math.min(3, experience + delta / 5));
}

/** Scores one hero for one allied position; null when the hero is unavailable. */
export function scoreHero(ds: Dataset, ctx: DraftContext, hero: HeroId, pos: Pos, opts: SuggestOptions): Suggestion | null {
  if (ctx.taken.has(hero) || !ds.heroById.has(hero)) return null;
  const w = opts.weights;
  const reasons: Reason[] = [];
  const raw: Record<Component, number> = { counter: 0, synergy: 0, meta: 0, posFit: 0, composition: 0, comfort: 0 };

  let minN = Infinity;
  for (const e of ctx.enemies) {
    const s = counterAdv(ds, hero, e);
    raw.counter += s.value;
    minN = Math.min(minN, s.n);
    const r = counterReason(ds, e, s.value, s.n, s.value * w.counter);
    if (r) reasons.push(r);
  }
  for (const a of ctx.allies) {
    const s = synergy(ds, hero, a);
    raw.synergy += s.value;
    const r = synergyReason(ds, a, s.value, s.value * w.synergy);
    if (r) reasons.push(r);
  }

  const meta = metaAtPos(ds, hero, pos);
  raw.meta = meta.value;
  const mr = metaReason(pos, meta.value, meta.value * w.meta, ds.meta.hasPositions);
  if (mr) reasons.push(mr);

  const share = posShare(ds, hero, pos);
  raw.posFit = -6 * Math.max(0, 1 - share / 0.2);
  const pr = posFitReason(pos, share, raw.posFit * w.posFit);
  if (pr) reasons.push(pr);

  const comp = qualityDelta(ds, ctx.allies, hero, ctx.enemyProfile);
  raw.composition = comp.total;
  const t = ds.traits[hero];
  const allyProfile = teamProfile(ds, ctx.allies);
  reasons.push(...compositionReasons(comp.parts, w.composition, {
    allyPhys: allyProfile.phys,
    allyMagic: allyProfile.mag + allyProfile.pure,
    hardSeconds: t?.hardSeconds ?? 0,
    controlNames: (t?.controlParts ?? []).filter((p) => p.type !== 'slow').slice(0, 2).map((p) => p.ability),
    bkbNames: (t?.controlParts ?? []).filter((p) => p.bkb && p.type !== 'slow').slice(0, 2).map((p) => p.ability),
  }));

  const comfort = opts.comfort?.[hero];
  raw.comfort = comfortPart(comfort);
  if (comfort && w.comfort > 0) {
    const cr = comfortReason(comfort.games, comfort.wins, raw.comfort * w.comfort);
    if (cr) reasons.push(cr);
  }

  const parts = {} as Record<Component, number>;
  let total = 0;
  for (const k of Object.keys(raw) as Component[]) {
    parts[k] = raw[k] * w[k];
    total += parts[k];
  }

  const evidence = ctx.enemies.length ? minN : meta.n;
  const confidence = ctx.enemies.length
    ? evidence < 300 ? 'low' : evidence < 1500 ? 'mid' : 'high'
    : evidence < 500 ? 'low' : evidence < 3000 ? 'mid' : 'high';

  return { hero, pos, total, parts, reasons: sortReasons(reasons), confidence };
}

/** Ranked pick suggestions for the allied team. */
export function suggest(ds: Dataset, draft: DraftState, opts: SuggestOptions): Suggestion[] {
  const ctx = draftContext(ds, draft, opts.myPos);
  if (ctx.allies.length >= 5) return [];
  const targets: Pos[] = opts.mode === 'me' && opts.myPos !== null
    ? [opts.myPos]
    : ctx.allyOpen.length ? ctx.allyOpen : [...POSITIONS];

  const out: Suggestion[] = [];
  for (const hero of ds.heroes) {
    let best: Suggestion | null = null;
    for (const pos of targets) {
      if (!opts.showOffRole && ds.meta.hasPositions && posShare(ds, hero.id, pos) < MIN_POS_SHARE) continue;
      const s = scoreHero(ds, ctx, hero.id, pos, opts);
      if (s && (!best || s.total > best.total)) best = s;
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.total - a.total);
}
