import { describe, expect, it } from 'vitest';
import { newForce, newUnit } from '../../model/factory';
import type { Unit, Weapon } from '../../model/types';
import { armyOf } from '../skirmish/army';
import { BASTION, BASTION_RULES, SENDS, defCost, laneFight, placeCost, sendCost, upCost, waveOf, wavePreview, type BOrder } from './bastion';
import { vStale } from './cloud';
import { addAgent, FIGHT, newFight, stepFight } from './fight';
import { newVMatch, ODD_ORDER, OLDER_RULES, orderProblem, replayWith, VERSUS_V, type ModeRules, type VMatch } from './game';
import { CARDS, GROWTH, drawOffer, levelCap, levelCost, levelPower, perked } from './growth';
import { MUSTER, MUSTER_RULES, castleOf, closesIn, frontOf, incomeOf, plannedGold, plannedIncome, postCost, repairCost, towersOf, treasuryCost, upCostOf, type MOrder } from './muster';

const gun = (name: string, range: number, attacks: number, rules: string[] = [], count = 1): Weapon => ({ id: name, name, count, range, attacks, rules, traits: [] });
const unit = (o: Partial<Unit>): Unit => newUnit({ status: 'active', quality: 4, defense: 4, size: 5, tough: 1, points: 100, ...o });
const rifles = unit({ id: 'r', name: 'Rifles', size: 10, points: 120, weapons: [gun('Rifle', 24, 1, [], 10), gun('CCW', 0, 1, [], 10)] });
const mortar = unit({ id: 'm', name: 'Mortar', size: 1, tough: 3, points: 70, weapons: [gun('Mortar', 36, 1, ['Blast(3)', 'Indirect'])] });
const knights = unit({ id: 'k', name: 'Knights', size: 3, tough: 3, defense: 3, points: 400, weapons: [gun('Lances', 0, 3, ['AP(1)'], 3)] });

function match<O>(mode: 'bastion' | 'muster', seed = 7): VMatch<O> {
  const m = newVMatch<O>(mode, armyOf(newForce('Alpha'), [rifles, mortar, knights], 'a@x', 'Ann', '#8fc7ff'), seed);
  m.b = armyOf(newForce('Beta'), [rifles, mortar, knights], 'b@x', 'Bo', '#ff8a6a');
  return m;
}
const sk = (u: Unit) => armyOf(newForce('X'), [u], 'x', 'X', '#fff').units[0];

