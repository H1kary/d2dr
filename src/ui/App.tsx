import { useEffect, useMemo, useRef, useState } from 'react';
import { newGsiToken, useAuto } from '../state/autoStore';
import { useData } from '../state/dataStore';
import { useDraft } from '../state/draftStore';
import { useSettings } from '../state/settingsStore';
import type { Pos } from '../types';
import { DraftBoard } from './DraftBoard';
import { HeroCard } from './HeroCard';
import { HeroGrid } from './HeroGrid';
import { Onboarding, SettingsDialog } from './Settings';
import { Suggestions } from './Suggestions';
import { TeamAnalysis } from './TeamAnalysis';
import { StatusStrip, TopBar } from './TopBar';
import { useEngine } from './useEngine';

const COLLAPSE_KEY = 'd2dr:analysis-collapsed';
const HIDDEN_KEY = 'd2dr:analysis-hidden';

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

function save(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // the choice simply won't be remembered
  }
}

/** Small windows start with the analysis folded so the draft board fits. */
function readCollapsed(): boolean {
  try {
    const saved = localStorage.getItem(COLLAPSE_KEY);
    if (saved !== null) return saved === '1';
  } catch {
    // storage unavailable: fall through to the size-based default
  }
  return window.innerHeight < 820;
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;

export function App() {
  const loadedSettings = useSettings((s) => s.loaded);
  const settings = useSettings((s) => s.settings);
  const loadSettings = useSettings((s) => s.load);
  const updateSettings = useSettings((s) => s.update);
  const open = useData((s) => s.open);
  const loadComfort = useData((s) => s.loadComfort);
  const engine = useEngine();
  const searchRef = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<'settings' | null>(null);
  const [analysisCollapsed, setAnalysisCollapsed] = useState(readCollapsed);
  const toggleAnalysis = () => {
    setAnalysisCollapsed(!analysisCollapsed);
    save(COLLAPSE_KEY, !analysisCollapsed);
  };
  const [analysisHidden, setAnalysisHidden] = useState(readHidden);
  const toggleHidden = () => {
    setAnalysisHidden(!analysisHidden);
    save(HIDDEN_KEY, !analysisHidden);
  };

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (loadedSettings) void open(settings.bracket, settings.token);
  }, [loadedSettings, settings.bracket, settings.token, open]);

  useEffect(() => {
    if (loadedSettings) void loadComfort(settings.steamId);
  }, [loadedSettings, settings.steamId, loadComfort]);

  useEffect(() => {
    if (!loadedSettings) return;
    if (!settings.gsiEnabled) {
      void useAuto.getState().stop();
    } else if (!settings.gsiToken) {
      // The new token re-runs this effect, which then starts the receiver.
      updateSettings({ gsiToken: newGsiToken() });
    } else {
      void useAuto.getState().start(settings.gsiToken);
    }
  }, [loadedSettings, settings.gsiEnabled, settings.gsiToken, updateSettings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || document.querySelector('.backdrop')) return;
      const d = useDraft.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      if ((e.key === '/' && !isTyping(e.target)) || (ctrl && e.code === 'KeyF')) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F1' || e.key === 'F2' || e.key === 'F3') {
        e.preventDefault();
        d.setTarget(e.key === 'F1' ? 'ally' : e.key === 'F2' ? 'enemy' : 'ban');
      } else if (ctrl && e.code === 'KeyZ' && !isTyping(e.target)) {
        e.preventDefault();
        d.undo();
      } else if (ctrl && e.code === 'KeyN') {
        e.preventDefault();
        d.reset();
      } else if (!isTyping(e.target) && !ctrl && /^[1-5]$/.test(e.key)) {
        d.setLastPos(Number(e.key) as Pos);
      } else if (!isTyping(e.target) && e.key === 'Backspace') {
        e.preventDefault();
        d.removeLast();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);

  const recommended = useMemo(() => {
    const list = engine ? (settings.myPos !== null ? engine.forMe : engine.forTeam) : [];
    return new Set(list.slice(0, 10).map((s) => s.hero));
  }, [engine, settings.myPos]);

  return (
    <div className="app">
      <TopBar engine={engine} onSettings={() => setDialog('settings')} analysisShown={!analysisHidden} onToggleAnalysis={toggleHidden} />
      <StatusStrip onSettings={() => setDialog('settings')} />
      <main className="main">
        <DraftBoard allyPlan={engine?.allyPlan ?? null} enemyPlan={engine?.enemyPlan ?? null} onFocusSearch={() => searchRef.current?.focus()} />
        <HeroGrid ref={searchRef} recommended={recommended} />
        <Suggestions engine={engine} />
      </main>
      {!analysisHidden && <TeamAnalysis engine={engine} collapsed={analysisCollapsed} onToggle={toggleAnalysis} />}
      <HeroCard engine={engine} />
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {loadedSettings && !settings.onboarded && !dialog && <Onboarding onDone={() => undefined} />}
    </div>
  );
}
