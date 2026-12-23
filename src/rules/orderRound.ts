// The one shared note of which orders are open (orderRound/current), and every step it can take. Pure, so the two-device
// cases can be tested: cloud/firebase.ts runs each step in a transaction on the cloud's own copy.
import type { OrderRound } from './orders';

/** A claim whose round never ended (its device went away) can be taken again after this long. */
export const CLAIM_STALE_MS = 15 * 60_000;
/** Orders opened up to end a round are hidden again after this long, if the device that did it went away. */
export const ENDING_STALE_MS = 2 * 60_000;

/** What a device wants the orders moved on to, and which going back (Campaign.wentBack) its campaign knows of. */
export interface RoundAsk {
  campaignId: string;
  campaignRound: number;
  wentBack?: string;
}

const olderThan = (at: string | undefined, ms: number, now: number) => now - Date.parse(at ?? '') > ms;

/** The orders and this campaign are on the same side of the GM's last undo or restore. */
export const sameSide = (cur: OrderRound, wentBack: string | undefined) => (cur.wentBack ?? '') === (wentBack ?? '');

/** The orders are the ones this campaign round is waiting for, so they may be acted on. */
export const inStep = (cur: OrderRound, c: { id: string; wentBack?: string }, campaignRound: number) =>
  cur.campaignId === c.id && sameSide(cur, c.wentBack) && (cur.campaignRound === undefined || cur.campaignRound === campaignRound);

/** The number of the orders given for a campaign round: each round uses one. */
export const ordersNumber = (cur: OrderRound, campaignRound: number) =>
  Math.max(1, cur.round + campaignRound - (cur.campaignRound ?? campaignRound));

/** The orders moved on to a campaign round, or null when they are there already, so only one device ever ends a round. */
export function nextClaim(cur: OrderRound | null, ask: RoundAsk, now: number, staleMs = CLAIM_STALE_MS): OrderRound | null {
  const at = new Date(now).toISOString();
  const { campaignId, campaignRound, wentBack } = ask;
  const same = cur?.campaignId === campaignId;
  // A campaign from before the GM went back (or not yet back) says nothing about the orders open now.
  if (same && !sameSide(cur, wentBack)) return null;
  // Orders from before rounds were tracked, still open: they're this round's.
  if (same && cur.campaignRound === undefined && !cur.revealed) return { ...cur, campaignRound, at };
  if (same && cur.campaignRound !== undefined && cur.campaignRound >= campaignRound) {
    // Claimed already: only take over a claim left hanging (its round is still the one before).
    return cur.campaignRound === campaignRound && olderThan(cur.at, staleMs, now) ? { ...cur, at } : null;
  }
  return { campaignId, round: (cur?.round ?? 0) + 1, revealed: false, campaignRound, at, ...(wentBack ? { wentBack } : {}) };
}

/**
 * The orders opened up so the GM's device can read them and end the round, or null when the round can't be ended (then
 * nothing may be shown). Taking over a hanging claim shows nothing: the orders open by then are the next round's.
 */
export function openToEnd(cur: OrderRound, ask: RoundAsk, now: number, ending: string): OrderRound | null {
  if (!nextClaim(cur, ask, now)) return null;
  if (cur.revealed || cur.campaignRound === ask.campaignRound) return cur;
  return { ...cur, revealed: true, ending };
}

/** Hidden again after an end that did not happen; null when these are not the orders that device opened. */
export function hideAgain(cur: OrderRound | null, ending: string): OrderRound | null {
  if (!cur || cur.ending !== ending) return null;
  const { ending: _, ...rest } = cur;
  return { ...rest, revealed: false };
}

/** An end that was started and never finished: `ending` begins with when. */
export const endingLeftOpen = (cur: OrderRound, now: number) => !!cur.ending && olderThan(cur.ending.split(' ')[0], ENDING_STALE_MS, now);

/**
 * Whether the GM's device should bring the orders in step with the campaign it holds: the campaign went back since. The
 * other way round it may just not have heard yet, so it waits before deciding that the going back was itself lost.
 */
export function needsStep(cur: OrderRound, c: { id: string; wentBack?: string }, now: number): boolean {
  if (cur.campaignId !== c.id || sameSide(cur, c.wentBack)) return false;
  return (c.wentBack ?? '') > (cur.wentBack ?? '') || olderThan(cur.at, CLAIM_STALE_MS, now);
}

/**
 * The orders brought in step with a campaign the GM put back. They go back to that round's own number, not a new one:
 * moves are noted under it (Campaign.movedFrom, lateOrders), so what was locked in then still counts and is not made twice.
 */
export function stepOrders(cur: OrderRound, c: { id: string; wentBack?: string; cycleReset?: string }, campaignRound: number, now: number): OrderRound | null {
  if (!needsStep(cur, c, now)) return null;
  // The GM started the round afresh (rules/cycle.ts): nothing ordered before counts, so new orders open. One number is
  // skipped, or picks never locked in for the last ones would be taken for late orders.
  if (c.cycleReset && c.cycleReset === c.wentBack) {
    return { campaignId: c.id, round: cur.round + 2, campaignRound, revealed: false, at: new Date(now).toISOString(), wentBack: c.wentBack };
  }
  const round = ordersNumber(cur, campaignRound);
  return {
    campaignId: c.id, round, campaignRound, revealed: round === cur.round && cur.revealed && !cur.ending,
    at: new Date(now).toISOString(), ...(c.wentBack ? { wentBack: c.wentBack } : {}),
  };
}
