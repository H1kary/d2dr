import type { DraftState, HeroId, Team } from '../types';
import type { SlotRead, TopBarRead } from './topbar';

/** Which half of the top bar is ours: Radiant is on the left. */
export type Side = 'left' | 'right';

export interface AutoMemory {
  /** Picks the auto-detection put into the draft: they are banned if they leave the bar. */
  applied: HeroId[];
  /** Heroes the user removed or moved after the auto-detection placed them: left alone for the rest of the draft. */
  rejected: HeroId[];
  /** Top-bar slot 0..9 each applied hero was last read in (none for our own hero taken from GSI). */
  slotOf: Partial<Record<HeroId, number>>;
  /** Where the auto-detection last put each hero it touched; a hero found anywhere else was moved by the user. */
  placed: Partial<Record<HeroId, Team | 'ban'>>;
}

export const freshMemory = (): AutoMemory => ({ applied: [], rejected: [], slotOf: {}, placed: {} });

export const HERO_SELECTION = 'DOTA_GAMERULES_STATE_HERO_SELECTION';
export const STRATEGY = 'DOTA_GAMERULES_STATE_STRATEGY_TIME';
/** The top bar with all picks is on screen in these phases. */
export const isPickPhase = (phase: string | null) => phase === HERO_SELECTION || phase === STRATEGY;
/** Right after the selection, where GSI reliably reports our own hero (later the draft is of no interest). */
const OWN_HERO_PHASES = new Set([STRATEGY, 'DOTA_GAMERULES_STATE_TEAM_SHOWCASE']);
/** Dota sends a heartbeat every 10 s; after this much silence the game is considered closed. */
export const STALE_MS = 30_000;

export interface PhaseInfo {
  gameState: string | null;
  matchId: string | null;
}

export const isStale = (lastAt: number, now: number) => lastAt === 0 || now - lastAt > STALE_MS;

const realMatch = (id: string | null) => !!id && id !== '0';

/**
 * A hero selection that follows anything else (menu, previous game) or belongs to another match starts a new
 * draft. The very first update after the app starts doesn't: the user may have entered picks already.
 */
export function isNewDraft(prev: PhaseInfo | null, next: PhaseInfo): boolean {
  if (!prev || !isPickPhase(next.gameState)) return false;
  if (!isPickPhase(prev.gameState)) return true;
  return realMatch(prev.matchId) && realMatch(next.matchId) && prev.matchId !== next.matchId;
}

/** Our slot 0..9: GSI's team slot when the game sends one, otherwise what the screen showed. */
export function ownSlotIndex(side: Side, teamSlot: number | null, fromScreen: number | null): number | null {
  if (teamSlot !== null && teamSlot >= 0 && teamSlot < 5) return (side === 'left' ? 0 : 5) + teamSlot;
  return fromScreen;
}

export interface Reconciled {
  add: { hero: HeroId; team: Team; slot: number }[];
  /**
   * Heroes already in the draft that the screen contradicts: shown picked by the other team, or (to 'ban') an
   * auto-added pick that left the bar, which is what a hero both teams picked at once turns into.
   */
  move: { hero: HeroId; to: Team | 'ban'; slot?: number; /** The hero came from the screen, not from the user. */ auto: boolean }[];
  /** Allied heroes hovered but not picked yet, without the local player's own hover. */
  intents: HeroId[];
  memory: AutoMemory;
}

const heroIn = (d: DraftState) => new Set<HeroId>([...d.bans, ...[...d.ally, ...d.enemy].flatMap((s) => (s.hero !== null ? [s.hero] : []))]);

const pickOf = (s: SlotRead | undefined): HeroId | null => (s?.state === 'hero' && s.kind === 'pick' ? s.hero : null);

const teamOf = (d: DraftState, hero: HeroId): Team | 'ban' | null =>
  d.ally.some((s) => s.hero === hero) ? 'ally' : d.enemy.some((s) => s.hero === hero) ? 'enemy' : d.bans.includes(hero) ? 'ban' : null;

