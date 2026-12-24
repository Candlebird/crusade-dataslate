import { stasisOn } from './kits';
import { TRAINING, TRAINING_ENEMIES, type TrainingEnemyKind } from '../downtimeData';
import { affixPace, affixPlan } from './affixes';
import { BASE, dist, inTerrain, mapOf } from './board';
import { LEGS, N, WAYPOINTS, centre, heading, mapFor, route, type MapState } from './map';
import { budgetMul } from './nexus';
import { pick, rand, randInt, type Rng } from './rng';
import { finalOf } from './finaleCore';
import { siegeDice, waveDice } from './siege';
import { modePlan } from './modes';
import { noteMet } from './tally';
import type { Enemy, SpawnPlan, Tile, TrainingRun } from './types';
import { costOf, countFor, isElite, waveKind, waveTheme } from './waveKinds';

// Waves: what comes (budget by force points, one kind a wave, elites, flyers, bosses, scouts, ambushers, HP scaling),
// spawning and walking.

const W = TRAINING.wave;
const R = TRAINING.route;
const F = TRAINING.finale;

/** Every TRAINING.wave.bossEvery-th wave brings an Echo Lord. */
export const isBossWave = (w: number) => w > 0 && w % W.bossEvery === 0;

/** Every TRAINING.wave.flyEvery-th wave flies, but never a boss wave: every Echo Lord walks (the siege's damage checks too). */
export const isFlyWave = (w: number) => w > 0 && w % W.flyEvery === 0 && !isBossWave(w);

/** What wave `w` is, for the HUD: 'Flying' or 'Boss'. */
export const waveTags = (w: number): string[] => [
  ...(isFlyWave(w) ? ['Flying'] : []),
  ...(isBossWave(w) ? ['Boss'] : []),
];

/** The points a force of `power` points is met with: all of them up to fullPoints, overRate of each point past it
 *  (fresh units added to a force are slow to earn their keep). The Weekly Siege's waves go by it too. */
export const wavePoints = (power: number) => Math.min(power, W.fullPoints) + Math.max(0, power - W.fullPoints) * W.overRate;

/** What wave `w`'s enemies cost in all, for a force of `power` points: base a perPoints, × w^curve × growth^(w−1),
 *  × earlyBudget[w−1] on the first waves (fewer of them, while a Shard or two holds the maze). */
export const waveBudget = (power: number, w: number) =>
  W.base * (power / W.perPoints) * w ** W.curve * W.growth ** (w - 1) * (W.earlyBudget[w - 1] ?? 1);

/** How many times its wounds every enemy has on wave `w`: hpGrowth a wave from hpFrom to hpTo, lateGrowth a wave past it. */
export const lateHp = (w: number) =>
  W.hpGrowth ** (Math.min(Math.max(w, W.hpFrom), W.hpTo) - W.hpFrom) * W.lateGrowth ** Math.max(0, w - W.hpTo);

/** How tough a flyer is on wave `w` beside a walker: flyHp, fading flyFade a wave (the guns on the lane grow slower than the maze). */
export const flyHpAt = (w: number) => W.flyHp * W.flyFade ** (w - 1);

/** How many times tougher everything is on a ground wave `w` (not a flying wave): earlyHp[w−1] on the first
 *  waves (a gentle start), groundGrowth a wave from groundFrom to groundTo, groundLate a wave after, and ease a wave
 *  less from easeFrom to easeTo (the run-up to the wave-25 Lord), held after. */
export const groundHpAt = (w: number, lv = w) =>
  isFlyWave(w) ? 1
    : (W.earlyHp[lv - 1] ?? 1)
      * W.groundGrowth ** Math.max(0, Math.min(lv, W.groundTo) - W.groundFrom + 1) * W.groundLate ** Math.max(0, lv - W.groundTo)
      * W.ease ** Math.max(0, Math.min(lv, W.easeTo) - W.easeFrom + 1);

/** The level wave `w` is planned at (budget, wounds): itself up to TRAINING.finale.from, held there after (climbAt does the rest). */
export const levelOf = (w: number) => Math.min(w, F.from);

/** How many times tougher wave `w` is than its level, in a run whose Final is `final`: climb a wave past finale.from up
 *  to the Final, then (Endless) endless a wave, rise more for every riseEvery waves gone, endlessMax at most. */
