import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../model/factory';
import { DEFAULT_SETTINGS as S, type Campaign, type Force } from '../model/types';
import { traitDesc } from '../model/unitSheet';
import { effectsOf } from './abilities';
import { fighter } from './autoBattle';
import { battlePoints, forceTotals, pendingLevels, upgradesUsed, validateUnit } from './engine';
import { glossary } from './lists';
import { REFIT_COST, REFITS } from './nexusData';
import { resolve } from './oprRules';
import { recordOf } from './training/veterans';
import { maxLevelOf } from './warpath/roster';
import { buyRefit, refitBackBlock, refitBlock, refitOf, refitsFor, takeBackRefit } from './refits';

function war() {
  const c = { id: 'c', name: 'C', factions: [{ id: 'A', name: 'A', player: '', color: '#a00' }], sectors: [], log: [], updatedAt: '', round: 5 } as Campaign;
  const f = { ...newForce(), umbraShards: 40, nexus: { factionId: 'A', pending: [] } } as unknown as Force;
  f.ledger = [{ id: 'r', date: '', label: '', rp: 10, supply: 0 }];
  f.units = [{ ...newUnit(), id: 'u', name: 'Old Guard', category: 'Infantry', points: 150, battles: 3, weapons: [{ id: 'w', name: 'Rifle', count: 5, range: 24, attacks: '1', rules: [], traits: [] }] as unknown as Force['units'][0]['weapons'] }];
  let n = 0;
  return { c, f, u: () => f.units[0], id: () => `x${n++}` };
}
const buy = (w: ReturnType<typeof war>, name = 'Stripped Plating') => buyRefit(w.f, w.c, 'u', name, S, '', 'Old Guard', w.id);

describe('refits', () => {
  it('cost RP and shards, raise the battle points as a trait does, and take no level', () => {
    const w = war();
    const [bp, used, left, rp] = [battlePoints(w.u(), S), upgradesUsed(w.u()), pendingLevels(w.u()), forceTotals(w.f, S).rp];
    expect(buy(w)).toBe(true);
    expect(battlePoints(w.u(), S)).toBe(bp + S.bp.normal);
    expect([upgradesUsed(w.u()), pendingLevels(w.u())]).toEqual([used, left]);
    expect(forceTotals(w.f, S).rp).toBe(rp - REFIT_COST.rp);
    expect(w.f.umbraShards).toBe(40 - REFIT_COST.us);
    expect(validateUnit(w.u()).filter((x) => x.level === 'error')).toEqual([]);
  });

  it('one to a unit, of its category, that gives it something new, and only when it can be paid', () => {
    const w = war();
    const by = (n: string) => REFITS.find((r) => r.name === n)!;
    expect(refitBlock(w.u(), by('Ranging Guns'))).toContain('Not for Infantry');
    w.u().rules = ['Fast', 'Tough(3)'];
    expect(refitBlock(w.u(), by('Stripped Plating'))).toBe('It has Fast already');
    w.u().weapons = [];
    expect(refitBlock(w.u(), by('Blood Oath'))).toContain('no ranged weapons');
    expect(buy(w, 'Patient Blades')).toBe(true);
    expect(refitBlock(w.u(), by('Held in Reserve'))).toContain('Patient Blades');
    const poor = war();
    poor.f.umbraShards = REFIT_COST.us - 1;
    expect(buy(poor)).toBe(false);
    const full = war();
    full.u().upgrades = Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, name: `T${i}`, unique: false }));
    expect(buy(full)).toBe(false);
  });

  it('only for a unit that would miss what it gives up', () => {
    const w = war();
    const why = (n: string) => refitBlock(w.u(), REFITS.find((r) => r.name === n)!);
    // Five rifles: it shoots.
    expect(why('Blood Oath')).toBeUndefined();
    const blade = (attacks: number) => ({ id: 'b', name: 'Blade', count: 5, range: 0, attacks, rules: [], traits: [] });
    w.u().weapons = [w.u().weapons[0], blade(3)];
    expect(why('Blood Oath')).toContain('melee');
    expect(why('Grav Harness')).toContain('melee');
    expect(why('Patient Blades')).toBeUndefined();
    w.u().weapons[0].attacks = 9;
    expect(why('Patient Blades')).toContain('hardly ever charges');
    w.u().rules = ['Slow'];
    expect(why('Vanguard Packs')).toContain('Slow already');
    expect(why('Braced Barrels')).toContain('Slow already');
    w.u().rules = ['Immobile'];
    expect(why('Vanguard Packs')).toContain('hardly moves');
    w.u().rules = [];
    w.u().defense = 6;
    expect(why('Stripped Plating')).toContain('no armour');
  });

  it('are no plain bonus in the games that play neither side of them', () => {
    const w = war();
    const read = () => {
      const f = fighter(w.u(), { id: 'u', name: 'u', wounds: 5, maxWounds: 5, points: 150 }, 's', 'A');
      return [f.atkBonus, f.defBonus, maxLevelOf(w.u()), recordOf(w.u()).length];
    };
    const before = read();
    buy(w, 'Blood Oath');
    expect(refitOf(w.u())?.name).toBe('Blood Oath');
    expect(read()).toEqual(before);
  });

  it('taken back on two devices at once, the price comes back once', () => {
    const w = war();
    buy(w);
    const back = () => { const f = structuredClone(w.f); takeBackRefit(f, w.c, 'u', '', '', () => 'z'); return f; };
    expect(back().nexus!.duelsPaid).toEqual(back().nexus!.duelsPaid);
    expect(back().nexus!.duelsPaid).toHaveLength(1);
  });

  it('can be taken back for its price, until the unit has been out or the round ends', () => {
    const w = war();
    buy(w);
    expect(takeBackRefit(w.f, w.c, 'u', '', '', w.id)).toBe(true);
    expect([w.f.umbraShards, forceTotals(w.f, S).rp, refitOf(w.u())]).toEqual([40, 10, undefined]);
    buy(w);
    w.u().battles++;
    expect(refitBackBlock(w.f, w.c, w.u())).toContain('been out');
    w.u().battles--;
    w.c.round = 6;
    expect(takeBackRefit(w.f, w.c, 'u', '', '', w.id)).toBe(false);
  });

  it('print their rule on the sheet and the lists, and are known in the app\'s battles', () => {
    for (const r of REFITS) {
      expect(traitDesc(r.name)).toBe(r.desc);
      expect(r.desc).toMatch(/Slow|-1 to|must be set aside/);
      expect(resolve(r.name), r.name).toBeTruthy();
      // A keyword in its name mustn't be taken for a Sortie power it hasn't got.
      expect(effectsOf(r.name), r.name).toBeUndefined();
    }
    const w = war();
    buy(w, 'Braced Barrels');
    expect(glossary(w.f.units, []).find((g) => g.name === 'Braced Barrels')?.desc).toContain('Relentless');
    for (const cat of ['Hero', 'Infantry', 'Elite', 'Vehicle/Monster', 'Aircraft', 'Fortification'] as const)
      expect(refitsFor({ ...w.u(), category: cat }).length, cat).toBeGreaterThan(0);
  });
});
