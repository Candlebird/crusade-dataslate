import { describe, expect, it } from 'vitest';
import { mergeDocs, paidTwice } from '../cloud/mergeForce';
import { newForce, newUnit } from '../model/factory';
import type { Campaign, Force } from '../model/types';
import { cycled, freshCampaign, freshForce, staleCycle } from './cycle';
import { expeditionsLeft, offTableLeft } from './downtime';
import { EXPEDITION, OFF_TABLE_XP } from './downtimeData';
import { reorganisedThisRound } from './detachments';
import { journalBlock } from './journalStatus';
import { emptyNexus, unitsUsed } from './nexus';
import { stepOrders } from './orderRound';
import type { OrderRound } from './orders';
import { assetsOf, claimableRounds, roundDue } from './rounds';

const AT = '2026-06-10T12:00:00.000Z';
const NOW = Date.parse(AT);

/** A campaign back on round 7, though everything around it had got to round 9. */
function war(): Campaign {
  const ended = (round: number) => ({ round, date: '2026-05-01', holdings: { f1: [] }, underdog: {} });
  return {
    id: 'c', name: 'War', updatedAt: AT, round: 7, roundStarted: '2026-05-01', log: [{ id: 'e', round: 7, skirmish: true, winner: 'f1' }],
    factions: [{ id: 'f1', name: 'One', player: '', color: '#fff', warlord: { forceId: 'a', unitId: 'u', since: 1 } }],
    sectors: [{ id: 's', name: 'S', exchanged: 7 }, { id: 't', name: 'T', exchanged: 6 }], rounds: [5, 6].map(ended),
    assetsSpent: [{ id: 'x', round: 7, factionId: 'f1', asset: 'forcedMarch', date: '2026-05-02' }],
    movedFrom: { round: 9, positions: { a: null } }, journals: [{ id: 'j', factionId: 'f1', round: 7, picked: 0 }],
  } as unknown as Campaign;
}
function force(id = 'a'): Force {
  const f = newForce('Alpha');
  f.id = id;
  f.nexus = {
    ...emptyNexus('f1'), claimedRound: 8, patrolRound: 7, reorganisedRound: 7, matchBonus: { round: 7, count: 2 }, usedUnits: { round: 7, ids: ['u'] },
    expeditions: { round: 7, n: EXPEDITION.perFaction }, tasks: { round: 7, units: { u: 'recon' } }, garrisonsPaid: ['s@5', 's@7', 't@8'],
  };
  f.units = [newUnit({ id: 'u', offTableXp: { key: '2026-W24', n: OFF_TABLE_XP.perWeek } })];
  f.patrolDay = { key: '2026-06-10', n: 3 };
  f.featRepeats = { trainWin: { key: '2026-W24', n: 4, last: '2026-06-09' } };
  f.umbraShards = 12;
  return f;
}

