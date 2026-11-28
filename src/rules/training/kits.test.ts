import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ARCHETYPE } from '../archetype/data';
import { control, wearControl } from '../archetype/control';
import { TRAINING } from '../downtimeData';
import { blankRun, testEnemy, testUnit } from './testRun';
import type { Enemy, TowerGun, TrainingRun, UnitTower } from './types';

// Class kits (kits.ts) and the shared control meter. Scripted dice: each rand() takes the next roll queued (0.99 once
// they run out: a miss, a failed save, no chance).
const rolls: number[] = [];
vi.mock('./rng', async (orig) => ({ ...(await orig<typeof import('./rng')>()), rand: () => rolls.shift() ?? 0.99 }));
vi.mock('./economy', async (orig) => ({ ...(await orig<typeof import('./economy')>()), payKill: vi.fn() }));
vi.mock('./cards', async (orig) => ({ ...(await orig<typeof import('./cards')>()), offerCards: vi.fn() }));

const { afflict, fire, holdTime, kits, rateOf, targetFor } = await import('./combat');
const { hurt } = await import('./harm');
const { speedOf } = await import('./waves');

const K = TRAINING.kits;
const blade = (o: Partial<TowerGun> = {}): TowerGun => ({
  name: 'Blade', melee: true, range: 0, attacks: 1, ap: 0, hitMod: 0, blast: 0, deadly: 0, rending: false, reliable: false, bane: false,
  cd: 0, pending: 0, gap: 0, next: 0, ...o,
});
/** A hit that wounds: to hit, then a failed save. */
const HIT = [0.3, 0.99];

let run: TrainingRun;
beforeEach(() => {
  rolls.length = 0;
  run = blankRun();
  run.phase = 'wave';
});
const place = (t: UnitTower, ...es: Enemy[]) => { run.pieces = [t]; run.enemies = es; return t; };

describe('control meter', () => {
  it('lets control land until full, then the enemy shrugs it off for a while', () => {
    const e: { ctl?: number; immune?: number } = {};
    expect(control(e, 2, false)).toBe(2);
    expect(control(e, 3, false)).toBeCloseTo(ARCHETYPE.control.full - 2);
    expect(e.immune).toBe(ARCHETYPE.control.immune);
    expect(control(e, 1, false)).toBe(0);
    wearControl(e, ARCHETYPE.control.immune);
    expect(control(e, 1, false)).toBe(1);
  });
  it('fills twice as fast on a boss, so a boss is never pinned', () => {
    const boss = testEnemy({ kind: 'brute', final: true });
    for (let i = 0; i < 10; i++) afflict(run, testUnit(), boss, 'stun');
    expect(boss.immune).toBeGreaterThan(0);
    expect(boss.status.stun).toBeLessThanOrEqual(TRAINING.status.stun);
  });
});

