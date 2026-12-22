import type { Campaign, Force, LateOrder } from '../model/types';
import { currentRound, homeChallengeBlock } from './nexus';
import { isOpen, reach, setPosition } from './movement';
import { HOLD, foughtFor, isAttackPick, parsePick, revealOrders, type PlayerOrders } from './orders';
import { openSieges, siegeOf } from './sieges';

/** Notes on late orders are kept for this many campaign rounds. */
export const LATE_ORDERS_KEPT = 3;

/** The GM had revealed the orders, so every saved pick already counted: note them (without a text) so none is used again. */
export function closeRevealedOrders(c: Campaign, orders: PlayerOrders[], ordersRound: number) {
  for (const o of orders) {
    if (o.locked || o.round !== ordersRound) continue;
    for (const forceId of Object.keys(o.picks))
      c.lateOrders = { ...c.lateOrders, [`${ordersRound}:${forceId}`]: { round: currentRound(c), factionId: '', forceId, used: true, text: '' } };
  }
}

/** A round's orders put together from several reads, one per player: the first list to have a player's counts. */
export function pooledOrders(ordersRound: number, ...lists: PlayerOrders[][]): PlayerOrders[] {
  const byPlayer = new Map<string, PlayerOrders>();
  for (const o of lists.flat()) if (o.round === ordersRound && !byPlayer.has(o.email)) byPlayer.set(o.email, o);
  return [...byPlayer.values()];
}

/** The late orders a faction may read about (the GM, with no faction given: all), newest round first. */
export const lateOrdersFor = (c: Campaign, factionId?: string): LateOrder[] =>
  Object.values(c.lateOrders ?? {}).filter((n) => n.text && (!factionId || n.factionId === factionId)).sort((a, b) => b.round - a.round);

/**
 * The round is over: use the picks players saved but never locked in, as if they had locked them in at the last moment.
 * Moves are made; an attack that can only be played at the table opens its siege; any other attack was never fought, so
 * it lapses. A pick that is no longer legal is dropped. Each one is noted once in `c.lateOrders` with what came of it,
 * so it is never used twice, whichever devices see it. `orders`: every order this device may read, locked ones included:
 * a detachment with a locked pick keeps that one. Returns the new notes.
 */
export function applyLateOrders(c: Campaign, orders: PlayerOrders[], ordersRound: number, forces: Force[]): LateOrder[] {
  const now = orders.filter((o) => o.round === ordersRound);
  const lockedIds = new Set(now.filter((o) => o.locked).flatMap((o) => Object.keys(o.picks)));
  const out: LateOrder[] = [];
  for (const o of now) {
    if (o.locked) continue;
    for (const [forceId, pick] of Object.entries(o.picks)) {
      const key = `${ordersRound}:${forceId}`;
      const force = forces.find((f) => f.id === forceId);
      const factionId = force?.nexus?.factionId;
      // Holding is what a detachment without orders does anyway.
      if (!force || !factionId || (force.owner && force.owner !== o.email) || !c.factions.some((f) => f.id === factionId)
        || pick === HOLD || lockedIds.has(forceId) || c.lateOrders?.[key]) continue;
      const parsed = parsePick(pick);
      const fought = { factionId, sectorId: parsed.sectorId };
      if (isAttackPick(parsed) && (foughtFor(c, fought, currentRound(c)) || foughtFor(c, fought, currentRound(c) - 1))) continue;
      const s = c.sectors.find((x) => x.id === parsed.sectorId);
      const note = (used: boolean, text: string) => {
        const n: LateOrder = { round: currentRound(c), factionId, forceId, used, text: `${force.name}: ${text}` };
        c.lateOrders = { ...c.lateOrders, [key]: n };
        out.push(n);
      };
      if (!s) { note(false, 'its saved order was dropped, that sector is no longer on the map.'); continue; }
      if (siegeOf(c, forceId)) { note(false, `its saved order to ${s.name} was dropped, a siege pins it.`); continue; }
      const kind = reach(c, force).get(s.id)?.kind;
      if (!kind) { note(false, `its saved order to ${s.name} was dropped, out of reach.`); continue; }
      if (!isAttackPick(parsed) && isOpen(s, factionId)) {
        if (kind !== 'move') { note(false, `its saved move to ${s.name} was dropped, it cannot move there.`); continue; }
        setPosition(c, forceId, { sectorId: s.id, factionId });
        note(true, `moved to ${s.name} on its saved order, not locked in.`);
        continue;
      }
      const blocked = homeChallengeBlock(c, s);
      if (blocked) { note(false, `its saved attack on ${s.name} was dropped. ${blocked}.`); continue; }
      const { attacks } = revealOrders(c, [{ ...o, picks: { [forceId]: pick } }], ordersRound, [force]);
      if (openSieges(c, attacks, forces).length) note(true, `lays siege to ${s.name} on its saved order, not locked in.`);
      else note(false, `its saved attack on ${s.name} lapsed, not locked in and not fought before the round ended.`);
    }
  }
  if (out.length) c.lateOrders = Object.fromEntries(Object.entries(c.lateOrders!).filter(([, n]) => n.round > currentRound(c) - LATE_ORDERS_KEPT));
  return out;
}
