import { describe, expect, it } from 'vitest';
import type { Unit, Weapon } from '../../model/types';
import { newUnit } from '../../model/factory';
import { effectsOf } from '../../rules/abilities';
import { testUnit } from '../../rules/training/testRun';
import type { TowerSkill } from '../../rules/training/types';
import { pieceChips } from './pieceView';

const w = (name: string, range: number, traits: string[] = []): Weapon =>
  ({ id: name, name, range, attacks: 1, count: 1, rules: [], traits: traits.map((t, i) => ({ id: `${name}${i}`, name: t, unique: false })) });

const skills = (name: string, gun?: string): TowerSkill[] => (effectsOf(name) ?? []).map((effect) => ({ source: name, effect, cd: 0, ...(gun ? { gun } : {}) }));

describe('the tower card chips', () => {
  // A hero like the one on the GM's screenshot: a trait that is also a skill, a weapon trait, and a rule of its own.
  const record: Unit = {
    ...newUnit({ id: 'u', name: 'Hero', category: 'Hero', size: 1, points: 115, weapons: [w('Pistol', 12, ['Rapid Volley']), w('Sword', 0)] }),
    upgrades: [{ id: 't0', name: 'Field Medic', unique: false }],
    rules: ['Fearless'],
  };
  const piece = testUnit({ skills: [...skills('Fearless'), ...skills('Field Medic'), ...skills('Rapid Volley', 'Pistol')] });

  it('lists each ability once, a weapon trait under its weapon', () => {
    const c = pieceChips(piece, record, [{ name: 'Ace', text: 'Faster with kills', rarity: 'Legendary' }]);
    expect(c.rest.map((x) => x.name)).toEqual(['Field Medic', 'Fearless', 'Ace']);
    expect(c.byGun.Pistol.map((x) => x.name)).toEqual(['Rapid Volley']);
    expect(c.rest.map((x) => x.tone)).toEqual(['trait', 'rule', 'Legendary']);
  });

  it("says what each does in Training, not on the tabletop", () => {
    const medic = pieceChips(piece, record, []).rest.find((x) => x.name === 'Field Medic')!;
    expect(medic.text).toMatch(/bleed/);
    expect(medic.text).not.toMatch(/heal/i);
  });
});
