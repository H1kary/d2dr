import { describe, expect, it } from 'vitest';
import {
  allySideOf, freshMemory, HERO_SELECTION, isNewDraft, isStale, ownHeroToAdd, ownSlotIndex, pendingIntents, reconcile, remember,
  STALE_MS, STRATEGY, withIntents,
} from '../../src/engine/autoDraft';
import type { SlotRead, TopBarRead } from '../../src/engine/topbar';
import { emptyDraft } from '../../src/state/draftStore';
import type { DraftState } from '../../src/types';

const pick = (hero: number): SlotRead => ({ state: 'hero', hero, kind: 'pick', score: 0.9, margin: 0.4 });
const hover = (hero: number): SlotRead => ({ state: 'hero', hero, kind: 'intent', score: 0.9, margin: 0.4 });
const E: SlotRead = { state: 'empty' };
const bar = (slots: SlotRead[], ownSlot: number | null = null): TopBarRead => ({
  slots: [...slots, ...Array.from({ length: 10 - slots.length }, () => E)],
  ownSlot,
  blank: false,
});
const draftOf = (ally: number[], enemy: number[] = [], bans: number[] = []): DraftState => {
  const d = emptyDraft();
  ally.forEach((h, i) => (d.ally[i] = { hero: h, pos: null }));
  enemy.forEach((h, i) => (d.enemy[i] = { hero: h, pos: null }));
  d.bans = bans;
  return d;
};

describe('reconcile', () => {
  it('adds a pick only after two identical frames, on the right team', () => {
    const read = bar([pick(1), E, E, E, E, pick(2)]);
    expect(reconcile(emptyDraft(), null, read, 'left', freshMemory()).add).toEqual([]);
    expect(reconcile(emptyDraft(), read, read, 'left', freshMemory()).add).toEqual([
      { hero: 1, team: 'ally', slot: 0 },
      { hero: 2, team: 'enemy', slot: 5 },
    ]);
    // Playing Dire: the right half is ours.
    expect(reconcile(emptyDraft(), read, read, 'right', freshMemory()).add).toEqual([
      { hero: 1, team: 'enemy', slot: 0 },
      { hero: 2, team: 'ally', slot: 5 },
    ]);
  });

  it('ignores a frame where the slot changed', () => {
    expect(reconcile(emptyDraft(), bar([pick(1)]), bar([pick(3)]), 'left', freshMemory()).add).toEqual([]);
  });

  it('never re-adds a hero that is already in the draft or the user removed', () => {
    const read = bar([pick(1), pick(4)]);
    const first = reconcile(draftOf([4]), read, read, 'left', freshMemory());
    expect(first.add).toEqual([{ hero: 1, team: 'ally', slot: 0 }]);
    const mem = remember(first.memory, [{ hero: 1, to: 'ally', slot: 0 }]);
    // The user took hero 1 out again: it is remembered as rejected and stays out.
    const second = reconcile(draftOf([4]), read, read, 'left', mem);
    expect(second.add).toEqual([]);
    expect(second.memory).toEqual({ applied: [], rejected: [1], slotOf: {}, placed: {} });
  });

  it('keeps a removed hero out even when it was the last one in the draft', () => {
    const read = bar([pick(1)]);
    const r = reconcile(emptyDraft(), read, read, 'left', { applied: [1], rejected: [], slotOf: { 1: 0 }, placed: { 1: 'ally' } });
    expect(r.add).toEqual([]);
    expect(r.memory.rejected).toEqual([1]);
    // A fresh memory (after an explicit new draft) lets the screen fill the draft again.
    expect(reconcile(emptyDraft(), read, read, 'left', freshMemory()).add).toEqual([{ hero: 1, team: 'ally', slot: 0 }]);
  });

  it('collects allied hovers, without our own and without taken heroes', () => {
    const read = bar([hover(10), hover(11), hover(12), E, E, hover(13)], 1);
    expect(reconcile(draftOf([], [12]), null, read, 'left', freshMemory()).intents).toEqual([10]);
    // On the right side the only allied hover is 13.
    expect(reconcile(emptyDraft(), null, read, 'right', freshMemory()).intents).toEqual([13]);
  });

  it('reports no hovers while our own slot is unknown', () => {
    const read = bar([hover(10), hover(11)]);
    expect(reconcile(emptyDraft(), null, read, 'left', freshMemory()).intents).toEqual([]);
  });

  it('does not treat a hover as a pick', () => {
    const read = bar([hover(1)]);
    expect(reconcile(emptyDraft(), read, read, 'left', freshMemory()).add).toEqual([]);
  });
});

