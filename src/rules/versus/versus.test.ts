import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../../model/factory';
import type { Unit, Weapon } from '../../model/types';
import { armyOf } from '../skirmish/army';
import { roleOfUnit } from '../archetype/filing';
import { FIGHT, addAgent, newFight, stepFight } from './fight';
import { matchOf } from '../skirmish/cloud';
import { BASTION, BASTION_RULES, SENDS, defCost, isSent, laneFight, sendIncome, trial, type BOrder, type BState } from './bastion';
import { vAcceptDoc, vChallengeDoc, vMatchOf, vOrderDoc, vStale } from './cloud';
import { leadOf, newVMatch, orderProblem, replayWith, toOrder, UNREADABLE, type VMatch, type VersusMode } from './game';
import { RULES, vOutcome, vReplay } from './modes';
import { MUSTER, MUSTER_RULES, castleOf, incomeOf, postCost, postIncome, type MOrder, type MState } from './muster';

const gun = (name: string, range: number, attacks: number, rules: string[] = [], count = 1): Weapon => ({ id: name, name, count, range, attacks, rules, traits: [] });
const unit = (o: Partial<Unit>): Unit => newUnit({ status: 'active', quality: 4, defense: 4, size: 5, tough: 1, points: 100, ...o });
const rifles = unit({ id: 'r', name: 'Rifles', size: 10, points: 120, weapons: [gun('Rifle', 24, 1, [], 10), gun('CCW', 0, 1, [], 10)] });
const mortar = unit({ id: 'm', name: 'Mortar', size: 1, tough: 3, points: 70, weapons: [gun('Mortar', 36, 1, ['Blast(3)', 'Indirect'])] });
const brutes = unit({ id: 'k', name: 'Brutes', size: 3, tough: 3, defense: 3, points: 150, rules: ['Fast'], weapons: [gun('Claws', 0, 3, ['AP(1)'], 3)] });
const hero = unit({ id: 'h', name: 'Captain', size: 1, tough: 3, quality: 3, defense: 3, points: 90, weapons: [gun('Pistol', 12, 1), gun('Sword', 0, 3, ['AP(1)'])] });
const battery = unit({ id: 'gl', name: 'Battery', size: 1, tough: 3, rules: ['Immobile'], points: 100, weapons: [gun('Cannon', 36, 2, ['Blast(3)'])] });
const stalkers = unit({ id: 'am', name: 'Stalkers', size: 3, rules: ['Ambush'], points: 80, weapons: [gun('Blades', 0, 2, [], 3)] });

function match<O>(mode: VersusMode, seed = 7): VMatch<O> {
  const m = newVMatch<O>(mode, armyOf(newForce('Alpha'), [rifles, mortar, brutes, hero, battery, stalkers], 'a@x', 'Ann', '#8fc7ff'), seed);
  m.b = armyOf(newForce('Beta'), [rifles, mortar, brutes, hero, battery, stalkers], 'b@x', 'Bo', '#ff8a6a');
  return m;
}

/** A whole match by the bots. */
function botGame(m: VMatch, cap = 80) {
  const R = RULES[m.mode];
  for (let k = 0; k < cap; k++) {
    const { s } = vReplay(m);
    if (R.outcome(s)) break;
    m.orders.push(R.bot(s, m, toOrder(m)));
  }
  return vReplay(m).s;
}

describe('wave modes: taking turns', () => {
  it('each round both players order, the one going first swapping every round', () => {
    const m = match('bastion');
    const f = m.first;
    const o = f === 'a' ? 'b' : 'a';
    expect(leadOf(m, 0)).toBe(f);
    expect(leadOf(m, 1)).toBe(o);
    expect(toOrder(m)).toBe(f);
    m.orders.push({});
    expect(toOrder(m)).toBe(o);
    m.orders.push({});
    expect(toOrder(m)).toBe(o);
    m.orders.push({});
    expect(toOrder(m)).toBe(f);
    expect(orderProblem(BASTION_RULES, m as VMatch<BOrder>, o, {})).toMatch(/not your turn/);
  });

  it("one player's orders wait, unused, until the other's are in", () => {
    const m = match<BOrder>('bastion');
    m.orders.push({ p: [[0, 3, 0]] });
    const s = replayWith(BASTION_RULES, m).s;
    expect(s.wave).toBe(0);
    expect(s.sides[m.first].defs).toEqual([]);
  });
});

