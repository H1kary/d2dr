import { create } from 'zustand';
import { getKV } from '../data/cache';
import { DEFAULT_WEIGHTS, normalizeWeights } from '../engine/weights';
import type { Bracket, Pos, Weights } from '../types';
import { BRACKETS } from '../types';

export interface Settings {
  token: string;
  bracket: Bracket;
  myPos: Pos | null;
  steamId: string;
  weights: Weights;
  showOffRole: boolean;
  onboarded: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  token: '',
  bracket: 'ALL',
  myPos: null,
  steamId: '',
  weights: DEFAULT_WEIGHTS,
  showOffRole: false,
  onboarded: false,
};

const KEY = 'settings';

function sanitize(raw: Partial<Settings> | null): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  return {
    token: typeof s.token === 'string' ? s.token.trim() : '',
    bracket: BRACKETS.includes(s.bracket) ? s.bracket : 'ALL',
    myPos: [1, 2, 3, 4, 5].includes(s.myPos as number) ? s.myPos : null,
    steamId: typeof s.steamId === 'string' ? s.steamId.trim() : '',
    weights: normalizeWeights(s.weights ?? {}),
    showOffRole: !!s.showOffRole,
    onboarded: !!s.onboarded,
  };
}

interface SettingsStore {
  settings: Settings;
  loaded: boolean;
  load(): Promise<void>;
  update(patch: Partial<Settings>): void;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  async load() {
    const kv = await getKV('settings');
    set({ settings: sanitize(await kv.get<Partial<Settings>>(KEY)), loaded: true });
  },
  update(patch) {
    const settings = sanitize({ ...get().settings, ...patch });
    set({ settings });
    void getKV('settings').then((kv) => kv.set(KEY, settings));
  },
}));
