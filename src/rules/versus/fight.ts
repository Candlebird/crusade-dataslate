import type { SkGun, SkUnit } from '../skirmish/army';
import type { Side } from '../skirmish/data';
import { clamp, root } from '../skirmish/math';
import { control, wearControl } from '../archetype/control';

// The battle core both wave modes (Bastion, Muster) run on: units on an open field, top-down, in inches, each fighting
// on its own by OPR's numbers. Every hit is dealt by the averages (no dice), and only + - * / and root() are used, so
// a match stored as its players' orders plays out the same, to the last bit, on every device.
//
// Each list unit plays its class, filed the same way as in every other mode (archetype/filing), doing what that class
// does in Warpath and Training: Gunlines hold and shoot, Artillery hangs back and shells packs, Chargers rush, and so on
// (FIGHT.roles). Rule extras ride on any class: Impact on a charge, Furious, and the Suppressing Fire, Shock and Quake
// marks, through the shared control meter (archetype/control).

export const FIGHT = {
  /** Seconds a tick. */
  dt: 0.1,
  /** Seconds between a weapon's volleys: one OPR round of shooting, or of melee. */
  shootEvery: 3,
  meleeEvery: 2.5,
  /** Field inches a second for each inch of Move a round: marching on (`speed`), closing into gun range while
   *  shooting (`advance`: Move a round of shooting), and closing to melee (`charge`: twice Move, as a Rush or Charge). */
  speed: 0.45,
  advance: 1 / 3,
  charge: 2 / 3,
  /** Within this many inches of edges, melee weapons strike. */
  reach: 0.6,
  /** A Blast(X) hit also catches up to X-1 more enemies within this many inches of its target. */
  splash: 2,
  /** Damage multiplier on every wound, so a wave or round takes a sensible time. */
  dmg: 1,
  /** The classes, in this core's seconds and inches (their meaning is the same as in Warpath: warpath/data ROLES). */
  roles: {
    /** Gunline: still this long, its guns come `holdRate` faster. */
    holdAfter: 1, holdRate: 0.15,
    /** Artillery and Skirmishers back off from brawlers this close (Skirmishers `kite`, Artillery `shy`). */
    kite: 5, shy: 4,
    /** Charger: rushes at `dash`x speed for `rushTime` s at foes within `rushLeash`, every `rushCd` s; after the blow
     *  lands, its melee comes `chargeRate` faster for `fight` s. */
    dash: 1.8, rushTime: 1.2, rushLeash: 16, rushCd: 4, fight: 4, chargeRate: 0.25,
    /** Phantom: every `blinkEvery` s it blinks next to a foe within `blinkSeek`. */
    blinkEvery: 9, blinkSeek: 18,
    /** Ambusher: its first `firstBlows` s of fighting hit `firstMul` as hard. */
    firstBlows: 1.5, firstMul: 2,
    /** Reaver: with `crowdFew` or `crowdMany` foes within `crowdR`, its melee is worth this much more. */
    crowdR: 4, crowdFew: 5, crowdMany: 10, crowdFewMul: 1.28, crowdManyMul: 1.55,
    /** Hunter: goes for the toughest foe in reach, hitting it `huntMul` as hard. */
    huntMul: 1.1,
    /** Bulwark: foes within `taunt` go for it first; every `stompEvery` s it strikes each foe within `stompR`. */
    taunt: 4, stompEvery: 3, stompR: 3,
    /** Support: every `mendEvery` s, the most hurt friend within `mendReach` gets back a wound, plus one a model. */
    mendEvery: 3, mendReach: 10,
    /** Mystic: every `castEvery` s a spell of `castAttacks` x Caster(X) hits, AP(1) Blast(3), at the thickest pack within `castReach`. */
    castEvery: 6, castReach: 18, castAttacks: 2,
    /** Artillery: its hits on buildings and castles count this much more (the siege that cracks a castle). */
    siege: 2,
  },
  /** Provoked: a unit on the march hit by a foe it hadn't seen turns on it for `secs` (if it is within `reach`), as a
   *  unit under fire charges its shooters, unless it has something to fight where it stands. */
  provoke: { secs: 6, reach: 30 },
  /** Rule extras. Impact: a charge after `calm` s out of melee lands X hits a model at 2+. Marks: seconds of control a volley puts on what it hits. */
  extras: { calm: 3, suppress: 1.5, shock: 0.35, quake: 1 },
};

