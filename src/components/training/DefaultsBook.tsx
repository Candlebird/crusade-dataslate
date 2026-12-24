import type { DefaultRecipeDef } from '../../rules/downtimeData';
import { SHARD_TYPES } from '../../rules/downtimeData';
import { defaultsFor, gradeName, perfectsFor, type TrainingRun } from '../../rules/training';
import type { Combine } from '../../rules/training/combine';
import { CombineButtons, type CombineActs } from './CombineList';
import { PinButton } from './GoalStrip';
import { countable, defaultProgress, kept, slotNote } from './recipeView';
import { ShardBadge } from './ShardBadge';

export interface DefaultsBookProps extends CombineActs {
  run: TrainingRun;
  /** The run changed (a pin). */
  onChange: () => void;
}

/**
 * The default towers (emplacements.ts): fixed Shard sets of exact grades, any number of each, weaker than a unit and
 * never levelled; and the Perfects, built the same way. Ready ones first with a Build button; the rest folded away. Shards on the map glow in their slots.
 */
export function DefaultsBook({ run, onChange, ...acts }: DefaultsBookProps) {
  const ready = new Map(acts.combos.flatMap((c) => (c.def ? [[c.def, c] as const] : [])));
  const shards = countable(run);
  const all = defaultsFor(run);
  const perfects = perfectsFor(run);
  const row = (d: DefaultRecipeDef) => (
    <DefaultRow key={d.key} run={run} onChange={onChange} d={d} progress={defaultProgress(d, shards)} c={ready.get(d.key)} {...acts} />
  );
  return (
    <div className="training-defaults">
      <div className="training-panel-title">
        <b>Defences</b> <span className="muted">· exact Shards · {ready.size} ready</span>
      </div>
      {[...perfects, ...all].filter((d) => ready.has(d.key)).map(row)}
      <details className="training-defaults-fold">
        <summary className="muted">All defences ({all.length})</summary>
        {all.filter((d) => !ready.has(d.key)).map(row)}
      </details>
      <details className="training-defaults-fold">
        <summary className="muted">Perfects ({perfects.length})</summary>
        <div className="muted">Fuse two alike Pristine Shards into a Perfect, then two Perfects of different types into one tower.</div>
        {perfects.filter((d) => !ready.has(d.key)).map(row)}
      </details>
    </div>
  );
}

function DefaultRow({ run, onChange, d, progress, c, ...acts }: {
  run: TrainingRun;
  onChange: () => void;
  d: DefaultRecipeDef;
  progress: ReturnType<typeof defaultProgress>;
  /** Its combine, when it is ready. */
  c?: Combine;
} & CombineActs) {
  const met = progress.filter(kept).length;
  return (
    <div className={`training-recipe${c ? ' ready' : ''}${acts.crafting?.c.def === d.key ? ' active' : ''}`}>
      <PinButton run={run} goalKey={`def:${d.key}`} name={d.name} onChange={onChange} />
      <span className="training-recipe-body">
        <span className="training-recipe-name">{d.name} <span className="muted">· {met}/{d.slots.length}</span></span>
        <span className="training-recipe-slots">
          {d.slots.map(([type, grade], i) => (
            <span key={i} data-tip={`${gradeName(grade as 1)} ${SHARD_TYPES[type].name}, exactly${slotNote(progress[i])}`}>
              <ShardBadge type={type} grade={grade as 1} size={18} faded={!progress[i]} fresh={!!progress[i]?.draft} glow={kept(progress[i])} />
            </span>
          ))}
        </span>
        <span className="training-recipe-need muted">{d.text}</span>
      </span>
      {c && <CombineButtons c={c} {...acts} />}
    </div>
  );
}
