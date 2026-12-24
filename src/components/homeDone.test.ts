import { describe, expect, it } from 'vitest';
import type { Campaign } from '../model/types';
import { newForce, newUnit } from '../model/factory';
import { levelJobs, weekTicks } from './homeDone';

const campaign = (more: Partial<Campaign> = {}) =>
  ({ id: 'c', name: 'C', updatedAt: '', round: 3, roundStarted: '2026-03-09', threat: 0, factions: [{ id: 'A' }], sectors: [], log: [], rounds: [{ round: 2, date: '2026-03-09' }], ...more }) as unknown as Campaign;

const force = (claimedRound?: number) => {
  const f = newForce('Spears');
  f.nexus = { factionId: 'A', permanentTables: [], tempTables: [], traitTokens: 0, pending: [], claimedRound };
  return f;
};

describe('weekTicks', () => {
  it('ticks nothing when nothing shows as done', () => {
    expect(weekTicks(campaign(), [force(1)], 'A', null)).toEqual([]);
  });

  it('ticks income, a journal choice and a report collected this round', () => {
    const f = force(2);
    f.battleLog = [{ id: 'r', battleId: 'b', opponent: 'Echoes', undo: { round: 3 } }] as never;
    const c = campaign({ journals: [{ factionId: 'A', round: 3, picked: 0 }] as never });
    expect(weekTicks(c, [f], 'A', null)).toEqual(['Round income claimed.', 'Your journal choice is made.', 'Battle rewards collected: Spears vs Echoes.']);
  });

  it("leaves out an earlier round's work", () => {
    const f = force(1);
    f.battleLog = [{ id: 'r', battleId: 'b', opponent: 'Echoes', undo: { round: 2 } }] as never;
    const c = campaign({ journals: [{ factionId: 'A', round: 2, picked: 0, pickedOn: '2026-03-02' }] as never });
    expect(weekTicks(c, [f], 'A', null)).toEqual([]);
  });
});

describe('levelJobs', () => {
  const ready = (name: string) => {
    const f = newForce(name);
    f.units = [newUnit({ unitType: 'Spear', xp: 12 })];
    return f;
  };

  it('names each force while there are few', () => {
    expect(levelJobs([ready('A'), newForce('Empty')]).map((j) => j.text)).toEqual(['Level up Spear.']);
  });

  it('folds many forces into one line', () => {
    expect(levelJobs([ready('A'), ready('B'), ready('C')]).map((j) => j.text)).toEqual(['Level up 3 units across 3 forces.']);
  });
});
