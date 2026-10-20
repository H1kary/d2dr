import { describe, expect, it } from 'vitest';
import { suggestBans } from '../../src/engine/bans';
import { quality, qualityDelta, teamProfile } from '../../src/engine/composition';
import { evaluateDraft } from '../../src/engine/evaluate';
import { inferPositions } from '../../src/engine/positions';
import { draftContext, scoreHero, suggest, type SuggestOptions } from '../../src/engine/score';
import { DEFAULT_WEIGHTS } from '../../src/engine/weights';
import type { DraftState } from '../../src/types';
import { AM, AXE, CM, DAZZLE, emptySlots, LION, miniDataset, PA, slot, TIDE, ZEUS } from '../fixtures/mini';

const draft = (ally: (number | null)[] = [], enemy: (number | null)[] = [], bans: number[] = []): DraftState => {
  const fill = (ids: (number | null)[]) => [...ids.map((h) => slot(h)), ...emptySlots()].slice(0, 5);
  return { ally: fill(ally), enemy: fill(enemy), bans };
};
const opts = (o: Partial<SuggestOptions> = {}): SuggestOptions => ({ mode: 'team', myPos: null, weights: DEFAULT_WEIGHTS, ...o });

describe('position inference', () => {
  it('puts heroes on their usual positions', () => {
    const ds = miniDataset();
    const plan = inferPositions(ds, [slot(CM), slot(AM), slot(null), slot(null), slot(null)]);
    expect(plan.assigned.slice(0, 2)).toEqual([5, 1]);
    expect(plan.inferred.slice(0, 3)).toEqual([true, true, false]);
    expect(plan.open).toEqual([2, 3, 4]);
  });

  it('respects locked positions and the reserved one', () => {
    const ds = miniDataset();
    expect(inferPositions(ds, [slot(CM), slot(LION, 5)]).assigned).toEqual([4, 5]);
    expect(inferPositions(ds, [slot(CM)], 5).assigned).toEqual([4]);
  });

  it('survives more heroes than free positions', () => {
    const ds = miniDataset();
    const plan = inferPositions(ds, [slot(AM, 1), slot(PA, 2), slot(AXE, 3), slot(LION, 4), slot(CM, 4)]);
    expect(plan.assigned).toEqual([1, 2, 3, 4, 4]);
    const overflow = inferPositions(ds, [slot(AM, 1), slot(PA, 1), slot(AXE, 3), slot(LION, 4), slot(CM)]);
    expect(overflow.assigned[4]).toBe(5);
  });
});

describe('team composition', () => {
  it('values the first initiator more than the second', () => {
    const ds = miniDataset();
    const first = qualityDelta(ds, [AM], AXE, null).parts.initiation;
    const second = qualityDelta(ds, [AM, TIDE], AXE, null).parts.initiation;
    expect(first).toBeGreaterThan(0);
    expect(second).toBeLessThan(first);
  });

  it('penalises a one-sided damage profile only once several heroes are picked', () => {
    const ds = miniDataset();
    expect(quality(teamProfile(ds, [PA]), null).parts.damage).toBe(0);
    expect(quality(teamProfile(ds, [PA, DAZZLE, AM]), null).parts.damage).toBeLessThan(0);
    expect(qualityDelta(ds, [PA, DAZZLE, AM], ZEUS, null).parts.damage).toBeGreaterThan(0);
  });

  it('counts melee heroes beyond three as a weakness', () => {
    const ds = miniDataset();
    expect(quality(teamProfile(ds, [AM, AXE, TIDE, PA]), null).parts.melee).toBeLessThan(0);
    expect(quality(teamProfile(ds, [AM, AXE, TIDE]), null).parts.melee).toBe(0);
  });
});

