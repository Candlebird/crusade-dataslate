import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import { DEFAULT_SETTINGS, type Campaign, type Force } from '../model/types';
import { STANDARD_MISSION } from './missions';
import { keepChoices, type SetupChoices } from './setupChoices';
import { FORMATS, loadForce, newBattle, type TrackedBattle } from './tracker';

const sector = (id: string, owner: string) => ({ id, name: id, owner, type: 'standard' });
const c = {
  id: 'c', name: 'C', updatedAt: '', round: 1, threat: 0, log: [],
  factions: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], sectors: [sector('s1', 'B'), sector('s2', 'C')],
} as unknown as Campaign;

const force = (id: string, factionId: string): Force => {
  const f = newForce(id);
  f.id = id;
  f.units.push(newUnit({ id: `${id}-1` }), newUnit({ id: `${id}-2` }));
  f.nexus = { factionId, permanentTables: [], tempTables: [], traitTokens: 0, pending: [], usedUnits: { round: 1, ids: [] } };
  return f;
};
const forces = [force('mine', 'A'), force('their', 'B'), force('third', 'C')];
const label = (l: string) => FORMATS.find((f) => f.label === l)!;

const battle = (sides: (string | undefined)[], sectorId?: string, format = label('1 v 1')): TrackedBattle => {
  const b = newBattle(STANDARD_MISSION, 'b', '', () => 0, format);
  if (sectorId) Object.assign(b, { sectorId, attacker: 'A' });
  sides.forEach((id, i) => {
    const f = forces.find((x) => x.id === id);
    if (f) loadForce(b.sides[i], f, undefined, DEFAULT_SETTINGS, c, [`${f.id}-1`]);
  });
  return b;
};
const chose = (patch: Partial<SetupChoices> = {}): SetupChoices => ({ forces: new Set(), ...patch });

describe('setting up over another sector', () => {
  it('keeps the points, the format and the picks that still fit', () => {
    const old = battle(['mine', 'their'], 's1');
    const next = battle([undefined, 'third'], 's2');
    keepChoices(next, old, chose({ points: 1250, forces: new Set(['mine', 'their']) }), 'A', c, forces);
    expect(next.points).toBe(1250);
    expect(next.sides.map((x) => x.forceId)).toEqual(['mine', 'third']);
    expect(next.sides[0].units.map((u) => u.unitId)).toEqual(['mine-1']);
  });

  it('keeps any pick in an ordinary battle, never twice, and the format chosen', () => {
    const old = battle(['their', 'mine'], undefined, label('1 v 1'));
    const next = battle(['mine']);
    keepChoices(next, old, chose({ forces: new Set(['their', 'mine']) }), undefined, c, forces);
    expect(next.sides.map((x) => x.forceId)).toEqual(['their', 'mine']);
    const only = battle(['mine']);
    keepChoices(only, battle([undefined, 'mine']), chose({ forces: new Set(['mine']), format: label('1 v AI') }), undefined, c, forces);
    expect(only.sides.filter((x) => x.forceId === 'mine').length).toBe(1);
    expect(only.sides.map((x) => !!x.ai)).toEqual([false, true]);
  });

  it('drops a pick of the wrong faction and leaves alone what was not chosen', () => {
    const next = battle(['their'], 's2');
    next.attacker = 'A';
    keepChoices(next, battle(['mine', 'their'], 's1'), chose({ forces: new Set(['mine']) }), 'B', c, forces);
    expect(next.sides[0].forceId).toBe('their');
  });
});