describe('reconcile: the screen corrects the draft', () => {
  // Hero 1 was read in our slot 2 and added; the enemy picked it at the same time and the game banned it.
  const mem = remember(freshMemory(), [{ hero: 1, to: 'ally', slot: 2 }]);

  it('moves a pick the screen shows on the other team, also one entered by hand', () => {
    const read = bar([pick(4), E, E, E, E, pick(1)]);
    const r = reconcile(draftOf([1, 4]), read, read, 'left', freshMemory());
    expect(r.move).toEqual([{ hero: 1, to: 'enemy', slot: 5, auto: false }]);
    expect(r.add).toEqual([]);
    // One frame is not enough.
    expect(reconcile(draftOf([1, 4]), bar([pick(4)]), read, 'left', freshMemory()).move).toEqual([]);
  });

  it('leaves a hero the user banned alone', () => {
    const read = bar([E, E, E, E, E, pick(1)]);
    expect(reconcile(draftOf([], [], [1]), read, read, 'left', freshMemory()).move).toEqual([]);
  });

  it('bans an auto-added pick that left the bar', () => {
    // Our slot 2 now shows the player's next hover, an enemy has picked something else.
    const read = bar([pick(4), E, hover(7), E, E, pick(9)]);
    const r = reconcile(draftOf([4, 1], [9]), read, read, 'left', mem);
    expect(r.move).toEqual([{ hero: 1, to: 'ban', auto: true }]);
    expect(remember(r.memory, [{ hero: 1, to: 'ban' }])).toEqual({ applied: [], rejected: [], slotOf: {}, placed: { 1: 'ban' } });
    // Only while heroes are being selected: later a pick can't turn into a ban.
    expect(reconcile(draftOf([4, 1], [9]), read, read, 'left', mem, false).move).toEqual([]);
  });

  it('needs two frames that agree and a bar that is on screen', () => {
    const gone = bar([pick(4), E, E, E, E, pick(9)]);
    const still = bar([pick(4), E, pick(1), E, E, pick(9)]);
    expect(reconcile(draftOf([4, 1], [9]), still, gone, 'left', mem).move).toEqual([]);
    expect(reconcile(draftOf([4, 1], [9]), null, gone, 'left', mem).move).toEqual([]);
    // Nothing read anywhere: the bar may simply be off screen.
    expect(reconcile(draftOf([1]), bar([]), bar([]), 'left', mem).move).toEqual([]);
  });

  it('keeps a pick whose slot is unsure or still shows the hero', () => {
    const unsure: SlotRead = { state: 'unknown', hero: 5, score: 0.5, margin: 0.01 };
    const a = bar([pick(4), E, unsure, E, E, pick(9)]);
    expect(reconcile(draftOf([4, 1], [9]), a, a, 'left', mem).move).toEqual([]);
    // The banned hero is still drawn greyed in the slot until the player hovers another one.
    const b = bar([pick(4), E, hover(1), E, E, pick(9)]);
    expect(reconcile(draftOf([4, 1], [9]), b, b, 'left', mem).move).toEqual([]);
  });

  it('never bans a hand-entered pick that is not on screen', () => {
    const read = bar([pick(4), E, E, E, E, pick(9)]);
    expect(reconcile(draftOf([4, 1], [9]), read, read, 'left', freshMemory()).move).toEqual([]);
  });

  it('keeps tracking a moved hero in its new slot', () => {
    const m = remember(mem, [{ hero: 1, to: 'enemy', slot: 6 }]);
    expect(m).toEqual({ applied: [1], rejected: [], slotOf: { 1: 6 }, placed: { 1: 'enemy' } });
  });

  it('follows a tracked hero to another slot of its team (players swapped heroes)', () => {
    const m = remember(freshMemory(), [{ hero: 1, to: 'ally', slot: 0 }, { hero: 2, to: 'ally', slot: 1 }]);
    const swapped = bar([pick(2), pick(1)]);
    const r = reconcile(draftOf([1, 2]), swapped, swapped, 'left', m);
    expect(r.move).toEqual([]);
    expect(r.memory.slotOf).toEqual({ 1: 1, 2: 0 });
    // Hero 1's new slot then turns unsure for a while: it is not banned, its old slot shows hero 2.
    const unsure: SlotRead = { state: 'unknown', hero: 40, score: 0.5, margin: 0.01 };
    const later = bar([pick(2), unsure]);
    expect(reconcile(draftOf([1, 2]), later, later, 'left', r.memory).move).toEqual([]);
    // Swapped without the swap being seen: hero 1's new slot is unsure and its old slot shows hero 2.
    const unseen = bar([pick(2), { state: 'unknown', hero: 77, score: 0.5, margin: 0.01 }]);
    expect(reconcile(draftOf([1, 2]), unseen, unseen, 'left', m).move).toEqual([]);
  });

  it('leaves a hero alone once the user undid or reverted what the screen did', () => {
    const read = bar([pick(4), E, E, E, E, pick(1)]);
    // The screen moved the hand-entered hero 1 to the enemies; the user put it back (Ctrl+Z).
    const moved = remember(freshMemory(), [{ hero: 1, to: 'enemy', slot: 5, manual: true }]);
    const r = reconcile(draftOf([1, 4]), read, read, 'left', moved);
    expect(r.move).toEqual([]);
    expect(r.memory.rejected).toEqual([1]);
    // Removed after the move: not added back either.
    expect(reconcile(draftOf([4]), read, read, 'left', moved).add).toEqual([]);
    // Our own ban undone by the user: it is not brought back as a pick.
    const banned = remember(mem, [{ hero: 1, to: 'ban' }]);
    const back = bar([pick(4), E, pick(1)]);
    expect(reconcile(draftOf([4]), back, back, 'left', banned).add).toEqual([]);
  });

  it('waits while the hero is drawn picked on both sides', () => {
    const read = bar([pick(4), E, pick(1), E, E, pick(1)]);
    expect(reconcile(draftOf([4, 1]), read, read, 'left', mem).move).toEqual([]);
    expect(reconcile(draftOf([4], [1]), read, read, 'left', freshMemory()).move).toEqual([]);
    expect(reconcile(emptyDraft(), read, read, 'left', freshMemory()).add).toEqual([{ hero: 4, team: 'ally', slot: 0 }]);
  });

  it('does not ban while the slot only looks empty', () => {
    // A greyed hover the recognizer isn't sure about reads as empty.
    const read = bar([pick(4), E, E, E, E, pick(9)]);
    expect(reconcile(draftOf([4, 1], [9]), read, read, 'left', mem).move).toEqual([]);
  });

  it('takes back its own ban when the screen shows the hero picked after all', () => {
    const banned = remember(mem, [{ hero: 1, to: 'ban' }]);
    const read = bar([pick(4), E, pick(1), E, E, pick(9)]);
    expect(reconcile(draftOf([4], [9], [1]), read, read, 'left', banned).move).toEqual([{ hero: 1, to: 'ally', slot: 2, auto: true }]);
    // A ban the user made is left alone.
    expect(reconcile(draftOf([4], [9], [1]), read, read, 'left', freshMemory()).move).toEqual([]);
  });

  it('a moved hand-entered pick is not tracked as auto-added', () => {
    // The controller remembers only moves marked auto; without that the hero can't be banned by the screen.
    const read = bar([pick(4), E, hover(7), E, E, pick(9)]);
    expect(reconcile(draftOf([4], [9, 1]), read, read, 'left', freshMemory()).move).toEqual([]);
  });
});

