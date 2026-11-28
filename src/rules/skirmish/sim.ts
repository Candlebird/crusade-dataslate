import type { Army, SkGun, SkUnit } from './army';
import { SKIRMISH, type Side } from './data';
import { clamp, cosDeg, mix, rng, root, sinDeg } from './math';
import { carve, makeGround, solidAt, surfaceY, type Ground } from './terrain';

// One Skirmish field and the turns played on it. A unit is one body on the field: every model in it shoots and fights,
// but the body is what moves, is hit and falls. Wounds come off the unit's pool, models falling one by one as it drains,
// and the body is gone with the last of them. Everything here is deterministic (see math.ts): the same match and inputs
// give the same field on every device.

export interface Body {
  side: Side;
  /** Index into its army's units. */
  i: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hp: number;
  max: number;
  air: boolean;
  /** Highest point of the current fall. */
  peak: number;
  face: 1 | -1;
  out?: 'slain' | 'drowned' | 'lost';
}

export interface Shot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gun: SkGun;
  /** The body that fired it. */
  from: number;
  /** Hits it carries (more than 1 when a big volley is folded into fewer shots). */
  per: number;
  wait: number;
  age: number;
  done: boolean;
}

/** Something to draw for a moment: a blast, a splash, a blow, a number. */
export interface Fx {
  k: 'boom' | 'chip' | 'splash' | 'dmg' | 'strike' | 'miss';
  x: number;
  y: number;
  r?: number;
  text?: string;
  tick: number;
}

/**
 * One turn as sent: which unit, how it moves, and how each ranged weapon is aimed. Whole numbers only. Angles are
 * tenths of a degree (0 right, 900 straight up, 1800 left), power 0-100.
 */
export interface TurnInput {
  u: number;
  /** Walk to this x. */
  to?: number;
  /** A flier: fly straight to this point. */
  fly?: [number, number];
  /** Any other unit: leap, [angle, power]. */
  leap?: [number, number];
  /** Each ranged weapon that fires: [weapon index, angle, power]. A weapon left out holds its fire. */
  aims: [number, number, number][];
}

export interface World {
  seed: number;
  ground: Ground;
  armies: Record<Side, Army>;
  bodies: Body[];
  water: number;
  /** Turns played so far. */
  turn: number;
  wind: number;
  /** The unit each side moved last, for the rest rule. */
  last: Record<Side, number>;
  /** Ticks played this turn. */
  tick: number;
  fx: Fx[];
  /** Boxes of ground changed since the screen last looked. */
  dirty: [number, number, number, number][];
  /** What happened this turn, in words. */
  notes: string[];
}

const OFFSETS = Array.from({ length: 12 }, (_, k) => [cosDeg(k * 30), sinDeg(k * 30)] as const);

export const unitOf = (w: World, b: Body): SkUnit => w.armies[b.side].units[b.i];
export const bodyOf = (w: World, side: Side, i: number) => w.bodies.find((b) => b.side === side && b.i === i);
export const standing = (b: Body) => !b.out;
/** Models still standing. */
export const modelsLeft = (w: World, b: Body) => (b.out ? 0 : Math.min(unitOf(w, b).size, Math.ceil(b.hp / unitOf(w, b).tough - 1e-9)));

const radiusOf = (u: SkUnit) => (u.tough >= 6 ? SKIRMISH.body.huge : u.tough >= 3 ? SKIRMISH.body.big : SKIRMISH.body.small);

function overlaps(g: Ground, x: number, y: number, r: number): boolean {
  if (solidAt(g, x, y)) return true;
  for (const [c, s] of OFFSETS) if (solidAt(g, x + c * r * 0.9, y + s * r * 0.9)) return true;
  return false;
}

const grounded = (g: Ground, b: Body) => solidAt(g, b.x, b.y + b.r + 1) || solidAt(g, b.x - b.r * 0.5, b.y + b.r + 1) || solidAt(g, b.x + b.r * 0.5, b.y + b.r + 1);

/** Turn `n`'s wind, from the match seed: the same for both players. */
export const windOf = (seed: number, n: number) => (rng(mix(seed, 7919 + n))() * 2 - 1) * SKIRMISH.wind;

