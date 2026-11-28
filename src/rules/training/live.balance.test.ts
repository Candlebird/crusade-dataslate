import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { Unit } from '../../model/types';
import { weekSeed } from '../sortie';
import { runBots } from './botPool';
import type { BotJob, Knobs } from './botJobs';
import { modeHpOf } from './modes';
import snail from './snailMaze.json';

// Balance probe on real forces: LIVE_FORCES names a JSON file of { forces: [{ name, units }] } (a copy of the
// campaign's forces, kept out of the repo). Each force plays Training on Normal, Hard and Insane (waves cleared, Finals
// won) and the Weekly Siege (damage at the last check). LIVE_MAZE=test lays the old test maze instead of the
// Snailshell; LIVE_KNOBS (JSON) tries other TRAINING settings; LIVE_OUT writes the numbers as JSON; LIVE_SEEDS sets
// how many seeds; LIVE_HARD tries another Hard multiplier.

const FILE = process.env.LIVE_FORCES;
const KNOBS: Knobs | undefined = process.env.LIVE_KNOBS ? JSON.parse(process.env.LIVE_KNOBS) : undefined;
const N = Number(process.env.LIVE_SEEDS ?? 12);
const MODES = (process.env.LIVE_MODES ?? 'normal,hard,insane,siege').split(',');
const WEEKS = ['2026-W46', '2026-W47', '2026-W48', '2026-W49'];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

describe.skipIf(!FILE)('live forces (bot)', () => {
  it('prints each force by mode', async () => {
    const forces: { name: string; units: Unit[] }[] = JSON.parse(readFileSync(FILE!, 'utf-8')).forces;
    const maze = process.env.LIVE_MAZE === 'test' ? undefined : snail;
    type Case = { f: string; mode: string; job: BotJob };
    const cases: Case[] = forces.flatMap((f) => MODES.flatMap((mode): Case[] => {
      if (mode === 'siege') return WEEKS.map((w) => ({ f: f.name, mode, job: { units: f.units, seed: weekSeed(w), siege: w, maxWaves: 30, maze } }));
      const m = mode === 'normal' ? undefined : (mode as 'hard' | 'insane');
      return Array.from({ length: N }, (_, i) => ({ f: f.name, mode, job: { units: f.units, seed: 1000 + i * 7919, maxWaves: 26, modeHp: m === 'hard' && process.env.LIVE_HARD ? Number(process.env.LIVE_HARD) : modeHpOf(m, false), maze, probe: false } }));
    })).map((c) => (KNOBS ? { ...c, job: { ...c.job, knobs: KNOBS } } : c));
    const outs = await runBots(cases.map((c) => c.job));
    const res: Record<string, Record<string, { median: number; mean: number; won?: number; vals: number[] }>> = {};
    const lines: string[] = [KNOBS ? `knobs ${JSON.stringify(KNOBS)}` : 'knobs: none', `maze ${maze ? 'snail' : 'test'}`];
    for (const f of forces) {
      res[f.name] = {};
      const parts: string[] = [];
      for (const mode of MODES) {
        const ks = cases.map((c, k) => (c.f === f.name && c.mode === mode ? k : -1)).filter((k) => k >= 0);
        const vals = ks.map((k) => (mode === 'siege' ? outs[k].dmg ?? 0 : outs[k].cleared));
        const won = mode === 'siege' ? undefined : ks.filter((k) => outs[k].won).length / ks.length;
        res[f.name][mode] = { median: median(vals), mean: vals.reduce((a, b) => a + b, 0) / vals.length, won, vals };
        parts.push(mode === 'siege' ? `siege ${Math.round(median(vals)).toLocaleString()}` : `${mode} ${median(vals)} (won ${Math.round((won ?? 0) * 100)}%)`);
      }
      lines.push(`${f.name.slice(0, 24).padEnd(24)} ${parts.join('  ')}`);
    }
    for (const mode of MODES) {
      const ms = forces.map((f) => res[f.name][mode].median);
      lines.push(`SPREAD ${mode.padEnd(7)} min ${Math.min(...ms).toLocaleString()} max ${Math.max(...ms).toLocaleString()} ratio ${(Math.max(...ms) / Math.max(1, Math.min(...ms))).toFixed(2)}`);
    }
    // Each class's share: units crafted, and its share of a run's damage over its share of the run's points (1.00: par).
    const by: Record<string, { n: number; dealt: number; pts: number }> = {};
    for (const o of outs) {
      const all = (o.made ?? []).reduce((n, m) => n + m.dealt, 0) || 1;
      const pts = (o.made ?? []).reduce((n, m) => n + m.points, 0) || 1;
      for (const m of o.made ?? []) {
        const b = (by[m.role ?? '?'] ??= { n: 0, dealt: 0, pts: 0 });
        b.n++;
        b.dealt += m.dealt / all;
        b.pts += m.points / pts;
      }
    }
    for (const [role, b] of Object.entries(by).sort((x, y) => y[1].dealt / y[1].pts - x[1].dealt / x[1].pts)) {
      lines.push(`CLASS ${role.padEnd(10)} units ${String(b.n).padStart(4)}  dmg/pts ${(b.dealt / b.pts).toFixed(2)}`);
    }
    console.log(lines.join('\n'));
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify(res, null, 1));
  }, 3_600_000);
});
