// Heuristics that turn raw dota2.com datafeed hero data into draft traits.
// Every number here is a rough judgement; outliers are fixed in data-src/overrides.json.
import type { ControlPart, ControlType, DamageSplit, HeroTraits, RoleLevels } from '../src/types';
import { ROLE } from '../src/types';

export interface DfSpecialValue {
  name: string;
  values_float: number[];
}

export interface DfAbility {
  name: string;
  name_loc: string;
  desc_loc: string;
  behavior: number | string;
  target_team: number;
  damage: number;
  immunity: number;
  dispellable: number;
  type: number;
  ability_is_innate: boolean;
  ability_is_granted_by_scepter: boolean;
  ability_is_granted_by_shard: boolean;
  cooldowns: number[];
  durations: number[];
  channel_times: number[];
  special_values: DfSpecialValue[];
}

export interface DfHero {
  id: number;
  name: string;
  name_loc: string;
  primary_attr: number;
  attack_capability: number;
  complexity: number;
  role_levels: number[];
  max_health: number;
  armor: number;
  str_gain: number;
  abilities: DfAbility[];
}

// Valve enum values, confirmed against known abilities (Reverse Polarity, Chronosphere, Lion's Impale).
const IMMUNITY_PIERCES = 3;
const DAMAGE_PHYS = 1;
const DAMAGE_MAG = 2;
const DAMAGE_PURE = 4;
const TEAM_FRIENDLY = 1;
const TEAM_ENEMY = 2;
const TEAM_BOTH = 3;
const TYPE_ULTIMATE = 1;
const BEH_HIDDEN = 1;
const BEH_PASSIVE = 2;
const BEH_AOE = 32;

const MAX_COUNTED_DURATION = 6;
const SUSPICIOUS_DURATION = 1.5;
const MAX_SLOW_VALUE = 0.6;
const STUN_VALUE = /^(?!.*(self|pct|percent|scepter|shard|chance)).*stun/;

const TYPE_WEIGHT: Record<ControlType, number> = {
  stun: 1, hex: 1, disable: 1, taunt: 0.9, fear: 0.8, sleep: 0.7, cyclone: 0.6, root: 0.6,
  silence: 0.5, disarm: 0.4, slow: 0.25, bash: 1,
};

const HARD_TYPES = new Set<ControlType>(['stun', 'hex', 'disable', 'taunt', 'fear', 'sleep', 'cyclone', 'root', 'bash']);

// Checked in this order; the first matching type with the highest weighted value wins.
const TYPE_PATTERNS: [ControlType, RegExp][] = [
  ['hex', /\bhex|transforms? (an |the )?(enemy|target)|into a (harmless )?(beast|critter|frog|chicken|pig)/],
  ['disable', /(disabling|disables) (it|them|the target|enemies|the enemy|the unit)|invulnerable and disabled|cannot move,? (or )?attack|cannot (act|move or attack)|binds an enemy|frozen in place|briefly frozen|stasis|cannot move, attack,? or|\btrapping|\btraps? (all |enemy |enemies |units )|freezes? (all |enemies |them )/],
  ['stun', /\bstun/],
  ['taunt', /taunt|forc(ed|es|ing) (them |enemies |each other )?to attack|are forced to attack/],
  ['fear', /\bfear|terrif|run toward their (home )?fountain/],
  ['sleep', /\bsleep|nightmare|unconscious/],
  ['cyclone', /cyclone|picks up enemy|suspending them|lifts? (enemies|enemy units|them) into the air|banish/],
  ['root', /\broot|ensnare|entangl|immobiliz|prevent(ing)? (them )?from moving|prohibiting movement|leash|\bpulls? (it|them|the target|enemies|enemy|nearby|all|units)/],
  ['silence', /silenc|from casting spells|cannot (use|cast) (abilities|spells)/],
  ['disarm', /disarm/],
  ['slow', /\bslow/],
];

const TYPE_DURATION_KEY: Record<ControlType, RegExp> = {
  stun: /stun.*duration|duration.*stun|bash.*duration/,
  hex: /hex.*duration|duration/,
  disable: /(prison|disruption|freeze|grip|disable|stasis).*duration|duration/,
  taunt: /taunt.*duration|berserk.*duration/,
  fear: /(fear|status|terror).*duration/,
  sleep: /sleep.*duration|nightmare.*duration/,
  cyclone: /(lift|cyclone|banish|disruption).*duration/,
  root: /(root|ensnare|entangle|net).*duration/,
  silence: /silence.*duration/,
  disarm: /disarm.*duration/,
  slow: /slow.*duration/,
  bash: /(bash|ensnare|stun|lock).*duration/,
};

