import { control } from '../archetype/control';
import type { Status } from '../abilities';
import { TRAINING } from '../downtimeData';
import { centreOf, dist, towers, unitTowers } from './board';
import { hitChance, rand } from './rng';
import { roleOfTower } from './specs';
import {
  addDot, busy, canAim, skillsOf, dmgMul, enemiesNear, enemyDef, FX_COLOR, FX_TIME, hurt, isBoss, isUnit, levelDmg, pulse, reach, toGo, unsaved,
  type Harm,
} from './harm';
import type { Enemy, Tower, TowerGun, TrainingRun, UnitTower } from './types';

// Archetype kits: each class's signature (on from its craft) and its two specs, and the rule extras any class may
// carry (Impact, Furious, Suppressing Fire, Shock, Quake). Combat asks here at a few fixed points: who to aim at, what
// a hit adds, what a wound leaves, and a tick for the timed parts. Every number is TRAINING.kits; nothing here knows a
// unit, force or player by name. Control (slow, daze, stun, knock) goes through the shared control meter.

const K = TRAINING.kits;

/** A unit's kit clocks and counters, on the tower (plain JSON). */
export interface KitState {
  /** Charger: the enemies it has charged (ids of those still alive). */
  seen?: number[];
  /** Charger: blows struck, for Stampede. Flyer: attacks made, for Strafe. */
  blows?: number;
  /** Seconds until the next: Charge, Lance on a boss, Blink, Impact, Bomb run, Overcharge. */
  charge?: number;
  lance?: number;
  blink?: number;
  impact?: number;
  bomb?: number;
  over?: number;
  /** Ambusher: seconds with nothing to hit. */
  idle?: number;
  /** Reaver: Bloodlust stacks and the seconds before they drop. */
  lust?: { stacks: number; left: number };
  /** Gunline: the enemy it has hit in a row, and how many times. */
  focus?: { id: number; n: number };
}

const role = (t: Tower) => (isUnit(t) ? roleOfTower(t) : undefined);
const kit = (t: UnitTower): KitState => (t.kit ??= {});
/** Is it a boss for a kit (a boss, or the Final's)? */
const bigOne = (e: Enemy) => isBoss(e) || !!e.final;
/** Is it big for control (a boss, an elite, the Final)? */
const heavy = (e: Enemy) => bigOne(e) || !!e.elite;

/** The control an enemy takes from a status: the seconds it lands for (0: the meter shrugged it off). */
export function controlFor(e: Enemy, status: Status, secs: number): number {
  return status === 'slow' || status === 'daze' || status === 'stun' || status === 'knock' ? control(e, secs, heavy(e)) : secs;
}

/** What a class changes on the tower itself at its craft: a Fortress's guns reach further. */
export function kitAtCraft(t: UnitTower): void {
  if (roleOfTower(t) === 'fortress') for (const g of t.guns) if (!g.melee) g.range += K.fortress.suppression.reach / TRAINING.rangeMul;
}

/** How a unit picks its target: Hunters the toughest; a Dogfighter flyers first. */
export function aimOf(t: Tower): 'tough' | 'air' | undefined {
  if (!isUnit(t)) return undefined;
  const r = roleOfTower(t);
  if (r === 'hunter') return 'tough';
  if (r === 'flyer' && t.spec === 'gunship') return 'air';
  return undefined;
}

/** Cells inside which a gun won't aim (Artillery's lobbed shots), else 0. */
export const minReach = (t: Tower, g: TowerGun): number => (!g.melee && role(t) === 'artillery' ? K.artillery.lob.min : 0);

/** AP a unit's kit adds on this hit: Quarry and Lance on elites and bosses. */
export function kitAp(t: Tower, g: TowerGun, e: Enemy): number {
  if (!isUnit(t) || !(bigOne(e) || e.elite)) return 0;
  const r = roleOfTower(t);
  if (r === 'hunter' && !g.melee) return K.hunter.quarry.ap;
  if (r === 'charger' && g.melee && t.spec === 'trample') return K.charger.lance.ap;
  return 0;
}

