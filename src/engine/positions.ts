import type { Dataset, PickSlot, Pos } from '../types';
import { POSITIONS } from '../types';
import { posShare } from './stats';

export interface PositionPlan {
  /** Position of every slot (locked or inferred); null for empty slots. */
  assigned: (Pos | null)[];
  /** True where the position was inferred rather than set by the user. */
  inferred: boolean[];
  /** Positions nobody on the team covers yet. */
  open: Pos[];
}

/**
 * Fills in positions the user has not set by trying every assignment of heroes to free
 * positions (at most 5! = 120) and keeping the one where heroes play their usual roles.
 * `reserved` is kept free for the user's own pick (e.g. "I play pos 2").
 */
export function inferPositions(ds: Dataset, slots: PickSlot[], reserved: Pos | null = null): PositionPlan {
  const assigned: (Pos | null)[] = slots.map((s) => (s.hero !== null ? s.pos : null));
  const inferred = slots.map(() => false);
  const locked = new Set(assigned.filter((p): p is Pos => p !== null));
  const free = POSITIONS.filter((p) => !locked.has(p) && p !== reserved);
  const pending = slots.map((_, i) => i).filter((i) => slots[i]!.hero !== null && slots[i]!.pos === null);

  if (pending.length > 0) {
    // More unpositioned heroes than free slots (e.g. the user locked duplicates): ignore the reservation,
    // and if that is still not enough, let heroes share positions.
    const pool = free.length >= pending.length ? free : POSITIONS.filter((p) => !locked.has(p));
    const best = pool.length >= pending.length ? bestAssignment(ds, pending.map((i) => slots[i]!.hero!), pool) : null;
    pending.forEach((slotIdx, k) => {
      const hero = slots[slotIdx]!.hero!;
      assigned[slotIdx] = best ? best[k]! : favouritePosition(ds, hero);
      inferred[slotIdx] = true;
    });
  }

  const covered = new Set(assigned.filter((p): p is Pos => p !== null));
  return { assigned, inferred, open: POSITIONS.filter((p) => !covered.has(p)) };
}

function favouritePosition(ds: Dataset, hero: number): Pos {
  let best: Pos = 1;
  for (const p of POSITIONS) if (posShare(ds, hero, p) > posShare(ds, hero, best)) best = p;
  return best;
}

function bestAssignment(ds: Dataset, heroes: number[], pool: Pos[]): Pos[] {
  const fit = heroes.map((h) => pool.map((p) => Math.log(posShare(ds, h, p) + 0.01)));
  let bestScore = -Infinity;
  let bestPick: number[] = [];
  const used = pool.map(() => false);
  const pick: number[] = [];

  const walk = (i: number, score: number) => {
    if (i === heroes.length) {
      if (score > bestScore) {
        bestScore = score;
        bestPick = [...pick];
      }
      return;
    }
    for (let j = 0; j < pool.length; j++) {
      if (used[j]) continue;
      used[j] = true;
      pick.push(j);
      walk(i + 1, score + fit[i]![j]!);
      pick.pop();
      used[j] = false;
    }
  };
  walk(0, 0);
  return bestPick.map((j) => pool[j]!);
}
