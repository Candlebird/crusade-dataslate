import { describe, expect, it } from 'vitest';
import { newUnit } from '../model/factory';
import { findUnits, sortUnits, weaponsLine, xpLine } from './unitList';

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

  it('says the XP and how far the next level is', () => {
    expect(xpLine(5)).toBe('5 XP, 5 to Lvl 1');
    expect(xpLine(12.5)).toBe('12 XP, 8 to Lvl 2');
    expect(xpLine(10000)).toBe('10000 XP');
  });

  it('counts weapons only when there are several', () => {
    const w = { id: 'w', name: 'Rifle', count: 1, range: 24, attacks: 1, rules: [], traits: [] };
    expect(weaponsLine([w, { ...w, name: 'Claws', count: 3 }])).toBe('Rifle, 3× Claws');
  });
});