describe('withIntents', () => {
  it('fills empty allied slots with hovers that are not taken', () => {
    const d = withIntents(draftOf([1], [2]), [2, 3, 4]);
    expect(d.ally.map((s) => s.hero)).toEqual([1, 3, 4, null, null]);
    expect(d.enemy[0]!.hero).toBe(2);
  });

  it('returns the same draft when there is nothing to add', () => {
    const d = draftOf([1]);
    expect(withIntents(d, [])).toBe(d);
    expect(withIntents(d, [1])).toBe(d);
  });
});

describe('pendingIntents', () => {
  it('drops hovers already picked, banned or entered by hand', () => {
    expect(pendingIntents(draftOf([1], [2], [3]), [1, 2, 3, 4])).toEqual([4]);
  });
});

describe('allySideOf', () => {
  it('prefers the GSI team and falls back to the highlighted slot', () => {
    expect(allySideOf('radiant', 7)).toBe('left');
    expect(allySideOf('dire', 0)).toBe('right');
    expect(allySideOf(null, 7)).toBe('right');
    expect(allySideOf(null, 2)).toBe('left');
    expect(allySideOf(null, null)).toBeNull();
  });
});

describe('phase rules', () => {
  const at = (gameState: string | null, matchId: string | null = '7') => ({ gameState, matchId });
  const LOADING = 'DOTA_GAMERULES_STATE_WAIT_FOR_PLAYERS_TO_LOAD';

  it('starts a new draft when the hero selection follows something else', () => {
    expect(isNewDraft(at(LOADING), at(HERO_SELECTION))).toBe(true);
    // From the main menu GSI sends no map block at all.
    expect(isNewDraft(at(null, null), at(HERO_SELECTION))).toBe(true);
    expect(isNewDraft(at(HERO_SELECTION, '7'), at(HERO_SELECTION, '8'))).toBe(true);
  });

  it('keeps the draft on the first update, within one selection and outside the selection', () => {
    expect(isNewDraft(null, at(HERO_SELECTION))).toBe(false);
    expect(isNewDraft(at(HERO_SELECTION), at(HERO_SELECTION))).toBe(false);
    expect(isNewDraft(at(HERO_SELECTION), at(STRATEGY))).toBe(false);
    expect(isNewDraft(at(HERO_SELECTION, null), at(HERO_SELECTION, '8'))).toBe(false);
    expect(isNewDraft(at(HERO_SELECTION, '0'), at(HERO_SELECTION, '8'))).toBe(false);
    expect(isNewDraft(at(STRATEGY), at('DOTA_GAMERULES_STATE_PRE_GAME'))).toBe(false);
  });

  it('treats a silent game as gone', () => {
    expect(isStale(0, 1000)).toBe(true);
    expect(isStale(1000, 1000 + STALE_MS)).toBe(false);
    expect(isStale(1000, 1001 + STALE_MS)).toBe(true);
  });

  it('maps the GSI team slot onto our half of the bar', () => {
    expect(ownSlotIndex('left', 2, 9)).toBe(2);
    expect(ownSlotIndex('right', 4, null)).toBe(9);
    expect(ownSlotIndex('right', null, 6)).toBe(6);
    expect(ownSlotIndex('left', 7, 3)).toBe(3);
  });
});

describe('ownHeroToAdd', () => {
  it('adds our hero after the selection, once', () => {
    expect(ownHeroToAdd(emptyDraft(), STRATEGY, 25, freshMemory()).hero).toBe(25);
    expect(ownHeroToAdd(draftOf([25]), STRATEGY, 25, freshMemory()).hero).toBeNull();
    expect(ownHeroToAdd(emptyDraft(), HERO_SELECTION, 25, freshMemory()).hero).toBeNull();
    expect(ownHeroToAdd(emptyDraft(), 'DOTA_GAMERULES_STATE_PRE_GAME', 25, freshMemory()).hero).toBeNull();
    expect(ownHeroToAdd(emptyDraft(), STRATEGY, 0, freshMemory()).hero).toBeNull();
  });

  it('does not bring our hero back after the user removed it', () => {
    // Added earlier, then removed by the user while other heroes stay in the draft.
    const r = ownHeroToAdd(draftOf([1]), STRATEGY, 25, { applied: [25], rejected: [], slotOf: {}, placed: { 25: 'ally' } });
    expect(r.hero).toBeNull();
    expect(r.memory.rejected).toContain(25);
    expect(ownHeroToAdd(draftOf([1]), STRATEGY, 25, r.memory).hero).toBeNull();
  });
});
