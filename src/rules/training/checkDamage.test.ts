import { describe, expect, it } from 'vitest';
import { newForce } from '../../model/factory';
import { TRAINING } from '../downtimeData';
import { checkLines, checkStats, checkUnitStats, CHECK_SHORT, forceStats, runChecks, trainingLog, type RunLog, type RunLogCheck } from '../runLog';
import maze from '../trainingTestMaze.json';
import { benchRun } from './bench';
import { BASE } from './board';
import { playRun } from './bot';
import { newFinale } from './finale';
import { LEGS } from './map';
import { checkDmg, checkWaves, siegeDmg, siegeFinal } from './siege';
import { CHECK_OTHER, CHECK_SHARDS, tallyHarm } from './tally';
import { FAIR_FORCES } from './testForces';
import { blankRun } from './testRun';
import type { Enemy, Tower, TrainingRun } from './types';

// The Weekly Siege's damage checks, as the GM's review reads them: the damage dealt to the colossus at each check, who
// dealt it, and that those numbers add up all the way from the hits to the logged run and the review's medians.

const WEEK = TRAINING.siege.checksFrom;
const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);

const colossus = (o: Partial<Enemy> = {}): Enemy =>
  ({ id: 7, kind: 'brute', x: BASE.x, y: BASE.y, leg: LEGS - 1, hp: 1e9, maxHp: 1e9, flies: false, status: {}, dots: [], regrab: 0, final: true, ...o }) as Enemy;
const unit = (unitId: string) => ({ kind: 'unit', id: 1, unitId, name: unitId, dealt: 0 }) as unknown as Tower;
const shard = { kind: 'shard', id: 2, dealt: 0 } as unknown as Tower;
const checkRun = (o: Partial<TrainingRun> = {}): TrainingRun =>
  Object.assign(blankRun(), { siege: WEEK, finale: newFinale(TRAINING.finale.from, WEEK) }, o);

describe('damage on a check boss', () => {
  it('is credited to the unit, the Shards or "other", and adds up to the check', () => {
    const run = checkRun({ checks: [0] });
    const boss = colossus();
    tallyHarm(run, unit('u1'), boss, 300, 'shot', false);
    tallyHarm(run, unit('u1'), boss, 200, 'melee', false);
    tallyHarm(run, unit('u2'), boss, 50, 'shot', false);
    tallyHarm(run, shard, boss, 40, 'shot', false);
    tallyHarm(run, undefined, boss, 10, 'other', false);
    tallyHarm(run, unit('u2'), boss, 0, 'shot', false);
    expect(run.checks).toEqual([600]);
    expect(run.checkBy).toEqual([{ u1: 500, u2: 50, [CHECK_SHARDS]: 40, [CHECK_OTHER]: 10 }]);
    expect(sum(run.checkBy![0])).toBe(run.checks![0]);
  });

  it('goes to the check under way: an earlier check keeps its own damage', () => {
    const run = checkRun({ checks: [0] });
    tallyHarm(run, unit('u1'), colossus(), 100, 'shot', false);
    run.checks!.push(0);
    tallyHarm(run, unit('u1'), colossus(), 70, 'shot', false);
    tallyHarm(run, unit('u3'), colossus(), 30, 'shot', false);
    expect(run.checks).toEqual([100, 100]);
    expect(run.checkBy).toEqual([{ u1: 100 }, { u1: 70, u3: 30 }]);
  });

  it("isn't counted for an ordinary enemy, or outside a damage-check siege", () => {
    const run = checkRun({ checks: [0] });
    tallyHarm(run, unit('u1'), colossus({ final: undefined }), 100, 'shot', false);
    expect(run.checks).toEqual([0]);
    expect(run.checkBy).toBeUndefined();
    const training = Object.assign(blankRun(), { finale: newFinale(TRAINING.finale.from, false) });
    tallyHarm(training, unit('u1'), colossus(), 100, 'shot', false);
    expect(training.checks).toBeUndefined();
    expect(training.checkBy).toBeUndefined();
  });
});

describe('a played Weekly Siege', () => {
  const f = { ...newForce('Siege test'), units: FAIR_FORCES[0].units };
  const run = playRun(f.units, 11, { maze, siege: WEEK, maxWaves: siegeFinal(WEEK) });

  it('reaches at least the first damage check and hurts the colossus there', () => {
    expect(run.checks?.length).toBeGreaterThanOrEqual(1);
    expect(run.checks![0]).toBeGreaterThan(0);
  });

  it('has each check\'s damage split by who dealt it, adding up exactly', () => {
    expect(run.checkBy?.length).toBe(run.checks!.length);
    run.checks!.forEach((dmg, i) => expect(sum(run.checkBy![i])).toBeCloseTo(dmg, 6));
  });

  it('never credits a piece more damage on the checks than it dealt all run (nothing counted twice)', () => {
    for (const p of run.pieces) {
      if (p.kind !== 'unit') continue;
      const onChecks = run.checkBy!.reduce((n, row) => n + (row[p.unitId] ?? 0), 0);
      expect(onChecks).toBeLessThanOrEqual(p.dealt + 1e-6);
    }
    const shards = run.pieces.reduce((n, p) => n + (p.kind === 'shard' || p.kind === 'default' ? p.dealt : 0), 0);
    expect(run.checkBy!.reduce((n, row) => n + (row[CHECK_SHARDS] ?? 0), 0)).toBeLessThanOrEqual(shards + 1e-6);
  });

  it('logs each check with its wave, damage and dealers, matching the run and the siege score', () => {
    const log = trainingLog(run, f, { id: 'x', owner: 'p@x', at: '2026-11-27T00:00:00Z' });
    expect(log.mode).toBe('siege');
    expect(log.checks?.map((c) => c.wave)).toEqual(checkWaves(WEEK).slice(0, run.checks!.length));
    expect(log.checks?.map((c) => c.dmg)).toEqual(checkDmg(run));
    expect(log.dmg).toBe(siegeDmg(run));
    expect(log.dmg).toBe(log.checks!.reduce((n, c) => n + c.dmg, 0));
    for (const c of log.checks!) {
      // Each dealer's damage is rounded on its own: the parts add up to the check within a point each.
      expect(Math.abs(c.by.reduce((n, b) => n + b.dealt, 0) - c.dmg)).toBeLessThanOrEqual(c.by.length);
      expect(c.by.every((b) => b.dealt > 0 && b.name && b.name !== 'A unit')).toBe(true);
      const units = c.by.filter((b) => !b.name.startsWith('Shards') && !b.name.startsWith('Other'));
      expect(units.every((b, i) => i === 0 || units[i - 1].dealt >= b.dealt)).toBe(true);
    }
  });

  it('logs nothing for checks in a run without them', () => {
    const training = playRun(f.units, 11, { maze, maxWaves: 3 });
    expect(runChecks(training)).toEqual([]);
    expect(trainingLog(training, f, { id: 'y', owner: 'p@x', at: '2026-11-27T00:00:00Z' }).checks).toBeUndefined();
  });

  it('benches the same way: the bot\'s check damage and its dealers agree', () => {
    const b = benchRun(f.units, 11, { siege: WEEK });
    expect(b.checks?.length).toBeGreaterThanOrEqual(1);
    expect(b.checkBy?.length).toBe(b.checks!.length);
    b.checks!.forEach((dmg, i) => expect(Math.abs(b.checkBy![i].reduce((n, x) => n + x.dealt, 0) - dmg)).toBeLessThanOrEqual(b.checkBy![i].length));
  });
});

