import { beforeAll, describe, expect, it } from 'vitest';
import { FORCES, SEEDS } from './testForces';
import { LEGS } from './map';
import type { BotOut } from './botJobs';
import { runBots } from './botPool';
import { flies, mean, median, type Probe } from './probe';

// Balance (bot): the sample forces fresh on the test maze, probed. The spec's targets, with 3 waves of slack: a fresh
// force reaches wave 25-30 (20-32 passes; 2026-11-13 the GM accepted ~30 after the melee floor), the bot leaks now and then in waves 8-15, and no flying wave (nor any one
// wave in 15-25) is a wall. The pad each boss dies on is only printed: bossHp (TRAINING.wave) is tuned by hand.
// The runs are played once, on botPool's threads, and shared by every check here.

const cases = FORCES.flatMap((f) => SEEDS.map((seed) => ({ f, seed })));
let outs: BotOut[] = [];
let runs: Probe[] = [];

beforeAll(async () => {
  outs = await runBots(cases.map(({ f, seed }) => ({ units: f.units, seed, maxWaves: 60, probe: true })));
  runs = outs.map((o) => o.probe!);
  const surv = Array.from({ length: 16 }, (_, i) => `${i + 12}:${runs.filter((p) => p.cleared >= i + 12).length}`);
  console.log(`cleared ${runs.map((p) => p.cleared).join(' ')}\nsurvivors ${surv.join(' ')}`);
}, 300_000);

describe('training balance (bot)', () => {
  it('takes a fresh force to about wave 25-30 (20-32 with slack)', () => {
    const m = mean(runs.map((p) => p.cleared));
    expect(m).toBeGreaterThanOrEqual(20);
    expect(m).toBeLessThanOrEqual(32);
  });

  it('prints the pad each boss dies on in waves 5-25 (bossHp is hand-tuned; no target)', () => {
    const pads = runs.flatMap((p) => p.bosses.filter((b) => b.wave >= 5 && b.wave <= 25).map((b) => b.pad));
    const counts = Array.from({ length: LEGS + 1 }, (_, k) => pads.filter((x) => x === k).length);
    console.log(`boss pads 0-${LEGS} (${LEGS}: got through) ${counts.join('/')}; median ${median(pads)}`);
    expect(pads.length).toBeGreaterThan(0);
  });

  it('ends runs on flying waves no more than its share of waves (no flying wall)', () => {
    const flyEnd = runs.filter((p) => p.fellFlying).length / runs.length;
    const waves = runs.flatMap((p) => Array.from({ length: p.fell }, (_, i) => i + 1));
    const flyShare = waves.filter(flies).length / waves.length;
    expect(flyEnd).toBeLessThanOrEqual(flyShare * 2);
  });

  it('has no step in waves 15-25: no one wave ends more than a third of the runs', () => {
    for (let w = 15; w <= 25; w++) {
      const lost = runs.filter((p) => p.fell === w).length;
      expect(lost, `wave ${w}`).toBeLessThanOrEqual(runs.length / 3);
    }
  });

  it('gets units out early: most runs have two crafted before wave 10 (2026-11-10 recipe pass)', () => {
    // Narrow forces of pricey units (three or so at 300+ pts) may still have only one out by then.
    const early = runs.map((p) => p.crafts.filter((w) => w < 10).length);
    console.log(`units crafted before wave 10: ${early.join(' ')}`);
    expect(early.filter((n) => n >= 2).length).toBeGreaterThanOrEqual(runs.length / 2);
    expect(early.filter((n) => n >= 1).length).toBeGreaterThanOrEqual(runs.length * 0.9);
  });

  it('leaks next to nothing on waves 1-2 (a sensible first Shard holds them)', () => {
    // A first draft with no good gun for walkers (Firepower shoots only flyers) may let one Echo by; most hold.
    const early = runs.map((p) => p.leaks.slice(1, 3).map((l) => l ?? 0));
    for (const l of early) expect(Math.max(...l)).toBeLessThanOrEqual(1);
    expect(early.filter((l) => l[0] + l[1] === 0).length).toBeGreaterThanOrEqual((runs.length * 2) / 3);
  });

  // Its own runs, stopped after wave 15: 18 runs miss the true share by some 10 points on the luck of the seeds, these
  // 144 by about 4, in a few seconds.
  it('leaks now and then in waves 8-15, but not every wave, and hardly any run ends there', async () => {
    const jobs = FORCES.flatMap((f) => Array.from({ length: 24 }, (_, i) => ({ units: f.units, seed: 101 + i, maxWaves: 15, probe: true })));
    const early = (await runBots(jobs)).map((o) => o.probe!);
    const mid = early.map((p) => p.leaks.slice(8, 16).filter((l) => l > 0).length);
    const share = mid.filter((n) => n > 0).length / early.length;
    const fell = early.filter((p) => p.fell >= 8 && p.fell <= 15).length / early.length;
    console.log(`waves 8-15: ${Math.round(share * 100)}% of ${early.length} runs leak, on ${(mean(mid) / 8 * 100).toFixed(1)}% of the waves; ${(fell * 100).toFixed(1)}% of runs end there`);
    expect(share).toBeGreaterThanOrEqual(0.3);
    expect(mean(mid) / 8).toBeLessThanOrEqual(0.6);
    expect(fell).toBeLessThanOrEqual(0.1);
  }, 300_000);

  // Since Training got about a fifth harder (enemyHp, wave.crowd, wave.wide), a narrow, pricey force (Spears of Dothea:
  // 3-5 units) may fall as early as wave 8; that's accepted. The floor only catches a force that can't get going at all.
  it('every sample force gets past wave 7', () => {
    console.log(cases.map(({ f, seed }, k) => `${f.name.padEnd(22)} ${String(f.units.reduce((n, u) => n + u.points, 0)).padStart(4)} pts ${f.units.length} units  seed ${seed}: wave ${outs[k].cleared}` +
      `  crafted ${outs[k].crafted}  luck ${outs[k].luck}  ${Math.round(outs[k].ms)} ms`).join('\n'));
    for (const o of outs) {
      expect(o.cleared).toBeGreaterThanOrEqual(7);
      expect(o.cleared).toBeLessThanOrEqual(38);
    }
  });
});
