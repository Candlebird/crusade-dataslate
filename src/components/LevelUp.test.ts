import { describe, expect, it } from 'vitest';
import { newUnit } from '../model/factory';
import { relicCostText } from './LevelUp';

describe('relicCostText', () => {
  it("says a hero's first relic uses no upgrade", () => {
    const hero = newUnit({ unitType: 'Lord', category: 'Hero' });
    expect(relicCostText(hero, 2, false)).toMatch(/^No upgrade used · from \d+ RP \(you have 2\)$/);
    hero.relics = [{ id: 'r', name: 'Blade', tier: 'Common' }];
    expect(relicCostText(hero, 2, false)).toMatch(/^Uses 1 upgrade/);
  });

  it('points at a won relic when there is no RP to buy one', () => {
    const hero = newUnit({ unitType: 'Lord', category: 'Hero' });
    expect(relicCostText(hero, 0, true)).toBe('No upgrade used · free, you have won one');
  });

  it('still says a won relic is free when there is RP to buy one', () => {
    const hero = newUnit({ unitType: 'Lord', category: 'Hero' });
    expect(relicCostText(hero, 9, true)).toMatch(/you have 9\), or free: you have won one$/);
  });
});