export function climbAt(w: number, final: number = F.from): number {
  let m = 1;
  for (let k = F.from + 1; k <= w; k++) m *= k <= final ? F.climb : Math.min(F.endlessMax, F.endless + F.rise * Math.floor((k - final - 1) / F.riseEvery));
  return m;
}

/** How many times its wounds every enemy has on wave `w` past the level's own: lateHp at its level × climbAt. */
export const climbHp = (w: number, final: number = F.from) => lateHp(levelOf(w)) * climbAt(w, final);

/** How many times tougher every enemy but the Lord is on wave `w`: minionGrowth a wave from wave 1 (bosses go by bossHp). */
export const minionHpAt = (w: number) => W.minionGrowth ** Math.max(0, w - 1);

/** How tough the Echo Lord is on wave `w`, beside its share of the budget: bossHp by boss wave, the last holding on. */
export const bossHpAt = (w: number) => W.bossHp[Math.min(W.bossHp.length, Math.max(1, Math.floor(w / W.bossEvery))) - 1];

/** Wave `w`'s spawns for a force of `power` points, sorted by time (rolls `r`): one kind (waveKinds.ts), as many as
 *  the budget buys (past maxCount, or flyMax on a flying wave, the rest makes them tougher), every eliteEvery-th an
 *  elite; a boss wave's escorts take `escorts` of the budget (finale.escorts from finale.from, the boss keeping its old
 *  share, so the wave after is no cliff). A flying wave brings flyShare of the budget, its flyers flyHpAt as tough (a
 *  boss wave never flies: isFlyWave). Past finale.from a
 *  wave is planned at its level (levelOf) and climbAt times as tough, for a run whose Final is `final`. `kinds`: the
 *  wave's kinds (themeOf; two split the budget and the count), else one rolled on `r`. */
export function planFor(r: Rng, power: number, w: number, final: number = F.from, kinds?: TrainingEnemyKind[]): SpawnPlan[] {
  const lv = levelOf(w);
  const boss = isBossWave(w);
  // Flyers skip the maze, so a flying wave brings only flyShare of the budget.
  const flies = isFlyWave(w);
  const budget = waveBudget(power, lv) * (flies ? W.flyShare : 1);
  const minions = boss ? budget * (w >= F.from ? F.escorts : W.escorts) : budget;
  const theme = kinds?.length ? kinds : [waveKind(r, w, flies)];
  const tough = climbHp(w, final) * groundHpAt(w, lv) * TRAINING.enemyHp;
  // Endless lords and flyers climb faster still (a wave's walking escorts are what keeps the climb free of cliffs).
  const deep = Math.max(0, w - final);
  const each = tough * minionHpAt(lv) * (flies ? flyHpAt(lv) * F.endlessFly ** deep : 1);
  const bossMul = Math.max(W.bossMin, (budget * (1 - W.escorts)) / costOf('lord'));

  const out: SpawnPlan[] = [];
  let at = 0;
  // Two kinds come interleaved: each its share of the budget and of the count, each spaced twice as wide.
  const max = Math.max(1, Math.floor(((flies ? W.flyMax : W.maxCount) - (boss ? 1 : 0)) / theme.length));
  theme.forEach((kind, j) => {
    const { n, hpMul } = countFor(kind, minions / theme.length, max);
    let t = (j * W.gap) / 2;
    for (let i = 0; i < n; i++) {
      out.push(spawnPlan(r, kind, t, hpMul * each, flies, isElite(w, i)));
      t += theme.length * W.gap * (0.7 + 0.6 * rand(r));
    }
    at = Math.max(at, t);
  });
  if (boss) {
    const s = spawnPlan(r, 'lord', at / 2, 1, false, false);
    s.hp = TRAINING_ENEMIES.lord.hp * tough * bossMul * bossHpAt(w) * F.endlessBoss ** deep;
    out.push(s);
  }
  return out.sort((a, b) => a.at - b.at);
}

/** One spawn: where it comes in (Scouts on pad scoutAt), its wounds (Scouts, Ambushers and elites adjusted). */
function spawnPlan(r: Rng, kind: TrainingEnemyKind, at: number, hpMul: number, flies: boolean, elite: boolean): SpawnPlan {
  const def = TRAINING_ENEMIES[kind];
  const leg = def.spawn === 'scout' ? R.scoutAt : 0;
  const c = centre(WAYPOINTS[leg]);
  const share = def.spawn === 'scout' ? W.scoutHp : def.spawn === 'ambush' ? W.ambushHp : 1;
  const hp = def.hp * hpMul * share * (elite ? W.eliteHp : 1);
  const x = c.x + (rand(r) - 0.5) * 0.6;
  const y = c.y + (rand(r) - 0.5) * 0.6;
  return { kind, at, leg, x, y, hp, flies, ...(elite ? { elite } : {}) };
}