/** The capped boosts a hit gets from kits (Killzone, Focus fire, Furious, Dogfighter, and any Killbox it is in). */
export function kitBoost(run: TrainingRun, t: Tower, g: TowerGun, e: Enemy): number {
  let b = killboxOn(run, e);
  if (isUnit(t)) {
    const r = roleOfTower(t);
    const fresh = e.hp >= e.maxHp;
    if (r === 'ambusher' && t.spec === 'alphaStrike' && fresh) b += K.ambusher.killzone.dmg;
    if (r === 'gunline' && t.kit?.focus?.id === e.id) b += Math.min(K.gunline.focus.max, K.gunline.focus.per * t.kit.focus.n);
    if (r === 'flyer' && t.spec === 'gunship' && e.flies) b += K.flyer.dogfighter.dmg;
    if (g.melee && t.extras?.furious && fresh) b += K.extras.furious.dmg;
  }
  return Math.min(K.boostCap, b);
}

/** Killbox: the boost an enemy takes from every tower while near a Fortress that picked it. */
function killboxOn(run: TrainingRun, e: Enemy): number {
  let b = 0;
  for (const p of run.pieces) {
    if (p.kind !== 'unit' || p.spec !== 'overwatch') continue;
    const c = centreOf(p);
    if (dist(c.x, c.y, e.x, e.y) <= K.fortress.killbox.radius) b = Math.max(b, K.fortress.killbox.dmg);
  }
  return b;
}

/** What a kit does to one hit's damage beyond the boosts: Lance's opening blow on a boss, Lie in wait's ambush, and
 *  Artillery's lobs falling on flyers. `ambush`: the ambush was sprung on this attack. */
export function kitMul(t: Tower, g: TowerGun, e: Enemy, ambush: boolean): number {
  if (!isUnit(t)) return 1;
  const r = roleOfTower(t);
  let m = ambush ? K.ambusher.wait.mul : 1;
  if (r === 'artillery' && !g.melee && e.flies) m *= K.artillery.lob.air;
  if (r === 'charger' && g.melee && t.spec === 'trample' && bigOne(e) && (t.kit?.lance ?? 0) <= 0) {
    kit(t).lance = K.charger.lance.secs;
    m *= K.charger.lance.mul;
  }
  return m;
}

/** Is an Ambusher's Lie in wait ready (and so this attack sprung it)? Any attack ends the wait. */
export function springAmbush(t: Tower): boolean {
  if (!isUnit(t) || roleOfTower(t) !== 'ambusher') return false;
  const ready = (t.kit?.idle ?? 0) >= K.ambusher.wait.idle;
  kit(t).idle = 0;
  return ready;
}

/** Does a Phantom's roll of `r` (to hit, 0-1) ignore the save (Phase blade: a 5+)? */
export const phased = (t: Tower, r: number): boolean => isUnit(t) && roleOfTower(t) === 'phantom' && r < (7 - K.phantom.phase.on) / 6;

/** One extra strike from a kit on enemy `o`: its own save at `ap`, then `dmg`. */
function strike(run: TrainingRun, t: Tower, o: Enemy, dmg: number, ap: number, how: Harm) {
  if (o.hp > 0 && unsaved(run, o, ap)) hurt(run, t, o, dmg, how);
}

/** Others near `e` a gun can aim at, nearest first, at most `n`. */
function near(run: TrainingRun, g: TowerGun, e: Enemy, r: number, n: number, skip: Enemy[] = []): Enemy[] {
  return enemiesNear(run, e.x, e.y, r).filter((o) => o !== e && !skip.includes(o) && canAim(g, o))
    .sort((a, b) => dist(a.x, a.y, e.x, e.y) - dist(b.x, b.y, e.x, e.y)).slice(0, n);
}

/**
 * What a landed hit (not a miss) does beyond its target, by class: lobs and bomblets, piercing shots, split shots,
 * Strafe and Stampede. `dmg(o)`: the hit's damage to enemy `o`; `ap` its AP.
 */
