import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../../model/factory';
import type { Unit, Weapon } from '../../model/types';
import { armyOf, listProblem, skUnit, unusedInGames } from './army';
import { botSetup, botTurn } from './bot';
import { DEPLOY, SKIRMISH, other } from './data';
import { moverIn, newMatch, nextTurn, outcome, pendingSetup, replay, restProblem, playTurn, setupSteps, SKIRMISH_V, toMove, turnProblem, type Match } from './game';
import { cosDeg, root, sinDeg } from './math';
import { applySetup, placeAt, zoneOf, blastRadius, bodyOf, canAct, contactFoe, moveBudget, leapSpeed, modelsLeft, newWorld, outOfReach, roundsToFlood, sitsOut, trace, TurnRunner, volley, woundsOf, type Body, type TurnInput, type World } from './sim';
import { fieldKind, FIELDS, makeGround, solidAt, surfaceY } from './terrain';

const gun = (name: string, range: number, attacks: number, rules: string[] = [], count = 1): Weapon => ({ id: name, name, count, range, attacks, rules, traits: [] });
const unit = (o: Partial<Unit>): Unit => newUnit({ status: 'active', quality: 4, defense: 4, size: 5, tough: 1, points: 100, ...o });

const rifles = unit({ id: 'r', name: 'Rifles', size: 10, weapons: [gun('Rifle', 24, 1, [], 10), gun('CCW', 0, 1, [], 10)] });
const mortar = unit({ id: 'm', name: 'Mortar', size: 1, tough: 3, quality: 4, weapons: [gun('Mortar', 36, 1, ['Blast(3)', 'Indirect'])] });
const brutes = unit({ id: 'k', name: 'Brutes', size: 3, tough: 3, defense: 3, rules: ['Fast'], weapons: [gun('Claws', 0, 3, ['AP(1)'], 3)] });
const flyer = unit({ id: 'f', name: 'Gargoyles', size: 5, rules: ['Flying'], weapons: [gun('Spit', 12, 1, [], 5)] });

/** A match on the first ground generator (the field tests below are laid out on it), or on the newer one. */
function match(seed = 42, ground: 1 | 2 = 1): Match {
  const fa = newForce('Alpha');
  const fb = newForce('Beta');
  const m = newMatch(armyOf(fa, [rifles, mortar, brutes, flyer], 'a@x', 'Ann', '#8fc7ff'), seed);
  m.b = armyOf(fb, [rifles, mortar, brutes, flyer], 'b@x', 'Bo', '#ff8a6a');
  if (ground === 1) delete m.ground;
  // The older tests play without deployment, which has tests of its own below.
  delete m.deploy;
  return m;
}

/** A new match as players get one: varied ground, deployment, rounds. */
function fresh(seed: number, a: Unit[] = [rifles, mortar, brutes, flyer], b: Unit[] = [rifles, mortar, brutes, flyer]): Match {
  const m = newMatch(armyOf(newForce('Alpha'), a, 'a@x', 'Ann', '#8fc7ff'), seed);
  m.b = armyOf(newForce('Beta'), b, 'b@x', 'Bo', '#ff8a6a');
  return m;
}

/** Play a whole match by the bot, deployment and all. */
function botGame(m: Match, cap = 300) {
  for (let k = 0; k < 6; k++) {
    const st = pendingSetup(m);
    if (!st) break;
    m.deploy!.push(botSetup(replay(m), st));
  }
  const w = replay(m);
  while (!outcome(w) && m.turns.length < cap) {
    const t = botTurn(w, moverIn(w));
    expect(turnProblem(w, moverIn(w), t)).toBeUndefined();
    m.turns.push(t);
    playTurn(w, t);
  }
  return w;
}

