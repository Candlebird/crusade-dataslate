import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalizeBook } from '../../armyforge/book';
import type { Force } from '../../model/types';
import { FORCES } from '../training/testForces';
import { WARPATH } from './data';
import { spawnEnemy } from './enemies';
import { Grid, unblock } from './field';
import { callIn } from './levels';
import { woundsPer } from './mods';
import { heroesOf, newRun } from './sim';
import { squadStep } from './squads';
import type { SquadRole, WarpathRun } from './types';

// Ambushers and Reavers: when they strike, when they stay, and when they break off.

const R = WARPATH.roles;
const echoes = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));

/** A run with one five-strong squad of `role` on the field at the hero's side, and nobody else. */
function field(role: SquadRole) {
  const force = { id: 'f', name: 'F', units: FORCES[0].units } as unknown as Force;
  const run = newRun({ force, heroId: heroesOf(force)[0].id, books: [echoes], mode: 'normal', date: '2026-11-04', seed: 's', theme: echoes });
  callIn(run, run.bench[0].unitId);
  const s = run.squads[1];
  Object.assign(s, { role, kind: 'foot', size: 5, alive: 5, wounds: 0, x: run.hx, y: run.hy });
  delete s.fort;
  delete s.reserve;
  delete s.stay;
  run.enemies = [];
  return { run, s };
}

/** `n` bodies in a tight knot at (dx, dy) from the hero, on open ground. */
function pack(run: WarpathRun, n: number, dx: number, dy: number) {
  const at = { x: run.hx + dx, y: run.hy + dy };
  unblock(run.seed, at, 3);
  for (let i = 0; i < n; i++) spawnEnemy(run, 0, at.x + (i % 4) * 0.5, at.y + Math.floor(i / 4) * 0.5);
  return at;
}

const go = (run: WarpathRun, secs: number, until?: () => boolean) => {
  const grid = new Grid();
  for (let t = 0; t < secs && !until?.(); t += 1 / 60) {
    run.t += 1 / 60;
    grid.build(run.enemies);
    squadStep(run, grid, 1 / 60);
  }
};

describe('Ambushers', () => {
  it('land on the flank of a pack, and leave for the next one as soon as it is broken', () => {
    const { run, s } = field('ambusher');
    const at = pack(run, 12, 10, 0);
    s.reserve = 0.1;
    go(run, 1, () => !s.reserve);
    expect(Math.hypot(s.x - at.x, s.y - at.y)).toBeLessThan(R.flank + 3);
    run.enemies = [];
    go(run, R.firstBlows + 0.5, () => !!s.reserve);
    // At full strength, it's back in part of the usual wait.
    expect(s.reserve).toBeCloseTo(R.ambushWait * R.ambushAgain);
  });

  it('slip away at half strength with the crowd still on them, and mend faster off the field', () => {
    const { run, s } = field('ambusher');
    s.stay = R.ambushStay - R.firstBlows - 0.1;
    pack(run, 12, 0, 0);
    s.alive = 2;
    go(run, 0.1);
    expect(s.reserve).toBeCloseTo(R.ambushWait, 0);
    const [regen, wait] = [s.regen, s.reserve!];
    go(run, 1);
    expect(regen - s.regen).toBeCloseTo((wait - s.reserve!) * R.ambushMend, 1);
  });
});

describe('Reavers', () => {
  it('take the pack close by over a slightly bigger one a long walk off', () => {
    const { run, s } = field('reaver');
    pack(run, 8, 5, 0);
    pack(run, 10, -13, 0);
    go(run, 1);
    expect(s.x).toBeGreaterThan(run.hx);
  });

  it('come back to the hero when cut to half, and wade in again once fit', () => {
    const { run, s } = field('reaver');
    pack(run, 12, 14, 0);
    s.x += 14;
    s.alive = 2;
    s.regen = 1e9;
    go(run, 0.1);
    expect(s.mending).toBe(true);
    s.alive = 5;
    go(run, 0.1);
    expect(s.mending).toBeUndefined();
  });
});

describe('A lone big body', () => {
  /** One Tough(6) model, cut to just under half. */
  const lone = (role: SquadRole) => {
    const f = field(role);
    Object.assign(f.s, { size: 1, alive: 1, tough: 6 });
    f.s.wounds = woundsPer(f.s) * 0.55;
    return f;
  };

  it('closes its wounds off the field as an Ambusher, and is back in the fight for a proper stay', () => {
    const { run, s } = lone('ambusher');
    pack(run, 12, 6, 0);
    let on = 0;
    let secs = 0;
    go(run, 20, () => { secs++; if (!s.reserve) on++; return false; });
    expect(s.wounds).toBe(0);
    expect(on / secs).toBeGreaterThan(0.6);
  });

  it('gets fit again by the hero as a Reaver, and wades back in', () => {
    const { run, s } = lone('reaver');
    pack(run, 12, 14, 0);
    go(run, 0.1);
    expect(s.mending).toBe(true);
    go(run, WARPATH.losses.regen);
    expect(s.mending).toBeUndefined();
  });

  it('keeps its wounds while it fights on', () => {
    const { run, s } = lone('reaver');
    s.wounds = 1;
    pack(run, 12, 6, 0);
    go(run, 5);
    expect(s.wounds).toBe(1);
  });
});