const SAVE_STRONG = /invulnerab|cannot die|banish|untargetable|relocat|swap|astral prison|strong dispel|magic immunity|spell immunity|debuff immunity|cocoon|blocks all|removes? (it|them) from the battlefield|disruption/;
const SAVE_WEAK = /\bheal|purge|dispel|shield|barrier|absorb|damage block|bonus armor/;
const MOBILITY = /\bblink|\bleaps?\b|\bcharge|\bjumps?\b|\bdash|teleport|\brolls?\b|\bdives?\b|\bflies\b|skewer|surge|snowball|burrows?|swoops?|launches (himself|herself|itself)|ball lightning|rushes/;
const SUSTAIN = /\bheal|lifesteal|life steal|regenerat|restores? (health|hp)|leech|drains? (health|life)/;
const DISPEL = /dispel|purge|removes? (most |all )?(negative|debuffs)/;

export function stripDesc(desc: string): string {
  return desc
    .replace(/<[^>]+>/g, ' ')
    .replace(/%[a-z_]*%/gi, ' ')
    .replace(/DISPEL TYPE:.*$/gim, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function hasBit(value: number | string, bit: number): boolean {
  const n = typeof value === 'string' ? Number(value) : value;
  return Math.floor(n / bit) % 2 === 1;
}

function lastNonZero(values: number[] | undefined): number {
  if (!values) return 0;
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v !== undefined && v !== 0) return v;
  }
  return 0;
}

function specialValue(a: DfAbility, key: RegExp): number {
  for (const sv of a.special_values) {
    if (key.test(sv.name.toLowerCase())) {
      const v = lastNonZero(sv.values_float);
      if (v !== 0) return Math.abs(v);
    }
  }
  return 0;
}

export function isAoe(a: DfAbility): boolean {
  if (hasBit(a.behavior, BEH_AOE)) return true;
  return a.special_values.some(
    (sv) => /radius|area_of_effect|\baoe|width/.test(sv.name.toLowerCase())
      && !/vision|cast|scepter|shard|break/.test(sv.name.toLowerCase())
      && lastNonZero(sv.values_float) > 0,
  );
}

function controlDuration(a: DfAbility, type: ControlType): number {
  return (
    specialValue(a, TYPE_DURATION_KEY[type])
    || specialValue(a, /^duration$/)
    || lastNonZero(a.channel_times)
    || specialValue(a, /channel_time/)
    || lastNonZero(a.durations)
    || 1
  );
}

function cooldownFactor(a: DfAbility): number {
  const cd = lastNonZero(a.cooldowns);
  if (cd <= 0) return 1;
  // Floor at 0.75 so long-cooldown teamfight ultimates (Ravage, Black Hole) are not undervalued.
  return Math.min(1.4, Math.max(0.75, Math.sqrt(30 / cd)));
}

function grantFactor(a: DfAbility): number {
  return a.ability_is_granted_by_scepter || a.ability_is_granted_by_shard ? 0.5 : 1;
}

/**
 * Heroes that swap abilities in during the game (invoked spells, the other weapon, songs, the form after the ultimate).
 * Since 7.42 the datafeed marks those as hidden, like scepter, shard and innate extras.
 */
const SWAPPING_HEROES = new Set(['npc_dota_hero_invoker', 'npc_dota_hero_kez', 'npc_dota_hero_largo', 'npc_dota_hero_bex']);

const swappedIn = (hero: DfHero, a: DfAbility) =>
  SWAPPING_HEROES.has(hero.name) && !a.ability_is_granted_by_scepter && !a.ability_is_granted_by_shard && !a.ability_is_innate;

/** Abilities that count for traits: learnable, visible (or swapped in), not talents. */
export function usableAbilities(hero: DfHero): DfAbility[] {
  return hero.abilities.filter((a) => a.name !== 'generic_hidden' && (!hasBit(a.behavior, BEH_HIDDEN) || swappedIn(hero, a)));
}

