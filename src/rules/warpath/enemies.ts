import { hitChance, rand, saveChance } from '../training/rng';
import { BOSS_TRICKS, DOCTRINES, HERO_POWERS, SPECS, STRATAGEMS, WARPATH } from './data';
import { inCover, keep, NEAR, terrainAt, unblock, type Grid } from './field';
import { hurtEnemy, onField } from './combat';
import { enemyMul, guardianMul, minutes, mods, ordered, softDeadly, woundsPer } from './mods';
import { bossName, clock } from './loot';
import type { LordTrick } from '../training/types';
import type { Blow, Body, Enemy, EnemyKind, Missile, Squad, WarpathRun } from './types';
import { has, TREE_FX } from './meta';
import { layStatus, shove } from './control';
import { wearControl } from '../archetype/control';
import { boon, dodgeOf, plateOf, roleOf, shrug } from './traits';

// The horde: packs come in from a ring past the screen edge, tougher every 5 minutes; a share stop at range and shoot
// (telegraphed); a captain every 3 minutes, an Echo Lord every 15 with its trick. Each goes for the nearest body, the hero
// or a squad on the ground: a squad hit rolls its own saves and loses models (they come back in time), the hero loses HP.

const W = WARPATH;
const E = W.enemy;
const B = W.bosses;
const F = W.foes;
const R = W.roles;

/** Tier weights now: the mix steps one tier tougher every shiftEvery seconds. */
function tierWeights(run: WarpathRun): number[] {
  const s = Math.floor(run.t / W.spawn.shiftEvery);
  return [Math.max(0.15, 1 - 0.28 * s), Math.min(1, 0.15 + 0.3 * s), s < 1 ? 0 : Math.min(1, 0.04 + 0.18 * (s - 1))];
}

/** A kind to field: a tier by weight, then a datasheet of that tier (heroes only as bosses). */
function pickKind(run: WarpathRun): number {
  const w = tierWeights(run);
  const pool = run.enemyKinds.map((k, i) => ({ k, i })).filter((x) => !x.k.hero);
  const list = pool.length ? pool : run.enemyKinds.map((k, i) => ({ k, i }));
  // Weight per tier, shared among that tier's datasheets, so a book full of big kinds is not all big kinds.
  const count = [0, 0, 0];
  for (const x of list) count[x.k.tier]++;
  const each = (t: number) => w[t] / Math.max(1, count[t]);
  const total = list.reduce((n, x) => n + each(x.k.tier), 0);
  if (total <= 0) return list[0].i;
  let r = rand(run) * total;
  for (const x of list) if ((r -= each(x.k.tier)) < 0) return x.i;
  return list[list.length - 1].i;
}

/** The share of the swarm that comes as elites now (none before elite.from). */
export const eliteShare = (run: WarpathRun) =>
  run.t < W.elite.from ? 0 : Math.min(W.elite.max, W.elite.share + W.elite.perMin * (run.t - W.elite.from) / 60);

/** A body with every field it may ever hold laid out in one order, the unused ones undefined. The swarm's inner loops run
 *  several times faster over a thousand bodies of one shape, so nothing on a body is ever deleted, only set undefined
 *  (a save drops those, and a run read back passes through here again). */
export const shaped = (e: Enemy): Enemy => ({
  id: e.id, kind: e.kind, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, cd: e.cd, aim: e.aim, tx: e.tx, ty: e.ty, status: e.status,
  size: e.size, armour: e.armour, by: e.by, shoots: e.shoots, boss: e.boss, elite: e.elite, lord: e.lord, hitT: e.hitT,
  guard: e.guard, champ: e.champ, emerge: e.emerge, dash: e.dash, lungeCd: e.lungeCd, ctl: e.ctl, immune: e.immune,
});

/** A body of `kind` at (x, y): an elite has more wounds and a bigger body. */
export function spawnEnemy(run: WarpathRun, kind: number, x: number, y: number, boss?: Enemy['boss'], elite = false): Enemy {
  const k = run.enemyKinds[kind];
  const mul = enemyMul(run);
  const hp = k.hp * mul.hp * (elite ? W.elite.hp : 1);
  const e = shaped({
    id: run.nextId++, kind, x, y, hp, maxHp: hp, cd: E.meleeEvery * rand(run), aim: 0, tx: 0, ty: 0, status: {},
    size: k.size * (elite ? W.elite.size : 1), armour: 0, by: -1, shoots: !!k.gun && !boss && rand(run) < (k.share ?? E.shooterShare),
    boss, elite: elite || undefined,
  });
  run.enemies.push(e);
  return e;
}