describe('wave modes: growth (levels, copies, cards)', () => {
  it("levels follow Training's ladder: dearer units have more, and a cheap unit's few add up to as much", () => {
    const cheap = sk(mortar);
    const dear = sk(knights);
    expect(levelCap(cheap)).toBeLessThan(levelCap(dear));
    expect(levelPower(cheap, levelCap(cheap))).toBeCloseTo(levelPower(dear, levelCap(dear)), 6);
    expect(levelCost(100, 1)).toBeGreaterThan(levelCost(100, 0));
  });

  it('each copy of a unit costs more than the last, so filling the lane with one unit gets dear', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    const u = m.a.units[0];
    // A cheap unit's step is smaller in proportion: it takes many of it to be worth one dear unit.
    const giant = sk({ ...knights, points: 900, tough: 12 });
    expect(defCost(u)).toBeLessThan(BASTION.copyFull);
    expect(placeCost(u, 1)).toBe(Math.round(defCost(u) * (1 + (GROWTH.copy * defCost(u)) / BASTION.copyFull)));
    expect(defCost(giant)).toBeGreaterThan(BASTION.copyFull);
    expect(placeCost(giant, 1)).toBe(Math.round(defCost(giant) * (1 + GROWTH.copy)));
    expect(placeCost(u, 2)).toBeGreaterThan(placeCost(u, 1));
    BASTION_RULES.apply(s, m, 'a', { p: [[0, 0, 0], [0, 1, 0]] });
    expect(s.sides.a.gold).toBe(BASTION.gold - placeCost(u, 0) - placeCost(u, 1));
  });

  it('a defender levels up to its cap, each level dearer, and fights harder for it', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    s.sides.a.gold = 5000;
    const u = m.a.units[0];
    const cap = levelCap(u);
    BASTION_RULES.apply(s, m, 'a', { p: [[0, 0, 0]] });
    const ups: [number, number][] = Array.from({ length: cap }, () => [0, 0]);
    expect(BASTION_RULES.problem(s, m, 'a', { up: [...ups, [0, 0]] })).toMatch(/top level/);
    const before = s.sides.a.gold;
    BASTION_RULES.apply(s, m, 'a', { up: ups });
    expect(before - s.sides.a.gold).toBe(Array.from({ length: cap }, (_, k) => upCost(u, k)).reduce((x, y) => x + y, 0));
    const d = laneFight(s, m, 'a').agents.find((x) => x.side === 'a')!;
    expect(d.power).toBeCloseTo(levelPower(u, cap), 6);
  });

  it('after every warbeast wave each player must pick one of three cards, and it changes that unit', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    BASTION_RULES.apply(s, m, 'a', { p: [[1, 2, 2]] });
    s.wave = BASTION.cardsEvery - 1;
    BASTION_RULES.run(s, m).finish();
    const offer = s.sides.a.offer!;
    expect(offer).toHaveLength(GROWTH.offer);
    expect(offer.every((p) => p.u === 1)).toBe(true); // cards name units you have out
    expect(BASTION_RULES.problem(s, m, 'a', {})).toMatch(/Pick a card/);
    expect(BASTION_RULES.problem(s, m, 'a', { card: 5 })).toMatch(/No such card/);
    BASTION_RULES.apply(s, m, 'a', { card: 0 });
    expect(s.sides.a.perks).toEqual([offer[0]]);
    expect(s.sides.a.offer).toBeUndefined();
    expect(BASTION_RULES.problem(s, m, 'a', { card: 0 })).toMatch(/no card/);
  });

  it('every card changes the units it fits, and the draw is the same from the same seed', () => {
    const u = sk(rifles);
    for (const c of CARDS) {
      if (!c.fits(u)) continue;
      const tier = (Object.keys(c.tiers) as (keyof typeof c.tiers)[])[0];
      const p = { id: c.id, u: 0, n: c.tiers[tier]!, tier };
      const after = perked(u, [p], 0);
      expect(JSON.stringify(after.u) !== JSON.stringify(u) || after.hp !== 1).toBe(true);
      expect(perked(u, [p], 1).u).toBe(u); // a card for another unit leaves it be
    }
    const units = match('bastion').a.units;
    expect(drawOffer(5, 9, units, [0, 2])).toEqual(drawOffer(5, 9, units, [0, 2]));
  });

  it('sends cost more as the waves grow, so gold saved for late sends buys no more than early', () => {
    for (let k = 0; k < SENDS.length; k++) {
      expect(sendCost(k, 1)).toBe(SENDS[k].cost);
      expect(sendCost(k, 15)).toBeGreaterThan(SENDS[k].cost * 4);
    }
  });

  it("each treasury costs more than the last; every Muster building adds to income", () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[-1, 0, 0], [-1, 0, 1], [-1, 0, 2]] });
    expect(5000 - s.gold.a).toBe(treasuryCost(0) + treasuryCost(1) + treasuryCost(2));
    expect(treasuryCost(2)).toBe(MUSTER.treasury.cost + 2 * MUSTER.treasury.step);
  });
});

describe('wave modes: counters you can see coming', () => {
  it('the next wave shows what comes and what beats it, with sends against you marked', () => {
    const m = match('bastion');
    const boss = wavePreview(m.seed, 5);
    expect(boss.some((g) => /Deadly/.test(g.counter ?? ''))).toBe(true);
    const sent = wavePreview(m.seed, 2, [0, 0]);
    expect(sent.find((g) => g.sent)?.n).toBe(SENDS[0].n * 2);
  });
});

