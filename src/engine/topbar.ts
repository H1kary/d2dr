import type { HeroId } from '../types';

/**
 * Reads the ten hero slots in the top bar of the Dota 2 hero-selection screen.
 *
 * The bar scales with the screen height and is centred, so all geometry is in "lines": 1 line = 1/1080 of the screen
 * height. The capture hands over the top STRIP_LINES lines of the screen already scaled to that unit.
 * Calibrated on 1920x1080, 2560x1440 and 3840x2160 screenshots of the Russian client.
 *
 * A slot whose player has picked shows the player colour bar on top and the hero art in colour; before the pick the
 * bar is at the bottom and the slot is empty, shows the player's rank card, or shows the hovered hero in grey.
 * Rank badges cover the lower part of the art, so only its upper part is compared.
 */

/** Keep in sync with STRIP_LINES in src-tauri/src/capture.rs and scripts/gen-portrait-refs.py. */
export const STRIP_LINES = 104;

/** RGBA pixels, 1 pixel = 1 line. */
export interface Strip {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Left edge of each slot relative to the screen centre; slots are 108 lines wide, Radiant on the left. */
const SLOT_X = [-741, -617, -493, -369, -245, 137, 261, 385, 509, 633];
/** Sample grid inside a slot: away from the slanted frame, the colour bar and the rank badge. */
const GRID_X0 = 14, GRID_X1 = 94, GRID_NX = 24;
const GRID_Y0 = 8, GRID_Y1 = 40, GRID_NY = 12;
/**
 * Where the grid lands on the 160x90 hero art: u = u0 + ART_K * x, v = v0 + ART_K * y. The art sits differently in
 * picked and hovered slots and on the two halves of the bar (the frames slant in opposite directions).
 */
const ART_K = 1.35;
const ART_W = 160;
const PLACEMENT = {
  left: { pick: [17, -8], intent: [13, 0.5] },
  // The right-hand hover is not calibrated yet: assumed to move like the pick does (-14 art px).
  right: { pick: [3, -8], intent: [-1, 0.5] },
} as const;
/** Player colour bar: on top of a picked slot (lines 1..5), at the bottom before the pick (lines 67..71). */
const BAR_TOP_Y0 = 1, BAR_TOP_Y1 = 5;
const BAR_MIN_SHARE = 0.6;
/** Player names under the slots: ours is drawn in bright bluish white, others in grey-blue. */
const NAME_Y0 = 82, NAME_Y1 = 104, NAME_X0 = -10, NAME_X1 = 118;
const NAME_TOP_PIXELS = 30;
const OWN_NAME_MIN_SUM = 600, OWN_NAME_MIN_BLUE = 15;

/** A slot whose picture is this close to a plain gradient is empty (empty ~0.9, hero art well below). */
const EMPTY_R2 = 0.8;
/** Correlation with the best hero and its lead over the runner-up needed to trust a match: [score, margin]. */
const TRUST = [[0.75, 0.08], [0.6, 0.15]] as const;
/** Mean brightness below this means the capture returned a black frame. */
const BLANK_LEVEL = 4;
/** The frame may shift by a line or two between client versions and scalings. */
const JITTER = [-2, 0, 2];

export type SlotRead =
  | { state: 'empty' }
  | { state: 'hero'; hero: HeroId; kind: 'pick' | 'intent'; score: number; margin: number }
  /** Picked, but the portrait matches no hero well enough (a cosmetic set can change it). */
  | { state: 'unknown'; hero: HeroId; score: number; margin: number };

export interface TopBarRead {
  /** Ten slots: 0..4 Radiant (left), 5..9 Dire (right). */
  slots: SlotRead[];
  /** Index 0..9 of the local player's slot, if their name was found. */
  ownSlot: number | null;
  /** The capture is black: the game is drawn in a way screen capture can't see. */
  blank: boolean;
}

export interface PortraitRefsJson {
  w: number;
  h: number;
  heroes: { id: HeroId; g: string }[];
}

type Side = keyof typeof PLACEMENT;
type Kind = 'pick' | 'intent';

interface HeroRef {
  id: HeroId;
  /** Zero-mean, unit-length grid samples of the art for each placement. */
  vec: Record<Side, Record<Kind, Float32Array>>;
}

export interface PortraitRefs {
  heroes: HeroRef[];
}

const N = GRID_NX * GRID_NY;
const gridX = (i: number) => GRID_X0 + ((GRID_X1 - GRID_X0) * i) / (GRID_NX - 1);
const gridY = (j: number) => GRID_Y0 + ((GRID_Y1 - GRID_Y0) * j) / (GRID_NY - 1);

function decodeBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Bilinear sample of a single-channel image at index coordinates, clamped to the edges. */
function bilinear(img: ArrayLike<number>, w: number, h: number, x: number, y: number): number {
  const cx = Math.min(Math.max(x, 0), w - 1.001);
  const cy = Math.min(Math.max(y, 0), h - 1.001);
  const x0 = Math.floor(cx), y0 = Math.floor(cy);
  const fx = cx - x0, fy = cy - y0;
  const i = y0 * w + x0;
  return (img[i]! * (1 - fx) + img[i + 1]! * fx) * (1 - fy) + (img[i + w]! * (1 - fx) + img[i + w + 1]! * fx) * fy;
}

/** Makes a vector zero-mean and unit-length in place, so a dot product is a correlation. */
function normalize(v: Float32Array): Float32Array {
  let mean = 0;
  for (const x of v) mean += x;
  mean /= v.length;
  let norm = 0;
  for (let i = 0; i < v.length; i++) {
    v[i]! -= mean;
    norm += v[i]! * v[i]!;
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i]! /= norm;
  return v;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

export function buildRefs(json: PortraitRefsJson): PortraitRefs {
  // Art pixel centres map onto the smaller reference grid.
  const scale = json.w / ART_W;
  const place = (gray: Uint8Array, [u0, v0]: readonly [number, number]) => {
    const vec = new Float32Array(N);
    for (let j = 0; j < GRID_NY; j++) {
      for (let i = 0; i < GRID_NX; i++) {
        const u = (u0 + ART_K * gridX(i) + 0.5) * scale - 0.5;
        const v = (v0 + ART_K * gridY(j) + 0.5) * scale - 0.5;
        vec[j * GRID_NX + i] = bilinear(gray, json.w, json.h, u, v);
      }
    }
    return normalize(vec);
  };
  return {
    heroes: json.heroes.map((h) => {
      const gray = decodeBase64(h.g);
      return {
        id: h.id,
        vec: {
          left: { pick: place(gray, PLACEMENT.left.pick), intent: place(gray, PLACEMENT.left.intent) },
          right: { pick: place(gray, PLACEMENT.right.pick), intent: place(gray, PLACEMENT.right.intent) },
        },
      };
    }),
  };
}

/** Grayscale and "is a bright saturated colour" maps of the strip, computed once per frame. */
function channels(strip: Strip) {
  const n = strip.width * strip.height;
  const gray = new Float32Array(n);
  const vivid = new Uint8Array(n);
  let sum = 0;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = strip.data[i]!, g = strip.data[i + 1]!, b = strip.data[i + 2]!;
    // Same weights as PIL's "L" conversion the references were made with.
    gray[p] = (r * 299 + g * 587 + b * 114) / 1000;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    vivid[p] = max > 70 && (max - min) / (max + 1) > 0.4 ? 1 : 0;
    sum += gray[p]!;
  }
  return { gray, vivid, mean: n ? sum / n : 0 };
}

type Channels = ReturnType<typeof channels>;

function sampleGrid(ch: Float32Array, strip: Strip, left: number, dx: number, dy: number): Float32Array {
  const v = new Float32Array(N);
  for (let j = 0; j < GRID_NY; j++) {
    for (let i = 0; i < GRID_NX; i++) v[j * GRID_NX + i] = bilinear(ch, strip.width, strip.height, left + gridX(i) + dx, gridY(j) + dy);
  }
  return v;
}

/** Share of variance explained by a plane a + b*x + c*y: high for the empty slot's smooth gradient. */
function planarR2(v: Float32Array): number {
  // Least squares on a regular grid: x and y are independent, so each slope is a simple projection.
  let mean = 0;
  for (const x of v) mean += x;
  mean /= N;
  const mx = (GRID_NX - 1) / 2, my = (GRID_NY - 1) / 2;
  let sxv = 0, syv = 0, sxx = 0, syy = 0, total = 0;
  for (let j = 0; j < GRID_NY; j++) {
    for (let i = 0; i < GRID_NX; i++) {
      const d = v[j * GRID_NX + i]! - mean;
      sxv += (i - mx) * d;
      syv += (j - my) * d;
      sxx += (i - mx) ** 2;
      syy += (j - my) ** 2;
      total += d * d;
    }
  }
  if (total < 1e-6) return 1;
  return (sxv * sxv / sxx + syv * syv / syy) / total;
}

/** The colour bar sits on top once the player has picked. */
function pickedBar(ch: Channels, strip: Strip, left: number): boolean {
  let on = 0, n = 0;
  const x0 = Math.max(0, Math.round(left + 12)), x1 = Math.min(strip.width, Math.round(left + 96));
  for (let y = BAR_TOP_Y0; y < BAR_TOP_Y1; y++) {
    for (let x = x0; x < x1; x++) {
      on += ch.vivid[y * strip.width + x]!;
      n++;
    }
  }
  return n > 0 && on / n >= BAR_MIN_SHARE;
}

function readSlot(ch: Channels, strip: Strip, refs: PortraitRefs, index: number): SlotRead {
  const left = strip.width / 2 + SLOT_X[index]!;
  const picked = pickedBar(ch, strip, left);
  const plain = sampleGrid(ch.gray, strip, left, 0, 0);
  if (!picked && planarR2(plain) > EMPTY_R2) return { state: 'empty' };

  const side: Side = index < 5 ? 'left' : 'right';
  const kind: Kind = picked ? 'pick' : 'intent';
  const shifted = JITTER.flatMap((dy) => JITTER.map((dx) => normalize(dx === 0 && dy === 0 ? plain : sampleGrid(ch.gray, strip, left, dx, dy))));
  let best: HeroRef | null = null, bestScore = -1, second = -1;
  for (const ref of refs.heroes) {
    const target = ref.vec[side][kind];
    let score = -1;
    for (const v of shifted) score = Math.max(score, dot(v, target));
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      best = ref;
    } else if (score > second) {
      second = score;
    }
  }
  if (!best) return { state: 'empty' };
  const margin = bestScore - Math.max(second, 0);
  if (TRUST.some(([s, m]) => bestScore >= s && margin >= m)) return { state: 'hero', hero: best.id, kind, score: bestScore, margin };
  // Before the pick an unmatched picture is the rank card or another non-hero image: nothing to report.
  return picked ? { state: 'unknown', hero: best.id, score: bestScore, margin } : { state: 'empty' };
}

