import { dist, SQUARE, zoneOf, zoneSquares } from './board';
import { atHalf, canShoot, gunRange, has, mainKit, rulesOf, woundsLeft } from './combat';
import { average, resume } from './dice';
import { actions, arriveSquares, castable, chargeTargets, choiceOf, edgeDist, hasGuns, kindOf, moves, ready, speed, type Action, type Order } from './engine';
import { alive, toughOf } from './profile';
import { rideOf } from './transport';
import { onTable, other, unitById, type SideIx, type ZBattle, type ZUnit } from './state';
import { ZONE_AI } from './zoneData';

// The AI: the group's decision trees (aiTrees.ts) give each order — charge, advance and shoot, rush to a marker —
// and where a tree leaves room it picks well: which unit goes next, which enemy, which square.

const pHit = (q: number) => (7 - Math.max(2, Math.min(6, q))) / 6;
const pWound = (def: number, ap: number) => 1 - (7 - Math.max(2, Math.min(6, def + ap))) / 6;

/** Wounds a unit's guns (or melee weapons) would deal a target, on average, from a square. */
export function expected(b: ZBattle, u: ZUnit, t: ZUnit, kind: 'shoot' | 'melee', from = u.sq): number {
  let w = 0;
  const def = mainKit(t).defense + (kind === 'shoot' && b.board.terrain[t.sq]?.cover ? 1 : 0);
  for (const m of alive(u.p)) for (const gi of m.guns) {
    const g = u.p.guns[gi];
    if (kind === 'melee' ? g.range !== 0 : g.range === 0) continue;
    if (kind === 'shoot' && !canShoot({ b }, u, m, gi, t, from)) continue;
    const kit = u.p.kits[m.kit];
    const hit = g.hooks.reduce((s, h) => (h.k === 'hit' && !h.c ? s + h.n : s), 0);
    const ap = g.hooks.reduce((s, h) => (h.k === 'ap' && !h.c ? s + h.n : s), 0);
    const blast = Math.min(alive(t.p).length, Math.max(1, ...g.hooks.map((h) => (h.k === 'blast' ? h.n : 1))));
    const deadly = Math.min(toughOf(t.p), Math.max(1, ...g.hooks.map((h) => (h.k === 'deadly' ? h.n : 1))));
    w += average(g.attacks) * pHit(kit.quality - hit) * pWound(def, ap) * blast * deadly;
  }
  return w;
}

/** What wounding a unit is worth: its points per wound, more the likelier it falls, and what its going opens up. */
const worth = (b: ZBattle, t: ZUnit, wounds: number) => {
  if (wounds <= 0) return 0;
  const left = Math.max(1, woundsLeft(t));
  const per = t.points / Math.max(1, t.startWounds);
  const fall = Math.max(0, Math.min(1, wounds / left - ZONE_AI.fall));
  // Down to half strength it tests Morale, and may be gone or useless for a round.
  const shaky = !fall && !t.shaken && !atHalf(t) && left - wounds <= t.startWounds / 2 ? ZONE_AI.shaky * left * per : 0;
  return Math.min(wounds, left) * per + fall * left * per * (t.activated ? 0.5 : 0.8) + shaky + fall * clears(b, t) + (hero(t) ? 10 * fall : 0);
};
const hero = (t: ZUnit) => t.p.kits.some((k) => k.hero);

/** The best enemy for this unit to shoot from a square, and the value of it. */
export function bestShot(b: ZBattle, u: ZUnit, from = u.sq, smart = true): { t?: ZUnit; v: number } {
  const enemies = onTable(b).filter((x) => x.side !== u.side);
  if (!smart) {
    const t = enemies.filter((e) => expected(b, u, e, 'shoot', from) > 0).sort((x, y) => dist(b.board, from, x.sq) - dist(b.board, from, y.sq))[0];
    return { t, v: t ? 1 : 0 };
  }
  let best: { t?: ZUnit; v: number } = { v: 0 };
  for (const t of enemies) {
    const v = worth(b, t, expected(b, u, t, 'shoot', from));
    if (v > best.v) best = { t, v };
  }
  return best;
}

