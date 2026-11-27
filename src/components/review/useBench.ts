import { useCallback, useEffect, useRef, useState } from 'react';
import type { Force } from '../../model/types';
import type { BotStats } from '../../rules/runLog';
import { median } from '../../rules/runLog';
import type { BenchRun } from '../../rules/training/bench';
import { finaleOpen } from '../../rules/training/veterancy';
import type { RunMode } from '../../rules/training/types';

// The bot benchmark on the review page: the balance bot plays a force's units (review/bench.worker.ts), a run at a
// time, kept for this visit only. Keyed by force and difficulty.

export const BENCH_RUNS = 8;

export interface Bench { runs: BenchRun[]; n: number; done: boolean; error?: string }

export const benchKey = (forceId: string, mode?: RunMode) => `${forceId}|${mode ?? 'normal'}`;

/** The bot's numbers from its runs, as the diagnosis takes them. */
export function botStats(b: Bench | undefined): BotStats | undefined {
  if (!b || !b.runs.length) return undefined;
  const m = (xs: number[]) => xs.reduce((a, c) => a + c, 0) / Math.max(1, xs.length);
  const second = b.runs.map((r) => r.crafts[1]).filter((x): x is number => x !== undefined);
  return {
    median: median(b.runs.map((r) => r.cleared)), earlyLost: m(b.runs.map((r) => r.earlyLost)),
    secondUnit: second.length ? m(second) : undefined, unitShare: m(b.runs.map((r) => r.unitShare)),
    credits: m(b.runs.map((r) => r.credits)), runs: b.runs.length,
  };
}

export function useBench() {
  const [benches, setBenches] = useState<Record<string, Bench>>({});
  const workers = useRef(new Map<string, Worker>());
  useEffect(() => () => workers.current.forEach((w) => w.terminate()), []);

  const bench = useCallback((f: Force, mode?: RunMode, n = BENCH_RUNS) => {
    const key = benchKey(f.id, mode);
    workers.current.get(key)?.terminate();
    const w = new Worker(new URL('./bench.worker.ts', import.meta.url), { type: 'module' });
    workers.current.set(key, w);
    setBenches((b) => ({ ...b, [key]: { runs: [], n, done: false } }));
    // Pictures stay behind: the bot needs only the datasheets.
    const units = f.units.map(({ image: _image, ...u }) => u);
    w.onmessage = (e: MessageEvent<{ run?: BenchRun; error?: string; done?: boolean }>) => {
      const { run, error, done } = e.data;
      setBenches((b) => {
        const cur = b[key] ?? { runs: [], n, done: false };
        return { ...b, [key]: { ...cur, runs: run ? [...cur.runs, run] : cur.runs, error: error ?? cur.error, done: !!done || cur.done } };
      });
      if (done) {
        w.terminate();
        workers.current.delete(key);
      }
    };
    w.onerror = (e) => setBenches((b) => ({ ...b, [key]: { ...(b[key] ?? { runs: [], n }), done: true, error: e.message || 'The bot stopped.' } }));
    w.postMessage({ id: 1, units, seeds: Array.from({ length: n }, (_, i) => 1000 + i * 7919), mode, final: finaleOpen(f) });
  }, []);

  return { benches, bench };
}
