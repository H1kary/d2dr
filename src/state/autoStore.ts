import { create } from 'zustand';
import { CAPTURE_COVERED, captureTop, diagSave, gsiInstall, gsiStart, gsiStop, isDesktop, onGsi, type GsiEvent } from '../data/native';
import {
  allySideOf, type Applied, freshMemory, HERO_SELECTION, isNewDraft, STRATEGY, isPickPhase, isStale, ownHeroToAdd, ownSlotIndex, reconcile, remember,
  type AutoMemory,
} from '../engine/autoDraft';
import { buildRefs, parseStrip, recognizeTopBar, type PortraitRefs, type PortraitRefsJson, type TopBarRead } from '../engine/topbar';
import type { AutoStatus, HeroId } from '../types';
import { heroes } from './dataStore';
import { useDraft } from './draftStore';

/**
 * Automatic pick detection: GSI says when the hero selection is on and which team we are on, the top bar of the
 * screen is captured once a second and read, and confirmed picks go into the draft. The rules live in
 * src/engine/autoDraft.ts; this store only wires them to the desktop commands and the draft.
 */

const TICK_MS = 1000;
/** Ticks come from the timer and from GSI updates; captures stay about once a second. */
const MIN_CAPTURE_GAP_MS = 900;
const knownHeroes = new Set(heroes.map((h) => h.id));

interface AutoStore {
  status: AutoStatus;
  /** Allied heroes hovered but not picked yet (our own hover excluded). */
  intents: HeroId[];
  start(token: string): Promise<void>;
  stop(): Promise<void>;
  /** Writes the GSI config into the Dota 2 folder; returns its path. */
  install(token: string): Promise<string>;
  /** Saves the last capture, GSI payload and recognition result; returns the folder. */
  saveDiagnostics(): Promise<string>;
}

export function newGsiToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const sameList = (a: HeroId[], b: HeroId[]) => a.length === b.length && a.every((x, i) => x === b[i]);

let session: { token: string; controller: Controller; stop(): Promise<void> } | null = null;
let refs: PortraitRefs | null = null;
/** start() and stop() run one after another, so a quick toggle can't leave the receiver running. */
let queue: Promise<void> = Promise.resolve();
const serial = (fn: () => Promise<void>) => (queue = queue.then(fn, fn));

async function loadRefs(): Promise<PortraitRefs> {
  refs ??= buildRefs((await import('../data/static/portrait_refs.json')).default as PortraitRefsJson);
  return refs;
}

async function endSession() {
  const s = session;
  session = null;
  await s?.stop();
}

class Controller {
  gsi: GsiEvent | null = null;
  lastGsiAt = 0;
  read: TopBarRead | null = null;
  private prev: TopBarRead | null = null;
  private memory: AutoMemory = freshMemory();
  private seenResets = useDraft.getState().resets;
  private busy = false;
  private lastCaptureAt = 0;

  constructor(
    private set: (patch: Partial<Pick<AutoStore, 'status' | 'intents'>>) => void,
    private get: () => AutoStore,
  ) {}

  /** After Ctrl+N (or our own reset on a new match) the screen may fill the draft again from scratch. */
  private checkReset() {
    const resets = useDraft.getState().resets;
    if (resets === this.seenResets) return;
    this.seenResets = resets;
    this.startOver();
  }

  private setIntents(intents: HeroId[]) {
    if (!sameList(intents, this.get().intents)) this.set({ intents });
  }

  private setStatus(status: AutoStatus) {
    if (JSON.stringify(status) !== JSON.stringify(this.get().status)) this.set({ status });
  }

  private startOver() {
    this.memory = freshMemory();
    this.prev = null;
  }

  onGsi(e: GsiEvent) {
    const before = this.gsi;
    this.gsi = e;
    this.lastGsiAt = Date.now();
    if (isNewDraft(before, e)) {
      // Can be undone with Ctrl+Z. An already empty draft isn't reset, so start the memory over here too.
      useDraft.getState().reset();
      this.startOver();
    }
    this.checkReset();
    if (e.gameState !== HERO_SELECTION) this.setIntents([]);
    if (!isPickPhase(e.gameState)) this.prev = null;
    const d = useDraft.getState();
    // A hero newer than this build of d2dr would take a slot nobody can see.
    const heroId = e.heroId !== null && knownHeroes.has(e.heroId) ? e.heroId : null;
    const own = ownHeroToAdd(d.draft, e.gameState, heroId, this.memory);
    this.memory = own.hero !== null && d.add(own.hero, 'ally') === 'ok' ? remember(own.memory, [{ hero: own.hero, to: 'ally' }]) : own.memory;
    // Timers of a hidden WebView may be throttled; GSI updates (about every second in the selection) are not.
    void this.tick();
  }

