import { defaultsFor, perfectsFor, shardsOnMap, type Grade, type ShardPiece, type TrainingRun } from '../../rules/training';
import { defaultProgress, recipeProgress } from './recipeView';

/** A recipe or default a kept Shard moves on: its name, and its slots met after the keep, of all. */
export interface KeepHint { name: string; have: number; need: number }

/** What keeping a `type` Shard at `grade` moves on: each open recipe (then default, then Perfect) it fills a slot of that the kept
 *  Shards don't fill already, with how many of its slots are met then. */
export function keepHints(run: TrainingRun, type: ShardPiece['type'], grade: Grade): KeepHint[] {
  const kept = shardsOnMap(run, false);
  const after = [...kept, { id: -1, kind: 'shard', x: -9, y: -9, type, grade, draft: false } as ShardPiece];
  const met = (xs: unknown[]) => xs.filter(Boolean).length;
  const out: KeepHint[] = [];
  for (const r of run.recipes) {
    if (run.crafted.includes(r.unitId)) continue;
    const have = met(recipeProgress(r, after));
    if (have > met(recipeProgress(r, kept))) out.push({ name: r.name, have, need: r.slots.length });
  }
  for (const d of [...defaultsFor(run), ...perfectsFor(run)]) {
    const have = met(defaultProgress(d, after));
    if (have > met(defaultProgress(d, kept))) out.push({ name: d.name, have, need: d.slots.length });
  }
  return out;
}

export const hintText = (h: KeepHint) => `${h.name} (${h.have}/${h.need})`;
