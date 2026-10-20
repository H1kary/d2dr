import { z } from 'zod';
import type { Bracket, Hero, HeroId, HeroMeta, MetaStats, RoleLevels } from '../types';
import { ROLE } from '../types';
import type { ComfortStat } from '../engine/score';
import { type Fetcher, OPENDOTA_URL } from './http';

/** OpenDota rank tiers 1..8 (Herald..Immortal) grouped into our brackets. */
export const OD_TIERS: Record<Bracket, number[]> = {
  ALL: [1, 2, 3, 4, 5, 6, 7, 8],
  HERALD_GUARDIAN: [1, 2],
  CRUSADER_ARCHON: [3, 4],
  LEGEND_ANCIENT: [5, 6],
  DIVINE_IMMORTAL: [7, 8],
};

/**
 * Without real position data, guess how often a hero plays each position from Valve's role
 * levels. Only used to pick sensible defaults; the UI says positions are estimated.
 */
export function heuristicPosShares(r: RoleLevels): [number, number, number, number, number] {
  const raw = [
    (1.2 * r[ROLE.carry] ** 2) / 3,
    0.3 * r[ROLE.carry] + r[ROLE.nuker] * 0.7 + r[ROLE.escape] * 0.15,
    r[ROLE.durable] * 0.7 + r[ROLE.initiator] * 0.7,
    r[ROLE.support] * 0.8 + r[ROLE.disabler] * 0.5 + r[ROLE.initiator] * 0.4,
    r[ROLE.support] * 1.2,
  ].map((x) => x + 0.1);
  const sum = raw.reduce((s, x) => s + x, 0);
  return raw.map((x) => x / sum) as [number, number, number, number, number];
}

const heroStatsRow = z.object({ id: z.number() }).catchall(z.unknown());

export async function fetchOpenDotaMeta(fetcher: Fetcher, bracket: Bracket, heroes: Hero[], asOf: string): Promise<MetaStats> {
  const res = await fetcher(`${OPENDOTA_URL}/heroStats`);
  if (!res.ok) throw new Error(`OpenDota: HTTP ${res.status}`);
  const rows = z.array(heroStatsRow).parse(await res.json());
  return metaFromHeroStats(rows, bracket, heroes, asOf);
}

export function metaFromHeroStats(rows: { id: number; [k: string]: unknown }[], bracket: Bracket, heroes: Hero[], asOf: string): MetaStats {
  const byId = new Map(heroes.map((h) => [h.id, h]));
  const out: Record<HeroId, HeroMeta> = {};
  for (const row of rows) {
    const hero = byId.get(row.id);
    if (!hero) continue;
    let n = 0;
    let w = 0;
    for (const t of OD_TIERS[bracket]) {
      n += Number(row[`${t}_pick`] ?? 0);
      w += Number(row[`${t}_win`] ?? 0);
    }
    const shares = heuristicPosShares(hero.roleLevels);
    out[row.id] = {
      n,
      w,
      pos: shares.map((s) => ({ n: Math.round(n * s), w: Math.round(w * s) })) as HeroMeta['pos'],
    };
  }
  return { bracket, asOf, source: 'opendota', hasPositions: false, heroes: out };
}

const STEAM64_BASE = 76561197960265728n;

/** Accepts a Steam32 account id, a Steam64 id, or a profile URL containing one. */
export function parseAccountId(input: string): number | null {
  const digits = input.trim().match(/\d{5,20}/)?.[0];
  if (!digits) return null;
  const big = BigInt(digits);
  const id = big > STEAM64_BASE ? big - STEAM64_BASE : big;
  return id > 0n && id < 2n ** 32n ? Number(id) : null;
}

const playerHero = z.object({ hero_id: z.coerce.number(), games: z.number(), win: z.number() });

export async function fetchPlayerHeroes(fetcher: Fetcher, accountId: number): Promise<Record<HeroId, ComfortStat>> {
  const res = await fetcher(`${OPENDOTA_URL}/players/${accountId}/heroes`);
  if (!res.ok) throw new Error(`OpenDota: HTTP ${res.status}`);
  const rows = z.array(playerHero).parse(await res.json());
  const out: Record<HeroId, ComfortStat> = {};
  for (const r of rows) if (r.games > 0) out[r.hero_id] = { games: r.games, wins: r.win };
  return out;
}