export function onHit(run: TrainingRun, t: Tower, g: TowerGun, e: Enemy, ap: number, dmg: (o: Enemy) => number, free: boolean): void {
  if (!isUnit(t)) return;
  const r = roleOfTower(t);
  const how: Harm = g.melee ? 'melee' : 'shot';
  if (r === 'artillery' && !g.melee && !e.flies) {
    const L = K.artillery.lob;
    const hit = near(run, g, e, L.radius, L.max).filter((o) => !o.flies);
    for (const o of hit) strike(run, t, o, dmg(o), ap, how);
    if (t.spec === 'heavyShells') {
      const C = K.artillery.cluster;
      for (let i = 0; i < C.n; i++) {
        const o = near(run, g, e, C.radius, 8).filter((x) => !x.flies)[Math.floor(rand(run) * 8)];
        if (o) strike(run, t, o, dmg(o) * C.share, ap, how);
      }
    }
    if (t.spec === 'creeping') for (const o of [e, ...hit]) addDot(o, t.id, (dmg(o) * K.artillery.incendiary.share), K.artillery.incendiary.secs);
    pulse(run, e.x, e.y, L.radius, FX_COLOR.blast);
  }
  if (r === 'hunter' && !g.melee && t.spec === 'marksman') {
    const P = K.hunter.piercing;
    const o = near(run, g, e, P.radius, 1).sort((a, b) => toGo(run, b) - toGo(run, a))[0];
    if (o) {
      strike(run, t, o, dmg(o) * P.share, ap, how);
      afflict2(run, t, o, 'slow');
      line(run, e, o, FX_COLOR.shot);
    }
  }
  if (r === 'skirmisher' && !g.melee) {
    const S = t.spec === 'outrider' ? { ...K.skirmisher.split, ...K.skirmisher.fan } : K.skirmisher.split;
    for (const o of near(run, g, e, S.radius, S.n)) {
      strike(run, t, o, dmg(o) * S.share, ap, how);
      const c = centreOf(t);
      run.fx.push({ x1: c.x, y1: c.y, x2: o.x, y2: o.y, t: FX_TIME.shot, color: FX_COLOR.shot });
    }
  }
  if (r === 'flyer' && !g.melee && !free) {
    const S = K.flyer.strafe;
    const k = kit(t);
    k.blows = (k.blows ?? 0) + 1;
    if (k.blows % S.every === 0) {
      const c = centreOf(t);
      const onLine = run.enemies.filter((o) => o !== e && o.hp > 0 && canAim(g, o) && segDist(o, c, e) <= S.width).slice(0, S.max);
      for (const o of onLine) strike(run, t, o, dmg(o) * S.share, ap, how);
      run.fx.push({ x1: c.x, y1: c.y, x2: e.x, y2: e.y, t: FX_TIME.bolt, color: FX_COLOR.blast, kind: 'bolt' });
    }
  }
  if (r === 'charger' && g.melee && t.spec === 'momentum' && !free) {
    const S = K.charger.stampede;
    const k = kit(t);
    k.blows = (k.blows ?? 0) + 1;
    if (k.blows % S.every === 0) {
      for (const o of near(run, g, e, S.radius, S.max).filter((x) => !x.flies)) {
        strike(run, t, o, dmg(o) * S.share, ap, how);
        afflict2(run, t, o, 'daze');
      }
      pulse(run, e.x, e.y, S.radius, FX_COLOR.melee);
    }
  }
  if (r === 'gunline') {
    const k = kit(t);
    k.focus = k.focus?.id === e.id ? { id: e.id, n: k.focus.n + 1 } : { id: e.id, n: 1 };
  }
}

/** How far enemy `o` is from the segment a→b. */
function segDist(o: Enemy, a: { x: number; y: number }, b: Enemy): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((o.x - a.x) * dx + (o.y - a.y) * dy) / l2));
  return dist(o.x, o.y, a.x + k * dx, a.y + k * dy);
}

const line = (run: TrainingRun, a: Enemy, b: Enemy, color: string) =>
  run.fx.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, t: FX_TIME.bolt, color, kind: 'bolt' });

/** A status from a kit: through the control meter, for `secs` (default: TRAINING.status). */
export function afflict2(run: TrainingRun, t: Tower, e: Enemy, status: 'slow' | 'daze' | 'mark', secs = TRAINING.status[status]) {
  if (e.hp <= 0) return;
  const s = status === 'mark' ? secs : controlFor(e, status, secs);
  if (s > 0) e.status[status] = Math.max(e.status[status] ?? 0, s);
  void run; void t;
}

/**
 * What a wound leaves, by class and by the gun's rule extras: marks, bleeds, chain bolts, slows and executes. `raw`:
 * the wound's damage before the enemy's own share (for chains and bleeds).
 */
