import { beforeEach, describe, expect, it } from 'vitest';
import { emptyDraft, MAX_BANS, useDraft } from '../../src/state/draftStore';

const s = () => useDraft.getState();
const allies = () => s().draft.ally.map((x) => x.hero);

describe('draft store', () => {
  beforeEach(() => useDraft.setState({ draft: emptyDraft(), last: null, history: [], target: 'ally', resets: 0 }));

  it('counts explicit new drafts, not removals that empty the draft', () => {
    s().add(1, 'ally');
    s().remove('ally', 0);
    expect(s().resets).toBe(0);
    s().add(1, 'ally');
    s().reset();
    expect(s().resets).toBe(1);
    // Resetting an already empty draft changes nothing.
    s().reset();
    expect(s().resets).toBe(1);
  });

  it('removes the last added hero even after other slots moved', () => {
    s().add(26, 'ally'); // Lion
    s().add(2, 'ally'); // Axe
    s().add(22, 'ban'); // Zeus banned
    s().add(14, 'ally'); // Pudge: the last action
    s().remove('ally', 0); // Lion removed with ×: Pudge moves from slot 2 to slot 1
    s().removeLast();
    expect(allies().filter(Boolean)).toEqual([2]);
    expect(s().draft.bans).toEqual([22]);
  });

  it('sets the position of the last pick by hero, not by slot', () => {
    s().add(26, 'ally');
    s().add(14, 'ally');
    s().remove('ally', 0);
    s().setLastPos(4);
    expect(s().draft.ally[0]).toEqual({ hero: 14, pos: 4 });
  });

  it('relocates a hero in one undo step', () => {
    s().add(26, 'ally');
    s().add(14, 'ally');
    s().add(2, 'enemy');
    expect(s().relocate(26, 'enemy')).toBe('ok');
    expect(allies()).toEqual([14, null, null, null, null]);
    expect(s().draft.enemy.map((x) => x.hero)).toEqual([2, 26, null, null, null]);
    expect(s().relocate(14, 'ban')).toBe('ok');
    expect(allies().filter(Boolean)).toEqual([]);
    expect(s().draft.bans).toEqual([14]);
    s().undo();
    expect(allies().filter(Boolean)).toEqual([14]);
  });

  it('relocate: a full target keeps the draft as it was', () => {
    [1, 2, 3, 4, 5].forEach((h) => s().add(h, 'enemy'));
    s().add(26, 'ally');
    expect(s().relocate(26, 'enemy')).toBe('full');
    expect(allies()[0]).toBe(26);
    for (let h = 100; h < 100 + MAX_BANS; h++) s().add(h, 'ban');
    expect(s().relocate(26, 'ban')).toBe('full');
    expect(allies()[0]).toBe(26);
  });

  it('restores the last action with undo', () => {
    s().add(26, 'ally');
    s().add(14, 'ally');
    s().setPos('ally', 1, 5);
    s().undo();
    s().removeLast();
    expect(allies().filter(Boolean)).toEqual([26]);
  });

  it('removes the last ban when the last action was a ban', () => {
    s().add(26, 'ally');
    s().add(22, 'ban');
    s().removeLast();
    expect(s().draft.bans).toEqual([]);
    expect(allies().filter(Boolean)).toEqual([26]);
  });

  it('reports why a hero could not be added and keeps positions unique', () => {
    for (const id of [1, 2, 3, 4, 5]) expect(s().add(id, 'ally')).toBe('ok');
    expect(s().add(6, 'ally')).toBe('full');
    expect(s().add(1, 'enemy')).toBe('taken');
    for (let id = 100; id < 100 + MAX_BANS; id++) s().add(id, 'ban');
    expect(s().add(999, 'ban')).toBe('full');
    s().setPos('ally', 0, 3);
    s().setPos('ally', 1, 3);
    expect(s().draft.ally.map((x) => x.pos)).toEqual([null, 3, null, null, null]);
  });
});
