import { describe, expect, it } from 'vitest';
import { TRAINING } from '../downtimeData';
import { counterScore, leanDraw, missingSlots, pinCost, pinProblem, pinRecipe } from './pin';
import { drawDraft } from './shards';
import { blankRun } from './testRun';
import { planFor, previewWaves, themeOf } from './waves';
import { waveTheme } from './waveKinds';
import { levelCap } from './economy';
import type { Recipe, ShardPiece } from './types';

// Pass 2's choices: pinning a recipe, the waves ahead (themed, then mixed), soft counters and the level caps.

const recipe: Recipe = { unitId: 'u1', name: 'Squad', points: 120, slots: [{ type: 'firepower', grade: 2 }, { type: 'command', grade: 3 }] };
const withRecipe = () => {
  const run = blankRun(5);
  run.recipes = [recipe];
  run.credits = 500;
  run.wave = 4;
  return run;
};

describe('pinning a recipe', () => {
  it('costs more each wave, one a draft, and only for an uncrafted recipe', () => {
    const run = withRecipe();
    expect(pinCost(run)).toBe(Math.round(TRAINING.pin.base + TRAINING.pin.perWave * 4));
    run.wave = 10;
    expect(pinCost(run)).toBeGreaterThan(Math.round(TRAINING.pin.base + TRAINING.pin.perWave * 4));
    pinRecipe(run, 'u1');
    expect(run.pin).toBe('u1');
    expect(pinProblem(run, 'u1')).toMatch(/Already pinned/);
    run.pin = undefined;
    run.crafted = ['u1'];
    expect(pinProblem(run, 'u1')).toMatch(/Already crafted/);
  });

  it('leans a draft toward the Shards still missing, then is used up', () => {
    const run = withRecipe();
    const on: ShardPiece = { id: 1, x: 0, y: 0, kind: 'shard', type: 'firepower', grade: 2, draft: false } as ShardPiece;
    run.pieces = [on];
    expect(missingSlots(recipe.slots, [on])).toEqual([{ type: 'command', grade: 3 }]);
    run.pin = 'u1';
    let leaned = 0;
    for (let i = 0; i < 400; i++) {
      const s = leanDraw(run, run);
      if (s) { leaned++; expect(s).toEqual({ type: 'command', grade: 3 }); }
    }
    expect(leaned / 400).toBeGreaterThan(TRAINING.pin.lean * 0.6);
    expect(leaned / 400).toBeLessThan(TRAINING.pin.lean * 1.4);
    drawDraft(run);
    expect(run.pin).toBeUndefined();
  });
});

describe('the waves ahead', () => {
  it('come themed (one kind) early and two kinds mixed from wave.mix.from; a flying wave stays one', () => {
    for (let s = 1; s < 30; s++) {
      expect(waveTheme({ rng: s }, TRAINING.wave.mix.from - 1, false)).toHaveLength(1);
      expect(waveTheme({ rng: s }, TRAINING.wave.mix.from + 1, false)).toHaveLength(2);
      expect(waveTheme({ rng: s }, TRAINING.wave.mix.from + 1, true)).toHaveLength(1);
    }
  });

  it('a mixed wave brings both its kinds', () => {
    const plans = planFor({ rng: 3 }, 1500, 13, TRAINING.finale.from, ['swarm', 'carapace']);
    expect(new Set(plans.map((p) => p.kind))).toEqual(new Set(['swarm', 'carapace']));
  });

  it('the preview shows the next three, and what it shows for a wave is what that wave brings', () => {
    const run = withRecipe();
    run.power = 1500;
    const ahead = previewWaves(run);
    expect(ahead.map((a) => a.w)).toEqual([5, 6, 7]);
    for (const { w, plans } of ahead) {
      const kinds = new Set(plans.filter((p) => p.kind !== 'lord').map((p) => p.kind));
      expect(kinds).toEqual(new Set(themeOf(run, w)));
    }
    // Rolling the run's dice (a fight, a draft) changes nothing about what comes.
    const before = ahead.map((a) => themeOf(run, a.w));
    run.rng = 987654;
    expect(ahead.map((a) => themeOf(run, a.w))).toEqual(before);
  });
});

describe('soft counters and level caps', () => {
  it('every kind and flyers name the classes that counter them', () => {
    for (const k of [...Object.keys(TRAINING.wave.kinds), 'lord', 'flyers'] as const) expect(TRAINING.counters[k as keyof typeof TRAINING.counters].length).toBeGreaterThan(0);
    expect(counterScore('artillery', [['swarm'], ['carapace'], ['swarm', 'brute']])).toBe(2);
  });

  it('a cheap unit has the lowest level cap, so it fades late', () => {
    expect(levelCap(60)).toBeLessThan(levelCap(180));
    expect(levelCap(180)).toBeLessThan(levelCap(500));
  });
});