/** Spread the side's units over its third of the field, each on the ground. */
function spawn(g: Ground, side: Side, units: SkUnit[], seed: number): Body[] {
  const r = rng(mix(seed, side === 'a' ? 11 : 13));
  const lo = side === 'a' ? 110 : g.w * 0.64;
  const hi = side === 'a' ? g.w * 0.36 : g.w - 110;
  const n = units.length;
  return units.map((u, i) => {
    const rad = radiusOf(u);
    let x = lo + ((i + 0.5) / n) * (hi - lo) + (r() - 0.5) * ((hi - lo) / n) * 0.6;
    // Not over a drop into the water.
    for (let k = 0; k < 400 && surfaceY(g, x) > SKIRMISH.water - 30; k++) x += side === 'a' ? 3 : -3;
    const y = surfaceY(g, x) - rad - 1;
    return { side, i, x, y, vx: 0, vy: 0, r: rad, hp: u.size * u.tough, max: u.size * u.tough, air: false, peak: y, face: side === 'a' ? 1 : -1 };
  });
}

/** A fresh field. `style` picks the ground generator (see makeGround); a match stores the one it began on. */
export function newWorld(seed: number, a: Army, b: Army, style: 1 | 2 = 1): World {
  const ground = makeGround(seed, style);
  const bodies = [...spawn(ground, 'a', a.units, seed), ...spawn(ground, 'b', b.units, seed)];
  return { seed, ground, armies: { a, b }, bodies, water: SKIRMISH.water, turn: 0, wind: windOf(seed, 0), last: { a: -1, b: -1 }, tick: 0, fx: [], dirty: [], notes: [] };
}

const fx = (w: World, f: Omit<Fx, 'tick'>) => w.fx.push({ ...f, tick: w.tick });
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Deal `hits` of `gun` (fired by `by`) to `b`, through its Defense; models fall as its wounds run out. */
function wound(w: World, b: Body, hits: number, gun: SkGun | null, by: Body | null): number {
  if (b.out || hits <= 0) return 0;
  const u = unitOf(w, b);
  let dealt: number;
  if (!gun) dealt = hits; // A fall: wounds straight off.
  else {
    const atk = by ? unitOf(w, by) : undefined;
    const ap = Math.max(0, gun.ap - (u.fortified ? 1 : 0));
    const fail = (x: number) => 1 - clamp((7 - u.defense - x + u.defMod) / 6, 0, 5 / 6);
    const through = gun.rending ? fail(ap + 4) / 6 + (fail(ap) * 5) / 6 : fail(ap);
    const ignore = gun.bane ? Math.min(u.ignore, 1 / 6) : u.ignore;
    dealt = hits * through * Math.min(gun.deadly, u.tough) * (1 - ignore) * (1 - u.evasive / 6) * ((atk?.atkBonus ?? 1) / u.defBonus) * SKIRMISH.dmg;
  }
  const before = modelsLeft(w, b);
  b.hp = Math.max(0, b.hp - dealt);
  if (b.hp <= 1e-6) {
    b.hp = 0;
    b.out = 'slain';
  }
  const lost = before - modelsLeft(w, b);
  fx(w, { k: 'dmg', x: b.x, y: b.y - b.r - 6, text: `-${round1(dealt)}${lost ? ` ☠${lost}` : ''}` });
  if (b.out) w.notes.push(`${u.name} is destroyed.`);
  return dealt;
}

function knock(b: Body, kx: number, ky: number) {
  if (b.out) return;
  b.air = true;
  b.peak = Math.min(b.peak, b.y);
  if (!(b.vx || b.vy)) b.peak = b.y;
  b.vx += kx;
  b.vy += ky;
}