/** The value of charging a target: what it deals, less what comes back. */
function chargeValue(b: ZBattle, u: ZUnit, t: ZUnit): number {
  const dealt = expected(b, u, t, 'melee') + impactGuess(u);
  const back = t.shaken ? expected(b, t, u, 'melee') / 3 : expected(b, t, u, 'melee');
  return worth(b, t, dealt) - worth(b, u, back) * ZONE_AI.fear + (dealt > back ? 6 : 0);
}
const impactGuess = (u: ZUnit) => alive(u.p).reduce((s, m) => s + u.p.kits[m.kit].hooks.reduce((n, h) => (h.k === 'impact' ? n + h.n : n), 0), 0) * 0.5;

/** Markers the side doesn't hold yet. */
const wanted = (b: ZBattle, side: SideIx) => b.board.objectives
  .map((o, i) => ({ sq: o.sq, i, owner: o.owner }))
  .filter((o) => !b.gone[o.i] && b.control[o.i] !== side && o.owner !== side && !(b.carried[o.i] && onTable(b).some((u) => u.id === b.carried[o.i] && u.side === side)));

/**
 * The nearest marker the side still wants that fewer than two friends are closer to: a side with markers to spare
 * sends a unit or two to each, and the rest are free to fight.
 */
function goalFor(b: ZBattle, u: ZUnit): number | undefined {
  const mates = onTable(b).filter((x) => x.side === u.side && x.id !== u.id && !x.shaken);
  return wanted(b, u.side).map((o) => o.sq)
    .filter((sq) => mates.filter((x) => dist(b.board, x.sq, sq) < dist(b.board, u.sq, sq)).length < 2)
    .sort((x, y) => dist(b.board, u.sq, x) - dist(b.board, u.sq, y))[0];
}

/** An enemy could get into the zone on its next activation (a Rush or a Charge, with a square to spare). */
function threatened(b: ZBattle, side: SideIx, z: number): boolean {
  const squares = zoneSquares(b.board, z);
  return onTable(b).some((e) => e.side !== side && Math.min(...squares.map((sq) => dist(b.board, e.sq, sq))) <= speed(b, e).rush + 1);
}

/** A square to move to on the way to `goal`, picked well: closer, in cover for shooters, room in the zone. */
function stepTo(b: ZBattle, u: ZUnit, action: 'advance' | 'rush', goal: number, smart: boolean): number {
  const opts = moves(b, u, action);
  let best = u.sq, bestV = -Infinity;
  for (const [sq] of opts) {
    let v = -dist(b.board, sq, goal) * 10;
    if (smart) {
      if (b.board.terrain[sq]?.cover) v += u.ai === 'melee' ? 1 : 3;
      if (b.board.terrain[sq]?.dangerous && !has(rulesOf(b, u), 'flying')) v -= 4;
      if (action === 'advance' && u.ai !== 'melee') v += bestShot(b, u, sq).v * 0.3;
    }
    if (v > bestV || (v === bestV && sq < best)) { best = sq; bestV = v; }
  }
  return best;
}

/**
 * Holding a marker: a marker stays with its side until the enemy takes the zone, so it only needs a guard while an
 * enemy could reach it. Then the cheapest unit there with guns stays; the others (and every unit, once no enemy is
 * near) are free to go. Melee units never guard: they go after the enemy.
 */
function guarding(b: ZBattle, u: ZUnit): boolean {
  const z = zoneOf(b.board, u.sq);
  const held = b.board.objectives.some((o, i) => !b.gone[i] && zoneOf(b.board, o.sq) === z && (b.control[i] === u.side || b.control[i] === 'x' || o.owner === u.side));
  if (!held || !threatened(b, u.side, z)) return false;
  const guard = onTable(b).filter((x) => x.side === u.side && zoneOf(b.board, x.sq) === z && !x.shaken && x.ai !== 'melee')
    .sort((x, y) => x.points - y.points || (x.id < y.id ? -1 : 1))[0];
  return guard?.id === u.id;
}

