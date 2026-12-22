import { describe, expect, it } from 'vitest';
import { SHARD_TYPES, TRAINING } from '../downtimeData';
import { towerDps } from './dps';
import {
  COMBINED, craftDefault, craftDefaultProblem, defaultByKey, defaultHidden, defaultsFor, DEFAULTS, freedDefaults, defaultTower, defaultValue, emplacementUses,
  defaultUpgradeCost, defaultUpgradeProblem, PERFECTS, perfectsFor, readyDefaults, upgradeDefault,
} from './emplacements';
import { dmgMul, reach } from './harm';
import { recipesFor, unitTower } from './recipes';
import { gradeName, shardDps, shardPiece, shardValue } from './shards';
import { FORCES } from './testForces';
import { blankRun } from './testRun';
import type { ShardType } from '../downtimeData';
import type { Grade, Recipe } from './types';

// Default towers: the 40 Shard kinds once each, exact grades, hidden by a unit recipe, crafting, and their strength.

const put = (run: ReturnType<typeof blankRun>, type: ShardType, grade: Grade, draft = false) => {
  const p = shardPiece(run.nextId++, { x: 20 + run.nextId * 2, y: 30 }, type, grade, draft);
  run.pieces.push(p);
  return p;
};
const recipe = (slots: [ShardType, Grade][]): Recipe => ({ unitId: 'u', name: 'U', points: 100, slots: slots.map(([type, grade]) => ({ type, grade })) });

describe('default recipes', () => {
  it('use each of the 40 Shard kinds exactly once', () => {
    const seen = DEFAULTS.flatMap((d) => d.slots.map(([t, g]) => `${t}${g}`));
    const all = (Object.keys(SHARD_TYPES) as ShardType[]).flatMap((t) => [1, 2, 3, 4, 5].map((g) => `${t}${g}`));
    expect(all).toHaveLength(40);
    expect([...seen].sort()).toEqual([...all].sort());
    expect(new Set(DEFAULTS.map((d) => d.key)).size).toBe(DEFAULTS.length);
  });

  it('take their exact grades: a higher one does not fit', () => {
    const d = DEFAULTS.find((x) => x.key === 'picket')!;
    const run = blankRun();
    const f = put(run, 'firepower', 1);
    const s = put(run, 'swift', 1);
    const c = put(run, d.slots[2][0], 1);
    expect(emplacementUses(d, [f, s, c])).toEqual([f.id, s.id, c.id]);
    const hi = shardPiece(99, { x: 0, y: 0 }, 'firepower', 2, false);
    expect(emplacementUses(d, [hi, s, c])).toBeNull();
  });

  it('are hidden when a unit recipe fills from their Shards', () => {
    const picket = DEFAULTS.find((x) => x.key === 'picket')!;
    const [t0, g0] = picket.slots[0];
    const [t1, g1] = picket.slots[1];
    expect(defaultHidden({ recipes: [recipe([[t0, g0 as Grade], [t1, g1 as Grade]])] }, picket)).toBe(true);
    expect(defaultHidden({ recipes: [recipe([[t0, (g0 + 1) as Grade]])] }, picket)).toBe(false);
    expect(defaultsFor({ recipes: [] })).toHaveLength(DEFAULTS.length);
  });

  it('are freed once the unit whose recipe hid them is crafted', () => {
    const picket = DEFAULTS.find((x) => x.key === 'picket')!;
    const [t0, g0] = picket.slots[0];
    const [t1, g1] = picket.slots[1];
    const r = { ...recipe([[t0, g0 as Grade], [t1, g1 as Grade]]), unitId: 'hider' };
    expect(defaultHidden({ recipes: [r], crafted: [] }, picket)).toBe(true);
    expect(freedDefaults({ recipes: [r], crafted: [] })).toEqual([]);
    expect(defaultHidden({ recipes: [r], crafted: ['hider'] }, picket)).toBe(false);
    expect(freedDefaults({ recipes: [r], crafted: ['hider'] }).map((d) => d.key)).toContain('picket');
    expect(defaultsFor({ recipes: [r], crafted: ['hider'] })).toHaveLength(DEFAULTS.length);
  });
});