  async tick() {
    const gsi = this.gsi;
    if (!gsi || isStale(this.lastGsiAt, Date.now())) {
      this.setIntents([]);
      this.setStatus({ kind: 'waiting' });
      return;
    }
    if (!isPickPhase(gsi.gameState)) {
      this.setStatus({ kind: 'idle' });
      return;
    }
    if (this.busy || Date.now() - this.lastCaptureAt < MIN_CAPTURE_GAP_MS) return;
    this.busy = true;
    this.lastCaptureAt = Date.now();
    try {
      const r = await loadRefs();
      const read = recognizeTopBar(parseStrip(await captureTop()), r);
      if (this !== session?.controller) return;
      this.read = read;
      if (read.blank) {
        this.prev = null;
        this.setStatus({ kind: 'blank' });
        return;
      }
      const side = allySideOf(gsi.team, read.ownSlot);
      const unknown = read.slots.filter((s) => s.state === 'unknown').length;
      if (!side) {
        this.setStatus({ kind: 'reading', side: null, unknown });
        return;
      }
      this.checkReset();
      const draft = useDraft.getState();
      const own = ownSlotIndex(side, gsi.teamSlot, read.ownSlot);
      const res = reconcile(draft.draft, this.prev, { ...read, ownSlot: own }, side, this.memory, gsi.gameState === HERO_SELECTION);
      // Moves first: a hero the enemy turns out to have taken frees our slot for the next allied pick.
      const moved = res.move.flatMap((m): Applied[] =>
        draft.relocate(m.hero, m.to) === 'ok' ? [{ hero: m.hero, to: m.to, slot: m.slot, manual: !m.auto }] : [],
      );
      const added = res.add.flatMap((a): Applied[] => (draft.add(a.hero, a.team) === 'ok' ? [{ hero: a.hero, to: a.team, slot: a.slot }] : []));
      this.memory = remember(res.memory, [...moved, ...added]);
      this.prev = read;
      this.setIntents(gsi.gameState === HERO_SELECTION ? res.intents : []);
      // In the strategy phase all ten players have picked: seeing none means the bar wasn't found on screen.
      const nothing = gsi.gameState === STRATEGY && read.slots.every((s) => s.state === 'empty');
      this.setStatus(nothing ? { kind: 'not-found' } : { kind: 'reading', side, unknown });
    } catch (e) {
      if (this !== session?.controller) return;
      const message = e instanceof Error ? e.message : String(e);
      // The game is minimized or covered: keep what was read last, it is still the draft on screen.
      if (message === CAPTURE_COVERED) {
        this.setStatus({ kind: 'covered' });
        return;
      }
      this.prev = null;
      this.setStatus({ kind: 'capture-error', message });
    } finally {
      this.busy = false;
    }
  }
}

export const useAuto = create<AutoStore>((set, get) => ({
  status: { kind: 'off' },
  intents: [],

  start(token) {
    return serial(async () => {
      if (session?.token === token) return;
      await endSession();
      if (!isDesktop()) {
        set({ status: { kind: 'unsupported' }, intents: [] });
        return;
      }
      try {
        await gsiStart(token);
      } catch (e) {
        set({ status: { kind: 'error', message: String(e) } });
        return;
      }
      const controller = new Controller(set, get);
      const unlisten = await onGsi((e) => controller.onGsi(e));
      const timer = setInterval(() => void controller.tick(), TICK_MS);
      session = {
        token,
        controller,
        async stop() {
          clearInterval(timer);
          unlisten();
          await gsiStop().catch(() => undefined);
        },
      };
      set({ status: { kind: 'waiting' } });
    });
  },

  stop() {
    return serial(async () => {
      await endSession();
      set({ status: { kind: 'off' }, intents: [] });
    });
  },

  install: (token) => gsiInstall(token),

  async saveDiagnostics() {
    const c = session?.controller;
    const report = {
      savedAt: new Date().toISOString(),
      status: get().status,
      intents: get().intents,
      gsi: c?.gsi ?? null,
      lastGsiAt: c?.lastGsiAt ? new Date(c.lastGsiAt).toISOString() : null,
      read: c?.read ?? null,
      draft: useDraft.getState().draft,
      screen: { width: window.screen.width, height: window.screen.height, dpr: window.devicePixelRatio },
    };
    return diagSave(JSON.stringify(report, null, 2));
  },
}));
