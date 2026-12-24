import type { ReactNode } from 'react';
import type { EmblemLayer } from '../../model/types';
import { SHARD_TYPES } from '../../rules/downtimeData';
import { gradeName, type TrainingRun } from '../../rules/training';
import { rivals, usedUp, type Combine } from '../../rules/training/combine';
import { goalOf, helpsGoal, setsBack, type Goal } from '../../rules/training/goal';
import { SIGNATURES } from '../../rules/training/specs';
import { ROLES } from '../../rules/warpath/data';
import type { SquadRole } from '../../rules/warpath/types';
import { EmblemBadge } from '../Emblem';
import { Icon } from '../Icon';
import { hintText, keepHints } from './keepHints';
import { ShardBadge } from './ShardBadge';

/** A combine whose spot is being chosen on the map. */
export interface Crafting { c: Combine }

/** What the lists of combines need from the shell. */
export interface CombineActs {
  /** Everything that can be combined now (combine.ts). */
  combos: Combine[];
  crafting: Crafting | null;
  /** Combine it at once, on its preselected Shard. */
  onCombine: (c: Combine, role?: SquadRole) => void;
  /** Choose its spot on the map instead (null: never mind). */
  onSpot: (c: Crafting | null) => void;
  /** Light these pieces on the map, and mark the one it would stand on (null: none). */
  onFocus?: (ids: number[] | null, at?: number) => void;
}

/** More rows than this fold away. */
const SHOWN = 4;

/** Everything that can be combined right now, each with what it uses up and one button that does it. */
export function CombineList({ run, portraits, ...acts }: { run: TrainingRun; portraits: Record<string, EmblemLayer[]> } & CombineActs) {
  const goal = goalOf(run);
  const wanted = (c: Combine) => Number(isWanted(run, goal, c));
  // What the pinned recipe wants comes first.
  const combos = [...acts.combos].sort((a, b) => wanted(b) - wanted(a));
  if (!combos.length) return null;
  const row = (c: Combine) => <CombineRow key={c.key} run={run} c={c} portrait={c.unitId ? portraits[c.unitId] : undefined} {...acts} />;
  return (
    <div className="training-combine" aria-label="Can be combined now">
      <div className="training-panel-title"><b>Combine now</b> <span className="muted">· {combos.length} ready, glowing on the map</span></div>
      {combos.some((c) => c.keeps) && <div className="training-combine-note muted">Using a numbered Shard is your keep: the draft’s others turn to rubble.</div>}
      {combos.slice(0, SHOWN).map(row)}
      {combos.length > SHOWN && (
        <details className="training-fold">
          <summary>{combos.length - SHOWN} more</summary>
          <div className="training-combine-more">{combos.slice(SHOWN).map(row)}</div>
        </details>
      )}
    </div>
  );
}

/** Is this the pinned recipe, or a Shard it still needs? */
const isWanted = (run: TrainingRun, goal: Goal | undefined, c: Combine) =>
  !!goal && (goal.key === c.key || (!!c.merge && helpsGoal(run, goal, c.merge.type, c.merge.grade)));

function CombineRow({ run, c, portrait, ...acts }: { run: TrainingRun; c: Combine; portrait?: EmblemLayer[] } & CombineActs) {
  const { crafting, combos, onFocus } = acts;
  const uses = usedUp(run, c);
  const clash = rivals(run, c, combos);
  const hint = c.merge ? keepHints(run, c.merge.type, c.merge.grade)[0] : undefined;
  const goal = goalOf(run);
  const wanted = isWanted(run, goal, c);
  const costs = goal && goal.key !== c.key && setsBack(run, goal, uses.filter((p) => !p.draft));
  const light = () => onFocus?.(uses.map((p) => p.id), c.at);
  return (
    <div className={`training-combine-row${crafting?.c.key === c.key ? ' active' : ''}`} onMouseEnter={light} onMouseLeave={() => onFocus?.(null)}>
      <span className="training-combine-what">
        <span className="training-combine-name">
          {portrait ? <EmblemBadge emblem={portrait} size={22} /> : c.merge && <ShardBadge type={c.merge.type} grade={c.merge.grade} size={20} quiet />}
          {wanted && <Icon name="l:star" className="training-star" title={goal!.key === c.key ? 'Your pinned recipe' : 'Your pinned recipe needs it'} />}
          <b>{c.name}</b>
          {hint && <span className="training-combine-for">→ {hintText(hint)}</span>}
        </span>
        <span className="training-combine-uses">
          <span className="muted">Uses</span>
          {uses.map((p) => {
            const n = run.draft.placed.indexOf(p.id) + 1;
            return (
              <span key={p.id} className="training-combine-use" data-tip={`${gradeName(p.grade)} ${SHARD_TYPES[p.type].name}${n ? `, #${n} on the map` : ', kept'}`}>
                <ShardBadge type={p.type} grade={p.grade} size={17} quiet />{n > 0 && <i>{n}</i>}
              </span>
            );
          })}
        </span>
        {costs && <span className="training-combine-note warn">Uses up a Shard your pinned {goal.name} needs.</span>}
        {!costs && clash.length > 0 && <span className="training-combine-note warn">Takes a Shard that {clash.map((o) => o.name).join(' and ')} {clash.length === 1 ? 'needs' : 'need'}.</span>}
      </span>
      <CombineButtons c={c} {...acts} />
    </div>
  );
}

/** Combine in one tap on the preselected Shard, or choose the spot first. A hybrid has a button a class. */
export function CombineButtons({ c, crafting, onCombine, onSpot }: { c: Combine } & CombineActs): ReactNode {
  if (crafting?.c.key === c.key) return <span className="training-recipe-crafting">Pick its spot…</span>;
  const verb = c.kind === 'unit' ? 'Craft' : c.kind === 'defence' ? 'Build' : 'Combine';
  const roles: (SquadRole | undefined)[] = c.roles ?? [undefined];
  return (
    <span className={`training-combine-acts${c.roles ? ' many' : ''}`}>
      {roles.map((role) => (
        <button key={role ?? 'go'} className="primary" onClick={() => onCombine(c, role)}
          data-tip={role ? `${SIGNATURES[role].name}. ${SIGNATURES[role].text}` : 'Stands on the Shard that covers the most of the enemies’ way. You can undo it.'}>
          {role ? `${verb}: ${ROLES[role].name}` : verb}
        </button>
      ))}
      {c.spots.length > 1 && <button onClick={() => onSpot({ c })} data-tip="Choose which of its Shards it stands on">Spot</button>}
    </span>
  );
}

/** On a tapped Shard's card: what it can become right there. */
export function CombineHere({ run, id, combos, onCombine }: {
  run: TrainingRun; id: number; combos: Combine[]; onCombine: (c: Combine, role: SquadRole | undefined, at: number) => void;
}) {
  return (
    <>
      {combos.filter((c) => c.spots.includes(id)).map((c) => (c.roles ?? [undefined]).map((role) => (
        <button key={`${c.key}${role ?? ''}`} className="primary" onClick={() => onCombine(c, role, id)}>
          {c.name}{role ? ` (${ROLES[role].name})` : ''} here
          <span className="training-here-uses">{usedUp(run, c, id).map((p) => <ShardBadge key={p.id} type={p.type} grade={p.grade} size={14} quiet />)}</span>
        </button>
      )))}
    </>
  );
}