describe('crafting a default', () => {
  it('stands on a used Shard, turns the rest to rubble, and can be built again', () => {
    const d = DEFAULTS.find((x) => x.key === 'picket')!;
    const run = blankRun();
    for (let n = 0; n < 2; n++) {
      const ps = d.slots.map(([t, g]) => put(run, t, g as Grade));
      const ready = readyDefaults(run).find((r) => r.key === 'picket')!;
      expect(ready.uses).toEqual(ps.map((p) => p.id));
      expect(craftDefaultProblem(run, 'picket', ready.uses, 12345)).toMatch(/stand on/);
      craftDefault(run, 'picket', ready.uses, ps[1].id);
      const t = run.pieces.find((p) => p.id === ps[1].id)!;
      expect(t.kind).toBe('default');
      expect(run.pieces.filter((p) => ready.uses.includes(p.id) && p.kind === 'rubble')).toHaveLength(2);
    }
    expect(run.crafted).toEqual([]);
    expect(run.pieces.filter((p) => p.kind === 'default')).toHaveLength(2);
  });

  it('with the draft stands in for the keep', () => {
    const d = DEFAULTS.find((x) => x.key === 'barricade')!;
    const run = blankRun();
    const ps = d.slots.map(([t, g]) => put(run, t, g as Grade, true));
    const extra = put(run, 'blast', 3, true);
    run.draft = { step: 'place', hand: [], placed: [...ps, extra].map((p) => p.id) };
    expect(craftDefaultProblem(run, 'barricade', ps.map((p) => p.id), ps[0].id)).toMatch(/whole draft/);
    run.draft.step = 'keep';
    craftDefault(run, 'barricade', ps.map((p) => p.id), ps[0].id);
    expect(run.draft.step).toBe('done');
    expect(run.pieces.find((p) => p.id === extra.id)!.kind).toBe('rubble');
  });

  it('is only between waves, and not for a hidden default', () => {
    const run = blankRun();
    run.phase = 'wave';
    expect(craftDefaultProblem(run, 'picket', [1, 2, 3], 1)).toMatch(/between waves/);
    run.phase = 'build';
    const [t0, g0] = DEFAULTS[0].slots[0];
    run.recipes = [recipe([[t0, g0 as Grade]])];
    expect(craftDefaultProblem(run, DEFAULTS[0].key, [1, 2, 3], 1)).toMatch(/No such/);
  });
});

describe('default strength', () => {
  /** A crafted unit's damage a second per point of recipe value, over the sample forces. */
  const unitPer = (() => {
    const per = FORCES.flatMap((f) => recipesFor(f.units).map((r) => {
      const u = f.units.find((x) => x.id === r.unitId)!;
      const v = r.slots.reduce((n, s) => n + shardValue(s.grade), 0);
      return towerDps(unitTower(u, 1, { x: 10, y: 10 }, 0), TRAINING.defaults.dpsDefense) / v;
    }));
    return per.reduce((a, b) => a + b, 0) / per.length;
  })();

  // TRAINING.defaults.unitDps is pinned at the figure measured before the 2026-11-10 recipe pass (cheaper Shards for the
  // 100-249 pt and top tiers), so defaults kept their strength while units got cheaper per point of Shard value.
  it('a crafted unit does at least the pinned figure in TRAINING.defaults a point of value', () => {
    console.log(`unit dps a point of value ${unitPer.toFixed(3)} (pinned ${TRAINING.defaults.unitDps})`);
    expect(unitPer).toBeGreaterThanOrEqual(TRAINING.defaults.unitDps * 0.9);
  });

  // Since 2026-11-13 a default matches a unit's damage floor for the same Shards (TRAINING.unitFloor); its limit is
  // its one upgrade against a unit's levels.
  // The Citadel and the combined Perfects have a `strength` on top, and may out-hit one.
  it.each([...DEFAULTS, ...COMBINED].map((d) => [d.key, d] as const))('%s does dpsShare of the pinned unit figure times its strength, no more than a unit of the same Shards without one', (_k, d) => {
    const t = defaultTower(d, 1, { x: 10, y: 10 });
    const dps = towerDps(t, TRAINING.defaults.dpsDefense) / defaultValue(d);
    expect(dps / TRAINING.defaults.unitDps).toBeCloseTo(TRAINING.defaults.dpsShare * (d.strength ?? 1), 2);
    if (!d.strength) expect(dps / unitPer).toBeLessThanOrEqual(1.0001);
  });

  it('takes no XP, levels, traits or relics', () => {
    const t = defaultTower(DEFAULTS[0], 1, { x: 10, y: 10 });
    for (const k of ['xp', 'up', 'cap', 'relics', 'quirks', 'skills', 'unitId']) expect(t).not.toHaveProperty(k);
    expect(t.guns.every((g) => g.shard)).toBe(true);
  });
});

