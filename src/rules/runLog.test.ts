import { describe, expect, it } from 'vitest';
import { diagnose, fitLog, forceStats, RUN_LOG_MAX_BYTES, trainingLog, type RunLog } from './runLog';
import { newForce } from '../model/factory';
import { playRun } from './training/bot';
import { FAIR_FORCES } from './training/testForces';
import maze from './trainingTestMaze.json';

const log = (o: Partial<RunLog>): RunLog => ({
  v: 1, id: Math.random().toString(36), owner: 'p@x', forceId: 'f', forceName: 'Beasts', army: 'Alien Beasts', points: 2000, mode: 'training',
  variant: 'Normal', at: '2026-11-01T00:00:00Z', score: 10, unit: 'waves', result: '', units: [], log: [], ...o,
});

describe('a Training run log', () => {
  it('keeps a note a wave and fits a document', () => {
    const f = { ...newForce('Beasts'), units: FAIR_FORCES[0].units };
    const run = playRun(f.units, 3, { maze, maxWaves: 6 });
    expect(run.history?.length).toBe(run.wave);
    const done = run.history!.filter((w) => w.lost !== undefined);
    expect(done.length).toBeGreaterThanOrEqual(6);
    expect(done.every((w) => w.n > 0 && w.units !== undefined)).toBe(true);
    const l = trainingLog(run, f, { id: 'x', owner: 'p@x', at: '2026-11-26T00:00:00Z' });
    expect(l.score).toBe(run.cleared);
    expect(l.waves?.length).toBe(run.history!.length);
    expect(l.maze?.length).toBe(run.pieces.length);
    expect(new TextEncoder().encode(JSON.stringify(l)).length).toBeLessThanOrEqual(RUN_LOG_MAX_BYTES);
  });
});

describe('run logs', () => {
  it('trim the log to fit a document, keeping the newest lines', () => {
    const big = log({ log: Array.from({ length: 5000 }, (_, i) => `line ${i} `.repeat(20)) });
    const out = fitLog(big);
    expect(new TextEncoder().encode(JSON.stringify(out)).length).toBeLessThanOrEqual(RUN_LOG_MAX_BYTES);
    expect(out.log[out.log.length - 1]).toBe(big.log[big.log.length - 1]);
  });

  it('sum up each force by mode and difficulty, leaving Auto runs out', () => {
    const s = forceStats([
      log({ score: 10, at: '2026-11-01' }), log({ score: 14, at: '2026-11-03' }), log({ score: 12, at: '2026-11-02' }),
      log({ score: 40, auto: true }), log({ score: 5, variant: 'Hard' }), log({ forceId: 'g', score: 20 }),
    ]);
    const f = s.find((x) => x.forceId === 'f' && x.variant === 'Normal')!;
    expect(f.runs).toBe(3);
    expect(f.median).toBe(12);
    expect(f.recent).toEqual([14, 12, 10]);
    expect(s.find((x) => x.forceId === 'f' && x.variant === 'Hard')?.runs).toBe(1);
  });

  it('tell how an army is played from how strong it is', () => {
    const [p] = forceStats([10, 11, 12].map((score) => log({ score })));
    const bot = (median: number) => ({ median, earlyLost: 10, unitShare: 0.9, credits: 20, runs: 6 });
    const field = (me: number, others: number) => ({ me, others, final: 25 });
    expect(diagnose(p, bot(25), field(25, 24)).verdict).toBe('play');
    expect(diagnose(p, bot(13), field(13, 24)).verdict).toBe('power');
    expect(diagnose(p, bot(16), field(16, 24)).verdict).toBe('both');
    expect(diagnose(p, bot(13), field(13, 14)).verdict).toBe('fine');
    expect(diagnose(p, undefined, field(13, 24)).verdict).toBe('unknown');
    // The power verdict is made on the same Final for every force: a force whose own (later) Final gives the bot more
    // waves isn't judged strong for it, and one that has unlocked little isn't judged weak.
    expect(diagnose(p, bot(25), { me: 13, others: 24, final: 25, own: 40 }).verdict).toBe('both');
    const d = diagnose(p, bot(25), { me: 13, others: 24, final: 25, own: 40 });
    expect(d.lines.join(' ')).toMatch(/unlocked, wave 40/);
    expect(d.lines.join(' ')).toMatch(/Final at wave 25, it clears 13; across the other forces benched, 24/);
    expect(diagnose(p, bot(13), { me: 13, final: 25 }).lines.join(' ')).toMatch(/Bench the other forces/);
  });
});