const R = FIGHT.roles;

export interface Agent {
  id: number;
  side: Side;
  u: SkUnit;
  x: number;
  y: number;
  r: number;
  hp: number;
  max: number;
  /** Seconds until each gun can fire again. */
  cd: number[];
  out?: boolean;
  /** Stays where it is: a building, a castle, an Immobile unit. */
  still?: boolean;
  /** A building or castle: no guns of its own unless given some, and units may target it. */
  struct?: boolean;
  /** Can't be attacked. */
  safe?: boolean;
  /** Fires only at units, never at towers or castles. */
  guard?: boolean;
  /** Units walk straight through it: it blocks no one's way. */
  open?: boolean;
  /** Goes where it's sent, fighting whatever it meets: the point it heads for when nothing is in sight. */
  goal?: { x: number; y: number };
  /** Holds a post: fights what comes within `leash` of it, then goes back. */
  home?: { x: number; y: number; leash: number };
  /** How far it notices enemies. */
  sight: number;
  /** Flies: over the press, never blocked. */
  fly: boolean;
  /** Closes to melee rather than shooting from range. */
  brawler: boolean;
  /** Gold for whoever destroys it. */
  bounty: number;
  /** Damage multiplier on its attacks (upgrades, wave strength). */
  power: number;
  /** What the mode tags it with (a building's slot, a creep's leak value…). */
  tag?: number;
  /** Seconds before it joins the field (a staggered wave). */
  wait?: number;
  /** The foe that provoked it, and for how long more it goes after it. */
  foe?: number;
  foeT?: number;
  // Class and control clocks, in seconds (all start empty).
  /** Rushing (Charger), and until it may again; hitting harder after a charge. */
  rush?: number;
  rushCd?: number;
  charged?: number;
  /** Until it blinks (Phantom), stomps (Bulwark), mends (Support), casts (Mystic). */
  blink?: number;
  stomp?: number;
  mend?: number;
  cast?: number;
  /** How long it has stood still; how long since it last struck in melee; its first blows (Ambusher). */
  stillT?: number;
  calm?: number;
  first?: number;
  /** The control meter, and the control on it: dazed (does nothing), slowed (half speed), suppressed (half fire). */
  ctl?: number;
  immune?: number;
  daze?: number;
  slow?: number;
  supp?: number;
}

export interface Shot {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t: number;
  melee: boolean;
  side: Side;
}

export interface Fight {
  agents: Agent[];
  /** Seconds since it began. */
  t: number;
  next: number;
  /** Recent attacks, to draw (the replay never reads them). */
  shots: Shot[];
  /** Gold each side earned from kills. */
  earned: Record<Side, number>;
  /** Agents destroyed, in order. */
  dead: Agent[];
  /** Every hit is worth this much more (a mode's late-game ramp). */
  fury?: number;
  /** A volley with more hits than its target can take puts the rest on other foes within this many inches of it, so a
   *  strong unit isn't wasted on a swarm (Bastion). Left out: the rest is lost. */
  spill?: number;
}

export const newFight = (): Fight => ({ agents: [], t: 0, next: 1, shots: [], earned: { a: 0, b: 0 }, dead: [] });

/** Body radius in inches, by how big the unit is. */
export const bodyR = (u: Pick<SkUnit, 'size' | 'tough'>) => (u.tough >= 6 ? 1.3 : u.tough >= 3 ? 1.05 : u.size >= 5 ? 1 : 0.8);

export const modelsLeft = (a: Agent) => (a.out ? 0 : Math.min(a.u.size, Math.ceil(a.hp / a.u.tough - 1e-9)));

const hitChance = (q: number, mod: number) => clamp((7 - q + mod) / 6, 1 / 6, 5 / 6);

