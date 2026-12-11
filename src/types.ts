export type HeroId = number;
export type Pos = 1 | 2 | 3 | 4 | 5;
export const POSITIONS: readonly Pos[] = [1, 2, 3, 4, 5];

export type Bracket = 'ALL' | 'HERALD_GUARDIAN' | 'CRUSADER_ARCHON' | 'LEGEND_ANCIENT' | 'DIVINE_IMMORTAL';
export const BRACKETS: readonly Bracket[] = ['ALL', 'HERALD_GUARDIAN', 'CRUSADER_ARCHON', 'LEGEND_ANCIENT', 'DIVINE_IMMORTAL'];

export type Attr = 'str' | 'agi' | 'int' | 'all';

/** Valve role levels 0..3, order: Carry, Support, Nuker, Disabler, Jungler, Durable, Escape, Pusher, Initiator. */
export type RoleLevels = [number, number, number, number, number, number, number, number, number];
export const ROLE = { carry: 0, support: 1, nuker: 2, disabler: 3, jungler: 4, durable: 5, escape: 6, pusher: 7, initiator: 8 } as const;

export interface Hero {
  id: HeroId;
  /** Short name used for images and stable keys, e.g. "antimage". */
  key: string;
  name: string;
  aliases: string[];
  attr: Attr;
  attack: 'melee' | 'ranged';
  roleLevels: RoleLevels;
  complexity: number;
}

export type ControlType =
  | 'stun' | 'hex' | 'disable' | 'taunt' | 'fear' | 'sleep' | 'cyclone' | 'root' | 'silence' | 'disarm' | 'slow' | 'bash';

export interface ControlPart {
  ability: string;
  type: ControlType;
  /** Duration in seconds at max ability level. */
  dur: number;
  aoe: boolean;
  bkb: boolean;
  /** Weighted contribution, in stun-equivalent seconds. */
  value: number;
}

export interface DamageSplit {
  phys: number;
  mag: number;
  pure: number;
}

export interface HeroTraits {
  dmg: DamageSplit;
  /** Weighted control, stun-equivalent seconds. */
  control: number;
  /** Raw seconds of hard disable (stun, hex, root...) at max level, for display. */
  hardSeconds: number;
  controlParts: ControlPart[];
  /** 0..3 scores below. */
  bkbPierce: number;
  initiation: number;
  save: number;
  push: number;
  waveclear: number;
  durability: number;
  sustain: number;
  escape: number;
  dispel: number;
  /** -1 (early game) .. 1 (late game). */
  lateness: number;
  origin: 'auto' | 'override' | 'default';
}

export interface PosStat {
  n: number;
  w: number;
}

export interface HeroMeta {
  /** All games of this hero in the bracket (hero slots). */
  n: number;
  w: number;
  /** Index 0..4 = positions 1..5. */
  pos: [PosStat, PosStat, PosStat, PosStat, PosStat];
}

export type DataSource = 'stratz' | 'opendota' | 'snapshot' | 'mock';

export interface MetaStats {
  bracket: Bracket;
  asOf: string;
  source: DataSource;
  /** True when pos[] comes from real data rather than the role-level heuristic. */
  hasPositions: boolean;
  heroes: Record<HeroId, HeroMeta>;
}

/** Square matrices indexed a*size+b; values are games and wins of hero a (vs or with hero b). */
export interface MatchupMatrix {
  size: number;
  vsN: number[];
  vsW: number[];
  withN: number[];
  withW: number[];
  source: DataSource;
  bracket: Bracket;
  asOf: string;
}

export interface Dataset {
  heroes: Hero[];
  heroById: Map<HeroId, Hero>;
  traits: Record<HeroId, HeroTraits>;
  meta: MetaStats;
  matchups: MatchupMatrix | null;
}

export interface PickSlot {
  hero: HeroId | null;
  /** null = let the engine infer the position. */
  pos: Pos | null;
}

export type Team = 'ally' | 'enemy';

export interface DraftState {
  ally: PickSlot[];
  enemy: PickSlot[];
  bans: HeroId[];
}

export interface Weights {
  counter: number;
  synergy: number;
  meta: number;
  posFit: number;
  composition: number;
  comfort: number;
}

export type Component = keyof Weights;

export interface Reason {
  text: string;
  /** Contribution in win-rate percentage points (already weighted). */
  value: number;
  component: Component;
}

export interface Suggestion {
  hero: HeroId;
  pos: Pos;
  total: number;
  parts: Record<Component, number>;
  reasons: Reason[];
  confidence: 'low' | 'mid' | 'high';
}

/** State of the automatic pick detection (GSI + reading the top bar of the screen). */
export type AutoStatus =
  | { kind: 'off' }
  | { kind: 'unsupported' }
  | { kind: 'error'; message: string }
  | { kind: 'waiting' }
  | { kind: 'idle' }
  | { kind: 'reading'; side: 'left' | 'right' | null; unknown: number }
  /** Dota 2 is minimized or another window covers the top bar. */
  | { kind: 'covered' }
  /** All players have picked, yet no slot was found: the top bar isn't where it is expected. */
  | { kind: 'not-found' }
  | { kind: 'blank' }
  | { kind: 'capture-error'; message: string };
