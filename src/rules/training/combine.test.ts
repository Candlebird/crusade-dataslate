import { describe, expect, it } from 'vitest';
import { SHARD_TYPES } from '../downtimeData';
import { boardKey, combine, combineNow, coverage, rewind, rivals, usedUp } from './combine';
import { DEFAULTS } from './emplacements';
import { gradeName, shardPiece } from './shards';
import { blankRun } from './testRun';
import type { Grade, ShardPiece, TrainingRun } from './types';

// What can be combined right now, where it would stand, and taking it back.

/** A run at the keep step: these draft Shards, and these kept ones, along a row on the way to the base. */
function atKeep(draft: [ShardPiece['type'], Grade][], kept: [ShardPiece['type'], Grade][] = []): TrainingRun {
  const run = blankRun();
  const put = ([t, g]: [ShardPiece['type'], Grade], i: number, d: boolean) => shardPiece(run.nextId++, { x: 4 + 5 * i, y: d ? 40 : 46 }, t, g, d);
  run.pieces = [...draft.map((s, i) => put(s, i, true)), ...kept.map((s, i) => put(s, i, false))];
  run.draft = { step: 'keep', hand: [], placed: run.pieces.filter((p) => (p as ShardPiece).draft).map((p) => p.id) };
  return run;
}
const barricade = DEFAULTS[0];
const slots = barricade.slots as [ShardPiece['type'], Grade][];

describe('what can be combined now', () => {
  it('lists alike draft Shards once a grade, with every Shard it may stand on', () => {
    const run = atKeep([['swift', 1], ['swift', 1], ['swift', 1], ['swift', 1], ['breach', 2]]);
    const merges = combineNow(run, []).filter((c) => c.kind === 'merge');
    expect(merges.map((c) => c.name)).toEqual([3, 2].map((g) => `${gradeName(g as Grade)} ${SHARD_TYPES.swift.name}`));
    expect(merges.map((c) => [c.merge!.n, c.merge!.grade])).toEqual([[4, 3], [2, 2]]);
    for (const c of merges) {
      expect(c.spots).toHaveLength(4);
      expect(c.keeps).toBe(true);
      expect(usedUp(run, c)).toHaveLength(c.merge!.n);
    }
  });

  it('preselects the spot that covers the most of the enemies’ way', () => {
    const run = atKeep([['firepower', 1], ['firepower', 1], ['breach', 1]]);
    const [c] = combineNow(run, []).filter((x) => x.kind === 'merge');
    const v = c.spots.map((id) => { const p = run.pieces.find((x) => x.id === id)!; return coverage(run, shardPiece(id, p, 'firepower', 2, false)); });
    expect(c.at).toBe(c.spots[v.indexOf(Math.max(...v))]);
  });

  it('builds a defence on any of its Shards and uses up the rest, as the rules do', () => {
    const run = atKeep([['swift', 5]], slots);
    const c = combineNow(run, []).find((x) => x.def === barricade.key)!;
    expect(c).toMatchObject({ kind: 'defence', name: barricade.name, keeps: false });
    const at = c.spots[c.spots.length - 1];
    combine(run, [], c, at);
    expect(run.pieces.find((p) => p.id === at)).toMatchObject({ kind: 'default', name: barricade.name });
    expect(c.spots.filter((id) => run.pieces.find((p) => p.id === id)!.kind === 'rubble')).toHaveLength(slots.length - 1);
    expect(run.draft.step).toBe('keep');
  });

  it('says a combine is this draft’s keep when it uses one of its Shards', () => {
    const run = atKeep([slots[0]], slots.slice(1));
    const c = combineNow(run, []).find((x) => x.def === barricade.key)!;
    expect(c.keeps).toBe(true);
    combine(run, [], c);
    expect(run.draft.step).toBe('done');
  });

  it('names the others that want the same kept Shards', () => {
    const run = atKeep([['swift', 1]], [['blast', 6], ['breach', 6], ['swift', 6]]);
    const all = combineNow(run, []).filter((c) => c.kind === 'defence');
    expect(all).toHaveLength(3);
    expect(rivals(run, all[0], all)).toHaveLength(2);
  });

  it('does not warn when a spare alike Shard would do for the other', () => {
    const run = atKeep([['swift', 1]], [['blast', 6], ['breach', 6], ['swift', 6], ['blast', 6], ['breach', 6]]);
    const all = combineNow(run, []).filter((c) => c.kind === 'defence');
    const bb = all.find((c) => c.def === 'combined-breach-blast' || c.def === 'combined-blast-breach')!;
    // Another Blast and another Breach are left for the two that want one.
    expect(rivals(run, bb, all)).toEqual([]);
    // The one Swift is wanted by both of its own.
    const swift = all.filter((c) => c.def!.includes('swift'));
    expect(rivals(run, swift[0], all).map((c) => c.key)).toEqual([swift[1].key]);
  });

  it('is empty during a wave', () => {
    expect(combineNow({ ...atKeep([['swift', 1], ['swift', 1]]), phase: 'wave' }, [])).toEqual([]);
  });

  it('takes a combine back whole', () => {
    const run = atKeep([['swift', 1], ['swift', 1], ['breach', 2]]);
    const was = JSON.stringify(run);
    const key = boardKey(run);
    const back = rewind(run);
    combine(run, [], combineNow(run, []).find((c) => c.kind === 'merge')!);
    run.report = { w: 1, through: [] };
    expect(boardKey(run)).not.toBe(key);
    back();
    expect(JSON.stringify(run)).toBe(was);
    expect(boardKey(run)).toBe(key);
  });
});