describe('the core: fights', () => {
  const field = (a: Unit, b: Unit, gap: number) => {
    const f = newFight();
    const x = addAgent(f, { side: 'a', u: sk(a), x: 10, y: 10, goal: { x: 100, y: 10 }, sight: 9 });
    const y = addAgent(f, { side: 'b', u: sk(b), x: 10 + gap, y: 10, goal: { x: -100, y: 10 }, sight: 9 });
    return { f, x, y };
  };

  it('a unit locked in melee fights with its melee weapons, not its guns', () => {
    const { f, x, y } = field(rifles, knights, 0);
    y.x = x.x + x.r + y.r; // in base contact
    for (let k = 0; k < 40; k++) stepFight(f, { w: 200, h: 40 });
    expect(f.shots.filter((s) => s.side === 'a').every((s) => s.melee)).toBe(true);
  });

  it('a unit on the march, hit from beyond its sight, turns on its shooter', () => {
    const lance = unit({ id: 'l', name: 'Lancers', size: 3, tough: 3, points: 150, weapons: [gun('Lance', 0, 2, [], 3)] });
    const { f, x, y } = field(lance, rifles, 22);
    y.goal = undefined;
    y.home = { x: y.x, y: y.y, leash: 0 }; // the rifles hold still and shoot
    x.goal = { x: 10, y: 200 }; // the lancers march away, past the rifles' reach
    for (let k = 0; k < 40; k++) stepFight(f, { w: 200, h: 400 });
    expect(x.foe).toBe(y.id);
    expect(x.x).toBeGreaterThan(12); // went for the rifles rather than marching on
  });

  it('Artillery hits buildings twice as hard', () => {
    const f = newFight();
    const gunner = sk(mortar);
    const wall = { ...sk(rifles), name: 'Wall', guns: [], defense: 4, size: 1, tough: 500 };
    const hit = (role: typeof gunner.role) => {
      const g = newFight();
      const a = addAgent(g, { side: 'a', u: { ...gunner, role }, x: 0, y: 0, still: true });
      const w = addAgent(g, { side: 'b', u: wall, x: 20, y: 0, still: true, struct: true });
      for (let k = 0; k < 60; k++) stepFight(g, { w: 100, h: 40 });
      return { lost: w.max - w.hp, a };
    };
    void f;
    const art = hit('artillery').lost;
    const line = hit('gunline').lost;
    expect(art).toBeGreaterThan(0);
    expect(art / Math.max(1e-9, line)).toBeGreaterThan(1.5);
    expect(FIGHT.roles.siege).toBe(2);
  });
});

describe('Bastion: a tug of war over ground', () => {
  it('two lanes that fare alike change nothing: a whole wave through both gives up the same on each side', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    BASTION_RULES.apply(s, m, 'a', {});
    BASTION_RULES.apply(s, m, 'b', {});
    BASTION_RULES.run(s, m).finish();
    expect(s.last!.leaked).toEqual({ a: BASTION.stake.wave, b: BASTION.stake.wave });
    expect(s.last!.moved).toBe(0);
    expect(s.sides.a.ground).toBe(BASTION.ground);
    expect(s.sides.b.ground).toBe(BASTION.ground);
  });

  it('the lane that holds takes ground from the one that leaks, and the one behind gets gold to rally with', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    s.sides.a.gold = 5000;
    BASTION_RULES.apply(s, m, 'a', { p: [[2, 2, 2], [2, 4, 2], [2, 3, 4], [0, 3, 6], [0, 4, 6]] });
    BASTION_RULES.apply(s, m, 'b', {});
    const gold = s.sides.b.gold;
    BASTION_RULES.run(s, m).finish();
    expect(s.last!.leaked.a).toBeLessThan(s.last!.leaked.b);
    expect(s.last!.moved).toBeGreaterThan(0);
    expect(s.sides.a.ground).toBe(BASTION.ground + s.last!.moved);
    expect(s.sides.a.ground + s.sides.b.ground).toBe(2 * BASTION.ground);
    expect(s.last!.rally.b).toBe(Math.round(s.last!.moved * BASTION.rally));
    expect(s.last!.rally.a).toBe(0);
    expect(s.sides.b.gold).toBeGreaterThanOrEqual(gold + s.last!.rally.b);
  });

  it('later waves are worth more, and the one with no ground left has lost', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    s.wave = 10;
    BASTION_RULES.apply(s, m, 'a', {});
    BASTION_RULES.apply(s, m, 'b', {});
    BASTION_RULES.run(s, m).finish();
    expect(s.last!.leaked.a).toBe(Math.round(BASTION.stake.wave * (1 + BASTION.stake.grow * 10)));
    expect(BASTION_RULES.outcome(s)).toBeUndefined();
    s.sides.a.ground = 0;
    s.sides.b.ground = 2 * BASTION.ground;
    expect(BASTION_RULES.outcome(s)).toBe('b');
  });

  it('a warbeast wave is worth more, has one warbeast, and its creeps share the stake by weight', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    for (const w of [5, 20, 30]) expect(waveOf(m.seed, w).find((g) => g.kind === 'boss')!.n).toBe(1);
    s.wave = 4;
    const f = laneFight(s, m, 'a');
    const creeps = f.agents.filter((x) => x.side === 'b');
    expect(creeps.reduce((n, x) => n + (x.tag ?? 0), 0)).toBeCloseTo(BASTION.stake.boss, 6);
    const beast = creeps.find((x) => x.u.name === 'Warbeast')!;
    expect(beast.tag).toBeGreaterThan(BASTION.stake.boss / 2);
  });

  it('a sent creep that gets through costs ground on top of the wave', () => {
    const m = match<BOrder>('bastion');
    const s = BASTION_RULES.start(m);
    const ogre = SENDS.findIndex((x) => x.name === 'Ogre');
    s.sides.a.incoming = [ogre];
    const f = laneFight(s, m, 'a');
    expect(f.agents.filter((x) => x.side === 'b').reduce((n, x) => n + (x.tag ?? 0), 0)).toBeGreaterThan(BASTION.stake.wave + 1);
  });
});