const inRock = (w: World, b: Body) => {
  if (solidAt(w.ground, b.x, b.y)) return true;
  for (let k = 0; k < 12; k++) {
    const a = (k * Math.PI) / 6;
    if (solidAt(w.ground, b.x + Math.cos(a) * b.r * 0.8, b.y + Math.sin(a) * b.r * 0.8)) return true;
  }
  return false;
};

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
    // Ten rifles fold into the most shots a volley flies, each carrying its share.
    const full = volley(w, b, u.guns[0]);
    expect(full.n).toBe(SKIRMISH.maxShots);
    expect(full.n * full.per).toBeCloseTo(10);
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
    const r = new TurnRunner(w, 'a', { u: 1, aims: [[0, aim![0], aim![1]]] });
    r.finish();
    expect(w.ground.solid.reduce((n, v) => n + v, 0)).toBeLessThan(solidBefore);
    expect(target.hp).toBeLessThan(before);
  });

  it('a walk goes no further than the unit moves, and through a wall only by digging, slowly', () => {
    const m = match();
    const w = replay(m);
    const b = bodyOf(w, 'a', 0)!;
    const x0 = b.x;
    const budget = SKIRMISH.move.normal * SKIRMISH.moveMul * SKIRMISH.inch;
    new TurnRunner(w, 'a', { u: 0, to: Math.round(x0 + budget * 2), aims: [] }).finish();
    expect(b.x - x0).toBeLessThanOrEqual(budget + 1);
    // Sealed in rock on both sides: it tunnels out, never further than its move divided by what digging costs.
    const w2 = replay(m);
    const b2 = bodyOf(w2, 'a', 0)!;
    const start = b2.x;
    const wall = Math.round(start + 20);
    for (let y = 0; y < w2.ground.h; y++) for (let x = wall; x < w2.ground.w; x++) w2.ground.solid[y * w2.ground.w + x] = 1;
    const run = new TurnRunner(w2, 'a', { u: 0, to: Math.round(start + budget * 2), aims: [] });
    run.finish();
    expect(b2.x).toBeGreaterThan(wall);
    expect(b2.x - start).toBeLessThanOrEqual(20 + budget / SKIRMISH.dig + 1);
    expect(w2.dirty.length).toBeGreaterThan(0);
  });

  it('digging costs the same for a body of any size', () => {
    for (const [tough, r] of [[1, 7], [3, 10], [6, 14]]) {
      const big = unit({ id: 'd', name: 'Digger', size: 1, tough, weapons: [gun('Fist', 0, 1)] });
      const m = { ...match(), a: armyOf(newForce('Alpha'), [big], 'a@x', 'Ann', '#fff') };
      const w = replay(m);
      const b = bodyOf(w, 'a', 0)!;
      expect(b.r).toBe(r);
      for (const o of w.bodies) if (o !== b) o.out = 'lost';
      // Flat ground, and solid rock to the right from hard against its side.
      for (let y = 0; y < w.ground.h; y++) for (let x = 0; x < w.ground.w; x++) w.ground.solid[y * w.ground.w + x] = y >= 400 || x >= 300 + r ? 1 : 0;
      Object.assign(b, { x: 300, y: 400 - r - 1, air: false, peak: 400 - r - 1 });
      new TurnRunner(w, 'a', { u: 0, to: 1400, aims: [] }).finish();
      const cost = moveBudget(w.armies.a.units[0]) / (b.x - 300);
      expect(cost, `radius ${r}`).toBeGreaterThan(SKIRMISH.dig * 0.95);
      expect(cost, `radius ${r}`).toBeLessThanOrEqual(SKIRMISH.dig * 1.001);
    }
  });

  it('a charge goes by how far the unit got, not by what the way cost it', () => {
    const ram = unit({ id: 'c', name: 'Ram', size: 1, tough: 12, rules: ['Impact(6)'], weapons: [gun('Fist', 0, 6)] });
    // Under an inch from touching, or more; with a thin wall between them, or none.
    const go = (gap: number, wall: boolean) => {
      const w = replay({ ...match(), a: armyOf(newForce('Alpha'), [ram], 'a@x', 'Ann', '#fff') });
      const b = bodyOf(w, 'a', 0)!;
      const foe = bodyOf(w, 'b', 0)!;
      for (const o of w.bodies) if (o !== b && o !== foe) o.out = 'lost';
      for (let y = 0; y < w.ground.h; y++) for (let x = 0; x < w.ground.w; x++) w.ground.solid[y * w.ground.w + x] = y >= 400 || (wall && x >= 316 && x < 321 && y > 300) ? 1 : 0;
      Object.assign(b, { x: 300, y: 400 - b.r - 1, air: false });
      Object.assign(foe, { x: 300 + b.r + foe.r + gap, y: 400 - foe.r - 1, air: false });
      new TurnRunner(w, 'a', { u: 0, to: 400, aims: [] }).finish();
      return w.notes.some((n) => /charges/.test(n));
    };
    expect(go(18, false)).toBe(false);
    expect(go(18, true)).toBe(false);
    expect(go(40, false)).toBe(true);
    expect(go(40, true)).toBe(true);
  });

  it("a unit that doesn't fly leaps a wall it would have to dig through, aimed like a shot", () => {
    const setUp = () => {
      const w = replay(match());
      const b = bodyOf(w, 'a', 0)!;
      const wall = Math.round(b.x + 60);
      // A wall twice what it can scramble over, a little way in front of it.
      const top = surfaceY(w.ground, wall) - SKIRMISH.hop * 2;
      for (let y = top; y < w.ground.h; y++) for (let x = wall; x < wall + 6; x++) w.ground.solid[y * w.ground.w + x] = 1;
      return { w, b, wall };
    };
    const walk = setUp();
    new TurnRunner(walk.w, 'a', { u: 0, to: Math.round(walk.b.x + 300), aims: [] }).moveOnly();
    // Some leap clears it, and lands unhurt.
    let cleared = false;
    for (let ang = 450; ang <= 850 && !cleared; ang += 50) for (let pow = 40; pow <= 100 && !cleared; pow += 10) {
      const t = setUp();
      const r = new TurnRunner(t.w, 'a', { u: 0, leap: [ang, pow], aims: [] });
      r.moveOnly();
      if (t.b.x > t.wall + 6) {
        cleared = true;
        expect(t.b.hp).toBe(t.b.max);
        expect(t.b.out).toBeUndefined();
        expect(r.path.length).toBeGreaterThan(2);
      }
    }
    expect(cleared).toBe(true);
    // Full power carries leap.mul times its Move on the flat at 45°.
    const u = walk.w.armies.a.units[0];
    expect(leapSpeed(u) ** 2 / SKIRMISH.gravity).toBeCloseTo(u.move * SKIRMISH.leap.mul * SKIRMISH.inch, 3);
  });

  it('a long fall hurts, but never more than a quarter of the unit', () => {
    const w = replay(match());
    const b = bodyOf(w, 'b', 1)!;
    b.y -= SKIRMISH.fall.safe - 10;
    b.air = true;
    new TurnRunner(w, 'a', { u: 0, aims: [] }).finish();
    expect(b.hp).toBe(b.max);
    const w2 = replay(match());
    const c = bodyOf(w2, 'b', 1)!;
    c.y = 0;
    c.x = Math.round(w2.ground.w / 2);
    c.air = true;
    new TurnRunner(w2, 'a', { u: 0, aims: [] }).finish();
    if (!c.out) expect(c.max - c.hp).toBeLessThanOrEqual(c.max * SKIRMISH.fall.cap + 1e-9);
  });

  it('melee strikes the enemy a unit lands on or walks into; every ranged weapon fires on its own aim', () => {
    // A flat shelf in clear air, the brutes on it and a foe further along.
    const field = () => {
      const w = replay(match());
      for (let y = 40; y < 200; y++) for (let x = 500; x < 1100; x++) w.ground.solid[y * w.ground.w + x] = 0;
      for (let y = 160; y < 170; y++) for (let x = 500; x < 1100; x++) w.ground.solid[y * w.ground.w + x] = 1;
      const k = bodyOf(w, 'a', 2)!;
      const foe = bodyOf(w, 'b', 0)!;
      const put = (b: Body, x: number) => { b.x = x; b.y = 160 - b.r - 1; b.air = false; };
      put(k, 560);
      put(foe, 760);
      for (const o of w.bodies) if (o !== k && o !== foe) o.out = 'lost';
      return { w, k, foe };
    };
    // Walking into it.
    const a = field();
    let r = new TurnRunner(a.w, 'a', { u: 2, to: 900, aims: [] });
    r.moveOnly();
    expect(a.k.x).toBeLessThan(a.foe.x);
    expect(contactFoe(a.w, a.k)).toBe(a.foe);
    const before = a.foe.hp;
    r.finish();
    expect(a.foe.hp).toBeLessThan(before);
    expect(a.w.notes.some((n) => /charges/.test(n))).toBe(true);
    // Leaping onto it: some aim lands on it.
    let landed = false;
    for (let ang = 150; ang <= 800 && !landed; ang += 25) for (let pow = 30; pow <= 100 && !landed; pow += 5) {
      const t = field();
      const run = new TurnRunner(t.w, 'a', { u: 2, leap: [ang, pow], aims: [] });
      run.moveOnly();
      if (contactFoe(t.w, t.k) !== t.foe) continue;
      landed = true;
      const hp = t.foe.hp;
      run.finish();
      expect(t.foe.hp).toBeLessThan(hp);
    }
    expect(landed).toBe(true);
    // Standing off, nothing is struck.
    const c = field();
    new TurnRunner(c.w, 'a', { u: 2, aims: [] }).finish();
    expect(c.foe.hp).toBe(c.foe.max);
    // Two ranged weapons, each its own volley on its own aim.
    const d = field();
    const rifles = d.w.armies.a.units[0];
    rifles.guns.push({ ...rifles.guns[0], name: 'Pistol', range: 12, attacks: 3 });
    const pistol = rifles.guns.length - 1;
    const shooter = bodyOf(d.w, 'a', 0)!;
    shooter.out = undefined;
    const run = new TurnRunner(d.w, 'a', { u: 0, aims: [[0, 450, 80], [pistol, 1350, 40]] });
    while (run.phase !== 'fly' && !run.done) run.step();
    const byGun = (name: string) => run.shots.filter((x) => x.gun.name === name);
    expect(byGun('Rifle').length).toBe(volley(d.w, shooter, rifles.guns[0]).n);
    expect(byGun('Pistol').length).toBe(3);
    expect(byGun('Rifle').every((x) => x.vx > 0)).toBe(true);
    expect(byGun('Pistol').every((x) => x.vx < 0)).toBe(true);
    expect(Math.min(...byGun('Pistol').map((x) => x.wait))).toBeGreaterThan(Math.max(...byGun('Rifle').map((x) => x.wait)));
  });

  it('a unit strikes and fires at the same enemy, which is thrown back only after', () => {
    const w = replay(match());
    for (let y = 40; y < 200; y++) for (let x = 500; x < 1100; x++) w.ground.solid[y * w.ground.w + x] = y >= 160 && y < 170 ? 1 : 0;
    const me = bodyOf(w, 'a', 0)!;
    const foe = bodyOf(w, 'b', 2)!;
    for (const o of w.bodies) if (o !== me && o !== foe) o.out = 'lost';
    Object.assign(me, { x: 700, y: 160 - me.r - 1 });
    Object.assign(foe, { x: 700 + me.r + foe.r + 4, y: 160 - foe.r - 1 });
    const u = w.armies.a.units[0];
    const blow = woundsOf(u, w.armies.b.units[2], u.guns[1], 10);
    const x0 = foe.x;
    const run = new TurnRunner(w, 'a', { u: 0, aims: [[0, 0, 100]] });
    while (run.phase !== 'fly' && !run.done) run.step();
    // The blow, and at most the first shot.
    expect(foe.max - foe.hp).toBeGreaterThanOrEqual(blow - 1e-9);
    expect(foe.x).toBe(x0);
    run.finish();
    // Point-blank shots land too, and then it flies.
    expect(foe.max - foe.hp).toBeGreaterThan(blow * 1.5);
    expect(foe.x).toBeGreaterThan(x0 + 5);
  });

  it('a flier goes where it is sent, over the ground', () => {
    const m = match();
    const w = replay(m);
    const b = bodyOf(w, 'a', 3)!;
    const to: [number, number] = [Math.round(b.x + 120), Math.round(b.y - 120)];
    new TurnRunner(w, 'a', { u: 3, fly: to, aims: [] }).finish();
    expect(b.x).toBeGreaterThan(to[0] - 130);
    expect(b.out).toBeUndefined();
  });

  it('anything in the water is lost', () => {
    const w = replay(match());
    const b = bodyOf(w, 'b', 0)!;
    b.y = SKIRMISH.water + 20;
    b.air = true;
    new TurnRunner(w, 'a', { u: 0, aims: [[0, 450, 10]] }).finish();
    expect(b.out).toBe('drowned');
  });
});

