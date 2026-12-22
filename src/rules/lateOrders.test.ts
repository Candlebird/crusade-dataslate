import { describe, expect, it } from 'vitest';
import { newForce } from '../model/factory';
import type { Campaign, Force } from '../model/types';
import { applyLateOrders, closeRevealedOrders, lateOrdersFor, pooledOrders } from './lateOrders';
import { positionOf } from './movement';
import { emptyNexus } from './nexus';

function campaign(): Campaign {
  return {
    id: 'c', name: 'Test', updatedAt: '',
    factions: [
      { id: 'A', name: 'Alpha', player: '', color: '#f00' },
      { id: 'B', name: 'Bravo', player: '', color: '#00f' },
    ],
    sectors: [
      { id: 'hA', name: 'A Home', type: 'home', benefit: 'largeShardMine', owner: 'A', notes: '', q: 0, r: 0 },
      { id: 'p1', name: 'Planet 1', type: 'planet', benefit: 'shardMine', owner: 'A', notes: '', q: 1, r: 0 },
      { id: 'p2', name: 'Planet 2', type: 'planet', benefit: 'spacePort', owner: 'B', notes: '', q: 2, r: 0 },
      { id: 'hB', name: 'B Home', type: 'home', benefit: 'biomassPool', owner: 'B', notes: '', q: 3, r: 0 },
      { id: 'far', name: 'Far Reach', type: 'anomaly', notes: '', q: 6, r: 6 },
    ],
    log: [],
  };
}
function force(owner: string, factionId: string, name: string): Force {
  const f = newForce(name);
  f.owner = owner; f.name = name; f.nexus = { ...emptyNexus(factionId) };
  return f;
}
const at = (c: Campaign, f: Force) => positionOf(c, f)?.id;

describe('orders saved but not locked in when the round ends', () => {
  it('uses a saved move, once', () => {
    const c = campaign();
    const f = force('a@x', 'A', 'Raiders');
    const orders = [{ email: 'a@x', round: 2, picks: { [f.id]: 'p1' } }];
    expect(applyLateOrders(c, orders, 2, [f])).toMatchObject([{ used: true, factionId: 'A' }]);
    expect(at(c, f)).toBe('p1');
    // Another device seeing the same orders does nothing more, even after the detachment moved on.
    c.positions = {};
    expect(applyLateOrders(c, orders, 2, [f])).toEqual([]);
    expect(at(c, f)).toBe('hA');
  });

  it('never replaces a locked pick, and ignores other rounds, other players\' forces and holds', () => {
    const c = campaign();
    const f = force('a@x', 'A', 'Raiders');
    const g = force('b@x', 'A', 'Scouts');
    applyLateOrders(c, [
      { email: 'a@x', round: 2, picks: { [f.id]: 'hold' }, locked: true },
      { email: 'b@x', round: 2, picks: { [f.id]: 'p1', [g.id]: 'hold' } },
      { email: 'b@x', round: 1, picks: { [g.id]: 'p1' } },
      { email: 'a@x', round: 2, picks: { [g.id]: 'p1' } },
    ], 2, [f, g]);
    expect([at(c, f), at(c, g)]).toEqual(['hA', 'hA']);
    expect(c.lateOrders).toBeUndefined();
  });

  it('drops a saved pick that is no longer legal, and says why', () => {
    const c = campaign();
    const f = force('a@x', 'A', 'Raiders');
    const g = force('a@x', 'A', 'Scouts');
    applyLateOrders(c, [{ email: 'a@x', round: 2, picks: { [f.id]: 'far', [g.id]: 'gone' } }], 2, [f, g]);
    expect(at(c, f)).toBe('hA');
    expect(lateOrdersFor(c, 'A').map((n) => [n.used, n.text])).toEqual([
      [false, 'Raiders: its saved order to Far Reach was dropped, out of reach.'],
      [false, 'Scouts: its saved order was dropped, that sector is no longer on the map.'],
    ]);
    expect(lateOrdersFor(c, 'B')).toEqual([]);
    expect(lateOrdersFor(c)).toHaveLength(2);
  });

  it('lets a saved attack nobody fought lapse with a note', () => {
    const c = campaign();
    const f = force('a@x', 'A', 'Raiders');
    applyLateOrders(c, [{ email: 'a@x', round: 2, picks: { [f.id]: 'p2' } }], 2, [f]);
    expect(at(c, f)).toBe('hA');
    const [n] = lateOrdersFor(c, 'A');
    expect(n).toMatchObject({ used: false });
    expect(n.text).toContain('attack on Planet 2 lapsed');
  });

  it('does not use picks the GM had already revealed', () => {
    const c = campaign();
    const f = force('a@x', 'A', 'Raiders');
    const orders = [{ email: 'a@x', round: 2, picks: { [f.id]: 'p1' } }];
    closeRevealedOrders(c, orders, 2);
    expect(applyLateOrders(c, orders, 2, [f])).toEqual([]);
    expect(lateOrdersFor(c)).toEqual([]);
  });
});

describe('putting a round\'s orders together', () => {
  it('keeps one per player, from the first list to have it, and only that round\'s', () => {
    const o = (email: string, round: number, pick = 'p1') => ({ email, round, picks: { f: pick } });
    expect(pooledOrders(2, [o('a@x', 2), o('b@x', 1)], [o('a@x', 2, 'p2'), o('b@x', 2)], [o('c@x', 3)])).toEqual([o('a@x', 2), o('b@x', 2)]);
  });
});