describe('a fresh start for the round', () => {
  it('opens every round, weekly and daily limit of a force, once, and takes nothing earned', () => {
    const c = war();
    const f = force();
    expect(freshForce(c, f)).toBe(false); // Nobody asked for one.
    freshCampaign(c, AT, '2026-06-10');
    expect(freshForce(c, f)).toBe(true);
    expect(unitsUsed(f, c)).toEqual([]);
    expect(f.nexus).toMatchObject({ claimedRound: 6, garrisonsPaid: ['s@5'] });
    for (const k of ['patrolRound', 'reorganisedRound', 'matchBonus', 'usedUnits', 'expeditions', 'tasks']) expect(f.nexus).not.toHaveProperty(k);
    expect(offTableLeft(f.units[0], '2026-W24')).toBe(OFF_TABLE_XP.perWeek);
    expect(f.patrolDay).toBeUndefined();
    expect(f.featRepeats!.trainWin).toMatchObject({ key: '', n: 4 });
    expect(f.umbraShards).toBe(12);
    // What it does afterwards counts, and is not cleared again.
    f.nexus!.patrolRound = 7;
    expect(freshForce(c, f)).toBe(false);
    expect(f.nexus!.patrolRound).toBe(7);
  });

  it('pays the rounds played again when they end, and never raises a force that is behind', () => {
    const c = war();
    freshCampaign(c, AT, '2026-06-10');
    const [f, late] = [force(), force('b')];
    late.nexus!.claimedRound = 3;
    freshForce(c, f);
    freshForce(c, late);
    expect(late.nexus!.claimedRound).toBe(3);
    expect(claimableRounds(c, f.nexus!, [f])).toEqual([]);
    c.rounds!.push({ ...c.rounds![1], round: 7 });
    c.round = 8;
    expect(claimableRounds(c, f.nexus!, [f]).map((r) => r.round)).toEqual([7]);
  });

  it('counts for a faction before its other player has opened the app', () => {
    const c = war();
    const [mine, away] = [force(), force('b')];
    freshCampaign(c, AT, '2026-06-10');
    freshForce(c, mine);
    expect(staleCycle(c, away)).toBe(true);
    expect(expeditionsLeft(mine, [mine, away], c)).toBe(EXPEDITION.perFaction);
    expect(reorganisedThisRound(c, [mine, away].map((f) => cycled(c, f)), 'f1')).toBe(false);
    c.rounds!.push({ ...c.rounds![1], round: 7 });
    c.round = 8;
    expect(claimableRounds(c, mine.nexus!, [mine, away]).map((r) => r.round)).toEqual([7]);
    expect(away.nexus!.claimedRound).toBe(8); // Only its owner's device may change it.
    freshForce(c, away); // Its owner comes by a round later: round 7 is still theirs to collect.
    expect(claimableRounds(c, away.nexus!, [mine, away]).map((r) => r.round)).toEqual([7]);
  });

  it('starts the week again, gives spent Assets back and lets Warlords have a new journal', () => {
    const c = war();
    expect(roundDue(c, new Date(2026, 5, 10, 12))).toBe(true);
    freshCampaign(c, AT, '2026-06-10');
    expect(roundDue(c, new Date(2026, 5, 10, 12))).toBe(false);
    expect(c.round).toBe(7);
    expect(assetsOf(c, 'f1')).toMatchObject({ spent: [], left: 1 });
    expect(journalBlock(c, 'f1')).toBeUndefined();
    expect(c.sectors.map((s) => s.exchanged)).toEqual([undefined, 6]);
    expect(c.movedFrom).toBeUndefined();
    expect(c.log).toHaveLength(1);
  });

  it('is always later than the last going back, and a copy from before it does not clear anything again', () => {
    const c = war();
    c.wentBack = '2030-01-01T00:00:00.000Z';
    freshCampaign(c, AT);
    expect(c.wentBack! > '2030-01-01T00:00:00.000Z').toBe(true);
    const f = force();
    freshForce(c, f);
    expect(staleCycle(war(), f)).toBe(false);
  });

  it('opens new orders whatever number the old ones had got to, so none of those count, not even as late ones', () => {
    const c = war();
    freshCampaign(c, AT);
    const cur: OrderRound = { campaignId: 'c', round: 9, revealed: false, campaignRound: 9, at: '2026-06-01T00:00:00.000Z' };
    const next = stepOrders(cur, c, 7, NOW)!;
    expect(next).toMatchObject({ round: 11, campaignRound: 7, revealed: false, wentBack: c.wentBack });
    expect(stepOrders(next, c, 7, NOW)).toBeNull(); // Once.
    // A later, ordinary going back follows the usual way again.
    expect(stepOrders(next, { ...c, wentBack: '2031-01-01T00:00:00.000Z' }, 6, NOW)).toMatchObject({ round: 10, campaignRound: 6 });
  });

  it('two devices of one player that both cleared a force agree, and neither brings the old marks back', () => {
    const c = war();
    const base = force();
    freshCampaign(c, AT, '2026-06-10');
    const [a, b] = [structuredClone(base), structuredClone(base)];
    freshForce(c, a);
    freshForce(c, b);
    a.units[0].name = 'Renamed';
    expect(paidTwice(base, a, b)).toBe(false);
    const { value, clashes } = mergeDocs(base, a, b);
    expect(clashes).toEqual([]);
    expect(value).toMatchObject({ cycleReset: c.cycleReset, nexus: { claimedRound: 6 }, units: [{ name: 'Renamed' }] });
    expect((value as Force).nexus).not.toHaveProperty('usedUnits');
    // The same round claimed on both still shows up as paid twice.
    const [x, y] = [structuredClone(a), structuredClone(b)];
    x.nexus!.claimedRound = 7;
    y.nexus!.claimedRound = 7;
    expect(paidTwice(a, x, y)).toBe(true);
  });
});
