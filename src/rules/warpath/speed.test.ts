import { describe, expect, it } from 'vitest';
import { shaped } from './enemies';
import { chunkTerrain, Grid, keep } from './field';
import { rand } from '../training/rng';
import type { Enemy } from './types';

// The swarm's fast paths against the plain way of doing the same thing: the same bodies, in the same order.

const crowd = (n: number, wide: number) => {
  const r = { rng: 42 };
  return Array.from({ length: n }, (_, i): Enemy => shaped({
    id: i, kind: 0, x: (rand(r) - 0.5) * wide, y: (rand(r) - 0.5) * wide, hp: rand(r) < 0.1 ? 0 : 1, maxHp: 1, cd: 0, aim: 0, tx: 0, ty: 0,
    status: {}, size: 0.6 + rand(r), armour: 0, by: -1, shoots: false, emerge: rand(r) < 0.05 ? 1 : undefined,
  }));
};

describe('Warpath fast paths', () => {
  it('finds just the bodies in reach, cell by cell, the newest in a cell first', () => {
    const cell = 4;
    const at = (v: number) => Math.floor(v / cell);
    for (const wide of [30, 900]) {
      const es = crowd(900, wide);
      const grid = new Grid(cell);
      grid.build(es);
      for (let i = 0; i < 60; i++) {
        const { x, y } = es[i * 7];
        const r = 1 + (i % 9);
        const got: number[] = [];
        grid.near(x, y, r, (e) => { got.push(e.id); });
        const want = es.filter((e) => e.hp > 0 && !e.emerge && (e.x - x) ** 2 + (e.y - y) ** 2 <= r * r)
          .sort((a, b) => at(a.x) - at(b.x) || at(a.y) - at(b.y) || b.id - a.id).map((e) => e.id);
        expect(got).toEqual(want);
      }
    }
  });

  it('jostles a body exactly as pushing it off its first six neighbours does', () => {
    const [a, b] = [crowd(500, 24), crowd(500, 24)];
    const [ga, gb] = [new Grid(), new Grid()];
    ga.build(a);
    gb.build(b);
    a.forEach((e, i) => {
      ga.jostle(e, 6);
      const o = b[i];
      let n = 0;
      gb.near(o.x, o.y, o.size, (q, d2) => {
        if (q === o || d2 < 1e-6) return;
        const dd = Math.sqrt(d2);
        const min = (o.size + q.size) / 2;
        if (dd < min) {
          const push = ((min - dd) / dd) * 0.25;
          o.x += (o.x - q.x) * push;
          o.y += (o.y - q.y) * push;
        }
        return ++n >= 6;
      });
    });
    expect(a.map((e) => [e.x, e.y])).toEqual(b.map((e) => [e.x, e.y]));
  });

  it('hands back the same list when nothing goes, and only the ones that stay when something does', () => {
    const xs = [1, 2, 3];
    expect(keep(xs, () => true)).toBe(xs);
    expect(keep(xs, (x) => x !== 2)).toEqual([1, 3]);
  });

  it("keeps two fields' terrain apart when their chunks are asked for by turns", () => {
    const one = JSON.stringify(chunkTerrain(1, 2, 3));
    const two = JSON.stringify(chunkTerrain(2, 2, 3));
    expect(one).not.toBe(two);
    expect(JSON.stringify(chunkTerrain(1, 2, 3))).toBe(one);
    expect(JSON.stringify(chunkTerrain(1, -2, 3))).not.toBe(one);
    expect(JSON.stringify(chunkTerrain(2, 2, 3))).toBe(two);
  });
});
