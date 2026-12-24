import { localDate } from '../model/date';
import type { Campaign, Force } from '../model/types';
import { currentRound } from './nexus';

// A fresh start for the round being played: every once-a-round, weekly and daily limit opens again, for everyone. The GM
// asks for it when the campaign went back to an earlier round while the forces, which only their owners can write, kept
// the marks of the rounds they had already played. The campaign carries when it was asked for (Campaign.cycleReset); each
// player's device then clears its own forces, once each (Force.cycleReset), and until it has, everyone reads them as cleared.
// Nothing earned is taken away, so what was collected for a round that is played again is earned again.

/** The force still has marks from before the GM's last fresh start. A campaign put back to before one leaves it alone. */
export const staleCycle = (c: Campaign | undefined, f: Force) => !!c?.cycleReset && (f.cycleReset ?? '') < c.cycleReset;

/** Clear a force's round, weekly and daily marks. False when that was done already. Records and totals stay. */
export function freshForce(c: Campaign, f: Force): boolean {
  if (!staleCycle(c, f)) return false;
  f.cycleReset = c.cycleReset;
  // The round that was started afresh, not the one now: its owner may only come by after it has ended.
  const from = c.cycleRound ?? currentRound(c);
  const n = f.nexus;
  if (n) {
    // Income: rounds not ended yet can't have been collected, so they are paid when they do end.
    if (n.claimedRound !== undefined) n.claimedRound = Math.min(n.claimedRound, from - 1);
    delete n.matchBonus;
    delete n.reorganisedRound;
    delete n.patrolRound;
    delete n.usedUnits;
    delete n.expeditions;
    delete n.tasks;
    // Raid XP taken in rounds that will be played again (`sectorId@round`).
    if (n.garrisonsPaid) n.garrisonsPaid = n.garrisonsPaid.filter((x) => Number(x.slice(x.lastIndexOf('@') + 1)) < from);
  }
  delete f.patrolDay;
  for (const u of f.units) delete u.offTableXp;
  // Weekly feats may be done again; how often they have been done is a total, and stays.
  for (const r of Object.values(f.featRepeats ?? {})) r.key = '';
  return true;
}

/** The force as its limits stand: with marks from before the last fresh start left out, should its owner not have been by yet. */
export function cycled(c: Campaign | undefined, f: Force): Force {
  if (!c || !staleCycle(c, f)) return f;
  const copy = structuredClone(f);
  freshForce(c, copy);
  return copy;
}

/**
 * The GM starts the campaign's round afresh: its week begins today, spent Strategic Assets come back, and new orders open
 * (rules/orderRound.ts stepOrders), whatever number they had got to. The map, the log and the scores are left as they are.
 */
export function freshCampaign(c: Campaign, at: string, today = localDate()): void {
  // Always later than the last time, whatever this device's clock says.
  const last = [c.wentBack ?? '', c.cycleReset ?? ''].sort()[1];
  const stamp = last < at ? at : new Date(Date.parse(last) + 1).toISOString();
  c.cycleReset = stamp;
  c.wentBack = stamp;
  c.roundStarted = today;
  const round = currentRound(c);
  c.cycleRound = round;
  delete c.assetsSpent;
  delete c.gameNight;
  // What the old orders did: under new numbers it says nothing, and could stop a later order that got the same number.
  delete c.movedFrom;
  delete c.movedOrders;
  delete c.meetings;
  for (const s of c.sectors) if (s.exchanged !== undefined && s.exchanged >= round) delete s.exchanged;
  // Great Works: what was used may be used again, and what was paid counts to the round before.
  for (const f of c.factions) {
    if (f.workUses) f.workUses = Object.fromEntries(Object.entries(f.workUses).filter(([, u]) => u.round < round));
    for (const w of Object.values(f.works ?? {})) for (const p of Object.values(w.paid)) if (p.round >= round) p.round = round - 1;
  }
  // A Warlord may have a new journal; one already finished counts to the round before.
  for (const j of c.journals ?? []) if (j.round >= round && j.picked != null) j.round = round - 1;
}
