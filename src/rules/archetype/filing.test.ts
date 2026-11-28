import { describe, expect, it } from 'vitest';
import type { Weapon } from '../../model/types';
import { newUnit } from '../../model/factory';
import { control, wearControl, type Controlled } from './control';
import { ARCHETYPE } from './data';
import { extrasOf } from './extras';
import { fileUnit, meleeShare } from './filing';

const gun = (name: string, range: number, attacks: number, rules: string[] = []): Weapon => ({ id: name, name, count: 1, range, attacks, rules, traits: [] });
const unit = (rules: string[], weapons: Weapon[], over = {}) => newUnit({ size: 5, quality: 4, defense: 4, tough: 1, rules, weapons, ...over });

describe('class filing', () => {
  const rifle = gun('Rifle', 24, 1);
  const blade = gun('Blade', 0, 3, ['AP(1)']);
  it('the weapons pick the family: a shooter with Impact stays a shooter', () => {
    expect(fileUnit(unit(['Impact(3)'], [gun('Rifle', 24, 2)])).options).toEqual(['gunline']);
    expect(fileUnit(unit(['Impact(3)'], [blade])).role).toBe('charger');
    expect(meleeShare(unit([], [rifle]))).toBe(0);
    expect(meleeShare(unit([], [blade]))).toBe(1);
  });
  it('the rules pick the class within it, weighted', () => {
    expect(fileUnit(unit(['Indirect'], [gun('Mortar', 30, 1, ['Indirect', 'Blast(3)'])])).role).toBe('artillery');
    expect(fileUnit(unit(['Sniper'], [rifle])).role).toBe('hunter');
    expect(fileUnit(unit(['Scout'], [rifle])).role).toBe('skirmisher');
    expect(fileUnit(unit(['Stealth'], [blade])).role).toBe('phantom');
    expect(fileUnit(unit(['Rending'], [blade])).role).toBe('reaver');
    expect(fileUnit(unit(['Furious', 'Reaping'], [blade])).role).toBe('reaver');
    expect(fileUnit(unit(['Ambush'], [rifle])).role).toBe('ambusher');
    expect(fileUnit(unit(['Caster(2)'], [blade])).role).toBe('mystic');
  });
  it('category wins outright', () => {
    expect(fileUnit(unit(['Impact(3)'], [blade], { category: 'Fortification' })).role).toBe('fortress');
    expect(fileUnit(unit(['Aircraft', 'Impact(3)'], [blade])).role).toBe('flyer');
    expect(fileUnit(unit(['Immobile'], [rifle])).role).toBe('fortress');
  });
  it('Flying points at Flyer but does not force it: a flying caster is a Mystic, a flying swarm of claws melee', () => {
    expect(fileUnit(unit(['Flying'], [rifle])).role).toBe('flyer');
    expect(fileUnit(unit(['Flying', 'Caster(2)'], [rifle])).role).toBe('mystic');
    expect(fileUnit(unit(['Flying'], [blade])).family).toBe('melee');
  });
  it('a rule of its own files a unit by what it does; an Aura of it helps others, so it points at Support', () => {
    expect(fileUnit(unit(['No Retreat'], [rifle])).role).toBe('gunline');
    expect(fileUnit(unit(['Hit & Run Shooter'], [rifle])).role).toBe('skirmisher');
    expect(fileUnit(unit(['Hit & Run Shooter Aura'], [rifle])).role).toBe('support');
    expect(fileUnit(unit(['Heal', 'Healing Aura'], [blade])).role).toBe('support');
  });
  it('a Caster beats a tie, and one Spread Shot trait is not a Blast gun', () => {
    expect(fileUnit(unit(['Caster(2)'], [gun('Mortar', 30, 1, ['Indirect'])])).role).toBe('mystic');
    const spread: Weapon = { ...gun('Blaster', 12, 1), traits: [{ name: 'Spread Shot' }] as Weapon['traits'] };
    expect(fileUnit(unit([], [spread])).role).not.toBe('artillery');
  });
  it('a unit about half melee is a hybrid: its best melee and its best shooting class', () => {
    const f = fileUnit(unit(['Impact(3)', 'Sniper'], [gun('Rifle', 12, 2), gun('Blade', 0, 2)]));
    expect(f.family).toBe('hybrid');
    expect([...f.options].sort()).toEqual(['charger', 'hunter']);
    expect(f.role).toBe(f.options[0]);
  });
});

describe('rule extras', () => {
  it('reads Impact, Furious and the weapon marks', () => {
    const u = unit(['Impact(2)', 'Furious'], [gun('Gun', 24, 1, ['Suppressing Fire']), gun('Maul', 0, 2, ['Quake', 'Shock'])]);
    expect(extrasOf(u)).toEqual({ impact: 2, furious: true, marks: { Gun: ['suppress'], Maul: ['shock', 'quake'] } });
    expect(extrasOf(unit([], [gun('Gun', 24, 1)]))).toEqual({});
  });
});

describe('control meter', () => {
  const C = ARCHETYPE.control;
  it('takes control until full, then shrugs it off for a while', () => {
    const e: Controlled = {};
    expect(control(e, 1, false)).toBe(1);
    expect(control(e, C.full, false)).toBeCloseTo(C.full - 1);
    expect(e.immune).toBe(C.immune);
    expect(control(e, 1, false)).toBe(0);
    wearControl(e, C.immune);
    expect(control(e, 1, false)).toBe(1);
  });
  it('a big enemy fills it faster, and it drains', () => {
    const big: Controlled = {};
    control(big, 1, true);
    expect(big.ctl).toBe(C.bigMul);
    wearControl(big, 1);
    expect(big.ctl).toBeCloseTo(C.bigMul - C.drain);
  });
});
