/** A solo patrol once it has set out: used up for the round, and its sighting kept until it is fought or turned down. */
import type { Campaign, Force, Unit } from '../model/types';
import type { MissionDef } from './missions';
import { currentRound, markUnitsUsed, unitsUsed } from './nexus';

/** What a patrol ran into, saved on the force so a reload can't reroll it. */
export interface PatrolSighting {
  points: number;
  mission: MissionDef;
  echoes?: Unit[];
  unitIds: string[];
  date: string;
  /** Units already Battle-Worn when the patrol left (its own units count as used from then on). */
  worn: string[];
}

/** Send the patrol out: mark it used and keep what it found. `c` is the campaign, when the force is part of it. */
export function startPatrol(f: Force, c: Campaign | undefined, found: Omit<PatrolSighting, 'worn'>) {
  f.patrolSighting = { ...found, worn: unitsUsed(f, c) };
  if (!c || !f.nexus) return;
  markUnitsUsed(f, c, found.unitIds);
  f.nexus.patrolRound = currentRound(c);
}

/** The force as it stood when the patrol left, so its own units don't fight it Battle-Worn. */
export function beforePatrol(f: Force, c: Campaign | undefined): Force {
  if (!c || !f.nexus || !f.patrolSighting) return f;
  return { ...f, nexus: { ...f.nexus, usedUnits: { round: currentRound(c), ids: f.patrolSighting.worn } } };
}
