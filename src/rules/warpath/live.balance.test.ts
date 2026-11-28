import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { normalizeBook } from '../../armyforge/book';
import type { CatalogBook, Unit } from '../../model/types';
import type { ProbeJob } from './probeJobs';
import { runProbes } from './probePool';
import type { WarpathMode } from './types';

// Balance probe on real forces: LIVE_FORCES names a JSON file of { forces: [{ name, units }] } (a copy of the
// campaign's forces, kept out of the repo). Each force's first hero leads a bot-played run against Void Echoes, over
// LIVE_SEEDS seeds (12) for up to LIVE_MAX seconds (1500). It prints each force's survival, bosses and level, a spread
// line between forces, and each class's damage per point fielded. LIVE_TUNE (JSON) tries other WARPATH settings;
// LIVE_MODE plays Hard; LIVE_OUT writes the numbers as JSON.

const FILE = process.env.LIVE_FORCES;
const N = Number(process.env.LIVE_SEEDS ?? 12);
const MAX = Number(process.env.LIVE_MAX ?? 1500);
const MODE = (process.env.LIVE_MODE ?? 'normal') as WarpathMode;
const TUNE = process.env.LIVE_TUNE ? JSON.parse(process.env.LIVE_TUNE) : undefined;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

describe.skipIf(!FILE)('Warpath live forces (bot)', () => {
  it('prints each force and each class', async () => {
    const forces: { id?: string; name: string; units: Unit[] }[] = JSON.parse(readFileSync(FILE!, 'utf-8')).forces;
    const books: CatalogBook[] = readdirSync('armies').filter((f) => f.endsWith('.json')).map((f) => normalizeBook(JSON.parse(readFileSync(`armies/${f}`, 'utf8'))));
    const theme = books.find((b) => /echo/i.test(b.name))!;
    type Case = { f: string; job: ProbeJob };
    const cases: Case[] = forces.flatMap((f, fi) => Array.from({ length: N }, (_, i) => ({
      f: f.name, job: { force: { id: f.id ?? `f${fi}`, name: f.name, units: f.units }, books, theme, seed: `live${i}`, mode: MODE, max: MAX, tune: TUNE },
    })));
    const outs = await runProbes(cases.map((c) => c.job));
    const lines: string[] = [`tune ${TUNE ? JSON.stringify(TUNE) : 'none'}  mode ${MODE}  max ${MAX}s  seeds ${N}`];
    const res: Record<string, { lasted: number; bosses: number; lords: number; level: number; vals: number[] }> = {};
    const roles: Record<string, { dealt: number; pts: number; n: number }> = {};
    let all = 0;
    for (const f of forces) {
      const os = outs.filter((_, k) => cases[k].f === f.name);
      const lasted = os.map((o) => o.fell ?? o.t);
      const r = { lasted: median(lasted) / 60, bosses: median(os.map((o) => o.bosses)), lords: os.filter((o) => o.lords > 0).length / os.length, level: median(os.map((o) => o.level)), vals: lasted.map((t) => Math.round(t)) };
      res[f.name] = r;
      const lived = os.filter((o) => !o.fell).length;
      lines.push(`${f.name.slice(0, 24).padEnd(24)} lasted ${r.lasted.toFixed(1).padStart(5)}m (to max ${String(lived).padStart(2)}/${os.length})  bosses ${String(r.bosses).padStart(4)}  lord ${Math.round(r.lords * 100)}%  lv ${r.level}`);
      // Damage per point, by class (the hero apart: it is always on the field and leads with the order).
      for (const o of os) for (const s of o.squads.slice(1)) {
        const x = (roles[s.role] ??= { dealt: 0, pts: 0, n: 0 });
        x.dealt += s.dealt; x.pts += s.points; x.n += 1; all += s.dealt;
      }
    }
    const ls = forces.map((f) => res[f.name].lasted);
    const bs = forces.map((f) => res[f.name].bosses);
    lines.push(`SPREAD lasted min ${Math.min(...ls).toFixed(1)} max ${Math.max(...ls).toFixed(1)} ratio ${(Math.max(...ls) / Math.max(0.1, Math.min(...ls))).toFixed(2)}`);
    lines.push(`SPREAD bosses min ${Math.min(...bs)} max ${Math.max(...bs)} ratio ${(Math.max(...bs) / Math.max(1, Math.min(...bs))).toFixed(2)}`);
    const per = Object.entries(roles).map(([role, x]) => ({ role, ...x, pp: x.dealt / Math.max(1, x.pts) }));
    const avg = per.reduce((n, x) => n + x.dealt, 0) / Math.max(1, per.reduce((n, x) => n + x.pts, 0));
    for (const x of per.sort((a, b) => b.pp - a.pp)) lines.push(`CLASS ${x.role.padEnd(10)} squads ${String(x.n).padStart(3)}  dmg/pt ${(x.pp / avg).toFixed(2)}x  share ${Math.round((x.dealt / Math.max(1, all)) * 100)}%`);
    console.log(lines.join('\n'));
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify({ res, roles }, null, 1));
  }, 3_600_000);
});