/** The hero shows anywhere on the bar: picked, hovered or with an unsure portrait. */
const onBar = (r: TopBarRead, hero: HeroId) => r.slots.some((s) => s.state !== 'empty' && s.hero === hero);

/**
 * The slot clearly shows another hero, picked or hovered. An empty-looking slot is not enough: a greyed hover the
 * recognizer isn't sure about reads as empty too.
 */
const showsOther = (s: SlotRead | undefined, hero: HeroId) => s?.state === 'hero' && s.hero !== hero;

/**
 * A bar to judge a missing hero by: something is on it (an empty one may simply be off screen), and every pick is
 * recognized (a hero with an unsure portrait may be the one that seems to be missing).
 */
const barClear = (r: TopBarRead) => r.slots.some((s) => s.state !== 'empty') && r.slots.every((s) => s.state !== 'unknown');

/**
 * Heroes the auto-detection placed but which are now elsewhere (removed, moved back, undone) were changed by the user.
 * An emptied draft alone is not a new draft (the user may have removed the last hero): the caller starts the memory
 * over on an explicit reset.
 */
function track(draft: DraftState, memory: AutoMemory): AutoMemory {
  const placed = Object.entries(memory.placed).map(([h, to]) => [Number(h), to] as const);
  const overridden = new Set(placed.filter(([h, to]) => teamOf(draft, h) !== to).map(([h]) => h));
  const applied = memory.applied.filter((h) => !overridden.has(h));
  return {
    applied,
    rejected: [...memory.rejected, ...overridden],
    slotOf: Object.fromEntries(applied.flatMap((h) => (memory.slotOf[h] !== undefined ? [[h, memory.slotOf[h]]] : []))),
    placed: Object.fromEntries(placed.filter(([h]) => !overridden.has(h))),
  };
}

/**
 * Works out what the screen changes in the draft. Everything needs two frames in a row that agree, so a single bad
 * frame can't change the draft. The user stays in charge: a hero the user removed or moved after the screen placed it
 * is left alone, and a hand-entered pick is only moved when the screen shows it picked by the other team.
 * `selecting`: the hero selection is on; only then can a pick turn into a ban.
 */
export function reconcile(
  draft: DraftState, prev: TopBarRead | null, read: TopBarRead, allySide: Side, memory: AutoMemory, selecting = true,
): Reconciled {
  const present = heroIn(draft);
  const next = track(draft, memory);

  const add: Reconciled['add'] = [];
  const move: Reconciled['move'] = [];
  const queued = new Set<HeroId>();
  const teamOfSlot = (i: number): Team => ((i < 5) === (allySide === 'left') ? 'ally' : 'enemy');
  const confirmed = read.slots.map((slot, i) => {
    const hero = pickOf(slot);
    return hero !== null && pickOf(prev?.slots[i]) === hero ? hero : null;
  });
  // While the game sorts out a hero both teams picked at once, it may be drawn on both sides: wait it out.
  const onBothSides = (hero: HeroId) => new Set(confirmed.flatMap((h, i) => (h === hero ? [teamOfSlot(i)] : []))).size > 1;
  confirmed.forEach((hero, i) => {
    if (hero === null || queued.has(hero) || onBothSides(hero) || next.rejected.includes(hero)) return;
    const team = teamOfSlot(i);
    if (present.has(hero)) {
      // A ban the user made stays: only a pick on the wrong side, or our own ban the screen disproves, is fixed.
      const now = teamOf(draft, hero);
      const ownBan = now === 'ban' && next.placed[hero] === 'ban';
      if (now !== team && (now !== 'ban' || ownBan)) {
        move.push({ hero, to: team, slot: i, auto: ownBan || next.applied.includes(hero) });
        queued.add(hero);
      } else if (now === team && next.applied.includes(hero)) {
        // Players may swap heroes: follow the hero to its slot.
        next.slotOf[hero] = i;
      }
      return;
    }
    add.push({ hero, team, slot: i });
    queued.add(hero);
  });

  if (selecting && prev && barClear(prev) && barClear(read)) {
    for (const hero of next.applied) {
      const slot = next.slotOf[hero];
      if (slot === undefined || queued.has(hero) || teamOf(draft, hero) === 'ban') continue;
      if ([prev, read].every((r) => !onBar(r, hero) && showsOther(r.slots[slot], hero))) move.push({ hero, to: 'ban', auto: true });
    }
  }

  // Without knowing our slot our own hover would count as an ally's and vanish from our own advice.
  const allyFirst = allySide === 'left' ? 0 : 5;
  const intents: HeroId[] = [];
  for (let i = allyFirst; i < allyFirst + 5 && read.ownSlot !== null; i++) {
    const s = read.slots[i];
    if (i === read.ownSlot || s?.state !== 'hero' || s.kind !== 'intent') continue;
    if (!present.has(s.hero) && !queued.has(s.hero) && !intents.includes(s.hero)) intents.push(s.hero);
  }
  return { add, move, intents, memory: next };
}