export function controlParts(hero: DfHero): ControlPart[] {
  const parts: ControlPart[] = [];
  for (const a of usableAbilities(hero)) {
    if (a.target_team === TEAM_FRIENDLY) continue;
    const desc = stripDesc(a.desc_loc);
    const passive = hasBit(a.behavior, BEH_PASSIVE);

    if (passive) {
      if (!/bash|chance to (stun|lock|ensnare)|lock an enemy|next attack will bash/.test(desc)) continue;
      const dur = controlDuration(a, 'bash');
      const chancePct = specialValue(a, /chance/) || (specialValue(a, /attack_count/) ? 100 / specialValue(a, /attack_count/) : 25);
      const rootLike = /ensnare/.test(desc) ? 0.6 : 1;
      parts.push({
        ability: a.name_loc, type: 'bash', dur, aoe: false, bkb: a.immunity === IMMUNITY_PIERCES,
        value: round(dur * (chancePct / 100) * 4 * rootLike),
      });
      continue;
    }

    const matched = TYPE_PATTERNS.filter(([, re]) => re.test(desc)).map(([type]) => type);
    // Some kits mention the stun only in their special values (e.g. Flamebreak).
    if (!matched.length && specialValue(a, STUN_VALUE) > 0) matched.push('stun');

    let best: ControlPart | null = null;
    for (const type of matched) {
      let dur = controlDuration(a, type);
      // A hard disable longer than this is almost always the wrong field (zone or aura lifetime).
      if (HARD_TYPES.has(type) && dur > MAX_COUNTED_DURATION) dur = SUSPICIOUS_DURATION;
      const aoe = isAoe(a);
      let weight = TYPE_WEIGHT[type];
      if (type === 'slow') {
        const pct = specialValue(a, /slow|movespeed|movement_speed/);
        weight *= pct > 0 && pct <= 100 ? pct / 100 : 0.3;
      }
      let value = Math.min(dur, MAX_COUNTED_DURATION) * weight * (aoe ? 1.3 : 1) * cooldownFactor(a) * grantFactor(a);
      if (type === 'slow') value = Math.min(value, MAX_SLOW_VALUE);
      if (!best || value > best.value) {
        best = { ability: a.name_loc, type, dur: round(dur), aoe, bkb: a.immunity === IMMUNITY_PIERCES, value: round(value) };
      }
    }
    if (best) parts.push(best);
  }
  return parts;
}

export function damageSplit(hero: DfHero, roles: RoleLevels): DamageSplit {
  let phys = 1 + roles[ROLE.carry];
  let mag = 0;
  let pure = 0;
  const nukerBoost = roles[ROLE.nuker] >= 2 ? 1.2 : 1;
  for (const a of usableAbilities(hero)) {
    if (a.damage === 0) continue;
    const dealsDamage = a.special_values.some((sv) => /damage|dmg|dps/.test(sv.name.toLowerCase()) && lastNonZero(sv.values_float) > 0)
      || /deal(s|ing)? .*damage|damaging/.test(stripDesc(a.desc_loc));
    if (!dealsDamage) continue;
    const w = (a.type === TYPE_ULTIMATE ? 1.5 : 1) * grantFactor(a);
    if (a.damage === DAMAGE_PHYS) phys += w;
    else if (a.damage === DAMAGE_MAG) mag += w * nukerBoost;
    else if (a.damage === DAMAGE_PURE) pure += w * nukerBoost;
  }
  const total = phys + mag + pure;
  return { phys: round(phys / total), mag: round(mag / total), pure: round(pure / total) };
}

function abilityTexts(hero: DfHero): { a: DfAbility; desc: string }[] {
  return usableAbilities(hero).map((a) => ({ a, desc: stripDesc(a.desc_loc) }));
}

function saveScore(hero: DfHero): number {
  let score = 0;
  for (const { a, desc } of abilityTexts(hero)) {
    if (a.target_team !== TEAM_FRIENDLY && a.target_team !== TEAM_BOTH) continue;
    if (SAVE_STRONG.test(desc)) score += 1.5;
    else if (SAVE_WEAK.test(desc)) score += 0.75;
  }
  return Math.min(3, score);
}

function dispelScore(hero: DfHero): number {
  let score = 0;
  for (const { a, desc } of abilityTexts(hero)) {
    if (!DISPEL.test(desc)) continue;
    if (a.target_team === TEAM_ENEMY) continue;
    const onAllies = a.target_team === TEAM_FRIENDLY || a.target_team === TEAM_BOTH || /allies|allied/.test(desc);
    const strong = /strong dispel/.test(a.desc_loc.toLowerCase());
    score = Math.max(score, strong && onAllies ? 3 : onAllies ? 2 : 1);
  }
  return score;
}