describe('Muster: the battle line', () => {
  it("the round's first muster forms up at the line, and both armies stand down when the round is over", () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = s.gold.b = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 4]] });
    MUSTER_RULES.apply(s, m, 'b', { b: [[0, 4, 4]] });
    const run = MUSTER_RULES.run(s, m);
    for (let k = 0; k < 25; k++) run.step();
    const mine = s.fight.agents.find((x) => x.side === 'a' && !x.struct && x.u.name === 'Rifles')!;
    expect(Math.abs(mine.x - (MUSTER.w / 2 - MUSTER.form.gap))).toBeLessThan(2);
    run.finish();
    expect(s.fight.agents.some((x) => !x.struct && !x.out)).toBe(false);
  });

  it('the line moves a whole step towards the side that has nothing left after the clash', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 4], [2, 4, 5]] });
    MUSTER_RULES.apply(s, m, 'b', {});
    MUSTER_RULES.run(s, m).finish();
    expect(s.line).toBeCloseTo(MUSTER.w / 2 + MUSTER.line.step, 6);
    expect(s.last!.moved).toBeCloseTo(MUSTER.line.step, 6);
    // It stops short of a standing tower, and with them all down, at the yard.
    s.line = MUSTER.w / 2 + 5;
    towersOf(s, 'b')[0].hp = towersOf(s, 'b')[0].max = 1e6;
    MUSTER_RULES.run(s, m).finish();
    expect(s.line).toBe(MUSTER.w - MUSTER.towers[0].at - MUSTER.line.short);
    for (const t of towersOf(s, 'b')) t.out = true;
    castleOf(s, 'b').hp = castleOf(s, 'b').max = 1e6;
    s.line = MUSTER.w - MUSTER.line.stop - 1;
    MUSTER_RULES.run(s, m).finish();
    expect(s.line).toBe(MUSTER.w - MUSTER.line.stop);
  });

  it('home ground: an army pushed back fights harder for every inch lost', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = s.gold.b = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 4]] });
    MUSTER_RULES.apply(s, m, 'b', { b: [[0, 4, 4]] });
    s.line = MUSTER.w / 2 - 10;
    const run = MUSTER_RULES.run(s, m);
    for (let k = 0; k < 25; k++) run.step();
    const at = (side: 'a' | 'b') => s.fight.dead.concat(s.fight.agents).find((x) => x.side === side && !x.struct && x.u.name === 'Rifles')!;
    expect(at('a').power).toBeCloseTo(1 + MUSTER.line.home * 10, 6);
    expect(at('b').power).toBeCloseTo(1, 6);
  });

  it("posts and treasuries can't be attacked: a side that loses the field keeps its yard", () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 20000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[2, 4, 3], [2, 4, 4], [2, 4, 5], [2, 4, 6], [0, 3, 4], [0, 3, 5]] });
    MUSTER_RULES.apply(s, m, 'b', { b: [[-1, 0, 0], [1, 4, 4]] });
    for (let k = 0; k < 4; k++) MUSTER_RULES.run(s, m).finish();
    expect(s.buildings.filter((b) => b.side === 'b')).toHaveLength(2);
    expect(towersOf(s, 'b')[0].hp).toBeLessThan(MUSTER.towers[0].hp);
  });
});

