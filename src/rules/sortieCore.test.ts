import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Weapon } from '../model/types';
import { normalizeBook } from '../armyforge/book';
import { newUnit } from '../model/factory';
import { fileUnit } from './archetype/filing';
import { ARCHETYPE } from './archetype/data';
import { SORTIE, SORTIE_SPECS, SORTIE_SPEC_AT } from './downtimeData';
import { afflict, autoSpec, createRun, fightBudget, pickSpec, roleOfMember, specChoices, specDue, squadOf, startCombat, type SortieSquad } from './sortie';

// Sortie on the archetype core: hybrids pick their class with their speciality, rule extras come from extrasOf, and
// control on Echo squads goes through the shared control meter.

const book = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));
const gun = (name: string, range: number, attacks: number, count: number, rules: string[] = []): Weapon =>
  ({ id: name, name, range, attacks, count, rules, traits: [] });
const troopers = () => newUnit({ id: 'inf', name: 'Troopers', category: 'Infantry', size: 10, quality: 4, defense: 4, points: 120, weapons: [gun('Rifles', 24, 1, 10), gun('CCW', 0, 1, 10)] });
const snipers = () => newUnit({ id: 'snip', name: 'Snipers', category: 'Infantry', size: 3, quality: 3, defense: 5, points: 90, rules: ['Stealth'], weapons: [gun('Sniper Rifle', 36, 1, 3, ['AP(2)', 'Deadly(2)'])] });
/** About half melee: a Charger (Impact) or a Hunter (Sniper). */
const hybrid = () => newUnit({
  id: 'hyb', name: 'Raiders', category: 'Infantry', size: 3, quality: 4, defense: 4, points: 110, rules: ['Impact(3)', 'Sniper'],
  weapons: [gun('Carbine', 12, 2, 3), gun('Blade', 0, 2, 3)],
});
const party = () => [troopers(), hybrid(), snipers()];

describe('Sortie classes', () => {
  it('a hybrid is offered both its classes’ specialities, and its pick sets its class', () => {
    const f = fileUnit(hybrid());
    expect(f.family).toBe('hybrid');
    expect(f.options).toHaveLength(2);
    const run = createRun(party(), 5, 'free', 'short');
    const i = run.party.findIndex((x) => x.unit.id === 'hyb');
    const m = run.party[i];
    expect(roleOfMember(m)).toBe(f.role);
    const choices = specChoices(m);
    expect(choices).toHaveLength(4);
    expect(new Set(choices.map((id) => SORTIE_SPECS[id].role))).toEqual(new Set(f.options));
    expect(SORTIE_SPECS[autoSpec(m)].role).toBe(f.role);
    m.wins = SORTIE_SPEC_AT;
    expect(specDue(run)).toBe(i);
    const other = choices.find((id) => SORTIE_SPECS[id].role === f.options[1])!;
    pickSpec(run, i, other);
    expect(m.spec).toBe(other);
    expect(roleOfMember(m)).toBe(f.options[1]);
  });

  it('a plain unit keeps its class’s two', () => {
    const run = createRun(party(), 5, 'free', 'short');
    for (const m of run.party.filter((x) => fileUnit(x.unit).family !== 'hybrid')) {
      expect(specChoices(m)).toHaveLength(2);
      for (const id of specChoices(m)) expect(SORTIE_SPECS[id].role).toBe(roleOfMember(m));
    }
  });
});

describe('Sortie rule extras', () => {
  it('reads Impact, Furious and weapon marks from the shared extras (Heavy Impact too)', () => {
    const u = newUnit({
      id: 'x', name: 'Beast', size: 1, tough: 6, quality: 4, defense: 3, points: 150, rules: ['Heavy Impact(2)', 'Furious', 'Tough(6)'],
      weapons: [gun('Maul', 0, 3, 1, ['Shock'])],
    });
    const s = squadOf(u, 'p');
    expect(s.impact).toBe(2);
    expect(s.extras).toEqual({ impact: 2, furious: true, marks: { Maul: ['shock'] } });
  });
});

describe('Sortie fight size', () => {
  it('a budget its three squads can’t spend swells them, wounds and attacks, up to SORTIE.swell', () => {
    const at = (scale: number) => {
      const run = createRun(party(), 11, 'free', 'short');
      run.scale = { fight: scale };
      run.row = 0;
      startCombat(run, book, 'fight', undefined, false, false, 42);
      const es = run.combat!.enemies;
      return { budget: fightBudget(run, book, 'fight', 0), pts: es.reduce((n, e) => n + e.points, 0), atk: Math.max(...es.map((e) => e.atkBonus)), wounds: es.reduce((n, e) => n + e.models.reduce((x, m) => x + m.max, 0), 0) };
    };
    const small = at(0.3);
    const big = at(SORTIE.sizeUp.max);
    // Three squads can't spend the big budget: what's left over makes them bigger.
    expect(big.pts).toBeLessThan(big.budget);
    expect(big.wounds).toBeGreaterThan(small.wounds * 1.5);
    expect(big.atk).toBeGreaterThan(small.atk * 1.5);
    expect(big.atk).toBeLessThanOrEqual(small.atk * Math.sqrt(SORTIE.swell) + 1e-9);
  });
});

describe('Sortie control meter', () => {
  it('a lord takes control for a while, then shrugs it off; a plain Echo squad takes more first', () => {
    const run = createRun(party(), 7, 'free', 'short');
    run.row = 0;
    startCombat(run, book, 'boss');
    const c = run.combat!;
    const lord = c.enemies.find((e) => e.key === c.lord)!;
    const escort = c.enemies.find((e) => e.key !== c.lord)!;
    lord.arrives = undefined;
    /** Stuns that land before it shrugs control off. */
    const take = (e: SortieSquad) => {
      let n = 0;
      for (let k = 0; k < 10 && !e.immune; k++) {
        delete e.status.stun;
        if (afflict(run, e, 'stun')) n++;
      }
      return n;
    };
    const big = take(lord);
    const plain = take(escort);
    expect(lord.immune).toBe(ARCHETYPE.control.immune);
    expect(escort.immune).toBe(ARCHETYPE.control.immune);
    expect(big).toBeLessThan(plain);
    // While it shrugs control off, no control lands; a mark isn't control and still does.
    delete lord.status.stun;
    expect(afflict(run, lord, 'stun')).toBe(false);
    expect(lord.status.stun).toBeUndefined();
    expect(afflict(run, lord, 'mark')).toBe(true);
    // Party units carry no meter.
    const p = c.party[0];
    for (let k = 0; k < 5; k++) expect(afflict(run, p, 'daze')).toBe(true);
    expect(p.immune).toBeUndefined();
  });
});
