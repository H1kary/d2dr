import { create } from 'zustand';
import type { DraftState, HeroId, PickSlot, Pos, Team } from '../types';

export type Target = Team | 'ban';

const MAX_BANS = 24;
const HISTORY = 50;

const emptyTeam = (): PickSlot[] => Array.from({ length: 5 }, () => ({ hero: null, pos: null }));
export const emptyDraft = (): DraftState => ({ ally: emptyTeam(), enemy: emptyTeam(), bans: [] });

interface DraftStore {
  draft: DraftState;
  target: Target;
  /** Where the last hero went, so number keys can set its position. */
  last: { team: Team; index: number } | null;
  history: DraftState[];
  setTarget(t: Target): void;
  add(hero: HeroId, target: Target, pos?: Pos | null): boolean;
  remove(team: Team, index: number): void;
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

export const useDraft = create<DraftStore>((set, get) => {
  /** Applies a change and remembers the previous draft for undo. */
  const commit = (next: DraftState, last: DraftStore['last'] = get().last) =>
    set((s) => ({ draft: next, last, history: [...s.history, s.draft].slice(-HISTORY) }));

  return {
    draft: emptyDraft(),
    target: 'ally',
    last: null,
    history: [],
    setTarget: (target) => set({ target }),

    add(hero, target, pos = null) {
      const d = get().draft;
      if (isTaken(d, hero)) return false;
      const next = clone(d);
      if (target === 'ban') {
        if (next.bans.length >= MAX_BANS) return false;
        next.bans.push(hero);
        commit(next);
        return true;
      }
      const index = next[target].findIndex((s) => s.hero === null);
      if (index < 0) return false;
      // A position can belong to only one hero per team.
      if (pos !== null) for (const s of next[target]) if (s.pos === pos) s.pos = null;
      next[target][index] = { hero, pos };
      commit(next, { team: target, index });
      return true;
    },

    remove(team, index) {
      const next = clone(get().draft);
      next[team][index] = { hero: null, pos: null };
      // Keep picks packed at the top of the column.
      next[team] = [...next[team].filter((s) => s.hero !== null), ...next[team].filter((s) => s.hero === null)];
      const last = get().last;
      commit(next, last && last.team === team && last.index === index ? null : last);
    },

    unban(hero) {
      const next = clone(get().draft);
      next.bans = next.bans.filter((b) => b !== hero);
      commit(next);
    },

    setPos(team, index, pos) {
      const d = get().draft;
      if (d[team][index]?.hero == null) return;
      const next = clone(d);
      if (pos !== null) for (const s of next[team]) if (s.pos === pos) s.pos = null;
      next[team][index]!.pos = pos;
      commit(next);
    },

    setLastPos(pos) {
      const last = get().last;
      if (last) get().setPos(last.team, last.index, pos);
    },

    removeLast() {
      const last = get().last;
      if (last && get().draft[last.team][last.index]?.hero != null) {
        get().remove(last.team, last.index);
        return;
      }
      const d = get().draft;
      if (d.bans.length) get().unban(d.bans[d.bans.length - 1]!);
    },

    undo() {
      const h = get().history;
      if (!h.length) return;
      set({ draft: h[h.length - 1]!, history: h.slice(0, -1), last: null });
    },

    reset() {
      if (get().draft.ally.every((s) => !s.hero) && get().draft.enemy.every((s) => !s.hero) && !get().draft.bans.length) return;
      commit(emptyDraft(), null);
    },
  };
});