/** Enemies owed this second: a start rate plus more each minute (Hard: faster). */
export const spawnRate = (run: WarpathRun) => (W.spawn.perSec + W.spawn.perMin * minutes(run)) * (run.mode === 'hard' ? W.hard.spawn : 1);

/** Packs come in from the ring around the hero, a little ahead of where it's heading half the time. */
export function spawnStep(run: WarpathRun, dt: number): void {
  if (!run.enemyKinds.length) return;
  run.owed += spawnRate(run) * dt;
  let live = 0;
  for (const e of run.enemies) if (e.hp > 0) live++;
  while (run.owed >= 1 && live < W.spawn.maxField) {
    const kind = pickKind(run);
    const k = run.enemyKinds[kind];
    const n = Math.max(1, Math.min(k.pack, Math.ceil(run.owed), 8));
    const a = rand(run) < 0.5 ? run.face + (rand(run) - 0.5) * 1.6 : rand(run) * Math.PI * 2;
    // Ambush packs climb out of the ground close by, after a warning.
    const ambush = !!k.ways?.ambush && run.t >= F.ambushFrom && rand(run) < F.ambushShare;
    const ring = ambush ? F.ambushNear + rand(run) * (F.ambushFar - F.ambushNear) : W.spawn.ring;
    const cx = run.hx + Math.cos(a) * ring;
    const cy = run.hy + Math.sin(a) * ring;
    for (let i = 0; i < n; i++) {
      const p = { x: cx + (rand(run) - 0.5) * 4, y: cy + (rand(run) - 0.5) * 4 };
      unblock(run.seed, p, k.size / 2);
      // Bodies owed while the field was full come in folded into elites (each worth `elite.hp` bodies of wounds).
      let elite = rand(run) < eliteShare(run);
      if (!elite && (run.surplus ?? 0) >= W.elite.hp - 1) {
        elite = true;
        run.surplus! -= W.elite.hp - 1;
      }
      const e = spawnEnemy(run, kind, p.x, p.y, undefined, elite);
      if (ambush) e.emerge = F.emerge;
    }
    run.owed -= n;
    live += n;
  }
  // The field is full: what's owed builds up as surplus, to come in as elites once there's room.
  if (live >= W.spawn.maxField && run.owed > 1) {
    run.surplus = Math.min(W.spawn.maxField, (run.surplus ?? 0) + run.owed - 1);
    run.owed = 1;
  }
  if (run.owed > 20) run.owed = 20;
}

/** The boss's datasheet: a hero if the book has one, else its dearest. */
function bossKind(run: WarpathRun): number {
  let best = 0;
  run.enemyKinds.forEach((k, i) => {
    const b = run.enemyKinds[best];
    if ((k.hero ? 1e6 : 0) + k.points * k.hp > (b.hero ? 1e6 : 0) + b.points * b.hp) best = i;
  });
  return best;
}

/** A kind to field (by the clock's tier weights). */
export { pickKind };

