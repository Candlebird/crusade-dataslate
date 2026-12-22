import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import type { Campaign } from '../model/types';
import { STANDARD_MISSION } from './missions';
import { unitsUsed } from './nexus';
import { beforePatrol, patrolPays, startPatrol, turnBackPatrol } from './patrol';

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

describe('turning back from a patrol', () => {
  const force = (linked: boolean) => {
    const f = newForce('Test');
    f.units.push(newUnit({ id: 'a' }));
    if (linked) f.nexus = { factionId: 'A', permanentTables: [], tempTables: [], traitTokens: 0, pending: [], usedUnits: { round: 2, ids: [] } };
    return f;
  };
  let id = 0;
  const newId = () => `x${id++}`;
  const send = (f: ReturnType<typeof force>, camp: Campaign | undefined, date: string) => {
    startPatrol(f, camp, { points: 500, mission: STANDARD_MISSION, unitIds: ['a'], date });
    return turnBackPatrol(f, date, newId);
  };
  const xp = (f: ReturnType<typeof force>) => f.units[0].xp;

  it('pays once a campaign round, however often a patrol is sent', () => {
    const f = force(true);
    send(f, c, '2026-10-20');
    expect(xp(f)).toBe(1);
    send(f, c, '2026-10-20');
    send(f, c, '2026-10-21');
    expect(xp(f)).toBe(1);
    expect(f.patrolSighting).toBeUndefined();
    send(f, { ...c, round: 3 }, '2026-10-28');
    expect(xp(f)).toBe(2);
  });

  it('pays once a day for a force outside a campaign', () => {
    const f = force(false);
    send(f, undefined, '2026-10-20');
    expect(patrolPays(f, undefined, '2026-10-20')).toBe(false);
    expect(send(f, undefined, '2026-10-20')).toContain('no XP');
    expect(xp(f)).toBe(1);
    expect(f.patrolDay).toEqual({ key: '2026-10-20', n: 2 });
    send(f, undefined, '2026-10-21');
    expect(xp(f)).toBe(2);
  });

  it('pays for a sighting saved before patrols were counted', () => {
    const f = force(false);
    f.patrolSighting = { points: 500, mission: STANDARD_MISSION, unitIds: ['a'], date: '2026-10-19', worn: [] };
    turnBackPatrol(f, '2026-10-20', newId);
    expect(xp(f)).toBe(1);
    expect(turnBackPatrol(f, '2026-10-20', newId)).toBe('');
    expect(xp(f)).toBe(1);
  });
});