describe('Muster: holding at home, and what levels pay', () => {
  it("the towers' guns hit harder every round, and harder the nearer the castle; the castle has none", () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    for (let k = 0; k < 3; k++) {
      MUSTER_RULES.run(s, m).finish();
      towersOf(s, 'a').forEach((t, i) => expect(t.power).toBeCloseTo(MUSTER.towers[i].power * (1 + MUSTER.gun.grow * k), 6));
    }
    expect(MUSTER.towers[0].power).toBeLessThan(MUSTER.towers[1].power);
    expect(MUSTER.towers[1].power).toBeLessThan(MUSTER.towers[2].power);
    expect(castleOf(s, 'a').u.guns).toHaveLength(0);
  });

  it("a post's income is a share of all the gold spent on it, its levels too", () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 4]] });
    const before = incomeOf(s, 'a');
    expect(before).toBe(MUSTER.income + Math.round(postCost(m.a.units[0]) * MUSTER.perPost));
    MUSTER_RULES.apply(s, m, 'a', { up: [[4, 4]] });
    expect(incomeOf(s, 'a')).toBe(MUSTER.income + Math.round((postCost(m.a.units[0]) + upCostOf(m, { side: 'a', kind: 0, lvl: 0 })) * MUSTER.perPost));
    expect(plannedIncome(s, m, 'a', { up: [[4, 4]] })).toBeGreaterThan(incomeOf(s, 'a'));
  });
});

describe('Muster: melee units', () => {
  it('a unit with short guns and real melee goes in, firing on the way; long guns hold back', () => {
    const talons = sk(unit({ id: 'w', name: 'Warriors', size: 3, tough: 3, weapons: [gun('Bio rifle', 18, 3, ['AP(2)'], 3), gun('Talons', 0, 3, ['AP(1)'], 3)] }));
    const line = sk(unit({ id: 'l', name: 'Line', size: 5, weapons: [gun('Heavy rifle', 30, 4, ['AP(1)'], 5), gun('CCW', 0, 2, [], 5)] }));
    expect(closesIn(talons)).toBe(true);
    expect(closesIn(line)).toBe(false);
  });

  it("a melee class's unit takes the field with MUSTER.melee times its wounds; a shooter (with a CCW) with its own", () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 2], [2, 4, 4]] });
    MUSTER_RULES.apply(s, m, 'b', {});
    const run = MUSTER_RULES.run(s, m);
    for (let k = 0; k < 40; k++) run.step();
    const out = (name: string) => s.fight.agents.find((x) => x.side === 'a' && !x.struct && x.u.name === name)!;
    const wounds = (name: string) => { const u = m.a.units.find((x) => x.name === name)!; return u.size * u.tough; };
    expect(out('Knights').max).toBeCloseTo(wounds('Knights') * MUSTER.melee, 6);
    expect(out('Rifles').max).toBeCloseTo(wounds('Rifles'), 6);
  });
});