/** Bosses on the clock: a captain every captainEvery seconds; every lordEvery, an Echo Lord instead. */
export function bossStep(run: WarpathRun): void {
  // Each run deals its bosses' tricks in its own order, so the run ahead can be planned round.
  if (!run.bossDeck) {
    const d: LordTrick[] = [...BOSS_TRICKS.deck];
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(rand(run) * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    run.bossDeck = d;
  }
  const next = (run.bossesDone + 1) * W.bosses.captainEvery;
  if (run.t < next || !run.enemyKinds.length) return;
  const dealt = run.bossDeck[run.bossesDone % run.bossDeck.length];
  run.bossesDone += 1;
  const lord = next % W.bosses.lordEvery === 0;
  const a = run.face + (rand(run) - 0.5);
  const e = spawnEnemy(run, bossKind(run), run.hx + Math.cos(a) * W.spawn.ring * 0.8, run.hy + Math.sin(a) * W.spawn.ring * 0.8, lord ? 'lord' : 'captain');
  const hp = (lord ? B.lordHp : B.captainHp) * (1 + B.hpPerMin * (minutes(run) - 5)) * enemyMul(run).hp;
  e.hp = e.maxHp = hp;
  e.size = lord ? B.lordSize : B.size;
  e.armour = lord ? 1 : 0;
  const i = lord ? Math.floor(run.t / W.bosses.lordEvery) - 1 : -1;
  const trick = run.lords[i]?.trick ?? dealt;
  e.lord = { i, trick, cd: 4, ward: 0 };
  if (trick === 'armour') e.armour += 1;
  const name = bossName(run, e);
  run.log.push(`${clock(run.t)} ${name} takes the field.`);
  run.banner = { text: `${name}: ${BOSS_TRICKS.text[trick]}`, t: 4, tone: 'warn' };
}

/** The hero's Defense (a scarred save counts). */
const heroDef = (run: WarpathRun) => run.squads[0].defense;

/** How far a squad's models stand from its anchor (as drawn), so how big a body it is to hit. */
export const bodyOf = (s: Squad) =>
  s.kind === 'fort' ? 1.6 : s.kind === 'heavy' || s.kind === 'artillery' ? 1.2 + s.size * 0.5 : 0.9 + Math.sqrt(s.size) * 0.75;

/** Squads the swarm can hit: on the field and on the ground (not aircraft). */
const groundSquads = (run: WarpathRun) => run.squads.filter((s, i) => i > 0 && s.kind !== 'air' && !s.rush && !s.safe && onField(s));

/** One strike's wounds onto a squad: a fortification loses HP; anything else loses at most one model, however big the
 *  strike (Hold the Line shrugs some off). */
export function hurtSquad(run: WarpathRun, s: Squad, wounds: number): void {
  if (wounds <= 0 || !onField(s) || s.rush || s.safe) return;
  if (s.fort) {
    s.fort.hp -= wounds * E.dmgPerWound;
    if (s.fort.hp <= 0) {
      s.fort.hp = 0;
      s.fort.down = W.fort.respawn + W.fort.perPts * s.points;
      run.fx.push({ kind: 'boom', x: s.x, y: s.y, n: 3, t: 0.6 });
      run.log.push(`${clock(run.t)} ${s.name} destroyed; back in ${Math.round(s.fort.down)}s.`);
    }
    return;
  }
  s.wounds += wounds * mods(run).losses;
  if (s.wounds < woundsPer(s) || s.alive <= 0) return;
  s.wounds = 0;
  s.alive -= 1;
  if (run.fx.length < 700) run.fx.push({ kind: 'dmg', x: s.x, y: s.y - bodyOf(s), n: 1, t: 0.8, hurt: true });
  if (run.doctrines.martyrdom && (run.martyrs?.length ?? 0) < 12) (run.martyrs ??= []).push({ x: s.x, y: s.y });
  if (s.alive > 0) return;
  s.wounds = 0;
  for (const e of s.skills) {
    // Self-Destruct and the like: what's near it pays.
    if (e.kind === 'deathBlast') {
      const r = e.radius * 3 + 1;
      run.fx.push({ kind: 'boom', x: s.x, y: s.y, n: r, t: 0.5 });
      let n = 0;
      for (const q of run.enemies) {
        if (q.hp <= 0 || q.emerge || (q.x - s.x) ** 2 + (q.y - s.y) ** 2 > r * r) continue;
        hurtEnemy(run, run.squads.indexOf(s), q, e.dmg);
        if (++n >= 8) break;
      }
    }
    // Revive: back up with half its models, this many times a run.
    if (e.kind === 'revive' && (s.raised ?? 0) < e.n) {
      s.raised = (s.raised ?? 0) + 1;
      s.alive = Math.max(1, Math.ceil(s.size / 2));
      run.fx.push({ kind: 'heal', x: s.x, y: s.y - 2, n: s.alive, t: 0.8 });
      run.log.push(`${clock(run.t)} ${s.name} rises again.`);
      return;
    }
  }
  s.regen = W.losses.regroup * mods(run).modelRegen;
  run.log.push(`${clock(run.t)} ${s.name} is cut down; it regroups.`);
}

/** Shockwave: a heavy blow throws back and stuns what's round the hero, on a cooldown. */
function shockwave(run: WarpathRun): void {
  const c = (run.tree ??= {});
  if ((c.wave ?? 0) > run.t) return;
  c.wave = run.t + TREE_FX.waveEvery;
  shove(run, run.hx, run.hy, TREE_FX.waveReach, TREE_FX.wavePush, (e) => { layStatus(e, 'stun', TREE_FX.waveStun); });
  run.fx.push({ kind: 'land', x: run.hx, y: run.hy, n: TREE_FX.waveReach, t: 0.6 });
}

/** Damage onto the hero: Hold the Line, a shield, then HP. */
export function hurtHero(run: WarpathRun, dmg: number): void {
  if (dmg <= 0 || run.hp <= 0) return;
  const m = mods(run);
  // No one blow (a lord's swing, a big blast) takes more than a share of the hero's HP: it can be dodged, not one-shot.
  const wall = run.squads.some((s) => s.spec === 'shieldWall' && onField(s) && (s.x - run.hx) ** 2 + (s.y - run.hy) ** 2 < SPECS.shieldWall.reach ** 2);
  const guard = (ordered(run, 'brace') ? HERO_POWERS.brace.cut : 1) * (wall ? SPECS.shieldWall.cut : 1);
  dmg = Math.min(dmg * m.heroDmg * guard, run.maxHp * (has(run, 'unbreakable') ? TREE_FX.unbreakable : E.heroBlowCap));
  run.iframes = W.hero.iframes;
  run.struck = true;
  if (has(run, 'shockwave') && dmg >= run.maxHp * TREE_FX.waveAt) shockwave(run);
  if (run.shield && run.shield > 0) {
    const soak = Math.min(run.shield, dmg);
    run.shield -= soak;
    dmg -= soak;
  }
  run.hp -= dmg;
  if (run.fx.length < 700 && dmg > 0) run.fx.push({ kind: 'dmg', x: run.hx, y: run.hy - 1.5, n: dmg, t: 0.8, hurt: true, hero: true });
}

/** Wounds from attacks: OPR to-hit and saves against `def` (+`mod`: cover), then what the body shrugs off; Deadly per
 *  wound, up to `cap` (it doesn't carry over). */
function rollWounds(run: WarpathRun, def: number, mod: number, attacks: number, quality: number, ap: number, deadly: number, cap: number, hitMul = 1, blow?: Blow, body?: Body, o?: { dodge?: number; regen?: boolean; x: number; y: number }): number {
  let w = 0;
  const whole = Math.floor(attacks) + (rand(run) < attacks % 1 ? 1 : 0);
  const p = hitChance(quality, -(o?.dodge ?? 0)) * hitMul;
  const save = saveChance(def, Math.max(0, ap - plateOf(body, !!blow?.far)), mod);
  const shred = blow?.shred ?? 0;
  let warded = false;
  for (let i = 0; i < whole; i++) {
    if (rand(run) >= p) continue;
    const u = rand(run);
    if (u < save) continue;
    if ((body || o?.regen) && shrug(run, body, blow?.noRegen, blow?.spell, o?.regen ?? body?.regen)) { warded = true; continue; }
    w += Math.min(deadly + (u >= 1 - shred / 6 ? 1 : 0), cap);
  }
  if (warded && o && run.fx.length < 700) run.fx.push({ kind: 'ward', x: o.x, y: o.y, t: 0.3 });
  return w;
}

/** Cover's Defense bonus for a body standing at (x, y). */
const coverMod = (run: WarpathRun, x: number, y: number) => (inCover(run.seed, x, y) ? W.follow.coverDef : 0);

/** Attacks on the hero: wounds as HP (`mul`: the clock's damage growth, an elite's blows). */
function rollOnHero(run: WarpathRun, attacks: number, quality: number, ap: number, deadly: number, mul: number, blow?: Blow): number {
  const h = run.squads[0];
  const melee = !blow?.ranged;
  const dodge = dodgeOf(h.body, melee, !!blow?.far) + (boon(h, 'evade') ? 1 : 0);
  const mod = (blow?.noCover ? 0 : coverMod(run, run.hx, run.hy)) + (h.saveAura ?? 0) + (boon(h, 'def') ? 1 : 0);
  return rollWounds(run, heroDef(run), mod, attacks, quality, ap, deadly, E.heroDeadlyCap, 1, blow, h.body, { dodge, regen: !!h.body?.regen || boon(h, 'regen'), x: run.hx, y: run.hy }) * mul * E.dmgPerWound;
}

/** Attacks on a squad: wounds on its models (a fortification takes them as HP). The clock's damage growth and an
 *  elite's blows (`mul`) come as more attacks, not bigger ones: a hit still does its weapon's wounds (1, or Deadly), so
 *  models with more wounds than that always survive a single hit. Nothing touches a body mid-charge. */
export function strikeSquad(run: WarpathRun, s: Squad, attacks: number, quality: number, ap: number, deadly: number, mul: number, blow?: Blow): void {
  if (s.rush || s.safe) return;
  // In cover: +1 Defense, and hits land only rarely.
  const cover = !s.fort && !blow?.noCover && inCover(run.seed, s.x, s.y);
  const dodge = dodgeOf(s.body, !blow?.ranged, !!blow?.far) + (s.body?.entrench && blow?.far && (s.held ?? 0) >= R.holdAfter ? 2 : 0) + (boon(s, 'evade') ? 1 : 0);
  const mod = (cover ? W.follow.coverDef : 0) + (s.saveAura ?? 0) + (boon(s, 'def') ? 1 : 0);
  const w = rollWounds(run, s.defense, mod, attacks * mul * W.losses.squadDmg, quality, ap, deadly, s.fort ? deadly : woundsPer(s), cover ? W.follow.coverHit : 1, blow, s.body, { dodge, regen: !!s.body?.regen || boon(s, 'regen'), x: s.x, y: s.y });
  if (w > 0) hurtSquad(run, s, w);
}

/** A missile lands on the hero (unless it's untouchable). */
function land(run: WarpathRun, m: Missile): void {
  if (run.iframes > 0) return;
  const dmg = rollOnHero(run, m.attacks, m.quality, m.ap, m.dmg, enemyMul(run).dmg * (m.mul ?? 1), m.blow ?? { ranged: true, noCover: m.blast });
  if (dmg > 0) hurtHero(run, dmg);
}

/** A missile lands on a squad. */
const landOn = (run: WarpathRun, s: Squad, m: Missile) => strikeSquad(run, s, m.attacks, m.quality, m.ap, m.dmg, enemyMul(run).dmg * (m.mul ?? 1), m.blow ?? { ranged: true, noCover: m.blast });

/** Shots fly and blasts tick down. */
export function missileStep(run: WarpathRun, dt: number): void {
  const ground = groundSquads(run);
  for (const m of run.missiles) {
    m.life -= dt;
    if (m.blast) {
      if (m.life <= 0) {
        const r = m.radius ?? E.blastRadius;
        run.fx.push({ kind: 'boom', x: m.x, y: m.y, n: r, t: 0.4 });
        if ((run.hx - m.x) ** 2 + (run.hy - m.y) ** 2 < r ** 2) land(run, m);
        for (const s of ground) if ((s.x - m.x) ** 2 + (s.y - m.y) ** 2 < (r + bodyOf(s) * 0.5) ** 2) landOn(run, s, m);
      }
      continue;
    }
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    // A shot stops in the first body it reaches: the hero or a squad.
    if ((run.hx - m.x) ** 2 + (run.hy - m.y) ** 2 < E.shotRadius ** 2) {
      land(run, m);
      m.life = -1;
      continue;
    }
    const s = ground.find((q) => (q.x - m.x) ** 2 + (q.y - m.y) ** 2 < (bodyOf(q) * 0.8 + E.shotRadius) ** 2);
    if (s) {
      landOn(run, s, m);
      m.life = -1;
    }
  }
  run.missiles = keep(run.missiles, (m) => m.life > 0);
}

/** Loose a shot or blast marker at (tx, ty). */
function loose(run: WarpathRun, e: Enemy, k: EnemyKind): void {
  const g = k.gun!;
  const soft = guardianMul(run, e);
  const dmg = softDeadly(g.deadly, soft);
  const d = Math.hypot(e.tx - e.x, e.ty - e.y) || 1;
  const blow: Blow = { ...g.blow, ranged: true, far: d > W.rules.far };
  if (g.blast) {
    run.missiles.push({ x: e.tx, y: e.ty, vx: 0, vy: 0, life: E.blastFuse, blast: true, ...(g.radius ? { radius: g.radius } : {}), quality: k.quality, ap: g.ap, dmg, attacks: g.attacks * 1.5 * soft, blow: { ...blow, noCover: true } });
    return;
  }
  run.missiles.push({ x: e.x, y: e.y, vx: ((e.tx - e.x) / d) * E.shotSpeed, vy: ((e.ty - e.y) / d) * E.shotSpeed, life: (g.reach * 1.3) / E.shotSpeed, blast: false, quality: k.quality, ap: g.ap, dmg, attacks: g.attacks * soft, blow });
}

/** A blast marker from a body, at (x, y). */
function marker(run: WarpathRun, x: number, y: number, fuse: number, radius: number, m: Partial<Missile> & Pick<Missile, 'quality' | 'ap' | 'dmg' | 'attacks'>): void {
  if (run.missiles.length >= 300) return;
  run.missiles.push({ x, y, vx: 0, vy: 0, life: fuse, fuse, blast: true, radius, ...m });
}

/** Statuses and the control meter wear off; bleed hurts. Returns whether it can act this step. */
function statusStep(e: Enemy, dt: number, hurt: (e: Enemy, n: number) => void): boolean {
  wearControl(e, dt);
  const s = e.status;
  for (const k in s) {
    const key = k as keyof typeof s;
    const left = s[key];
    if (left !== undefined) s[key] = left - dt > 0 ? left - dt : undefined;
  }
  if (s.bleed) hurt(e, 1 * dt);
  return !s.stun;
}

/** A lord's trick, on its own clock. */
function trickStep(run: WarpathRun, e: Enemy, dt: number): void {
  const L = e.lord;
  if (!L?.trick) return;
  // A captain plays the same trick as a lord, slower, and with blows that grow with the clock like its own.
  const captain = e.boss === 'captain';
  const pace = captain ? BOSS_TRICKS.captainPace : 1;
  const soft = guardianMul(run, e);
  L.cd -= dt;
  if (L.trick === 'regen') e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.006 * dt);
  if (L.cd > 0) return;
  const d = Math.hypot(run.hx - e.x, run.hy - e.y);
  switch (L.trick) {
    case 'teleport':
      if (d > 14) {
        const a = rand(run) * Math.PI * 2;
        e.x = run.hx + Math.cos(a) * 9;
        e.y = run.hy + Math.sin(a) * 9;
        run.fx.push({ kind: 'spell', x: e.x, y: e.y, n: 3, t: 0.5 });
      }
      L.cd = 8 * pace;
      break;
    case 'shield':
      L.ward = e.maxHp * 0.12;
      L.cd = 12 * pace;
      break;
    case 'summon':
      for (let i = 0; i < (captain ? 4 : 6); i++) spawnEnemy(run, pickKind(run), e.x + (rand(run) - 0.5) * 6, e.y + (rand(run) - 0.5) * 6);
      L.cd = 10 * pace;
      break;
    case 'burst':
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        run.missiles.push({ x: e.x, y: e.y, vx: Math.cos(a) * E.shotSpeed * 0.6, vy: Math.sin(a) * E.shotSpeed * 0.6, life: 2, blast: false, quality: 4, ap: 1, dmg: 1, attacks: 2 * soft });
      }
      L.cd = 6 * pace;
      break;
    case 'storm':
      for (let i = 0; i < 3; i++) run.missiles.push({ x: run.hx + (rand(run) - 0.5) * 8, y: run.hy + (rand(run) - 0.5) * 8, vx: 0, vy: 0, life: E.blastFuse, blast: true, quality: 4, ap: 1, dmg: 1, attacks: 3 * soft });
      L.cd = 5 * pace;
      break;
    default:
      L.cd = 999;
  }
}