function sustainScore(hero: DfHero): number {
  const n = abilityTexts(hero).filter(({ desc }) => SUSTAIN.test(desc)).length;
  return Math.min(3, n);
}

function waveclearScore(hero: DfHero, roles: RoleLevels): number {
  const aoeNukes = usableAbilities(hero).filter((a) => a.damage !== 0 && a.target_team !== TEAM_FRIENDLY && isAoe(a)).length;
  return Math.min(3, aoeNukes + roles[ROLE.pusher] / 2);
}

function initiationScore(hero: DfHero, roles: RoleLevels, parts: ControlPart[]): number {
  const aoeHard = parts.some((p) => p.aoe && HARD_TYPES.has(p.type) && p.type !== 'bash' && p.dur >= 1);
  const singleHard = parts.some((p) => HARD_TYPES.has(p.type) && p.type !== 'bash' && p.dur >= 1.5);
  const mobile = abilityTexts(hero).some(({ desc }) => MOBILITY.test(desc));
  const fromKit = aoeHard ? (mobile ? 3 : 2) : singleHard && mobile ? 1.5 : 0;
  return Math.max(roles[ROLE.initiator], fromKit);
}

export interface DurationBin {
  duration_bin: number;
  games_played: number;
  wins: number;
}

/** Win-rate slope over game length: >0 means the hero gets stronger the longer the game goes. */
export function latenessFromDurations(bins: DurationBin[]): { slope: number; games: number } {
  const pts = bins
    .filter((b) => b.games_played >= 10)
    .map((b) => ({ x: b.duration_bin / 60, y: b.wins / b.games_played, w: b.games_played }))
    .filter((p) => p.x >= 15 && p.x <= 70);
  const games = pts.reduce((s, p) => s + p.w, 0);
  if (pts.length < 3 || games === 0) return { slope: 0, games };
  const mx = pts.reduce((s, p) => s + p.w * p.x, 0) / games;
  const my = pts.reduce((s, p) => s + p.w * p.y, 0) / games;
  const cov = pts.reduce((s, p) => s + p.w * (p.x - mx) * (p.y - my), 0);
  const varx = pts.reduce((s, p) => s + p.w * (p.x - mx) ** 2, 0);
  // Percentage points of win rate per 10 minutes of game time.
  return { slope: varx > 0 ? (cov / varx) * 1000 : 0, games };
}

export function computeTraits(
  hero: DfHero,
  roles: RoleLevels,
  durability01: number,
  durations: DurationBin[],
): HeroTraits {
  const parts = controlParts(hero);
  const control = parts.reduce((s, p) => s + p.value, 0);
  const hardSeconds = parts
    .filter((p) => HARD_TYPES.has(p.type) && p.type !== 'bash')
    .reduce((s, p) => s + Math.min(p.dur, MAX_COUNTED_DURATION), 0);
  const bkbValue = parts.filter((p) => p.bkb && p.type !== 'slow').reduce((s, p) => s + p.value, 0);

  const heuristicLate = 0.5 * (roles[ROLE.carry] / 3) - 0.4 * (roles[ROLE.support] / 3) + (hero.primary_attr === 1 ? 0.15 : 0);
  const { slope, games } = latenessFromDurations(durations);
  const dataLate = Math.max(-1, Math.min(1, slope / 4));
  const lateness = games >= 300 ? 0.6 * dataLate + 0.4 * heuristicLate : heuristicLate;

  return {
    dmg: damageSplit(hero, roles),
    control: round(control),
    hardSeconds: round(hardSeconds),
    controlParts: parts,
    bkbPierce: round(Math.min(3, bkbValue / 1.5)),
    initiation: round(initiationScore(hero, roles, parts)),
    save: round(saveScore(hero)),
    push: roles[ROLE.pusher],
    waveclear: round(waveclearScore(hero, roles)),
    durability: round(0.6 * roles[ROLE.durable] + 0.4 * 3 * durability01),
    sustain: sustainScore(hero),
    escape: roles[ROLE.escape],
    dispel: dispelScore(hero),
    lateness: round(Math.max(-1, Math.min(1, lateness))),
    origin: 'auto',
  };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
