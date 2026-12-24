import { beforeAll, describe, expect, it } from 'vitest';
import { TRAINING } from '../downtimeData';
import { runBots } from './botPool';
import { modeHpOf } from './modes';
import { mean } from './probe';
import snail from './snailMaze.json';
import { SIEGE_FORCES, seasoned } from './testForces';

// Balance (bot): Training's Hard and Insane (the Weekly Siege's are in siege.balance.test.ts). Seasoned sample forces
// play to the Final at 25 on the Snailshell, with the modes' real multipliers. The target is the one they were last
// tuned to (2026-11-27, TRAINING.modes): a strong force wins Hard about 1 time in 3 with the bot playing it.

const VET = 700;
const SEEDS = [1000, 8919];
const PLAYS = [['normal', 1], ['hard', modeHpOf('hard', false)], ['insane', modeHpOf('insane', false)]] as const;
const won: Record<string, number> = {};

beforeAll(async () => {
  const cases = PLAYS.flatMap(([mode, modeHp]) => SIEGE_FORCES.flatMap((f) => SEEDS.map((seed) => ({ mode, name: f.name, job: { units: seasoned(f.units, VET), seed, modeHp, maze: snail, final: TRAINING.finale.from, maxWaves: TRAINING.finale.from } }))));
  const outs = await runBots(cases.map((c) => c.job));
  const of = (mode: string, name?: string) => outs.filter((_, k) => cases[k].mode === mode && (!name || cases[k].name === name));
  for (const [mode] of PLAYS) won[mode] = mean(of(mode).map((o) => (o.won ? 1 : 0)));
  console.log([
    ...PLAYS.map(([mode, x]) => `${mode} x${x}: won the Final ${Math.round(won[mode] * 100)}%`),
    ...SIEGE_FORCES.map((f) => `${f.name.padEnd(22)} ${PLAYS.map(([mode]) => `${mode} ${of(mode, f.name).map((o) => (o.won ? 'won' : `fell ${o.cleared + 1}`)).join(', ')}`).join(' | ')}`),
  ].join('\n'));
}, 300_000);

describe('Training on Hard and Insane (bot)', () => {
  it('a seasoned force wins Normal most of the time, Hard about 1 in 3, Insane seldom', () => {
    expect(won.normal, 'Normal').toBeGreaterThanOrEqual(0.7);
    expect(won.hard, 'Hard').toBeGreaterThanOrEqual(0.2);
    expect(won.hard, 'Hard').toBeLessThanOrEqual(0.5);
    expect(won.insane, 'Insane').toBeLessThanOrEqual(0.2);
    expect(won.insane, 'Insane').toBeLessThan(won.hard);
  });
});
