import { useEffect, useRef, useState } from 'react';
import { COMPONENT_LABEL } from '../engine/explain';
import { COMFORT_WEIGHT_WITH_ACCOUNT, DEFAULT_WEIGHTS, WEIGHT_MAX } from '../engine/weights';
import { isDesktop } from '../data/native';
import { autoStatusText, BRACKET_LABEL, POS_LABEL } from '../i18n/ru';
import { useAuto } from '../state/autoStore';
import { refreshOnNextOpen, useData } from '../state/dataStore';
import { useSettings } from '../state/settingsStore';
import type { Bracket, Component, Pos } from '../types';
import { BRACKETS, POSITIONS } from '../types';

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // onClose is a fresh closure on every render: keep the latest one without re-running effects,
  // otherwise focus would jump back to the first field after every keystroke.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function TokenField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const checkToken = useData((s) => s.checkToken);
  const [state, setState] = useState<{ kind: 'idle' | 'checking' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  return (
    <>
      <label htmlFor="token">Токен STRATZ</label>
      <div className="row">
        <input
          id="token"
          className="text-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="eyJhbGciOi…"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setState({ kind: 'idle' });
          }}
        />
        <button
          className="btn"
          disabled={!value.trim() || state.kind === 'checking'}
          onClick={async () => {
            setState({ kind: 'checking' });
            const r = await checkToken(value);
            setState(r.ok ? { kind: 'ok', text: 'Токен работает' } : { kind: 'error', text: r.message });
          }}
        >
          {state.kind === 'checking' ? 'Проверяем…' : 'Проверить'}
        </button>
      </div>
      {state.kind === 'ok' && <p className="ok-text">{state.text}</p>}
      {state.kind === 'error' && <p className="err-text">{state.text}</p>}
      <p className="hint">
        Бесплатно: войдите через Steam на stratz.com/api и скопируйте токен из раздела My Tokens. Без токена контрпики
        берутся из общего снимка пабов, а позиции оцениваются по ролям героя. Токен хранится только на этом компьютере.
      </p>
    </>
  );
}

type Outcome = { kind: 'idle' | 'busy' } | { kind: 'ok' | 'error'; text: string };