export function onWound(run: TrainingRun, t: Tower, g: TowerGun, e: Enemy, raw: number, ap: number): void {
  if (!isUnit(t)) return;
  const r = roleOfTower(t);
  const X = K.extras;
  for (const m of t.extras?.marks?.[g.name] ?? []) {
    if (m === 'suppress' && rand(run) < X.suppress) afflict2(run, t, e, 'slow');
    if (m === 'shock' && rand(run) < X.shock) afflict2(run, t, e, 'daze');
    if (m === 'quake' && g.melee && !e.flies) afflict2(run, t, e, 'slow', X.quake);
  }
  if (r === 'fortress' && !g.melee) afflict2(run, t, e, 'slow', K.fortress.suppression.slow);
  if (r === 'ambusher' && t.spec === 'alphaStrike' && e.hp > 0) afflict2(run, t, e, 'mark');
  if (r === 'reaver' && t.spec === 'bloodbath' && e.hp > 0) bleed(t, e);
  const heal = healBleed(t);
  if (heal && e.hp > 0 && (g.melee || !t.guns.some((x) => x.melee))) addDot(e, t.id, heal, TRAINING.bleedHit.secs);
  if (r === 'mystic' && !g.melee) {
    const C = K.mystic.chain;
    let from = e;
    const hit: Enemy[] = [e];
    for (const share of C.shares) {
      const o = near(run, g, from, C.radius, 1, hit)[0];
      if (!o) break;
      hit.push(o);
      strike(run, t, o, raw * share, ap, 'shot');
      if (t.spec === 'adept') afflict2(run, t, o, 'slow');
      line(run, from, o, FX_COLOR.bolt);
      from = o;
    }
  }
  const at = r === 'ambusher' && t.spec === 'deepStrike' ? K.ambusher.executioner.at : r === 'phantom' && t.spec === 'reaper' ? K.phantom.reaper.at : 0;
  if (at && e.hp > 0 && !bigOne(e) && e.hp < e.maxHp * (e.elite ? Math.min(at, K.execute.eliteAt) : at)) {
    hurt(run, t, e, e.hp, 'other');
    // Reaper: an execute readies the next attack at once.
    if (r === 'phantom') g.cd = 0;
  }
}

/** A unit's heal skills as the bleed its hits leave, a second (0 without one). */
export const healBleed = (t: UnitTower): number =>
  skillsOf(t, 'heal').reduce((n, s) => n + (s.effect.n / Math.max(1, s.effect.every)) * TRAINING.bleedHit.dps, 0);

/** Bloodbath: a bleed of its own from this wound, up to `max` from this unit on one enemy (the oldest refreshed). */
function bleed(t: UnitTower, e: Enemy) {
  const B = K.reaver.bloodbath;
  const mine = e.dots.filter((d) => d.by === t.id && d.dps === B.dps);
  if (mine.length < B.max) e.dots.push({ by: t.id, dps: B.dps, left: TRAINING.status.bleed });
  else mine.reduce((a, b) => (a.left <= b.left ? a : b)).left = TRAINING.status.bleed;
}

/** A kill by tower `by` with `over` damage left over: Bloodlust and Overkill. */
export function onKill(run: TrainingRun, by: Tower | undefined, e: Enemy, over: number, how: Harm): void {
  if (!by || !isUnit(by) || roleOfTower(by) !== 'reaver') return;
  const L = K.reaver.bloodlust;
  const k = kit(by);
  k.lust = { stacks: Math.min(L.max, (k.lust?.stacks ?? 0) + 1), left: L.secs };
  if (by.spec === 'frenzy' && over > 0 && how !== 'other') {
    const o = enemiesNear(run, e.x, e.y, K.reaver.overkill.radius).filter((x) => x !== e)
      .sort((a, b) => dist(a.x, a.y, e.x, e.y) - dist(b.x, b.y, e.x, e.y))[0];
    if (o) hurt(run, by, o, over, 'other');
  }
}

/** A unit's kit speed-up now: Bloodlust's stacks. */
export const kitRate = (t: UnitTower): number => (t.kit?.lust && t.kit.lust.left > 0 ? K.reaver.bloodlust.rate * t.kit.lust.stacks : 0);