/** Average damage a volley of `gun` from `by` deals one model-strength of `to` (before Blast). */
export function perHit(by: SkUnit, to: SkUnit, gun: SkGun): number {
  const ap = Math.max(0, gun.ap - (to.fortified ? 1 : 0));
  const fail = (x: number) => 1 - clamp((7 - to.defense - x + to.defMod) / 6, 0, 5 / 6);
  const through = gun.rending ? fail(ap + 4) / 6 + (fail(ap) * 5) / 6 : fail(ap);
  const ignore = gun.bane ? Math.min(to.ignore, 1 / 6) : to.ignore;
  return through * Math.min(Math.max(1, gun.deadly), to.tough) * (1 - ignore) * (1 - to.evasive / 6) * (by.atkBonus / to.defBonus);
}

/** How hard a unit hits a typical enemy with all its weapons a second, at full strength: for choosing how it fights. */
export function punch(u: SkUnit, melee: boolean): number {
  let n = 0;
  for (const g of u.guns) {
    if (g.melee !== melee) continue;
    const hit = hitChance(u.quality, g.melee ? u.hitMelee : u.hitShoot);
    n += (g.attacks * hit * (1 + g.ap * 0.2) * Math.max(1, g.deadly) * Math.max(1, g.blast * 0.5)) / (g.melee ? FIGHT.meleeEvery : FIGHT.shootEvery);
  }
  return n;
}

export function addAgent(f: Fight, a: Omit<Agent, 'id' | 'cd' | 'hp' | 'max' | 'r' | 'brawler' | 'fly' | 'sight' | 'bounty' | 'power'> & Partial<Pick<Agent, 'hp' | 'max' | 'r' | 'fly' | 'sight' | 'bounty' | 'power' | 'brawler'>>): Agent {
  const max = a.max ?? a.u.size * a.u.tough;
  const agent: Agent = {
    ...a,
    id: f.next++,
    max,
    hp: a.hp ?? max,
    r: a.r ?? bodyR(a.u),
    // A unit's first volley comes a little after it arrives, staggered so a wave doesn't all fire on one tick.
    cd: a.u.guns.map((_, i) => 0.4 + ((f.next * 7 + i * 3) % 10) * 0.1),
    fly: a.fly ?? a.u.flying,
    sight: a.sight ?? 10,
    bounty: a.bounty ?? 0,
    power: a.power ?? 1,
    brawler: a.brawler ?? punch(a.u, true) >= punch(a.u, false),
  };
  f.agents.push(agent);
  return agent;
}

