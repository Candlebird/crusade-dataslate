import { DOCTRINES, HERO_POWERS, WARPATH, type DoctrineId, type PowerId } from './data';
import { has, HONOURS, honoursOf, metaLv, TREE_FX as T } from './meta';
import type { Enemy, Squad, WarpathRun } from './types';

// What doctrines, levels and the clock add up to, read wherever combat needs them.

/** A doctrine's level (0 when not taken). */
export const doc = (run: WarpathRun, id: DoctrineId) => run.doctrines[id] ?? 0;

/** Is Fire at Will's window open? */
export const atWill = (run: WarpathRun) => has(run, 'barrage') && run.t % T.barrageEvery < T.barrageSecs;

/** Is this timed order of the hero's still running? */
export const ordered = (run: WarpathRun, id: PowerId) => run.order?.id === id && run.order.until > run.t;

/** A blast's Deadly now: one more every four minutes. */
export const deadlyNow = (run: WarpathRun) => 1 + Math.floor(run.t / 240);

/** Doctrine totals, per stat. */
export function mods(run: WarpathRun) {
  const D = DOCTRINES;
  const l = (id: DoctrineId) => doc(run, id);
  // A shrine's Battle Hymn.
  const hymn = (run.hymnUntil ?? 0) > run.t ? 1 + (has(run, 'pilgrim') ? T.pilgrimHymn : WARPATH.sites.hymn) : 1;
  // The War Council: Drill and Hail of Fire speed every gun; Last Stand, when the hero is low.
  const tree = (1 + T.drill * metaLv(run, 'drill')) * (has(run, 'hail') ? 1 + T.hailRate : 1)
    * (has(run, 'lastStand') && run.hp > 0 && run.hp < run.maxHp * T.lastStandBelow ? 1 + T.lastStand : 1);
  // Killing Spree and the moving half of Fire and Manoeuvre speed every attack; the still half guards the hero.
  const hot = (run.spree ?? 0) > 0 && run.t - (run.spreeT ?? 0) <= D.killingSpree.secs;
  const spree = hot ? 1 + D.killingSpree.rate * l('killingSpree') * (run.spree ?? 0) : 1;
  const free = !!run.stratagems?.hitAndRun;
  const stance = run.stance ?? 0;
  const moving = free || stance >= D.manoeuvre.after ? 1 + D.manoeuvre.rate * l('manoeuvre') : 1;
  const braced = free || stance <= -D.manoeuvre.after ? 1 - D.manoeuvre.guard * l('manoeuvre') : 1;
  const all = hymn * tree * spree * moving * (atWill(run) ? 1 + T.barrageRate : 1) * (ordered(run, 'volley') ? HERO_POWERS.volley.rate : 1);
  return {
    shootRate: (1 + D.relentless.rate * l('relentless')) * all,
    meleeRate: (1 + D.furious.rate * l('furious')) * all,
    hit: D.goodShot.hit * l('goodShot'),
    heroDmg: (1 - D.holdLine.dmg * l('holdLine')) * (1 - T.warded * metaLv(run, 'warded')) * braced,
    losses: (1 - D.holdLine.losses * l('holdLine')) * (has(run, 'legion') ? 1 - T.legion : 1),
    speed: (1 + D.rapidAdvance.speed * l('rapidAdvance')) * (1 + T.march * metaLv(run, 'march')),
    regen: D.fieldMedics.regen * l('fieldMedics'),
    modelRegen: (1 / (1 + D.reinforcements.regen * l('reinforcements'))) * (has(run, 'legion') ? T.legionRegen : 1),
    splash: D.shrapnel.splash * l('shrapnel'),
    ap: D.armourPiercing.ap * l('armourPiercing') + (has(run, 'bigGuns') ? 1 : 0),
    dmg: (1 + D.deadlyStrikes.dmg * l('deadlyStrikes')) * (1 + T.edge * metaLv(run, 'edge')) * (has(run, 'hail') ? 1 - T.hailDmg : 1)
      * (1 + HONOURS.dmg * honoursOf(run)) * (1 + WARPATH.short.dmg * (run.short ?? 0)),
    pull: (1 + D.shardLure.pull * l('shardLure')) * (1 + T.lodestone * metaLv(run, 'lodestone')),
    xp: (1 + D.shardLure.xp * l('shardLure')) * (1 + T.lore * metaLv(run, 'lore')),
    reach: 1 + D.veteranDrills.reach * l('veteranDrills'),
    fear: D.fearTactics.slow * l('fearTactics'),
    cd: 1 - D.arcaneFocus.cd * l('arcaneFocus'),
  };
}
export type Mods = ReturnType<typeof mods>;

/** Minutes survived. */
export const minutes = (run: WarpathRun) => run.t / 60;

/** Enemy wounds and damage multipliers: Hard mode, growth every minute, and more past lateFrom minutes. */
export function enemyMul(run: WarpathRun): { hp: number; dmg: number } {
  const S = WARPATH.spawn;
  const late = Math.max(0, minutes(run) - S.lateFrom);
  const hard = run.mode === 'hard' ? WARPATH.hard : { hp: 1, dmg: 1 };
  const m = minutes(run);
  return { hp: hard.hp * (1 + S.hpPerMin * m) * (1 + S.lateHp * late), dmg: hard.dmg * (1 + S.dmgPerMin * m) * (1 + S.lateDmg * late) };
}

/** How far a Blast(X) reaches. */
export const blastRadius = (x: number) => x * WARPATH.blast.perX;

/** The share of its full blows a champion or captain lands now (1 for anything else): it grows with the clock. */
export function guardianMul(run: WarpathRun, e: Enemy): number {
  if (e.champ === undefined && e.boss !== 'captain') return 1;
  const G = WARPATH.guardian;
  return Math.min(1, G.from + (1 - G.from) * (minutes(run) / G.fullAt));
}

/** A Deadly value at that share (never under 1). */
export const softDeadly = (deadly: number, mul: number) => Math.max(1, Math.round(1 + (deadly - 1) * mul));

/** The hero's most HP: hpMin + Tough × hpPerTough, + a share a level. */
/** Wounds a model in this squad takes to fall: its Tough x squadHp, multiplied by each drill level. */
export const woundsPer = (s: Squad) => s.tough * WARPATH.losses.squadHp * WARPATH.levels.woundsMul ** s.level;

export function heroMaxHp(run: WarpathRun): number {
  const h = run.squads[0];
  const H = WARPATH.hero;
  return Math.round((H.hpMin + h.tough * H.hpPerTough) * (1 + WARPATH.levels.hp * h.level) * (1 + T.vigour * metaLv(run, 'vigour')) * (1 + HONOURS.hp * honoursOf(run)) * (1 + WARPATH.short.hp * (run.short ?? 0)));
}

/** Penalty skills (scars) on a stat, summed. */
export const penalty = (s: Squad, stat: 'hit' | 'save' | 'rate' | 'hp') =>
  s.skills.reduce((n, e) => n + (e.kind === 'penalty' && e.stat === stat ? e.n : 0), 0);