/** The order the unit's decision tree gives, with a pick filled in where it leaves one. */
function treeOrder(b: ZBattle, u: ZUnit, smart: boolean, can: Action[]): Order {
  const base = { unit: u.id };
  const charges = can.includes('charge') ? chargeTargets(b, u) : [];
  const pickCharge = () => {
    if (!charges.length) return undefined;
    if (!smart) return charges.sort((x, y) => dist(b.board, u.sq, x.target.sq) - dist(b.board, u.sq, y.target.sq))[0];
    const scored = charges.map((c) => ({ c, v: chargeValue(b, u, c.target) })).sort((x, y) => y.v - x.v);
    return scored[0].v > (u.ai === 'melee' ? -15 : 0) ? scored[0].c : undefined;
  };
  const enemies = onTable(b).filter((x) => x.side !== u.side);
  const nearestEnemy = enemies.sort((x, y) => dist(b.board, u.sq, x.sq) - dist(b.board, u.sq, y.sq))[0];
  const goal = goalFor(b, u);
  const advShot = (to: number) => bestShot(b, u, to, smart);
  const charge = (c: { target: ZUnit }) => ({ ...base, action: 'charge' as const, target: c.target.id });
  const advance = (towards: number) => {
    const to = can.includes('advance') ? stepTo(b, u, 'advance', towards, smart) : u.sq;
    return { ...base, action: (to === u.sq ? 'hold' : 'advance') as 'hold' | 'advance', to, target: advShot(to).t?.id };
  };
  const rush = (towards: number) => (can.includes('rush') ? { ...base, action: 'rush' as const, to: stepTo(b, u, 'rush', towards, smart) } : advance(towards));
  const hold = () => ({ ...base, action: 'hold' as const, target: advShot(u.sq).t?.id });

  // A unit guarding a marker stays on it and shoots, or charges what's in its zone (anything in reach, for a hybrid).
  if (smart && u.sq >= 0 && guarding(b, u)) {
    const c = pickCharge();
    if (c && (u.ai === 'hybrid' || zoneOf(b.board, c.target.sq) === zoneOf(b.board, u.sq))) return charge(c);
    const inZone = moves(b, u, 'advance');
    const z = zoneOf(b.board, u.sq);
    const stay = [...inZone.keys()].filter((sq) => zoneOf(b.board, sq) === z);
    const best = stay.sort((x, y) => advShot(y).v - advShot(x).v)[0] ?? u.sq;
    return best !== u.sq && advShot(best).v > advShot(u.sq).v ? { ...base, action: 'advance', to: best, target: advShot(best).t?.id } : hold();
  }

  const canShootFrom = (sq: number) => !!advShot(sq).t;
  const advanceSquares = can.includes('advance') ? [...moves(b, u, 'advance').keys()] : [u.sq];
  const shootAfterAdvance = advanceSquares.some(canShootFrom);

  if (u.ai === 'melee') {
    const c = pickCharge();
    if (goal !== undefined) {
      const inWay = enemies.some((e) => dist(b.board, e.sq, goal) <= dist(b.board, u.sq, goal) && dist(b.board, u.sq, e.sq) <= 2);
      if (inWay && c) return charge(c);
      return rush(goal);
    }
    if (c) return charge(c);
    return nearestEnemy ? rush(nearestEnemy.sq) : hold();
  }
  if (u.ai === 'shooting') {
    const towards = goal ?? nearestEnemy?.sq ?? u.sq;
    if (shootAfterAdvance) {
      // Advance toward the marker if a shot is still there, else to the best firing square.
      const to = can.includes('advance') ? stepTo(b, u, 'advance', towards, smart) : u.sq;
      if (canShootFrom(to)) return { ...base, action: to === u.sq ? 'hold' : 'advance', to, target: advShot(to).t?.id };
      const firing = advanceSquares.filter(canShootFrom).sort((x, y) => advShot(y).v - advShot(x).v)[0];
      return { ...base, action: firing === u.sq ? 'hold' : 'advance', to: firing, target: advShot(firing).t?.id };
    }
    return nearestEnemy ? rush(nearestEnemy.sq) : hold();
  }
  // Hybrid.
  if (goal !== undefined) {
    const inWay = enemies.some((e) => dist(b.board, e.sq, goal) <= dist(b.board, u.sq, goal) && dist(b.board, u.sq, e.sq) <= 2);
    if (inWay) {
      const c = pickCharge();
      if (c) return charge(c);
      if (shootAfterAdvance) return advance(goal);
      return rush(goal);
    }
    const d = dist(b.board, u.sq, goal);
    const s = { adv: moves(b, u, 'advance'), rush: moves(b, u, 'rush') };
    const inAdv = [...s.adv.keys()].some((sq) => zoneOf(b.board, sq) === zoneOf(b.board, goal));
    const inRush = [...s.rush.keys()].some((sq) => zoneOf(b.board, sq) === zoneOf(b.board, goal));
    if (inRush && !inAdv && d > 0) return rush(goal);
    if (shootAfterAdvance) return advance(goal);
  }
  const c = pickCharge();
  if (c) return charge(c);
  if (nearestEnemy) {
    const to = can.includes('advance') ? stepTo(b, u, 'advance', nearestEnemy.sq, smart) : u.sq;
    if (canShootFrom(to)) return { ...base, action: to === u.sq ? 'hold' : 'advance', to, target: advShot(to).t?.id };
    return rush(nearestEnemy.sq);
  }
  return hold();
}