/** How many times thicker a force's waves come for its width from wave `wide.fromWave` (the first waves are a Shard's
 *  to hold): `wide.per` more for each unit that can train past `wide.from`, up to `wide.max` of them (many cheap recipes
 *  fill sooner than a few dear ones). */
export const wideMul = (run: Pick<TrainingRun, 'recipes'>, w: number) =>
  w < W.wide.fromWave ? 1 : 1 + W.wide.per * Math.min(W.wide.max, Math.max(0, run.recipes.length - W.wide.from));

/** Wave `w`'s spawns, sorted by time, rolling `r`: the force's width, the middle Lords' wounds, the Nexus's budget and
 *  affixes on them (nexus.ts, affixes.ts), and a Hard or Insane mode's wounds (modes.ts). */
const nexusWave = (r: Rng, run: TrainingRun, w: number) =>
  modePlan(run, w, affixPlan(r, run, midLordPlan(run, w, planFor(r, wavePoints(run.power) * wideMul(run, w) * budgetMul(run), w, finalOf(run), themeOf(run, w)))));

/** The middle Lords' extra wounds (wave.midLord). A Weekly Siege keeps its waves, so the week's scores stay comparable. */
function midLordPlan(run: Pick<TrainingRun, 'siege'>, w: number, plans: SpawnPlan[]): SpawnPlan[] {
  const mul = run.siege ? 1 : W.midLord[w] ?? 1;
  if (mul !== 1) for (const p of plans) if (TRAINING_ENEMIES[p.kind].spawn === 'boss') p.hp *= mul;
  return plans;
}

/** Wave `w`'s kinds, from its own dice (the week's in a siege): fixed from the run's start, so the preview holds. */
export const themeOf = (run: TrainingRun, w: number): TrainingEnemyKind[] => waveTheme(siegeDice(run, 'kind', w), w, isFlyWave(w));

/** The next `n` waves (wave.preview by default) as they will come, each with its number (copies of the dice; the
 *  ones past the next may differ in where and when, never in what). */
export function previewWaves(run: TrainingRun, n: number = W.preview): { w: number; plans: SpawnPlan[] }[] {
  return Array.from({ length: n }, (_, i) => {
    const w = run.wave + 1 + i;
    return { w, plans: nexusWave(waveDice(run, w, { rng: run.rng }), run, w) };
  });
}

/** Wave `w`'s spawns, sorted by time (rolls the run's dice; a siege's own for the wave). */
export const planWave = (run: TrainingRun, w: number): SpawnPlan[] => nexusWave(waveDice(run, w, run), run, w);

/** The next wave as startWave will plan it, without touching the run (rolls on a copy of the dice). */
export const previewWave = (run: TrainingRun): SpawnPlan[] => nexusWave(waveDice(run, run.wave + 1, { rng: run.rng }), run, run.wave + 1);

/** A wave's spawns grouped by kind, for the preview: how many, how many elites, a plain one's wounds, and if they fly. */
export interface PreviewGroup {
  kind: TrainingEnemyKind;
  n: number;
  elites: number;
  hp: number;
  flies: boolean;
}

export function previewGroups(plans: SpawnPlan[]): PreviewGroup[] {
  const groups = new Map<TrainingEnemyKind, PreviewGroup>();
  for (const s of plans) {
    const g = groups.get(s.kind) ?? { kind: s.kind, n: 0, elites: 0, hp: 0, flies: s.flies };
    g.n += 1;
    if (s.elite) g.elites += 1;
    else g.hp = Math.round(s.hp);
    if (!g.hp) g.hp = Math.round(s.hp / W.eliteHp);
    groups.set(s.kind, g);
  }
  return [...groups.values()];
}

/** The wave's one kind (not the boss), for the preview and the log. */
export const mainKind = (plans: SpawnPlan[]): TrainingEnemyKind | undefined =>
  plans.find((s) => TRAINING_ENEMIES[s.kind].spawn !== 'boss')?.kind;

