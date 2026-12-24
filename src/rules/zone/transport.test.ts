import { describe, expect, it } from 'vitest';
import { STANDARD_MISSION } from '../missions';
import { hookText, resolve } from '../oprRules';
import { aiTurn } from './ai';
import { dist } from './board';
import { act, actions, autoDeploy, boardable, deploy, moves, ready, chargeTargets, createBattle, startDeploy, toDeploy } from './engine';
import { mulberry32, playOut, randomArmy, simSetup } from './sim';
import { alive } from './profile';
import type { ZBattle } from './state';
import { books, mockBattle, type Mock } from './testKit';
import { capacity, cargoOf, spaces, spacesLeft } from './transport';

const CARRIER: Mock = { side: 0, sq: 40, tough: 6, defense: 2, hooks: [{ k: 'transport', n: 6 }] };
const FOE: Mock = { side: 1, sq: 7, tough: 12, defense: 2 };
const by = (b: ZBattle, id: string) => b.units.find((u) => u.id === id)!;
/** Both sides' units may act again, the player's first. */
const again = (b: ZBattle) => { for (const u of b.units) u.activated = false; b.turn = 0; };

describe('who fits in a transport', () => {
  it('reads the rule', () => {
    expect(resolve('Transport(11)')?.hooks).toEqual([expect.objectContaining({ k: 'transport', n: 11 })]);
    expect(hookText({ k: 'transport', n: 6 })).toContain('6 spaces');
  });
  it('a model takes 1 space, a Tough(3) one 3, a hero up to Tough(6) 1; bigger ones and vehicles stay out', () => {
    const b = mockBattle({
      t: CARRIER, squad: { side: 0, sq: 41, models: 5 }, elite: { side: 0, sq: 42, models: 2, tough: 3 }, hero: { side: 0, sq: 43, tough: 6, hero: true },
      ogre: { side: 0, sq: 44, tough: 6 }, other: { side: 0, sq: 45, tough: 3, hooks: [{ k: 'transport', n: 6 }] },
    });
    expect(['squad', 'elite', 'hero', 'ogre', 'other'].map((id) => spaces(by(b, id)))).toEqual([5, 6, 1, undefined, undefined]);
    expect(capacity(by(b, 't'))).toBe(6);
  });
});

describe('riding', () => {
  it('gets in with a move, which ends its activation, rides along, and gets out within a square to shoot', () => {
    const b = mockBattle({ t: CARRIER, squad: { side: 0, sq: 42, models: 5, range: 24 }, big: { side: 0, sq: 41, models: 3 }, foe: FOE });
    const squad = by(b, 'squad'), t = by(b, 't');
    expect(boardable(b, squad)).toEqual([t]);
    act(b, { unit: 'squad', action: 'board', target: 't' });
    expect([squad.sq, squad.aboard, squad.activated]).toEqual([-1, 't', true]);
    expect(spacesLeft(b, t)).toBe(1);
    expect(actions(b, by(b, 'big'))).not.toContain('board');
    again(b);
    act(b, { unit: 't', action: 'rush', to: 24 });
    again(b);
    expect(ready(b, 0)).toContain(squad);
    expect(actions(b, squad)).toEqual(['hold', 'advance']);
    expect([...moves(b, squad, 'advance').keys()].every((sq) => dist(b.board, sq, 24) <= 1)).toBe(true);
    act(b, { unit: 'squad', action: 'advance', to: 25, target: 'foe' });
    expect([squad.sq, squad.aboard]).toEqual([25, undefined]);
    expect(b.log.some((l) => l.unit === 'squad' && l.kind === 'move' && /gets out/.test(l.text))).toBe(true);
  });
  it('charges out of any transport, at an enemy within reach of where it gets out', () => {
    const b = mockBattle({ t: CARRIER, squad: { side: 0, sq: -1, models: 5 }, foe: { ...FOE, sq: 42 } });
    by(b, 'squad').aboard = 't';
    by(b, 'foe').sq = 43;
    expect(chargeTargets(b, by(b, 'squad'))).toEqual([]);
    by(b, 'foe').sq = 42;
    expect(chargeTargets(b, by(b, 'squad')).map((c) => c.target.id)).toEqual(['foe']);
    expect(actions(b, by(b, 'squad'))).toContain('charge');
    act(b, { unit: 'squad', action: 'charge', target: 'foe' });
    expect(b.log.some((l) => l.unit === 'squad' && /gets out/.test(l.text))).toBe(true);
    expect(by(b, 'squad').fought).toBe(true);
  });
  it('bails out Shaken beside a transport that is destroyed, after a Dangerous Terrain test', () => {
    const b = mockBattle({ t: { ...CARRIER, tough: 1, defense: 6 }, squad: { side: 0, sq: -1, models: 5 }, foe: { side: 1, sq: 42, models: 10, range: 24, attacks: 6, quality: 2 } });
    const squad = by(b, 'squad');
    squad.aboard = 't';
    b.turn = 1;
    act(b, { unit: 'foe', action: 'hold', target: 't' });
    expect(by(b, 't').destroyed).toBe(true);
    const line = b.log.find((l) => /bails out|is lost with/.test(l.text))!;
    expect(line.dice?.[0].rolls).toHaveLength(5);
    expect(squad.aboard).toBeUndefined();
    if (!squad.destroyed) expect([squad.shaken, dist(b.board, squad.sq, 40) <= 1]).toEqual([true, true]);
    expect(alive(squad.p).length + (line.wounds ?? 0)).toBe(5);
  });
});