/** Bodies under gravity: falling, landing (and taking a fall), knocked about, drowned. */
function bodies(w: World, hold?: Body) {
  const g = w.ground;
  for (const b of w.bodies) {
    if (b.out || b === hold) continue;
    if (!b.air) {
      if (grounded(g, b)) continue;
      b.air = true;
      b.peak = b.y;
      b.vx = 0;
      b.vy = 0;
    }
    b.vy = Math.min(b.vy + SKIRMISH.gravity, 9);
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(b.vx), Math.abs(b.vy))));
    for (let s = 0; s < n && b.air; s++) {
      const ny = b.y + b.vy / n;
      if (overlaps(g, b.x, ny, b.r)) {
        if (b.vy > 0) land(w, b);
        else b.vy = 0;
      } else b.y = ny;
      if (!b.air) break;
      const nx = b.x + b.vx / n;
      if (overlaps(g, nx, b.y, b.r)) b.vx = -b.vx * 0.3;
      else b.x = nx;
    }
    if (b.air) b.peak = Math.min(b.peak, b.y);
    drown(w, b);
  }
}

function land(w: World, b: Body) {
  b.air = false;
  b.vx = 0;
  b.vy = 0;
  const drop = b.y - b.peak;
  b.peak = b.y;
  if (!unitOf(w, b).flying && drop > SKIRMISH.fall.safe) {
    w.notes.push(`${unitOf(w, b).name} takes a fall.`);
    wound(w, b, Math.min((drop - SKIRMISH.fall.safe) / SKIRMISH.fall.per, b.max * SKIRMISH.fall.cap), null, null);
  }
}

function drown(w: World, b: Body) {
  if (b.out) return;
  if (b.y - b.r * 0.5 > w.water) {
    b.out = 'drowned';
    b.hp = 0;
    fx(w, { k: 'splash', x: b.x, y: w.water });
    w.notes.push(`${unitOf(w, b).name} is lost in the water.`);
  } else if (b.x < -30 || b.x > w.ground.w + 30) {
    b.out = 'lost';
    b.hp = 0;
    w.notes.push(`${unitOf(w, b).name} is off the field.`);
  }
}

/** Spread in degrees: steadier hands (better Quality) aim truer. */
export function spreadOf(u: SkUnit, gun: SkGun): number {
  if (gun.sniper) return 0;
  const q = gun.reliable ? 2 : u.quality;
  return Math.max(SKIRMISH.spread.min, SKIRMISH.spread.base + SKIRMISH.spread.perQuality * (q - 2) - 0.25 * u.hitShoot);
}

/** Launch speed at full draw: carries `reach` weapon ranges on the flat at 45°. */
export const muzzle = (gun: SkGun) => root(SKIRMISH.gravity * Math.max(6, gun.range) * SKIRMISH.inch * SKIRMISH.reach);

/** A leap's launch speed at full power: it carries leap.mul times the unit's Move on the flat at 45°. */
export const leapSpeed = (u: SkUnit) => root(SKIRMISH.gravity * u.move * SKIRMISH.leap.mul * SKIRMISH.inch);

/** Shots in a volley at the unit's strength now. */
export function volley(w: World, b: Body, gun: SkGun): { n: number; per: number } {
  const u = unitOf(w, b);
  const total = (gun.attacks * modelsLeft(w, b)) / u.size;
  if (total <= 0) return { n: 0, per: 0 };
  const n = Math.max(1, Math.round(total));
  return n > SKIRMISH.maxShots ? { n: SKIRMISH.maxShots, per: total / SKIRMISH.maxShots } : { n, per: total / n };
}

/** How far a unit may walk or fly this turn, in pixels. */
export const moveBudget = (u: SkUnit) => u.move * SKIRMISH.moveMul * SKIRMISH.inch;

/** Weapon names, each once, with how many there are: "Claws ×3, Talons". */
export function gunNames(guns: SkGun[]): string {
  const n = new Map<string, number>();
  for (const g of guns) n.set(g.name, (n.get(g.name) ?? 0) + 1);
  return [...n].map(([name, k]) => (k > 1 ? `${name} ×${k}` : name)).join(', ');
}

/** The nearest enemy touching `b` (within SKIRMISH.contact of its edge), if any. */
export function contactFoe(w: World, b: Body): Body | undefined {
  let best: Body | undefined;
  let bd = Infinity;
  for (const o of w.bodies) {
    if (o.out || o.side === b.side) continue;
    const dx = o.x - b.x;
    const dy = o.y - b.y;
    const d = root(dx * dx + dy * dy) - b.r - o.r;
    if (d <= SKIRMISH.contact && d < bd) {
      best = o;
      bd = d;
    }
  }
  return best;
}

