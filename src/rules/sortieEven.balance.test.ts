import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SIEGE_FORCES } from './training/testForces';
import { sortiePartyOf, type SortieJob, type SortieOut } from './sortieBot';
import { runSortieBots } from './sortiePool';

// How even a Sortie is between armies, between stages and in luck, on the sample armies (testForces.ts). sizeUp picks one
// fight size a party, and every run of that party shares it, so runs alone say little about an army: each army sends
// EVEN_PARTIES parties, each sized up EVEN_SALTS times with its own dice, on EVEN_RUNS runs each. EVEN_SEED moves every
// dice (confirm a change on another seed than the one it was found on), EVEN_LENGTH=long plays long runs, EVEN_OUT
// writes the numbers as JSON, EVEN_THREADS is how many threads play (each takes memory).

const env = (k: string, n: number) => Number(process.env[k] ?? n);
const PARTIES = env('EVEN_PARTIES', 4);
const SALTS = env('EVEN_SALTS', 2);
const RUNS = env('EVEN_RUNS', 6);
const SEED = env('EVEN_SEED', 1);
const LENGTH = process.env.EVEN_LENGTH === 'long' ? 'long' : 'short';

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => Math.sqrt(xs.reduce((n, x) => n + (x - mean(xs)) ** 2, 0) / Math.max(1, xs.length - 1));
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const by = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};
const wins = (os: SortieOut[]) => os.flatMap((o) => o.runs.map((r) => Number(r.won)));

describe('Sortie evenness', () => {
  it('prints runs won by army, by stage and by luck', async () => {
    const jobs: SortieJob[] = SIEGE_FORCES.flatMap((f) => Array.from({ length: PARTIES }, (_, p) => {
      const units = sortiePartyOf(f.units, 5000 * SEED + p * 7919);
      return units ? Array.from({ length: SALTS }, (_, k): SortieJob => ({ force: f.name, units, party: p, salt: SEED * 100 + k, runs: RUNS, seed: SEED * 32452843, length: LENGTH })) : [];
    }).flat());
    const t0 = performance.now();
    const out = await runSortieBots(jobs, env('EVEN_THREADS', 2));
    const all = wins(out);
    const mu = mean(all);
    const lines = [`${LENGTH}, seed ${SEED}: ${jobs.length} size-ups × ${RUNS} runs in ${Math.round((performance.now() - t0) / 1000)} s; a size-up takes ${Math.round(mean(out.map((o) => o.ms)))} ms`, `RUNS WON ${pct(mu)} ± ${pct(Math.sqrt((mu * (1 - mu)) / all.length))}`];
    const row = (name: string, os: SortieOut[]) => {
      const each = os.map((o) => mean(wins([o])));
      return `${name.padEnd(24)} ${pct(mean(each)).padStart(6)} ± ${pct(sd(each) / Math.sqrt(each.length))}  scale ${(['fight', 'elite', 'boss'] as const).map((k) => mean(os.map((o) => o.scale[k])).toFixed(2)).join(' / ')}`;
    };
    lines.push('', 'by book');
    const books = by(out, (o) => o.force.replace(/ [AB\d]$/, ''));
    for (const [k, os] of books) lines.push(row(k, os));
    lines.push('', 'by army');
    const armies = by(out, (o) => o.force);
    for (const [k, os] of armies) lines.push(row(k, os));
    // Where the spread comes from: between parties, between size-ups of the same party, and the runs' own dice.
    const within = mean([...by(out, (o) => `${o.force}|${o.party}`).values()].map((os) => sd(os.map((o) => mean(wins([o])))) ** 2));
    const dice = mean(out.map((o) => { const p = mean(wins([o])); return (p * (1 - p)) / Math.max(1, RUNS - 1); }));
    const party = sd([...by(out, (o) => `${o.force}|${o.party}`).values()].map((os) => mean(wins(os)))) ** 2;
    lines.push('', `SPREAD (sd of the true win rate): between parties ${pct(Math.sqrt(Math.max(0, party - within / SALTS)))}, between size-ups of one party ${pct(Math.sqrt(Math.max(0, within - dice)))}, between armies ${pct(sd([...armies.values()].map((os) => mean(wins(os)))))} (raw), between books ${pct(sd([...books.values()].map((os) => mean(wins(os)))))} (raw)`);
    lines.push('', 'by stage: fights lost there, wounds kept in a fight won there');
    const fights = out.flatMap((o) => o.runs.flatMap((r) => r.fights));
    for (const [k, fs] of [...by(fights, (f) => `row ${f.row + 1} ${f.kind}`)].sort((a, b) => a[0].localeCompare(b[0]))) {
      const won = fs.filter((f) => f.won);
      lines.push(`${k.padEnd(16)} n ${String(fs.length).padStart(5)}  lost ${pct(1 - won.length / fs.length).padStart(6)}  came in at ${pct(mean(fs.map((f) => f.from)))}  cost ${pct(mean(won.map((f) => f.from - f.to)))}  rounds ${mean(fs.map((f) => f.rounds)).toFixed(1)}`);
    }
    lines.push('', 'runs ended by row (share of all runs)');
    const lost = out.flatMap((o) => o.runs.filter((r) => !r.won));
    for (const [k, rs] of [...by(lost, (r) => `row ${(r.fights[r.fights.length - 1]?.row ?? -1) + 1}`)].sort()) lines.push(`${k}  ${pct(rs.length / all.length)}`);
    lines.push('', 'boons: runs won holding one, against the party’s own rate (n)');
    const boon = new Map<string, { d: number[] }>();
    for (const o of out) {
      const p = mean(wins([o]));
      for (const r of o.runs) for (const b of r.boons) {
        const k = b.split(':')[0];
        const x = boon.get(k) ?? { d: [] };
        x.d.push(Number(r.won) - p);
        boon.set(k, x);
      }
    }
    lines.push([...boon].filter(([, x]) => x.d.length >= 20).sort((a, b) => mean(b[1].d) - mean(a[1].d)).map(([k, x]) => `${k} ${(mean(x.d) * 100).toFixed(0)} (${x.d.length})`).join(', '));
    console.log(lines.join('\n'));
    if (process.env.EVEN_OUT) writeFileSync(process.env.EVEN_OUT, JSON.stringify(out));
    expect(mu).toBeGreaterThan(0);
  }, 1_800_000);
});