describe('a transport lost at the end of a round', () => {
  it('puts its passengers out before the battle can end: a Bombardment on a side\'s last vehicle', () => {
    const b = mockBattle({ t: { ...CARRIER, tough: 1, defense: 6 }, squad: { side: 0, sq: -1, models: 10 }, foe: FOE });
    by(b, 'squad').aboard = 't';
    b.bombard = [1, 1, 1];
    for (const u of b.units) u.activated = u.id !== 'foe';
    b.turn = 1;
    act(b, { unit: 'foe', action: 'hold' });
    expect(by(b, 't').destroyed).toBe(true);
    expect(by(b, 'squad').aboard).toBeUndefined();
    expect(by(b, 'squad').sq).toBeGreaterThanOrEqual(0);
    expect([b.phase, b.round]).toEqual(['battle', 2]);
  });
});

describe('deploying aboard', () => {
  it('starts in a transport already down', () => {
    const b = mockBattle({ t: { ...CARRIER, sq: -1 }, squad: { side: 0, models: 5 }, foe: { ...FOE, sq: -1 } }, { deploy: true });
    startDeploy(b);
    b.turn = 0;
    deploy(b, 't', b.board.deploy[0][0]);
    b.turn = 0;
    deploy(b, 'squad', { into: 't' });
    expect(cargoOf(b, by(b, 't')).map((u) => u.id)).toEqual(['squad']);
    expect(toDeploy(b, 0)).toEqual([]);
    autoDeploy(b, b.turn, true);
    expect(b.phase).toBe('battle');
  });
  it('the AI starts squads aboard, gets them out, and every battle ends', () => {
    const book = books.dothea();
    let rode = 0, out = 0;
    for (let i = 0; i < 12; i++) {
      const army = (p: string) => {
        const units = randomArmy({ ...book, units: book.units.filter((u) => u.cost < 600) }, 1500, mulberry32(i * 2 + (p === 'a' ? 0 : 1)), p);
        for (const u of units.filter((x) => x.tough >= 9).slice(0, 2)) u.rules = [...u.rules, 'Transport(11)'];
        return { book, units };
      };
      const b = playOut(createBattle(simSetup(STANDARD_MISSION, army('a'), army('b'), 40 + i)));
      expect(b.phase).toBe('ended');
      rode += b.log.filter((l) => /deploys aboard/.test(l.text)).length;
      out += b.log.filter((l) => /gets out of|bails out of/.test(l.text)).length;
      for (const u of b.units) if (u.aboard) expect(u.sq).toBe(-1);
    }
    expect(rode).toBeGreaterThan(3);
    expect(out).toBeGreaterThan(rode / 2);
  });
  it('a passenger waits for its ride, then gets out where it can hold a marker', () => {
    const b = mockBattle({ t: { ...CARRIER, side: 1, sq: 18 }, squad: { side: 1, sq: -1, models: 5 }, foe: { ...FOE, side: 0, sq: 63 } }, { markers: [16] });
    by(b, 'squad').aboard = 't';
    b.turn = 1;
    b.first = 1;
    expect(aiTurn(b, 1)?.unit).toBe('t');
    by(b, 't').activated = true;
    expect(aiTurn(b, 1)).toMatchObject({ unit: 'squad', action: 'advance' });
  });
});
