import { SHARD_TYPES } from '../../rules/downtimeData';
import { gradeName, keepOptions, pieceById, type KeepOption, type ShardPiece, type TrainingRun } from '../../rules/training';
import { goalOf, helpers, helpsGoal } from '../../rules/training/goal';
import { Icon } from '../Icon';
import { hintText, keepHints } from './keepHints';
import { ShardBadge } from './ShardBadge';

// The keep step as a table: a row for each Shard placed this draft (numbered as on the map), and a column each for
// keeping it as it is or a grade down (left out when none has a grade below). Alike ones that can be combined are in
// the list over it (CombineList).

export interface KeepTableProps {
  run: TrainingRun;
  /** The piece picked on the map: its row is lit. */
  sel?: number | null;
  onFocus?: (ids: number[] | null) => void;
  onKeep: (o: KeepOption) => void;
}

export function KeepTable({ run, sel, onFocus, onKeep }: KeepTableProps) {
  const opts = keepOptions(run);
  const rows = run.draft.placed.map((id) => pieceById(run, id)).filter((p): p is ShardPiece => p?.kind === 'shard');
  const num = (id: number) => run.draft.placed.indexOf(id) + 1;
  const wanted = helpers(run, goalOf(run));
  const anyDown = opts.some((o) => o.down);
  const take = (o: KeepOption) => {
    onFocus?.(null);
    onKeep(o);
  };
  return (
    <>
      <div className="training-panel-title"><b>Keep one</b> <span className="muted">· the rest turn to rubble</span></div>
      <div className={`training-keep-table${anyDown ? '' : ' plain'}`} role="table" aria-label="Keep one">
        <div className="training-keep-head" role="row">
          <span role="columnheader">Shard</span><span role="columnheader">Keep</span>{anyDown && <span role="columnheader">A grade down</span>}
        </div>
        {rows.map((p) => {
          const mine = opts.filter((o) => o.pieceId === p.id);
          const plain = mine.find((o) => !o.down && !o.with.length);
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
  const what = `${verb} #${num(piece.id)} as a ${name}`;
  const tip = `${what}.${hints.length ? ` Moves on ${hints.map(hintText).join(', ')}.` : ''}`;
  const light = () => onFocus?.([opt.pieceId]);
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
