import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import type { Campaign, Force, Sector } from '../model/types';
import { buildsHere, ordersHere, tasksHere } from './hexActions';
import { HOLD } from './orders';

// A row of sectors: A's home, A's planet, open space, B's planet, and one far off.
const sector = (id: string, q: number, type: Sector['type'], owner?: string): Sector => ({ id, name: id, type, notes: '', q, r: 0, ...(owner ? { owner } : {}) });
function war(): { c: Campaign; f: Force } {
  const c = { id: 'c', name: 'C', factions: [], sectors: [], log: [], updatedAt: '' } as unknown as Campaign;
  c.factions = [{ id: 'A', name: 'A', player: '', color: '#a00', notoriety: 1 }, { id: 'B', name: 'B', player: '', color: '#00a', notoriety: 1 }];
  c.sectors = [sector('home', 0, 'home', 'A'), sector('world', 1, 'planet', 'A'), sector('gap', 2, 'empty'), sector('theirs', 3, 'planet', 'B'), sector('far', 9, 'planet')];
  c.map = { cols: 12, rows: 3 } as Campaign['map'];
  c.round = 3;
  const f = { ...newForce('nexus'), id: 'f1', name: 'First', nexus: { factionId: 'A' } } as Force;
  f.units = [{ ...newUnit(), id: 'u1', name: 'Scouts', points: 100 }];
  c.positions = { f1: { sectorId: 'world', factionId: 'A' } };
  return { c, f };
}
const at = (c: Campaign, id: string) => c.sectors.find((s) => s.id === id)!;

describe('what can be done on a hex', () => {
  it('holds where it stands, moves to its own, and says why it cannot come', () => {
    const { c, f } = war();
    expect(ordersHere(c, [f], at(c, 'world'), () => '').can.map((o) => o.kind)).toEqual(['hold']);
    expect(ordersHere(c, [f], at(c, 'home'), () => '').can.map((o) => o.kind)).toEqual(['move']);
    const far = ordersHere(c, [f], at(c, 'far'), () => '');
    expect(far.can).toEqual([]);
    expect(far.cannot[0]).toMatchObject({ label: 'First' });
    expect(far.cannot[0].why).toContain("Can't reach");
  });

  it('open space takes a move or an attack, and an order keeps its marks', () => {
    const { c, f } = war();
    const gap = ordersHere(c, [f], at(c, 'gap'), () => '').can;
    expect(gap.map((o) => o.kind)).toEqual(['attack', 'move']);
    const marked = `apart:${gap[0].pick}`;
    const again = ordersHere(c, [f], at(c, 'gap'), () => marked).can;
    expect(again.map((o) => [o.kind, o.ordered, o.pick])).toEqual([['attack', true, marked], ['move', false, 'gap']]);
    expect(ordersHere(c, [f], at(c, 'world'), () => HOLD).can[0].ordered).toBe(true);
  });

  it('lists what the bank can pay for, and the rest with why', () => {
    const { c, f } = war();
    at(c, 'world').bank = 0;
    const none = buildsHere(c, at(c, 'world'), f);
    expect(none.can).toEqual([]);
    expect(none.cannot.length).toBeGreaterThan(0);
    expect(none.cannot[0].why).toMatch(/^Needs \d+ Materials/);
    at(c, 'world').bank = 800;
    f.umbraShards = 50;
    const rich = buildsHere(c, at(c, 'world'), f);
    expect(rich.can.length).toBeGreaterThan(0);
    expect(rich.can.every((b, i) => !i || b.cost >= rich.can[i - 1].cost)).toBe(true);
    expect(buildsHere(c, at(c, 'theirs'), f).cannot.every((x) => !x.building.homeOnly)).toBe(true);
  });

  it('sends units only where it makes sense, and not when all are busy', () => {
    const { c, f } = war();
    expect(tasksHere(c, at(c, 'world'), 'A', [f]).can.map((t) => t.kind)).toEqual(expect.arrayContaining(['project', 'garrison']));
    expect(tasksHere(c, at(c, 'theirs'), 'A', [f]).can.map((t) => t.kind)).not.toContain('garrison');
    expect(tasksHere(c, at(c, 'far'), 'A', [f])).toEqual({ can: [], cannot: [] });
    f.units = [];
    const busy = tasksHere(c, at(c, 'world'), 'A', [f]);
    expect(busy.can).toEqual([]);
    expect(busy.cannot.length).toBeGreaterThan(0);
  });
});