const live = (a: Agent) => !a.out && !(a.wait! > 0);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => root((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
/** Inches between two agents' edges. */
export const gap = (a: Agent, b: Agent) => dist(a, b) - a.r - b.r;

/** Deal `hits` of `gun` (from `by`) to `to`: the share of them left over once it was destroyed (0: it stands). */
function harm(f: Fight, by: Agent, to: Agent, hits: number, gun: SkGun, mul = 1): number {
  if (to.out || hits <= 0) return 0;
  if (!(hits * mul > 0)) return 0; // nothing (or a stray NaN) lands
  const siege = to.struct && by.u.role === 'artillery' ? R.siege : 1;
  const dealt = hits * perHit(by.u, to.u, gun) * by.power * mul * siege * FIGHT.dmg * (f.fury ?? 1);
  to.hp -= dealt;
  mark(by, to, gun);
  if (to.goal && !to.still && !to.struct && !by.struct && gap(to, by) > to.sight) {
    to.foe = by.id;
    to.foeT = FIGHT.provoke.secs;
  }
  if (to.hp > 1e-6) return 0;
  const over = clamp(-to.hp / dealt, 0, 1);
  to.hp = 0;
  to.out = true;
  f.earned[by.side] += to.bounty;
  f.dead.push(to);
  return over;
}

/** Seconds of control a hit leaves: a weapon's marks (Suppressing Fire, Shock, Quake), on anything but a building. */
function mark(by: Agent, to: Agent, gun: SkGun) {
  const marks = by.u.extras?.marks?.[gun.name];
  if (!marks || to.struct || to.out) return;
  const big = to.max >= 18;
  for (const m of marks) {
    if (m === 'suppress') to.supp = (to.supp ?? 0) + control(to, FIGHT.extras.suppress, big);
    else if (m === 'shock') to.daze = (to.daze ?? 0) + control(to, FIGHT.extras.shock, big);
    else to.slow = (to.slow ?? 0) + control(to, FIGHT.extras.quake, big);
  }
}

const gunOf = (name: string, melee: boolean, attacks: number, o: Partial<SkGun> = {}): SkGun => ({
  name, melee, range: melee ? 0 : 18, attacks, ap: 0, blast: 1, deadly: 0, rending: false, reliable: false, bane: false, indirect: false, sniper: false, ...o,
});

/** A volley of `gun` at `target`: `mul` on its damage; `whole`, the same however many models are left (a spell). */
function fire(f: Fight, a: Agent, gun: SkGun, target: Agent, mul = 1, whole = false) {
  const models = modelsLeft(a);
  const shots = whole ? gun.attacks : (gun.attacks * models) / a.u.size;
  let hits = shots * hitChance(a.u.quality, gun.melee ? a.u.hitMelee : a.u.hitShoot);
  // Furious: each unmodified 6 in melee is one more hit.
  if (gun.melee && a.u.extras?.furious) hits += shots / 6;
  let left = land(f, a, gun, target, hits, mul);
  if (!f.spill) return;
  for (let n = 0; n < SPILLS && left > 1e-6; n++) {
    const next = spillTo(f, a, target, gun);
    if (!next) return;
    left = land(f, a, gun, next, left, mul);
  }
}

/** The most further foes one volley's spare hits go on to (Fight.spill). */
const SPILLS = 8;

/** Who a volley's spare hits go on to: the living foe nearest its first target, within `spill` of it and in the gun's
 *  reach of whoever fired. */
function spillTo(f: Fight, a: Agent, from: Agent, gun: SkGun): Agent | undefined {
  let best: Agent | undefined;
  let bd = 0;
  for (const o of f.agents) {
    if (o.side === a.side || o.struct || o.safe || !live(o)) continue;
    const d = gap(from, o);
    if (d > f.spill! || (best && d >= bd) || gap(a, o) > (gun.melee ? FIGHT.reach + f.spill! : gun.range)) continue;
    best = o;
    bd = d;
  }
  return best;
}

/** `hits` of `gun` land on `target` (and, with Blast, around it): how many are left over once it was destroyed. */
function land(f: Fight, a: Agent, gun: SkGun, target: Agent, hits: number, mul: number): number {
  f.shots.push({ x0: a.x, y0: a.y, x1: target.x, y1: target.y, t: f.t, melee: gun.melee, side: a.side });
  if (gun.blast > 1) {
    // Blast(X): up to X models of the target, and what's left over on enemies packed in around it.
    const n = Math.min(gun.blast, modelsLeft(target));
    let spare = gun.blast - n;
    const over = harm(f, a, target, hits * n, gun, mul);
    for (const o of f.agents) {
      if (spare <= 0) break;
      if (o === target || o.side === a.side || !live(o) || o.struct) continue;
      const dx = o.x - target.x;
      const dy = o.y - target.y;
      const lim = FIGHT.splash + o.r + target.r;
      if (dx * dx + dy * dy > lim * lim) continue;
      const k = Math.min(spare, modelsLeft(o));
      harm(f, a, o, hits * k, gun, mul);
      spare -= k;
    }
    return hits * over;
  }
  return hits * harm(f, a, target, hits, gun, mul);
}

/** How many of `foes` are within `r` inches (centre to edge) of `at`. */
function crowd(foes: Agent[], at: Agent, r: number): number {
  let n = 0;
  for (const o of foes) {
    if (o.out) continue;
    const dx = o.x - at.x;
    const dy = o.y - at.y;
    const lim = r + o.r;
    if (dx * dx + dy * dy <= lim * lim) n++;
  }
  return n;
}

/** Of `foes` within `within` of `a`'s edge, the one with the most others packed around it (Artillery, Mystic). */
function thickest(foes: Agent[], a: Agent, within: number): Agent | undefined {
  let best: Agent | undefined;
  let bn = -1;
  for (const o of foes) {
    if (o.out || o.struct || gap(a, o) > within) continue;
    const n = crowd(foes, o, FIGHT.splash + 1);
    if (n > bn) {
      bn = n;
      best = o;
    }
  }
  return best;
}

/** Of `foes` within `within` of `a`'s edge, the toughest (Hunter: elites and bosses first). */
function toughest(foes: Agent[], a: Agent, within: number): { t: Agent; d: number } | undefined {
  let best: { t: Agent; d: number } | undefined;
  for (const o of foes) {
    if (o.out) continue;
    const d = gap(a, o);
    if (d > within) continue;
    if (!best || o.max > best.t.max || (o.max === best.t.max && d < best.d)) best = { t: o, d };
  }
  return best;
}

/** The most hurt of `friends` (not buildings) within `within` of `a`'s edge. */
function hurtest(friends: Agent[], a: Agent, within: number): Agent | undefined {
  let best: Agent | undefined;
  for (const o of friends) {
    if (o === a || o.out || o.struct || o.hp >= o.max - 1e-6 || gap(a, o) > within) continue;
    if (!best || o.hp / o.max < best.hp / best.max) best = o;
  }
  return best;
}

const tick = (v: number | undefined) => (v && v - FIGHT.dt > 1e-9 ? v - FIGHT.dt : undefined);

/**
 * The nearest of `foes` by edge distance, within `within` inches of `from`'s edge (or of the point, with no radius).
 * Square roots only for those already close enough by the squares: the search runs for every unit every tick.
 */
function nearest(foes: Agent[], from: { x: number; y: number; r?: number }, within: number): { t: Agent; d: number } | undefined {
  let best: Agent | undefined;
  let bd = within;
  const fr = from.r ?? 0;
  for (const o of foes) {
    if (o.out) continue;
    const dx = o.x - from.x;
    const dy = o.y - from.y;
    const lim = bd + fr + o.r;
    if (dx > lim || dx < -lim || dy > lim || dy < -lim) continue;
    const d2 = dx * dx + dy * dy;
    if (d2 > lim * lim) continue;
    const d = root(d2) - fr - o.r;
    if (d <= bd) {
      bd = d;
      best = o;
    }
  }
  return best && { t: best, d: bd };
}

function moveToward(a: Agent, x: number, y: number, speed: number) {
  const d = dist(a, { x, y });
  if (d < 1e-6) return;
  const s = Math.min(d, speed * FIGHT.dt);
  a.x += ((x - a.x) / d) * s;
  a.y += ((y - a.y) / d) * s;
}

/** Longest reach of its ranged guns (0 for none). */
const range = (u: SkUnit) => u.guns.reduce((m, g) => (g.melee ? m : Math.max(m, g.range)), 0);

/** One tick of the fight. `bounds` keeps units on the field. */
export function stepFight(f: Fight, bounds: { w: number; h: number }) {
  f.t += FIGHT.dt;
  const dt = FIGHT.dt;
  for (const a of f.agents) if (!a.out && a.wait! > 0) a.wait! -= dt;
  const foes: Record<Side, Agent[]> = { a: [], b: [] };
  const friends: Record<Side, Agent[]> = { a: [], b: [] };
  const guards: Record<Side, Agent[]> = { a: [], b: [] };
  const byId = new Map<number, Agent>();
  for (const a of f.agents) {
    if (!live(a)) continue;
    byId.set(a.id, a);
    const them = a.side === 'a' ? 'b' : 'a';
    if (!a.safe) foes[them].push(a);
    friends[a.side].push(a);
    if (a.u.role === 'bulwark') guards[them].push(a);
  }
  for (const a of f.agents) {
    if (!live(a)) continue;
    const role = a.u.role;
    // Clocks, and control: a dazed unit does nothing this moment.
    if (a.ctl || a.immune) wearControl(a, dt);
    a.slow = tick(a.slow);
    a.supp = tick(a.supp);
    a.rush = tick(a.rush);
    a.rushCd = tick(a.rushCd);
    a.charged = tick(a.charged);
    if (a.first !== undefined) a.first = a.first - dt;
    a.calm = (a.calm ?? FIGHT.extras.calm) + dt;
    if (a.daze) {
      a.daze = tick(a.daze);
      continue;
    }
    const list = a.guard ? foes[a.side].filter((o) => !o.struct) : foes[a.side];
    const reachG = range(a.u);
    // Its target: a Bulwark close by first, then (a Hunter) the toughest in reach, else the nearest.
    const far = Math.max(FIGHT.reach, reachG, a.home ? 0 : a.sight);
    let near = (guards[a.side].length ? nearest(guards[a.side], a, R.taunt) : undefined) ?? (role === 'hunter' ? toughest(list, a, Math.max(FIGHT.reach, reachG)) : undefined);
    near ??= nearest(list, a, far);
    // Provoked, with nothing to fight where it stands: after whoever hit it.
    a.foeT = tick(a.foeT);
    const pv = a.foeT ? byId.get(a.foe!) : undefined;
    const provoked = !!pv && (!near || near.d > Math.max(FIGHT.reach, reachG)) && gap(a, pv) <= FIGHT.provoke.reach;
    if (provoked) near = { t: pv!, d: gap(a, pv!) };
    // Gun clocks: a Gunline still a moment fires faster, a suppressed unit slower, a Charger after its charge strikes faster.
    const shootRate = (a.supp ? 0.5 : 1) * (role === 'gunline' && (a.stillT ?? 0) >= R.holdAfter ? 1 + R.holdRate : 1);
    const meleeRate = (a.supp ? 0.5 : 1) * (a.charged ? 1 + R.chargeRate : 1);
    const hasMelee = a.u.guns.some((g) => g.melee);
    for (let i = 0; i < a.u.guns.length; i++) {
      const g = a.u.guns[i];
      a.cd[i] -= dt * (g.melee ? meleeRate : shootRate);
      if (a.cd[i] > 0 || !near || near.t.out) continue;
      if (near.d > (g.melee ? FIGHT.reach : g.range)) continue;
      // Locked in melee, a unit fights with its melee weapons, as in OPR (one with none still shoots).
      if (!g.melee && near.d <= FIGHT.reach && hasMelee) continue;
      let to = near.t;
      let mul = role === 'hunter' ? R.huntMul : 1;
      if (g.melee) {
        // A charge: Impact(X) lands first, and a Charger fights harder for a while.
        if (a.calm >= FIGHT.extras.calm) {
          const x = a.u.extras?.impact ?? 0;
          if (x > 0) harm(f, a, to, x * modelsLeft(a) * (5 / 6), gunOf('Impact', true, 1));
          if (role === 'charger') a.charged = R.fight;
          if (role === 'ambusher' && a.first === undefined) a.first = R.firstBlows;
        }
        a.calm = 0;
        if (role === 'reaver') {
          const n = crowd(list, a, R.crowdR);
          mul *= n >= R.crowdMany ? R.crowdManyMul : n >= R.crowdFew ? R.crowdFewMul : 1;
        }
        if (role === 'ambusher' && a.first !== undefined && a.first > 0) mul *= R.firstMul;
      } else if (role === 'artillery' && g.blast > 1) to = thickest(list, a, g.range) ?? to;
      if (to.out) continue;
      fire(f, a, g, to, mul);
      a.cd[i] = g.melee ? FIGHT.meleeEvery : FIGHT.shootEvery;
    }
    // Class actions on their own clocks.
    if (role === 'mystic' && (a.cast = (a.cast ?? R.castEvery / 2) - dt) <= 0) {
      const t = thickest(list, a, R.castReach);
      if (t) {
        fire(f, a, gunOf('Spell', false, R.castAttacks * (a.u.cast ?? 1), { ap: 1, blast: 3, range: R.castReach }), t, 1, true);
        a.cast = R.castEvery;
      } else a.cast = 0;
    }
    if (role === 'support' && (a.mend = (a.mend ?? R.mendEvery) - dt) <= 0) {
      const h = hurtest(friends[a.side], a, R.mendReach);
      if (h) {
        h.hp = Math.min(h.max, h.hp + 1 + modelsLeft(a));
        f.shots.push({ x0: a.x, y0: a.y, x1: h.x, y1: h.y, t: f.t, melee: false, side: a.side });
      }
      a.mend = R.mendEvery;
    }
    if (role === 'bulwark' && (a.stomp = (a.stomp ?? R.stompEvery) - dt) <= 0) {
      const stomp = gunOf('Stomp', true, a.u.size);
      for (const o of list) if (!o.out && !o.struct && gap(a, o) <= R.stompR) harm(f, a, o, a.u.size * (4 / 6), stomp);
      a.stomp = R.stompEvery;
    }
    if (a.still) continue;
    // Then move: at its foe (to melee, or into range), else on to its goal or back to its post.
    const x0 = a.x;
    const y0 = a.y;
    let speed = a.u.move * FIGHT.speed * (a.slow ? 0.5 : 1);
    const holds = role === 'gunline' || role === 'artillery';
    const reachOut = a.brawler || !reachG ? FIGHT.reach : reachG * (holds ? 1 : 0.9);
    const foe = a.home ? nearest(list, a.home, a.home.leash)?.t : near && !near.t.out && (near.d <= a.sight || provoked) ? near.t : undefined;
    if (foe) {
      const d = gap(a, foe);
      const shy = role === 'skirmisher' ? R.kite : role === 'artillery' ? R.shy : 0;
      if (shy && reachG && foe.brawler && !foe.struct && d < shy) {
        // Skirmishers and Artillery back away from what would close with them.
        moveToward(a, a.x - (foe.x - a.x), a.y - (foe.y - a.y), speed);
      } else if (d > reachOut) {
        speed = a.u.move * (reachOut === FIGHT.reach ? FIGHT.charge : FIGHT.advance) * (a.slow ? 0.5 : 1);
        if (role === 'phantom' && (a.blink = (a.blink ?? R.blinkEvery / 3) - dt) <= 0 && d <= R.blinkSeek) {
          // Phantom: blinks to its foe's edge.
          const k = (foe.r + a.r + 0.1) / Math.max(1e-6, d + foe.r + a.r);
          a.x = foe.x + (a.x - foe.x) * k;
          a.y = foe.y + (a.y - foe.y) * k;
          a.blink = R.blinkEvery;
        } else {
          if (role === 'charger' && !a.rush && !a.rushCd && d <= R.rushLeash) {
            a.rush = R.rushTime;
            a.rushCd = R.rushCd;
          }
          if (a.rush) speed *= R.dash;
          moveToward(a, foe.x, foe.y, speed);
        }
      }
    } else if (a.goal) moveToward(a, a.goal.x, a.goal.y, speed);
    else if (a.home) moveToward(a, a.home.x, a.home.y, speed);
    a.stillT = a.x === x0 && a.y === y0 ? (a.stillT ?? 0) + dt : 0;
  }
  // Bodies don't overlap: walkers push apart (fliers pass over, buildings and the Immobile don't give way).
  const ags = f.agents;
  for (let i = 0; i < ags.length; i++) {
    const a = ags[i];
    if (!live(a) || a.fly || a.open) continue;
    for (let j = i + 1; j < ags.length; j++) {
      const b = ags[j];
      if (!live(b) || b.fly || b.open) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const min = a.r + b.r;
      if (dx > min || dx < -min || dy > min || dy < -min) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      const d = root(d2) || 1e-3;
      const push = (min - d) / 2;
      const ux = d2 > 0 ? dx / d : 1;
      const uy = d2 > 0 ? dy / d : 0;
      const aFix = a.still || a.struct;
      const bFix = b.still || b.struct;
      if (aFix && bFix) continue;
      const ka = aFix ? 0 : bFix ? 2 : 1;
      const kb = bFix ? 0 : aFix ? 2 : 1;
      a.x -= ux * push * ka;
      a.y -= uy * push * ka;
      b.x += ux * push * kb;
      b.y += uy * push * kb;
    }
  }
  for (const a of ags) {
    if (a.out || a.still) continue;
    a.x = clamp(a.x, a.r, bounds.w - a.r);
    a.y = clamp(a.y, -4, bounds.h + 4);
  }
  // Keep only the last moments of shots to draw.
  if (f.shots.length > 400) f.shots.splice(0, f.shots.length - 400);
}

/** A copy that can be stepped on without touching the original. */
export function cloneFight(f: Fight): Fight {
  const agents = f.agents.map((a) => ({ ...a, cd: a.cd.slice(), goal: a.goal && { ...a.goal }, home: a.home && { ...a.home } }));
  const byId = new Map(agents.map((a) => [a.id, a]));
  return { ...f, agents, shots: [], earned: { ...f.earned }, dead: f.dead.map((d) => byId.get(d.id) ?? d) };
}
