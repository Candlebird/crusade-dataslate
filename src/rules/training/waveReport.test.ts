import { describe, expect, it } from 'vitest';
import { TRAINING } from '../downtimeData';
import { BASE } from './board';
import { LEGS } from './map';
import { startWave, step } from './run';
import { shardPiece } from './shards';
import { blankRun, testEnemy, testUnit } from './testRun';
import { LANE } from './flightLane';
import type { Enemy, TrainingRun } from './types';
import { closeReport, coversLane, coversRoute, noteLeaks } from './waveReport';

// The report's line: only what the wave's own numbers show.

const rifle = testUnit().guns[0];
/** An enemy about to step into the base. */
const atDoor = (o: Partial<Enemy>): Enemy => testEnemy({ x: BASE.x, y: BASE.y, leg: LEGS - 1, ...o });

/** A wave of just these enemies, played out with the leaks noted. */
function play(run: TrainingRun, enemies: Enemy[], dealt: Record<number, number> = {}): TrainingRun {
  startWave(run);
  run.queue = [];
  run.enemies = enemies;
  run.history!.slice(-1)[0].n = enemies.length;
  for (const p of run.pieces) if (p.kind !== 'rubble') p.guns.forEach((g) => { g.cd = 99; });
  for (let i = 0; i < 40 && run.phase === 'wave'; i++) noteLeaks(run, () => step(run, 0.05));
  for (const p of run.pieces) if (p.kind !== 'rubble') p.waveDealt = dealt[p.id] ?? 0;
  closeReport(run);
  return run;
}
/** Towers far from everything (they reach nothing). */
const far = (n: number, o = {}) => Array.from({ length: n }, (_, i) => testUnit({ id: i + 1, x: 58, y: 1 + 3 * i, ...o }));

