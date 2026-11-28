import type { Unit } from '../../model/types';
import { hasRule, ruleRating } from '../engine';

// Rule extras, shared by every mode: rules that used to decide a unit's class (Impact, Furious) and weapon rules that
// leave a mark on what they hit (Suppressing Fire, Shock, Quake). They ride on any class. Each mode says what they do
// in its own numbers (Training: TRAINING.kits.extras).

export type WeaponMark = 'suppress' | 'shock' | 'quake';

export interface Extras {
  /** Impact(X) (Heavy Impact too), with any Impact upgrades: X. */
  impact?: number;
  furious?: boolean;
  /** Each weapon's marks, by weapon name. */
  marks?: Record<string, WeaponMark[]>;
}

const MARKS: [string, WeaponMark][] = [['Suppressing Fire', 'suppress'], ['Shock', 'shock'], ['Quake', 'quake']];

/** A unit's rule extras. */
export function extrasOf(u: Unit): Extras {
  const rules = [...u.rules, ...u.upgrades.map((x) => x.name)];
  const x: Extras = {};
  const up = u.upgrades.reduce((n, g) => n + (g.name === 'Impact +3' ? 3 : g.name === 'Impact +6' ? 6 : 0), 0);
  const impact = (ruleRating(rules, 'Impact') ?? ruleRating(rules, 'Heavy Impact') ?? 0) + up;
  if (impact > 0) x.impact = impact;
  if (hasRule(rules, 'Furious') || hasRule(rules, 'Ancient Wrath') || hasRule(rules, 'Furious Aura')) x.furious = true;
  for (const w of u.weapons) {
    const names = [...w.rules, ...w.traits.map((t) => t.name)];
    const got = MARKS.filter(([r]) => hasRule(names, r)).map(([, m]) => m);
    if (got.length) (x.marks ??= {})[w.name] = got;
  }
  return x;
}
