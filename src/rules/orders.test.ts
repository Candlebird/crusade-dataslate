import { describe, expect, it } from 'vitest';
import { newForce } from '../model/factory';
import type { Campaign } from '../model/types';
import { emptyNexus } from './nexus';
import { HOLD, applyMoves, attackTargets, beforeMoves, countingOrders, foughtFor, hasMoved, makePick, myDetachments, noteMoveOrigins, parsePick, pickBase, pickSector, playedDetachments, replaceMovedOrder, resolveMoves, revealOrders, roundStart, withMark } from './orders';
import { positionOf } from './movement';
import { callMeeting, meetingState, meetings, settleMeeting } from './meetings';

// A row of hexes: A's home and planet, then B's planet and home, with an unclaimed sector under the border.
function campaign(): Campaign {
  return {
    id: 'c', name: 'Test', updatedAt: '',
    factions: [
      { id: 'A', name: 'Alpha', player: '', color: '#f00' },
      { id: 'B', name: 'Bravo', player: '', color: '#00f' },
      { id: 'C', name: 'Charlie', player: '', color: '#0f0' },
    ],
    sectors: [
      { id: 'hA', name: 'A Home', type: 'home', benefit: 'largeShardMine', owner: 'A', notes: '', q: 0, r: 0 },
      { id: 'p1', name: 'Planet 1', type: 'planet', benefit: 'shardMine', owner: 'A', notes: '', q: 1, r: 0 },
      { id: 'p2', name: 'Planet 2', type: 'planet', benefit: 'spacePort', owner: 'B', notes: '', q: 2, r: 0 },
      { id: 'hB', name: 'B Home', type: 'home', benefit: 'biomassPool', owner: 'B', notes: '', q: 3, r: 0 },
      { id: 'x', name: 'Expanse', type: 'void', notes: '', q: 1, r: 1 },
      { id: 'far', name: 'Far Reach', type: 'anomaly', notes: '', q: 6, r: 6 },
      { id: 'off', name: 'Off map', type: 'anomaly', notes: '' },
    ],
    log: [],
  };
}

const force = (owner: string | undefined, factionId: string, name = 'F') => {
  const f = newForce(name);
  f.owner = owner;
  f.nexus = emptyNexus(factionId);
  return f;
};

