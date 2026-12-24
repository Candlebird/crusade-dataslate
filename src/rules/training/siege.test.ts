import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Unit } from '../../model/types';
import { applySelection, normalizeBook } from '../../armyforge/book';
import { unitFromCatalog } from '../../model/factory';
import { TRAINING, TRAINING_ENEMIES } from '../downtimeData';
import { finalePlan } from './finale';
import { modeHpAt } from './modes';
import { rand } from './rng';
import { createRun } from './run';
import { drawDraft } from './shards';
import { siegeFinal, siegeScore } from './siege';
import { isBossWave, planWave } from './waves';
import type { RunMode, TrainingRun } from './types';

// The Weekly Siege: the week fixes the enemies (scaled by a force's points), every attempt rolls its own cover and
// drafts, and nothing of the campaign or the force's Drill Honours comes along.

const bookForce = (file: string): Unit[] => {
  const book = normalizeBook(JSON.parse(readFileSync(file, 'utf8')));
  return book.units.map((cu) => unitFromCatalog(cu, applySelection(cu, {}), book));
};
const VOID = bookForce('armies/void-echoes.gf.json').slice(0, 8);
const BEASTS = bookForce('armies/large-alien-beasts.gf.json').slice(0, 8);
const WEEK = TRAINING.siege.checksFrom;
const NEXT = '2026-W46';
const WAVES = Array.from({ length: siegeFinal(WEEK) }, (_, i) => i + 1);

const siege = (units: Unit[], seed: number, week = WEEK, mode?: RunMode) => createRun('f', units, seed, undefined, undefined, { siege: week, mode });
/** Every wave of a siege as planned. */
const plans = (run: TrainingRun) => WAVES.map((w) => planWave(run, w));
/** Which kinds come on each wave, and whether they fly. */
const kinds = (run: TrainingRun) => plans(run).map((ps) => [...new Set(ps.map((p) => `${p.kind}${p.flies ? ' flying' : ''}`))].sort());
const isBoss = (kind: keyof typeof TRAINING_ENEMIES) => TRAINING_ENEMIES[kind].spawn === 'boss';

describe('a Weekly Siege\'s enemies', () => {
  it('are the same on every attempt, to the last wave, whatever the run has rolled', () => {
    const a = siege(VOID, 1);
    const b = siege(VOID, 2);
    for (let i = 0; i < 37; i++) rand(b);
    expect(plans(b)).toEqual(plans(a));
  });

  it('are of the same kinds for every force, and change with the week', () => {
    expect(kinds(siege(BEASTS, 2))).toEqual(kinds(siege(VOID, 1)));
    expect(kinds(siege(VOID, 1, NEXT))).not.toEqual(kinds(siege(VOID, 1)));
  });

  it('have more wounds for a bigger force, but never by more than its points', () => {
    const a = siege(VOID, 1);
    const big = siege(VOID, 1);
    big.power = a.power * 2;
    const hp = (r: TrainingRun, w: number) => planWave(r, w).reduce((n, s) => n + s.hp, 0);
    for (const w of [5, 8, 15, 29]) {
      expect(hp(big, w), `wave ${w}`).toBeGreaterThan(hp(a, w));
      expect(hp(big, w), `wave ${w}`).toBeLessThanOrEqual(hp(a, w) * 2.05);
    }
  });

  it('only gain wounds on Hard and Insane; the colossus is the same in every mode', () => {
    const normal = plans(siege(VOID, 1));
    for (const mode of ['hard', 'insane'] as const) {
      const run = siege(VOID, 1, WEEK, mode);
      plans(run).forEach((ps, i) => {
        const w = i + 1;
        expect(ps.map((p) => [p.kind, p.at, p.flies])).toEqual(normal[i].map((p) => [p.kind, p.at, p.flies]));
        ps.forEach((p, k) => { if (!isBoss(p.kind)) expect(p.hp).toBeCloseTo(normal[i][k].hp * modeHpAt(run, w)); });
      });
      run.wave = siegeFinal(WEEK);
      expect(isBossWave(run.wave)).toBe(true);
      expect(finalePlan(run, planWave(run, run.wave)).map((p) => p.hp)).toEqual([TRAINING.finale.siegeHp]);
    }
  });
});

describe('a Weekly Siege attempt', () => {
  it('rolls its own cover and drafts from its seed, the same again for the same seed', () => {
    const a = siege(VOID, 1);
    const look = (r: TrainingRun) => {
      r.wave = 6;
      const first = r.draft.hand;
      drawDraft(r);
      return { cover: r.cover, first, later: r.draft.hand };
    };
    const seen = look(a);
    expect(look(siege(VOID, 1))).toEqual(seen);
    const other = look(siege(VOID, 2));
    expect(other.cover).not.toEqual(seen.cover);
    expect(other.first).not.toEqual(seen.first);
    expect(other.later).not.toEqual(seen.later);
  });

  it('has no nemesis, no Nexus and no Drill limits', () => {
    const a = siege(VOID, 1);
    expect(a.nemesis).toBeUndefined();
    expect(a.nexus).toBeUndefined();
    expect(a.drill).toBeUndefined();
  });

  it('scores the wave it fell on, or the last cleared if it never fell', () => {
    const a = siege(VOID, 1);
    expect(siegeScore({ ...a, wave: 9, cleared: 8 })).toBe(9);
    expect(siegeScore({ ...a, wave: 30, cleared: 30 })).toBe(30);
  });
});
