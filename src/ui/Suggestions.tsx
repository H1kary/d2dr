import { useRef, useState } from 'react';
import { COMPONENT_LABEL } from '../engine/explain';
import { POS_LABEL } from '../i18n/ru';
import { heroes } from '../state/dataStore';
import { useDraft } from '../state/draftStore';
import { useSettings } from '../state/settingsStore';
import type { Component, Hero, HeroId, Suggestion } from '../types';
import { fmtSigned, hoverProps, Portrait } from './common';
import type { EngineResult } from './useEngine';

const byId = new Map<HeroId, Hero>(heroes.map((h) => [h.id, h]));
const COMPONENTS: Component[] = ['counter', 'synergy', 'meta', 'posFit', 'composition', 'comfort'];
const SHOWN = 25;

type Tab = 'me' | 'team' | 'bans';

function ScoreBar({ s, scale }: { s: Suggestion; scale: number }) {
  const parts = COMPONENTS.map((c) => ({ c, v: s.parts[c] })).filter((p) => Math.abs(p.v) > 0.05);
  const pos = parts.filter((p) => p.v > 0);
  const neg = parts.filter((p) => p.v < 0);
  const title = parts.map((p) => `${COMPONENT_LABEL[p.c]} ${fmtSigned(p.v)}`).join(', ');
  return (
    <div className="score-bar" title={title} aria-hidden="true">
      {pos.map((p) => (
        <span key={p.c} style={{ width: `${(100 * p.v) / scale}%`, background: `var(--c-${p.c})` }} />
      ))}
      {neg.map((p) => (
        <span key={p.c} className="neg-part" style={{ width: `${(100 * -p.v) / scale}%`, background: `var(--c-${p.c})` }} />
      ))}
    </div>
  );
}

function Row({ s, rank, scale, onPick, isBan }: { s: Suggestion; rank: number; scale: number; onPick: () => void; isBan: boolean }) {
  const [open, setOpen] = useState(false);
  const hero = byId.get(s.hero);
  if (!hero) return null;
  const reasons = open ? s.reasons : s.reasons.slice(0, 3);
  const hidden = s.reasons.length - reasons.length;
  return (
    <li
      className="sugg"
      tabIndex={0}
      onClick={(e) => {
        // The list re-ranks after a pick: the second click of a double click would hit another hero.
        if (e.detail <= 1) onPick();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPick();
        }
      }}
      title={isBan ? 'Нажмите, чтобы забанить' : 'Нажмите, чтобы взять в союзники'}
      {...hoverProps(hero.id)}
    >
      <span className="rank">{rank}</span>
      <Portrait hero={hero} />
      <div className="sugg-main">
        <div className="sugg-title">
          <span className="sugg-name">{hero.name}</span>
          <span className="sugg-pos" title={POS_LABEL[s.pos]}>{isBan ? `у них поз. ${s.pos}` : `поз. ${s.pos}`}</span>
          {s.confidence === 'low' && !isBan && <span className="low-conf">мало данных</span>}
        </div>
        <ScoreBar s={s} scale={scale} />
      </div>
      <span className={s.total >= 0 ? 'sugg-total' : 'sugg-total neg'}>{fmtSigned(s.total)}</span>
      {reasons.length > 0 && (
        <ul className="reasons">
          {reasons.map((r, i) => (
            <li key={i} className={r.value < 0 ? 'bad' : undefined} style={{ ['--dot' as string]: `var(--c-${r.component})` }}>
              {r.text}
            </li>
          ))}
          {hidden > 0 && (
            <li>
              <button
                className="link-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(true);
                }}
              >
                ещё {hidden}
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export function Suggestions({ engine }: { engine: EngineResult | null }) {
  const myPos = useSettings((s) => s.settings.myPos);
  const update = useSettings((s) => s.update);
  const add = useDraft((s) => s.add);
  // Until the user picks a tab, follow their position: "for me" when it is known.
  const [chosen, setTab] = useState<Tab | null>(null);
  const tab: Tab = chosen ?? (myPos !== null ? 'me' : 'team');
  const active: Tab = tab === 'me' && myPos === null ? 'team' : tab;

  const list = !engine ? [] : active === 'me' ? engine.forMe : active === 'team' ? engine.forTeam : engine.bans;
  const shown = list.slice(0, SHOWN);
  // One scale per list so bar lengths compare across rows.
  const scale = Math.max(4, ...shown.map((s) => COMPONENTS.reduce((sum, c) => sum + Math.abs(s.parts[c]), 0)));

  const lastPickAt = useRef(0);
  const pick = (s: Suggestion) => {
    const now = Date.now();
    if (now - lastPickAt.current < 400) return;
    lastPickAt.current = now;
    if (active === 'bans') add(s.hero, 'ban');
    else add(s.hero, 'ally', active === 'me' ? s.pos : null);
  };

  return (
    <section aria-label="Рекомендации">
      <div className="tabs" role="tablist">
        <button role="tab" className="tab" aria-selected={active === 'me'} onClick={() => setTab('me')}>
          {myPos ? `Для меня, поз. ${myPos}` : 'Для меня'}
        </button>
        <button role="tab" className="tab" aria-selected={active === 'team'} onClick={() => setTab('team')}>
          Для команды
        </button>
        <button role="tab" className="tab" aria-selected={active === 'bans'} onClick={() => setTab('bans')}>
          Баны
        </button>
      </div>
      <div className="scroll" style={{ flex: 1 }}>
        {tab === 'me' && myPos === null && (
          <p className="empty-state">
            Выберите свою позицию вверху — советы будут только под неё.{' '}
            <button className="link-btn" onClick={() => update({ myPos: 1 })}>Я играю на 1</button>
          </p>
        )}
        {!engine ? (
          <p className="empty-state">Загружаем данные…</p>
        ) : shown.length === 0 ? (
          <p className="empty-state">{active === 'bans' ? 'Команда противника уже собрана.' : 'Ваша команда уже собрана — смотрите анализ драфта внизу.'}</p>
        ) : (
          <ol className="sugg-list">
            {shown.map((s, i) => (
              <Row key={`${active}-${s.hero}`} s={s} rank={i + 1} scale={scale} onPick={() => pick(s)} isBan={active === 'bans'} />
            ))}
          </ol>
        )}
      </div>
      <div className="legend" aria-label="Цвета полосы оценки">
        {COMPONENTS.map((c) => (
          <span key={c} style={{ ['--dot' as string]: `var(--c-${c})` }}>{COMPONENT_LABEL[c]}</span>
        ))}
      </div>
    </section>
  );
}
