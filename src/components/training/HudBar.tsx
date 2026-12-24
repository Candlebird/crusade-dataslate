import { useEffect, useRef, useState } from 'react';
import { TRAINING } from '../../rules/downtimeData';
import { endlessDepth, finalOf, inEndless, type TrainingRun } from '../../rules/training';
import type { NextStep } from '../../rules/training/nextStep';
import { Icon } from '../Icon';
import { HudMore } from './HudMore';
import { NextRoundIcon, WaveNowIcon } from './NextRound';

export type Speed = 1 | 2 | 4;
export const SPEEDS: Speed[] = [1, 2, 4];

export interface HudBarProps {
  run: TrainingRun;
  /** The force's best so far (force.trainingBest). */
  best?: number;
  speed: Speed;
  onSpeed: (s: Speed) => void;
  /** The one main button: what comes next (nextStep.ts), and doing it. */
  next: NextStep;
  onNext: () => void;
  paused?: boolean;
  /** Auto (debug, TRAINING.debugAuto): on or off; left out, no button. */
  auto?: boolean;
  onAuto?: () => void;
  /** Open the run's stats: the build panel (B). */
  onStats?: () => void;
  /** The per-wave damage meter: on or off, and its toggle. */
  meter?: boolean;
  onMeter?: () => void;
}

/** The strip over the map, only what a player needs while playing: the wave, the base, the next enemy (or how many are
 *  left), credits, and one main button that is always the next step. The rest is under More (HudMore). */
export function HudBar({ run, best, speed, onSpeed, next, onNext, paused, auto, onAuto, onStats, meter, onMeter }: HudBarProps) {
  const [more, setMore] = useState(false);
  const live = run.phase === 'wave';
  const wave = live ? run.wave : run.wave + 1;
  const base = Math.max(0, run.baseHp);
  const low = base <= TRAINING.baseHp / 3;
  // On an upright phone the HUD is pinned over the scrolling page; the panel tabs pin just under it, so they need its height.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const game = el?.closest<HTMLElement>('.training-game');
    if (!el || !game) return;
    const ro = new ResizeObserver(() => game.style.setProperty('--hud-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // A tap outside More, or Escape, closes it.
  useEffect(() => {
    if (!more) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest('.training-more, .training-more-btn')) setMore(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape') return;
      e.preventDefault(); // or the game window behind it closes too (useDialog)
      setMore(false);
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key); };
  }, [more]);
  const speeds = (
    <span className="training-speed" role="group" aria-label="Speed">
      {SPEEDS.map((s) => (
        <button key={s} className={s === speed ? 'on' : ''} aria-pressed={s === speed} onClick={() => onSpeed(s)}>{s}×</button>
      ))}
    </span>
  );
  return (
    <div ref={ref} className="training-hud" role="toolbar" aria-label="Training run">
      <div className="training-facts">
        <span className="training-fact" data-tip={inEndless(run) ? `Endless: ${endlessDepth(run)} past the Final wave ${finalOf(run)}` : live ? 'The wave under way' : 'The next wave'}>
          <span className="training-fact-lbl">Wave</span> <b>{wave}</b>
          {run.finale && !inEndless(run) && wave <= finalOf(run) && <span className="muted training-fact-final">/{finalOf(run)}</span>}
        </span>
        <span className={`training-fact training-base${low ? ' low' : ''}`} data-tip="Base HP: each enemy that gets through costs some. At 0 the run ends.">
          <Icon name="g:castle" />
          <span className="training-base-in"><b>{base}</b><span className="muted">/{TRAINING.baseHp}</span>
            <span className="training-base-bar" aria-hidden><i style={{ width: `${Math.min(100, (base / TRAINING.baseHp) * 100)}%` }} /></span>
          </span>
        </span>
        <span className="training-fact training-credits" data-tip="Credits: earned each wave. Spend them in the Shop, or on a tower's own card.">
          <Icon name="g:two-coins" /> <b>{Math.floor(run.credits)}</b>
        </span>
        {run.phase === 'build' && <NextRoundIcon run={run} />}
        {live && <WaveNowIcon run={run} />}
      </div>
      {run.phase !== 'over' && (
        <div className="training-acts">
          {live && speeds}
          <button className={`training-more-btn${more ? ' on' : ''}`} aria-expanded={more} onClick={() => setMore(!more)}>More</button>
          <button className={`training-go${next.kind === 'pause' && !paused ? '' : ' primary'}`} data-step={next.kind} disabled={auto && !live}
            onKeyDown={(e) => { if (e.repeat) e.preventDefault(); /* held down it is one press */ }} onClick={() => { setMore(false); onNext(); }}>
            {auto && !live ? 'Auto is playing' : next.label}
          </button>
        </div>
      )}
      {more && (
        <HudMore run={run} best={best} speeds={live ? undefined : speeds} auto={auto} onAuto={onAuto}
          onStats={onStats && (() => { setMore(false); onStats(); })} meter={meter} onMeter={onMeter} />
      )}
    </div>
  );
}