describe('pick suggestions', () => {
  it('never suggests picked or banned heroes', () => {
    const ds = miniDataset();
    const s = suggest(ds, draft([AM], [ZEUS], [PA]), opts());
    const ids = s.map((x) => x.hero);
    expect(ids).not.toContain(AM);
    expect(ids).not.toContain(ZEUS);
    expect(ids).not.toContain(PA);
    expect(ids.length).toBe(5);
  });

  it('ranks the counter of an enemy pick higher and explains why', () => {
    const ds = miniDataset({ vs: [[AXE, PA, 2000, 1300]] });
    const s = suggest(ds, draft([], [PA]), opts());
    expect(s[0]!.hero).toBe(AXE);
    expect(s[0]!.parts.counter).toBeGreaterThan(5);
    expect(s[0]!.reasons[0]!.text).toMatch(/^Контрит Phantom Assassin: \+\d+,\d%/);
  });

  it('scores for the user position in "me" mode and hides off-role heroes', () => {
    const ds = miniDataset();
    const s = suggest(ds, draft(), opts({ mode: 'me', myPos: 1 }));
    expect(s.every((x) => x.pos === 1)).toBe(true);
    expect(s.map((x) => x.hero)).not.toContain(LION);
    expect(s.slice(0, 2).map((x) => x.hero).sort()).toEqual([AM, PA].sort());
    const all = suggest(ds, draft(), opts({ mode: 'me', myPos: 1, showOffRole: true }));
    expect(all.map((x) => x.hero)).toContain(LION);
  });

  it('does not depend on the order of allies', () => {
    const ds = miniDataset({ with: [[CM, AM, 2000, 1150]] });
    const a = suggest(ds, draft([AM, AXE]), opts());
    const b = suggest(ds, draft([AXE, AM]), opts());
    expect(a.map((x) => [x.hero, x.pos, x.total.toFixed(9)])).toEqual(b.map((x) => [x.hero, x.pos, x.total.toFixed(9)]));
  });

  it('fills the gaps of the team: no initiation, no control', () => {
    const ds = miniDataset();
    const s = suggest(ds, draft([AM, ZEUS, DAZZLE]), opts());
    // Axe and Tide are the only initiators; both play pos 3, which the team still needs.
    expect([AXE, TIDE]).toContain(s[0]!.hero);
    expect(s[0]!.reasons.map((r) => r.text)).toContain('Даёт команде инициацию');
  });

  it('weights move the ranking', () => {
    const ds = miniDataset({ vs: [[ZEUS, PA, 2000, 1250]] });
    const noCounter = suggest(ds, draft([AM], [PA]), opts({ weights: { ...DEFAULT_WEIGHTS, counter: 0 } }));
    expect(noCounter.find((x) => x.hero === ZEUS)!.parts.counter).toBe(0);
  });

  it('returns nothing once the team is full and null for taken heroes', () => {
    const ds = miniDataset();
    expect(suggest(ds, draft([AM, AXE, CM, ZEUS, LION]), opts())).toEqual([]);
    const ctx = draftContext(ds, draft([AM]), null);
    expect(scoreHero(ds, ctx, AM, 1, opts())).toBeNull();
  });

  it('uses comfort stats only when weighted', () => {
    const ds = miniDataset();
    const comfort = { [PA]: { games: 200, wins: 130 } };
    const off = suggest(ds, draft(), opts({ comfort, mode: 'me', myPos: 1 })).find((x) => x.hero === PA)!;
    const on = suggest(ds, draft(), opts({ comfort, mode: 'me', myPos: 1, weights: { ...DEFAULT_WEIGHTS, comfort: 1 } })).find((x) => x.hero === PA)!;
    expect(off.parts.comfort).toBe(0);
    expect(on.parts.comfort).toBeGreaterThan(0);
    expect(on.reasons.some((r) => r.text.startsWith('Ваша статистика'))).toBe(true);
  });

  it('rates confidence by the smallest sample', () => {
    const ds = miniDataset({ vs: [[AXE, PA, 100, 60]] });
    const s = suggest(ds, draft([], [PA]), opts()).find((x) => x.hero === AXE)!;
    expect(s.confidence).toBe('low');
  });
});

describe('ban suggestions', () => {
  it('bans heroes that counter our picks', () => {
    const ds = miniDataset({ vs: [[PA, AM, 2000, 1300]] });
    const bans = suggestBans(ds, draft([AM], []), opts());
    expect(bans[0]!.hero).toBe(PA);
    expect(bans[0]!.reasons[0]!.text).toMatch(/^Контрит вашего Anti-Mage/);
    expect(bans.map((b) => b.hero)).not.toContain(AM);
  });

  it('ranks popular heroes first in an empty draft', () => {
    const ds = miniDataset({}, { [ZEUS]: { n: 40000, w: 20000, pos: [{ n: 0, w: 0 }, { n: 16000, w: 8000 }, { n: 0, w: 0 }, { n: 12000, w: 6000 }, { n: 12000, w: 6000 }] } });
    expect(suggestBans(ds, draft(), opts())[0]!.hero).toBe(ZEUS);
  });

  it('returns nothing when the enemy team is complete', () => {
    const ds = miniDataset();
    expect(suggestBans(ds, draft([], [AM, AXE, CM, ZEUS, LION]), opts())).toEqual([]);
  });
});

describe('draft evaluation', () => {
  it('is symmetric and clamped', () => {
    const ds = miniDataset({ vs: [[AXE, PA, 2000, 1300]] });
    const a = evaluateDraft(ds, draft([AXE, CM], [PA, ZEUS]));
    const b = evaluateDraft(ds, draft([PA, ZEUS], [AXE, CM]));
    expect(a.winProb).toBeGreaterThan(50);
    expect(a.winProb + b.winProb).toBeCloseTo(100, 6);
    expect(a.matrix[0]![0]!.adv).toBeGreaterThan(5);
    const extreme = miniDataset({ vs: [[AXE, PA, 100000, 90000], [AXE, AM, 100000, 90000], [TIDE, PA, 100000, 90000], [TIDE, AM, 100000, 90000]] });
    expect(evaluateDraft(extreme, draft([AXE, TIDE], [PA, AM])).winProb).toBe(80);
    expect(evaluateDraft(extreme, draft([PA, AM], [AXE, TIDE])).winProb).toBe(20);
  });

  it('lists what the team is missing', () => {
    const ds = miniDataset();
    const ev = evaluateDraft(ds, draft([AM, ZEUS, CM], [PA]));
    const missing = ev.checklist.filter((c) => !c.ok).map((c) => c.key);
    expect(missing).toContain('initiation');
    expect(missing).toContain('frontline');
    expect(ev.checklist.find((c) => c.key === 'bkb')).toBeDefined();
  });
});