describe('Muster: towers', () => {
  it('fall in order, pay whoever destroys them, and open the ground behind; the castle is safe until they are down', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 20000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[2, 4, 3], [2, 4, 4], [2, 4, 5], [2, 4, 6], [0, 3, 4], [0, 3, 5]] });
    const [outer, middle, inner] = towersOf(s, 'b');
    expect([outer, middle, inner, castleOf(s, 'b')].map((t) => !!t.safe)).toEqual([false, true, true, true]);
    outer.hp = 1;
    const earned = s.fight.earned.a;
    const run = MUSTER_RULES.run(s, m);
    while (!outer.out && run.step());
    expect(outer.out).toBe(true);
    expect(s.fight.earned.a - earned).toBeGreaterThanOrEqual(MUSTER.towers[0].gold);
    expect(frontOf(s, 'b')).toBe(1);
    expect([middle, inner, castleOf(s, 'b')].map((t) => !!t.safe)).toEqual([false, true, true]);
    run.finish();
    expect(s.last!.fell.b[0]).toBe(0);
    for (const t of [middle, inner]) t.hp = 0.01;
    for (let k = 0; k < 6 && frontOf(s, 'b') < 3; k++) MUSTER_RULES.run(s, m).finish();
    expect(frontOf(s, 'b')).toBe(3);
    expect(castleOf(s, 'b').safe).toBe(false);
  });

  it('only Immobile units go beside a tower, while it stands; they fire at units, not at towers', () => {
    const battery = unit({ id: 'gl', name: 'Battery', size: 1, tough: 3, rules: ['Immobile'], points: 100, weapons: [gun('Cannon', 48, 2, ['Blast(3)'])] });
    const m = newVMatch<MOrder>('muster', armyOf(newForce('A'), [battery, rifles], 'a@x', 'A', '#fff'), 3);
    m.b = armyOf(newForce('B'), [battery], 'b@x', 'B', '#000');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 5000;
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[1, MUSTER.cols, 0]] })).toMatch(/Immobile/);
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[-1, MUSTER.cols, 0]] })).toMatch(/Immobile/);
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[0, MUSTER.cols, 2]] })).toMatch(/yard/);
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, MUSTER.cols, 0]] });
    const b = s.fight.agents.find((x) => x.u.name === 'Battery')!;
    expect(b.x).toBe(MUSTER.towers[0].at);
    s.fight.agents = s.fight.agents.filter((x) => x.struct);
    for (let k = 0; k < 100; k++) stepFight(s.fight, { w: MUSTER.w, h: MUSTER.h });
    expect(towersOf(s, 'b')[0].hp).toBe(MUSTER.towers[0].hp);
    towersOf(s, 'a')[0].out = true;
    expect(MUSTER_RULES.problem(s, m, 'a', { b: [[0, MUSTER.cols, 1]] })).toMatch(/fallen/);
  });

  it('a full yard of posts walls nothing off: a melee unit still reaches the castle', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.gold.b = 50000;
    MUSTER_RULES.apply(s, m, 'b', { b: Array.from({ length: MUSTER.rows * 2 }, (_, i) => [-1, 3 + (i % 2), i >> 1] as [number, number, number]) });
    for (const t of towersOf(s, 'b')) t.out = true;
    const castle = castleOf(s, 'b');
    castle.safe = false;
    addAgent(s.fight, { side: 'a', u: m.a.units[2], x: MUSTER.w - 25, y: MUSTER.h / 2, goal: { x: castle.x, y: castle.y }, sight: 9, brawler: true });
    for (let k = 0; k < 300; k++) stepFight(s.fight, { w: MUSTER.w, h: MUSTER.h });
    expect(castle.hp).toBeLessThan(castle.max);
  });

  it('the front tower can be repaired, dearer each time', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    expect(MUSTER_RULES.problem(s, m, 'a', { fix: true })).toMatch(/not damaged/);
    const t = towersOf(s, 'a')[0];
    t.hp = 10;
    const cost = repairCost(s, 'a');
    expect(plannedGold(s, m, 'a', { fix: true })).toBe(MUSTER.gold - cost);
    MUSTER_RULES.apply(s, m, 'a', { fix: true });
    expect(t.hp).toBeCloseTo(10 + t.max * MUSTER.repair.heal, 6);
    expect(repairCost(s, 'a')).toBeGreaterThan(cost);
  });

  it("all of a unit's levels cost the same share of its price, however many it has", () => {
    const m = match<MOrder>('muster');
    for (const kind of [0, 1, 2]) {
      const u = m.a.units[kind];
      let all = 0;
      for (let lvl = 0; lvl < levelCap(u); lvl++) all += upCostOf(m, { side: 'a', kind, lvl });
      expect(all / postCost(u)).toBeCloseTo(MUSTER.ladder, 1);
    }
  });

  it('a gun levels up where it stands: harder hits and more wounds', () => {
    const battery = unit({ id: 'gl', name: 'Battery', size: 1, tough: 3, rules: ['Immobile'], points: 100, weapons: [gun('Cannon', 36, 2, ['Blast(3)'])] });
    const m = newVMatch<MOrder>('muster', armyOf(newForce('A'), [battery], 'a@x', 'A', '#fff'), 3);
    m.b = armyOf(newForce('B'), [battery], 'b@x', 'B', '#000');
    const s = MUSTER_RULES.start(m);
    s.gold.a = 5000;
    MUSTER_RULES.apply(s, m, 'a', { b: [[0, 4, 4]] });
    const t = s.fight.agents.find((x) => x.side === 'a' && x.struct && x.u.name === 'Battery')!;
    const max = t.max;
    expect(MUSTER_RULES.problem(s, m, 'a', { up: [[4, 4]] })).toBeUndefined();
    MUSTER_RULES.apply(s, m, 'a', { up: [[4, 4]] });
    expect(t.power).toBeCloseTo(levelPower(m.a.units[0], 1), 6);
    expect(t.max).toBeCloseTo(max * levelPower(m.a.units[0], 1), 6);
  });
});