/** Does the size×size patch at `a` share a cell with the 2×2 area at `t`? */
const touches = (a: Tile, s: number, t: Tile) => a.x <= t.x + 1 && t.x <= a.x + s - 1 && a.y <= t.y + 1 && t.y <= a.y + s - 1;

/** Dangerous terrain for a run: `n` patches, TRAINING.terrain.onRoute of them on `route` cells (the empty map's route). */
export function layCover(r: Rng, n: number, route: Tile[], taken: Tile[] = []): Tile[] {
  const s = TRAINING.terrain.size;
  const half = Math.floor(s / 2);
  const onRoute = Math.round(n * TRAINING.terrain.onRoute);
  const out: Tile[] = [];
  const ok = (a: Tile) =>
    a.x >= 0 && a.y >= 0 && a.x + s <= N && a.y + s <= N
    && !WAYPOINTS.some((t) => touches(a, s, t))
    && ![...taken, ...out].some((c) => Math.abs(c.x - a.x) < s && Math.abs(c.y - a.y) < s);
  for (let guard = 0; guard < 500 && out.length < n; guard++) {
    const c = out.length < onRoute && route.length ? pick(r, route) : undefined;
    const a = c ? { x: c.x - half, y: c.y - half } : { x: randInt(r, 0, N - s), y: randInt(r, 0, N - s) };
    if (ok(a)) out.push(a);
  }
  return out;
}

/** A new run's dangerous terrain: TRAINING.terrain.patches patches (and `extra` more: the Derelict Fleet), biased to the empty map's route. */
export const runCover = (r: Rng, extra = 0): Tile[] =>
  layCover(r, randInt(r, TRAINING.terrain.patches[0], TRAINING.terrain.patches[1]) + extra, route(mapFor([])));

/** An enemy on the field from a spawn plan (id run.nextId++), met for the bestiary. A nemesis plan gets its tricks
 *  through `nem` (nemesis.ts sets them up), a real lord's through `lord` (lords.ts); an Armoured one its `hard`; the
 *  Final boss `final`. */
export function spawnOne(run: TrainingRun, s: SpawnPlan): Enemy {
  const next = centre(WAYPOINTS[Math.min(LEGS, s.leg + 1)]);
  const e: Enemy = {
    id: run.nextId++, kind: s.kind, x: s.x, y: s.y, leg: s.leg, face: Math.atan2(next.y - s.y, next.x - s.x),
    hp: s.hp, maxHp: s.hp, flies: s.flies, ...(s.elite ? { elite: true } : {}), status: {}, dots: [], regrab: 0,
    ...(s.nemesis ? { nem: { born: run.t, speed: 1, next: 0, regen: 0 } } : {}),
    ...(s.lord !== undefined ? { lord: { i: s.lord, next: 0, ward: 0, burst: 0 } } : {}),
    ...(s.hard ? { hard: s.hard } : {}), ...(s.final ? { final: true as const } : {}),
  };
  run.enemies.push(e);
  noteMet(run, e);
  return e;
}

/** Move due spawns from run.queue into run.enemies. */
export function spawnDue(run: TrainingRun): void {
  while (run.queue.length && run.queue[0].at <= run.t) spawnOne(run, run.queue.shift()!);
}

/** An enemy's speed now, in cells a second (earlyPace on the first waves; slow, daze; dangerous terrain underfoot; a nemesis's rage and
 *  Vengeful; a real lord's Surge; a Support's Stasis field; the Nexus's Swift, Warp Currents and Vengeful rushes). */
export function speedOf(run: TrainingRun, e: Enemy): number {
  const slow = (e.status.slow ?? 0) > 0 ? TRAINING.slowMul : 1;
  const daze = (e.status.daze ?? 0) > 0 ? TRAINING.dazeMul : 1;
  const surge = (e.lord?.burst ?? 0) > 0 ? TRAINING.nexus.tricks.burst.mul : 1;
  // A Weekly Siege's colossus strides over dangerous terrain, siegeSpeed as fast.
  const colossus = !!run.siege && !!e.final;
  const T = TRAINING.terrain;
  const ground = !e.flies && !colossus && inTerrain(run, e.x, e.y) ? 1 - (TRAINING_ENEMIES[e.kind].spawn === 'boss' ? T.bossSlow : T.slow) : 1;
  return TRAINING_ENEMIES[e.kind].speed * TRAINING.walkMul * (W.earlyPace[run.wave - 1] ?? 1) * slow * daze * ground * (e.nem?.speed ?? 1) * surge
    * affixPace(run, e) * (colossus ? TRAINING.finale.siegeSpeed : 1) * (1 - stasisOn(run, e));
}

