import { describe, expect, it } from 'vitest';
import { combine, combineNow } from './combine';
import { DEFAULTS } from './emplacements';
import { goalNeeds, goalOf, helpers, helpsGoal, setGoal, setsBack, settleGoal } from './goal';
import { deserialize, serialize } from './save';
import { shardPiece } from './shards';
import { blankRun } from './testRun';
import type { Grade, ShardPiece, TrainingRun } from './types';

// The recipe the player is after: what it still needs, which draft Shards help it, and when the pin clears itself.

type S = [ShardPiece['type'], Grade];
function board(draft: S[], kept: S[] = []): TrainingRun {
  const run = blankRun();
  run.pieces = [...draft.map((s) => [s, true] as const), ...kept.map((s) => [s, false] as const)]
    .map(([[t, g], d], i) => shardPiece(run.nextId++, { x: 4 + 3 * i, y: 40 }, t, g, d));
  run.draft = { step: draft.length ? 'keep' : 'done', hand: [], placed: run.pieces.filter((p) => (p as ShardPiece).draft).map((p) => p.id) };
  run.recipes = [{ unitId: 'u1', name: 'Scouts', points: 100, slots: [{ type: 'swift', grade: 2 }, { type: 'breach', grade: 1 }] }];
  setGoal(run, 'unit:u1');
  return run;
}

describe('the pinned recipe', () => {
  it('counts kept Shards only, by exact type and grade', () => {
    const run = board([['breach', 1]], [['swift', 2], ['swift', 1]]);
    expect(goalOf(run)).toMatchObject({ name: 'Scouts', unitId: 'u1' });
    expect(goalNeeds(run, goalOf(run)!)).toEqual([{ type: 'breach', grade: 1 }]);
    expect(helpsGoal(run, goalOf(run), 'breach', 1)).toBe(true);
    expect(helpsGoal(run, goalOf(run), 'swift', 2)).toBe(false);
  });

  it('marks draft Shards that help as they are, a grade down or combined', () => {
    const marks = (draft: S[]) => { const run = board(draft); const h = helpers(run, goalOf(run)); return run.pieces.map((p) => h.has(p.id)); };
    expect(marks([['swift', 2], ['breach', 2], ['blast', 1], ['swift', 4]])).toEqual([true, true, false, false]);
    expect(marks([['swift', 1], ['swift', 1], ['vigor', 1]])).toEqual([true, true, false]);
    expect(marks([['swift', 1], ['vigor', 1]])).toEqual([false, false]);
    expect(helpers(board([['swift', 2]]), undefined).size).toBe(0);
  });

  it('warns only when a Shard it counts would go, not a spare one', () => {
    const run = board([], [['swift', 2], ['swift', 2], ['breach', 1]]);
    const [a, b, c] = run.pieces as ShardPiece[];
    expect(setsBack(run, goalOf(run), [a])).toBe(false);
    expect(setsBack(run, goalOf(run), [a, b])).toBe(true);
    expect(setsBack(run, goalOf(run), [c])).toBe(true);
  });

  it('clears itself when the unit is crafted, or has left the force or the run', () => {
    const run = board([]);
    settleGoal(run);
    expect(run.goal).toBe('unit:u1');
    run.crafted.push('u1');
    settleGoal(run);
    expect('goal' in run).toBe(false);
    const gone = board([]);
    settleGoal(gone, []);
    expect(gone.goal).toBeUndefined();
    const odd = board([]);
    setGoal(odd, 'nonsense');
    settleGoal(odd);
    expect(odd.goal).toBeUndefined();
  });

  it('pins a defence too, and is done once one is built', () => {
    const d = DEFAULTS[0];
    const run = board([], d.slots as S[]);
    run.recipes = [];
    setGoal(run, `def:${d.key}`);
    expect(goalOf(run)?.name).toBe(d.name);
    combine(run, [], combineNow(run, []).find((c) => c.def === d.key)!);
    expect(run.goal).toBeUndefined();
  });

  it('is saved with the run, and a run without one still loads', () => {
    const run = board([]);
    expect(deserialize(serialize(run))?.goal).toBe('unit:u1');
    setGoal(run, undefined);
    expect(deserialize(serialize(run))).toEqual(JSON.parse(JSON.stringify(run)));
  });
});