describe('skirmish ground', () => {
  it('new matches get the varied fields; a match begun on the first generator replays on it', () => {
    const m = newMatch(armyOf(newForce('A'), [rifles], 'a@x', 'A', '#fff'), 7);
    expect(m.ground).toBe(2);
    const old = match(7);
    expect(old.ground).toBeUndefined();
    const same = (p: Uint8Array, q: Uint8Array) => p.length === q.length && p.every((v, i) => v === q[i]);
    expect(same(replay(old).ground.solid, makeGround(7).solid)).toBe(true);
    expect(same(makeGround(7).solid, makeGround(7, 2).solid)).toBe(false);
    expect(same(replay(match(7, 2)).ground.solid, makeGround(7, 2).solid)).toBe(true);
  });

  it('every kind of field turns up, mirrored so neither side starts on better ground, with room for both armies', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      seen.add(fieldKind(seed));
      const g = makeGround(seed, 2);
      let odd = 0;
      for (let y = 0; y < g.h; y += 3) for (let x = 0; x < g.w; x += 5) if (g.solid[y * g.w + x] !== g.solid[y * g.w + (g.w - 1 - x)]) odd++;
      expect(odd).toBe(0);
      const w = replay(match(seed, 2));
      for (const b of w.bodies) {
        expect(b.y).toBeLessThan(SKIRMISH.water - 20);
        expect(solidAt(w.ground, b.x, b.y)).toBe(false);
      }
      // Both sides field every unit.
      const a = w.bodies.filter((b) => b.side === 'a').map((b) => b.y);
      const bb = w.bodies.filter((b) => b.side === 'b').map((b) => b.y);
      expect(a.length).toBe(bb.length);
    }
    expect([...seen].sort()).toEqual([...FIELDS].sort());
  }, 60_000);

  it('bot games on the varied fields replay the same and finish', () => {
    for (const seed of [3, 11, 29]) {
      const m = match(seed, 2);
      const w = replay(m);
      while (!outcome(w) && m.turns.length < 200) {
        const t = botTurn(w, moverIn(w));
        m.turns.push(t);
        playTurn(w, t);
      }
      expect(outcome(w)).toBeTruthy();
      expect(print(replay(JSON.parse(JSON.stringify(m)) as Match))).toBe(print(w));
    }
  }, 60_000);
});

