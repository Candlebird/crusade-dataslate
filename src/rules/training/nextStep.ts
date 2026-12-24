import { ghostSpots } from './blueprint';
import type { Tile, TrainingRun } from './types';

// What the player does next, for the HUD's one main button: it always names the next step, never sits greyed out.

export type StepKind = 'victory' | 'card' | 'place' | 'keep' | 'start' | 'pause' | 'over';

export interface NextStep {
  kind: StepKind;
  label: string;
}

/** The next step. `spot`: a blueprint in use has an open spot, so the button can place the Shard itself; `paused`: the
 *  wave stands still. */
export function nextStep(run: TrainingRun, o: { spot?: boolean; paused?: boolean } = {}): NextStep {
  if (run.phase === 'over') return { kind: 'over', label: 'Run over' };
  if (run.phase === 'wave') return { kind: 'pause', label: o.paused ? 'Resume' : 'Pause' };
  if (run.finale?.victory === 'pending') return { kind: 'victory', label: 'Bank or go on' };
  if (run.offer?.length) return { kind: 'card', label: 'Pick a card' };
  const { step, hand, placed } = run.draft;
  if (step === 'place') {
    const n = `Shard ${placed.length + 1} of ${placed.length + hand.length}`;
    return { kind: 'place', label: o.spot ? `Place ${n}` : `Tap the map: ${n}` };
  }
  if (step === 'keep') return { kind: 'keep', label: 'Keep 1 Shard' };
  return { kind: 'start', label: `Start wave ${run.wave + 1}` };
}

/** Two taps closer together than this are one double tap (ms). */
const DOUBLE_MS = 350;

/** Is a tap at `now` too soon after `since` (the last thing done, or the main button turning into another step) to be
 *  meant for what is under the finger by then? */
export const tooSoon = (since: number, now: number): boolean => now - since < DOUBLE_MS;

/** The next spot of a blueprint that can be built on, in its own order (none: undefined). */
export const nextSpot = (run: TrainingRun, spots: Tile[]): Tile | undefined =>
  ghostSpots(run, spots).find((s) => s.state === 'open')?.at;
