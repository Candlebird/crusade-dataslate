import { TRAINING, type TrainingEnemyKind } from '../downtimeData';
import type { SquadRole } from '../warpath/types';
import { rand, type Rng } from './rng';
import type { RecipeSlot, ShardPiece, TrainingRun } from './types';

// Pinning a recipe (the game calls it a sure Shard; the free pin is goal.ts): credits now (more each wave) for a next draft that holds one of the Shards a chosen unit still
// needs. One draft, then it's gone. And the soft counters: which classes answer which Echoes
// (TRAINING.counters), for the wave preview and the bot's planner.

const P = TRAINING.pin;

/** What a pin costs now: base + perWave × the wave. */
export const pinCost = (run: TrainingRun): number => Math.round(P.base + P.perWave * run.wave);

/** Why recipe `unitId` can't be pinned now, or null. */
export function pinProblem(run: TrainingRun, unitId: string): string | null {
  if (run.phase !== 'build') return 'Pins are bought between waves.';
  if (!run.recipes.some((r) => r.unitId === unitId)) return 'That unit has no recipe.';
  if (run.crafted.includes(unitId)) return 'Already crafted this run.';
  if (run.pin) return run.pin === unitId ? 'Already pinned for the next draft.' : 'One sure Shard a draft.';
  if (run.credits < pinCost(run)) return 'Not enough credits.';
  return null;
}

/** Pin recipe `unitId`: the next draft holds one of its missing Shards. Throws on a problem. */
export function pinRecipe(run: TrainingRun, unitId: string): void {
  const why = pinProblem(run, unitId);
  if (why) throw new Error(why);
  run.credits -= pinCost(run);
  run.pin = unitId;
  run.log.push(`Sure Shard for ${run.recipes.find((r) => r.unitId === unitId)!.name}: the next draft holds one it needs.`);
}

/** The slots of a recipe no Shard on the map fills yet (each Shard counted once, exact type and grade). */
export function missingSlots(slots: RecipeSlot[], shards: ShardPiece[]): RecipeSlot[] {
  const used = new Set<number>();
  return slots.filter((s) => {
    const p = shards.find((x) => !used.has(x.id) && x.type === s.type && x.grade === s.grade);
    if (p) used.add(p.id);
    return !p;
  });
}

/** The Shard a pinned draft is sure to hold: one of the pinned recipe's missing Shards, rolled on `r` (any of its
 *  slots when none is missing), or undefined with no pin. */
export function pinnedShard(run: TrainingRun, r: Rng): RecipeSlot | undefined {
  const recipe = run.pin ? run.recipes.find((x) => x.unitId === run.pin) : undefined;
  if (!recipe) return undefined;
  const shards = run.pieces.filter((p): p is ShardPiece => p.kind === 'shard');
  const need = missingSlots(recipe.slots, shards);
  const from = need.length ? need : recipe.slots;
  return from[Math.floor(rand(r) * from.length)];
}

/** How well class `role` answers what is coming: one for each of `waves` (each a list of its kinds, a flying wave's
 *  'flyers') it counters. */
export function counterScore(role: SquadRole, waves: (TrainingEnemyKind | 'flyers')[][]): number {
  return waves.reduce((n, kinds) => n + (kinds.some((k) => TRAINING.counters[k]?.includes(role)) ? 1 : 0), 0);
}