describe('skirmish reach', () => {
  it('a weapon is out of reach only when no aim of it can land near an enemy', () => {
    let far = 0;
    let near = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const w = replay(match(seed, 2));
      for (const b of w.bodies.filter((o) => o.side === 'a')) {
        const u = w.armies.a.units[b.i];
        for (const gn of u.guns) {
          if (gn.melee) continue;
          const out = outOfReach(w, b, gn);
          if (!out) { near++; continue; }
          far++;
          // No aim, in any wind, comes near an enemy.
          for (const wind of [-SKIRMISH.wind, 0, SKIRMISH.wind]) {
            w.wind = wind;
            for (let ang = 0; ang <= 1800; ang += 25) for (let pow = 10; pow <= 100; pow += 10) {
              const t = trace(w, b, gn, ang, pow);
              for (const f of w.bodies) {
                if (f.out || f.side === 'a') continue;
                expect(Math.hypot(f.x - t.x, f.y - t.y)).toBeGreaterThan(blastRadius(gn) + f.r);
              }
            }
          }
        }
      }
    }
    // Both happen on these fields.
    expect(far).toBeGreaterThan(0);
    expect(near).toBeGreaterThan(0);
  }, 60_000);

  it('a short gun across the field is out of reach; up close it is not', () => {
    const w = replay(match());
    const b = bodyOf(w, 'a', 3)!;
    const spit = w.armies.a.units[3].guns[0];
    for (const f of w.bodies) if (f.side === 'b') f.x = b.x + SKIRMISH.w * 0.6;
    expect(outOfReach(w, b, spit)).toBe(true);
    const f = bodyOf(w, 'b', 0)!;
    f.x = b.x + 80;
    f.y = b.y;
    expect(outOfReach(w, b, spit)).toBe(false);
  });
});

const ambushers = unit({ id: 'am', name: 'Stalkers', size: 3, rules: ['Ambush'], weapons: [gun('Blades', 0, 2, [], 3)] });
const scouts = unit({ id: 'sc', name: 'Rangers', size: 3, rules: ['Scout'], weapons: [gun('Carbine', 18, 1, [], 3)] });
const gunline = unit({ id: 'gl', name: 'Battery', size: 1, tough: 3, rules: ['Immobile'], weapons: [gun('Cannon', 36, 2, ['Blast(3)'])] });

