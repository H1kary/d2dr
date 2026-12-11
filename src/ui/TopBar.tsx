import { autoStatusText, BRACKET_LABEL, ruDate, SOURCE_LABEL } from '../i18n/ru';
import { useAuto } from '../state/autoStore';
import { useData } from '../state/dataStore';
import { useSettings } from '../state/settingsStore';
import type { Bracket, Pos } from '../types';
import { BRACKETS } from '../types';
import { GearIcon, PanelIcon, RefreshIcon } from './common';
import type { EngineResult } from './useEngine';

function Tug({ engine }: { engine: EngineResult | null }) {
  const ev = engine?.evaluation;
  const picked = ev ? ev.ally.size + ev.enemy.size : 0;
  if (!ev || picked === 0) {
    return <div className="tug-empty">Оценка драфта появится после первых пиков</div>;
  }
  const p = Math.round(ev.winProb);
  return (
    <div className="tug" title="Грубая оценка по мете, матчапам, синергии и составу — не прогноз">
      <span className="tug-side">Мы</span>
      <div className="tug-bar" role="meter" aria-valuemin={20} aria-valuemax={80} aria-valuenow={p} aria-label="Оценка драфта">
        <div className="tug-fill" style={{ width: `${p}%` }} />
        <div className="tug-mark" />
        <div className="tug-value">{p}%</div>
      </div>
      <span className="tug-side">Они</span>
    </div>
  );
}

function AutoChip({ onSettings }: { onSettings: () => void }) {
  const status = useAuto((s) => s.status);
  const t = autoStatusText(status);
  if (!t) return null;
  return (
    <button className={`chip auto-chip ${t.tone}`} title={t.hint} onClick={onSettings}>
      <span className="dot" aria-hidden="true" />
      {t.text}
    </button>
  );
}

interface TopBarProps {
  engine: EngineResult | null;
  onSettings: () => void;
  /** The draft analysis panel at the bottom is shown. */
  analysisShown: boolean;
  onToggleAnalysis: () => void;
}

export function TopBar({ engine, onSettings, analysisShown, onToggleAnalysis }: TopBarProps) {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const status = useData((s) => s.loaded?.status ?? null);
  const refreshing = useData((s) => s.refreshing);
  const refresh = useData((s) => s.refresh);

  return (
    <header className="topbar">
      <div className="logo" aria-label="d2dr">
        <b>d2</b>
        <i>dr</i>
      </div>
      <div className="controls">
        <label className="field">
          Ранг
          <select className="select" aria-label="Ранг" value={settings.bracket} onChange={(e) => update({ bracket: e.target.value as Bracket })}>
            {BRACKETS.map((b) => (
              <option key={b} value={b}>{BRACKET_LABEL[b]}</option>
            ))}
          </select>
        </label>
        <div className="field">
          Моя позиция
          <div className="segmented" role="group" aria-label="Моя позиция">
            {([null, 1, 2, 3, 4, 5] as (Pos | null)[]).map((p) => (
              <button key={p ?? 0} aria-pressed={settings.myPos === p} onClick={() => update({ myPos: p })} title={p ? `Позиция ${p}` : 'Не важно'}>
                {p ?? '—'}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Tug engine={engine} />
      <div className="status">
        <AutoChip onSettings={onSettings} />
        {status && (
          <span className="chip" title={status.notice ?? undefined}>
            <strong>{SOURCE_LABEL[status.source]}</strong>
            {status.source !== 'mock' && <>, данные от {ruDate(status.asOf)}</>}
          </span>
        )}
        <button
          className={refreshing ? 'icon-btn spin' : 'icon-btn'}
          onClick={() => void refresh(settings.bracket, settings.token)}
          disabled={refreshing}
          title="Обновить данные"
          aria-label="Обновить данные"
        >
          <RefreshIcon />
        </button>
        <button
          className="icon-btn"
          onClick={onToggleAnalysis}
          aria-pressed={analysisShown}
          title={analysisShown ? 'Скрыть панель анализа' : 'Показать панель анализа'}
          aria-label="Панель анализа"
        >
          <PanelIcon />
        </button>
        <button className="icon-btn" onClick={onSettings} title="Настройки" aria-label="Настройки">
          <GearIcon />
        </button>
      </div>
    </header>
  );
}

export function StatusStrip({ onSettings }: { onSettings: () => void }) {
  const status = useData((s) => s.loaded?.status ?? null);
  const progress = useData((s) => s.progress);
  const hasToken = useSettings((s) => !!s.settings.token);

  if (progress) {
    const pct = progress.stage === 'matchups' ? (100 * progress.done) / progress.total : 3;
    return (
      <div className="strip" role="status">
        <div className="progress"><div style={{ width: `${pct}%` }} /></div>
        {progress.stage === 'meta' ? 'Загрузка статистики героев…' : `Загрузка матчапов: ${progress.done} из ${progress.total}`}
      </div>
    );
  }
  if (status?.error) {
    return (
      <div className="strip error" role="alert">
        {status.error}
        <button className="link-btn" onClick={onSettings}>Настройки</button>
      </div>
    );
  }
  if (status?.notice) {
    return (
      <div className="strip">
        {status.notice}
        {!hasToken && status.source !== 'mock' && <button className="link-btn" onClick={onSettings}>Добавить токен</button>}
      </div>
    );
  }
  return null;
}