function AutoPicks() {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const status = useAuto((s) => s.status);
  const install = useAuto((s) => s.install);
  const saveDiagnostics = useAuto((s) => s.saveDiagnostics);
  const [installed, setInstalled] = useState<Outcome>({ kind: 'idle' });
  const [diag, setDiag] = useState<Outcome>({ kind: 'idle' });
  const desktop = isDesktop();
  const t = autoStatusText(status);
  const run = async (set: (o: Outcome) => void, fn: () => Promise<string>, ok: (v: string) => string) => {
    set({ kind: 'busy' });
    try {
      set({ kind: 'ok', text: ok(await fn()) });
    } catch (e) {
      set({ kind: 'error', text: String(e) });
    }
  };
  const result = (o: Outcome) =>
    o.kind === 'ok' ? <p className="ok-text">{o.text}</p> : o.kind === 'error' ? <p className="err-text">{o.text}</p> : null;

  return (
    <>
      <h3>Автоопределение пиков</h3>
      <label className="check">
        <input type="checkbox" checked={settings.gsiEnabled} onChange={(e) => update({ gsiEnabled: e.target.checked })} />
        Использовать GSI
      </label>
      <p className="hint">
        На стадии выбора героев d2dr узнаёт от Dota 2 (Game State Integration) фазу и вашу команду, читает верхнюю полосу
        экрана и сам вносит пики. Баны по-прежнему вводятся вручную.
        {!desktop && ' Работает только в приложении для Windows.'}
      </p>
      {settings.gsiEnabled && desktop && (
        <>
          {t && <p className={t.tone === 'warn' ? 'err-text' : 'hint'}>Сейчас: {t.text}. {t.hint}</p>}
          <div className="row">
            <button
              className="btn"
              disabled={installed.kind === 'busy' || !settings.gsiToken}
              onClick={() => void run(setInstalled, () => install(settings.gsiToken), (path) => `Конфиг записан: ${path}. Проверьте параметр запуска и перезапустите Dota 2.`)}
            >
              Установить конфиг GSI
            </button>
            <button
              className="btn"
              disabled={diag.kind === 'busy'}
              onClick={() => void run(setDiag, saveDiagnostics, (dir) => `Сохранено в ${dir}`)}
            >
              Сохранить диагностику
            </button>
          </div>
          {result(installed)}
          {result(diag)}
          <p className="hint">
            Обязательно: Steam → Dota 2 → Свойства → Параметры запуска → добавьте -gamestateintegration, иначе игра не
            отправляет данные. Диагностика сохраняет последний снимок верхней полосы экрана (там видны ники игроков)
            и данные GSI — пригодится, если пики читаются неверно. Просмотрите папку, прежде чем кому-то отправлять.
          </p>
        </>
      )}
      <label htmlFor="preliminary">Предварительные пики союзников</label>
      <select
        id="preliminary"
        className="select"
        value={settings.usePreliminary ? 'use' : 'show'}
        disabled={!settings.gsiEnabled}
        onChange={(e) => update({ usePreliminary: e.target.value === 'use' })}
      >
        <option value="use">Учитывать в подсказках</option>
        <option value="show">Только показывать</option>
      </select>
      <p className="hint">Герои, которых союзники наводят, но ещё не взяли. Ваш собственный выбор в подсказках не учитывается.</p>
    </>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const clear = useData((s) => s.clear);
  const refresh = useData((s) => s.refresh);
  const comfortError = useData((s) => s.comfortError);
  const comfort = useData((s) => s.comfort);
  const [token, setToken] = useState(settings.token);
  const [steamId, setSteamId] = useState(settings.steamId);

  const save = () => {
    const patch: Partial<typeof settings> = { token, steamId };
    // Linking an account turns personal comfort on once; after that the slider is the user's choice.
    if (!settings.steamId && steamId.trim() && settings.weights.comfort === 0) {
      patch.weights = { ...settings.weights, comfort: COMFORT_WEIGHT_WITH_ACCOUNT };
    }
    update(patch);
  };
  const close = () => {
    if (token.trim() !== settings.token || steamId.trim() !== settings.steamId) save();
    onClose();
  };
  const refreshNow = () => {
    // A new token makes the app reopen the data: tell that reopen to download, so there is one download, not two.
    if (token.trim() !== settings.token) {
      refreshOnNextOpen(token);
      save();
    } else {
      save();
      void refresh(settings.bracket, settings.token);
    }
  };

  return (
    <Dialog title="Настройки" onClose={close}>
      <h3>Данные</h3>
      <TokenField value={token} onChange={setToken} />
      <label htmlFor="bracket">Ранг для статистики</label>
      <select id="bracket" className="select" value={settings.bracket} onChange={(e) => update({ bracket: e.target.value as Bracket })}>
        {BRACKETS.map((b) => <option key={b} value={b}>{BRACKET_LABEL[b]}</option>)}
      </select>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={refreshNow}>Обновить данные</button>
        <button className="btn" onClick={() => void clear()}>Очистить кэш</button>
      </div>

      <h3>Игрок</h3>
      <label htmlFor="steam">Steam ID или ссылка на профиль (необязательно)</label>
      <input id="steam" className="text-input" value={steamId} onChange={(e) => setSteamId(e.target.value)} placeholder="76561198…" spellCheck={false} />
      {comfortError ? <p className="err-text">{comfortError}</p> : comfort ? <p className="ok-text">Ваша статистика загружена: {Object.keys(comfort).length} героев</p> : (
        <p className="hint">Тогда в советах учитываются герои, на которых вы много и успешно играли (данные OpenDota).</p>
      )}
      <label className="check">
        <input type="checkbox" checked={settings.showOffRole} onChange={(e) => update({ showOffRole: e.target.checked })} />
        Показывать героев на непривычных позициях
      </label>

      <AutoPicks />

      <h3>Что важнее в советах</h3>
      {(Object.keys(DEFAULT_WEIGHTS) as Component[]).map((c) => (
        <div key={c} className="slider-row">
          <label htmlFor={`w-${c}`} style={{ margin: 0 }}>{COMPONENT_LABEL[c]}</label>
          <input
            id={`w-${c}`}
            type="range"
            min={0}
            max={WEIGHT_MAX}
            step={0.1}
            value={settings.weights[c]}
            onChange={(e) => update({ weights: { ...settings.weights, [c]: Number(e.target.value) } })}
          />
          <span className="muted">{settings.weights[c].toFixed(1).replace('.', ',')}</span>
        </div>
      ))}
      <button className="link-btn" onClick={() => update({ weights: DEFAULT_WEIGHTS })}>Вернуть по умолчанию</button>

      <div className="btn-row">
        <button className="btn primary" onClick={close}>Готово</button>
      </div>
    </Dialog>
  );
}

export function Onboarding({ onDone }: { onDone: () => void }) {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const [bracket, setBracket] = useState<Bracket>(settings.bracket);
  const [myPos, setMyPos] = useState<Pos | null>(settings.myPos);
  const [token, setToken] = useState(settings.token);
  const finish = () => {
    update({ bracket, myPos, token, onboarded: true });
    onDone();
  };
  return (
    <Dialog title="d2dr: советник драфта" onClose={finish}>
      <p>Вносите пики и баны по ходу драфта — d2dr подскажет, кого взять и кого забанить, и объяснит почему.</p>
      <label htmlFor="ob-bracket">Ваш ранг</label>
      <select id="ob-bracket" className="select" value={bracket} onChange={(e) => setBracket(e.target.value as Bracket)}>
        {BRACKETS.map((b) => <option key={b} value={b}>{BRACKET_LABEL[b]}</option>)}
      </select>
      <label>На какой позиции вы обычно играете</label>
      <div className="segmented" role="group" aria-label="Позиция">
        <button aria-pressed={myPos === null} onClick={() => setMyPos(null)}>Разные</button>
        {POSITIONS.map((p) => (
          <button key={p} aria-pressed={myPos === p} onClick={() => setMyPos(p)} title={POS_LABEL[p]}>{p}</button>
        ))}
      </div>
      <TokenField value={token} onChange={setToken} />
      <div className="btn-row">
        <button className="btn primary" onClick={finish}>Начать</button>
      </div>
    </Dialog>
  );
}
