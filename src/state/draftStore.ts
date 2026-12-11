import { create } from 'zustand';
import type { DraftState, HeroId, PickSlot, Pos, Team } from '../types';

export type Target = Team | 'ban';

export const MAX_BANS = 24;
const HISTORY = 50;

const emptyTeam = (): PickSlot[] => Array.from({ length: 5 }, () => ({ hero: null, pos: null }));
export const emptyDraft = (): DraftState => ({ ally: emptyTeam(), enemy: emptyTeam(), bans: [] });

/** The most recent addition, by hero: slot indexes shift when picks are removed. */
export type LastAction = { target: Team; hero: HeroId } | { target: 'ban'; hero: HeroId } | null;

interface Snapshot {
  draft: DraftState;
  last: LastAction;
}

export type AddResult = 'ok' | 'taken' | 'full';

interface DraftStore {
  draft: DraftState;
  target: Target;
  last: LastAction;
  history: Snapshot[];
  /** Counts explicit new drafts (Ctrl+N, a new match), so the auto-detection can tell them from removals. */
  resets: number;
  setTarget(t: Target): void;
  add(hero: HeroId, target: Target, pos?: Pos | null): AddResult;
  remove(team: Team, index: number): void;
  /** Takes the hero out of wherever it is and puts it into the target in one undo step; a full target changes nothing. */
  relocate(hero: HeroId, target: Target): AddResult;
  unban(hero: HeroId): void;
  setPos(team: Team, index: number, pos: Pos | null): void;
  setLastPos(pos: Pos): void;
  removeLast(): void;
  undo(): void;
  reset(): void;
}

const isTaken = (d: DraftState, hero: HeroId) =>
  d.bans.includes(hero) || d.ally.some((s) => s.hero === hero) || d.enemy.some((s) => s.hero === hero);

const clone = (d: DraftState): DraftState => ({
  ally: d.ally.map((s) => ({ ...s })),
  enemy: d.enemy.map((s) => ({ ...s })),
  bans: [...d.bans],
});

const pack = (slots: PickSlot[]) => [...slots.filter((s) => s.hero !== null), ...slots.filter((s) => s.hero === null)];

export const useDraft = create<DraftStore>((set, get) => {
  /** Applies a change and remembers the previous state for undo. */
  const commit = (draft: DraftState, last: LastAction) =>
    set((s) => ({ draft, last, history: [...s.history, { draft: s.draft, last: s.last }].slice(-HISTORY) }));

  return {
    draft: emptyDraft(),
    target: 'ally',
    last: null,
    history: [],
    resets: 0,
    setTarget: (target) => set({ target }),

    add(hero, target, pos = null) {
      const d = get().draft;
      if (isTaken(d, hero)) return 'taken';
      const next = clone(d);
      if (target === 'ban') {
        if (next.bans.length >= MAX_BANS) return 'full';
        next.bans.push(hero);
        commit(next, { target: 'ban', hero });
        return 'ok';
      }
      const index = next[target].findIndex((s) => s.hero === null);
      if (index < 0) return 'full';
      // A position can belong to only one hero per team.
      if (pos !== null) for (const s of next[target]) if (s.pos === pos) s.pos = null;
      next[target][index] = { hero, pos };
      commit(next, { target, hero });
      return 'ok';
    },

    remove(team, index) {
      const d = get().draft;
      const hero = d[team][index]?.hero;
      if (hero == null) return;
      const next = clone(d);
      next[team][index] = { hero: null, pos: null };
      next[team] = pack(next[team]);
      const last = get().last;
      commit(next, last && last.hero === hero ? null : last);
    },

    relocate(hero, target) {
      const d = get().draft;
      const next = clone(d);
      const out = (slots: PickSlot[]) => pack(slots.map((s) => (s.hero === hero ? { hero: null, pos: null } : s)));
      next.ally = out(next.ally);
      next.enemy = out(next.enemy);
      next.bans = next.bans.filter((b) => b !== hero);
      if (target === 'ban') {
        if (next.bans.length >= MAX_BANS) return 'full';
        next.bans.push(hero);
      } else {
        const index = next[target].findIndex((s) => s.hero === null);
        if (index < 0) return 'full';
        next[target][index] = { hero, pos: null };
      }
      const last = get().last;
      commit(next, last && last.hero === hero ? null : last);
      return 'ok';
    },

    unban(hero) {
      const next = clone(get().draft);
      next.bans = next.bans.filter((b) => b !== hero);
      const last = get().last;
      commit(next, last && last.hero === hero ? null : last);
    },

    setPos(team, index, pos) {
      const d = get().draft;
      if (d[team][index]?.hero == null) return;
      const next = clone(d);
      if (pos !== null) for (const s of next[team]) if (s.pos === pos) s.pos = null;
      next[team][index]!.pos = pos;
      commit(next, get().last);
    },

    setLastPos(pos) {
      const last = get().last;
      if (!last || last.target === 'ban') return;
      const index = get().draft[last.target].findIndex((s) => s.hero === last.hero);
      if (index >= 0) get().setPos(last.target, index, pos);
    },

    removeLast() {
      const last = get().last;
      if (!last) return;
      if (last.target === 'ban') {
        get().unban(last.hero);
        return;
      }
      const index = get().draft[last.target].findIndex((s) => s.hero === last.hero);
      if (index >= 0) get().remove(last.target, index);
    },

    undo() {
      const h = get().history;
      if (!h.length) return;
      const prev = h[h.length - 1]!;
      set({ draft: prev.draft, last: prev.last, history: h.slice(0, -1) });
    },

    reset() {
      const d = get().draft;
      if (d.ally.every((s) => !s.hero) && d.enemy.every((s) => !s.hero) && !d.bans.length) return;
      commit(emptyDraft(), null);
      set((s) => ({ resets: s.resets + 1 }));
    },
  };
});
