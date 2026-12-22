/**
 * Bringing files back while signed in. Everything shared belongs to the group, so a backup only brings back your own
 * forces; replacing the shared campaign is for the GM, and is asked separately (components/importer.ts).
 */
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

/** The shared campaign as it is in a file or a copy, as the GM's newest change. */
export function restoreCampaign(d: AppState, c: Campaign, at: string): void {
  d.campaign = { ...structuredClone(c), updatedAt: at };
}
