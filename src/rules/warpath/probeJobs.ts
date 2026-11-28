import type { CatalogBook, Force, Unit } from '../../model/types';
import { bossesOf } from './bank';
import { WARPATH } from './data';
import { choose } from './levels';
import { botInput, botPick, heroesOf, newRun, step } from './sim';
import { roleOf } from './traits';
import type { SquadRole, WarpathMode } from './types';

// Test-only: one bot-played Warpath run as plain data in and out, so the live-forces probe can play many at once on
// worker threads (probePool.ts). Never imported by the app.

export interface ProbeJob {
  force: { id: string; name: string; units: Unit[] };
  books: CatalogBook[];
  theme: CatalogBook;
  seed: string;
  mode: WarpathMode;
  /** Seconds before the run is called. */
  max: number;
  /** JSON deep-merged into WARPATH first (a knob to try). */
  tune?: unknown;
}

export interface ProbeOut {
  /** When the hero fell (seconds), or undefined if it lasted `max`. */
  fell?: number;
  t: number;
  bosses: number;
  lords: number;
  level: number;
  kills: number;
  /** Every squad fielded: its class, points and what it did. */
  squads: { name: string; role: SquadRole; points: number; dealt: number; kills: number }[];
}

const merge = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  for (const k in b) {
    if (typeof b[k] === 'object' && b[k] && !Array.isArray(b[k])) merge(a[k] as Record<string, unknown>, b[k] as Record<string, unknown>);
    else a[k] = b[k];
  }
};
let tuned = '';

export function playProbe(job: ProbeJob): ProbeOut {
  const key = JSON.stringify(job.tune ?? null);
  if (job.tune && key !== tuned) { merge(WARPATH as unknown as Record<string, unknown>, job.tune as Record<string, unknown>); tuned = key; }
  const force = job.force as unknown as Force;
  const r = newRun({ force, heroId: heroesOf(force)[0].id, books: job.books, mode: job.mode, date: '2026-11-04', seed: job.seed, theme: job.theme });
  r.auto = true;
  while (r.phase !== 'over' && r.t < job.max) {
    if (r.phase === 'card') { choose(r, botPick(r)); continue; }
    step(r, botInput(r));
  }
  return {
    fell: r.phase === 'over' ? r.t : undefined, t: r.t, bosses: bossesOf(r), lords: r.lordKills, level: r.level, kills: r.kills,
    squads: r.squads.map((s) => ({ name: s.name, role: roleOf(s), points: s.points, dealt: s.dealt, kills: s.kills })),
  };
}