describe('Bastion', () => {
  it('the bot can think its cards over a piece at a time, and then picks just as it would have at once', () => {
    const m = match<BOrder>('bastion', 11);
    while (replayWith(BASTION_RULES, m).s.wave < BASTION.cardsEvery) m.orders.push(BASTION_RULES.bot(replayWith(BASTION_RULES, m).s, m, toOrder(m)));
    const { s } = replayWith(BASTION_RULES, m);
    const side = toOrder(m);
    expect(s.sides[side].offer).toHaveLength(3);
    // The same game with every unit under another name: nothing of it is known yet.
    const renamed: VMatch<BOrder> = { ...m, a: { ...m.a, units: m.a.units.map((x) => ({ ...x, name: `${x.name} 2` })) }, b: { ...m.b!, units: m.b!.units.map((x) => ({ ...x, name: `${x.name} 2` })) } };
    let pieces = 0;
    while (BASTION_RULES.warm!(s, renamed, side)) pieces++;
    // Its units, and one for each card on offer.
    expect(pieces).toBe(m.a.units.length + 3);
    expect(BASTION_RULES.bot(s, renamed, side)).toEqual(BASTION_RULES.bot(s, m, side));
    expect(BASTION_RULES.warm!(s, renamed, side)).toBe(false);
  });

  it('defenders cost gold, need a free cell on the grid, and sends cost gold and raise income', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    expect(BASTION_RULES.problem(s, m, 'a', { p: [[0, 0, 0]] })).toBeUndefined();
    expect(BASTION_RULES.problem(s, m, 'a', { p: [[0, 9, 0]] })).toMatch(/grid/);
    expect(BASTION_RULES.problem(s, m, 'a', { p: [[0, 1, 1], [1, 1, 1]] })).toMatch(/already/);
    expect(BASTION_RULES.problem(s, m, 'a', { p: Array.from({ length: 8 }, (_, c) => [2, c, 0] as [number, number, number]) })).toMatch(/gold/);
    expect(BASTION_RULES.problem(s, m, 'a', { up: [[0, 0]] })).toMatch(/Nothing/);
    BASTION_RULES.apply(s, m, 'a', { p: [[0, 2, 0]], send: [0] });
    expect(s.sides.a.gold).toBe(BASTION.gold - defCost(m.a.units[0]) - SENDS[0].cost);
    expect(s.sides.a.bonus).toBe(sendIncome(0, 1));
    expect(s.sides.b.ordered).toEqual([0]);
  });

  it("sends come down the other player's lane in the next wave, not this one", () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    const creeps = (side: 'a' | 'b') => laneFight(s, m, side).agents.filter((x) => x.side !== side).length;
    const base = creeps('b');
    BASTION_RULES.apply(s, m, 'a', { send: [1] });
    BASTION_RULES.apply(s, m, 'b', {});
    expect(creeps('b')).toBe(base);
    BASTION_RULES.run(s, m).finish();
    expect(creeps('b') - creeps('a')).toBe(SENDS[1].n);
  });

  it('sent creeps go by the send\'s name and pay the defender half; none can be sent with the last orders', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    s.sides.b.incoming = [0];
    const lane = laneFight(s, m, 'b').agents.filter((x) => x.side === 'a');
    const sent = lane.filter(isSent);
    const own = lane.find((x) => !isSent(x))!;
    expect(sent.map((x) => x.u.name)).toEqual(Array(SENDS[0].n).fill(SENDS[0].name));
    expect(sent[0].bounty).toBe(Math.round(own.bounty! * BASTION.send.bounty));
    s.sides.a.gold = 9999;
    s.wave = BASTION.waves - 2;
    expect(BASTION_RULES.problem(s, m, 'a', { send: [0] })).toBeUndefined();
    s.wave = BASTION.waves - 1;
    expect(BASTION_RULES.problem(s, m, 'a', { send: [0] })).toMatch(/last wave/);
  });

  it('both lanes get the same wave in the same places', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    for (const w of [0, 3, 4, 11]) {
      s.wave = w;
      const lane = (side: 'a' | 'b') => laneFight(s, m, side).agents.map((x) => [x.u.name, x.x, x.wait, x.max]);
      expect(lane('a')).toEqual(lane('b'));
    }
  });

  it('a unit costs what it does in a lane: a better gun at the same points costs more, and a copy of the unit the same', () => {
    const [weak, strong] = armyOf(newForce('X'), [
      unit({ id: 'w1', name: 'Weak', points: 150, weapons: [gun('Rifle', 24, 1, [], 5)] }),
      unit({ id: 's1', name: 'Strong', points: 150, weapons: [gun('Rifle', 24, 3, ['AP(1)'], 5)] }),
    ], 'x@x', 'X', '#fff').units;
    expect(defCost(strong)).toBeGreaterThan(defCost(weak));
    expect(defCost(JSON.parse(JSON.stringify(strong)))).toBe(defCost(strong));
    expect(trial(strong, [], 0)).toEqual(trial(JSON.parse(JSON.stringify(strong)), [], 0));
    // However good, it can still be the first one bought.
    const [giant] = armyOf(newForce('X'), [unit({ id: 'g1', name: 'Giant', size: 1, tough: 24, points: 900, weapons: [gun('Cannons', 36, 12, ['AP(3)', 'Blast(3)'])] })], 'x@x', 'X', '#fff').units;
    expect(defCost(giant)).toBeLessThanOrEqual(BASTION.gold);
  });

  it('melee units with a side arm go in to fight; gunners stay on their post', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    s.sides.a.defs = [{ u: 3, c: 3, r: 4, lvl: 0, spent: 0 }, { u: 1, c: 5, r: 4, lvl: 0, spent: 0 }];
    const [captain, line] = laneFight(s, m, 'a').agents.filter((x) => x.side === 'a');
    expect(captain.brawler).toBe(true);
    expect(line.brawler).toBeFalsy();
  });

  it('a wall of Immobile units across the lane does not stop a wave: it still ends, with the wall broken through or shot clear', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    const wall = [unit({ id: 'wl', name: 'Wall', size: 1, tough: 12, defense: 2, rules: ['Immobile'], points: 100, weapons: [gun('Stub', 3, 1)] })];
    m.a = armyOf(newForce('Alpha'), wall, 'a@x', 'Ann', '#8fc7ff');
    s.wave = 9;
    s.sides.a.defs = Array.from({ length: BASTION.cols }, (_, c) => ({ u: 0, c, r: 5, lvl: 0, spent: 0 }));
    BASTION_RULES.apply(s, m, 'b', {});
    BASTION_RULES.run(s, m).finish();
    // Whatever stood stuck at the wall when time ran out counted as through.
    expect(s.last!.leaked.a).toBeGreaterThan(BASTION.stake.boss * 0.4);
  });

  it('selling and building again never pays', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    BASTION_RULES.apply(s, m, 'a', { p: [[1, 3, 3], [1, 4, 3]] });
    const left = s.sides.a.gold;
    const whole = s.sides.a.defs.reduce((n, d) => n + d.spent, 0);
    BASTION_RULES.apply(s, m, 'a', { sell: [[3, 3], [4, 3]] });
    expect(s.sides.a.gold - left).toBeLessThanOrEqual(whole * BASTION.refund);
    BASTION_RULES.apply(s, m, 'a', { p: [[1, 3, 3], [1, 4, 3]] });
    expect(s.sides.a.defs.length).toBe(2);
    expect(s.sides.a.gold).toBeLessThan(left);
  });

  it('a creep that gets through half dead costs half, and the wave says what got through', () => {
    const m = match<BOrder>('bastion');
    const lost = (hp: number) => {
      const s = BASTION_RULES.start(m);
      const run = BASTION_RULES.run(s, m);
      for (const x of run.fights.a!.agents) x.hp = x.max * hp;
      run.finish();
      return s.last!;
    };
    expect(lost(1).leaked.a).toBe(BASTION.stake.wave);
    expect(lost(0.5).leaked.a).toBe(BASTION.stake.wave / 2);
    expect(Object.values(lost(0.5).through.a).reduce((n, x) => n + x, 0)).toBe(laneFight(BASTION_RULES.start(m), m, 'a').agents.length);
  });

  it('an empty lane lets the wave through; a held one earns gold', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    BASTION_RULES.apply(s, m, 'a', { p: [[0, 3, 0], [1, 4, 4], [3, 2, 2]] });
    BASTION_RULES.apply(s, m, 'b', {});
    BASTION_RULES.run(s, m).finish();
    expect(s.wave).toBe(1);
    expect(s.sides.b.ground).toBeLessThan(BASTION.ground);
    expect(s.last!.leaked.a).toBeLessThan(s.last!.leaked.b);
    expect(s.last!.earned.a).toBeGreaterThan(0);
  });

  it('Immobile defenders never leave their cell', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    BASTION_RULES.apply(s, m, 'a', { p: [[4, 3, 0]] });
    BASTION_RULES.apply(s, m, 'b', {});
    const run = BASTION_RULES.run(s, m);
    const d = run.fights.a!.agents.find((x) => x.side === 'a')!;
    const at = [d.x, d.y];
    for (let k = 0; k < 400 && run.step(); k++);
    expect([d.x, d.y]).toEqual(at);
  });

  it('bot games end, and replay the same from the stored orders (watched live or all at once)', () => {
    for (const seed of [3, 11]) {
      const m = match<BOrder>('bastion', seed);
      const s = botGame(m) as BState;
      expect(BASTION_RULES.outcome(s)).toBeTruthy();
      expect(s.wave).toBeGreaterThan(5);
      const again = vReplay(JSON.parse(JSON.stringify(m)) as VMatch).s as BState;
      expect(again.sides).toEqual(s.sides);
      const live = replayWith(BASTION_RULES, m, true);
      while (live.run!.step());
      expect(live.s.sides).toEqual(s.sides);
    }
  });
});

