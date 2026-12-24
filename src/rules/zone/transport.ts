import { reachable, type MoveOpts } from './board';
import { has } from './combat';
import { alive, modelHooks, unitHooks } from './profile';
import { fighting, unitById, type ZBattle, type ZUnit } from './state';
import { ZONE } from './zoneData';

// Transports (OPR's Transport(X)): who fits, who is aboard, and where they get on and off. A unit aboard is off the
// board (`sq` -1) and remembers its vehicle in `aboard`; getting on and off is played in engine.ts.

const RIDE = ZONE.transport;

/** Spaces a unit has for passengers: the Transport numbers of its models still standing. */
export const capacity = (u: ZUnit) => alive(u.p).reduce((s, m) => modelHooks(u.p, m).reduce((n, h) => (h.k === 'transport' ? n + h.n : n), s), 0);
/** May its passengers charge as they get out? */
export const letsCharge = (u: ZUnit) => alive(u.p).some((m) => has(modelHooks(u.p, m), 'assault'));

/** Spaces a unit takes aboard; undefined when one of its models is too big, or it's a vehicle (or a post) itself. */
export function spaces(u: ZUnit): number | undefined {
  const hooks = unitHooks(u.p);
  if (capacity(u) || has(hooks, 'immobile')) return undefined;
  let n = 0;
  for (const m of alive(u.p)) {
    const k = u.p.kits[m.kit];
    if (k.hero ? k.tough > RIDE.heroTough : k.tough > RIDE.bigTough) return undefined;
    n += k.hero || k.tough <= 1 ? 1 : RIDE.bigSpaces;
  }
  return n;
}

export const cargoOf = (b: ZBattle, t: ZUnit) => b.units.filter((u) => u.aboard === t.id && fighting(u));
export const spacesLeft = (b: ZBattle, t: ZUnit) => capacity(t) - cargoOf(b, t).reduce((s, u) => s + (spaces(u) ?? 0), 0);
/** The vehicle a unit is in. */
export const rideOf = (b: ZBattle, u: ZUnit) => (u.aboard ? unitById(b, u.aboard) : undefined);

/** Vehicles on the board with room for the unit. */
export function ridesFor(b: ZBattle, u: ZUnit): ZUnit[] {
  const n = u.aboard ? undefined : spaces(u);
  if (n === undefined) return [];
  return b.units.filter((t) => t !== u && t.side === u.side && t.sq >= 0 && fighting(t) && capacity(t) > 0 && spacesLeft(b, t) >= n);
}

/** Squares a unit may get out on: the vehicle's own, or one beside it (6"). */
export function exits(b: ZBattle, u: ZUnit, opts: MoveOpts): number[] {
  const t = rideOf(b, u);
  if (!t || t.sq < 0) return [];
  return [...reachable(b.board, t.sq, 1, opts).keys()].filter((sq) => !opts.blocked?.(sq));
}