/** Our own hero from GSI, added once after the selection unless the user already has it or took it out. */
export function ownHeroToAdd(draft: DraftState, phase: string | null, hero: number | null, memory: AutoMemory): { hero: HeroId | null; memory: AutoMemory } {
  const present = heroIn(draft);
  const next = track(draft, memory);
  if (!phase || !OWN_HERO_PHASES.has(phase) || !hero || hero <= 0) return { hero: null, memory: next };
  return { hero: present.has(hero) || next.rejected.includes(hero) ? null : hero, memory: next };
}

/** What the controller actually did to the draft (an add or a move fails when the target is full). */
export interface Applied {
  hero: HeroId;
  to: Team | 'ban';
  /** Where the screen shows the hero now, if anywhere. */
  slot?: number;
  /** A hand-entered pick the screen moved stays the user's: it is not banned when it leaves the bar. */
  manual?: boolean;
}

/** Records what the controller did, so the screen keeps tracking it and notices when the user changes it. */
export function remember(memory: AutoMemory, changes: Applied[]): AutoMemory {
  if (!changes.length) return memory;
  let applied = [...memory.applied];
  const slotOf = { ...memory.slotOf };
  const placed = { ...memory.placed };
  for (const c of changes) {
    applied = applied.filter((h) => h !== c.hero);
    delete slotOf[c.hero];
    placed[c.hero] = c.to;
    if (c.to === 'ban' || c.manual) continue;
    applied.push(c.hero);
    if (c.slot !== undefined) slotOf[c.hero] = c.slot;
  }
  return { ...memory, applied, slotOf, placed };
}

/** Hovers not entered in the draft yet (the user may add one by hand before the next frame drops it). */
export function pendingIntents(draft: DraftState, intents: HeroId[]): HeroId[] {
  const present = heroIn(draft);
  return intents.filter((h) => !present.has(h));
}

/** The draft with allied hovers treated as picks, for advice that takes preliminary picks into account. */
export function withIntents(draft: DraftState, intents: HeroId[]): DraftState {
  const queue = pendingIntents(draft, intents);
  if (!queue.length) return draft;
  return {
    ...draft,
    ally: draft.ally.map((s) => (s.hero === null && queue.length ? { hero: queue.shift()!, pos: null } : s)),
  };
}

/** Our half of the bar: from GSI's team name when known, otherwise from the highlighted own slot. */
export function allySideOf(team: string | null, ownSlot: number | null): Side | null {
  if (team === 'radiant') return 'left';
  if (team === 'dire') return 'right';
  if (ownSlot !== null) return ownSlot < 5 ? 'left' : 'right';
  return null;
}
