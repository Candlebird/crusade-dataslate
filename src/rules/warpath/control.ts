import type { Status } from '../abilities';
import { control } from '../archetype/control';
import { WARPATH } from './data';
import type { Enemy, WarpathRun } from './types';

// Warpath's side of the shared control meter (archetype/control.ts): every slow, daze, stun and throw-back on an enemy
// goes through it, the same for every class, rule, order and doctrine. Bosses, elites and champions fill it faster.

const C = WARPATH.control;

/** The statuses that are control (the rest, marks and bleeds, are not metered). */
const CONTROL: Status[] = ['slow', 'daze', 'stun', 'knock'];

/** Big for control: a boss, an elite or a champion. */
export const bigFoe = (e: Enemy) => !!e.boss || !!e.elite || e.champ !== undefined;

/** Lay a status on `e` for `secs` (its usual time if unset): control goes through the meter. Returns the seconds that land. */
export function layStatus(e: Enemy, st: Status, secs: number = C.secs[st]): number {
  const got = CONTROL.includes(st) ? control(e, secs, bigFoe(e)) : secs;
  if (got > 0 && st !== 'knock') e.status[st] = Math.max(e.status[st] ?? 0, got);
  return got;
}

/** Throw `e` back from (x, y) by `push` inches: a knock on the meter, cut short as the meter cuts it. */
export function knockBack(e: Enemy, x: number, y: number, push: number): void {
  const d = Math.hypot(e.x - x, e.y - y);
  if (d < 1e-6 || e.guard !== undefined) return;
  const got = layStatus(e, 'knock');
  if (got <= 0) return;
  const n = (push * got) / C.secs.knock;
  e.x += ((e.x - x) / d) * n;
  e.y += ((e.y - y) / d) * n;
}

/** Throw back everything within `reach` of (x, y) by `push` (a champion holding its site stands firm). */
export function shove(run: WarpathRun, x: number, y: number, reach: number, push: number, then?: (e: Enemy) => void): void {
  for (const e of run.enemies) {
    if (e.hp <= 0 || (e.x - x) ** 2 + (e.y - y) ** 2 > reach * reach) continue;
    knockBack(e, x, y, push);
    then?.(e);
  }
}
