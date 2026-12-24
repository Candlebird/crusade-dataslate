import { shardsOnMap } from './board';
import { defaultByKey, defaultHidden } from './emplacements';
import { missingSlots } from './pin';
import type { Unit } from '../../model/types';
import type { Grade, RecipeSlot, ShardPiece, TrainingRun } from './types';

// The recipe the player is after: pinned on the run (run.goal, a Combine key: "unit:<id>" or "def:<key>"), free, and
// for show only. It keeps the Shards it has and still needs in view and marks the draft Shards that help; no rule and no
// dice read it. (pin.ts is the other thing: credits for one sure Shard in the next draft.)

export interface Goal {
  key: string;
  name: string;
  unitId?: string;
  slots: RecipeSlot[];
}

/** The pinned recipe, or undefined: none, or it is done or can't be made any more. */
export function goalOf(run: TrainingRun, units?: Unit[]): Goal | undefined {
  const [kind, id] = split(run.goal);
  if (kind === 'unit') {
    const r = run.recipes.find((x) => x.unitId === id);
    if (!r || run.crafted.includes(id) || (units && !units.some((u) => u.id === id))) return undefined;
    return { key: run.goal!, name: r.name, unitId: id, slots: r.slots };
  }
  const d = kind === 'def' ? defaultByKey(id) : undefined;
  if (!d || defaultHidden(run, d)) return undefined;
  return { key: run.goal!, name: d.name, slots: d.slots.map(([type, grade]) => ({ type, grade: grade as Grade })) };
}

const split = (key = ''): [string, string] => [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];

/** Pin a recipe by its key, or unpin it (undefined). */
export function setGoal(run: TrainingRun, key: string | undefined): void {
  if (key) run.goal = key;
  else delete run.goal;
}

/** Drop a pin that is done or can't be made any more. */
export function settleGoal(run: TrainingRun, units?: Unit[]): void {
  if (run.goal !== undefined && !goalOf(run, units)) delete run.goal;
}

/** The Shards the pinned recipe still needs, counting kept ones only. */
export const goalNeeds = (run: TrainingRun, goal: Goal): RecipeSlot[] => missingSlots(goal.slots, shardsOnMap(run, false));

/** Would a kept Shard of this type and grade move the pinned recipe on? */
export const helpsGoal = (run: TrainingRun, goal: Goal | undefined, type: ShardPiece['type'], grade: Grade): boolean =>
  !!goal && goalNeeds(run, goal).some((s) => s.type === type && s.grade === grade);

/** The draft Shards on the map that help the pinned recipe, kept as they are or a grade down, or combined with an alike
 *  one or three more (ids). */
export function helpers(run: TrainingRun, goal: Goal | undefined): Set<number> {
  const out = new Set<number>();
  if (!goal || run.phase !== 'build') return out;
  const need = goalNeeds(run, goal);
  const draft = shardsOnMap(run).filter((p) => p.draft);
  for (const p of draft) {
    const alike = draft.filter((o) => o.type === p.type && o.grade === p.grade).length;
    const grades = [p.grade, p.grade - 1, ...(alike >= 2 ? [p.grade + 1] : []), ...(alike >= 4 ? [p.grade + 2] : [])];
    if (need.some((s) => s.type === p.type && grades.includes(s.grade))) out.add(p.id);
  }
  return out;
}

/** Would using up these Shards leave the pinned recipe with fewer of its own than it has now? */
export function setsBack(run: TrainingRun, goal: Goal | undefined, uses: ShardPiece[]): boolean {
  if (!goal) return false;
  const ids = uses.map((p) => p.id);
  const left = shardsOnMap(run, false).filter((p) => !ids.includes(p.id));
  return missingSlots(goal.slots, left).length > goalNeeds(run, goal).length;
}
