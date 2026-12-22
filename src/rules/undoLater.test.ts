import { describe, expect, it } from 'vitest';
import { newForce } from '../model/factory';
import { DEFAULT_SETTINGS as settings, type Campaign } from '../model/types';
import { STANDARD_MISSION } from './missions';
import { assetsOf } from './rounds';
import { newBattle, nextRound, setHolder, setObjectives, undoFewerMarkers, undoNextRound, type TrackedBattle, type TrackerSide } from './tracker';
import { undoBlocked, unrecordSide } from './undoBattle';

const side = (patch: Partial<TrackerSide> = {}) =>
  ({ id: 's1', name: 'One', team: 'A', units: [{ id: 'u', activated: false, wounds: 0 }], manipulations: [], vpAdjust: 0, ...patch }) as unknown as TrackerSide;
const battle = (s = side()) => ({ ...newBattle(STANDARD_MISSION, 'b', '', () => 0), sides: [s] }) as TrackedBattle;

describe('taking back a next round', () => {
  it('puts back the round and activations and keeps what was marked since', () => {
    const b = battle();
    setHolder(b, 0, 'A');
    b.sides[0].units[0].activated = true;
    const before = structuredClone(b);
    nextRound(b);
    (b.sides[0].units[0] as { wounds: number }).wounds = 2;
    setHolder(b, 1, 'B');
    undoNextRound(b, before);
    expect(b.round).toBe(1);
    expect(b.control).toEqual([['A', 'B', '']]);
    expect(b.sides[0].units[0]).toMatchObject({ activated: true, wounds: 2 });
  });

  it('does nothing once the battle is further on', () => {
    const b = battle();
    const before = structuredClone(b);
    nextRound(b);
    nextRound(b);
    undoNextRound(b, before);
    expect(b.round).toBe(3);
  });

  it('brings dropped markers back with their holders', () => {
    const b = battle();
    setHolder(b, 2, 'A');
    const before = structuredClone(b);
    setObjectives(b, 2);
    setHolder(b, 0, 'B');
    nextRound(b);
    undoFewerMarkers(b, before, 2);
    expect(b.objectives).toBe(3);
    expect(b.control).toEqual([['B', '', 'A'], ['B', '', 'A']]);
  });
});

describe('taking back a battle report', () => {
  it('lets the side claim again, also from the history', () => {
    const d = {
      battle: { ...battle(), recorded: ['s1', 's2'] },
      battleHistory: [{ ...battle(), recorded: ['s1'], finishedAt: '' }, { ...battle(), id: 'other', recorded: ['s1'], finishedAt: '' }],
    };
    unrecordSide(d, { battleId: 'b', sideId: 's1' });
    expect(d.battle.recorded).toEqual(['s2']);
    expect(d.battleHistory.map((x) => x.recorded)).toEqual([[], ['s1']]);
  });

  const campaign = (wins: number, spent: number): Campaign => ({
    id: 'c', name: 'T', updatedAt: '', sectors: [],
    factions: [{ id: 'A', name: 'A', player: '', color: '#f00' }],
    log: Array.from({ length: wins }, (_, i) => ({ id: `w${i}`, date: '', sectorId: '', attacker: 'A', defender: 'B', winner: 'A', notes: '', skirmish: true, round: 1 })),
    assetsSpent: Array.from({ length: spent }, (_, i) => ({ id: `a${i}`, factionId: 'A', round: 1, asset: 'rerolls' })),
  } as unknown as Campaign);
  const blocked = (c: Campaign) => {
    const f = newForce('F');
    f.battleLog = [{ id: 'r', undo: { units: [], counters: {}, nexus: [], used: [], ledger: [], swept: [], skirmishId: 'w0' } }] as unknown as typeof f.battleLog;
    return undoBlocked(f, c, settings, 'r');
  };

  it('is refused once the asset the win earned is spent', () => {
    expect(assetsOf(campaign(1, 0), 'A').earned).toBe(1);
    expect(blocked(campaign(1, 0))).toBe('');
    expect(blocked(campaign(1, 1))).toMatch(/Strategic Asset/);
    expect(blocked(campaign(2, 1))).toBe('');
    // Past the cap of two, another win still counts.
    expect(blocked(campaign(3, 2))).toBe('');
  });
});
