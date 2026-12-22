import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import type { Campaign } from '../model/types';
import { STANDARD_MISSION } from './missions';
import { unitsUsed } from './nexus';
import { beforePatrol, startPatrol } from './patrol';

const c = { id: 'c', name: 'C', updatedAt: '', round: 2, threat: 0, factions: [], sectors: [], log: [] } as unknown as Campaign;

describe('a patrol setting out', () => {
  it('is used for the round and keeps its sighting, without wearing its own units', () => {
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a' }), newUnit({ id: 'b' }));
    f.nexus = { factionId: 'A', permanentTables: [], tempTables: [], traitTokens: 0, pending: [], usedUnits: { round: 2, ids: ['b'] } };
    startPatrol(f, c, { points: 500, mission: STANDARD_MISSION, unitIds: ['a'], date: '2026-10-20' });
    expect(f.nexus.patrolRound).toBe(2);
    expect(unitsUsed(f, c)).toEqual(['b', 'a']);
    expect(f.patrolSighting).toMatchObject({ points: 500, unitIds: ['a'], worn: ['b'] });
    expect(unitsUsed(beforePatrol(f, c), c)).toEqual(['b']);
  });

  it('saves the sighting for a force outside the campaign', () => {
    const f = newForce('Test');
    startPatrol(f, undefined, { points: 400, mission: STANDARD_MISSION, unitIds: [], date: '2026-10-20' });
    expect(f.patrolSighting!.points).toBe(400);
    expect(beforePatrol(f, undefined)).toBe(f);
  });
});
