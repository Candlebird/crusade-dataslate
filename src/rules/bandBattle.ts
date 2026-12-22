import type { Campaign, CatalogBook, Force, Marauder, Settings } from '../model/types';
import { bandFightSize } from './difficulty';
import { positionOf } from './movement';
import { STANDARD_MISSION } from './missions';
import { MARAUDERS } from './nexusData';
import { raidBand, raiderPool } from './raiders';
import { FORMATS, addExtras, loadForce, loadUnits, newBattle, type TrackedBattle } from './tracker';

// A band that was barred turns on whoever barred it: the fight, set up for the auto-battle. The faction's detachment
// that stood in the band's way (or any of its detachments) against squads from the other armies, to the band's Supply
// (no more than the band of the sector it fights at: bandFightSize).

/** The faction's detachment that barred the band, or any of its detachments. */
export function bandBlocker(c: Campaign, m: Marauder, factionId: string, forces: Force[]): Force | undefined {
  const mine = forces.filter((f) => f.nexus?.factionId === factionId);
  return mine.find((f) => positionOf(c, f)?.id === m.barred?.sectorId) ?? mine[0];
}

/** The detachments standing in the band's sector, which may go and fight it (one faction's, or everyone's without it). */
export const bandHunters = (c: Campaign, m: Marauder, forces: Force[], factionId?: string): Force[] =>
  forces.filter((f) => f.nexus && c.factions.some((x) => x.id === f.nexus!.factionId)
    && (!factionId || f.nexus.factionId === factionId) && positionOf(c, f)?.id === m.sectorId);

/** The faction has already fought this band this round: one try a round, so nobody can replay it until they win. */
export const foughtBand = (c: Campaign, m: Marauder, factionId: string) =>
  c.log.some((e) => e.marauder?.id === m.id && e.attacker === factionId && e.round === (c.round ?? 1));

/** A battle (team A the faction, team B the band). `forceId`: the detachment that fights; else the one that barred the band. */
export function bandBattle(c: Campaign, m: Marauder, factionId: string, forces: Force[], books: CatalogBook[], settings: Settings, rand = Math.random, forceId?: string): TrackedBattle {
  const b = newBattle(STANDARD_MISSION, `band-${m.id}`, '', rand, FORMATS.find((x) => x.label === '1 v AI'));
  const me = b.sides.find((x) => !x.ai)!;
  const f = forces.find((x) => x.id === forceId) ?? bandBlocker(c, m, factionId, forces);
  if (f) loadForce(me, f, undefined, settings, c);
  const band = b.sides.find((x) => x.ai)!;
  loadUnits(band, m.name, raidBand(raiderPool(books, forces, f), bandFightSize(c, m.strength, m.barred?.sectorId ?? m.sectorId), MARAUDERS.squads, rand).map((x) => x.unit));
  addExtras(b, c, forces);
  return b;
}
