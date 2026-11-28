import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../../model/factory';
import type { Unit, Weapon } from '../../model/types';
import { armyOf, listProblem, skUnit } from './army';
import { botTurn } from './bot';
import { SKIRMISH } from './data';
import { moverOf, newMatch, outcome, replay, restProblem, playTurn, turnProblem, type Match } from './game';
import { cosDeg, root, sinDeg } from './math';
import { bodyOf, modelsLeft, newWorld, trace, TurnRunner, volley, type World } from './sim';
import { solidAt, surfaceY } from './terrain';

const gun = (name: string, range: number, attacks: number, rules: string[] = [], count = 1): Weapon => ({ id: name, name, count, range, attacks, rules, traits: [] });
const unit = (o: Partial<Unit>): Unit => newUnit({ status: 'active', quality: 4, defense: 4, size: 5, tough: 1, points: 100, ...o });

const rifles = unit({ id: 'r', name: 'Rifles', size: 10, weapons: [gun('Rifle', 24, 1, [], 10), gun('CCW', 0, 1, [], 10)] });
const mortar = unit({ id: 'm', name: 'Mortar', size: 1, tough: 3, quality: 4, weapons: [gun('Mortar', 36, 1, ['Blast(3)', 'Indirect'])] });
const brutes = unit({ id: 'k', name: 'Brutes', size: 3, tough: 3, defense: 3, rules: ['Fast'], weapons: [gun('Claws', 0, 3, ['AP(1)'], 3)] });
const flyer = unit({ id: 'f', name: 'Gargoyles', size: 5, rules: ['Flying'], weapons: [gun('Spit', 12, 1, [], 5)] });

function match(seed = 42): Match {
  const fa = newForce('Alpha');
  const fb = newForce('Beta');
  const m = newMatch(armyOf(fa, [rifles, mortar, brutes, flyer], 'a@x', 'Ann', '#8fc7ff'), seed);
  m.b = armyOf(fb, [rifles, mortar, brutes, flyer], 'b@x', 'Bo', '#ff8a6a');
  return m;
}

/** A fingerprint of a field: every body and a sample of the ground. */
function print(w: World): string {
  let ground = 0;
  for (let i = 0; i < w.ground.solid.length; i += 97) ground = (ground * 31 + w.ground.solid[i]) >>> 0;
  return JSON.stringify([w.turn, w.water, ground, w.bodies.map((b) => [b.x, b.y, b.hp, b.out ?? ''])]);
}

describe('skirmish arithmetic', () => {
  it('sin, cos and roots match the real ones closely', () => {
    for (let d = -720; d <= 720; d += 7.3) {
      expect(sinDeg(d)).toBeCloseTo(Math.sin((d * Math.PI) / 180), 12);
      expect(cosDeg(d)).toBeCloseTo(Math.cos((d * Math.PI) / 180), 12);
    }
    for (const v of [0, 0.01, 2, 9, 1234.5, 1e6]) expect(root(v)).toBeCloseTo(Math.sqrt(v), 9);
  });
});

describe('skirmish lists', () => {
  it('a list holds 1000 points at most', () => {
    expect(listProblem([])).toMatch(/at least one/);
    expect(listProblem(Array.from({ length: 10 }, () => unit({ points: 100 })))).toBeUndefined();
    expect(listProblem(Array.from({ length: 11 }, () => unit({ points: 100 })))).toMatch(/over/);
  });

  it('reads each unit from the shared core: weapons, Blast, Indirect, moves', () => {
    const m = skUnit(mortar);
    expect(m.guns[0]).toMatchObject({ blast: 3, indirect: true, melee: false, range: 36 });
    expect(skUnit(brutes).move).toBe(SKIRMISH.move.fast);
    expect(skUnit(flyer).flying).toBe(true);
    expect(skUnit(rifles).guns[0].attacks).toBe(10);
  });
});