/** An enemy body overlapping a circle at (x, y). */
const foeAt = (w: World, b: Body, x: number, y: number) =>
  w.bodies.find((o) => !o.out && o.side !== b.side && (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y) < (o.r + b.r) * (o.r + b.r));

export type Phase = 'move' | 'fire' | 'fly' | 'settle' | 'done';

/**
 * One turn, played a tick at a time (the screen draws between ticks; a replay just runs it to the end): the unit
 * walks, flies or leaps; strikes an enemy it ends touching with its melee weapons; then each aimed ranged weapon
 * fires its volley, one weapon after another.
 */
export class TurnRunner {
  phase: Phase = 'move';
  shots: Shot[] = [];
  /** The leap's path so far (for its aim line). */
  readonly path: [number, number][] = [];
  private left: number;
  private moved = 0;
  private readonly body: Body;
  private readonly unit: SkUnit;
  private readonly rand: () => number;
  private flyDir: [number, number] | null = null;
  private leap: { vx: number; vy: number; ticks: number } | null = null;
  private moveTicks = 0;

  constructor(readonly w: World, readonly side: Side, readonly input: TurnInput) {
    const b = bodyOf(w, side, input.u);
    if (!b || b.out) throw new Error('That unit is not on the field.');
    this.body = b;
    this.unit = unitOf(w, b);
    this.rand = rng(mix(w.seed, 104729 + w.turn));
    this.left = moveBudget(this.unit);
    w.tick = 0;
    w.fx = [];
    w.notes = [];
    w.wind = windOf(w.seed, w.turn);
    if (input.fly && this.unit.flying) {
      const dx = input.fly[0] - b.x;
      const dy = input.fly[1] - b.y;
      const d = root(dx * dx + dy * dy);
      if (d > 0.5) this.flyDir = [dx / d, dy / d];
      this.left = Math.min(this.left, d);
    } else if (input.leap && !this.unit.flying && input.leap[1] > 0) {
      const v = (leapSpeed(this.unit) * clamp(input.leap[1], 0, 100)) / 100;
      const a = input.leap[0] / 10;
      this.leap = { vx: cosDeg(a) * v, vy: -sinDeg(a) * v, ticks: 0 };
      this.path.push([b.x, b.y]);
    }
  }

  get done() { return this.phase === 'done'; }

  step(): void {
    const w = this.w;
    if (this.phase === 'done') return;
    w.tick++;
    if (this.phase === 'move') this.walk();
    if (this.phase === 'fire') this.fire();
    if (this.phase === 'fly') this.flyShots();
    bodies(w, this.held);
    if (this.phase === 'fly' && this.shots.every((s) => s.done)) this.phase = 'settle';
    if (this.phase === 'settle' && w.bodies.every((b) => b.out || !b.air)) this.end();
    if (w.tick >= SKIRMISH.turnTicks && !this.done) this.end();
  }

  /** Only the move (for a preview of where the unit ends up): stops before it strikes or fires. */
  moveOnly(): void {
    while (this.phase === 'move' && this.w.tick < SKIRMISH.turnTicks) {
      this.w.tick++;
      this.walk();
      bodies(this.w, this.held);
    }
  }

  /** Play the rest of the turn at once. */
  finish(): void {
    while (!this.done) this.step();
  }

  /** The body while it flies or leaps, out of gravity's hands. */
  private get held() { return this.flyDir || this.leap ? this.body : undefined; }