/** How much longer a unit's holds last from kits: its own Hold fast, and any Bastion near it. */
export function holdMul(run: TrainingRun, t: UnitTower): number {
  let m = roleOfTower(t) === 'bulwark' ? 1 + K.bulwark.holdFast.hold : 1;
  const c = centreOf(t);
  if (unitTowers(run).some((o) => o.spec === 'strongpoint' && dist(c.x, c.y, centreOf(o).x, centreOf(o).y) <= K.fortress.bastion.radius)) m *= 1 + K.fortress.bastion.hold;
  return m;
}

/** A hold by `t` on `e` ends: Backlash knocks the walkers round it back. */
export function onRelease(run: TrainingRun, t: UnitTower, e: Enemy, knock: (o: Enemy, cells: number) => void): void {
  if (t.spec !== 'retribution') return;
  const B = K.bulwark.backlash;
  for (const o of enemiesNear(run, e.x, e.y, B.radius)) if (!o.flies && !bigOne(o) && controlFor(o, 'knock', 1) > 0) knock(o, B.cells);
  pulse(run, e.x, e.y, B.radius, FX_COLOR.hold);
}

/** Auras from kits, added to every tower's boost (skills.auras calls it after its own): Support's Command aura. */
export function kitAuras(run: TrainingRun): void {
  const all = towers(run);
  for (const s of unitTowers(run)) {
    if (roleOfTower(s) !== 'support') continue;
    const a = centreOf(s);
    const C = K.support.command;
    for (const t of all) {
      const c = centreOf(t);
      if (dist(a.x, a.y, c.x, c.y) <= C.radius + s.up * TRAINING.levels.range) t.boost.rate += C.rate;
    }
  }
}

/** The share slower an enemy walks inside a Support's Stasis field (0: none). */
export function stasisOn(run: TrainingRun, e: Enemy): number {
  for (const p of run.pieces) {
    if (p.kind !== 'unit' || p.spec !== 'warBanner') continue;
    const c = centreOf(p);
    if (dist(c.x, c.y, e.x, e.y) <= K.support.stasis.radius + p.up * TRAINING.levels.range) return K.support.stasis.slow;
  }
  return 0;
}

/** A free attack from a kit (Charge, Blink, Impact) on enemy `e` with gun `g`. */
type Fire = (run: TrainingRun, t: Tower, g: TowerGun, extra: boolean, at?: Enemy, free?: boolean) => boolean;

/** Impact's blows: hit on 2+, no AP, one wound each before armour (levels add). */
const IMPACT: TowerGun = {
  name: 'Impact', melee: true, range: 0, attacks: 1, ap: 0, hitMod: 0, blast: 1, deadly: 1, rending: false, reliable: true, bane: false,
  cd: 0, pending: 0, gap: 0, next: 0,
};

/** The timed parts of kits, each step: Charge, Impact, Lie in wait, Blink, Noxious, Overcharge, Bomb run, Miasma,
 *  and the clocks that wear down. `fire` is combat's one attack (passed in so this module needn't import it). */