/** Does a lord's Fear slow the hero (within 10")? */
export const feared = (run: WarpathRun) =>
  run.enemies.some((e) => e.hp > 0 && e.lord?.trick === 'fear' && (e.x - run.hx) ** 2 + (e.y - run.hy) ** 2 < 100);

/** A body's lunge under way: a wind-up, then a straight dash; what it touches takes its Impact. */
function dashStep(run: WarpathRun, e: Enemy, k: EnemyKind, ground: Squad[], dt: number): void {
  const D = e.dash!;
  D.t -= dt;
  if (!D.go) {
    if (D.t <= 0) { D.go = true; D.t = F.lungeTime; }
    return;
  }
  const d = Math.hypot(D.x - e.x, D.y - e.y) || 1;
  const stepLen = k.speed * F.lungeMul * dt;
  e.x += ((D.x - e.x) / d) * Math.min(d, stepLen);
  e.y += ((D.y - e.y) / d) * Math.min(d, stepLen);
  const done = () => { e.dash = undefined; e.lungeCd = F.lungeEvery; };
  const hits = k.melee.attacks + (k.ways?.lunge?.hits ?? 0);
  const ap = Math.max(k.melee.ap, k.ways?.lunge?.ap ?? 0);
  if ((run.hx - e.x) ** 2 + (run.hy - e.y) ** 2 < (e.size / 2 + 0.6) ** 2) {
    if (run.iframes <= 0) {
      const dmg = rollOnHero(run, hits, k.quality, ap, k.melee.deadly, enemyMul(run).dmg * (e.elite ? W.elite.dmg : 1), k.melee.blow);
      if (dmg > 0) hurtHero(run, dmg);
    }
    return done();
  }
  for (const s of ground) {
    if ((s.x - e.x) ** 2 + (s.y - e.y) ** 2 >= (e.size / 2 + bodyOf(s)) ** 2) continue;
    strikeSquad(run, s, hits, k.quality, ap, k.melee.deadly, enemyMul(run).dmg * (e.elite ? W.elite.dmg : 1), k.melee.blow);
    return done();
  }
  if (D.t <= 0 || d <= stepLen) done();
}