describe('skirmish deployment', () => {
  it('reads Ambush, Scout and Immobile from the unit', () => {
    expect(skUnit(ambushers).ambush).toBe(true);
    expect(skUnit(scouts).scout).toBe(true);
    expect(skUnit(gunline).immobile).toBe(true);
    expect(skUnit(rifles).ambush).toBeUndefined();
  });

  it('nobody starts in the rock', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const m = fresh(seed);
      for (const st of setupSteps(m)) { void st; m.deploy!.push([]); }
      const w = replay(m);
      for (const b of w.bodies) {
        expect(b.out).toBeUndefined();
        expect(inRock(w, b)).toBe(false);
      }
    }
  });

  it('the side going second deploys first, then the other; then each places Ambushers and moves Scouts', () => {
    const m = fresh(5, [rifles, ambushers], [rifles, scouts]);
    const second = m.first === 'a' ? 'b' : 'a';
    const steps = setupSteps(m);
    expect(steps.map((x) => x.kind)).toEqual(['deploy', 'deploy', 'late', 'late']);
    expect(steps[0].side).toBe(second);
    expect(steps[1].side).toBe(m.first);
    expect(steps[2].side).toBe(second);
    expect(toMove(m)).toBe(second);
    // Before deploying, a side's units aren't on the field; ambushers wait for the late step.
    let w = replay(m);
    expect(w.bodies.every((b) => b.out === 'reserve')).toBe(true);
    m.deploy!.push([], []);
    w = replay(m);
    expect(bodyOf(w, 'a', 1)!.out).toBe('reserve');
    expect(bodyOf(w, 'a', 0)!.out).toBeUndefined();
    m.deploy!.push([], []);
    expect(pendingSetup(m)).toBeUndefined();
    expect(toMove(m)).toBe(m.first);
    expect(bodyOf(replay(m), 'a', 1)!.out).toBeUndefined();
    // A side with no Ambushers or Scouts skips the late step.
    expect(setupSteps(fresh(5, [rifles], [rifles])).length).toBe(2);
  });

  it('most units deploy in their own zone; Ambushers and Immobile units anywhere outside the enemy zone, clear of enemies', () => {
    const m = fresh(9, [rifles, ambushers, gunline], [rifles, scouts]);
    const st = (side: 'a' | 'b', kind: 'deploy' | 'late') => ({ side, kind });
    // Get both sides on the field.
    const order = setupSteps(m);
    const w = replay(m);
    applySetup(w, order[0], []);
    applySetup(w, order[1], []);
    const top = (x: number) => surfaceY(w.ground, x) - 40;
    const [, a1] = zoneOf('a');
    const [b0] = zoneOf('b');
    const mid = Math.round((a1 + b0) / 2);
    // A regular unit: in its zone, not out of it.
    expect(typeof placeAt(w, st('a', 'deploy'), 0, 200, top(200))).toBe('object');
    expect(placeAt(w, st('a', 'deploy'), 0, mid, top(mid))).toMatch(/zone/);
    // Immobile: anywhere outside the enemy zone, but not in it.
    expect(placeAt(w, st('a', 'deploy'), 2, b0 + 60, top(b0 + 60))).toMatch(/enemy/);
    const gl = placeAt(w, st('a', 'deploy'), 2, mid, top(mid));
    if (typeof gl === 'string') expect(gl).toMatch(/from every enemy|stand/);
    // An Ambusher: not near an enemy.
    const foe = w.bodies.find((b) => b.side === 'b' && !b.out)!;
    for (const o of w.bodies) if (o.side === 'b' && o !== foe) o.out = 'lost';
    foe.x = mid;
    foe.y = standSpotY(w, mid, foe.r);
    expect(placeAt(w, st('a', 'late'), 1, mid + 60, top(mid + 60))).toMatch(/from every enemy/);
    const far = Math.round(mid - (DEPLOY.gap + 3) * SKIRMISH.inch);
    const ok = placeAt(w, st('a', 'late'), 1, far, top(far));
    if (typeof ok === 'string') expect(ok).toMatch(/stand|already/);
    else expect(Math.abs(ok.x - foe.x)).toBeGreaterThan(DEPLOY.gap * SKIRMISH.inch);
    // A regular unit has nothing to do in the late step.
    expect(placeAt(w, st('a', 'late'), 0, 200, top(200))).toMatch(/isn't placed/);
  });

  it('a Scout moves a short way before the game, no further', () => {
    const m = fresh(13, [rifles], [rifles, scouts]);
    const steps = setupSteps(m);
    const w = replay(m);
    applySetup(w, steps[0], []);
    applySetup(w, steps[1], []);
    const late = steps[2];
    expect(late).toEqual({ side: 'b', kind: 'late' });
    const b = bodyOf(w, 'b', 1)!;
    const near = Math.round(b.x - 5 * SKIRMISH.inch);
    const farX = Math.round(b.x - (DEPLOY.scout + 4) * SKIRMISH.inch);
    expect(placeAt(w, late, 1, farX, surfaceY(w.ground, farX) - 40)).toMatch(/Within/);
    const r = applySetup(w, late, [[1, near, surfaceY(w.ground, near) - 40]]);
    if (typeof r[0] !== 'string') expect(b.x).toBeCloseTo(near, 5);
  });

  it('an Immobile unit fires but never moves', () => {
    const m = fresh(3, [gunline, rifles], [rifles]);
    for (const st of setupSteps(m)) { void st; m.deploy!.push([]); }
    const w = replay(m);
    const side = 'a';
    // Reaching right across the field, so it has something to shoot at.
    w.armies.a.units[0].guns[0].range = 90;
    expect(turnProblem(w, side, { u: 0, to: 300, aims: [] })).toMatch(/can't move/);
    expect(turnProblem(w, side, { u: 0, leap: [450, 80], aims: [] })).toMatch(/can't move/);
    expect(turnProblem(w, side, { u: 0, aims: [[0, 450, 60]] })).toBeUndefined();
    // The bot never tries to move it.
    const b = bodyOf(w, 'a', 0)!;
    w.rounds.mover = 'a';
    const t = botTurn(w, 'a');
    if (t.u === 0) expect(t.to === undefined && t.leap === undefined && t.fly === undefined).toBe(true);
    void b;
  });

  it('bot games with deployment and rounds replay the same and finish, and the cloud counts each step', async () => {
    for (const seed of [2, 17]) {
      const m = fresh(seed, [rifles, ambushers, gunline, scouts], [rifles, mortar, brutes, flyer]);
      const w = botGame(m);
      expect(outcome(w)).toBeTruthy();
      expect(print(replay(JSON.parse(JSON.stringify(m)) as Match))).toBe(print(w));
    }
    const { acceptDoc, challengeDoc, setupDoc, turnDoc } = await import('./cloud');
    const m = fresh(21);
    const b = m.b!;
    delete m.b;
    let d = acceptDoc(challengeDoc('x', m, 'b@x', 'Bo'), b);
    const mm = { ...m, b };
    const second = mm.first === 'a' ? 'b' : 'a';
    expect(d.next).toBe(second === 'a' ? 'a@x' : 'b@x');
    expect(() => turnDoc(d, { u: 0, aims: [] })).toThrow(/Deployment/);
    d = setupDoc(d, []);
    expect(d.turns).toBe(1);
    expect(d.next).toBe(mm.first === 'a' ? 'a@x' : 'b@x');
    d = setupDoc(d, []);
    expect(() => setupDoc(d, [])).toThrow(/over/);
    d = turnDoc(d, { u: 0, aims: [] });
    expect(d.turns).toBe(3);
  }, 60_000);
});

describe('skirmish rounds', () => {
  it('an Immobile unit with nothing in reach sits the round out, and no turn is spent on it', () => {
    const short = unit({ id: 'tr', name: 'Turret', size: 1, tough: 3, rules: ['Immobile'], weapons: [gun('Flamer', 6, 2)] });
    const m = fresh(31, [short, rifles], [rifles, mortar]);
    m.deploy!.push([], []);
    const w = replay(m);
    const b = bodyOf(w, 'a', 0)!;
    expect(sitsOut(w, b)).toBe(true);
    expect(restProblem(w, 'a', 0)).toMatch(/sits the round out/);
    expect(turnProblem(w, 'a', { u: 0, aims: [] })).toMatch(/sits the round out/);
    for (let k = 0; k < 3; k++) {
      const s = moverIn(w);
      playTurn(w, { u: w.bodies.find((x) => x.side === s && !restProblem(w, s, x.i))!.i, aims: [] });
    }
    // One unit of a's and two of b's have acted: that was the round.
    expect(w.rounds.n).toBe(1);
    // With an enemy in its reach it may act again, and so it may if no one else on the field could do anything.
    const foe = bodyOf(w, 'b', 0)!;
    foe.x = b.x + 60;
    foe.y = b.y;
    expect(sitsOut(w, b)).toBe(false);
    foe.x = b.x + 900;
    for (const o of w.bodies) if (o !== b && o !== foe) o.out = 'slain';
    w.armies.b.units[0].immobile = true;
    w.armies.b.units[0].guns[0].range = 6;
    expect(sitsOut(w, b)).toBe(false);
  });

  it('a side with nothing but useless Immobile units never holds up the start: the other side leads', async () => {
    const { acceptDoc, challengeDoc, setupDoc, turnDoc } = await import('./cloud');
    const short = unit({ id: 'tr', name: 'Turret', size: 1, tough: 3, rules: ['Immobile'], weapons: [gun('Flamer', 6, 2)] });
    // Whichever side is due to go first, it has only turrets.
    for (const first of ['a', 'b'] as const) {
      const m: Match = { ...fresh(31, first === 'a' ? [short, short] : [rifles], first === 'a' ? [rifles] : [short, short]), first };
      m.deploy!.push([], []);
      const w = replay(m);
      expect(w.rounds.mover).toBe(other(first));
      expect(w.rounds.lead).toBe(other(first));
      expect(canAct(w, moverIn(w))).toBe(true);
      expect(toMove(m)).toBe(other(first));
      expect(outcome(botGame({ ...m, deploy: [[], []], turns: [] }))).toBeTruthy();
      // Sent over the cloud, the move waits on the player who can make it.
      const { b, ...open } = m;
      let d = acceptDoc(challengeDoc('x', { ...open, deploy: [] }, 'b@x', 'Bo'), b!);
      d = setupDoc(setupDoc(d, []), []);
      expect(d.next).toBe(`${other(first)}@x`);
      expect(turnDoc(d, { u: 0, aims: [] }).turns).toBe(3);
    }
    // With an enemy in reach, or when no one at all can do anything, the first player keeps the first turn.
    const far = unit({ id: 'ta', name: 'Tower', size: 1, tough: 3, rules: ['Immobile'], weapons: [gun('Cannon', 120, 2)] });
    for (const [a, b] of [[[far], [rifles]], [[short], [short]]]) {
      const m: Match = { ...fresh(31, a, b), first: 'a' };
      m.deploy!.push([], []);
      expect(moverIn(replay(m))).toBe('a');
    }
  }, 60_000);

  it('a passed turn raises the water like a played one, so passing for ever still ends the game', () => {
    const m = fresh(31, [rifles, mortar], [rifles, mortar]);
    m.deploy!.push([], []);
    const played = replay(m);
    const passed = replay(m);
    played.rounds.n = passed.rounds.n = SKIRMISH.sudden.round - 1;
    playTurn(played, { u: 0, aims: [] });
    playTurn(passed, null as never);
    expect(played.water).toBe(SKIRMISH.water - SKIRMISH.sudden.rise);
    expect(passed.water).toBe(played.water);
    expect(passed.notes[0]).toBe('Turn passed.');
    expect(passed.notes).toContain('The water rises.');
    const w = replay({ ...m, turns: Array.from({ length: 200 }, () => null as never) });
    expect(outcome(w)).toBeTruthy();
    expect(w.turn).toBeLessThan(100);
  });

  it('the water rises by rounds, and whoever it takes is never the one left to move', () => {
    const m = fresh(31, [rifles, mortar], [rifles, mortar]);
    m.deploy!.push([], []);
    const w = replay(m);
    expect(roundsToFlood(w)).toBe(SKIRMISH.sudden.round - 1);
    playTurn(w, { u: 0, aims: [] });
    expect(w.water).toBe(SKIRMISH.water);
    w.rounds.n = SKIRMISH.sudden.round - 1;
    expect(roundsToFlood(w)).toBe(0);
    // The side to come has one unit fresh, about to go under: the other side goes on instead of the game standing still.
    const side = moverIn(w);
    const o = other(side);
    w.rounds.done = { a: [], b: [] };
    w.rounds.done[o] = [1];
    const low = bodyOf(w, o, 0)!;
    low.y = w.water + low.r * 0.5 - 2;
    for (let y = 0; y < w.ground.h; y++) for (let x = Math.round(low.x) - 20; x < low.x + 20; x++) w.ground.solid[y * w.ground.w + x] = y > low.y + low.r ? 1 : 0;
    playTurn(w, { u: 0, aims: [] });
    expect(w.water).toBe(SKIRMISH.water - SKIRMISH.sudden.rise);
    expect(low.out).toBe('drowned');
    const s = moverIn(w);
    expect(w.bodies.some((x) => x.side === s && !x.out && !restProblem(w, s, x.i))).toBe(true);
  });

  it('every unit acts once a round; a side that runs out waits, and leads the next round', () => {
    const m = fresh(31, [rifles, mortar, brutes], [rifles]);
    for (const st of setupSteps(m)) { void st; m.deploy!.push([]); }
    const w = replay(m);
    const r = w.rounds;
    const order: string[] = [];
    // Each turn, the side up uses its first unit that may still act, and does nothing else.
    const go = () => {
      const s = moverIn(w);
      const u = w.bodies.find((b) => b.side === s && !b.out && !restProblem(w, s, b.i))!;
      order.push(s);
      const t = { u: u.i, aims: [] };
      m.turns.push(t);
      playTurn(w, t);
    };
    for (let k = 0; k < 4; k++) go();
    // Round one: four turns, a's three units and b's one; b ran out after its one turn and waited.
    expect(order.filter((x) => x === 'a').length).toBe(3);
    expect(order.filter((x) => x === 'b').length).toBe(1);
    expect(r.n).toBe(1);
    // b ran out first, so b leads round two.
    expect(r.lead).toBe('b');
    expect(moverIn(w)).toBe('b');
    expect(r.done.a).toEqual([]);
    // A unit that has acted can't act again this round.
    go();
    expect(restProblem(w, 'b', 0)).toMatch(/this round/);
    expect(moverIn(w)).toBe('a');
    expect(print(replay(m))).toBe(print(w));
  });
});

/** The y a body of radius r would stand at in column x (top surface). */
function standSpotY(w: World, x: number, r: number) {
  return surfaceY(w.ground, x) - r - 1;
}

describe('skirmish turns', () => {
  it('turns alternate, and a turn is checked before it is played', () => {
    const m = match();
    const w = newWorld(m.seed, m.a, m.b!, 1, false, m.first);
    const side = m.first;
    playTurn(w, { u: 0, aims: [[0, 450, 5]] });
    expect(moverIn(w)).toBe(other(side));
    expect(restProblem(w, side, 0)).toMatch(/this round/);
    expect(turnProblem(w, side, { u: 1, aims: [[9, 0, 50]] })).toMatch(/weapon/);
    const w2 = replay(m);
    // A melee weapon isn't aimed, and one weapon is aimed once.
    expect(turnProblem(w2, side, { u: 0, aims: [[1, 0, 50]] })).toMatch(/weapon/);
    expect(turnProblem(w2, side, { u: 0, aims: [[0, 0, 50], [0, 900, 50]] })).toMatch(/weapon/);
    expect(turnProblem(w2, side, { u: 0, aims: [[0, 0.5, 50]] })).toMatch(/aim/);
    expect(turnProblem(w2, side, { u: 0, aims: [], leap: [450, 101] })).toMatch(/move/);
  });

  it('a turn or deployment of the wrong shape passes: it never throws, and never gains anything', () => {
    const m = match(77);
    const bad: unknown[] = [null, 7, 'x', [], {}, { u: 0 }, { u: -1, aims: [] }, { u: 99, aims: [] }, { u: '0', aims: [] }, { u: 0, aims: 'no' },
      { u: 0, aims: [null] }, { u: 0, aims: [[0, 450]] }, { u: 0, aims: [[0, 450, 1e9]] }, { u: 0, aims: [[0, null, 50]] }, { u: 0, aims: [], to: NaN },
      { u: 0, aims: [], to: 1e12 }, { u: 0, aims: [], leap: [450] }, { u: 0, aims: [], leap: 'x' }, { u: 0, aims: [], fly: [1, 2, 3] }, { u: 0, aims: [], fly: {} },
      { u: 0, aims: [], extra: 1 },
      // One move a turn: a leap and a walk would carry it twice as far.
      { u: 0, aims: [], leap: [450, 100], to: 900 }, { u: 0, aims: [], leap: [450, 100], fly: [800, 100] }, { u: 0, aims: [], to: 900, fly: [800, 100] }];
    for (const t of bad) {
      const w = replay(m);
      const side = moverIn(w);
      const was = w.bodies.map((b) => [b.x, b.y, b.hp]);
      expect(turnProblem(w, side, t as TurnInput), JSON.stringify(t)).toBeTruthy();
      expect(nextTurn(w, t as TurnInput)).toBeNull();
      playTurn(w, t as TurnInput);
      expect(w.bodies.map((b) => [b.x, b.y, b.hp])).toEqual(was);
      // It costs the turn, and a unit's go.
      expect(w.rounds.done[side].length).toBe(1);
      expect(moverIn(w)).toBe(other(side));
      expect(print(replay({ ...m, turns: [t as TurnInput] }))).toBe(print(w));
    }
    const f = fresh(9);
    const plain = print(replay({ ...f, deploy: [[], []] }));
    for (const list of [null, 'x', [[0, 1]], [[99, 1, 1]], [[0, 'a', 2]], [[0, 0.5, 2]], Array.from({ length: 50 }, () => [0, 1, 1])]) {
      expect(print(replay({ ...f, deploy: [list as never, []] }))).toBe(plain);
    }
  });

  it('replaying the same turns gives the same field, turn after turn', () => {
    const m = match(1234);
    const w = replay(m);
    for (let k = 0; k < 16 && !outcome(w); k++) {
      const t = botTurn(w, moverIn(w));
      m.turns.push(t);
      playTurn(w, t);
    }
    expect(print(replay(m))).toBe(print(w));
    expect(print(replay(JSON.parse(JSON.stringify(m)) as Match))).toBe(print(w));
  }, 60_000);

  it('two bots finish a match, with sudden death to close it out', () => {
    for (const seed of [3, 99]) {
      const m = match(seed);
      const w = replay(m);
      let n = 0;
      while (!outcome(w) && n < 140) {
        const t = botTurn(w, moverIn(w));
        m.turns.push(t);
        playTurn(w, t);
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
    const after = turnDoc(live, { u: 0, aims: [[0, 450, 30]] });
    expect(after.turns).toBe(1);
    expect(after.next).toBe(m.first === 'a' ? 'b@x' : 'a@x');
    expect(() => turnDoc(after, { u: 0, aims: [[7, 450, 30]] })).toThrow(/weapon/);
    expect(resignDoc(after, 'a@x')).toMatchObject({ status: 'done', winner: 'b@x', turns: 1 });
  });

  it('a game made under other rules is refused, waits on no one, and can still be resigned', async () => {
    const { challengeDoc, matchOf, resignDoc, staleDuel, turnDoc } = await import('./cloud');
    const m = match(5);
    const d = { ...challengeDoc('g1', m, 'b@x', 'Bo'), status: 'active' as const, next: 'b@x' };
    expect(m.v).toBe(SKIRMISH_V);
    expect(matchOf(d)).not.toBeNull();
    expect(staleDuel(d)).toBe(false);
    for (const data of [JSON.stringify({ ...m, v: 2 }), JSON.stringify({ ...m, v: SKIRMISH_V + 1 }), JSON.stringify({ ...m, turns: 'x' }), JSON.stringify({ ...m, a: null }), 'null', '{']) {
      const old = { ...d, data };
      expect(matchOf(old)).toBeNull();
      expect(staleDuel(old)).toBe(true);
      expect(() => turnDoc(old, { u: 0, aims: [] })).toThrow(/can't be read/);
      expect(resignDoc(old, 'b@x')).toMatchObject({ status: 'done', winner: 'a@x', next: '' });
    }
    // A wave mode's game isn't this one's to judge.
    expect(staleDuel({ ...d, mode: 'bastion', data: '{}' })).toBe(false);
  });

  it("a challenge with moves in it, or that can't be read, is refused without throwing on the list", async () => {
    const { acceptDoc, challengeDoc, matchOf, staleDuel } = await import('./cloud');
    const { b, ...m } = fresh(5);
    const doc = (o: object) => challengeDoc('g1', { ...m, ...o } as Match, 'b@x', 'Bo');
    expect(acceptDoc(doc({}), b!).status).toBe('active');
    for (const o of [{ turns: [{ u: 0, aims: [] }] }, { deploy: [[]] }, { deploy: [[], []], turns: [null] }, { b }]) {
      expect(() => acceptDoc(doc(o), b!), JSON.stringify(Object.keys(o))).toThrow(/moves in it already/);
    }
    const u = m.a.units[0];
    const bad: object[] = [{ first: 'c' }, { first: undefined }, { seed: 'x' }, { seed: 1.5 }, { b: {} }, { a: { ...m.a, units: [] } }, { a: { ...m.a, color: 3 } },
      ...[null, 5, {}, { ...u, guns: [null] }, { ...u, guns: 'x' }, { ...u, size: 0 }, { ...u, tough: null }, { ...u, move: 'far' }, { ...u, face: undefined }]
        .map((x) => ({ a: { ...m.a, units: [x] } }))];
    for (const o of bad) {
      const d = doc(o);
      expect(matchOf(d), JSON.stringify(o).slice(0, 80)).toBeNull();
      expect(staleDuel(d)).toBe(true);
      expect(() => acceptDoc(d, b!)).toThrow(/can't be read/);
    }
  });

  it('lets only the waiting player claim a game, and only after a week without a move', async () => {
    const { acceptDoc, canClaim, challengeDoc, claimDoc } = await import('./cloud');
    const m = match(5);
    const b = m.b!;
    delete m.b;
    const d = acceptDoc(challengeDoc('g1', m, 'b@x', 'Bo', '2026-01-01T00:00:00.000Z'), b, '2026-01-01T00:00:00.000Z');
    const waiting = d.next === 'a@x' ? 'b@x' : 'a@x';
    const early = '2026-01-07T23:00:00.000Z';
    const late = '2026-01-08T00:00:00.000Z';
    expect(canClaim(d, waiting, Date.parse(early))).toBe(false);
    expect(canClaim(d, d.next, Date.parse(late))).toBe(false);
    expect(canClaim(d, 'c@x', Date.parse(late))).toBe(false);
    expect(() => claimDoc(d, waiting, 'win', early)).toThrow(/7 days/);
    expect(claimDoc(d, waiting, 'win', late)).toMatchObject({ status: 'done', next: '', winner: waiting, turns: d.turns });
    expect(claimDoc(d, waiting, 'draw', late).winner).toBe('draw');
  });
});

describe('what a game leaves out', () => {
  const trait = (name: string) => ({ id: name, name, unique: false });
  it('names the traits that change nothing and keeps the ones that do', () => {
    const u = unit({ upgrades: [trait('Resilient'), trait('Rallying Cry')], weapons: [gun('Rifle', 24, 1)] });
    expect(unusedInGames(u, newForce('Alpha'), false)).toEqual(['Rallying Cry']);
    expect(unusedInGames(u, undefined, true)).toEqual(['Rallying Cry']);
  });
});