/** Base HP an enemy costs if it gets through: its own leak, or leak.elite for an elite; a boss its leak × the share
 *  of its wounds left (rounded up), never below leak.bossMin. */
export function leakCost(e: Enemy): number {
  const def = TRAINING_ENEMIES[e.kind];
  if (def.spawn !== 'boss') return Math.max(def.leak, e.elite ? TRAINING.leak.elite : 0);
  return Math.max(TRAINING.leak.bossMin, Math.ceil(def.leak * Math.min(1, Math.max(0, e.hp) / e.maxHp)));
}

/** Is it standing still this step: held, stunned or dead. */
const still = (e: Enemy) => e.hp <= 0 || e.heldBy !== undefined || (e.status.stun ?? 0) > 0;

/** Has it reached the base. */
export const atBase = (e: Enemy) => e.leg >= LEGS - 1 && dist(e.x, e.y, BASE.x, BASE.y) <= BASE.radius;

/**
 * Move an enemy `step` cells along its route: a walker cell to cell down the flow field, a flyer straight for the next
 * pad. Reaching a pad's middle it starts the next leg; an Ambusher reaching pad ambushFrom comes out on pad ambushAt.
 */
export function move(m: MapState | undefined, e: Enemy, step: number): void {
  for (let guard = 0; guard < 16 && step > 1e-9 && !atBase(e); guard++) {
    const goal = centre(WAYPOINTS[e.leg + 1]);
    const to = e.flies || !m ? goal : heading(m, e.leg, e.x, e.y);
    const d = dist(e.x, e.y, to.x, to.y);
    if (d > 1e-9) e.face = Math.atan2(to.y - e.y, to.x - e.x);
    if (d > step) {
      e.x += ((to.x - e.x) / d) * step;
      e.y += ((to.y - e.y) / d) * step;
      return;
    }
    e.x = to.x;
    e.y = to.y;
    step -= d;
    if (e.leg < LEGS - 1 && to.x === goal.x && to.y === goal.y) {
      e.leg += 1;
      if (TRAINING_ENEMIES[e.kind].spawn === 'ambush' && !e.jumped && e.leg === R.ambushFrom) {
        const p = centre(WAYPOINTS[R.ambushAt]);
        Object.assign(e, { x: p.x, y: p.y, leg: R.ambushAt, jumped: true });
        return;
      }
    }
  }
}

/** The base takes `n` HP, but no wave takes more than TRAINING.leak.waveCap of the whole base. */
export function hurtBase(run: TrainingRun, n: number): void {
  const room = Math.max(0, TRAINING.baseHp * TRAINING.leak.waveCap - (run.waveLost ?? 0));
  const lost = Math.min(n, room, run.baseHp);
  run.waveLost = (run.waveLost ?? 0) + lost;
  run.baseHp -= lost;
}

/** Walk every enemy not held or stunned (flyers straight pad to pad); ambush jumps; leaks cost run.baseHp, count
 *  run.leaked; the Final boss getting through marks run.finale.through (run.ts ends the run). A siege's colossus at an
 *  earlier damage check walks off the map at the base instead: no cost, no leak, and the run goes on. */
export function walk(run: TrainingRun, dt: number): void {
  let m: MapState | undefined;
  const gone = new Set<number>();
  for (const e of run.enemies) {
    if (still(e)) continue;
    if (!e.flies) m ??= mapOf(run);
    move(m, e, speedOf(run, e) * dt);
    if (atBase(e)) {
      if (e.final && run.siege && run.finale && run.wave < run.finale.final) {
        run.log.push(`The colossus walks on past the base: ${Math.round(run.checks?.[run.checks.length - 1] ?? 0).toLocaleString()} damage at damage check ${run.checks?.length ?? 1}.`);
        gone.add(e.id);
        continue;
      }
      hurtBase(run, leakCost(e));
      run.leaked += 1;
      if (e.final && run.finale) run.finale.through = true;
      gone.add(e.id);
    }
  }
  if (gone.size) run.enemies = run.enemies.filter((e) => !gone.has(e.id));
}
