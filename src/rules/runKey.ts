// What tells one Expedition run from another once it is paid. Apart from downtime.ts, as the sync needs it at first load.
import type { Force } from '../model/types';
import type { Expedition } from './downtime';

/** A run without an id (saved before runs had one) goes by what was fixed when it set out. */
export const runKey = (e: Expedition): string => e.id ?? JSON.stringify([e.site, e.squad, e.deck, e.variants ?? []]);

/** How many paid runs a force remembers: enough to outlast any device that still holds an old copy. */
export const RUNS_KEPT = 20;

/** Has this force already been paid for this run? */
export const runPaid = (force: Force, e: Expedition): boolean => !!force.nexus?.runsPaid?.includes(runKey(e));
