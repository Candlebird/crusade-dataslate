import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { Unit } from '../model/types';
import { normalizeBook } from '../armyforge/book';
import { fileUnit } from './archetype/filing';
import { partyProblem } from './tasks';
import { autoStep, createRun, memberUp, type SortieRun } from './sortie';

// Sortie balance probe on real forces: LIVE_FORCES names a JSON file of forces with units (an array, or
// { forces: [...] }: a copy of the campaign's forces, kept out of the repo). Each force sends LIVE_SEEDS (12) parties
// of three, drawn at random from its active units, on a short free run played by autoStep, and the probe prints each
// force's runs won, depth and survivors, a spread line across forces, and each class's share of its party's damage and
// how often it comes home (a class that carries its parties shows a share well over 1). LIVE_LENGTH=long plays long
// runs; LIVE_OUT writes the numbers as JSON.

const FILE = process.env.LIVE_FORCES;
const N = Number(process.env.LIVE_SEEDS ?? 12);
const LENGTH = process.env.LIVE_LENGTH === 'long' ? 'long' : 'short';

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** A seeded party of three the force could send. */
function partyOf(units: Unit[], seed: number): Unit[] | undefined {
  let x = seed >>> 0;
  const r = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296);
  const pool = units.filter((u) => u.status === 'active');
  if (pool.length < 3) return undefined;
  for (let tries = 0; tries < 50; tries++) {
    const left = [...pool];
    const pick = Array.from({ length: 3 }, () => left.splice(Math.floor(r() * left.length), 1)[0]);
    if (!partyProblem(pick)) return pick;
  }
  return undefined;
}

describe.skipIf(!FILE)('live forces (Sortie)', () => {
  it('prints each force and each class', () => {
    const raw = JSON.parse(readFileSync(FILE!, 'utf-8'));
    const forces: { name: string; units: Unit[] }[] = Array.isArray(raw) ? raw : raw.forces;
    const book = normalizeBook(JSON.parse(readFileSync('armies/void-echoes.gf.json', 'utf8')));
    const lines: string[] = [`length ${LENGTH}, seeds ${N}`];
    const res: Record<string, { won: number; depth: number; fights: number; home: number; lost: Record<string, number> }> = {};
    const cls: Record<string, { share: number[]; home: number[]; won: number[]; vs: number[]; n: number }> = {};
    const rows: { force: string; won: boolean; end: string; units: { type: string; role: string; q: number; size: number; tough: number; dealt: number; up: boolean }[] }[] = [];
    for (const f of forces) {
      const runs: SortieRun[] = [];
      const ends = new Map<SortieRun, string>();
      for (let i = 0; i < N; i++) {
        const party = partyOf(f.units, 1000 + i * 7919);
        if (!party) continue;
        const run = createRun(party, 1000 + i * 7919, 'free', LENGTH);
        let end = '';
        for (let k = 0; k < 40000 && !run.over; k++) {
          const c = run.combat;
          // How the last fight ended: fell, broke, or stalled (broke after 30 rounds), and against what.
          if (c?.over && c.over !== 'won') end = `${c.round > 30 ? 'stalled' : c.over === 'lost' ? 'fell' : 'broke'}:${c.kind}`;
          autoStep(run, book);
        }
        runs.push(run);
        ends.set(run, end);
        rows.push({
          force: f.name, won: run.bossDown, end, units: run.party.map((m, j) => ({
            type: m.unit.unitType, role: fileUnit(m.unit).role, q: m.unit.quality, size: m.unit.size, tough: m.unit.tough, dealt: run.meter?.[j]?.dealt ?? 0, up: memberUp(m),
          })),
        });
        const dealt = run.party.map((_, j) => run.meter?.[j]?.dealt ?? 0);
        const all = dealt.reduce((a, b) => a + b, 0);
        run.party.forEach((m, j) => {
          const role = fileUnit(m.unit).role;
          const c = (cls[role] ??= { share: [], home: [], won: [], vs: [], n: 0 });
          c.n++;
          c.won.push(run.bossDown ? 1 : 0);
          if (all > 0) c.share.push((dealt[j] / all) * 3);
          c.home.push(memberUp(m) ? 1 : 0);
        });
      }
      if (!runs.length) continue;
      const r = {
        won: mean(runs.map((x) => (x.bossDown ? 1 : 0))),
        depth: median(runs.map((x) => x.depth)),
        fights: mean(runs.map((x) => x.won)),
        home: mean(runs.map((x) => x.party.filter(memberUp).length)),
        lost: {} as Record<string, number>,
      };
      for (const x of runs) if (!x.bossDown) {
        const k = ends.get(x) || x.over || '?';
        r.lost[k] = (r.lost[k] ?? 0) + 1;
      }
      res[f.name] = r;
      // Each class against its own force's runs won, so a weak force doesn't drag its classes down.
      for (const x of runs) for (const m of x.party) cls[fileUnit(m.unit).role].vs.push((x.bossDown ? 1 : 0) - r.won);
      lines.push(`${f.name.slice(0, 24).padEnd(24)} won ${String(Math.round(r.won * 100)).padStart(3)}%  depth ${r.depth}  fights ${r.fights.toFixed(1)}  home ${r.home.toFixed(2)}/3  lost to ${Object.entries(r.lost).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
    }
    const ws = Object.values(res).map((r) => r.won);
    const fs = Object.values(res).map((r) => r.fights);
    lines.push(`SPREAD won min ${Math.round(Math.min(...ws) * 100)}% max ${Math.round(Math.max(...ws) * 100)}% gap ${Math.round((Math.max(...ws) - Math.min(...ws)) * 100)}  fights min ${Math.min(...fs).toFixed(1)} max ${Math.max(...fs).toFixed(1)} ratio ${(Math.max(...fs) / Math.max(0.1, Math.min(...fs))).toFixed(2)}`);
    lines.push('class        n   dmg share (1 = a third)   home   runs won (vs its force)');
    for (const [role, c] of Object.entries(cls).sort((a, b) => mean(b[1].share) - mean(a[1].share))) {
      lines.push(`${role.padEnd(11)} ${String(c.n).padStart(3)}   ${mean(c.share).toFixed(2).padStart(5)} (median ${median(c.share).toFixed(2)})        ${String(Math.round(mean(c.home) * 100)).padStart(3)}%   ${String(Math.round(mean(c.won) * 100)).padStart(3)}% (${mean(c.vs) >= 0 ? '+' : ''}${Math.round(mean(c.vs) * 100)})`);
    }
    const shares = Object.values(cls).filter((c) => c.n >= 5).map((c) => mean(c.share));
    lines.push(`SPREAD class share min ${Math.min(...shares).toFixed(2)} max ${Math.max(...shares).toFixed(2)} ratio ${(Math.max(...shares) / Math.max(0.01, Math.min(...shares))).toFixed(2)}`);
    console.log(lines.join('\n'));
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify({ forces: res, classes: cls, rows }, null, 1));
  }, 3_600_000);
});