describe('Muster: the round limit', () => {
  it('level walls at the last round go to whoever won more in kills', () => {
    const m = match<MOrder>('muster');
    const s = MUSTER_RULES.start(m);
    s.round = MUSTER.rounds;
    s.fight.earned.a = 500;
    s.fight.earned.b = 300;
    expect(MUSTER_RULES.outcome(s)).toBe('a');
    s.fight.earned.b = 500;
    expect(MUSTER_RULES.outcome(s)).toBe('draw');
    castleOf(s, 'a').hp -= 1;
    expect(MUSTER_RULES.outcome(s)).toBe('b');
    // Towers standing come before walls.
    towersOf(s, 'b')[0].out = true;
    expect(MUSTER_RULES.outcome(s)).toBe('a');
  });
});

describe('the core: matches that no longer fit the rules', () => {
  it('turns down orders that are not whole numbers in the right places', () => {
    for (const mode of ['bastion', 'muster'] as const) {
      const rules = (mode === 'bastion' ? BASTION_RULES : MUSTER_RULES) as ModeRules<unknown, unknown>;
      const m = match<unknown>(mode);
      expect(orderProblem(rules, m, m.first, {})).toBeUndefined();
      const odd: unknown[] = [null, [], 5, 'x', { b: 5 }, { p: 5 }, { b: null }, { b: [[0, 5.5, 0]] }, { b: [['0', 5, 0]] }, { p: [['length', 0, 0]] }, { b: [[0, 1]] }, { up: [['1', 0]] }, { send: ['0'] }, { card: 'x' }, { toString: [] }];
      for (const o of odd) expect(orderProblem(rules, m, m.first, o), JSON.stringify(o)).toBe(ODD_ORDER);
    }
  });
  it('a match made under another rules version shows as ended, and takes no orders', () => {
    const m = match<BOrder>('bastion');
    expect(m.v).toBe(VERSUS_V.bastion);
    const old = { ...m, v: VERSUS_V.bastion - 1 };
    expect(replayWith(BASTION_RULES, old).broken).toBe(OLDER_RULES);
    expect(orderProblem(BASTION_RULES, old, old.first, {})).toBe(OLDER_RULES);
    expect(vStale({ mode: 'bastion', data: JSON.stringify(old) })).toBe(true);
    expect(vStale({ mode: 'bastion', data: JSON.stringify(m) })).toBe(false);
  });

  it("an order that doesn't fit today's rules stops the replay rather than being skipped", () => {
    const m = match<BOrder>('bastion');
    m.orders.push({ p: [[0, 99, 0]] }, {});
    const r = replayWith(BASTION_RULES, m);
    expect(r.broken).toBe(OLDER_RULES);
    expect(r.s.wave).toBe(0);
  });

  it('a whole Muster war of bots replays the same, cards and all', () => {
    const m = match<MOrder>('muster', 4);
    for (let k = 0; k < 60; k++) {
      const { s, broken } = replayWith(MUSTER_RULES, m);
      expect(broken).toBeUndefined();
      if (MUSTER_RULES.outcome(s)) break;
      const n = m.orders.length;
      const side = n % 2 === 0 ? ((n >> 1) % 2 === 0 ? m.first : m.first === 'a' ? 'b' : 'a') : ((n >> 1) % 2 === 0 ? (m.first === 'a' ? 'b' : 'a') : m.first);
      m.orders.push(MUSTER_RULES.bot(s, m, side));
    }
    const a = replayWith(MUSTER_RULES, m).s;
    const b = replayWith(MUSTER_RULES, JSON.parse(JSON.stringify(m))).s;
    expect(b.castles).toEqual(a.castles);
    expect(b.perks).toEqual(a.perks);
    expect(a.perks.a.length + a.perks.b.length).toBeGreaterThan(0);
    expect(castleOf(a, 'a')).toBeTruthy();
  });
});