describe('sealed orders', () => {
  it('lets the GM change an order after the moves were made, putting the detachment back first', () => {
    const c = campaign();
    const a = force('me@x', 'A');
    c.positions = { [a.id]: { sectorId: 'p1', factionId: 'A' } };
    const r = revealOrders(c, [{ email: 'me@x', round: 1, picks: { [a.id]: 'hA' } }], 1, [a]);
    expect(r.moves.map((m) => m.sectorId)).toEqual(['hA']);
    noteMoveOrigins(c, r.moves, 1);
    applyMoves(c, r.moves, [a], 1);
    c.movedOrders = 1;
    expect(positionOf(c, a)?.id).toBe('hA');
    expect(positionOf(beforeMoves(c, a, 1), a)?.id).toBe('p1');
    // It meant to attack: back to where it started.
    replaceMovedOrder(c, a, 'p2', 1);
    expect(positionOf(c, a)?.id).toBe('p1');
    // Changed back to the move: made straight away.
    replaceMovedOrder(c, a, 'hA', 1);
    expect(positionOf(c, a)?.id).toBe('hA');
    // A detachment that held, now given a move after the moves were made: it moves, and its start is remembered.
    const b = force('you@x', 'A', 'G');
    c.positions![b.id] = { sectorId: 'p1', factionId: 'A' };
    replaceMovedOrder(c, b, 'hA', 1);
    expect(positionOf(c, b)?.id).toBe('hA');
    expect(positionOf(beforeMoves(c, b, 1), b)?.id).toBe('p1');
  });

  it('offers only sectors next to the faction', () => {
    expect(attackTargets(campaign(), 'A').map((s) => s.id)).toEqual(['x', 'p2']);
    expect(attackTargets(campaign(), 'B').map((s) => s.id)).toEqual(['x', 'p1']);
    expect(attackTargets(campaign(), 'C')).toEqual([]);
  });

  it("finds each player's detachments from their linked forces", () => {
    const forces = [force('me@x', 'C', 'Z'), force('me@x', 'A', 'Second'), force('me@x', 'A', 'First'), force('you@x', 'B'), force('me@x', 'gone'), force(undefined, 'C', 'Local')];
    expect(myDetachments(campaign(), forces, 'me@x').map((f) => f.name)).toEqual(['First', 'Second', 'Local', 'Z']);
    expect(playedDetachments(campaign(), forces).map((f) => f.name)).toEqual(['Z', 'Second', 'First', 'F']);
  });

  it('takes one pick per detachment, and still reads picks keyed by faction', () => {
    const a1 = force('me@x', 'A', 'One');
    const a2 = force('me@x', 'A', 'Two');
    const r = revealOrders(campaign(), [
      { email: 'me@x', round: 1, picks: { [a1.id]: 'x', [a2.id]: 'p2' } },
      { email: 'you@x', round: 1, picks: { B: HOLD } },
    ], 1, [a1, a2]);
    expect(r.attacks.map((a) => [a.factionId, a.forceId, a.sectorId])).toEqual([['A', a1.id, 'x'], ['A', a2.id, 'p2']]);
    expect(r.holds).toEqual([{ email: 'you@x', factionId: 'B' }]);
  });

  it('has a detachment holding on its own sector dig in, and defend it if it is attacked', () => {
    const c = campaign();
    const a = force('me@x', 'A', 'Raiders');
    const b = force('you@x', 'B', 'Wall');
    const far = force('you@x', 'B', 'Elsewhere');
    c.positions = { [b.id]: { sectorId: 'p2', factionId: 'B' }, [far.id]: { sectorId: 'hB', factionId: 'B' } };
    const orders = (pick: string) => [{ email: 'me@x', round: 1, picks: { [a.id]: 'p2' } }, { email: 'you@x', round: 1, picks: { [b.id]: pick, [far.id]: HOLD } }];
    const r = revealOrders(c, orders(HOLD), 1, [a, b, far]);
    expect(r.attacks[0]).toMatchObject({ sectorId: 'p2', dugIn: b.id, flags: ['Dug in: Wall defends it and picks the deployment'] });
    expect(revealOrders(c, orders('hB'), 1, [a, b, far]).attacks[0].dugIn).toBeUndefined();
    c.positions[b.id] = { sectorId: 'x', factionId: 'B' };
    expect(revealOrders(c, orders(HOLD), 1, [a, b, far]).attacks[0].dugIn).toBeUndefined();
  });

  it('turns moves of two factions into the same hex, past each other or onto each other into meeting engagements', () => {
    const c = campaign();
    // Two stretches of empty space above the border: e1 next to both planets, e2 next to A's.
    c.sectors.push({ id: 'e1', name: 'Gap', type: 'empty', notes: '', q: 2, r: -1 }, { id: 'e2', name: 'Drift', type: 'empty', notes: '', q: 1, r: -1 });
    const a = force('me@x', 'A', 'Raiders');
    const a2 = force('me@x', 'A', 'Friends');
    const b = force('you@x', 'B', 'Wall');
    const forces = [a, a2, b];
    const at = (f: { id: string }) => c.positions?.[f.id]?.sectorId;
    const play = (aPick: string, bPick?: string) => revealOrders(c, [
      { email: 'me@x', round: 1, picks: { [a.id]: aPick } },
      ...(bPick ? [{ email: 'you@x', round: 1, picks: { [b.id]: bPick } }] : []),
    ], 1, forces);

    // Both into e1: they meet there. A's own detachments never meet each other.
    c.positions = { [a.id]: { sectorId: 'e2', factionId: 'A' }, [a2.id]: { sectorId: 'e2', factionId: 'A' }, [b.id]: { sectorId: 'p2', factionId: 'B' } };
    let r = play('e1', 'e1');
    let [m] = meetings(c, r, forces);
    expect(meetings(c, r, forces)).toHaveLength(1);
    expect(m).toMatchObject({ sectorId: 'e1', how: 'same' });
    expect(meetingState(c, m, 1)).toBe('open');
    callMeeting(c, 1, m.key, a.id, 'pass');
    callMeeting(c, 1, m.key, b.id, 'pass');
    expect(meetingState(c, m, 1)).toBe('passed');
    callMeeting(c, 1, m.key, b.id, 'fight');
    expect(meetingState(c, m, 1)).toBe('fight');
    settleMeeting(c, 1, m.key, b.id);
    expect(meetingState(c, m, 1)).toBe('settled');
    applyMoves(c, r.moves, forces, 1);
    expect([at(a), at(b)]).toEqual(['p1', 'e1']);

    // Swapping hexes: a draw leaves both where they were.
    c.positions = { [a.id]: { sectorId: 'e1', factionId: 'A' }, [b.id]: { sectorId: 'e2', factionId: 'B' } };
    r = play('e2', 'e1');
    [m] = meetings(c, r, forces);
    expect(m.how).toBe('swap');
    settleMeeting(c, 2, m.key, '');
    expect(meetingState(c, m, 1)).toBe('open'); // a new orders round starts over
    applyMoves(c, r.moves, forces, 2);
    expect([at(a), at(b)]).toEqual(['e1', 'e2']);

    // Moving onto a detachment that stays put: A wins, B falls back to its nearest sector.
    c.positions = { [a.id]: { sectorId: 'e2', factionId: 'A' }, [b.id]: { sectorId: 'e1', factionId: 'B' } };
    r = play('e1');
    [m] = meetings(c, r, forces);
    expect(m).toMatchObject({ sectorId: 'e1', how: 'onto' });
    settleMeeting(c, 3, m.key, a.id);
    applyMoves(c, r.moves, forces, 3);
    expect([at(a), at(b)]).toEqual(['e1', 'p2']);
  });

  it('counts only locked-in orders until the GM reveals them all', () => {
    const orders = [
      { email: 'a@x', round: 2, picks: {}, locked: true },
      { email: 'b@x', round: 2, picks: {} },
      { email: 'c@x', round: 1, picks: {}, locked: true },
    ];
    expect(countingOrders(orders, 2, false).map((o) => o.email)).toEqual(['a@x']);
    expect(countingOrders(orders, 2, true).map((o) => o.email)).toEqual(['a@x', 'b@x']);
  });

  it('makes locked-in moves as they come, each once, waiting on a meeting until it is settled', () => {
    const c = campaign();
    c.sectors.push({ id: 'e1', name: 'Gap', type: 'empty', notes: '', q: 2, r: -1 }, { id: 'e2', name: 'Drift', type: 'empty', notes: '', q: 1, r: -1 });
    const a = force('me@x', 'A', 'Raiders');
    const b = force('you@x', 'B', 'Wall');
    const forces = [a, b];
    const at = (f: { id: string }) => c.positions?.[f.id]?.sectorId;
    c.positions = { [a.id]: { sectorId: 'e2', factionId: 'A' }, [b.id]: { sectorId: 'p2', factionId: 'B' } };
    const moves = (orders: Parameters<typeof revealOrders>[1]) => revealOrders(roundStart(c, 1), orders, 1, forces).moves;
    const aOrder = { email: 'me@x', round: 1, picks: { [a.id]: 'e1' }, locked: true };
    const bOrder = { email: 'you@x', round: 1, picks: { [b.id]: 'e1' }, locked: true };

    // A locks in first: it moves at once, and only once.
    expect(resolveMoves(c, moves([aOrder]), forces, 1)).toBe(1);
    expect(at(a)).toBe('e1');
    expect(hasMoved(c, a.id, 1)).toBe(true);
    expect(resolveMoves(c, moves([aOrder]), forces, 1)).toBe(0);

    // B locks in into the same hex: a meeting, worked out from where they stood when the round began. B waits on it.
    const both = moves([aOrder, bOrder]);
    const [m] = meetings(roundStart(c, 1), { moves: both }, forces);
    expect(m).toMatchObject({ sectorId: 'e1', how: 'same' });
    expect(resolveMoves(c, both, forces, 1)).toBe(0);
    expect(at(b)).toBe('p2');

    // B wins it: A, already moved, falls back to its nearest sector, and B moves in.
    settleMeeting(c, 1, m.key, b.id);
    expect(resolveMoves(c, both, forces, 1)).toBe(2);
    expect([at(a), at(b)]).toEqual(['p1', 'e1']);
    expect(resolveMoves(c, both, forces, 1)).toBe(0);
  });

  it('only moves the detachments a device acts for, and settles what is left as the round closes', () => {
    const c = campaign();
    c.sectors.push({ id: 'e1', name: 'Gap', type: 'empty', notes: '', q: 2, r: -1 }, { id: 'e2', name: 'Drift', type: 'empty', notes: '', q: 1, r: -1 });
    const a = force('me@x', 'A', 'Raiders');
    const b = force('you@x', 'B', 'Wall');
    const forces = [a, b];
    const at = (f: { id: string }) => c.positions?.[f.id]?.sectorId;
    c.positions = { [a.id]: { sectorId: 'e2', factionId: 'A' }, [b.id]: { sectorId: 'p2', factionId: 'B' } };
    const both = revealOrders(c, [
      { email: 'me@x', round: 1, picks: { [a.id]: 'e1' }, locked: true },
      { email: 'you@x', round: 1, picks: { [b.id]: 'e1' }, locked: true },
    ], 1, forces).moves;
    const [m] = meetings(c, { moves: both }, forces);
    // A fight called and never played: a draw as the round closes, both stay where they were.
    callMeeting(c, 1, m.key, a.id, 'fight');
    expect(resolveMoves(c, both, forces, 1, (id) => id === a.id)).toBe(0);
    resolveMoves(c, both, forces, 1, () => false, true);
    expect([at(a), at(b)]).toEqual(['e2', 'p2']);

    // A meeting nobody called passes by as the round closes: both move on.
    const d = campaign();
    d.sectors.push({ id: 'e1', name: 'Gap', type: 'empty', notes: '', q: 2, r: -1 }, { id: 'e2', name: 'Drift', type: 'empty', notes: '', q: 1, r: -1 });
    d.positions = { [a.id]: { sectorId: 'e2', factionId: 'A' }, [b.id]: { sectorId: 'p2', factionId: 'B' } };
    expect(resolveMoves(d, both, forces, 1, () => false, true)).toBe(2);
    expect([d.positions[a.id].sectorId, d.positions[b.id].sectorId]).toEqual(['e1', 'e1']);
  });

  it('musters two detachments of one faction on the same sector, unless one fights apart', () => {
    const a1 = force('me@x', 'A', 'One');
    const a2 = force('you@x', 'A', 'Two');
    const orders = (p2: string) => [
      { email: 'me@x', round: 1, picks: { [a1.id]: 'x' } },
      { email: 'you@x', round: 1, picks: { [a2.id]: p2 } },
    ];
    const r = revealOrders(campaign(), orders('x'), 1, [a1, a2]);
    expect(r.attacks).toHaveLength(1);
    expect(r.attacks[0]).toMatchObject({ forceId: a1.id, forceIds: [a1.id, a2.id] });
    expect(r.attacks[0].flags[0]).toBe('Muster: One + Two fight as one army; on a win all move in');

    const apart = revealOrders(campaign(), orders(withMark('x', 'apart', true)), 1, [a1, a2]);
    expect(apart.attacks).toHaveLength(2);
    expect(apart.attacks.every((a) => !a.forceIds)).toBe(true);
    expect(apart.attacks[0].flags).toEqual(['Another detachment of Alpha attacks it too, apart: fight one battle each, or one of them stands down']);

    // A raid and a full attack don't muster together; two raids do.
    const mixed = revealOrders(campaign(), orders(withMark('x', 'raid', true)), 1, [a1, a2]);
    expect(mixed.attacks).toHaveLength(2);
    expect(mixed.attacks[1].raid).toBe(true);
  });

  it('reads and writes pick marks', () => {
    expect(parsePick('raid:apart:x')).toEqual({ sectorId: 'x', claim: false, raid: true, apart: true, allied: false });
    expect(parsePick('raid:attack:x')).toMatchObject({ sectorId: 'x', claim: true, raid: true });
    expect(parsePick('attack:x')).toMatchObject({ sectorId: 'x', claim: true, raid: false });
    expect(makePick({ sectorId: 'x', claim: true })).toBe('attack:x');
    expect(makePick({ sectorId: 'x', claim: true, raid: true })).toBe('raid:attack:x');
    expect(pickBase('raid:attack:x')).toBe('attack:x');
    expect(withMark('raid:x', 'raid', false)).toBe('x');
    expect(withMark('x', 'allied', true)).toBe('allied:x');
    expect(pickSector('allied:raid:x')).toBe('x');
  });

  it('two factions on a set piece fight 3-way unless both ally', () => {
    const c = campaign();
    c.sectors.find((s) => s.id === 'x')!.type = 'voidspawn';
    const a = force('a@x', 'A', 'One');
    const b = force('b@x', 'B', 'Two');
    const go = (pa: string, pb: string) => revealOrders(c, [
      { email: 'a@x', round: 1, picks: { [a.id]: pa } },
      { email: 'b@x', round: 1, picks: { [b.id]: pb } },
    ], 1, [a, b]).attacks;
    expect(go('x', 'allied:x')[0].flags).toContain('3-way battle with Bravo: the garrison is sized to the biggest attacker, the most VP wins');
    expect(go('allied:x', 'allied:x')[0].flags).toContain('Allied with Bravo: one battle together against the garrison; agree who takes the prize');
  });

  it('lists attacks and holds from the current round only', () => {
    const r = revealOrders(campaign(), [
      { email: 'me@x', round: 2, picks: { A: 'x' } },
      { email: 'you@x', round: 2, picks: { B: HOLD } },
      { email: 'old@x', round: 1, picks: { C: 'far' } },
    ], 2);
    expect(r.attacks).toEqual([{ email: 'me@x', factionId: 'A', sectorId: 'x', defender: '', flags: [] }]);
    expect(r.holds).toEqual([{ email: 'you@x', factionId: 'B' }]);
  });

  it('flags shared targets, mutual attacks and targets no longer in reach', () => {
    const c = campaign();
    const a = revealOrders(c, [{ email: 'me@x', round: 1, picks: { A: 'x' } }, { email: 'you@x', round: 1, picks: { B: 'x' } }], 1).attacks;
    expect(a.map((x) => x.flags)).toEqual([['Also attacked by Bravo'], ['Also attacked by Alpha']]);

    const m = revealOrders(c, [{ email: 'me@x', round: 1, picks: { A: 'p2' } }, { email: 'you@x', round: 1, picks: { B: 'p1' } }], 1).attacks;
    expect(m.map((x) => [x.defender, x.flags])).toEqual([['B', ['Bravo is attacking them too']], ['A', ['Alpha is attacking them too']]]);

    c.sectors.find((s) => s.id === 'p2')!.owner = 'A';
    const s = revealOrders(c, [{ email: 'me@x', round: 1, picks: { A: 'p2' } }], 1).attacks;
    expect(s[0].flags).toEqual(['No longer next to their territory']);
  });
});

describe('fought attacks', () => {
  it('finds the game recorded for a revealed attack this round', () => {
    const c = campaign();
    const a = { factionId: 'A', sectorId: 'p2' };
    expect(foughtFor(c, a, 1)).toBeUndefined();
    c.log.push({ id: 'old', date: '', round: 0, sectorId: 'p2', attacker: 'A', defender: 'B', winner: 'B', notes: '' });
    c.log.push({ id: 'sp', date: '', round: 1, sectorId: 'p2', attacker: 'A', defender: 'B', winner: 'A', notes: '', spread: true });
    c.log.push({ id: 'other', date: '', round: 1, sectorId: 'p2', attacker: 'C', defender: 'B', winner: 'C', notes: '' });
    expect(foughtFor(c, a, 1)).toBeUndefined();
    c.log.push({ id: 'g', date: '', round: 1, sectorId: 'p2', attacker: 'A', defender: 'B', winner: 'A', notes: '' });
    expect(foughtFor(c, a, 1)?.id).toBe('g');
  });
});