describe('the wave report', () => {
  it('names what got through, how hurt it was and the base HP it cost', () => {
    const run = play({ ...blankRun() }, [atDoor({ hp: 80 }), atDoor({ hp: 100 })]);
    expect(run.report!.through).toEqual([{ kind: 'drone', flies: false, n: 2, left: 1.8 }]);
    expect(run.report!.text).toBe('Wave 1: 2 Echo Drones got past. Base −2 HP.');
    expect(run.report!.why).toBe('You had no towers. They got there barely hurt (90% of their wounds left).');
  });

  it('counts the towers that can hit flyers on their line', () => {
    const run = blankRun();
    const on = { x: Math.round((LANE[1].a.x + LANE[1].b.x) / 2), y: Math.round((LANE[1].a.y + LANE[1].b.y) / 2) };
    run.pieces = [testUnit({ id: 9, ...on }), ...far(3, { guns: [{ ...rifle, range: 1 }] }), shardPiece(20, { x: on.x + 3, y: on.y }, 'blast', 1, false)];
    expect(run.pieces.map((p) => coversLane(p as never))).toEqual([true, false, false, false, false]);
    play(run, [atDoor({ flies: true, hp: 50 })]);
    expect(run.report!.text).toContain('1 Echo Drone (flying) got past');
    expect(run.report!.why).toBe('Only 1 of your 5 towers can hit flyers on their line. It got there with 50% of its wounds left.');
  });

  it('blames shots for mirrors and light hits for armour, only when most towers have them', () => {
    const mirror = play({ ...blankRun(), pieces: far(3) }, [atDoor({ kind: 'mirror' })]);
    expect(mirror.report!.why).toMatch(/^3 of your 3 towers only shoot, and Mirrorshells take 40% from shots\./);
    const shell = play({ ...blankRun(), pieces: far(3) }, [atDoor({ kind: 'carapace' })]);
    expect(shell.report!.why).toMatch(/^3 of your 3 towers hit too lightly for their armour\./);
    const heavy = play({ ...blankRun(), pieces: far(3, { guns: [{ ...rifle, deadly: 4, range: 1 }] }) }, [atDoor({ kind: 'carapace' })]);
    expect(heavy.report!.why).toMatch(/^None of your 3 towers can hit walkers on their path\./);
  });

  it('says which it means when several kinds got through, and never "barely hurt" of the unhurt', () => {
    const run = play({ ...blankRun(), pieces: far(3) }, [atDoor({ kind: 'carapace', hp: 40 }), atDoor({ kind: 'carapace', hp: 40 }), atDoor({})]);
    expect(run.report!.text).toBe('Wave 1: 2 Carapaces and 1 Echo Drone got past. Base −5 HP.');
    expect(run.report!.why).toBe('3 of your 3 towers hit too lightly for the Carapaces’ armour. The 2 Carapaces got there with 40% of their wounds left.');
    const boss = play({ ...blankRun(), wave: 4 }, [atDoor({ kind: 'lord', hp: 84 }), atDoor({ kind: 'spitter' })]);
    expect(boss.report!.why).toMatch(/ The Echo Lord got there barely hurt \(84% of its wounds left\)\.$/);
    const fresh = play({ ...blankRun(), pieces: far(1) }, [atDoor({})]);
    expect(fresh.report!.why).toBe('Your one tower can’t hit walkers on their path. It got there unhurt.');
  });

  it('gives no reason when none stands out', () => {
    const run = { ...blankRun(), pieces: [testUnit({ id: 1, x: 20, y: 20, guns: [{ ...rifle, range: 200 }] })] };
    expect(coversRoute(run, run.pieces[0] as never)).toBe(true);
    play(run, [atDoor({ hp: 10 })]);
    expect(run.report!.why).toBe('It got there nearly dead (10% of its wounds left).');
  });

  it('says who did the most when nothing got through', () => {
    const run = { ...blankRun(), pieces: far(2) };
    run.pieces[1] = { ...run.pieces[1], name: 'Snipers' } as never;
    play(run, [testEnemy({ hp: 0 })], { 1: 10, 2: 30 });
    expect(run.phase).toBe('build');
    expect(run.report).toMatchObject({ through: [], text: 'Wave 1: nothing got through. Snipers did the most: 75% of the damage.' });
  });

  it('owns up to a nemesis’s tremors: base HP lost without a leak', () => {
    const shaking = (enemies: Enemy[]) => {
      const run = blankRun();
      run.nemesis = { name: 'Gorrak', sig: 'tremor', rematch: 0 } as unknown as TrainingRun['nemesis'];
      startWave(run);
      run.queue = [];
      run.enemies = [testEnemy({ kind: 'lord', nem: { born: 0, speed: 1, next: 0.05, regen: 99, armed: true } }), ...enemies];
      noteLeaks(run, () => step(run, 0.05));
      run.enemies[0].hp = 0;
      while (run.phase === 'wave') noteLeaks(run, () => step(run, 0.05));
      closeReport(run);
      return run.report!;
    };
    const n = TRAINING.shared.nemesis.tremor.dmg;
    expect(shaking([])).toMatchObject({ through: [], other: n, text: `Wave 1: nothing got through, but Gorrak’s tremors cost the base ${n} HP.` });
    const both = shaking([testEnemy({ ...atDoor({}), x: BASE.x - 1.4 })]);
    expect(both.text).toBe(`Wave 1: 1 Echo Drone got past. Base −${n + 1} HP, ${n} of it from Gorrak’s tremors.`);
  });

  it('reads an old-style siege’s colossus damage too (it has no damage checks)', () => {
    const run = blankRun();
    Object.assign(run, { siege: '2026-W40', wave: 24, finale: { final: 25, dealt: 0 } });
    startWave(run);
    run.finale!.dealt = 1234.4;
    run.enemies = [];
    run.queue = [];
    noteLeaks(run, () => step(run, 0.05));
    closeReport(run);
    expect(run.report!.text).toBe('Wave 25: 1,234 damage to the colossus.');
  });

  it('still writes a line when the base falls, and starts afresh with the next wave', () => {
    const run = play({ ...blankRun(), baseHp: 1 }, [atDoor({}), atDoor({ kind: 'brute' })]);
    expect(run.phase).toBe('over');
    expect(run.report!.text).toMatch(/^Wave 1: 1 Brute and 1 Echo Drone got past\. Base −1 HP\./);
    const two = play({ ...blankRun() }, [atDoor({})]);
    two.draft = { step: 'done', hand: [], placed: [] };
    play(two, [testEnemy({ hp: 0 })]);
    expect(two.report).toMatchObject({ w: 2, through: [] });
  });
});
