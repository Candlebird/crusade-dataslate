import { SHARD_TYPES } from '../../rules/downtimeData';
import { gradeName, keepOptions, pieceById, type KeepOption, type ShardPiece, type TrainingRun } from '../../rules/training';
import { goalOf, helpers, helpsGoal } from '../../rules/training/goal';
import { Icon } from '../Icon';
import { hintText, keepHints } from './keepHints';
import { ShardBadge } from './ShardBadge';
import { usedUp, type Combine } from '../../rules/training/combine';

// The keep step as a table: a row for each Shard placed this draft (numbered as on the map), and a column each for
// keeping it as it is, combining alike ones into it, or keeping it a grade down (the last two are left out when no Shard
// has them). What the kept Shard makes with those already on the map comes after the keep (CombineList).

export interface KeepTableProps {
  run: TrainingRun;
  /** The piece picked on the map: its row is lit. */
  sel?: number | null;
  onFocus?: (ids: number[] | null) => void;
  onKeep: (o: KeepOption) => void;
  /** Everything that can be combined now, to say what is lost by keeping just one. */
  combos: Combine[];
  onRecipes?: () => void;
}

export function KeepTable({ run, sel, onFocus, onKeep, combos, onRecipes }: KeepTableProps) {
  const opts = keepOptions(run);
  const rows = run.draft.placed.map((id) => pieceById(run, id)).filter((p): p is ShardPiece => p?.kind === 'shard');
  const num = (id: number) => run.draft.placed.indexOf(id) + 1;
  const wanted = helpers(run, goalOf(run));
  const anyDown = opts.some((o) => o.down);
  const anyMerge = opts.some((o) => o.with.length);
  // Made of two or more of this draft's Shards: it can't wait until one is kept.
  const now = combos.filter((c) => !c.merge && usedUp(run, c).filter((p) => p.draft).length > 1);
  const take = (o: KeepOption) => {
    onFocus?.(null);
    onKeep(o);
  };
  return (
    <>
      <div className="training-panel-title"><b>Keep one</b> <span className="muted">· the rest turn to rubble</span></div>
      {now.length > 0 && (
        <div className="training-combine-note muted">
          {now.map((c) => c.name).join(' and ')} can only be made before you keep one: {now.length === 1 ? 'it takes' : 'they take'} two or more of these Shards.
          {onRecipes && <> <button className="training-link" onClick={onRecipes}>Open Recipes</button></>}
        </div>
      )}
      <div className={`training-keep-table${anyDown && anyMerge ? '' : anyDown || anyMerge ? ' two' : ' plain'}`} role="table" aria-label="Keep one">
        <div className="training-keep-head" role="row">
          <span role="columnheader">Shard</span><span role="columnheader">Keep</span>{anyMerge && <span role="columnheader">Combine</span>}{anyDown && <span role="columnheader">A grade down</span>}
        </div>
        {rows.map((p) => {
          const mine = opts.filter((o) => o.pieceId === p.id);
          const plain = mine.find((o) => !o.down && !o.with.length);
          const merge = mine.filter((o) => o.with.length).sort((a, b) => b.with.length - a.with.length)[0];
          const down = mine.find((o) => o.down);
          const cell = (o: KeepOption | undefined, verb: string, none: string) => (
            <KeepCell run={run} piece={p} opt={o} verb={verb} none={none} num={num} onTake={take} onFocus={onFocus} />
          );
          return (
            <div key={p.id} className={`training-keep-tr${sel === p.id ? ' lit' : ''}`} role="row">
              <span
                className="training-keep-num"
                role="rowheader"
                aria-label={`Shard ${num(p.id)}: ${gradeName(p.grade)} ${SHARD_TYPES[p.type].name}`}
                data-tip={`#${num(p.id)} on the map: ${gradeName(p.grade)} ${SHARD_TYPES[p.type].name}. ${SHARD_TYPES[p.type].text}`}
              >
                {num(p.id)} <ShardBadge type={p.type} grade={p.grade} size={20} />
                <span className="training-keep-type">{SHARD_TYPES[p.type].name}</span>
                {wanted.has(p.id) && <Icon name="l:star" className="training-star" title="Helps your pinned recipe" />}
              </span>
              {cell(plain, 'Keep', '')}
              {anyMerge && cell(merge, 'Combine', 'Needs an alike Shard (same type and grade) in this draft.')}
              {anyDown && cell(down, 'Keep a grade down', 'A Cracked Shard has no grade below.')}
            </div>
          );
        })}
      </div>
    </>
  );
}

function KeepCell({ run, piece, opt, verb, none, num, onTake, onFocus }: {
  run: TrainingRun;
  piece: ShardPiece;
  opt?: KeepOption;
  verb: string;
  /** Why there's no such option (its greyed cell's tooltip). */
  none: string;
  num: (id: number) => number;
  onTake: (o: KeepOption) => void;
  onFocus?: (ids: number[] | null) => void;
}) {
  if (!opt) {
    return <span role="cell" className="training-keep-cell off" data-tip={none || undefined}><span className="muted">—</span></span>;
  }
  const name = `${gradeName(opt.grade)} ${SHARD_TYPES[piece.type].name}`;
  const goal = goalOf(run);
  const helps = helpsGoal(run, goal, piece.type, opt.grade);
  // The pinned recipe's hint comes first.
  const hints = keepHints(run, piece.type, opt.grade).sort((a, b) => Number(b.name === goal?.name) - Number(a.name === goal?.name));
  const what = opt.with.length ? `Combine ${[piece.id, ...opt.with].map((id) => `#${num(id)}`).join(', ')} into a ${name}` : `${verb} #${num(piece.id)} as a ${name}`;
  const tip = `${what}.${hints.length ? ` Moves on ${hints.map(hintText).join(', ')}.` : ''}`;
  const light = () => onFocus?.([opt.pieceId, ...opt.with]);
  return (
    <button
      role="cell"
      className={`training-keep-cell${helps ? ' helps' : ''}`}
      data-tip={tip}
      aria-label={tip}
      onClick={() => onTake(opt)}
      onMouseEnter={light}
      onMouseLeave={() => onFocus?.(null)}
      onFocus={light}
      onBlur={() => onFocus?.(null)}
    >
      <span className="training-keep-text">
        <span className="training-keep-name">{helps && <Icon name="l:star" className="training-star" title="Your pinned recipe needs it" />} {gradeName(opt.grade)}</span>
        {hints.length > 0 && <span className="training-keep-for">→ {hintText(hints[0])}{hints.length > 1 ? ` +${hints.length - 1}` : ''}</span>}
      </span>
    </button>
  );
}