/** The local player's slot, found by the colour of the name under it; null unless exactly one slot matches. */
function findOwnSlot(strip: Strip): number | null {
  const centre = strip.width / 2;
  const own = SLOT_X.flatMap((x, slot) => {
    const sums: [number, number, number, number][] = [];
    const x0 = Math.max(0, Math.round(centre + x + NAME_X0)), x1 = Math.min(strip.width, Math.round(centre + x + NAME_X1));
    for (let y = NAME_Y0; y < Math.min(NAME_Y1, strip.height); y++) {
      for (let px = x0; px < x1; px++) {
        const i = (y * strip.width + px) * 4;
        const r = strip.data[i]!, g = strip.data[i + 1]!, b = strip.data[i + 2]!;
        sums.push([r + g + b, r, g, b]);
      }
    }
    if (sums.length < NAME_TOP_PIXELS) return [];
    const top = sums.sort((a, b) => b[0] - a[0]).slice(0, NAME_TOP_PIXELS);
    const avg = (k: 1 | 2 | 3) => top.reduce((s, p) => s + p[k], 0) / top.length;
    const r = avg(1), g = avg(2), b = avg(3);
    return r + g + b >= OWN_NAME_MIN_SUM && b - r >= OWN_NAME_MIN_BLUE ? [slot] : [];
  });
  return own.length === 1 ? own[0]! : null;
}

export function recognizeTopBar(strip: Strip, refs: PortraitRefs): TopBarRead {
  const ch = channels(strip);
  if (ch.mean < BLANK_LEVEL) return { slots: SLOT_X.map(() => ({ state: 'empty' })), ownSlot: null, blank: true };
  return {
    slots: SLOT_X.map((_, i) => readSlot(ch, strip, refs, i)),
    ownSlot: findOwnSlot(strip),
    blank: false,
  };
}

/** Parses the capture payload: [u32 width][u32 height][RGBA...], little-endian. */
export function parseStrip(buf: ArrayBuffer | Uint8Array): Strip {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.length < 8) throw new Error('capture: short payload');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0, true), height = view.getUint32(4, true);
  if (bytes.length !== 8 + width * height * 4) throw new Error('capture: size mismatch');
  return { width, height, data: bytes.subarray(8) };
}
