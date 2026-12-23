import { useEffect, useRef, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign, LateOrder } from '../model/types';
import { localDate } from '../model/date';
import { nowIso } from '../model/factory';
import { currentRound } from '../rules/nexus';
import { freshForce, staleCycle } from '../rules/cycle';
import { applyLateOrders } from '../rules/lateOrders';
import { endingLeftOpen, inStep, needsStep } from '../rules/orderRound';
import { countingOrders, resolveMoves, revealOrders, roundStart } from '../rules/orders';
import { autoRounds, roundDue, roundStartDate } from '../rules/rounds';
import { SIEGE, openSieges } from '../rules/sieges';
import { useSealedOrders } from './sealedOrders';
import { useCloseRound } from './RoundPanel';
import { toast } from './ui';

// Nexus Wars runs itself (no page of its own; mounted once in App). On any signed-in player's device:
//  - the orders open for each campaign round,
//  - locked-in moves are made on the map, and table-only attacks open their sieges, as soon as they're locked in
//    (each device does its own player's detachments; the GM's does everyone's),
//  - and at the weekly rollover (rounds.ts roundDue) the round ends: the first device there claims it (claimOrdersRound),
//    makes the locked-in moves still waiting, ends the round and opens the next orders.

export default function NexusAuto() {
  const { state } = useStore();
  const cloud = useCloud();
  if (!state.campaign || !cloud.email || (cloud.status !== 'synced' && cloud.status !== 'syncing')) return null;
  return <Auto c={state.campaign} />;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Auto({ c }: { c: Campaign }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const sealed = useSealedOrders(c);
  const { fb, round, current, revealed, orders } = sealed;
  const close = useCloseRound(c, sealed);
  const synced = cloud.status === 'synced' && !!fb && round !== undefined;
  const R = currentRound(c);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const busy = useRef(false);

  // The orders for this campaign round: opened by whoever's device sees they aren't.
  // (Orders from before rounds were tracked: still open, they're adopted; revealed, fresh ones open.)
  const needOrders = synced && (!current || current.campaignRound === undefined || current.campaignRound < R);
  useEffect(() => {
    if (!needOrders || busy.current) return;
    busy.current = true;
    fb!.claimOrdersRound({ campaignId: c.id, campaignRound: R, wentBack: c.wentBack }).catch((err) => console.error('Opening the orders failed:', err)).finally(() => void (busy.current = false));
  }, [needOrders, c.id, R]); // eslint-disable-line react-hooks/exhaustive-deps

  // The GM put an older copy of the campaign back: the orders go back with it, or that round could never end again.
  const behind = synced && cloud.isGm && !!current && needsStep(current, c, now);
  useEffect(() => {
    if (!behind) return;
    fb!.putOrdersBack(c, R).catch((err) => console.error('Putting the orders back failed:', err));
  }, [behind, c.wentBack, R, now]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened up to end a round by a device that then went away: hide them again.
  const leftOpen = synced && cloud.isGm && current && endingLeftOpen(current, now) ? current.ending : undefined;
  useEffect(() => {
    if (leftOpen) fb!.closeAgain(leftOpen).catch((err) => console.error('Hiding the orders again failed:', err));
  }, [leftOpen, now]); // eslint-disable-line react-hooks/exhaustive-deps

  // A campaign that never noted when its round began starts the clock today.
  const unstamped = synced && autoRounds(c) && c.factions.length > 0 && !roundStartDate(c);
  useEffect(() => {
    if (!unstamped) return;
    update((d) => {
      if (!d.campaign || roundStartDate(d.campaign)) return;
      d.campaign.roundStarted = localDate();
      d.campaign.updatedAt = nowIso();
    });
  }, [unstamped]); // eslint-disable-line react-hooks/exhaustive-deps

  // The GM started the round afresh: this player's own forces have their round, weekly and daily marks cleared, once each.
  const stale = cloud.status === 'synced' ? state.forces.filter((f) => f.owner === cloud.email && staleCycle(c, f)).map((f) => f.id).join() : '';
  useEffect(() => {
    if (!stale) return;
    update((d) => {
      if (!d.campaign) return;
      for (const f of d.forces) if (f.owner === cloud.email && freshForce(d.campaign, f)) f.updatedAt = nowIso();
    });
    toast('The GM started this round afresh: your round, weekly and daily limits are open again.');
  }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps

  // The week turned over: end the round, once.
  const due = synced && roundDue(c, new Date(now));
  useEffect(() => {
    if (!due || busy.current) return;
    busy.current = true;
    close()
      .then((r) => { if (r) toast(`The week turned over: round ${r.round} ended on its own and round ${r.round + 1} begins. Orders are open.`); })
      .catch((err) => toast(`Couldn't end the round: ${errorText(err)}`, 'error'))
      .finally(() => void (busy.current = false));
  }, [due, now]); // eslint-disable-line react-hooks/exhaustive-deps

  // The round ended on somebody else's device while this player's picks were saved but not locked in. That device uses
  // them itself; this is the fallback for when it couldn't read them. `lateOrders` keeps them from being used twice.
  const late = synced && !due && current && current.campaignRound === R && inStep(current, c, R) && R > 1
    ? orders.filter((o) => o.email === cloud.email && !o.locked && o.round === current.round - 1) : [];
  const lateSig = late.length ? `${JSON.stringify(late)}|${c.updatedAt}|${state.forces.length}` : '';
  useEffect(() => {
    if (!lateSig || !current) return;
    if (!applyLateOrders(structuredClone(c), late, current.round - 1, state.forces).length) return;
    let notes: LateOrder[] = [];
    update((d) => {
      if (!d.campaign) return;
      notes = applyLateOrders(d.campaign, late, current.round - 1, d.forces);
      d.campaign.updatedAt = nowIso();
    });
    if (notes.length) toast(`Last round's saved orders: ${notes.map((n) => n.text).join(' ')}`);
  }, [lateSig]); // eslint-disable-line react-hooks/exhaustive-deps

  // Locked-in orders take effect: this device's detachments move (or settle their meetings), table-only attacks open sieges.
  // Only this round's: the next round's wait for the campaign to get there, and an undone round's never count.
  const counting = current && !due && inStep(current, c, R) ? countingOrders(orders, current.round, revealed) : [];
  const sig = synced && counting.length ? `${JSON.stringify(counting)}|${c.updatedAt}|${state.forces.length}` : '';
  useEffect(() => {
    if (!sig || !current) return;
    const mine = (id: string | undefined) => !!id && (cloud.isGm || state.forces.find((f) => f.id === id)?.owner === cloud.email);
    const act = (x: Campaign) => {
      const { moves, attacks } = revealOrders(roundStart(x, current.round), counting, current.round, state.forces);
      const moved = resolveMoves(x, moves, state.forces, current.round, mine);
      const sieges = openSieges(x, attacks.filter((a) => mine(a.forceId)), state.forces).length;
      return { moved, sieges };
    };
    // Tried on a copy first, so the campaign is only written when something changes.
    const pick = (x: Campaign) => JSON.stringify([x.positions, x.movedFrom, x.meetings, x.sieges]);
    const copy = structuredClone(c);
    act(copy);
    if (pick(copy) === pick(c)) return;
    let out = { moved: 0, sieges: 0 };
    update((d) => {
      if (!d.campaign) return;
      out = act(d.campaign);
      d.campaign.updatedAt = nowIso();
    });
    if (out.moved) toast(`${out.moved} detachment${out.moved === 1 ? '' : 's'} moved on the map from locked-in orders.`);
    if (out.sieges) toast(`${out.sieges} attack${out.sieges === 1 ? '' : 's'} for the table: a siege opens, its detachment pinned for up to ${SIEGE.rounds} rounds.`);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