describe('Muster', () => {
  it('buildings cost gold and need a free plot in your own yard; treasuries and posts add income', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[0, 0, 0]] })).toBeUndefined();
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[0, MUSTER.cols + 3, 0]] })).toMatch(/yard/);
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[0, 0, 0], [1, 0, 0]] })).toMatch(/taken/);
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[2, 0, 0], [2, 1, 0], [2, 2, 0]] })).toMatch(/gold/);
    expect(MUSTER_RULES.problem(s, m, 'a', { up: [[0, 0]] })).toMatch(/No post/);
    MUSTER_RULES.apply(s, m, 'a', { b: [[-1, 0, 0], [0, 4, 4]] });
    expect(s.gold.a).toBe(MUSTER.gold - MUSTER.treasury.cost - postCost(m.a.units[0]));
    // Every post adds a share of its price to income too (Castle Fight's rule, changed on purpose from treasuries only).
    expect(incomeOf(s, 'a')).toBe(MUSTER.income + MUSTER.treasury.income + postIncome({ spent: postCost(m.a.units[0]) }));
    expect(MUSTER_RULES.problem(s, m, 'a', { sell: [[4, 4]] })).toBeUndefined();
  });

  it('posts muster their unit; an Immobile unit is a tower that fights where it stands; Ambushers come in mid-field', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 2], [4, 4, 4], [5, 4, 6]] });
    MUSTER_RULES.apply(s, m, 'b', {});
    const run = MUSTER_RULES.run(s, m);
    for (let k = 0; k < 40; k++) run.step();
    const mine = s.fight.agents.filter((x) => x.side === 'a' && !x.struct);
    expect(mine.some((x) => x.u.name === 'Rifles')).toBe(true);
    expect(mine.some((x) => x.u.name === 'Battery')).toBe(false);
    expect(s.fight.agents.some((x) => x.struct && x.u.name === 'Battery' && x.u.guns.length > 0)).toBe(true);
    const amb = mine.find((x) => x.u.name === 'Stalkers')!;
    expect(amb.x).toBeGreaterThan(MUSTER.ambush[0] - 5);
  });

  it('bot games end with a castle down (or the round limit), and replay the same', () => {
    for (const seed of [2, 9]) {
      const m = match<MOrder>('muster', seed);
      const s = botGame(m) as MState;
      const end = MUSTER_RULES.outcome(s);
      expect(end).toBeTruthy();
      if (end !== 'draw' && s.round < MUSTER.rounds) expect(castleOf(s, end === 'a' ? 'b' : 'a').out).toBe(true);
      const again = vReplay(JSON.parse(JSON.stringify(m)) as VMatch).s as MState;
      expect(again.castles).toEqual(s.castles);
      expect(again.gold).toEqual(s.gold);
      expect(again.buildings.length).toBe(s.buildings.length);
    }
  });
});