describe("the review's damage-check numbers", () => {
  const log = (variant: string, checks: number[], o: Partial<RunLog> = {}): RunLog => ({
    v: 1, id: Math.random().toString(36), owner: 'p@x', forceId: 'f', forceName: 'Beasts', army: 'Alien Beasts', points: 2000, mode: 'siege',
    variant: `${variant} · ${WEEK}`, at: '2026-11-20T00:00:00Z', score: 20, unit: 'waves', result: '', units: [], log: [],
    checks: checks.map((dmg, i) => ({ wave: (i + 1) * 10, dmg, by: [] })), ...o,
  });

  it('take each check over the runs that met it, by difficulty, Auto runs left out', () => {
    const s = forceStats([
      log('Normal', [1000, 4000]), log('Normal', [3000]), log('Normal', [2000, 6000, 9000]),
      log('Normal', [99999], { auto: true }), log('Hard', [500]),
    ]);
    const normal = s.find((x) => x.variant === 'Normal')!;
    expect(normal.runs).toBe(3);
    expect(normal.checks).toEqual([
      { reached: 3, median: 2000, best: 3000 },
      { reached: 2, median: 5000, best: 6000 },
      { reached: 1, median: 9000, best: 9000 },
    ]);
    expect(s.find((x) => x.variant === 'Hard')?.checks).toEqual([{ reached: 1, median: 500, best: 500 }]);
    expect(checkStats([])).toEqual([]);
  });

  it('give each unit its median on the colossus, 0 in a run it dealt nothing in', () => {
    const c = (by: RunLogCheck['by']): RunLogCheck => ({ wave: 10, dmg: by.reduce((n, b) => n + b.dealt, 0), by });
    const per = checkUnitStats([
      [c([{ name: 'Carnifex', dealt: 900 }, { name: 'Gaunts', dealt: 100 }])],
      [c([{ name: 'Carnifex', dealt: 500 }])],
      [c([{ name: 'Carnifex', dealt: 700 }, { name: 'Gaunts', dealt: 300 }]), c([{ name: 'Gaunts', dealt: 50 }])],
      [],
    ]);
    expect(per.get('Carnifex')).toEqual([700, 0]);
    expect(per.get('Gaunts')).toEqual([100, 50]);
  });

  it('count two units of the same name together (two squads of Warriors)', () => {
    const c = (by: RunLogCheck['by']): RunLogCheck => ({ wave: 10, dmg: 0, by });
    const per = checkUnitStats([[c([{ name: 'Warriors', dealt: 600 }, { name: 'Warriors', dealt: 400 }])], [c([{ name: 'Warriors', dealt: 200 }])]]);
    expect(per.get('Warriors')).toEqual([600]);
  });

  it('say where the player falls short of the bot at a check', () => {
    const lines = checkLines(
      [{ reached: 4, median: 6000, best: 9000 }, { reached: 1, median: 2000, best: 2000 }], 4,
      [{ reached: 8, median: 10000, best: 12000 }, { reached: 8, median: 2500, best: 4000 }, { reached: 3, median: 900, best: 900 }], 8,
      [10, 20, 30],
    );
    expect(6000 / 10000).toBeLessThan(CHECK_SHORT);
    expect(lines[0]).toMatch(/^Check 1 \(wave 10\): the player deals a median 6,000, the bot 10,000 \(60%\); met in 4 of 4 logged runs, 8 of 8 bot runs\. Short/);
    expect(lines[1]).toMatch(/\(80%\)/);
    expect(lines[1]).not.toMatch(/Short/);
    expect(lines[2]).toMatch(/The player hasn't got this far/);
    expect(checkLines(undefined, 0, undefined, 0, [10, 20, 30])).toEqual([]);
    // No logged runs yet: the bot's numbers alone, without saying the player fell short.
    expect(checkLines(undefined, 0, [{ reached: 7, median: 688, best: 900 }], 8, [10])).toEqual(['Check 1 (wave 10): the bot deals a median 688; met in 7 of 8 bot runs.']);
  });
});
