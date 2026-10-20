import type { Dataset, HeroId } from '../types';
import { ROLE } from '../types';

export interface TeamProfile {
  size: number;
  /** Weighted control, stun-equivalent seconds. */
  control: number;
  hardSeconds: number;
  initiation: number;
  frontline: number;
  save: number;
  waveclear: number;
  push: number;
  bkbPierce: number;
  dispel: number;
  /** Average damage shares over the team's heroes. */
  phys: number;
  mag: number;
  pure: number;
  melee: number;
  ranged: number;
  /** Mean and spread of the heroes' power curves (-1 early .. 1 late). */
  lateness: number;
  latenessSpread: number;
  /** Strongest carry level among the heroes (0..3). */
  carry: number;
}

export function teamProfile(ds: Dataset, ids: HeroId[]): TeamProfile {
  const p: TeamProfile = {
    size: ids.length, control: 0, hardSeconds: 0, initiation: 0, frontline: 0, save: 0, waveclear: 0, push: 0,
    bkbPierce: 0, dispel: 0, phys: 0, mag: 0, pure: 0, melee: 0, ranged: 0, lateness: 0, latenessSpread: 0, carry: 0,
  };
  if (!ids.length) return p;
  const lates: number[] = [];
  for (const id of ids) {
    const t = ds.traits[id];
    const h = ds.heroById.get(id);
    if (!t || !h) continue;
    p.control += t.control;
    p.hardSeconds += t.hardSeconds;
    p.initiation += t.initiation;
    p.frontline += t.durability;
    p.save += t.save;
    p.waveclear += t.waveclear;
    p.push += t.push;
    p.bkbPierce += t.bkbPierce;
    p.dispel = Math.max(p.dispel, t.dispel);
    p.phys += t.dmg.phys / ids.length;
    p.mag += t.dmg.mag / ids.length;
    p.pure += t.dmg.pure / ids.length;
    if (h.attack === 'melee') p.melee++;
    else p.ranged++;
    p.carry = Math.max(p.carry, h.roleLevels[ROLE.carry]);
    lates.push(t.lateness);
  }
  p.lateness = lates.reduce((s, x) => s + x, 0) / lates.length;
  p.latenessSpread = Math.sqrt(lates.reduce((s, x) => s + (x - p.lateness) ** 2, 0) / lates.length);
  return p;
}

export type QualityPart =
  | 'control' | 'initiation' | 'frontline' | 'save' | 'waveclear' | 'damage' | 'melee' | 'bkb' | 'timing';

const sat = (scale: number, x: number, k: number) => scale * (1 - Math.exp(-x / k));
/** Negative cost, but a clean 0 (not -0) when there is nothing to pay. */
const penalty = (cost: number) => (cost > 0 ? -cost : 0);

/**
 * Team quality in rough win-rate points. Each sub-score saturates, so the first source of
 * control or initiation is worth much more than the third one — this is what makes the
 * engine prefer heroes that fill a gap.
 */
export function quality(team: TeamProfile, enemy: TeamProfile | null): { total: number; parts: Record<QualityPart, number> } {
  // Balance only matters once there are several heroes to balance.
  const balanceWeight = Math.max(0, team.size - 1) / 4;
  const minority = Math.min(team.phys, team.mag + team.pure);
  const enemyCarryThreat = enemy && enemy.size > 0 ? enemy.carry / 3 : 0.5;
  const parts: Record<QualityPart, number> = {
    control: sat(4, team.control, 6),
    initiation: sat(3, team.initiation, 2),
    frontline: sat(2, team.frontline, 3),
    save: sat(1.5, team.save, 2),
    waveclear: sat(1.5, team.waveclear, 3),
    damage: team.size ? penalty(4 * balanceWeight * Math.max(0, (0.3 - minority) / 0.3)) : 0,
    melee: penalty(0.75 * Math.max(0, team.melee - 3)),
    bkb: sat(2, team.bkbPierce, 2) * enemyCarryThreat,
    timing: team.size > 1 ? penalty(2 * team.latenessSpread) : 0,
  };
  const total = Object.values(parts).reduce((s, x) => s + x, 0);
  return { total, parts };
}

/** What adding a hero changes in each quality sub-score (positive = improves the team). */
export function qualityDelta(
  ds: Dataset,
  allies: HeroId[],
  candidate: HeroId,
  enemy: TeamProfile | null,
): { total: number; parts: Record<QualityPart, number> } {
  const before = quality(teamProfile(ds, allies), enemy);
  const after = quality(teamProfile(ds, [...allies, candidate]), enemy);
  const parts = {} as Record<QualityPart, number>;
  for (const k of Object.keys(after.parts) as QualityPart[]) parts[k] = after.parts[k] - before.parts[k];
  // Gaps matter more as the draft fills up: the last picks have to cover what is missing.
  const urgency = 1 + 0.5 * (allies.length / 4);
  for (const k of Object.keys(parts) as QualityPart[]) parts[k] *= urgency;
  return { total: (after.total - before.total) * urgency, parts };
}