describe('wave modes in the cloud', () => {
  it('a challenge, an answer and orders: one write each, whose move it is, and the result', () => {
    const m = match<BOrder>('bastion', 5);
    const b = m.b!;
    delete m.b;
    let d = vChallengeDoc('x', m, 'b@x', 'Bo');
    expect(d.mode).toBe('bastion');
    expect(matchOf(d)).toBeNull();
    expect(vMatchOf(d)?.mode).toBe('bastion');
    const with_ = (x: object) => ({ ...d, data: JSON.stringify({ ...m, ...x }) });
    expect(() => vAcceptDoc(with_({ orders: [{}] }), b)).toThrow(/moves in it already/);
    expect(() => vAcceptDoc(with_({ b }), b)).toThrow(/moves in it already/);
    expect(() => vAcceptDoc(with_({ v: m.v - 1 }), b)).toThrow();
    d = vAcceptDoc(d, b);
    const email = (s: 'a' | 'b') => (s === 'a' ? 'a@x' : 'b@x');
    expect(d.next).toBe(email(m.first));
    expect(() => vOrderDoc(d, { p: [[0, 99, 0]] })).toThrow(/grid/);
    let n = 0;
    while (d.status === 'active' && n < 80) {
      const cur = vMatchOf(d)!;
      const side = toOrder(cur);
      expect(d.next).toBe(email(side));
      d = vOrderDoc(d, BASTION_RULES.bot(vReplay(cur).s as BState, cur as VMatch<BOrder>, side));
      n++;
      expect(d.turns).toBe(n);
    }
    expect(d.status).toBe('done');
    const end = vOutcome(vMatchOf(d)!);
    expect(d.winner).toBe(end === 'draw' ? 'draw' : email(end!));
  });
});

