import { beforeEach, describe, expect, it } from 'vitest';
import { emptyDraft, MAX_BANS, useDraft } from '../../src/state/draftStore';

const s = () => useDraft.getState();
const allies = () => s().draft.ally.map((x) => x.hero);

describe('draft store', () => {
  beforeEach(() => useDraft.setState({ draft: emptyDraft(), last: null, history: [], target: 'ally' }));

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
