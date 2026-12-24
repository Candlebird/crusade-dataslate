import type { EmblemLayer } from '../../model/types';
import { SHARD_TYPES } from '../../rules/downtimeData';
import { gradeName, type TrainingRun } from '../../rules/training';
import { usedUp } from '../../rules/training/combine';
import { goalNeeds, goalOf, setGoal } from '../../rules/training/goal';
import { EmblemBadge } from '../Emblem';
import { Icon } from '../Icon';
import { CombineButtons, type CombineActs } from './CombineList';
import { countable, kept, recipeProgress, slotNote } from './recipeView';
import { ShardBadge } from './ShardBadge';

/** The pinned recipe, in view whatever tab is open: the Shards it has (bright), those this draft could give (pulsing)
 *  and those still missing (dim), and its button once it is ready. */
export function GoalStrip({ run, portraits, onChange, ...acts }: { run: TrainingRun; portraits: Record<string, EmblemLayer[]>; onChange: () => void } & CombineActs) {
  const goal = goalOf(run);
  if (!goal) return null;
  const portrait = goal.unitId ? portraits[goal.unitId] : undefined;
  const slots = recipeProgress(goal, countable(run));
  const need = goalNeeds(run, goal);
  // Like the list of what can be combined, its button waits for the draft's keep, unless it takes two of the draft's Shards.
  const c = acts.combos.find((x) => x.key === goal.key && (run.draft.step === 'done' || usedUp(run, x).filter((p) => p.draft).length > 1));
  return (
    <div className={`training-goal${c ? ' ready' : ''}`} aria-label="Pinned recipe">
      <button className="training-pin on" aria-label={`Unpin ${goal.name}`} data-tip="Unpin it" onClick={() => { setGoal(run, undefined); onChange(); }}><Icon name="l:star" /></button>
      {portrait && <EmblemBadge emblem={portrait} size={22} />}
      <span className="training-goal-body">
        <b>{goal.name}</b>
        <span className="training-goal-need muted">
          {c ? 'Ready' : !need.length ? 'All its Shards are kept' : need.length > 2 ? `${need.length} Shards to go` : `Needs ${need.map((s) => `${gradeName(s.grade)} ${SHARD_TYPES[s.type].name}`).join(' and ')}`}
        </span>
      </span>
      {c ? <CombineButtons c={c} {...acts} /> : (
        <span className="training-recipe-slots">
          {goal.slots.map((s, i) => (
            <span key={i} data-tip={`${gradeName(s.grade)} ${SHARD_TYPES[s.type].name}${slotNote(slots[i]) || ' (missing)'}`}>
              <ShardBadge type={s.type} grade={s.grade} size={18} faded={!slots[i]} fresh={!!slots[i]?.draft} glow={kept(slots[i])} />
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

/** The star on a recipe's row: pins it (instead of any other), or unpins it. */
export function PinButton({ run, goalKey, name, onChange }: { run: TrainingRun; goalKey: string; name: string; onChange: () => void }) {
  const on = run.goal === goalKey;
  return (
    <button
      className={`training-pin${on ? ' on' : ''}`} aria-pressed={on} aria-label={`Pin ${name}`}
      data-tip={on ? 'Unpin it' : 'Pin it: it stays in view, and draft Shards that help it get a star. Free.'}
      onClick={() => { setGoal(run, on ? undefined : goalKey); onChange(); }}
    >
      <Icon name="l:star" />
    </button>
  );
}
