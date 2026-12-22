/**
 * Bringing files back while signed in. Everything shared belongs to the group, so a backup only brings back your own
 * forces; replacing the shared campaign is for the GM, and is asked separately (components/importer.ts).
 */
import { localDate } from './date';
import type { AppState, Campaign, Force } from './types';

export interface Restored {
  /** Names of the forces brought back. */
  forces: string[];
  /** Forces left alone because they are another player's. */
  others: number;
}

/** Your own forces (and those kept on this device only) as they are in `from`. Newer forces stay. */
export function restoreOwn(d: AppState, from: AppState, me: string, at: string): Restored {
  const out: Restored = { forces: [], others: 0 };
  for (const f of from.forces) {
    const i = d.forces.findIndex((x) => x.id === f.id);
    const owner = i >= 0 ? d.forces[i].owner : f.owner;
    if (owner && owner !== me) {
      out.others++;
      continue;
    }
    const back: Force = { ...structuredClone(f), owner, updatedAt: at };
    if (!owner) delete back.owner;
    if (i >= 0) d.forces[i] = back;
    else d.forces.push(back);
    out.forces.push(f.name);
  }
  // Books only this file has: a force needs its book.
  for (const b of from.books) if (!d.books.some((x) => x.uid === b.uid)) d.books.push(structuredClone(b));
  return out;
}

/**
 * The shared campaign as it is in a file or a copy, as the GM's newest change. `wentBack` tells the sealed orders to
 * follow it. Going back to an earlier round starts that round's week again, or it would end by itself at once.
 */
export function restoreCampaign(d: AppState, c: Campaign, at: string): void {
  const now = d.campaign;
  const back: Campaign = { ...structuredClone(c), updatedAt: at };
  if (now?.id === c.id) {
    // Always later than the last time, whatever this device's clock says.
    const last = [now.wentBack ?? '', c.wentBack ?? ''].sort()[1];
    back.wentBack = last < at ? at : new Date(Date.parse(last) + 1).toISOString();
    if ((c.round ?? 1) < (now.round ?? 1)) back.roundStarted = localDate();
  }
  d.campaign = back;
}