  private walk() {
    const b = this.body;
    const g = this.w.ground;
    this.moveTicks++;
    if (b.out) return void (this.phase = 'settle');
    if (this.moveTicks > 900) return void (this.phase = 'fire');
    if (this.leap) return this.leapStep();
    if (this.flyDir) {
      const step = Math.min(3, this.left);
      const nx = b.x + this.flyDir[0] * step;
      const ny = b.y + this.flyDir[1] * step;
      if (step <= 0.01 || overlaps(g, nx, ny, b.r) || foeAt(this.w, b, nx, ny)) {
        this.flyDir = null;
        b.air = true;
        b.peak = b.y;
        return;
      }
      b.x = nx;
      b.y = ny;
      b.air = false;
      if (this.flyDir[0]) b.face = this.flyDir[0] > 0 ? 1 : -1;
      this.left -= step;
      this.moved += step;
      return;
    }
    if (b.air) return;
    const to = this.input.to;
    if (to === undefined || this.left <= 0.01 || Math.abs(to - b.x) < 0.5) {
      this.phase = 'fire';
      return;
    }
    const dir = to > b.x ? 1 : -1;
    b.face = dir;
    const step = Math.min(SKIRMISH.walk, Math.abs(to - b.x), this.left);
    const nx = b.x + dir * step;
    let up = -1;
    for (let k = 0; k <= SKIRMISH.hop; k++) {
      if (!overlaps(g, nx, b.y - k, b.r)) { up = k; break; }
    }
    // A wall, or an enemy in the way: the walk ends here.
    if (up < 0 || foeAt(this.w, b, nx, b.y - up)) {
      this.phase = 'fire';
      return;
    }
    b.x = nx;
    b.y -= up;
    // Down a gentle slope without leaving the ground.
    for (let k = 0; k <= SKIRMISH.climb && !grounded(g, b); k++) {
      if (overlaps(g, b.x, b.y + 1, b.r)) break;
      b.y += 1;
    }
    const cost = step + Math.max(0, up - SKIRMISH.climb);
    this.left -= cost;
    this.moved += cost;
  }

