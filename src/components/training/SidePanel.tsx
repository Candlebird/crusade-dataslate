import type { EmblemLayer, Unit } from '../../model/types';
import { cardText, type KeepOption, type TrainingRun } from '../../rules/training';
import { cardTag } from './CardOffer';
import type { CombineActs } from './CombineList';
import { DraftPanel } from './DraftPanel';
import { GoalStrip } from './GoalStrip';
import { RecipeBook } from './RecipeBook';
import { ShopPanel } from './ShopPanel';
import { WaveLine } from './WaveLine';
import { WaveStatus } from './WavePreview';

/** The side panel's tabs. A wide screen keeps the wave line and the log in view and tabs the rest (Build, Recipes,
 *  Shop); a phone tabs the wave line too. */
export type Tab = 'draft' | 'units' | 'shop' | 'wave';
const TABS: [Tab, string][] = [['draft', 'Build'], ['units', 'Recipes'], ['shop', 'Shop'], ['wave', 'Wave']];

/** Is the side panel wide (its wave line always shown, no Wave tab)? Matches the phone media query in styles.css. */
export const wideSide = () => typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 861px) and (min-height: 561px)').matches;

export interface SidePanelProps extends CombineActs {
  run: TrainingRun;
  units: Unit[];
  portraits: Record<string, EmblemLayer[]>;
  tab: Tab;
  onTab: (t: Tab) => void;
  /** DraftPanel's: the hand Shard the next tap places, the piece picked, and keeping one. */
  pick: number | null;
  onPick: (i: number | null) => void;
  sel: number | null;
  onKeep: (o: KeepOption) => void;
  /** The last keep or combine, while it can still be taken back. */
  undo?: { text: string; onUndo: () => void };
  /** The card offer is hidden for a look at the field: a button brings it back. */
  peek: boolean;
  onUnpeek: () => void;
  onChange: () => void;
  /** Base HP each wave played this sitting cost (by wave), to note on its log line. */
  hpLost?: Record<number, number>;
  /** The main button points here: lights the panel for a moment, again at each new number (0: no). */
  nudge?: number;
}

export function SidePanel(p: SidePanelProps) {
  const { run, tab } = p;
  const build = run.phase === 'build';
  const over = run.phase === 'over';
  const acts: CombineActs = { combos: p.combos, crafting: p.crafting, onCombine: p.onCombine, onSpot: p.onSpot, onFocus: p.onFocus };
  const sec = (k: Tab, extra = '') => `training-sec training-sec-${k}${extra}${tab === k ? ' on' : ''}`;
  return (
    <div className={`training-side small${tab === 'wave' ? ' tab-wave' : ''}`}>
      {!!p.nudge && <span key={p.nudge} className="training-nudge" aria-hidden />}
      <div className="training-tabs" role="tablist" aria-label="Panels">
        {TABS.map(([k, name]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`${tab === k ? 'on' : ''}${k === 'wave' ? ' training-tab-wave' : ''}`} onClick={() => p.onTab(k)}>
            {name}{k === 'units' && build && p.combos.some((c) => c.kind === 'unit') && <span className="training-tab-dot" aria-label="(a unit is ready)" />}
          </button>
        ))}
      </div>
      {!over && <GoalStrip run={run} portraits={p.portraits} onChange={p.onChange} {...acts} />}
      {p.undo && build && (
        <div className="training-undo" role="status"><span className="grow">{p.undo.text}</span><button onClick={p.undo.onUndo}>Undo</button></div>
      )}
      <div className={sec('draft')}>
        {build && run.offer && p.peek && <button className="primary" onClick={p.onUnpeek}>Pick a card</button>}
        {run.phase === 'wave' && run.offer && <div className="muted">The Echo Lord fell: pick a card after this wave.</div>}
        <DraftPanel run={run} pick={p.pick} sel={p.sel} onPick={p.onPick} onKeep={p.onKeep} onTab={p.onTab} portraits={p.portraits} {...acts} />
      </div>
      <div className={sec('units')}>
        {!over && <RecipeBook run={run} units={p.units} portraits={p.portraits} onChange={p.onChange} {...acts} />}
      </div>
      <div className={sec('shop')}>
        {!over && <ShopPanel run={run} onChange={p.onChange} />}
      </div>
      <div className={sec('wave')}>
        <WaveStatus run={run} open={!wideSide()} />
        {run.phase === 'build' && !wideSide() && <WaveLine run={run} />}
        {run.cards.length > 0 && (
          <details className="training-fold training-held">
            <summary>Cards held ({run.cards.length})</summary>
            {run.cards.map((d, i) => {
              const t = cardText(run, d);
              return <div key={i}><span className={`tag ${cardTag(d)}`}>{t.name}</span> <span className="muted">{t.text}</span></div>;
            })}
          </details>
        )}
        <details className="training-fold training-logfold">
          <summary>Run log</summary>
          <div className="training-log muted small" aria-label="Run log, newest first">
            {run.log.slice(-20).reverse().map((l, i) => <div key={i}>{l}<HpNote line={l} hpLost={p.hpLost} /></div>)}
          </div>
        </details>
      </div>
    </div>
  );
}

/** A cleared wave's log line notes the base HP it cost, when this sitting saw the wave (a resumed run's older waves don't). */
export function HpNote({ line, hpLost }: { line: string; hpLost?: Record<number, number> }) {
  const m = /^Wave (\d+) cleared/.exec(line);
  const lost = m ? hpLost?.[Number(m[1])] : undefined;
  if (!lost) return null;
  return <span style={{ color: 'var(--red)' }}> Base {'\u2212'}{lost} HP.</span>;
}
