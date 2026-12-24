import { beforeAll, describe, expect, it } from 'vitest';
import { TRAINING } from '../downtimeData';
import { modeHpOf } from './modes';
import { runBots } from './botPool';
import type { BotOut } from './botJobs';
import { mean, median } from './probe';
import snail from './snailMaze.json';
import { SIEGE_FORCES, seasoned } from './testForces';

// Balance (bot): the Weekly Siege as players meet it, with its damage checks at waves 10, 20 and 30. Each sample force
// plays a week's waves on drafts and cover of its own, as every real attempt does (freshRun.ts), once on the test maze
// and once on the Snailshell, so no result hangs on one maze.
//
// The targets are the GM's (2026-11-29, TRAINING.modes): about 90% / 50% / 10% of players' attempts reach the last
// check on Normal / Hard / Insane. A player does about as well as the bot does at half a mode's multiplier (the GM's
// own runs against the bot's with the same force), so Hard and Insane are played at half here. Normal can't be halved:
// there the bot falls a little short of a player.
// The bands are wide: a rate over 76 attempts moves about 5 points either way on a reshuffle of the dice, and single
// weeks differ far more (at Insane's x9.5, from no attempt meeting the last check to a quarter of them).

const PLAYER_EDGE = 2;
const VET = 700;
const S = TRAINING.siege;
/** Weeks from the latest new multiplier on (TRAINING.modes.siegeFrom: 2026-W53), so the plays meet what players will. */
const GOES = [
  { week: '2026-W53', seed: 1000, maze: undefined },
  { week: '2027-W01', seed: 8919, maze: snail },
  { week: '2027-W02', seed: 16838, maze: undefined },
  { week: '2027-W03', seed: 24757, maze: snail },
];
const PLAYS = {
  fresh: { vet: 0, modeHp: 1 },
  normal: { vet: VET, modeHp: 1 },
  hard: { vet: VET, modeHp: modeHpOf('hard', GOES[0].week) / PLAYER_EDGE },
  insane: { vet: VET, modeHp: modeHpOf('insane', GOES[0].week) / PLAYER_EDGE },
};
type Play = keyof typeof PLAYS;
const NAMES = Object.keys(PLAYS) as Play[];

const attempts = SIEGE_FORCES.flatMap((f) => GOES.map((go) => ({ f, go })));
/** Each play's results, in the order of `attempts`. */
const outs = {} as Record<Play, BotOut[]>;

/** The share of a play's attempts that met check `i` (0: wave 10). */
const met = (play: Play, i: number) => mean(outs[play].map((o) => (o.checkDmg!.length > i ? 1 : 0)));
const LAST = S.checks.length - 1;
const total = (o: BotOut) => o.dmg ?? 0;

beforeAll(async () => {
  const all = await runBots(NAMES.flatMap((p) => attempts.map(({ f, go }) => ({
    units: PLAYS[p].vet ? seasoned(f.units, PLAYS[p].vet) : f.units,
    seed: go.seed, siege: go.week, maze: go.maze, modeHp: PLAYS[p].modeHp, maxWaves: S.checks[LAST],
  }))));
  NAMES.forEach((p, n) => { outs[p] = all.slice(n * attempts.length, (n + 1) * attempts.length); });

  const rows = NAMES.map((p) => {
    const dmg = S.checks.map((_, i) => Math.round(median(outs[p].flatMap((o) => o.checkDmg![i] ?? []))));
    return `${p.padEnd(7)} x${PLAYS[p].modeHp}: met ${S.checks.map((w, i) => `${w}: ${Math.round(met(p, i) * 100)}%`).join('  ')} · median damage there ${dmg.join(' / ')}`;
  });
  const last = outs.normal.map((o) => o.checkDmg![LAST] ?? 0);
  rows.push(`milestones passed (seasoned, Normal): ${S.milestones.map((m) => `${m.dmg / 1000}k ${last.filter((d) => d >= m.dmg).length}/${last.length}`).join(', ')}`);
  for (const f of SIEGE_FORCES) {
    rows.push(`${f.name.padEnd(22)} ${NAMES.map((p) => `${p} ${attempts.flatMap((a, k) => (a.f === f ? [outs[p][k].dmg === undefined ? `fell ${outs[p][k].cleared + 1}` : `${outs[p][k].checks}: ${total(outs[p][k])}`] : [])).join(', ')}`).join(' | ')}`);
  }
  console.log(rows.join('\n'));
}, 300_000);

describe('Weekly Siege balance (bot)', () => {
  it('lets nearly every force meet the first check on Normal, even a fresh one', () => {
    expect(met('fresh', 0)).toBeGreaterThanOrEqual(0.85);
    expect(met('normal', 0)).toBeGreaterThanOrEqual(0.9);
  });

  it('takes a seasoned force to the last check most of the time on Normal, about half on Hard, seldom on Insane', () => {
    expect(met('normal', LAST), 'Normal').toBeGreaterThanOrEqual(0.75);
    expect(met('hard', LAST), 'Hard').toBeGreaterThanOrEqual(0.35);
    expect(met('hard', LAST), 'Hard').toBeLessThanOrEqual(0.65);
    expect(met('insane', LAST), 'Insane').toBeLessThanOrEqual(0.3);
    // Rare, not hopeless.
    expect(met('insane', LAST), 'Insane').toBeGreaterThan(0);
  });

  it('is a step harder in each mode', () => {
    expect(met('normal', LAST) - met('hard', LAST)).toBeGreaterThanOrEqual(0.15);
    expect(met('hard', LAST) - met('insane', LAST)).toBeGreaterThanOrEqual(0.15);
  });

  it('pays for veterancy: the same force on the same drafts nearly always hurts the colossus more once seasoned', () => {
    const more = attempts.filter((_, k) => total(outs.normal[k]) > total(outs.fresh[k])).length;
    expect(more / attempts.length).toBeGreaterThanOrEqual(0.75);
    expect(met('normal', LAST)).toBeGreaterThan(met('fresh', LAST));
  });

  it('makes each check worth more than the one before, so getting further always scores better', () => {
    for (const p of NAMES) for (const o of outs[p]) {
      o.checkDmg!.forEach((d, i) => { if (i) expect(d).toBeGreaterThan(o.checkDmg![i - 1]); });
    }
  });

  it('has no wall: no one wave ends more than a fifth of the attempts', () => {
    for (const p of NAMES) for (let w = 1; w < S.checks[LAST]; w++) {
      const fell = outs[p].filter((o) => o.checks! < S.checks.length && o.cleared + 1 === w).length;
      expect(fell / attempts.length, `${p}, wave ${w}`).toBeLessThanOrEqual(0.2);
    }
  });
});