// ---- Beyond the trees: what an order is worth ----

const armyPoints = (b: ZBattle, side: SideIx) => b.units.reduce((s, u) => (u.side === side ? s + u.points : s), 0);
/** A marker's worth now: in full when it scores at the end of this round, less the longer that is off. */
function markerWorth(b: ZBattle, side: SideIx): number {
  const left = b.rounds - b.round;
  const now = b.mission.scoring.when === 'every' || left <= 0 || b.mission.counters?.length;
  return armyPoints(b, side) * ZONE_AI.marker * (now ? 1 : ZONE_AI.early[Math.min(left, ZONE_AI.early.length) - 1]);
}

const counts = (u: ZUnit) => !u.shaken && !u.used.late;
const standing = (b: ZBattle, zone: number, side: SideIx, not?: ZUnit) => onTable(b).filter((x) => x.side === side && x !== not && counts(x) && zoneOf(b.board, x.sq) === zone);

/** What it's worth to `side` to have `u` in the marker's zone when the round ends. */
function holdWorth(b: ZBattle, u: ZUnit, i: number, v: number): number {
  const side = u.side, foe = other(side), o = b.board.objectives[i];
  if (b.gone[i] || !counts(u)) return 0;
  const carrier = b.carried[i];
  if (carrier) return carrier === u.id ? v : 0;
  const zone = zoneOf(b.board, o.sq);
  if (standing(b, zone, side, u).length) return v * 0.12;
  // An own marker the enemy may destroy, or the enemy's to destroy, is worth more than one that only counts.
  const mult = o.owner === undefined ? 1 : o.owner === side ? 0.9 : 1.6;
  if (standing(b, zone, foe).length) return v * 0.65 * mult;
  const comes = threatened(b, side, zone);
  if (b.control[i] === side || o.owner === side) return comes ? v * 0.55 * mult : 0;
  return v * (b.control[i] === foe ? 1.4 : 1) * mult;
}

/** What driving a unit off opens up: a marker it alone keeps, or carries. */
function clears(b: ZBattle, t: ZUnit): number {
  if (t.sq < 0) return 0;
  let v = 0;
  b.board.objectives.forEach((o, i) => {
    if (b.gone[i]) return;
    const w = markerWorth(b, other(t.side));
    if (b.carried[i]) { if (b.carried[i] === t.id) v += w; return; }
    const zone = zoneOf(b.board, o.sq);
    if (counts(t) && zoneOf(b.board, t.sq) === zone && standing(b, zone, t.side, t).length === 0) v += w * (standing(b, zone, other(t.side)).length ? 0.9 : 0.4);
  });
  return v;
}