  /** A tick of a leap: under gravity, no wind; it ends on the ground, on an enemy, or in the water. */
  private leapStep() {
    const b = this.body;
    const w = this.w;
    const j = this.leap!;
    j.ticks++;
    j.vy = Math.min(j.vy + SKIRMISH.gravity, 9);
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(j.vx), Math.abs(j.vy))));
    let stop = j.ticks > 600;
    for (let s = 0; s < n && !stop; s++) {
      const nx = b.x + j.vx / n;
      const ny = b.y + j.vy / n;
      if (overlaps(w.ground, nx, ny, b.r) || foeAt(w, b, nx, ny)) {
        stop = true;
        break;
      }
      this.moved += root((nx - b.x) * (nx - b.x) + (ny - b.y) * (ny - b.y));
      b.x = nx;
      b.y = ny;
      if (b.y - b.r * 0.5 > w.water || b.x < -30 || b.x > w.ground.w + 30) stop = true;
    }
    if (j.vx) b.face = j.vx > 0 ? 1 : -1;
    if (j.ticks % 3 === 0 || stop) this.path.push([b.x, b.y]);
    if (!stop) return;
    // Down: from here gravity has it, and the leap itself was no fall.
    this.leap = null;
    b.air = true;
    b.vx = 0;
    b.vy = 0;
    b.peak = b.y;
  }

  private fire() {
    const w = this.w;
    const b = this.body;
    if (b.air) return;
    if (b.out) return void (this.phase = 'settle');
    const u = this.unit;
    // Melee: whatever enemy it ends its move touching takes every melee weapon's blows.
    const foe = contactFoe(w, b);
    const blades = u.guns.filter((x) => x.melee);
    if (foe && blades.length) {
      const share = modelsLeft(w, b) / u.size;
      const charged = this.moved >= SKIRMISH.inch;
      b.face = foe.x >= b.x ? 1 : -1;
      w.notes.push(`${u.name} ${charged ? 'charges' : 'strikes'} ${unitOf(w, foe).name} with ${gunNames(blades)}.`);
      blades.forEach((gun, k) => wound(w, foe, gun.attacks * share + (charged && k === 0 ? u.impact * share : 0), gun, b));
      fx(w, { k: 'strike', x: (b.x + foe.x) / 2, y: (b.y + foe.y) / 2 });
      const kb = SKIRMISH.knock.melee * (1 + u.impact / 6) * (charged ? 1.2 : 1);
      knock(foe, b.face * kb, -kb * 0.7);
    }
    // Then each aimed ranged weapon, one volley after another.
    const fired: string[] = [];
    let wait = 0;
    for (const [g, ang, pow] of this.input.aims) {
      const gun = u.guns[g];
      if (!gun || gun.melee) continue;
      const { n, per } = volley(w, b, gun);
      if (!n) continue;
      const spread = spreadOf(u, gun);
      const v0 = (muzzle(gun) * clamp(pow, 0, 100)) / 100;
      const base = ang / 10;
      for (let k = 0; k < n; k++) {
        const a = base + (this.rand() * 2 - 1) * spread;
        const v = v0 * (1 + (this.rand() * 2 - 1) * spread * 0.006);
        const c = cosDeg(a);
        const s = sinDeg(a);
        this.shots.push({ x: b.x + c * (b.r + 3), y: b.y - s * (b.r + 3), vx: c * v, vy: -s * v, gun, from: w.bodies.indexOf(b), per, wait: wait + k * SKIRMISH.shotGap, age: 0, done: false });
      }
      wait += n * SKIRMISH.shotGap + SKIRMISH.gunGap;
      fired.push(`${gun.name}${n > 1 ? ` ×${n}` : ''}`);
    }
    if (fired.length) w.notes.push(`${u.name} fires ${fired.join(', ')}.`);
    else if (!foe || !blades.length) w.notes.push(`${u.name} holds.`);
    this.phase = this.shots.length ? 'fly' : 'settle';
  }

  private flyShots() {
    const w = this.w;
    const g = w.ground;
    for (const s of this.shots) {
      if (s.done) continue;
      if (s.wait > 0) { s.wait--; continue; }
      s.age++;
      s.vy += SKIRMISH.gravity;
      if (!s.gun.indirect) s.vx += w.wind;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(s.vx), Math.abs(s.vy))));
      for (let k = 0; k < n && !s.done; k++) {
        s.x += s.vx / n;
        s.y += s.vy / n;
        if (s.x < -50 || s.x > g.w + 50 || s.y > g.h) { s.done = true; break; }
        if (s.y >= w.water) {
          s.done = true;
          fx(w, { k: 'splash', x: s.x, y: w.water });
          break;
        }
        const hit = w.bodies.find((b, bi) => !b.out && (bi !== s.from || s.age > 10) && (s.x - b.x) * (s.x - b.x) + (s.y - b.y) * (s.y - b.y) <= b.r * b.r);
        if (hit) this.impact(s, hit);
        else if (solidAt(g, s.x, s.y)) this.impact(s, null);
      }
      if (s.age > SKIRMISH.turnTicks) s.done = true;
    }
  }

  private impact(s: Shot, direct: Body | null) {
    const w = this.w;
    s.done = true;
    const by = w.bodies[s.from];
    const blast = s.gun.blast;
    if (blast > 1) {
      const R = SKIRMISH.crater.blast + SKIRMISH.crater.perBlast * blast;
      w.dirty.push(carve(w.ground, s.x, s.y, R));
      fx(w, { k: 'boom', x: s.x, y: s.y, r: R });
      for (const b of w.bodies) {
        if (b.out) continue;
        const dx = b.x - s.x;
        const dy = b.y - s.y;
        const d = root(dx * dx + dy * dy);
        const edge = d - b.r;
        if (edge >= R && b !== direct) continue;
        const near = b === direct ? 1 : clamp(1 - Math.max(0, edge) / R, 0, 1);
        wound(w, b, s.per * Math.min(blast, modelsLeft(w, b)) * near, s.gun, by);
        const k = SKIRMISH.knock.blast * near * clamp(blast / 3, 0.6, 2);
        const ux = d > 0.5 ? dx / d : 0;
        const uy = d > 0.5 ? dy / d : -1;
        knock(b, ux * k, (uy - 0.7) * k * 0.8);
      }
      return;
    }
    w.dirty.push(carve(w.ground, s.x, s.y, SKIRMISH.crater.shot));
    fx(w, { k: direct ? 'chip' : 'miss', x: s.x, y: s.y });
    if (direct) {
      wound(w, direct, s.per, s.gun, by);
      if (s.gun.deadly > 1 || s.gun.ap >= 2) knock(direct, (s.vx > 0 ? 1 : -1) * 0.6, -0.6);
    }
  }

  private end() {
    const w = this.w;
    for (const s of this.shots) s.done = true;
    // Whatever is still tumbling comes to rest where it is.
    for (const b of w.bodies) if (!b.out && b.air) {
      b.air = false;
      b.vx = 0;
      b.vy = 0;
    }
    w.last[this.side] = this.input.u;
    w.turn++;
    if (w.turn >= SKIRMISH.sudden.turn) {
      w.water -= SKIRMISH.sudden.rise;
      w.notes.push('The water rises.');
      for (const b of w.bodies) drown(w, b);
    }
    w.wind = windOf(w.seed, w.turn);
    this.phase = 'done';
  }
}

