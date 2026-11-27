import { describe, expect, it } from 'vitest';
import { newForce } from '../../model/factory';
import { FAIR_FORCES } from '../../rules/training/testForces';
import { planWave } from '../../rules/training/waves';
import { freshRun } from './freshRun';

// Every Training run rolls new dice for its cover and drafts. A regular run's waves come from its own seed too; the
// Weekly Siege's from the week's, so every attempt meets the same enemies.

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

  it("a Weekly Siege meets the same enemies every attempt; a regular run doesn't", () => {
    const waves = (r: ReturnType<typeof freshRun>) => JSON.stringify([1, 5, 10, 20].map((w) => planWave(r, w).map((p) => [p.kind, p.elite ?? false, p.hp, p.flies])));
    const sieges = Array.from({ length: 4 }, () => freshRun(force(), undefined, true));
    expect(new Set(sieges.map(waves)).size).toBe(1);
    const regular = Array.from({ length: 4 }, () => freshRun(force(), undefined, false));
    expect(new Set(regular.map(waves)).size).toBeGreaterThan(1);
  });
});
