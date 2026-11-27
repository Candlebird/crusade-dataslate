import { describe, expect, it } from 'vitest';
import { newForce } from '../../model/factory';
import { FAIR_FORCES } from '../../rules/training/testForces';
import { freshRun } from './freshRun';

// Every Training run rolls new dice (its cover, drafts and waves all come from the run's seed), the Weekly Siege's too.

const force = () => ({ ...newForce('Seed test'), units: FAIR_FORCES[0].units });
const look = (r: ReturnType<typeof freshRun>) => JSON.stringify({ cover: r.cover, hand: r.draft.hand });

describe('a new Training run', () => {
  it('gets a fresh random seed each time, so its cover and first draft differ', () => {
    const runs = Array.from({ length: 8 }, () => freshRun(force(), undefined, false));
    expect(new Set(runs.map((r) => r.seed)).size).toBe(runs.length);
    expect(new Set(runs.map(look)).size).toBeGreaterThan(1);
  });

  it("so does a Weekly Siege, which still plays this week's siege", () => {
    const runs = Array.from({ length: 8 }, () => freshRun(force(), undefined, true));
    expect(new Set(runs.map((r) => r.seed)).size).toBe(runs.length);
    expect(new Set(runs.map(look)).size).toBeGreaterThan(1);
    expect(new Set(runs.map((r) => r.siege)).size).toBe(1);
  });
});
