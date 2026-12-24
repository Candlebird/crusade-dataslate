import type { CatalogBook, Force } from '../../model/types';
import { botInput, botPick, choose, newRun, packRun, readSaved, step, WARPATH, type WarpathRun } from '../../rules/warpath';
import { drawWarpath, type Palette, type View } from './draw';

// Dev-only: times Warpath's own work on a full late field, so a change can be measured the same way twice. Never
// imported by the app. From the dev server's console:
//   const b = await import('/src/components/warpath/bench.ts');
//   const run = b.lateField(force, books, theme);   // a force, the imported books, the book to fight
//   b.benchField(run, { w: 390, h: 844, dpr: 2 });

/** A bot's run at a full field: the hero kept standing until `atLeast` bodies are on it, past minute `from`. */
export function lateField(force: Force, books: CatalogBook[], theme: CatalogBook, seed = 'bench', atLeast: number = WARPATH.spawn.maxField, from = 11): WarpathRun {
  const run = newRun({ force, heroId: force.units[0].id, books, mode: 'normal', date: '2026-11-04', seed, theme });
  run.auto = true;
  while (run.t < 3600 && (run.t < from * 60 || run.enemies.length < atLeast || run.phase !== 'play')) {
    if (run.phase === 'card') { choose(run, botPick(run)); continue; }
    run.hp = run.maxHp;
    step(run, botInput(run));
  }
  return run;
}

export interface BenchOut { step: number; stepWorst: number; draw: number; drawWorst: number; painted: number; paintedWorst: number; enemies: number; squads: number; fx: number }

/** The middle and the worst-of-20 of a list. */
const sum = (xs: number[]): [number, number] => {
  const s = [...xs].sort((a, b) => a - b);
  return [s[s.length >> 1], s[Math.floor(s.length * 0.95)]];
};

/** Play `frames` frames on from a run (a copy, as a saved run opens; the hero kept standing) and time each step, each draw, and each draw with
 *  its pixels finished (read back from a software canvas, so the browser can't put the painting off). */
export function benchField(from: WarpathRun, o: { w: number; h: number; dpr: number; frames?: number; zoom?: number; palette?: Palette; lean?: boolean }): BenchOut {
  const run: WarpathRun = readSaved(packRun(from))!.run;
  const c = document.createElement('canvas');
  c.width = o.w * o.dpr;
  c.height = o.h * o.dpr;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
  const pal = o.palette ?? { own: '#6fb3ff', foe: '#b06cff' };
  const steps: number[] = [];
  const draws: number[] = [];
  const painted: number[] = [];
  let bodies = 0;
  let fx = 0;
  const frames = o.frames ?? 200;
  for (let i = 0; i < frames + 20; i++) {
    if (run.phase === 'card') choose(run, botPick(run));
    if (run.phase === 'card') { i--; continue; }
    run.hp = run.maxHp;
    const t0 = performance.now();
    step(run, botInput(run));
    const t1 = performance.now();
    const v: View = { cx: run.hx, cy: run.hy, dpr: o.dpr, ppi: Math.max(o.w, o.h) / (o.zoom ?? 60), w: o.w, h: o.h, lean: o.lean };
    drawWarpath(ctx, run, v, pal, i / 60);
    const t2 = performance.now();
    ctx.getImageData(0, 0, 1, 1);
    const t3 = performance.now();
    if (i < 20) continue;
    steps.push(t1 - t0);
    draws.push(t2 - t1);
    painted.push(t3 - t1);
    bodies += run.enemies.length / frames;
    fx += run.fx.length / frames;
  }
  const [s, sw] = sum(steps);
  const [d, dw] = sum(draws);
  const [p, pw] = sum(painted);
  return { step: s, stepWorst: sw, draw: d, drawWorst: dw, painted: p, paintedWorst: pw, enemies: Math.round(bodies), squads: run.squads.length - 1, fx: Math.round(fx) };
}