describe('wave modes: lists that cannot be read', () => {
  const u = match('bastion').a.units[0];
  const bad: [string, unknown][] = [
    ['nothing', null], ['no guns', { ...u, guns: null }], ['an empty gun', { ...u, guns: [null] }], ['points that are text', { ...u, points: 'cheap' }], ['no points', { ...u, points: undefined }],
    ['no size', { ...u, size: 0 }], ['no Tough', { ...u, tough: null }], ['an odd Impact', { ...u, extras: { impact: 'x' } }], ['no portrait', { ...u, face: undefined }],
  ];
  it.each(bad)('%s: refused in both modes, on either side, before a price is asked for', (_, x) => {
    for (const mode of ['bastion', 'muster'] as const) for (const side of ['a', 'b'] as const) {
      const m = match(mode);
      m[side] = { ...m[side]!, units: [x] as typeof m.a.units };
      expect(replayWith(RULES[mode], m).broken).toBe(UNREADABLE);
      expect(orderProblem(RULES[mode], m, m.first, {})).toBe(UNREADABLE);
      const d = { mode, data: JSON.stringify(m) };
      expect(vMatchOf(d)).toBeNull();
      expect(vStale(d)).toBe(true);
    }
  });
  it('a list from the app is always one that can', () => {
    for (const mode of ['bastion', 'muster'] as const) expect(vMatchOf({ mode, data: JSON.stringify(match(mode)) })).not.toBeNull();
  });
});

