import type { EmblemLayer, Force, Unit } from '../../model/types';
import { unitPortrait } from '../../model/emblem';
import { fighter } from '../autoBattle';
import { unitName } from '../battle';
import { hasRule, ruleRating } from '../engine';
import { fileUnit } from '../archetype/filing';
import { extrasOf, type Extras } from '../archetype/extras';
import type { SquadRole } from '../warpath/types';
import { SKIRMISH } from './data';

// A side's list, frozen when it's sent: each unit's numbers from the shared auto-battle core (fighter(): weapons, AP,
// Blast, Deadly, saves, everything it has earned), plus what the field needs (how far it moves, whether it flies). The
// snapshot travels with the match, so later changes to the force don't change a game in progress.

export interface SkGun {
  name: string;
  melee: boolean;
  /** Inches. */
  range: number;
  /** All the unit's attacks with it at full strength. */
  attacks: number;
  ap: number;
  blast: number;
  deadly: number;
  rending: boolean;
  reliable: boolean;
  bane: boolean;
  /** Guided: no wind. */
  indirect: boolean;
  /** No wobble. */
  sniper: boolean;
}

export interface SkUnit {
  id: string;
  name: string;
  type: string;
  points: number;
  size: number;
  tough: number;
  quality: number;
  defense: number;
  defMod: number;
  fortified: boolean;
  /** Share of wounds ignored. */
  ignore: number;
  evasive: number;
  impact: number;
  hitShoot: number;
  hitMelee: number;
  atkBonus: number;
  defBonus: number;
  /** Inches a turn. */
  move: number;
  flying: boolean;
  /** Deployed late, anywhere outside the enemy's zone and clear of enemies. */
  ambush?: boolean;
  /** Moves a short way after deployment, before the first turn. */
  scout?: boolean;
  /** Deployed anywhere outside the enemy's zone and clear of enemies, but never moves in play. */
  immobile?: boolean;
  guns: SkGun[];
  face: EmblemLayer[];
  /** Its class, filed the same way in every mode (archetype/filing), and its rule extras (archetype/extras). */
  role?: SquadRole;
  extras?: Extras;
  /** Caster(X): X. */
  cast?: number;
}

export interface Army {
  owner: string;
  /** The player's name, as shown to the other side. */
  player: string;
  force: string;
  forceId: string;
  color: string;
  units: SkUnit[];
}

/** Units that can be brought: those still in the force. */
export const fieldable = (f: Force) => f.units.filter((u) => u.status === 'active');

export const listPoints = (units: Pick<Unit, 'points'>[]) => units.reduce((n, u) => n + (u.points || 0), 0);

/** Why this pick can't be sent, if it can't. */
export function listProblem(units: Unit[]): string | undefined {
  if (!units.length) return 'Pick at least one unit.';
  const pts = listPoints(units);
  if (pts > SKIRMISH.points) return `${pts} pts is over the ${SKIRMISH.points} pt limit.`;
  return undefined;
}

const flagOf = (w: { rules: string[]; traits: { name: string }[] }, n: string) => hasRule([...w.rules, ...w.traits.map((t) => t.name)], n);

export function skUnit(u: Unit, force?: Force): SkUnit {
  const tough = Math.max(1, u.tough || 1);
  const size = Math.max(1, u.size || 1);
  const f = fighter(u, { id: u.id, name: unitName(u), wounds: size * tough, maxWounds: size * tough, points: u.points }, 's', 'A');
  const names = [...u.rules, ...u.upgrades.map((x) => x.name)];
  const has = (n: string) => hasRule(names, n);
  const flying = has('Flying') || has('Aircraft');
  const move = flying ? SKIRMISH.move.flying : has('Fast') || has('Swift') ? SKIRMISH.move.fast : has('Slow') ? SKIRMISH.move.slow : SKIRMISH.move.normal;
  const byName = new Map(u.weapons.map((w) => [w.name, w]));
  const guns: SkGun[] = f.guns.map((g) => {
    const w = byName.get(g.name);
    return {
      name: g.name, melee: g.melee, range: g.range, attacks: g.attacks, ap: g.ap, blast: g.blast, deadly: g.deadly,
      rending: g.rending, reliable: g.reliable, bane: g.bane,
      indirect: !!w && flagOf(w, 'Indirect'), sniper: !!w && flagOf(w, 'Sniper'),
    };
  });
  return {
    id: u.id, name: unitName(u), type: u.unitType, points: u.points, size, tough, quality: f.quality, defense: f.defense,
    defMod: f.defMod, fortified: f.fortified, ignore: f.ignore, evasive: f.evasive, impact: f.impact, hitShoot: f.hitShoot,
    hitMelee: f.hitMelee, atkBonus: f.atkBonus, defBonus: f.defBonus, move, flying, guns,
    ...(has('Ambush') ? { ambush: true } : {}), ...(has('Scout') ? { scout: true } : {}), ...(has('Immobile') ? { immobile: true } : {}),
    face: unitPortrait(u, force),
    role: fileUnit(u).role,
    extras: extrasOf(u),
    ...(ruleRating(names, 'Caster') ? { cast: ruleRating(names, 'Caster')! } : {}),
  };
}

export function armyOf(force: Force, units: Unit[], owner: string, player: string, color: string): Army {
  return { owner, player, force: force.name, forceId: force.id, color, units: units.map((u) => skUnit(u, force)) };
}

/** What the game reads from a unit. Skirmish has no use for the class, rule extras, casting or melee hit bonus. */
function reads(u: Unit, force: Force | undefined, wave: boolean): string {
  const { face: _face, extras, role, cast, hitMelee, ...rest } = skUnit(u, force);
  return JSON.stringify(wave ? { ...rest, extras, role, cast, hitMelee } : rest);
}

/** The unit's traits and relics that change nothing in the game: `wave` for Castle War and Bastion, else Skirmish. */
export function unusedInGames(u: Unit, force: Force | undefined, wave: boolean): string[] {
  const items = [
    ...u.upgrades.map((x) => ({ name: x.name, drop: (v: Unit) => ({ ...v, upgrades: v.upgrades.filter((y) => y !== x) }) })),
    ...u.relics.map((x) => ({ name: x.name, drop: (v: Unit) => ({ ...v, relics: v.relics.filter((y) => y !== x) }) })),
  ];
  let cur = u;
  const out: string[] = [];
  for (const item of items) {
    const next = item.drop(cur);
    if (reads(next, force, wave) !== reads(cur, force, wave)) continue;
    out.push(item.name);
    cur = next;
  }
  return out;
}