/** What each marker is worth to the unit, and how far it is from a square: full on it, less for each activation away. */
function ground(b: ZBattle, u: ZUnit): (sq: number) => number {
  const v = markerWorth(b, u.side);
  const step = Math.max(1, speed(b, u).rush);
  const left = b.rounds - b.round;
  // The Rescue, Smash & Grab: what the attacker carries has to end the battle on a table edge.
  if (b.carried.includes(u.id) && ['rescue', 'smash'].includes(kindOf(b))) return (sq) => v * ZONE_AI.escape * ZONE_AI.far ** Math.ceil(edgeDist(b, sq) / step);
  const marks = b.board.objectives.map((o, i) => ({ squares: zoneSquares(b.board, zoneOf(b.board, o.sq)), w: holdWorth(b, u, i, v) })).filter((m) => m.w > 0);
  return (sq) => marks.reduce((best, m) => {
    const d = Math.min(...m.squares.map((s) => dist(b.board, sq, s)));
    const away = Math.ceil(d / step);
    return away > left ? best : Math.max(best, m.w * ZONE_AI.far ** away - d * 0.5);
  }, 0);
}

/** Enemies still to act this round (or any, once it's over) that could charge a square. */
function wary(b: ZBattle, u: ZUnit): (sq: number) => number {
  if (u.ai === 'melee') return () => 0;
  const foes = onTable(b).filter((e) => e.side !== u.side && e.ai !== 'shooting' && !e.shaken).map((e) => ({ sq: e.sq, r: speed(b, e).rush + 1, w: e.activated ? 0.5 : 1 }));
  return (sq) => foes.reduce((s, e) => Math.max(s, dist(b.board, sq, e.sq) <= e.r ? e.w : 0), 0) * ZONE_AI.wary * u.points;
}

/** Squares worth weighing a shot from: the best few by ground, and where it stands. */
const LOOK = 6;

/** The tree's order, or another that's clearly better: on a marker that matters, or at a target worth more. */
function weighed(b: ZBattle, u: ZUnit, can: Action[]): { o: Order; v: number; hits: number } {
  const land = ground(b, u), risk = wary(b, u);
  const at = (sq: number) => land(sq) - risk(sq) + (b.board.terrain[sq]?.cover ? 2 : 0) - (b.board.terrain[sq]?.dangerous && !has(rulesOf(b, u), 'flying') ? u.points * 0.04 : 0);
  const army = armyPoints(b, u.side);
  const rate = (o: Order): { v: number; hits: number } => {
    const t = o.target ? unitById(b, o.target) : undefined;
    if (o.action === 'charge' && t) {
      const from = o.to ?? u.sq;
      const hits = chargeValue(b, u, t);
      return { v: hits + Math.max(land(from), 0), hits };
    }
    const sq = o.to ?? u.sq;
    const hits = o.action !== 'rush' && t ? worth(b, t, expected(b, u, t, 'shoot', sq)) : 0;
    return { v: hits + at(sq), hits };
  };
  const tree = treeOrder(b, u, true, can);
  const first = rate(tree);
  let best = { o: tree, v: first.v + army * ZONE_AI.tree, hits: first.hits };
  const tryIt = (o: Order) => { const r = rate(o); if (r.v > best.v) best = { o, ...r }; };
  const shotFrom = (sq: number): Order => ({ unit: u.id, action: sq === u.sq ? 'hold' : 'advance', to: sq, target: bestShot(b, u, sq).t?.id });
  tryIt(shotFrom(u.sq));
  if (can.includes('advance')) {
    const near = [...moves(b, u, 'advance').keys()].filter((sq) => sq !== u.sq).map((sq) => ({ sq, v: at(sq) })).sort((x, y) => y.v - x.v || x.sq - y.sq);
    for (const { sq } of near.slice(0, hasGuns(u) ? LOOK : 1)) tryIt(shotFrom(sq));
  }
  if (can.includes('rush')) {
    let far = -1, top = -Infinity;
    for (const sq of moves(b, u, 'rush').keys()) { const v = at(sq); if (v > top) { top = v; far = sq; } }
    if (far >= 0 && far !== u.sq) tryIt({ unit: u.id, action: 'rush', to: far });
  }
  if (can.includes('charge')) for (const c of chargeTargets(b, u)) {
    const from = c.froms.reduce((x, y) => (land(y) > land(x) ? y : x), c.from);
    tryIt({ unit: u.id, action: 'charge', target: c.target.id, to: from });
  }
  return best;
}