describe('Perfects', () => {
  it('are one a type, and a combined one for each pair of types, with keys of their own', () => {
    expect(PERFECTS).toHaveLength(8);
    expect(COMBINED).toHaveLength(28);
    const all = [...DEFAULTS, ...PERFECTS, ...COMBINED];
    expect(new Set(all.map((d) => d.key)).size).toBe(all.length);
    for (const d of all) expect(defaultByKey(d.key)).toBe(d);
  });

  it('fuse from two alike kept Pristines, and out-hit the two', () => {
    const run = blankRun();
    const [a, b] = [put(run, 'breach', 5), put(run, 'breach', 5)];
    expect(readyDefaults(run)).toEqual([{ key: 'perfect-breach', uses: [a.id, b.id] }]);
    craftDefault(run, 'perfect-breach', [a.id, b.id], b.id);
    const p = run.pieces.find((x) => x.id === b.id)!;
    expect(p).toMatchObject({ kind: 'shard', type: 'breach', grade: 6, draft: false, quality: 2 });
    expect(gradeName(6)).toBe('Perfect');
    expect(run.pieces.find((x) => x.id === a.id)!.kind).toBe('rubble');
    expect(shardDps('breach', 6)).toBeGreaterThan(2 * shardDps('breach', 5));
  });

  it('take a drafted Pristine with a kept one, in place of the keep', () => {
    const run = blankRun();
    const a = put(run, 'swift', 5);
    const [b, c] = [put(run, 'swift', 5, true), put(run, 'blast', 1, true)];
    run.draft = { step: 'keep', hand: [], placed: [b.id, c.id] };
    craftDefault(run, 'perfect-swift', [a.id, b.id], a.id);
    expect(run.draft.step).toBe('done');
    expect(run.pieces.filter((x) => x.kind === 'rubble').map((x) => x.id)).toEqual([b.id, c.id]);
  });

  it('do not fuse from unlike Pristines, and two unlike Perfects combine into one tower with both guns', () => {
    const run = blankRun();
    put(run, 'swift', 5); put(run, 'vigor', 5);
    expect(readyDefaults(run)).toEqual([]);
    expect(perfectsFor(run)).toHaveLength(8);
    const [a, b] = [put(run, 'breach', 6), put(run, 'command', 6)];
    expect(perfectsFor(run)).toHaveLength(8 + 13);
    expect(readyDefaults(run).map((r) => r.key)).toEqual(['combined-breach-command']);
    craftDefault(run, 'combined-breach-command', [a.id, b.id], a.id);
    const t = run.pieces.find((x) => x.id === a.id)!;
    expect(t).toMatchObject({ kind: 'default', slots: [['breach', 6], ['command', 6]] });
    expect(t.kind === 'default' && t.guns.map((g) => g.shard)).toEqual(['breach', 'command']);
  });
});

describe('default upgrade', () => {
  const U = TRAINING.defaults.upgrade;

  it('costs perValue a point of Shard value, at least min', () => {
    for (const d of DEFAULTS) expect(defaultUpgradeCost(defaultTower(d, 1, { x: 0, y: 0 }))).toBe(Math.max(U.min, U.perValue * defaultValue(d)));
    expect(defaultUpgradeCost({ slots: [['assault', 1]] })).toBe(U.min);
  });

  it('once, between waves, for credits: more damage and reach', () => {
    const run = blankRun();
    const d = DEFAULTS.find((x) => x.key === 'mortar')!;
    const t = defaultTower(d, run.nextId++, { x: 20, y: 30 });
    run.pieces.push(t);
    const cost = defaultUpgradeCost(t);
    const [mul, far] = [dmgMul(t), reach(t, t.guns[0])];
    run.credits = cost - 1;
    expect(defaultUpgradeProblem(run, t.id)).toMatch(/credits/);
    run.credits = cost + 5;
    run.phase = 'wave';
    expect(defaultUpgradeProblem(run, t.id)).not.toBeNull();
    run.phase = 'build';
    expect(defaultUpgradeProblem(run, 12345)).not.toBeNull();
    upgradeDefault(run, t.id);
    expect(run.credits).toBe(5);
    expect(t.upgraded).toBe(true);
    expect(dmgMul(t)).toBeCloseTo(mul * (1 + U.dmg));
    expect(reach(t, t.guns[0])).toBe(far + U.reach);
    run.credits = 1000;
    expect(defaultUpgradeProblem(run, t.id)).toMatch(/already/);
    expect(() => upgradeDefault(run, t.id)).toThrow();
  });
});
