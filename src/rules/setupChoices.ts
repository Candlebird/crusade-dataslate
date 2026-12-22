/**
 * What the owner chose on the battle set-up, carried over when picking a sector or attacker builds the battle afresh.
 */
import type { Campaign, Force } from '../model/types';
import { DEFAULT_POINTS } from './data';
import { supplyLimit } from './detachments';
import { aiDefended } from './difficulty';
import { ECHOES } from './nexusData';
import { reformat, type TrackedBattle, type TrackerSide } from './tracker';

export interface SetupChoices {
  points?: number;
  format?: Parameters<typeof reformat>[1];
  attacker?: string;
  /** Forces the owner put on a side, or ticked units for. */
  forces: Set<string>;
}

/** Take the force and its army off a side. */
export function clearSide(x: TrackerSide) {
  Object.assign(x, { name: x.ai ? 'AI' : 'Player', forceId: undefined, listId: undefined, units: [], roster: undefined, bp: 0, manipulations: [], away: undefined, assets: undefined });
}

/** A side's place: its team, player or AI, and which of those it is. */
function place(b: TrackedBattle, x: TrackerSide): string {
  const same = b.sides.filter((y) => y.team === x.team && !y.ai === !x.ai);
  return `${x.team} ${x.ai ? 'ai' : 'player'} ${same.indexOf(x)}`;
}

/**
 * Put the choices made on `old` back onto the freshly built `next`, where they still hold: over a sector the attacking
 * side takes the attacker's forces and the other the owner's, and the Voidspawn's own sectors are defended by the AI.
 */
export function keepChoices(next: TrackedBattle, old: TrackedBattle, chose: SetupChoices, attacker: string | undefined, c: Campaign | undefined, forces: Force[]) {
  const sector = c?.sectors.find((x) => x.id === next.sectorId);
  const echoesHold = !!sector && (aiDefended(sector) || sector.type === 'void');
  if (chose.format && !(echoesHold && chose.format.teams.slice(1).some((t) => t.includes('player')))) reformat(next, chose.format);
  const fits = (x: TrackerSide, f: Force) => {
    if (!sector || !next.attacker) return true;
    const faction = f.nexus?.factionId;
    if (x.team === next.attacker) return faction === attacker;
    return sector.owner && sector.owner !== ECHOES.id ? faction === sector.owner : faction !== attacker;
  };
  const kept = new Map<string, TrackerSide>();
  for (const was of old.sides) {
    const f = forces.find((x) => x.id === was.forceId);
    if (!f || !chose.forces.has(f.id)) continue;
    const to = next.sides.find((x) => place(next, x) === place(old, was));
    if (to && fits(to, f)) kept.set(to.id, was);
  }
  const taken = new Set([...kept.values()].map((x) => x.forceId));
  for (const side of next.sides) {
    const was = kept.get(side.id);
    if (was) Object.assign(side, { ...structuredClone(was), id: side.id, team: side.team, ai: side.ai });
    // The same force, filled in somewhere else by itself.
    else if (side.forceId && taken.has(side.forceId)) clearSide(side);
  }
  if (chose.points === undefined) {
    const lead = forces.find((f) => f.id === next.sides[0]?.forceId);
    next.points = (lead && supplyLimit(lead)) || DEFAULT_POINTS;
  } else next.points = chose.points;
}
