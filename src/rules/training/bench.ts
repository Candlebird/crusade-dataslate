import type { Unit } from '../../model/types';
import maze from '../trainingTestMaze.json';
import { playRun } from './bot';
import { modeHpOf } from './modes';
import { prober } from './probe';
import { siegeFinal } from './siege';
import { runChecks, type RunLogCheck } from '../runLog';
import type { RunMode } from './types';

// The GM's yardstick: the balance bot plays a force's real units (the standard test maze, no campaign effects, every
// Drill unlock), so a player's results can be set against what the same army does when played the same way each time.
// A force the bot also struggles with is short of power; one the bot does well with while its player doesn't points
// at how it is being played. Runs in a worker on the review page (review/bench.worker.ts).

export interface BenchRun {
  seed: number;
  cleared: number;
  /** Waves cleared when each unit came out, earliest first. */
  crafts: number[];
  /** Base HP lost on waves 1-10. */
  earlyLost: number;
  /** Share of all damage dealt by crafted units. */
  unitShare: number;
  /** Credits left unspent at the end. */
  credits: number;
  units: { name: string; points: number; dealt: number; at: number }[];
  /** A Weekly Siege bench: the damage dealt to the colossus at each damage check met. */
  checks?: number[];
  /** And who dealt each check's damage (rules/runLog.ts runChecks). */
  checkBy?: RunLogCheck['by'][];
}

export interface BenchResult {
  mode?: RunMode;
  runs: BenchRun[];
  median: number;
  mean: number;
  ms: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/** One bot run of `units` on seed `seed`. */
/** `opts.siege`: play that week's Weekly Siege (its cover, drafts and damage checks) instead of a Training run. */
export function benchRun(units: Unit[], seed: number, opts: { mode?: RunMode; final?: number; maxWaves?: number; siege?: string } = {}): BenchRun {
  const p = prober();
  const run = opts.siege
    ? playRun(units, seed, { maze, maxWaves: siegeFinal(opts.siege), siege: opts.siege, modeHp: modeHpOf(opts.mode, true), watch: p.watch })
    : playRun(units, seed, { maze, maxWaves: opts.maxWaves ?? 60, final: opts.final, modeHp: modeHpOf(opts.mode, false), watch: p.watch });
  const probe = p.done(run);
  let all = 0;
  let own = 0;
  const made: BenchRun['units'] = [];
  for (const x of run.pieces) {
    if (x.kind === 'rubble') continue;
    all += x.dealt;
    if (x.kind === 'unit') {
      own += x.dealt;
      made.push({ name: x.name, points: x.points, dealt: Math.round(x.dealt), at: x.craftedAt });
    }
  }
  return {
    seed, cleared: run.cleared, crafts: probe.crafts,
    earlyLost: probe.hpLost.slice(1, 11).reduce((n, v) => n + (v ?? 0), 0),
    unitShare: all > 0 ? own / all : 0, credits: Math.floor(run.credits), units: made.sort((a, b) => b.dealt - a.dealt),
    ...(opts.siege ? (() => { const c = runChecks(run); return { checks: c.map((x) => x.dmg), checkBy: c.map((x) => x.by) }; })() : {}),
  };
}

/** `n` bot runs of a force (seeds 1..n), with their median and mean waves cleared. */
export function benchForce(units: Unit[], n: number, opts: { mode?: RunMode; final?: number; maxWaves?: number; siege?: string } = {}): BenchResult {
  const t0 = performance.now();
  const runs = Array.from({ length: n }, (_, i) => benchRun(units, 1000 + i * 7919, opts));
  const xs = runs.map((r) => r.cleared);
  return { mode: opts.mode, runs, median: median(xs), mean: xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length), ms: performance.now() - t0 };
}
