import type { Side } from './data';
import { restProblem } from './game';
import { blastRadius, bodyOf, cloneWorld, modelsLeft, moveBudget, trace, TurnRunner, unitOf, volley, type Body, type TurnInput, type World } from './sim';

// A plain opponent for practice (and the tests' long games): each of its units in turn tries a fan of aims with each
// weapon, traces one true shot for each, and takes the one that lands nearest the most enemy strength. Melee units close
// in (walking or leaping) and lunge along whichever line strikes a foe. It doesn't move to shoot, and it doesn't read the wobble.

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
        // Stay, or close in on the nearest foe (walking, and leaping), then lunge along a fan of lines.
        const f = foes.slice().sort((p, q) => Math.abs(p.x - b.x) - Math.abs(q.x - b.x))[0];
        if (!f) return;
        const dir = f.x > b.x ? 1 : -1;
        const step = Math.min(moveBudget(u), Math.max(0, Math.abs(f.x - b.x) - f.r - b.r - 30));
        const moves: Partial<TurnInput>[] = [{}];
        if (step > 10) moves.push({ to: Math.round(b.x + dir * step) }, { fly: [Math.round(b.x + dir * step), Math.round(f.y - 30)] });
        for (const mv of moves) {
          const copy = cloneWorld(w);
          new TurnRunner(copy, side, { u: b.i, g, ang: 0, pow: 0, ...mv }).moveOnly();
          const at = bodyOf(copy, side, b.i);
          if (!at || at.out) continue;
          // Nothing in reach: closing in is still worth a little (less than any shot that lands near a foe).
          const gain = Math.abs(f.x - b.x) - Math.abs(f.x - at.x);
          if (gain > 10 && 1e-3 * gain > best.score) best = { score: 1e-3 * gain, t: { u: b.i, g, ang: dir > 0 ? 0 : 1800, pow: 100, ...mv } };
          for (let ang = -600; ang <= 600; ang += 50) {
            const a = dir > 0 ? (ang + 3600) % 3600 : 1800 - ang;
            const p = trace(copy, at, gun, a, 100);
            if (!p.hit) continue;
            const score = punch * value(w, p.hit) * (p.hit.side === side ? -1.5 : 1.1);
            if (score > best.score) best = { score, t: { u: b.i, g, ang: a, pow: 100, ...mv } };
          }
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