/** The AI's order for a unit: its tree's (and nothing more unless `smart`), weighed against the markers and the enemies in reach. */
export function orderFor(b: ZBattle, u: ZUnit, smart = true): Order {
  return plan(b, u, smart).o;
}

function plan(b: ZBattle, u: ZUnit, smart: boolean): { o: Order; hits: number } {
  const can = actions(b, u);
  if (can.includes('arrive')) return { o: arrive(b, u, smart), hits: 0 };
  if (can.includes('wait')) return { o: { unit: u.id, action: 'wait' }, hits: 0 };
  if (can.includes('idle') || !can.length) return { o: { unit: u.id, action: 'idle' }, hits: 0 };
  if (u.aboard) return ride(b, u, can);
  if (!smart) {
    const spell = pickSpell(b, u);
    return { o: { ...treeOrder(b, u, false, can), ...(spell ? { spell } : {}) }, hits: 0 };
  }
  const { o, hits } = weighed(b, u, can);
  const spell = pickSpell(b, u, o.target);
  if (choiceOf(u) && o.target && o.action !== 'charge') o.choice = 'b';
  return { o: { ...o, ...(spell ? { spell } : {}) }, hits };
}

/** Out of Ambush: onto a marker, or where it has the best shot; the trees alone take the first square. */
function arrive(b: ZBattle, u: ZUnit, smart: boolean): Order {
  const squares = arriveSquares(b, u);
  if (!smart) return { unit: u.id, action: 'arrive', to: squares[0] };
  const land = ground(b, u);
  const foes = onTable(b).filter((x) => x.side !== u.side);
  const near = (sq: number) => Math.min(...foes.map((f) => dist(b.board, sq, f.sq)), 99);
  const score = (sq: number) => land(sq) * 2 - near(sq) + (b.board.terrain[sq]?.cover ? 1 : 0);
  const best = squares.map((sq) => ({ sq, v: score(sq) })).sort((x, y) => y.v - x.v || x.sq - y.sq).slice(0, LOOK * 2)
    .map((x) => ({ ...x, v: x.v + (hasGuns(u) ? bestShot(b, u, x.sq).v : 0) })).sort((x, y) => y.v - x.v || x.sq - y.sq)[0];
  return { unit: u.id, action: 'arrive', to: best?.sq ?? squares[0] };
}

/**
 * Aboard a transport: it gets out where there's something to do — a marker to stand on, a shot, an enemy to go for next —
 * or when the ride is nearly shot from under it or the battle nearly over; else it rides on.
 */
function ride(b: ZBattle, u: ZUnit, can: Action[]): { o: Order; hits: number } {
  const t = rideOf(b, u)!;
  const stay = { o: { unit: u.id, action: 'hold' as const }, hits: 0 };
  if (can.includes('charge')) {
    const best = chargeTargets(b, u).map((c) => ({ c, v: chargeValue(b, u, c.target) })).sort((x, y) => y.v - x.v)[0];
    if (best.v > 0) return { o: { unit: u.id, action: 'charge', target: best.c.target.id, to: best.c.from }, hits: best.v };
  }
  if (!can.includes('advance')) return stay;
  const land = ground(b, u), risk = wary(b, u), rush = speed(b, u).rush;
  const foes = onTable(b).filter((x) => x.side !== u.side);
  const opts = [...moves(b, u, 'advance').keys()].map((sq) => {
    const shot: ReturnType<typeof bestShot> = hasGuns(u) ? bestShot(b, u, sq) : { v: 0 };
    const on = zoneOf(b.board, sq);
    const holds = b.board.objectives.some((o, i) => zoneOf(b.board, o.sq) === on && holdWorth(b, u, i, 1) > 0.2);
    const prey = u.ai !== 'shooting' && foes.some((f) => dist(b.board, sq, f.sq) <= rush + 1);
    return { sq, shot, go: holds || shot.v > 0 || prey, v: land(sq) + shot.v - risk(sq) + (prey ? 5 : 0) };
  }).sort((x, y) => y.v - x.v || x.sq - y.sq);
  const best = opts.find((x) => x.go) ?? (b.rounds - b.round <= 1 || atHalf(t) ? opts[0] : undefined);
  return best ? { o: { unit: u.id, action: 'advance', to: best.sq, target: best.shot.t?.id }, hits: best.shot.v } : stay;
}

