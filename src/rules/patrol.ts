/** A solo patrol once it has set out: used up for the round, and its sighting kept until it is fought or turned down. */
import type { Campaign, Force, Unit } from '../model/types';
import type { MissionDef } from './missions';
import { declinePatrol } from './downtime';
import { SOLO_PATROL } from './downtimeData';
import { currentRound, markUnitsUsed, roundMark, unitsUsed } from './nexus';

/** What a patrol ran into, saved on the force so a reload can't reroll it. */
export interface PatrolSighting {
  points: number;
  mission: MissionDef;
  echoes?: Unit[];
  unitIds: string[];
  date: string;
  /** Units already Battle-Worn when the patrol left (its own units count as used from then on). */
  worn: string[];
  /** Turning back from it pays no XP: the round's (outside a campaign, the day's) patrol was already used. */
  unpaid?: boolean;
}

/** Would a patrol sent out on `date` pay for turning back? `c` is the campaign, when the force is part of it. */
export function patrolPays(f: Force, c: Campaign | undefined, date: string): boolean {
  if (c && f.nexus) return f.nexus.patrolRound !== currentRound(c);
  return f.patrolDay?.key !== date || f.patrolDay.n < SOLO_PATROL.paidPerDay;
}

/** Send the patrol out: mark it used and keep what it found. `c` is the campaign, when the force is part of it. */
export function startPatrol(f: Force, c: Campaign | undefined, found: Omit<PatrolSighting, 'worn' | 'unpaid'>) {
  f.patrolSighting = { ...found, worn: unitsUsed(f, c), ...(patrolPays(f, c, found.date) ? {} : { unpaid: true }) };
  if (!c || !f.nexus) {
    f.patrolDay = { key: found.date, n: (f.patrolDay?.key === found.date ? f.patrolDay.n : 0) + 1 };
    return;
  }
  markUnitsUsed(f, c, found.unitIds);
  f.nexus.patrolRound = currentRound(c);
}

/** The force as it stood when the patrol left, so its own units don't fight it Battle-Worn. Once that round has ended
 *  every unit is free again, so the force stands as it is now. */
export function beforePatrol(f: Force, c: Campaign | undefined): Force {
  if (!c || !f.nexus || !f.patrolSighting || f.nexus.patrolRound !== currentRound(c)) return f;
  return { ...f, nexus: { ...f.nexus, usedUnits: { ...roundMark(c), ids: f.patrolSighting.worn } } };
}

/** The patrol goes in to fight: the sighting is spent, and its units have gone out in the round the fight is in (a later
 *  one than they left in, too), so nobody gets two fresh fights in a round. */
export function fightPatrol(f: Force, c: Campaign | undefined) {
  if (!f.patrolSighting) return;
  if (c && f.nexus) markUnitsUsed(f, c, f.patrolSighting.unitIds);
  delete f.patrolSighting;
}

/** Leave what was found alone. Pays the sighting XP unless the patrol was already used; returns the line to show. */
export function turnBackPatrol(f: Force, date: string, newId: () => string): string {
  const met = f.patrolSighting;
  if (!met) return '';
  delete f.patrolSighting;
  if (met.unpaid) return 'Solo patrol turned back: no XP this time.';
  return declinePatrol(f, met.unitIds, met.points, date, newId);
}
