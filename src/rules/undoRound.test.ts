import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import type { Campaign } from '../model/types';
import { defaultCounts, defaultMap, generateMap, type Rand } from './hexmap';
import { ECHOES, emptyNexus } from './nexus';
import { endRound, roundEndCopy, undoneRound, undoRoundCheck } from './rounds';

// Undoing a round end: allowed straight after it, refused once anything has happened that the campaign copy can't carry.

const seeded = (seed: number): Rand => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

function world() {
  const c: Campaign = {
    id: 'c', name: 'T', updatedAt: '2026-01-01T00:00:00Z', round: 1, roundStarted: '2026-01-01', log: [], sectors: [],
    factions: [{ id: 'A', name: 'Alpha', player: '', color: '#f00' }, { id: 'B', name: 'Bravo', player: '', color: '#00f' }],
  };
  const m = defaultMap(2);
  generateMap(c, { cols: m.cols, rows: m.rows, seed: 'undo', counts: defaultCounts(2), startingSectors: 2, replace: true });
  const force = (id: string, factionId: string) => {
    const f = newForce();
    f.id = id;
    f.units = [newUnit({ name: 'Lord', rules: ['Hero'], xp: 40, points: 100 })];
    f.nexus = emptyNexus(factionId);
    return f;
  };
  return { c, forces: [force('fa', 'A'), force('fb', 'B')] };
}

/** Plays `rounds` round ends and returns the campaign just before and just after the last. */
function play(seed: number, rounds: number) {
  const { c, forces } = world();
  const rand = seeded(seed);
  let before = structuredClone(c);
  for (let i = 0; i < rounds; i++) {
    before = structuredClone(c);
    endRound(c, rand, '2026-02-01', forces, []);
  }
  return { before, now: c, forces };
}

describe('undoing a round end', () => {
  it('is allowed straight after the end, whatever the round brought', () => {
    let spreads = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { before, now, forces } = play(seed, 1 + (seed % 9));
      spreads += now.log.filter((e) => e.spread).length;
      expect({ seed, blocked: undoRoundCheck(now, before, forces).blocked }).toEqual({ seed, blocked: [] });
    }
    expect(spreads).toBeGreaterThan(0);
  });

  const refused = (change: (now: Campaign, p: ReturnType<typeof play>) => void, lockedIn = 0) => {
    const p = play(3, 2);
    change(p.now, p);
    return undoRoundCheck(p.now, p.before, p.forces, lockedIn).blocked.join(' ');
  };

  it('is refused once anything has happened since', () => {
    expect(refused((c) => c.log.push({ id: 'x', date: '', sectorId: c.sectors[0].id, attacker: 'A', defender: ECHOES.id, winner: 'A', notes: '', round: c.round }))).toMatch(/recorded/);
    expect(refused((c) => (c.assetsSpent = { A: { shardMine: 1 } } as never))).toMatch(/Asset/);
    expect(refused(() => {}, 1)).toMatch(/locked in/);
    expect(refused((_, p) => (p.forces[0].nexus!.claimedRound = 2))).toMatch(/income/);
    expect(refused((c) => (c.factions[0].techs = ['t']))).toMatch(/Alpha/);
    expect(refused((c) => (c.duels = [{ id: 'd' } as never]))).toMatch(/Duel/);
    expect(refused((c) => c.round!++)).toMatch(/not from the round/);
  });

  it('takes the latest state of the round just ended, and starts its week again', () => {
    const { before, now } = play(5, 3);
    const older = { campaign: { ...before, updatedAt: '2026-01-01' } };
    const newer = { campaign: { ...before, updatedAt: '2026-01-05' } };
    expect(roundEndCopy(now, [older, newer, { campaign: now }])).toBe(newer);
    expect(undoneRound(before, '2026-03-01')).toMatchObject({ round: before.round, roundStarted: '2026-03-01' });
  });
});
