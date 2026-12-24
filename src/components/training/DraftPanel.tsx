import type { EmblemLayer } from '../../model/types';
import { drawSize, pieceById, type KeepOption, type ShardPiece, type TrainingRun } from '../../rules/training';
import { Icon } from '../Icon';
import { CombineList, type CombineActs } from './CombineList';
import { KeepTable } from './KeepTable';
import { goalOf, helpers } from '../../rules/training/goal';
import { ShardBadge } from './ShardBadge';
import { WaveLine } from './WaveLine';

export interface DraftPanelProps extends CombineActs {
  run: TrainingRun;
  /** The hand Shard (index into run.draft.hand) the next map tap places, or null. */
  pick: number | null;
  /** The piece picked on the map: at the keep step its row is lit. */
  sel?: number | null;
  onPick: (i: number | null) => void;
  /** Portraits by unit id, for the units ready to craft. */
  portraits: Record<string, EmblemLayer[]>;
  onKeep: (o: KeepOption) => void;
  /** Open another side tab (the done step points at the Shop, the keep step at the Recipes). */
  onTab?: (t: 'shop' | 'units') => void;
}

/** The build phase in three steps, the current one lit: place the draft, keep one, then get ready and start. */
export function BuildSteps({ run }: { run: TrainingRun }) {
  const { step, hand } = run.draft;
  const steps: [typeof step, string][] = [
    ['place', step === 'place' ? `Place ${hand.length}` : `Place ${drawSize(run)}`],
    ['keep', 'Keep 1'],
    ['done', `Start wave ${run.wave + 1}`],
  ];
  const at = steps.findIndex(([k]) => k === step);
  return (
    <ol className="training-phase-steps" aria-label="Build phase steps">
      {steps.map(([k, name], i) => (
        <li key={k} className={i < at ? 'done' : i === at ? 'on' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="training-step-n">{i < at ? '✓' : i + 1}</span> {name}
        </li>
      ))}
    </ol>
  );
}

/** A Shard still in the hand: unknown (no type or grade) until it is set down on the map. */
export function UnknownShard({ size = 30 }: { size?: number }) {
  return <span className="shard-unknown" style={{ width: size, height: size + 4, fontSize: size * 0.6 }} aria-hidden>?</span>;
}

/** The build phase's draft: the unknown Shards still to place, then the keep table, then what can be combined with a
 *  done note. (The Recipes tab has every ready craft at any step.) */
export function DraftPanel({ run, pick, sel, onPick, onKeep, onTab, portraits, ...acts }: DraftPanelProps) {
  if (run.phase === 'over') return null;
  // Mid-wave the draft keeps its place, so the panels under it don't jump when the wave starts.
  if (run.phase === 'wave') {
    return (
      <div className="training-draft small">
        <div className="muted training-panel-title">The next {drawSize(run)} Shards come after this wave.</div>
      </div>
    );
  }
  const { step, hand, placed } = run.draft;
  const wanted = helpers(run, goalOf(run));
  const down = placed.map((id) => pieceById(run, id)).filter((p): p is ShardPiece => p?.kind === 'shard');
  return (
    <div className="training-draft small">
      {step !== 'done' && <WaveLine run={run} />}
      <BuildSteps run={run} />
      {step === 'place' && (
        <div className="training-draft-row" role="listbox" aria-label="Draft Shards">
          {hand.map((_, i) => (
            <button
              key={`h${i}`}
              role="option"
              aria-selected={pick === i}
              aria-label={`Unknown Shard ${i + 1}`}
              className={`training-shard${pick === i ? ' primary' : ''}`}
              data-tip="An unknown Shard: its type and grade show once it is on the map."
              onClick={() => onPick(pick === i ? null : i)}
            >
              <UnknownShard />
            </button>
          ))}
          {down.map((p, i) => (
            <span key={p.id} className="training-shard placed">
              <ShardBadge type={p.type} grade={p.grade} size={30} />
              <span className="training-shard-num">{i + 1}</span>
              {wanted.has(p.id) ? <Icon name="l:star" className="training-shard-check training-star" title="Helps your pinned recipe" /> : <Icon name="g:check-mark" className="training-shard-check" />}
            </span>
          ))}
        </div>
      )}
      {step === 'place' && (
        <div className="muted">{pick === null ? 'Pick a Shard, then tap the map.' : 'Tap a free spot on the map. The route must stay open.'}</div>
      )}
      {step === 'keep' && <KeepTable run={run} sel={sel} onFocus={acts.onFocus} onKeep={onKeep} combos={acts.combos} onRecipes={onTab && (() => onTab('units'))} />}
      {step === 'done' && <CombineList run={run} portraits={portraits} {...acts} />}
      {step === 'done' && <ReadyNote run={run} onTab={onTab} />}
    </div>
  );
}

/** The done step: what is left to do before the wave. */
function ReadyNote({ run, onTab }: { run: TrainingRun; onTab?: (t: 'shop') => void }) {
  const text = `${Math.floor(run.credits)} credits to spend`;
  return (
    <div className="training-ready">
      {onTab ? <button className="training-link" onClick={() => onTab('shop')}>{text}</button> : <b>{text}</b>}
      <span className="muted"> · tap a tower to level it up</span>
    </div>
  );
}
