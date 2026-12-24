import { describe, expect, it } from 'vitest';
import { newUnit } from '../model/factory';
import { findUnits, sortUnits, toNextLevel, weaponsLine } from './unitList';

const unit = (unitType: string, points: number, xp: number, rules: string[] = []) => newUnit({ unitType, points, xp, rules });

describe('unit list', () => {
  const units = [unit('Spear', 100, 0, ['Fearless']), unit('Bow', 300, 12), unit('Axe', 200, 5)];
  const types = (list: typeof units) => list.map((u) => u.unitType);

  it('finds by every word, in names, rules and weapons', () => {
    expect(types(findUnits(units, 'fear spe'))).toEqual(['Spear']);
    expect(types(findUnits(units, ''))).toEqual(['Spear', 'Bow', 'Axe']);
    expect(findUnits(units, 'nothing')).toEqual([]);
  });

  it('sorts without changing the force', () => {
    expect(types(sortUnits(units, 'name'))).toEqual(['Axe', 'Bow', 'Spear']);
    expect(types(sortUnits(units, 'points'))).toEqual(['Bow', 'Axe', 'Spear']);
    expect(types(sortUnits(units, 'level'))[0]).toBe('Bow');
    expect(types(units)).toEqual(['Spear', 'Bow', 'Axe']);
  });

  it('says how far the next level is', () => {
    expect(toNextLevel(5)).toBe('5 XP to Lvl 1');
    expect(toNextLevel(10000)).toBeUndefined();
  });

  it('counts weapons only when there are several', () => {
    const w = { id: 'w', name: 'Rifle', count: 1, range: 24, attacks: 1, rules: [], traits: [] };
    expect(weaponsLine([w, { ...w, name: 'Claws', count: 3 }])).toBe('Rifle, 3× Claws');
  });
});
