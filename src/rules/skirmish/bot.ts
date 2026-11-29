import type { Side } from './data';
import { restProblem } from './game';
import { applySetup, blastRadius, bodyOf, cloneWorld, contactFoe, modelsLeft, moveBudget, placeAt, stepUnits, trace, TurnRunner, unitOf, volley, type Body, type Placement, type SetupStep, type TurnInput, type World } from './sim';

// A plain opponent for practice (and the tests' long games). For each unit that may act it tries a few moves: stay,
// walk toward the nearest foe, and (a unit with melee weapons) a fan of leaps at it. From where each move ends it aims
// every ranged weapon on its own, tracing one true shot for each of a fan of aims, and scores what it would strike.
// It takes the best unit and move. It doesn't read the wobble.

function value(w: World, b: Body): number {
  return modelsLeft(w, b) * unitOf(w, b).tough + 1;
}

/** A weapon's weight for the bot: its hits, AP, Blast and Deadly. */
function punch(w: World, b: Body, g: number): number {
  const gun = unitOf(w, b).guns[g];
  const { n, per } = volley(w, b, gun);
  return n * per * (gun.blast > 1 ? 2 : 1) * (1 + gun.ap * 0.3) * Math.min(gun.deadly, 3);
}

/** The best aim for one ranged weapon from where `b` stands, and its score. */
function bestAim(w: World, side: Side, b: Body, g: number, coarse: boolean): { score: number; aim: [number, number, number] } {
  const gun = unitOf(w, b).guns[g];
  const R = blastRadius(gun) + 6;
  let best = { score: 0, aim: [g, b.face > 0 ? 450 : 1350, 60] as [number, number, number] };
  const step = coarse ? 100 : 50;
  for (let ang = 50; ang <= 1750; ang += step) for (let pow = 25; pow <= 100; pow += coarse ? 25 : 15) {
    const p = trace(w, b, gun, ang, pow);
    let score = 0;
    for (const o of w.bodies) {
      if (o.out) continue;
      const dx = o.x - p.x;
      const dy = o.y - p.y;
      const near = p.hit === o ? 1 : dx * dx + dy * dy <= (R + o.r) * (R + o.r) ? 0.6 : 0;
      score += (o.side === side ? -1.5 : 1) * near * value(w, o);
    }
    if (score > best.score) best = { score, aim: [g, ang, pow] };
  }
  return { score: best.score * punch(w, b, g), aim: best.aim };
}

export function botTurn(w: World, side: Side): TurnInput {
  const mine = w.bodies.filter((b) => b.side === side && !b.out && !restProblem(w, side, b.i));
  const foes = w.bodies.filter((b) => b.side !== side && !b.out);
  let best: { score: number; t: TurnInput } = { score: -Infinity, t: { u: mine[0]?.i ?? 0, aims: [] } };
  for (const b of mine) {
    const u = unitOf(w, b);
    const f = foes.slice().sort((p, q) => Math.abs(p.x - b.x) - Math.abs(q.x - b.x))[0];
    if (!f) break;
    const dir = f.x > b.x ? 1 : -1;
    const melee = u.guns.some((g) => g.melee);
    const ranged = u.guns.map((g, i) => (g.melee ? -1 : i)).filter((i) => i >= 0);
    const moves: { mv: Partial<TurnInput>; coarse: boolean }[] = [{ mv: {}, coarse: false }];
    const step = Math.min(moveBudget(u), Math.max(0, Math.abs(f.x - b.x) - f.r - b.r - 4));
    if (step > 10 && !u.immobile) {
      moves.push(u.flying
        ? { mv: { fly: [Math.round(b.x + dir * step), Math.round(f.y - f.r - b.r - 2)] }, coarse: true }
        : { mv: { to: Math.round(b.x + dir * step) }, coarse: true });
    }
    if (melee && !u.flying && !u.immobile) {
      for (const a of [150, 300, 450, 600, 750]) for (const pow of [40, 55, 70, 85, 100]) {
        moves.push({ mv: { leap: [dir > 0 ? a : 1800 - a, pow] }, coarse: true });
      }
    }
    for (const { mv, coarse } of moves) {
      const copy = cloneWorld(w);
      new TurnRunner(copy, side, { u: b.i, aims: [], ...mv }).moveOnly();
      const at = bodyOf(copy, side, b.i);
      if (!at || at.out) continue;
      let score = 0;
      // Melee on landing.
      const foe = melee ? contactFoe(copy, at) : undefined;
      if (foe) {
        const blows = u.guns.reduce((n, g, i) => (g.melee ? n + punch(copy, at, i) : n), 0);
        score += blows * value(copy, foe) * 1.2;
      }
      const aims: [number, number, number][] = [];
      for (const g of ranged) {
        const r = bestAim(copy, side, at, g, coarse);
        if (r.score > 0) {
          score += r.score;
          aims.push(r.aim);
        }
      }
      // Closing in is worth a little, less than anything that lands.
      if (melee && !foe) score += 1e-3 * Math.max(0, Math.abs(f.x - b.x) - Math.abs(f.x - at.x));
      // Staying out of the water's reach.
      if (at.y > copy.water - 40) score -= 1;
      if (score > best.score) best = { score, t: { u: b.i, aims, ...mv } };
    }
  }
  return best.t;
}

/**
 * The bot's deployment: most units stay where they spawned; an Immobile unit takes the highest ground it may; an
 * Ambusher goes as close to an enemy as it may; a Scout moves as far toward the enemy as it may.
 */
export function botSetup(w: World, step: SetupStep): Placement[] {
  const copy = cloneWorld(w);
  const out: Placement[] = [];
  const toward = step.side === 'a' ? 1 : -1;
  // Try the step on a copy so each pick sees the ones before it.
  const tryAt = (i: number, x: number, y: number) => {
    const c = cloneWorld(copy);
    const res = applySetup(c, step, [...out, [i, x, y]]);
    const at = res[res.length - 1];
    return typeof at === 'string' ? undefined : at;
  };
  for (const i of stepUnits(w, step)) {
    const u = w.armies[step.side].units[i];
    const b = bodyOf(w, step.side, i)!;
    const free = step.kind === 'late' ? u.ambush : u.immobile;
    if (!free && !(step.kind === 'late' && u.scout)) continue;
    let best: { score: number; p: Placement } | undefined;
    const xs: number[] = [];
    if (free) for (let x = 30; x <= w.ground.w - 30; x += 16) xs.push(x);
    else for (let d = -240; d <= 240; d += 12) xs.push(Math.round(b.x + d));
    for (const x of xs) {
      const at = tryAt(i, x, free ? 0 : Math.round(b.y - 240));
      if (!at || typeof placeAt(cloneWorld(copy), step, i, x, free ? 0 : Math.round(b.y - 240)) === 'string') continue;
      const foes = copy.bodies.filter((o) => !o.out && o.side !== step.side);
      const near = Math.min(...foes.map((o) => Math.abs(o.x - at.x) + Math.abs(o.y - at.y) * 0.5), 1e9);
      const score = u.immobile && !u.ambush ? -at.y - near * 0.2 : step.kind === 'late' && u.ambush ? -near - at.y * 0.3 : (at.x - b.x) * toward - at.y * 0.2;
      if (!best || score > best.score) best = { score, p: [i, x, free ? 0 : Math.round(b.y - 240)] };
    }
    if (best) out.push(best.p);
  }
  return out;
}