describe('class signatures', () => {
  it('Hunter: aims at the toughest in reach and adds AP on elites', () => {
    const t = place(testUnit({ role: 'hunter' }), testEnemy({ hp: 10 }), testEnemy({ hp: 90, leg: 3 }));
    expect(targetFor(run, t, t.guns[0])!.hp).toBe(90);
  });
  it('Artillery: never aims closer than its least reach, and splashes walkers round its target', () => {
    const t = place(testUnit({ role: 'artillery' }), testEnemy({ x: 20.5, y: 30.5 }));
    expect(targetFor(run, t, t.guns[0])).toBeUndefined();
    const a = testEnemy({ x: 25, y: 30 });
    const b = testEnemy({ x: 25.5, y: 30 });
    run.enemies = [a, b];
    rolls.push(...HIT, 0.1);
    fire(run, t, t.guns[0], false, a);
    expect(a.hp).toBeLessThan(100);
    expect(b.hp).toBe(100);
    rolls.push(...HIT, 0.99);
    fire(run, t, t.guns[0], false, a);
    expect(b.hp).toBeLessThan(100);
  });
  it('Gunline: each hit in a row on one enemy does more, capped', () => {
    const t = place(testUnit({ role: 'gunline' }), testEnemy({ hp: 1000, maxHp: 1000 }));
    const e = run.enemies[0];
    const hits: number[] = [];
    for (let i = 0; i < 9; i++) { const was = e.hp; rolls.push(...HIT); fire(run, t, t.guns[0]); hits.push(was - e.hp); }
    expect(hits[1]).toBeCloseTo(hits[0] * (1 + K.gunline.focus.per));
    expect(hits[8]).toBeCloseTo(hits[0] * (1 + K.gunline.focus.max));
  });
  it('Charger: a free blow on each enemy as it comes into reach, once', () => {
    place(testUnit({ role: 'charger', guns: [blade()] }), testEnemy({ x: 21, y: 30.5 }));
    rolls.push(...HIT);
    kits(run, 0.1);
    const after = run.enemies[0].hp;
    expect(after).toBeLessThan(100);
    rolls.push(...HIT);
    kits(run, 0.1);
    expect(run.enemies[0].hp).toBe(after);
  });
  it('Ambusher: after a wait with nothing to hit, its next attack can’t miss and does more', () => {
    const t = place(testUnit({ role: 'ambusher' }));
    kits(run, K.ambusher.wait.idle + 0.1);
    const e = testEnemy();
    run.enemies = [e];
    rolls.push(0.99, 0.99); // a miss by the dice, and no save made
    fire(run, t, t.guns[0]);
    expect(e.hp).toBeLessThan(100);
    const one = 100 - e.hp;
    rolls.push(...HIT);
    fire(run, t, t.guns[0]);
    expect(100 - one - e.hp).toBeCloseTo(one / K.ambusher.wait.mul);
  });
  it('Phantom: a 5+ to hit ignores the save', () => {
    const t = place(testUnit({ role: 'phantom' }), testEnemy());
    rolls.push(0.1, 0.0); // a 6 to hit; a save that would be made is never rolled
    fire(run, t, t.guns[0]);
    expect(run.enemies[0].hp).toBeLessThan(100);
  });
  it('Reaver: kills stack Bloodlust, which speeds it up and wears off', () => {
    const t = place(testUnit({ role: 'reaver' }));
    const base = rateOf(run, t);
    for (let i = 0; i < 3; i++) hurt(run, t, testEnemy({ hp: 1 }), 5, 'shot');
    expect(rateOf(run, t)).toBeCloseTo(base * (1 + 3 * K.reaver.bloodlust.rate) / 1, 5);
    kits(run, K.reaver.bloodlust.secs + 0.1);
    expect(rateOf(run, t)).toBeCloseTo(base);
  });
  it('Bulwark: its holds last longer', () => {
    const plain = place(testUnit({ role: 'charger', tough: 3 }));
    const wall = testUnit({ role: 'bulwark', tough: 3 });
    const e = testEnemy();
    expect(holdTime(run, wall, e)).toBeCloseTo(holdTime(run, plain, e) * (1 + K.bulwark.holdFast.hold));
  });
  it('Fortress: its shots slow; its guns reach further from the craft', () => {
    const t = place(testUnit({ role: 'fortress' }), testEnemy());
    rolls.push(...HIT);
    fire(run, t, t.guns[0]);
    expect(run.enemies[0].status.slow).toBeCloseTo(K.fortress.suppression.slow);
  });
  it('Mystic: a wound chains to others close by, at falling shares', () => {
    const a = testEnemy({ x: 22, y: 30 });
    const b = testEnemy({ x: 23, y: 30 });
    const c = testEnemy({ x: 24, y: 30 });
    const t = place(testUnit({ role: 'mystic' }), a, b, c);
    rolls.push(...HIT, 0.99, 0.99);
    fire(run, t, t.guns[0], false, a);
    expect(b.hp).toBeCloseTo(100 - (100 - a.hp) * K.mystic.chain.shares[0], 5);
    expect(c.hp).toBeCloseTo(100 - (100 - a.hp) * K.mystic.chain.shares[1], 5);
  });
  it('Skirmisher: each shot also hits one more near its target', () => {
    const a = testEnemy({ x: 22, y: 30 });
    const b = testEnemy({ x: 23, y: 30 });
    const t = place(testUnit({ role: 'skirmisher' }), a, b);
    rolls.push(...HIT, 0.99);
    fire(run, t, t.guns[0], false, a);
    expect(b.hp).toBeCloseTo(100 - (100 - a.hp) * K.skirmisher.split.share, 5);
  });
});

describe('specs', () => {
  it('Executioner kills a wounded non-boss outright, never a boss', () => {
    const t = place(testUnit({ role: 'ambusher', spec: 'deepStrike' }), testEnemy({ hp: 20 }));
    rolls.push(...HIT);
    fire(run, t, t.guns[0]);
    expect(run.enemies[0].hp).toBeLessThanOrEqual(0);
    const boss = testEnemy({ kind: 'brute', final: true, hp: 20 });
    run.enemies = [boss];
    rolls.push(...HIT);
    fire(run, t, t.guns[0]);
    expect(boss.hp).toBeGreaterThan(0);
  });
  it('Stasis Field slows what walks in it', () => {
    const t = place(testUnit({ role: 'support', spec: 'warBanner' }));
    const e = testEnemy();
    const near = speedOf(run, e);
    run.pieces = [];
    expect(near).toBeCloseTo(speedOf(run, e) * (1 - K.support.stasis.slow));
    void t;
  });
  it('Overkill passes damage past a kill to the nearest enemy', () => {
    const t = place(testUnit({ role: 'reaver', spec: 'frenzy' }));
    const a = testEnemy({ hp: 2 });
    const b = testEnemy({ x: 22, y: 31.5 });
    run.enemies = [a, b];
    hurt(run, t, a, 10, 'melee');
    expect(b.hp).toBeCloseTo(92);
  });
  it('Miasma hurts everything round it, flyers too', () => {
    const e = testEnemy({ flies: true });
    place(testUnit({ role: 'mystic', spec: 'massSpell' }), e);
    kits(run, 1);
    expect(e.hp).toBeLessThan(100);
  });
});