describe('the core: spare hits', () => {
  const [mob, big] = armyOf(newForce('X'), [
    unit({ id: 'mob', name: 'Mob', size: 1, tough: 1, defense: 6, weapons: [gun('Claw', 0, 1)] }),
    unit({ id: 'mg', name: 'Guns', size: 10, quality: 2, weapons: [gun('Rifle', 24, 3, [], 10)] }),
  ], 'x@x', 'X', '#fff').units;
  const hurt = (spill?: number) => {
    const f = { ...newFight(), ...(spill ? { spill } : {}) };
    addAgent(f, { side: 'a', u: big, x: 10, y: 2, still: true });
    for (let i = 0; i < 6; i++) addAgent(f, { side: 'b', u: mob, x: 8 + i * 0.8, y: 14, still: true });
    // One volley.
    for (let k = 0; k < 80 && !f.agents.some((x) => x.out); k++) stepFight(f, { w: 20, h: 40 });
    return f.agents.filter((x) => x.side === 'b' && x.out).length;
  };
  it("a volley too big for its target hits the ones beside it where the mode says so (Bastion), and is lost where it doesn't (Muster)", () => {
    expect(hurt()).toBeLessThanOrEqual(1);
    expect(hurt(BASTION.spill)).toBeGreaterThan(1);
  });
});

describe('wave modes: classes', () => {
  const army = (units: Unit[]) => armyOf(newForce('X'), units, 'x@x', 'X', '#fff').units;

  it('files every list unit into the same class as every other mode', () => {
    const all = [rifles, mortar, brutes, hero, battery, stalkers];
    expect(army(all).map((u) => u.role)).toEqual(all.map((u) => roleOfUnit(u)));
    expect(army([battery])[0].role).toBe('fortress');
    expect(army([mortar])[0].role).toBe('artillery');
  });

  it('a Charger rushes at its foe faster than its Move; a Gunline in reach holds still', () => {
    const [charger] = army([unit({ id: 'c', name: 'Riders', size: 3, tough: 3, rules: ['Heavy Impact', 'Fast'], weapons: [gun('Lance', 0, 2, ['AP(1)'], 3)] })]);
    const [line] = army([unit({ id: 'g', name: 'Line', size: 10, rules: ['Reliable'], weapons: [gun('Rifle', 24, 1, [], 10)] })]);
    expect(charger.role).toBe('charger');
    expect(line.role).toBe('gunline');
    const f = newFight();
    const c = addAgent(f, { side: 'a', u: charger, x: 2, y: 2, sight: 30 });
    const g = addAgent(f, { side: 'a', u: line, x: 2, y: 30, sight: 30 });
    addAgent(f, { side: 'b', u: army([stalkers])[0], x: 2, y: 14, still: true, hp: 9999, max: 9999 });
    const at = g.y;
    stepFight(f, { w: 20, h: 40 });
    const step = c.y - 2;
    expect(step).toBeGreaterThan(charger.move * FIGHT.speed * FIGHT.dt * 1.5);
    expect(g.y).toBe(at);
  });

  it('a Hunter goes for the toughest foe in reach, not the nearest', () => {
    const [hunter] = army([unit({ id: 'hu', name: 'Snipers', size: 3, rules: [], weapons: [gun('Long rifle', 30, 1, ['Sniper', 'AP(2)'], 3)] })]);
    expect(hunter.role).toBe('hunter');
    // Neither foe can hit back from where it stands.
    const [small, big] = army([stalkers, unit({ id: 'big', name: 'Beast', size: 1, tough: 12, weapons: [gun('Claws', 0, 4, [], 1)] })]);
    const f = newFight();
    const h = addAgent(f, { side: 'a', u: hunter, x: 10, y: 2, still: true });
    const near = addAgent(f, { side: 'b', u: small, x: 10, y: 8, still: true });
    const far = addAgent(f, { side: 'b', u: big, x: 10, y: 20, still: true });
    for (let k = 0; k < 40; k++) stepFight(f, { w: 20, h: 40 });
    expect(far.hp).toBeLessThan(far.max);
    expect(near.hp).toBe(near.max);
    expect(h.out).toBeFalsy();
  });

  it('Support mends the most hurt friend near it', () => {
    const [medic] = army([unit({ id: 'md', name: 'Medics', size: 3, rules: ['Field Medic'], weapons: [gun('Pistol', 6, 1, [], 3)] })]);
    expect(medic.role).toBe('support');
    const f = newFight();
    addAgent(f, { side: 'a', u: medic, x: 5, y: 5, still: true });
    const hurt = addAgent(f, { side: 'a', u: army([rifles])[0], x: 8, y: 5, still: true, hp: 3 });
    for (let k = 0; k < 40; k++) stepFight(f, { w: 20, h: 40 });
    expect(hurt.hp).toBeGreaterThan(3);
  });
});
