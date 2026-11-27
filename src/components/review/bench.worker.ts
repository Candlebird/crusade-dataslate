import { benchRun, type BenchRun } from '../../rules/training/bench';
import type { Unit } from '../../model/types';
import type { RunMode } from '../../rules/training/types';

// Plays the GM's bot benchmark off the page's thread, a run at a time, so the review page stays responsive and can
// show each run as it lands.
self.onmessage = (e: MessageEvent<{ id: number; units: Unit[]; seeds: number[]; mode?: RunMode; final?: number; siege?: string }>) => {
  const { id, units, seeds, mode, final, siege } = e.data;
  for (const seed of seeds) {
    let run: BenchRun | undefined;
    let error: string | undefined;
    try { run = benchRun(units, seed, { mode, final, siege }); } catch (err) { error = (err as Error).message; }
    (self as unknown as Worker).postMessage({ id, seed, run, error });
  }
  (self as unknown as Worker).postMessage({ id, done: true });
};
