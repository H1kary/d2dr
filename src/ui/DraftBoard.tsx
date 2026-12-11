import { pendingIntents } from '../engine/autoDraft';
import { TEAM_LABEL } from '../i18n/ru';
import { useAuto } from '../state/autoStore';
import { heroes } from '../state/dataStore';
import { type Target, useDraft } from '../state/draftStore';
import type { Hero, HeroId, Pos, Team } from '../types';
import { POSITIONS } from '../types';
import type { PositionPlan } from '../engine/positions';
import { hoverProps, Portrait } from './common';

const byId = new Map<HeroId, Hero>(heroes.map((h) => [h.id, h]));

function PosChips({ team, index, locked, inferred }: { team: Team; index: number; locked: Pos | null; inferred: Pos | null }) {
  const setPos = useDraft((s) => s.setPos);
  return (
    <div className="pos-chips" role="group" aria-label="Позиция">
      {POSITIONS.map((p) => {
        const isLocked = locked === p;
        const isInferred = !locked && inferred === p;
        return (
          <button
            key={p}
            className={isLocked ? 'pos-chip locked' : isInferred ? 'pos-chip inferred' : 'pos-chip'}
            aria-pressed={isLocked}
            title={isLocked ? 'Позиция задана, нажмите чтобы снять' : isInferred ? 'Позиция определена автоматически' : `Поставить на позицию ${p}`}
            onClick={() => setPos(team, index, isLocked ? null : p)}
          >
            {isInferred ? `~${p}` : p}
          </button>
        );
      })}
    </div>
  );
}

function TeamColumn({ team, plan, onFocusSearch }: { team: Team; plan: PositionPlan | null; onFocusSearch: () => void }) {
  const slots = useDraft((s) => s.draft[team]);
  const target = useDraft((s) => s.target);
  const setTarget = useDraft((s) => s.setTarget);
  const remove = useDraft((s) => s.remove);
  const add = useDraft((s) => s.add);
  const allIntents = useAuto((s) => s.intents);
  const draft = useDraft((s) => s.draft);
  const intents = pendingIntents(draft, allIntents);
  const firstEmpty = slots.findIndex((s) => s.hero === null);
  const count = slots.filter((s) => s.hero !== null).length;

  return (
    <div className={`team ${team}`}>
      <div className="team-head">
        <h2 className="team-name">{TEAM_LABEL[team]}</h2>
        <span className="hint">{count} из 5</span>
      </div>
      {slots.map((slot, i) => {
        const hero = slot.hero !== null ? byId.get(slot.hero) : undefined;
        if (!hero) {
          // Allied hovers seen on screen fill the empty slots in order, as ghosts.
          const ghost = team === 'ally' ? byId.get(intents[i - firstEmpty] ?? -1) : undefined;
          if (ghost) {
            return (
              <button
                key={i}
                className="slot ghost"
                onClick={() => add(ghost.id, 'ally')}
                title="Союзник выбирает этого героя. Нажмите, чтобы отметить как пик"
                {...hoverProps(ghost.id)}
              >
                <Portrait hero={ghost} />
                <span className="slot-name">{ghost.name}</span>
                <span className="ghost-tag">выбирает</span>
              </button>
            );
          }
          const active = target === team && i === firstEmpty;
          return (
            <button
              key={i}
              className={active ? 'slot empty active' : 'slot empty'}
              onClick={() => {
                setTarget(team);
                onFocusSearch();
              }}
            >
              {i === firstEmpty ? (active ? 'Выберите героя в сетке или поиске' : 'Нажмите, чтобы добавить') : ''}
            </button>
          );
        }
        return (
          <div key={i} className="slot filled" {...hoverProps(hero.id)}>
            <Portrait hero={hero} />
            <span className="slot-name">{hero.name}</span>
            <button className="slot-remove" onClick={() => remove(team, i)} aria-label={`Убрать ${hero.name}`} title="Убрать">
              ×
            </button>
            <PosChips team={team} index={i} locked={slot.pos} inferred={plan?.assigned[i] ?? null} />
          </div>
        );
      })}
    </div>
  );
}

export function Bans() {
  const bans = useDraft((s) => s.draft.bans);
  const unban = useDraft((s) => s.unban);
  const target = useDraft((s) => s.target);
  return (
    <div className="bans">
      <h2 className="section-title">Баны</h2>
      {bans.length === 0 ? (
        <span className="hint">{target === 'ban' ? 'Клик по герою — бан' : 'Ctrl+клик по герою — бан'}</span>
      ) : (
        <div className="ban-list">
          {bans.map((id) => {
            const h = byId.get(id);
            return h ? (
              <button key={id} className="ban-item" onClick={() => unban(id)} title={`${h.name}: убрать из банов`} aria-label={`${h.name}: убрать из банов`} {...hoverProps(id)}>
                <Portrait hero={h} small />
              </button>
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}

export function DraftBoard({ allyPlan, enemyPlan, onFocusSearch }: { allyPlan: PositionPlan | null; enemyPlan: PositionPlan | null; onFocusSearch: () => void }) {
  return (
    <section className="board scroll" aria-label="Драфт">
      <TeamColumn team="ally" plan={allyPlan} onFocusSearch={onFocusSearch} />
      <TeamColumn team="enemy" plan={enemyPlan} onFocusSearch={onFocusSearch} />
    </section>
  );
}

export type { Target };
