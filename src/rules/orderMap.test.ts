import { describe, expect, it } from 'vitest';
import { newForce } from '../model/factory';
import type { Campaign } from '../model/types';
import { emptyNexus } from './nexus';
import { orderChoices, pickOf, readOrder } from './orderMap';
import { HOLD, withMark } from './orders';

// A's home and planet, B's planet beside it, and open space under the border.
const campaign = (): Campaign => ({
  id: 'c', name: 'Test', updatedAt: '',
  factions: [
    { id: 'A', name: 'Alpha', player: '', color: '#f00' },
    { id: 'B', name: 'Bravo', player: '', color: '#00f' },
  ],
  sectors: [
    { id: 'hA', name: 'A Home', type: 'home', benefit: 'largeShardMine', owner: 'A', notes: '', q: 0, r: 0 },
    { id: 'p1', name: 'Planet 1', type: 'planet', benefit: 'shardMine', owner: 'A', notes: '', q: 1, r: 0 },
    { id: 'p2', name: 'Planet 2', type: 'planet', benefit: 'spacePort', owner: 'B', notes: '', q: 2, r: 0 },
    { id: 'e', name: 'Drift', type: 'empty', notes: '', q: 1, r: 1 },
    { id: 'far', name: 'Far Reach', type: 'anomaly', notes: '', q: 6, r: 6 },
  ],
  log: [],
});
const setup = () => {
  const c = campaign();
  const f = newForce('F');
  f.nexus = emptyNexus('A');
  c.positions = { [f.id]: { sectorId: 'p1', factionId: 'A' } };
  return { c, f };
};

describe('orders on the map', () => {
  it('offers a move to a friendly sector, an attack on an enemy one, and both on open space', () => {
    const { c, f } = setup();
    const t = orderChoices(c, f);
    expect(t.get('hA')).toMatchObject({ move: 'hA' });
    expect(t.get('hA')!.attack).toBeUndefined();
    expect(t.get('p2')).toMatchObject({ attack: 'p2' });
    expect(t.get('p2')!.move).toBeUndefined();
    expect(t.get('e')).toMatchObject({ move: 'e', attack: 'attack:e' });
    expect(t.has('far')).toBe(false);
    expect(t.has('p1')).toBe(false);
  });

  it('reads back every order it offers as the kind it was offered as', () => {
    const { c, f } = setup();
    for (const [id, o] of orderChoices(c, f)) {
      if (o.move) expect(readOrder(c, f, o.move)).toMatchObject({ kind: 'move', target: { id } });
      if (o.attack) expect(readOrder(c, f, o.attack)).toMatchObject({ kind: 'attack', target: { id } });
    }
  });

  it('reads holds, marked attacks, missing orders and sectors out of reach', () => {
    const { c, f } = setup();
    expect(readOrder(c, f, '')).toEqual({ kind: 'none' });
    expect(readOrder(c, f, HOLD)).toMatchObject({ kind: 'hold', target: { id: 'p1' } });
    expect(readOrder(c, f, withMark('p2', 'raid', true))).toMatchObject({ kind: 'attack', target: { id: 'p2' } });
    expect(readOrder(c, f, 'far')).toEqual({ kind: 'lost' });
  });

  it('finds an order kept under the faction, but the detachment’s own first', () => {
    const { f } = setup();
    expect(pickOf({ A: 'hA' }, f)).toBe('hA');
    expect(pickOf({ A: 'hA', [f.id]: 'p2' }, f)).toBe('p2');
    expect(pickOf(undefined, f)).toBe('');
  });
});
