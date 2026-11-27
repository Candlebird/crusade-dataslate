import type { AppState, Force } from '../../model/types';
import { nowIso } from '../../model/factory';
import type { BenchRun } from '../../rules/training/bench';
import { needsPar, parKey, parOf, parSeeds, putPar } from '../../rules/training/siegePar';

// Working out a force's Weekly Siege par (rules/training/siegePar.ts) off the main thread: the bot plays the week's
// siege on Normal a few times with the force's units (review/bench.worker.ts), and the par lands on the campaign. It
// isn't tied to a screen, so closing Training doesn't lose it; one at a time for a force and week.

const busy = new Set<string>();

/** Work out `force`'s par for week `week` if the campaign hasn't one for its units now; `update` is the store's. */
export function startPar(state: Pick<AppState, 'campaign'>, force: Force, week: string, update: (fn: (d: AppState) => void) => void): boolean {
  const key = parKey(force.units);
  const job = `${force.id}|${week}|${key}`;
  if (!state.campaign || !force.units.length || busy.has(job) || !needsPar(state.campaign, week, force.id, key)) return false;
  busy.add(job);
  const runs: number[][] = [];
  const w = new Worker(new URL('../review/bench.worker.ts', import.meta.url), { type: 'module' });
  const end = () => { w.terminate(); busy.delete(job); };
  w.onmessage = (e: MessageEvent<{ run?: BenchRun; done?: boolean }>) => {
    if (e.data.run) runs.push(e.data.run.checks ?? []);
    if (!e.data.done) return;
    end();
    if (!runs.length) return;
    const par = parOf(runs);
    update((d) => {
      const c = d.campaign;
      if (!c) return;
      c.siegePars = putPar(c, { week, forceId: force.id, key, par, at: nowIso() });
      c.updatedAt = nowIso();
    });
  };
  w.onerror = end;
  const units = force.units.map(({ image: _image, ...u }) => u);
  w.postMessage({ id: 1, units, seeds: parSeeds(), siege: week });
  return true;
}
