import { counterAdv, metaAtPos, posShare, synergy } from '../engine/stats';
import { CONTROL_LABEL, POS_LABEL } from '../i18n/ru';
import { useDraft } from '../state/draftStore';
import type { HeroId } from '../types';
import { POSITIONS } from '../types';
import { fmtSigned, useHover } from './common';
import type { EngineResult } from './useEngine';

const fmt1 = (x: number) => x.toFixed(1).replace('.', ',');
const CARD_W = 320;

export function HeroCard({ engine }: { engine: EngineResult | null }) {
  const hero = useHover((s) => s.hero);
  const rect = useHover((s) => s.rect);
  const draft = useDraft((s) => s.draft);
  if (!engine || hero === null || !rect) return null;
  const { ds } = engine;
  const h = ds.heroById.get(hero);
  const t = ds.traits[hero];
  if (!h || !t) return null;

  const others = (ids: (HeroId | null)[]) => ids.filter((x): x is HeroId => x !== null && x !== hero);
  const enemies = others(draft.enemy.map((s) => s.hero));
  const allies = others(draft.ally.map((s) => s.hero));
  const left = rect.right + 12 + CARD_W < window.innerWidth ? rect.right + 12 : Math.max(8, rect.left - CARD_W - 12);
  const top = Math.min(Math.max(8, rect.top - 20), window.innerHeight - 420);
  const hard = t.controlParts.filter((p) => p.type !== 'slow').slice(0, 3);

  return (
    <aside className="hero-card" style={{ left, top }} role="tooltip">
      <h3>{h.name}</h3>
      <div className="sub">
        {h.attack === 'melee' ? 'Ближний бой' : 'Дальний бой'}; урон: физ. {Math.round(t.dmg.phys * 100)}%, маг. {Math.round(t.dmg.mag * 100)}%
        {t.dmg.pure > 0.05 ? `, чист. ${Math.round(t.dmg.pure * 100)}%` : ''}
      </div>
      <div className="hc-grid">
        {POSITIONS.map((p) => (
          <div key={p} className="hc-pos" title={POS_LABEL[p]}>
            <b>{p}</b>
            <small>{Math.round(posShare(ds, hero, p) * 100)}%</small>
            <div className={metaAtPos(ds, hero, p).value >= 0 ? 'pos' : 'neg'}>
              {fmt1(50 + metaAtPos(ds, hero, p).value)}
            </div>
          </div>
        ))}
      </div>
      {enemies.length > 0 && (
        <>
          <div className="muted">Против врагов</div>
          <ul className="hc-list">
            {enemies.map((e) => {
              const s = counterAdv(ds, hero, e);
              return (
                <li key={e}>
                  <span>{ds.heroById.get(e)?.name}</span>
                  <span className={s.value >= 0 ? 'pos' : 'neg'}>{s.n ? `${fmtSigned(s.value)}%` : 'нет данных'}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {allies.length > 0 && (
        <>
          <div className="muted">С союзниками</div>
          <ul className="hc-list">
            {allies.map((a) => {
              const s = synergy(ds, hero, a);
              return (
                <li key={a}>
                  <span>{ds.heroById.get(a)?.name}</span>
                  <span className={s.value >= 0 ? 'pos' : 'neg'}>{s.n ? `${fmtSigned(s.value)}%` : 'нет данных'}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="muted">
        Контроль: {fmt1(t.hardSeconds)} с
        {hard.length > 0 && ` (${hard.map((p) => `${p.ability} — ${CONTROL_LABEL[p.type]}${p.bkb ? ', сквозь BKB' : ''}`).join('; ')})`}
      </div>
      <div className="muted">
        Сила по ходу игры: {t.lateness > 0.25 ? 'поздняя' : t.lateness < -0.2 ? 'ранняя' : 'ровная'}
        {t.origin === 'default' && '. Свойства героя неизвестны'}
      </div>
    </aside>
  );
}