describe('skirmish field', () => {
  it('both sides start on the ground, above the water, in their own third', () => {
    const m = match();
    const w = replay(m);
    for (const b of w.bodies) {
      expect(b.out).toBeUndefined();
      expect(b.y).toBeLessThan(SKIRMISH.water);
      expect(solidAt(w.ground, b.x, b.y + b.r + 2)).toBe(true);
      expect(b.side === 'a' ? b.x < SKIRMISH.w / 2 : b.x > SKIRMISH.w / 2).toBe(true);
    }
  });

  it('every model fires: a volley shrinks as the unit loses models, and the body falls with the last', () => {
    const w = replay(match());
    const b = bodyOf(w, 'a', 0)!;
    const u = w.armies.a.units[0];
    expect(volley(w, b, u.guns[0]).n).toBe(10);
    b.hp = 4;
    expect(modelsLeft(w, b)).toBe(4);
    expect(volley(w, b, u.guns[0]).n).toBe(4);
  });

  it('a blast digs a crater and knocks what stands near it', () => {
    const m = match(7);
    const w = replay(m);
    const shooter = bodyOf(w, 'a', 1)!;
    const target = bodyOf(w, 'b', 0)!;
    // Search for an aim that lands near the target, then fire it.
    w.armies.a.units[1].guns[0].sniper = true; // no wobble, so the traced aim is the shot
    let aim: [number, number] | undefined;
    for (let ang = 100; ang <= 850 && !aim; ang += 5) for (let pow = 20; pow <= 100 && !aim; pow += 2) {
      const p = trace(w, shooter, w.armies.a.units[1].guns[0], ang, pow);
      if (Math.abs(p.x - target.x) < 8) aim = [ang, pow];
    }
    expect(aim).toBeDefined();
    const before = target.hp;
    const solidBefore = w.ground.solid.reduce((n, v) => n + v, 0);
    const r = new TurnRunner(w, 'a', { u: 1, g: 0, ang: aim![0], pow: aim![1] });
    r.finish();
    expect(w.ground.solid.reduce((n, v) => n + v, 0)).toBeLessThan(solidBefore);
    expect(target.hp).toBeLessThan(before);
  });

  it('walking stops at a wall too high to climb, and goes no further than the unit moves', () => {
    const m = match();
    const w = replay(m);
    const b = bodyOf(w, 'a', 0)!;
    const x0 = b.x;
    new TurnRunner(w, 'a', { u: 0, to: Math.round(x0 + 400), g: 0, ang: 450, pow: 0 }).finish();
    expect(b.x - x0).toBeLessThanOrEqual(SKIRMISH.move.normal * SKIRMISH.inch + 1);
    // A wall: fill a column in front of it.
    const w2 = replay(m);
    const b2 = bodyOf(w2, 'a', 0)!;
    const start = b2.x;
    const wall = Math.round(start + 20);
    for (let y = 0; y < w2.ground.h; y++) for (let x = wall; x < wall + 6; x++) w2.ground.solid[y * w2.ground.w + x] = 1;
    expect(surfaceY(w2.ground, wall + 2)).toBe(0);
    new TurnRunner(w2, 'a', { u: 0, to: Math.round(start + 100), g: 0, ang: 900, pow: 0 }).finish();
    expect(b2.x).toBeGreaterThan(start);
    expect(b2.x + b2.r).toBeLessThanOrEqual(wall + 1);
  });

  it('a flier goes where it is sent, over the ground', () => {
    const m = match();
    const w = replay(m);
    const b = bodyOf(w, 'a', 3)!;
    const to: [number, number] = [Math.round(b.x + 120), Math.round(b.y - 120)];
    new TurnRunner(w, 'a', { u: 3, fly: to, g: 0, ang: 450, pow: 0 }).finish();
    expect(b.x).toBeGreaterThan(to[0] - 130);
    expect(b.out).toBeUndefined();
  });

  it('anything in the water is lost', () => {
    const w = replay(match());
    const b = bodyOf(w, 'b', 0)!;
    b.y = SKIRMISH.water + 20;
    b.air = true;
    new TurnRunner(w, 'a', { u: 0, g: 0, ang: 450, pow: 10 }).finish();
    expect(b.out).toBe('drowned');
  });
});

describe('skirmish turns', () => {
  it('turns alternate, and a unit rests a turn unless it is its side last', () => {
    const m = match();
    expect(moverOf(m, 1)).not.toBe(moverOf(m, 0));
    const w = newWorld(m.seed, m.a, m.b!);
    const side = moverOf(m, 0);
    playTurn(w, m, { u: 0, g: 0, ang: 450, pow: 5 });
    w.last[side] = 0;
    expect(restProblem(w, side, 0)).toMatch(/last turn/);
    for (const b of w.bodies) if (b.side === side && b.i !== 0) b.out = 'slain';
    expect(restProblem(w, side, 0)).toBeUndefined();
    expect(turnProblem(w, side, { u: 0, g: 9, ang: 0, pow: 50 })).toMatch(/weapon/);
    expect(turnProblem(w, side, { u: 0, g: 0, ang: 0.5, pow: 50 })).toMatch(/aim/);
  });

  it('replaying the same turns gives the same field, turn after turn', () => {
    const m = match(1234);
    const w = replay(m);
    for (let k = 0; k < 16 && !outcome(w); k++) {
      const t = botTurn(w, moverOf(m, w.turn));
      m.turns.push(t);
      playTurn(w, m, t);
    }
    expect(print(replay(m))).toBe(print(w));
    expect(print(replay(JSON.parse(JSON.stringify(m)) as Match))).toBe(print(w));
  });

  it('two bots finish a match, with sudden death to close it out', () => {
    for (const seed of [3, 99]) {
      const m = match(seed);
      const w = replay(m);
      let n = 0;
      while (!outcome(w) && n < 140) {
        const t = botTurn(w, moverOf(m, w.turn));
        m.turns.push(t);
        playTurn(w, m, t);
        n++;
      }
      expect(outcome(w), `seed ${seed} after ${n} turns`).toBeDefined();
    }
  }, 60_000);
});

describe('skirmish duels in the cloud', () => {
  it('a challenge waits on the challenged; accepting hands the move to whoever goes first', async () => {
    const { acceptDoc, challengeDoc, resignDoc, turnDoc } = await import('./cloud');
    const m = match(5);
    const b = m.b!;
    delete m.b;
    const d = challengeDoc('g1', m, 'b@x', 'Bo');
    expect(d).toMatchObject({ status: 'invited', next: 'b@x', players: ['a@x', 'b@x'], turns: 0 });
    const live = acceptDoc(d, b);
    expect(live.status).toBe('active');
    expect(live.next).toBe(m.first === 'a' ? 'a@x' : 'b@x');
    const after = turnDoc(live, { u: 0, g: 0, ang: 450, pow: 30 });
    expect(after.turns).toBe(1);
    expect(after.next).toBe(m.first === 'a' ? 'b@x' : 'a@x');
    expect(() => turnDoc(after, { u: 0, g: 7, ang: 450, pow: 30 })).toThrow(/weapon/);
    expect(resignDoc(after, 'a@x')).toMatchObject({ status: 'done', winner: 'b@x', turns: 1 });
  });
});
