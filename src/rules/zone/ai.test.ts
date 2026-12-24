import { describe, expect, it } from 'vitest';
import { BUILTIN_MISSIONS, STANDARD_MISSION } from '../missions';
import { aiTurn, bestShot, orderFor } from './ai';
import { zoneOf } from './board';
import { act, edgeDist } from './engine';
import type { ZBattle } from './state';
import { mockBattle } from './testKit';

const zone = (b: ZBattle, sq: number) => zoneOf(b.board, sq);
/** Puts the battle in its last round, side 1 (the AI) to act. */
const lastRound = (b: ZBattle, hold: ZBattle['control'] = b.control) => { b.round = b.rounds; b.turn = 1; b.first = 1; b.control = hold; return b; };

describe('the AI near the end', () => {
  it('walks onto a marker the enemy holds but nobody guards, rather than shoot', () => {
    const b = lastRound(mockBattle({ me: { side: 1, sq: 19, models: 5, range: 24, points: 150 }, foe: { side: 0, sq: 23, models: 5, points: 150 }, rest: { side: 1, sq: 7, tough: 24, points: 850 }, far: { side: 0, sq: 63, tough: 24, points: 850 } }, { markers: [16] }), [0]);
    const o = orderFor(b, b.units[0]);
    expect(zone(b, o.to!)).toBe(zone(b, 16));
    act(b, o);
    expect(zone(b, b.units[0].sq)).toBe(zone(b, 16));
  });
  it('stays on a marker an enemy can still reach, melee units too', () => {
    const b = lastRound(mockBattle({ me: { side: 1, sq: 16, models: 5, attacks: 2, points: 150 }, prey: { side: 0, sq: 60, points: 200 }, foe: { side: 0, sq: 19, tough: 24, defense: 2, points: 150 } }, { markers: [16] }), [1]);
    const o = orderFor(b, b.units[0]);
    expect(zone(b, o.to ?? 16)).toBe(zone(b, 16));
  });
  it('contests a marker it cannot clear', () => {
    const b = lastRound(mockBattle({ me: { side: 1, sq: 18, models: 3, points: 100 }, foe: { side: 0, sq: 16, tough: 18, defense: 2, points: 500 }, other: { side: 0, sq: 63, points: 400 } }, { markers: [16] }), [0]);
    expect(zone(b, aiTurn(b, 1)!.to!)).toBe(zone(b, 16));
  });
});

describe('the AI picks', () => {
  it('a target it can finish over one it only scratches', () => {
    const b = mockBattle({ me: { side: 1, sq: 0, models: 5, range: 30, attacks: 2, quality: 3 }, big: { side: 0, sq: 2, tough: 24, defense: 2, points: 600 }, hurt: { side: 0, sq: 4, models: 3, defense: 5, points: 120 } });
    b.turn = 1;
    expect(bestShot(b, b.units[0]).t?.id).toBe('hurt');
  });
  it('a target that alone keeps a marker over an equal one that keeps nothing', () => {
    const b = mockBattle({ me: { side: 1, sq: 0, models: 5, range: 36, attacks: 2 }, a: { side: 0, sq: 3, models: 3, defense: 5 }, b: { side: 0, sq: 32, models: 3, defense: 5 } }, { markers: [32] });
    b.turn = 1;
    expect(bestShot(b, b.units[0]).t?.id).toBe('b');
  });
  it('its attacks first, and its walks onto markers after them', () => {
    const b = mockBattle({ walk: { side: 1, sq: 56, models: 3, points: 100 }, gun: { side: 1, sq: 0, models: 5, range: 24, attacks: 2, points: 150 }, foe: { side: 0, sq: 3, models: 3, defense: 5, points: 100 } }, { markers: [58] });
    b.turn = 1;
    expect(aiTurn(b, 1)?.unit).toBe('gun');
  });
  it('the either-or rule that helps a shot', () => {
    const b = mockBattle({ me: { side: 1, sq: 0, range: 24, attacks: 6, hooks: [{ k: 'choice', a: [{ k: 'move', adv: 3, rush: 3 }], b: [{ k: 'ap', n: 1 }] }] }, foe: { side: 0, sq: 3 } });
    b.turn = 1;
    expect(orderFor(b, b.units[0]).choice).toBe('b');
  });
  it('trees only when it is not smart: no weighing, no either-or', () => {
    const b = mockBattle({ me: { side: 1, sq: 0, range: 24, ai: 'shooting' }, foe: { side: 0, sq: 3 } }, { mission: STANDARD_MISSION });
    b.turn = 1;
    const o = orderFor(b, b.units[0], false);
    expect(o.target).toBe('foe');
    expect(o.choice).toBeUndefined();
  });
});

describe('the AI on a mission', () => {
  it('takes what it carries to the table edge (The Rescue)', () => {
    const rescue = BUILTIN_MISSIONS.find((m) => m.id === 'opr-the-rescue')!;
    const b = mockBattle({ me: { side: 0, sq: 27, models: 5, points: 150 }, foe: { side: 1, sq: 39, models: 5, points: 150 } }, { mission: rescue, markers: [27] });
    b.turn = 0; b.control = [0]; b.carried = ['me'];
    const o = orderFor(b, b.units[0]);
    expect(edgeDist(b, o.to ?? 27)).toBeLessThan(edgeDist(b, 27));
  });
});

describe('the AI casts', () => {
  const spell = (o: object) => ({ name: 'S', range: 24, side: 'enemy', targets: 1, threshold: 1, ...o }) as never;
  it('a mark on the enemy it is about to shoot, and damage where it kills', () => {
    const b = mockBattle({ me: { side: 1, sq: 0, models: 5, range: 24, attacks: 2 }, big: { side: 0, sq: 3, tough: 24, defense: 2, points: 500 }, weak: { side: 0, sq: 24, models: 3, defense: 6, points: 150 } });
    b.turn = 1;
    const me = b.units[0];
    me.tokens = 3;
    me.spells = [spell({ mark: true, give: [{ k: 'hit', n: 1 }] })];
    const o = orderFor(b, me);
    expect(o.spell?.targets).toEqual([o.target]);
    me.spells = [spell({ hits: { n: 4, ap: 1 } })];
    expect(orderFor(b, me).spell?.targets).toEqual(['weak']);
  });
  it('gifts on friends still to act, never on a unit that is done', () => {
    const b = mockBattle({ me: { side: 1, sq: 0, points: 100 }, done: { side: 1, sq: 1, points: 400 }, next: { side: 1, sq: 8, points: 200 }, foe: { side: 0, sq: 63 } });
    b.turn = 1;
    b.units[1].activated = true;
    b.units[0].tokens = 2;
    b.units[0].spells = [spell({ side: 'friend', give: [{ k: 'ap', n: 1 }] })];
    expect(orderFor(b, b.units[0]).spell?.targets).toEqual(['next']);
  });
});