/** A caster's blast on its mark, a mender's touch on those round it. */
function supportStep(run: WarpathRun, grid: Grid, e: Enemy, k: EnemyKind, tx: number, ty: number): void {
  const w = k.ways!;
  if (w.caster) marker(run, tx, ty, E.blastFuse, F.castRadius, { quality: k.quality, ap: 1, dmg: 1, attacks: F.castHits * w.caster, blow: { ranged: true, far: true, noCover: true, spell: true } });
  if (w.mend) {
    let n = 0;
    grid.near(e.x, e.y, F.mendReach, (o) => {
      if (o.hp >= o.maxHp) return;
      o.hp = Math.min(o.maxHp, o.hp + o.maxHp * F.mendShare);
      if (run.fx.length < 700) run.fx.push({ kind: 'heal', x: o.x, y: o.y - 1, n: 0, t: 0.3, hurt: true });
      return ++n >= F.mendMax;
    });
  }
}

/** Every enemy: statuses, its lord trick, moving in (round blocking terrain, slowed by difficult, hurt by dangerous),
 *  crowding apart, then a blow on the hero or a landed fortification, or a telegraphed shot from range. What its rules
 *  add: lunges, flight, casting from afar, fuses, slams with a marker at its feet. */
export function enemyStep(run: WarpathRun, grid: Grid, dt: number, hurt: (e: Enemy, n: number) => void): void {
  const mul = enemyMul(run);
  const fear = mods(run).fear;
  const fearR2 = (DOCTRINES.fearTactics.radius * (run.stratagems?.reignOfTerror ? STRATAGEMS.reignOfTerror.reach : 1)) ** 2;
  const ground = groundSquads(run);
  // The squads a body can walk up to, read once: none of them moves while the swarm does. (What's on the ground can't get
  // at a flyer overhead, though shots still can.) `draw`: how much nearer than it is a squad counts.
  const marks = ground.filter((s) => roleOf(s) !== 'flyer').map((s) => ({
    s, x: s.x, y: s.y, r: bodyOf(s), draw: roleOf(s) === 'bulwark' ? R.taunt : s.spec === 'strongpoint' ? SPECS.strongpoint.taunt : 0,
  }));
  const aggro = W.losses.aggro;
  const hero = run.squads[0];
  const { hx, hy, enemyKinds: kinds } = run;
  for (const e of run.enemies) {
    if (e.hp <= 0) continue;
    if (e.emerge) {
      e.emerge -= dt;
      if (e.emerge <= 0) e.emerge = undefined;
      continue;
    }
    const k = kinds[e.kind];
    const ways = k.ways;
    if (!statusStep(e, dt, hurt) || e.hp <= 0) continue;
    if (e.lord) trickStep(run, e, dt);
    // A champion holds its site until the hero comes close.
    if (e.guard !== undefined) {
      if ((hx - e.x) ** 2 + (hy - e.y) ** 2 > W.sites.wake ** 2) continue;
      e.guard = undefined;
    }
    if (e.dash) { dashStep(run, e, k, ground, dt); continue; }
    if (e.lungeCd) e.lungeCd = Math.max(0, e.lungeCd - dt);
    // Its mark: the nearest body. A squad (its edge) closer than the hero and within `aggro`, else the hero. A Bulwark
    // counts as nearer than it is; fliers go straight for the hero.
    let tx = hx;
    let ty = hy;
    let mark: Squad | undefined;
    const dh2 = (hx - e.x) ** 2 + (hy - e.y) ** 2;
    let d = Math.sqrt(dh2);
    let body = 0.4;
    let score = d - body;
    if (!ways?.flies) for (const q of marks) {
      const dx = q.x - e.x;
      const dy = q.y - e.y;
      // Too far to be the pick: leave it before the exact distance.
      const most = q.r + Math.min(aggro, score + q.draw);
      if (most <= 0 || dx * dx + dy * dy > most * most * NEAR) continue;
      const ds = Math.hypot(dx, dy);
      const near = ds - q.r - q.draw;
      if (near < score && ds - q.r < aggro) { score = near; d = ds; body = q.r; tx = q.x; ty = q.y; mark = q.s; }
    }
    const reach = e.size / 2 + body + E.touch * 0.5;
    // Casters and menders hang back and work from there.
    if ((ways?.caster || ways?.mend) && !e.boss && d > reach && d < F.hang) {
      e.cd -= dt;
      if (e.cd <= 0) {
        e.cd = F.supportEvery * (0.8 + rand(run) * 0.4);
        supportStep(run, grid, e, k, tx, ty);
      }
      continue;
    }
    // Lungers: a wind-up the hero can see, then a dash at the mark and past it.
    if (ways?.lunge && !e.boss && !e.lungeCd && d > reach + 1 && d < F.lungeFar) {
      e.dash = { t: F.lungeWind, x: tx + ((tx - e.x) / d) * 2, y: ty + ((ty - e.y) / d) * 2 };
      continue;
    }
    // Shooters stop at range and wind up, and back off anyone who gets close. Shadowborn bodies have to be nearer.
    const hidden = (mark ? mark.body?.shadow : hero.body?.shadow) ?? 0;
    if (e.shoots && k.gun && d < Math.max(2, k.gun.reach * 0.85 - hidden) && d > reach) {
      if (d < k.gun.reach * F.kite && !e.status.slow) {
        e.x -= ((tx - e.x) / d) * k.speed * 0.6 * dt;
        e.y -= ((ty - e.y) / d) * k.speed * 0.6 * dt;
        unblock(run.seed, e, e.size / 2);
      }
      if (e.aim > 0) {
        e.aim -= dt;
        if (e.aim <= 0) { loose(run, e, k); e.cd = 3 + rand(run) * 2; }
      } else {
        e.cd -= dt;
        if (e.cd <= 0) { e.aim = E.windUp; e.tx = tx; e.ty = ty; }
      }
      continue;
    }
    e.aim = 0;
    if (d > reach) {
      let v = k.speed * (e.boss ? 0.85 * (d > B.far ? B.closing : 1) : 1);
      if (e.status.slow) v *= 0.5;
      if (e.status.daze) v *= 0.75;
      if (fear && dh2 < fearR2) v *= 1 - fear;
      const t = ways?.flies ? undefined : terrainAt(run.seed, e.x, e.y);
      if (t?.kind === 'difficult' && !k.body?.strider) v *= 0.6;
      else if (t?.kind === 'dangerous' && rand(run) < dt * 0.5) hurt(e, 1);
      const step = Math.min(d - reach * 0.9, v * dt);
      e.x += ((tx - e.x) / d) * step;
      e.y += ((ty - e.y) / d) * step;
      if (!ways?.flies) unblock(run.seed, e, e.size / 2);
    }
    // Crowding: push apart from close neighbours (a few, to keep it cheap). Bosses shoulder through.
    if (!e.boss) grid.jostle(e, 6);
    if (d > reach + 0.4) continue;
    // A fuse goes off on touching something.
    if (ways?.fuse && !e.boss) { hurt(e, e.hp); continue; }
    e.cd -= dt;
    if (e.cd > 0) continue;
    e.cd = E.meleeEvery * (e.boss ? B.every : 1) * (e.status.daze ? 1.4 : 1);
    const soft = guardianMul(run, e);
    const attacks = k.melee.attacks * (e.boss === 'lord' ? B.lordBlows : e.boss ? B.blows : 1) * soft;
    const deadly = softDeadly(k.melee.deadly, soft);
    const elite = e.elite ? W.elite.dmg : 1;
    // Big bodies and bosses bring it down on a marker at their feet: step out of it.
    if (e.boss || ways?.slam) {
      marker(run, e.x, e.y, F.slamFuse, e.size / 2 + F.slamReach, { quality: k.quality, ap: k.melee.ap, dmg: deadly, attacks, mul: elite, blow: { ...k.melee.blow, noCover: true } });
      continue;
    }
    if (mark) {
      strikeSquad(run, mark, attacks, k.quality, k.melee.ap, deadly, mul.dmg * elite, k.melee.blow);
      if (ways?.fear) mark.shaken = R.shaken;
      // What strikes these bodies pays for it.
      if (mark.traits?.counter) hurt(e, R.counter * mark.alive);
      for (const q of mark.skills) if (q.kind === 'thorns' && rand(run) < q.chance) hurt(e, q.n);
      continue;
    }
    if (run.iframes > 0) continue;
    const dmg = rollOnHero(run, attacks, k.quality, k.melee.ap, deadly, mul.dmg * elite, k.melee.blow);
    if (dmg > 0) {
      hurtHero(run, dmg);
      // Thorns: what wounds the hero in melee pays for it.
      if (has(run, 'thorns')) hurt(e, e.maxHp * (e.boss ? TREE_FX.thornsBoss : TREE_FX.thorns));
      for (const q of hero.skills) if (q.kind === 'thorns' && rand(run) < q.chance) hurt(e, q.n);
    }
  }
}
