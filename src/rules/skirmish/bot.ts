import { SKIRMISH, type Side } from './data';
import { restProblem } from './game';
import { blastRadius, modelsLeft, moveBudget, trace, unitOf, volley, type Body, type TurnInput, type World } from './sim';

// A plain opponent for practice (and the tests' long games): each of its units in turn tries a fan of aims with each
// weapon, traces one true shot for each, and takes the one that lands nearest the most enemy strength. Melee units walk
// in and swing when a foe is in reach. It doesn't move to shoot, and it doesn't read the wobble.

function value(w: World, b: Body): number {
  return modelsLeft(w, b) * unitOf(w, b).tough + 1;
}

export function botTurn(w: World, side: Side): TurnInput {
  const mine = w.bodies.filter((b) => b.side === side && !b.out && !restProblem(w, side, b.i));
  const foes = w.bodies.filter((b) => b.side !== side && !b.out);
  let best: { score: number; t: TurnInput } = { score: -Infinity, t: { u: mine[0]?.i ?? 0, g: 0, ang: side === 'a' ? 450 : 1350, pow: 60 } };
  for (const b of mine) {
    const u = unitOf(w, b);
    u.guns.forEach((gun, g) => {
      const { n, per } = volley(w, b, gun);
      const punch = n * per * Math.max(1, gun.blast > 1 ? 2 : 1) * (1 + gun.ap * 0.3) * Math.min(gun.deadly, 3);
      if (gun.melee) {
        const reach = moveBudget(u) + SKIRMISH.reachMelee;
        for (const f of foes) {
          const dx = f.x - b.x;
          if (Math.abs(dx) > reach || Math.abs(f.y - b.y) > 60) continue;
          const score = punch * value(w, f) * 1.1;
          const to = Math.round(f.x - Math.sign(dx || 1) * (f.r + b.r + 2));
          if (score > best.score) best = { score, t: { u: b.i, g, to, ang: dx > 0 ? 0 : 1800, pow: 0 } };
        }
        return;
      }
      for (let ang = 50; ang <= 1750; ang += 50) for (let pow = 25; pow <= 100; pow += 15) {
        const p = trace(w, b, gun, ang, pow);
        const R = blastRadius(gun) + 6;
        let score = 0;
        for (const o of w.bodies) {
          if (o.out) continue;
          const dx = o.x - p.x;
          const dy = o.y - p.y;
          const near = p.hit === o ? 1 : dx * dx + dy * dy <= (R + o.r) * (R + o.r) ? 0.6 : 0;
          score += (o.side === side ? -1.5 : 1) * near * value(w, o);
        }
        score *= punch;
        if (score > best.score) best = { score, t: { u: b.i, g, ang, pow } };
      }
    });
  }
  return best.t;
}
