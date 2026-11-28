import { ARCHETYPE } from './data';

// The control meter, shared by every mode: one per enemy. Each slow, daze, stun or knock-back adds its seconds (a big
// enemy's twice as fast); when the meter is full the enemy shrugs off control for a while and the meter empties. So
// stacked control can slow a lane, never freeze a boss. Plain data on the enemy: no classes, no clocks of its own.

export interface Controlled {
  /** Seconds of control on the meter. */
  ctl?: number;
  /** Seconds left of shrugging off control. */
  immune?: number;
}

/** Can control land on it right now? */
export const controllable = (e: Controlled): boolean => !(e.immune && e.immune > 0);

/**
 * Control of `secs` seconds lands on `e` (`big`: a boss, elite or colossus): the seconds it takes, 0 while immune. A
 * meter that fills cuts this one short and starts the immunity.
 */
export function control(e: Controlled, secs: number, big: boolean): number {
  if (secs <= 0 || !controllable(e)) return 0;
  const C = ARCHETYPE.control;
  const fill = secs * (big ? C.bigMul : 1);
  const room = C.full - (e.ctl ?? 0);
  if (fill < room) { e.ctl = (e.ctl ?? 0) + fill; return secs; }
  e.ctl = 0;
  e.immune = C.immune;
  return (secs * room) / fill;
}

/** Wear the meter and any immunity down by `dt` seconds. */
export function wearControl(e: Controlled, dt: number): void {
  if (e.immune) e.immune = e.immune - dt > 0 ? e.immune - dt : undefined;
  if (e.ctl) e.ctl = e.ctl - ARCHETYPE.control.drain * dt > 0 ? e.ctl - ARCHETYPE.control.drain * dt : undefined;
}
