import type { Unit, Weapon } from '../model/types';
import { pendingLevels, xpProgress, xpShown } from '../rules/engine';

/** How a force's unit list reads: its one-line summaries, and finding and ordering in a long list. */

export const UNIT_SORTS = { added: 'As added', name: 'Name', points: 'Points', xp: 'XP', level: 'To level up first' } as const;
export type UnitSort = keyof typeof UNIT_SORTS;

/** Weapon names on one line, with the count where there is more than one. */
export const weaponsLine = (weapons: Weapon[]) => weapons.map((w) => (w.count > 1 ? `${w.count}× ${w.name}` : w.name)).join(', ');

/** A unit's XP and how much more its next level takes, short. */
export function xpLine(xp: number): string {
  const p = xpProgress(xp);
  return `${xpShown(xp)} XP${p.next == null ? '' : `, ${p.next - xpShown(xp)} to Lvl ${p.level + 1}`}`;
}

/** Units whose name, datasheet, rules or weapons hold every word typed. */
export function findUnits(units: Unit[], query: string): Unit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return units;
  return units.filter((u) => {
    const text = [u.name, u.unitType, u.category, ...u.rules, ...u.weapons.map((w) => w.name)].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function sortUnits(units: Unit[], by: UnitSort): Unit[] {
  if (by === 'added') return units;
  const name = (u: Unit) => u.name || u.unitType;
  return [...units].sort((a, b) => {
    if (by === 'name') return name(a).localeCompare(name(b));
    if (by === 'points') return b.points - a.points;
    if (by === 'xp') return b.xp - a.xp;
    return pendingLevels(b) - pendingLevels(a);
  });
}