/**
 * Where one true shot from `b` would land, with this turn's wind: the point and any body it strikes first, and the path
 * (every `every` ticks) for an aim line. Reads the field; changes nothing.
 */
export function trace(w: World, b: Body, gun: SkGun, ang: number, pow: number, every = 0): { x: number; y: number; hit?: Body; path: [number, number][] } {
  const g = w.ground;
  const a = ang / 10;
  const v = (muzzle(gun) * clamp(pow, 0, 100)) / 100;
  const c = cosDeg(a);
  const s = sinDeg(a);
  let x = b.x + c * (b.r + 3);
  let y = b.y - s * (b.r + 3);
  let vx = c * v;
  let vy = -s * v;
  const path: [number, number][] = [[x, y]];
  const from = w.bodies.indexOf(b);
  for (let t = 1; t <= SKIRMISH.turnTicks; t++) {
    vy += SKIRMISH.gravity;
    if (!gun.indirect) vx += w.wind;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(vx), Math.abs(vy))));
    for (let k = 0; k < n; k++) {
      x += vx / n;
      y += vy / n;
      if (x < -50 || x > g.w + 50 || y >= w.water) return { x, y, path };
      const hit = w.bodies.find((o, bi) => !o.out && (bi !== from || t > 10) && (x - o.x) * (x - o.x) + (y - o.y) * (y - o.y) <= o.r * o.r);
      if (hit || solidAt(g, x, y)) {
        path.push([x, y]);
        return { x, y, hit, path };
      }
    }
    if (every && t % every === 0) path.push([x, y]);
  }
  return { x, y, path };
}

/** Blast radius of a gun's shot (a plain shot only chips). */
/**
 * Whether `gun`, fired from `b`, can't land near any enemy whatever its aim: past its full-power arc even with the
 * strongest wind behind it, ignoring the ground in the way (which only ever shortens a shot).
 */
export function outOfReach(w: World, b: Body, gun: SkGun): boolean {
  const v = muzzle(gun);
  const G = SKIRMISH.gravity;
  // The most the wind can carry a shot along: about its push times the flight time squared, over two.
  const drift = gun.indirect ? 0 : (SKIRMISH.wind * v * v * 2) / (G * G);
  const slack = blastRadius(gun) + drift + 8;
  return !w.bodies.some((f) => {
    if (f.out || f.side === b.side) return false;
    const dx = Math.max(0, Math.abs(f.x - b.x) - slack - f.r);
    // Height of the target above the shooter: a body above is harder to reach, below easier.
    const dy = b.y - f.y - f.r;
    // A launch speed v reaches (dx, dy) when v^4 >= G(G dx^2 + 2 dy v^2).
    return v * v * v * v >= G * (G * dx * dx + 2 * dy * v * v);
  });
}

export const blastRadius = (gun: SkGun) => (gun.blast > 1 ? SKIRMISH.crater.blast + SKIRMISH.crater.perBlast * gun.blast : SKIRMISH.crater.shot);

/** A copy to try things on (the armies are shared: they never change). */
export function cloneWorld(w: World): World {
  return {
    ...w, ground: { ...w.ground, solid: w.ground.solid.slice() }, bodies: w.bodies.map((b) => ({ ...b })), last: { ...w.last },
    fx: [], dirty: [], notes: [],
  };
}