const GUARD_KINDS = new Set(['def', 'ignore', 'cover', 'hitIn', 'apIn', 'morale', 'steadfast', 'halve', 'soak']);

/**
 * A spell worth casting now. Damage goes where it's worth most; a mark on the enemy it is about to attack (or that most
 * friends still to act can reach); a gift to a friend still to act, a guarding one to the friend most in the way.
 */
function pickSpell(b: ZBattle, u: ZUnit, target?: string): Order['spell'] {
  let best: { name: string; targets: string[]; v: number } | undefined;
  for (const { spell, targets } of castable(b, u)) {
    const helpers = onTable(b).filter((x) => x.side === u.side && (x === u || !x.activated) && !x.shaken);
    const each = (t: ZUnit): number => {
      if (spell.hits) return worth(b, t, average(spell.hits.n) * pWound(mainKit(t).defense, spell.hits.ap));
      if (spell.side === 'enemy') {
        // A mark or a hex: worth it on what is about to be attacked, or on a strong enemy still to act.
        if (spell.mark) return t.points * 0.1 * (t.id === target ? 1.5 : 0) + helpers.filter((x) => x !== u && dist(b.board, x.sq, t.sq) <= 4).length * t.points * 0.04;
        return t.points * (t.activated || t.shaken ? 0.03 : 0.12);
      }
      if (t.shaken) return 0;
      const guards = spell.give?.some((h) => GUARD_KINDS.has(h.k));
      if (guards) return t.points * (threatened(b, t.side, zoneOf(b.board, t.sq)) ? 0.1 : 0.03);
      return (t === u ? !!target : !t.activated) ? t.points * 0.12 : 0;
    };
    const ts = targets.map((t) => ({ t, v: each(t) })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v || (x.t.id < y.t.id ? -1 : 1)).slice(0, spell.targets);
    const v = ts.reduce((s, x) => s + x.v, 0);
    if (ts.length && (!best || v > best.v)) best = { name: spell.name, targets: ts.map((x) => x.t.id), v };
  }
  // A token is worth keeping to stop an enemy's spell when there's little to gain.
  return best && best.v > 4 ? { name: best.name, targets: best.targets } : undefined;
}

/**
 * Which unit the AI activates next, and its order (a random one, trees only). The most to gain by attacking now goes
 * first; units with nothing better to do go before the ones that only walk onto a marker, which wait to see what the
 * enemy does.
 */
export function aiTurn(b: ZBattle, side: SideIx, smart = b.smart[side]): Order | undefined {
  const units = ready(b, side);
  if (!units.length) return undefined;
  if (!smart) {
    const r = resume(b.rng);
    const u = units[Math.floor(r() * units.length)];
    return orderFor(b, u, false);
  }
  let best: { o: Order; v: number } | undefined;
  for (const u of units) {
    const { o, hits } = plan(b, u, true);
    // Passengers wait for their ride to go first.
    const v = u.aboard && !rideOf(b, u)!.activated ? 0 : hits > 0 ? 10 + hits : o.action === 'idle' ? 9 : o.action === 'charge' ? 8 : o.action === 'hold' ? 6 : 4 - (o.to !== undefined && o.to >= 0 ? ground(b, u)(o.to) * 0.01 : 0);
    if (!best || v > best.v) best = { o, v };
  }
  return best?.o;
}

/** Reach in squares for a gun, for the unit card. */
export const reachOf = (b: ZBattle, u: ZUnit, gi: number) => {
  const m = alive(u.p).find((x) => x.guns.includes(gi));
  return m ? Math.floor((gunRange({ b }, u, m, gi) + 2) / SQUARE) : 0;
};


