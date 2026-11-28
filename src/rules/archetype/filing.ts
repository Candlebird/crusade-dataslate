import type { Unit } from '../../model/types';
import { fighter, type Gun } from '../autoBattle';
import { unitName } from '../battle';
import { hasRule, ruleRating } from '../engine';
import type { SquadRole } from '../warpath/types';
import { ARCHETYPE } from './data';

// Class filing, shared by every mode: a unit's weapons pick its family (melee or shooting, or a hybrid in between),
// then its rules, each weighted, pick the class within the family. A hybrid has one class of each family to choose
// from (Training lets the player pick at each craft; elsewhere the higher score is used). Category still wins
// outright: a Fortification (or Immobile) is a Fortress, an Aircraft a Flyer. Flying only points at Flyer.

export type Family = 'melee' | 'shooting';

export interface Filing {
  /** The class it plays as when nobody picks: the best score. */
  role: SquadRole;
  /** The classes it may play as: one, or a hybrid's best melee and best shooting class (best first). */
  options: SquadRole[];
  /** Its weapons' melee share of their value, 0 to 1. */
  share: number;
  family: Family | 'hybrid';
}

/** Which classes each family may file into. Ambusher, Mystic and Support come from rules, not weapons: in both. */
export const FAMILY_ROLES: Record<Family, SquadRole[]> = {
  melee: ['charger', 'reaver', 'phantom', 'bulwark', 'ambusher', 'mystic', 'support'],
  shooting: ['gunline', 'artillery', 'hunter', 'skirmisher', 'support', 'fortress', 'flyer', 'ambusher', 'mystic'],
};

/** A gun's worth for filing: its attacks, weighted for AP, Deadly and Blast, and a shooting gun's for its range. */
export function gunValue(g: Pick<Gun, 'attacks' | 'ap' | 'deadly' | 'blast' | 'melee' | 'range'>): number {
  const W = ARCHETYPE.filing.weight;
  const reach = g.melee ? 1 : 1 + (W.range * g.range) / 12;
  return g.attacks * (1 + W.ap * g.ap) * Math.max(1, g.deadly) ** W.deadly * Math.max(1, g.blast) ** W.blast * reach;
}

const fighterOf = (u: Unit) => {
  const size = Math.max(1, u.size);
  const tough = Math.max(1, u.tough || 1);
  return fighter(u, { id: u.id, name: unitName(u), wounds: size * tough, maxWounds: size * tough, points: u.points }, 'file', 'A');
};

/** The melee share of a unit's weapon value (Impact counts as melee, at ARCHETYPE.filing.weight.impact a hit). */
export function meleeShare(u: Unit): number {
  const f = fighterOf(u);
  const melee = f.guns.filter((g) => g.melee).reduce((n, g) => n + gunValue(g), 0) + ARCHETYPE.filing.weight.impact * f.impact;
  const shoot = f.guns.filter((g) => !g.melee).reduce((n, g) => n + gunValue(g), 0);
  return melee + shoot > 0 ? melee / (melee + shoot) : 1;
}

const gunRules = (u: Unit, name: string) => u.weapons.filter((w) => w.name === name).flatMap((w) => [...w.rules, ...w.traits.map((t) => t.name)]);

const rulesOf = (u: Unit) => [...u.rules, ...u.upgrades.map((x) => x.name), ...u.weapons.flatMap((w) => [...w.rules, ...w.traits.map((t) => t.name)])];

/** Each class's score from a unit's rules (ARCHETYPE.filing.rules), with its defaults and body. */
export function classScores(u: Unit): Record<SquadRole, number> {
  const rules = rulesOf(u);
  const s = Object.fromEntries(Object.keys(ARCHETYPE.filing.base).map((k) => [k, ARCHETYPE.filing.base[k as SquadRole]])) as Record<SquadRole, number>;
  const lists = Object.entries(ARCHETYPE.filing.rules) as [SquadRole, [string, number][]][];
  for (const [role, list] of lists) {
    for (const [name, w] of list) if (hasRule(rules, name) || (role === 'support' && hasRule(rules, `${name} Aura`))) s[role] += w;
  }
  // Any other Aura helps the units around it: Support, not the class its rule points at.
  const helps = new Set(ARCHETYPE.filing.rules.support.map(([n]) => n.toLowerCase()));
  const auras = new Set(rules.map((r) => r.replace(/\s*\(.*\)$/, '').trim().toLowerCase()).filter((r) => r.endsWith(' aura') && !helps.has(r.slice(0, -5))));
  s.support += auras.size * ARCHETYPE.filing.aura;
  const impact = ruleRating(rules, 'Impact') ?? ruleRating(rules, 'Heavy Impact') ?? 0;
  s.charger += impact * ARCHETYPE.filing.impactPer;
  const f = fighterOf(u);
  const shots = f.guns.filter((g) => !g.melee);
  // A gun's own Blast, not one earned Spread Shot (which fighter() also counts as Blast).
  if (shots.some((g) => g.blast - (hasRule(gunRules(u, g.name), 'Spread Shot') ? 1 : 0) > 1)) s.artillery += ARCHETYPE.filing.blast;
  if (shots.some((g) => g.ap >= 2 || g.deadly > 1)) s.hunter += ARCHETYPE.filing.punch;
  if ((u.tough ?? 1) >= ARCHETYPE.filing.bigTough || u.category === 'Vehicle/Monster') s.bulwark += ARCHETYPE.filing.big;
  return s;
}

const best = (s: Record<SquadRole, number>, of: SquadRole[]): SquadRole =>
  of.reduce((b, r) => (s[r] > s[b] ? r : b), of[0]);

/** A unit's filing: its family from its weapons, its class (or a hybrid's two) from its rules. */
export function fileUnit(u: Unit): Filing {
  const share = meleeShare(u);
  const rules = rulesOf(u);
  if (hasRule(rules, 'Immobile') || u.category === 'Fortification') return { role: 'fortress', options: ['fortress'], share, family: 'shooting' };
  if (hasRule(rules, 'Aircraft') || u.category === 'Aircraft') return { role: 'flyer', options: ['flyer'], share, family: 'shooting' };
  const s = classScores(u);
  const { melee, shooting } = ARCHETYPE.filing.share;
  if (share >= melee) { const r = best(s, FAMILY_ROLES.melee); return { role: r, options: [r], share, family: 'melee' }; }
  if (share <= shooting) { const r = best(s, FAMILY_ROLES.shooting); return { role: r, options: [r], share, family: 'shooting' }; }
  const m = best(s, FAMILY_ROLES.melee);
  const g = best(s, FAMILY_ROLES.shooting);
  const options = m === g ? [m] : s[m] >= s[g] ? [m, g] : [g, m];
  return { role: options[0], options, share, family: 'hybrid' };
}

/** A unit's class when nobody picks one. */
export const roleOfUnit = (u: Unit): SquadRole => fileUnit(u).role;

/** Is `role` one a unit may play as? */
export const canPlayAs = (u: Unit, role: SquadRole): boolean => fileUnit(u).options.includes(role);