export function kitTick(run: TrainingRun, dt: number, fire: Fire): void {
  for (const t of unitTowers(run)) {
    const r = roleOfTower(t);
    const k = kit(t);
    const c = centreOf(t);
    if (k.lance) k.lance = Math.max(0, k.lance - dt);
    if (k.lust) { k.lust.left -= dt; if (k.lust.left <= 0) k.lust = undefined; }
    const blade = t.guns.find((g) => g.melee && !g.relic);
    if ((r === 'charger' && blade) || t.extras?.impact) {
      const live = new Set(run.enemies.map((e) => e.id));
      k.seen = (k.seen ?? []).filter((id) => live.has(id));
      const fresh = enemiesNear(run, c.x, c.y, TRAINING.meleeReach).filter((e) => !k.seen!.includes(e.id));
      for (const e of fresh) k.seen.push(e.id);
      if (r === 'charger' && blade) {
        k.charge = Math.max(0, (k.charge ?? 0) - dt);
        const first = [...fresh].sort((a, b) => toGo(run, a) - toGo(run, b))[0];
        if (first && k.charge <= 0) {
          k.charge = K.charger.charge.every;
          fire(run, t, blade, false, first, true);
        }
      }
      if (t.extras?.impact) {
        k.impact = Math.max(0, (k.impact ?? 0) - dt);
        const first = fresh.sort((a, b) => toGo(run, a) - toGo(run, b))[0];
        if (first && k.impact <= 0) {
          k.impact = K.extras.impact.secs;
          for (let i = 0; i < t.extras.impact; i++) fire(run, t, IMPACT, false, first, true);
        }
      }
    }
    if (r === 'ambusher') k.idle = busy(run, t) ? k.idle ?? 0 : (k.idle ?? 0) + dt;
    if (r === 'phantom' && t.spec === 'wraith') {
      k.blink = Math.max(0, (k.blink ?? 0) - dt);
      const g = blade ?? t.guns.find((x) => !x.relic);
      if (g && k.blink <= 0) {
        const far = Math.max(TRAINING.meleeReach, ...t.guns.map((x) => reach(t, x))) * K.phantom.blink.reach;
        const e = enemiesNear(run, c.x, c.y, far).filter((o) => canAim(g, o)).sort((a, b) => toGo(run, a) - toGo(run, b))[0];
        if (e) {
          k.blink = K.phantom.blink.secs;
          fire(run, t, g, false, e, true);
          pulse(run, e.x, e.y, 0.8, FX_COLOR.field);
        }
      }
    }
    if (r === 'bulwark' && t.spec === 'shieldWall') {
      const N = K.bulwark.noxious;
      for (const e of enemiesNear(run, c.x, c.y, N.radius + t.up * TRAINING.levels.range)) {
        if (e.flies || e.final) continue;
        hurt(run, t, e, e.maxHp * (isBoss(e) ? N.boss : N.share) * dt, 'other');
      }
    }
    if (r === 'support' && t.spec === 'fieldSurgeon') {
      const O = K.support.overcharge;
      k.over = Math.max(0, (k.over ?? 0) - dt);
      if (k.over <= 0 && busy(run, t)) {
        const near = towers(run).filter((o) => dist(c.x, c.y, centreOf(o).x, centreOf(o).y) <= O.radius);
        const top = near.reduce<Tower | undefined>((b, o) => ((o.waveDealt ?? 0) > (b?.waveDealt ?? -1) ? o : b), undefined);
        if (top) {
          k.over = O.secs;
          top.rush = { mul: Math.max(O.rate, top.rush && top.rush.left > 0 ? top.rush.mul : 0), left: O.for };
          const b = centreOf(top);
          run.fx.push({ x1: c.x, y1: c.y, x2: b.x, y2: b.y, t: FX_TIME.heal, color: FX_COLOR.shield, kind: 'heal' });
        }
      }
    }
    if (r === 'flyer' && t.spec === 'bombRun') {
      const B = K.flyer.bomb;
      k.bomb = Math.max(0, (k.bomb ?? 0) - dt);
      const g = t.guns.filter((x) => !x.melee && !x.relic).sort((a, b) => b.attacks * Math.max(1, b.deadly) - a.attacks * Math.max(1, a.deadly))[0];
      if (g && k.bomb <= 0) {
        const r2 = reach(t, g);
        const walkers = enemiesNear(run, c.x, c.y, r2).filter((e) => !e.flies);
        const at = walkers.map((e) => ({ e, n: walkers.filter((o) => dist(o.x, o.y, e.x, e.y) <= B.radius).length })).sort((a, b) => b.n - a.n)[0]?.e;
        if (at) {
          k.bomb = B.secs;
          const hit = Math.max(1, g.deadly) + levelDmg(t, g);
          const p = hitChance(t.quality, t.hitShoot + t.boost.hit);
          for (const o of enemiesNear(run, at.x, at.y, B.radius).filter((x) => !x.flies).slice(0, B.max)) {
            for (let i = 0; i < B.hits; i++) if (rand(run) < p) strike(run, t, o, Math.max(0.5, hit - enemyDef(o).armor) * dmgMul(t), g.ap, 'shot');
          }
          pulse(run, at.x, at.y, B.radius, FX_COLOR.blast);
        }
      }
    }
    if (r === 'mystic' && t.spec === 'massSpell') {
      const M = K.mystic.miasma;
      const rad = M.radius + t.up * TRAINING.levels.range;
      for (const e of enemiesNear(run, c.x, c.y, rad)) hurt(run, t, e, (M.dps + M.perUp * t.up) * dmgMul(t) * dt, 'other');
    }
  }
}
