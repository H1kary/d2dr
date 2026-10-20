import type { TeamProfile } from '../engine/composition';
import { heroes } from '../state/dataStore';
import type { Hero, HeroId } from '../types';
import { fmtSigned, Portrait } from './common';
import type { EngineResult } from './useEngine';

const byId = new Map<HeroId, Hero>(heroes.map((h) => [h.id, h]));
const fmt1 = (x: number) => x.toFixed(1).replace('.', ',');

function DamageBar({ p }: { p: TeamProfile }) {
  if (!p.size) return <span className="hint">—</span>;
  const title = `Физический ${Math.round(p.phys * 100)}%, магический ${Math.round(p.mag * 100)}%, чистый ${Math.round(p.pure * 100)}%`;
  return (
    <div className="dmg-bar" title={title} aria-label={title}>
      <span style={{ width: `${p.phys * 100}%`, background: 'var(--d-phys)' }} />
      <span style={{ width: `${p.mag * 100}%`, background: 'var(--d-mag)' }} />
      <span style={{ width: `${p.pure * 100}%`, background: 'var(--d-pure)' }} />
    </div>
  );
}

function Meter({ value, max, team, text }: { value: number; max: number; team: 'ally' | 'enemy'; text: string }) {
  return (
    <div className="meter">
      <div className={`meter-track ${team}`}>
        <div style={{ width: `${Math.min(100, (100 * value) / max)}%` }} />
      </div>
      <span className="meter-val">{text}</span>
    </div>
  );
}

const ROWS: { label: string; get: (p: TeamProfile) => number; max: number; text: (p: TeamProfile) => string }[] = [
  { label: 'Контроль', get: (p) => p.control, max: 14, text: (p) => `${fmt1(p.hardSeconds)} с` },
  { label: 'Инициация', get: (p) => p.initiation, max: 6, text: (p) => fmt1(p.initiation) },
  { label: 'Сквозь BKB', get: (p) => p.bkbPierce, max: 4, text: (p) => fmt1(p.bkbPierce) },
  { label: 'Сейв', get: (p) => p.save, max: 4, text: (p) => fmt1(p.save) },
  { label: 'Фронтлайн', get: (p) => p.frontline, max: 7, text: (p) => fmt1(p.frontline) },
  { label: 'Вэйвклир', get: (p) => p.waveclear, max: 9, text: (p) => fmt1(p.waveclear) },
];

const timing = (p: TeamProfile) => (!p.size ? '—' : p.lateness > 0.25 ? 'поздняя игра' : p.lateness < -0.2 ? 'ранняя игра' : 'середина игры');

function heatColor(adv: number): string {
  const a = Math.min(1, Math.abs(adv) / 6);
  return adv >= 0 ? `rgba(95, 191, 143, ${0.12 + a * 0.6})` : `rgba(216, 97, 60, ${0.12 + a * 0.6})`;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const melee = (p: TeamProfile) => (p.size ? `; мили ${p.melee}, ренж ${p.ranged}` : '');

export function TeamAnalysis({ engine, collapsed, onToggle }: { engine: EngineResult | null; collapsed: boolean; onToggle: () => void }) {
  if (!engine) return null;
  const { evaluation: ev } = engine;
  const missing = ev.checklist.filter((c) => !c.ok);

  if (collapsed) {
    return (
      <footer className="analysis collapsed" aria-label="Анализ драфта">
        <button className="link-btn" onClick={onToggle} aria-expanded="false">Показать анализ</button>
        <span className="muted">
          {ev.ally.size === 0
            ? 'Добавьте союзников, чтобы увидеть сильные и слабые стороны состава'
            : missing.length
              ? `Не хватает: ${missing.map((c) => lower(c.label)).join(', ')}`
              : 'Состав закрывает все основные задачи'}
        </span>
        {ev.ally.size > 0 && (
          <span className="muted">Урон: физ. {Math.round(ev.ally.phys * 100)}%, маг. {Math.round((ev.ally.mag + ev.ally.pure) * 100)}%</span>
        )}
      </footer>
    );
  }

  return (
    <footer className="analysis" aria-label="Анализ драфта">
      <div>
        <div className="analysis-head">
          <h2>Мы против них</h2>
          <span className="dmg-legend">
            <span style={{ ['--dot' as string]: 'var(--d-phys)' }}>физ.</span>
            <span style={{ ['--dot' as string]: 'var(--d-mag)' }}>маг.</span>
            <span style={{ ['--dot' as string]: 'var(--d-pure)' }}>чистый</span>
          </span>
          <button className="link-btn" onClick={onToggle} aria-expanded="true">Свернуть</button>
        </div>
        <div className="compare">
          <span />
          <span className="head ally">Мы</span>
          <span className="head enemy">Они</span>
          <span className="label">Тип урона</span>
          <DamageBar p={ev.ally} />
          <DamageBar p={ev.enemy} />
          {ROWS.map((r) => (
            <Row key={r.label} label={r.label}>
              <Meter value={r.get(ev.ally)} max={r.max} team="ally" text={ev.ally.size ? r.text(ev.ally) : '—'} />
              <Meter value={r.get(ev.enemy)} max={r.max} team="enemy" text={ev.enemy.size ? r.text(ev.enemy) : '—'} />
            </Row>
          ))}
          <span className="label">Тайминг</span>
          <span>{timing(ev.ally)}{melee(ev.ally)}</span>
          <span>{timing(ev.enemy)}{melee(ev.enemy)}</span>
        </div>
      </div>
      <div>
        <h2>{ev.ally.size === 0 ? 'Что нужно команде' : missing.length ? 'Чего не хватает' : 'Состав закрыт'}</h2>
        <ul className="checklist">
          {ev.checklist.map((c) => (
            <li key={c.key} className={c.ok ? 'ok' : 'missing'}>
              <span className="mark" aria-hidden="true">{c.ok ? '✓' : '!'}</span>
              <span>{c.label}</span>
              <span className="detail">{c.detail}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="heat-col">
        <h2>Матчапы</h2>
        {ev.matrix.length && ev.matrix[0]!.length ? (
          <table className="heatmap">
            <thead>
              <tr>
                <th />
                {ev.matrix[0]!.map((c) => (
                  <th key={c.enemy} scope="col">{byId.get(c.enemy) && <Portrait hero={byId.get(c.enemy)!} small />}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ev.matrix.map((row) => (
                <tr key={row[0]!.ally}>
                  <th scope="row">{byId.get(row[0]!.ally) && <Portrait hero={byId.get(row[0]!.ally)!} small />}</th>
                  {row.map((c) => (
                    <td
                      key={c.enemy}
                      style={{ background: heatColor(c.adv) }}
                      title={`${byId.get(c.ally)?.name} против ${byId.get(c.enemy)?.name}: ${fmtSigned(c.adv)}% (${c.n} игр)`}
                    >
                      {fmtSigned(c.adv)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hint">Появятся, когда в обеих командах будут герои.</p>
        )}
      </div>
    </footer>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <span className="label">{label}</span>
      {children}
    </>
  );
}
