import type { Dataset, DraftState, HeroId, Pos } from '../types';
import { quality, teamProfile, type TeamProfile } from './composition';
import { inferPositions } from './positions';
import { counterAdv, metaAtPos, synergy } from './stats';

export interface CheckItem {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface MatchupCell {
  ally: HeroId;
  enemy: HeroId;
  /** Ally's advantage over the enemy, percentage points (symmetrised). */
  adv: number;
  n: number;
}

export interface DraftEvaluation {
  /** Rough chance for the allied team, 20..80 %. */
  winProb: number;
  ally: TeamProfile;
  enemy: TeamProfile;
  allyQuality: number;
  enemyQuality: number;
  checklist: CheckItem[];
  matrix: MatchupCell[][];
}

const fmt = (x: number) => x.toFixed(1).replace('.', ',');

/** When a hero or a team is strongest; one definition for the checklist and the UI. */
export function timingLabel(lateness: number): string {
  return lateness > 0.2 ? 'поздняя игра' : lateness < -0.2 ? 'ранняя игра' : 'середина игры';
}

function teamMeta(ds: Dataset, slots: DraftState['ally']): number {
  const plan = inferPositions(ds, slots);
  let sum = 0;
  slots.forEach((s, i) => {
    const pos = plan.assigned[i];
    if (s.hero !== null && pos) sum += metaAtPos(ds, s.hero, pos as Pos).value;
  });
  return sum;
}

function teamSynergy(ds: Dataset, ids: HeroId[]): number {
  let sum = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) sum += synergy(ds, ids[i]!, ids[j]!).value;
  return sum;
}

export function checklist(team: TeamProfile, enemy: TeamProfile): CheckItem[] {
  const minority = Math.min(team.phys, team.mag + team.pure);
  const items: CheckItem[] = [
    { key: 'initiation', label: 'Инициация', ok: team.initiation >= 2.5, detail: `${fmt(team.initiation)} из 2,5` },
    { key: 'control', label: 'Контроль', ok: team.control >= 6, detail: `${fmt(team.hardSeconds)} с жёсткого` },
    { key: 'save', label: 'Сейв', ok: team.save >= 1.5, detail: team.save >= 1.5 ? 'есть' : 'нет' },
    { key: 'waveclear', label: 'Вэйвклир', ok: team.waveclear >= 3, detail: `${fmt(team.waveclear)} из 3` },
    { key: 'frontline', label: 'Фронтлайн', ok: team.frontline >= 3, detail: `${fmt(team.frontline)} из 3` },
    {
      key: 'damage', label: 'Баланс урона', ok: minority >= 0.3,
      detail: `физ. ${Math.round(team.phys * 100)}% / маг. ${Math.round((team.mag + team.pure) * 100)}%`,
    },
  ];
  if (enemy.carry >= 2) {
    items.push({ key: 'bkb', label: 'Контроль сквозь BKB', ok: team.bkbPierce >= 1.5, detail: `${fmt(team.bkbPierce)} из 1,5` });
  }
  if (team.size >= 3) {
    items.push({ key: 'timing', label: 'Единый тайминг', ok: team.latenessSpread <= 0.4, detail: timingLabel(team.lateness) });
  }
  return items;
}

/** Overall comparison of the two drafts. A rough estimate, not a prediction. */
export function evaluateDraft(ds: Dataset, draft: DraftState): DraftEvaluation {
  const allies = draft.ally.map((s) => s.hero).filter((h): h is HeroId => h !== null);
  const enemies = draft.enemy.map((s) => s.hero).filter((h): h is HeroId => h !== null);
  const ally = teamProfile(ds, allies);
  const enemy = teamProfile(ds, enemies);
  const allyQuality = quality(ally, enemy).total;
  const enemyQuality = quality(enemy, ally).total;

  const matrix = allies.map((a) =>
    enemies.map((e) => {
      const ae = counterAdv(ds, a, e);
      const ea = counterAdv(ds, e, a);
      return { ally: a, enemy: e, adv: (ae.value - ea.value) / 2, n: Math.max(ae.n, ea.n) };
    }),
  );
  const matchupSum = matrix.flat().reduce((s, c) => s + c.adv, 0);
  const edge = teamMeta(ds, draft.ally) - teamMeta(ds, draft.enemy) + matchupSum
    + teamSynergy(ds, allies) - teamSynergy(ds, enemies) + 0.25 * (allyQuality - enemyQuality);
  const winProb = Math.min(80, Math.max(20, 50 + 0.6 * edge));

  return { winProb, ally, enemy, allyQuality, enemyQuality, checklist: checklist(ally, enemy), matrix };
}
