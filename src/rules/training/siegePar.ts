import type { Campaign, SiegeBoardEntry, SiegePar, Unit } from '../../model/types';
import { levelForXp } from '../engine';
import { median } from '../runLog';
import { TRAINING } from '../downtimeData';
import type { RunMode } from './types';

// The Weekly Siege par: what the balance bot deals to the colossus at each damage check, playing that week's siege
// with a force's own units. A score's share of its force's par says how well the army was played, whatever its book
// or list, so a force that gets the most out of a weaker army can top the "vs par" board. The par is always the
// bot's on Normal (on Hard and Insane it seldom gets past the first check), so a Hard or Insane score is taken
// against it too: shares there run lower for everyone, and still compare fairly. The device that banks a siege
// works out its force's par (components/training/siegePar.ts) and keeps it on the campaign.

/** Bot runs a par is the median of (fixed seeds, so the same units always get the same par). */
export const PAR_RUNS = 6;
export const parSeeds = () => Array.from({ length: PAR_RUNS }, (_, i) => 1000 + i * 7919);

/** The units a par was worked out for: their ids, points and veteran levels (a change to any wants a new par). */
export const parKey = (units: Pick<Unit, 'id' | 'points' | 'xp' | 'status'>[]): string =>
  units.filter((u) => u.status === 'active').map((u) => `${u.id}:${u.points}:${levelForXp(u.xp)}`).sort().join(',');

/** A par from the bot's runs (each its damage at every check it met): each check's median over the runs that met
 *  it, null where none did. */
export function parOf(runs: number[][], checks = TRAINING.siege.checks.length): (number | null)[] {
  return Array.from({ length: checks }, (_, i) => {
    const xs = runs.map((r) => r[i]).filter((x): x is number => x !== undefined);
    return xs.length ? Math.round(median(xs)) : null;
  });
}

/** The force's par for week `week`, if worked out. */
export const parFor = (c: Pick<Campaign, 'siegePars'> | undefined, week: string, forceId: string): SiegePar | undefined =>
  c?.siegePars?.find((p) => p.week === week && p.forceId === forceId);

/** Does the force need a (new) par this week: none yet, or one for other units? */
export const needsPar = (c: Pick<Campaign, 'siegePars'> | undefined, week: string, forceId: string, key: string) =>
  parFor(c, week, forceId)?.key !== key;

/** Keep a par on the campaign: one a force a week (the newest), only for weeks still on the board. Returns the list. */
export function putPar(c: Pick<Campaign, 'siegePars' | 'siegeBoard'>, p: SiegePar): SiegePar[] {
  const weeks = new Set([...(c.siegeBoard ?? []).map((e) => e.week), p.week]);
  return [...(c.siegePars ?? []).filter((x) => !(x.week === p.week && x.forceId === p.forceId) && weeks.has(x.week)), p];
}

/** A score's share of par at check `i` (1 = par), if there is a par there. */
export function vsPar(dmg: number | undefined, par: SiegePar | undefined, i: number): number | undefined {
  const p = par?.par[i];
  return dmg === undefined || !p ? undefined : dmg / p;
}

/** A damage-check week's board for check `i` in a mode, by share of par, best first; forces without a par there
 *  last (by damage). Only forces that reached the check are on it. */
export function parRanking(c: Pick<Campaign, 'siegeBoard' | 'siegePars'>, week: string, i: number, mode?: RunMode): SiegeBoardEntry[] {
  const share = (e: SiegeBoardEntry) => vsPar(e.checks?.[i], parFor(c, week, e.forceId), i);
  return (c.siegeBoard ?? []).filter((e) => e.week === week && e.mode === mode && e.checks?.[i] !== undefined)
    .sort((a, b) => {
      const x = share(a);
      const y = share(b);
      if ((x === undefined) !== (y === undefined)) return x === undefined ? 1 : -1;
      return (y ?? 0) - (x ?? 0) || b.checks![i] - a.checks![i] || a.date.localeCompare(b.date);
    });
}

/** A share of par in words, like "132% of par". */
export const parText = (share: number) => `${Math.round(share * 100)}% of par`;
