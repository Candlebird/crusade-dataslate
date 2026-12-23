// Sealed orders as every page needs them: the round in the cloud, your own detachments' picks, and what a pick means in words.
import { useEffect, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { nowIso } from '../model/factory';
import { useStore } from '../model/store';
import type { Campaign, Force } from '../model/types';
import { detachmentName, factionForces, supplyLimit } from '../rules/detachments';
import { aiDefended, ratingFor, setPiece } from '../rules/difficulty';
import { raidCut, raidOffered, raidShards, underdogXp } from '../rules/fieldCap';
import { currentRound, factionName } from '../rules/nexus';
import { RAID } from '../rules/nexusData';
import { pickOf, readOrder } from '../rules/orderMap';
import { HOLD, countingOrders, digsIn, myDetachments, parsePick, playedDetachments, revealOrders, roundStart, withMark, type Declared, type OrderRound, type PlayerOrders } from '../rules/orders';
import { overrunBlock } from '../rules/overrun';
import { SIEGE, openSieges, siegeOf } from '../rules/sieges';
import { WarWord } from './WarWord';
import { standingEffects } from '../rules/standing';
import { useZoneBattles } from './zoneSaves';
import { confirmAction, toast } from './ui';

export type Firebase = typeof import('../cloud/firebase');

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The sealed-orders round in the cloud, as it stands: the round, its declarations and the orders you may read (yours and
 *  everyone's locked in, or everyone's once revealed). `counting`: the orders that count (locked in, or all once revealed). */
export function useSealedOrders(c: Campaign) {
  const cloud = useCloud();
  const online = cloud.status === 'synced' || cloud.status === 'syncing';
  const [fb, setFb] = useState<Firebase | null>(null);
  const [round, setRound] = useState<OrderRound | null | undefined>(undefined);
  const [orders, setOrders] = useState<PlayerOrders[]>([]);
  const [declared, setDeclared] = useState<Declared[]>([]);

  useEffect(() => {
    if (!online) return;
    let alive = true;
    import('../cloud/firebase').then((m) => alive && setFb(m), console.error);
    return () => void (alive = false);
  }, [online]);

  useEffect(() => {
    setRound(undefined);
    setDeclared([]);
    if (!fb || !online) return;
    const offs = [fb.watchRound(setRound, console.error), fb.watchDeclared(setDeclared, console.error)];
    return () => offs.forEach((o) => o());
  }, [fb, online]);

  // Before the reveal the rules only let you read your own orders and those locked in; afterwards, everyone's.
  // Opened up only for the GM's device to end the round: not a reveal.
  const revealed = !!round?.revealed && !round.ending;
  useEffect(() => {
    setOrders([]);
    if (!fb || !online || !cloud.email) return;
    return fb.watchOrders(revealed ? null : cloud.email, setOrders, console.error);
  }, [fb, online, cloud.email, revealed]);

  const current = round && round.campaignId === c.id ? round : null;
  const counting = current ? countingOrders(orders, current.round, revealed) : [];
  return { fb, online, round, current, revealed, orders, declared, counting };
}

/** Which detachments have locked in this set of orders. One pick per detachment (older orders were keyed by faction, which still counts for all its detachments). */
export function lockedIn(c: Campaign, forces: Force[], declared: Declared[], round: number) {
  const expected = playedDetachments(c, forces);
  const declaredNow = new Set(declared.filter((d) => d.round === round && d.locked).flatMap((d) => d.factions));
  const isDeclared = (f: Force) => declaredNow.has(f.id) || declaredNow.has(f.nexus!.factionId);
  return { expected, isDeclared, waiting: expected.filter((f) => !isDeclared(f)) };
}

/** Your own detachments' orders this round, and what you can do with them: shared by the map and the orders panel. */
export function useMyOrders(c: Campaign) {
  const { state, update } = useStore();
  const { email } = useCloud();
  const sealed = useSealedOrders(c);
  const { fb, online, current, revealed, orders } = sealed;
  const mine = email ? myDetachments(c, state.forces, email) : [];
  const own = current ? orders.find((o) => o.email === email && o.round === current.round) : undefined;
  const locked = revealed || !!own?.locked;
  // Your own squads go by their own names; the faction only helps when you command squads in more than one.
  const oneSide = new Set(mine.map((f) => f.nexus?.factionId)).size <= 1;
  const label = (f: Force) => (oneSide ? f.name : detachmentName(c, state.forces, f));
  const fail = (what: string) => (err: unknown) => toast(`Couldn't ${what}: ${errorText(err)}`, 'error');
  const pickFor = (f: Force) => pickOf(own?.picks, f);
  /** Those still to be told what to do (a besieging one is pinned and needs no order). */
  const idle = mine.filter((f) => !siegeOf(c, f.id) && !pickFor(f));

  const pick = (forceId: string, target: string) => {
    if (locked || !fb || !current) return;
    const picks = { ...(own?.picks ?? {}) };
    if (target) picks[forceId] = target;
    else delete picks[forceId];
    fb.saveOrders(email!, current.round, picks).catch(fail('save your orders'));
  };
  // Lock in: the orders are final, the moves are made on the map (NexusAuto) and the attacks are there to fight.
  const lockIn = () => {
    if (locked || !fb || !current) return;
    const picks = own?.picks ?? {};
    const facts = [
      ...(idle.length ? [`${idle.map(label).join(', ')} ${idle.length === 1 ? 'has' : 'have'} no order and will hold where ${idle.length === 1 ? 'it stands' : 'they stand'}.`] : []),
      "You can't change them afterwards. Your moves are made on the map straight away, and your attacks are ready to fight.",
    ];
    if (!confirmAction(`Lock in your orders for round ${currentRound(c)}?\n\n${facts.map((f) => `• ${f}`).join('\n')}`)) return;
    const final = { ...picks };
    for (const f of idle) final[f.id] = HOLD;
    fb.saveOrders(email!, current.round, final, true).then(() => {
      // Table-only attacks open their sieges now (NexusAuto would too, a moment later).
      const mineNow = (id?: string) => !!id && state.forces.find((f) => f.id === id)?.owner === email;
      let n = 0, fights = 0;
      update((s) => {
        if (!s.campaign) return;
        const { attacks } = revealOrders(roundStart(s.campaign, current.round), [{ email: email!, round: current.round, picks: final, locked: true }], current.round, s.forces);
        const own = attacks.filter((a) => mineNow(a.forceId));
        fights = own.length;
        n = openSieges(s.campaign, own, s.forces).length;
        if (n) s.campaign.updatedAt = nowIso();
      });
      toast(`Orders locked in.${n ? ` ${n} attack${n === 1 ? '' : 's'} for the table: a siege opens, pinned for up to ${SIEGE.rounds} rounds.` : ''} ${fights ? 'Your battles are ready.' : 'Any moves are on the map.'}`);
    }, fail('lock in your orders'));
  };

  return { ...sealed, email, mine, own, locked, idle, label, fail, pickFor, pick, lockIn, /** Orders are open and yours to give. */ open: online && !!fb && !!current && !locked && mine.length > 0 };
}
export type MyOrders = ReturnType<typeof useMyOrders>;

/** In words, what a detachment's order does. `kind`: the order being picked before it has a sector (the dropdowns). */
export function OrderMeans({ c, f, pick, kind, tapWords }: { c: Campaign; f: Force; pick: string; kind?: string;
  /** Make the war words tappable: only where one order is shown, so a panel doesn't repeat them. */
  tapWords?: boolean }) {
  const { state } = useStore();
  const zoneOn = useZoneBattles();
  const read = readOrder(c, f, pick);
  // What standing there does when the round ends: holding a mark, barring a band's road, guarding a world.
  const fx = (id: string | undefined) => {
    const t = id ? standingEffects(c, id, f.nexus!.factionId) : [];
    return t.length ? ` · ${t.join(' · ')}` : '';
  };
  if (read.kind === 'none') {
    return kind === 'move' ? <>Pick where to move. Until you do, it has no order and stays where it is.</>
      : kind === 'attack' ? <>Pick which sector to attack. Until you do, it has no order and stays where it is.</>
      : <>No order yet: if you lock in without one, it holds where it is.</>;
  }
  if (read.kind === 'hold') return <>Stays at {read.target?.name ?? 'its sector'}.{digsIn(c, f) && ' Dug in: if attacked it fights and picks the deployment.'}{fx(read.target?.id)}</>;
  if (read.kind === 'lost') return <>That sector is out of reach now: pick again.</>;
  const { target } = read;
  if (read.kind === 'move') return <><span className="tag">Move</span> Moves to {target.name} with no battle, as soon as you lock in.{fx(target.id)}</>;
  const parsed = parsePick(pick);
  const rating = aiDefended(target) ? ratingFor(target, f.nexus!.factionId, c) : undefined;
  const supply = supplyLimit(f);
  if (parsed.raid && rating !== undefined) {
    return <><span className="tag red">Raid</span> Raids {target.name}: its garrison meets you at your own {supply} Supply, at the table or off it. Win and you take {raidShards(c, supply)} Umbra Shards, see all round it, and its garrison is {Math.round(raidCut(c, supply) * 100)}% weaker (one raid&apos;s cut a round). It grows back {Math.round(RAID.regrow * 100)}% for each round nobody attacks it. The sector stays theirs.</>;
  }
  const underdog = underdogXp(rating, supply);
  return (
    <><span className="tag red">Attack</span> Fights for {target.name}: a battle against {rating !== undefined ? `its ${rating} Supply AI garrison` : target.owner ? factionName(c, target.owner) : 'its AI garrison'}, at the table
      {zoneOn ? <> or as a {tapWords ? <WarWord say="Zone battle">zone battle</WarWord> : 'zone battle'}</>
        : !overrunBlock(target, f, c) ? <> or as a {tapWords ? <WarWord say="Quick battle">quick battle</WarWord> : 'quick battle'}</> : ''}, once you lock in. Win and it moves in{target.type === 'empty' && !target.owner ? ', and the space is yours: a space station' : ''}.
      {underdog > 0 && <> Outnumbered: each unit that fights gets +{underdog} XP on a win.</>}
      {!parsed.apart && factionForces(state.forces, f.nexus!.factionId).length > 1 && <> If another of your faction&apos;s detachments attacks it too, they muster: one army, and all move in on a win.</>}</>
  );
}

/** The marks an attack can carry: raid (a garrison well over you), fight apart (no muster), ally (a set piece). */
export function OrderMarks({ c, f, pick, onPick }: { c: Campaign; f: Force; pick: string; onPick: (pick: string) => void }) {
  const { state } = useStore();
  const read = readOrder(c, f, pick);
  if (read.kind !== 'attack') return null;
  const { target } = read;
  const parsed = parsePick(pick);
  const rating = aiDefended(target) ? ratingFor(target, f.nexus!.factionId, c) : undefined;
  const supply = supplyLimit(f);
  return (
    <div className="order-marks small">
      {rating !== undefined && (raidOffered(rating, supply) || parsed.raid) && (
        <label data-tip={`Its ${rating} Supply garrison is well over your ${supply}. A raid fights it at your size: you can't take the sector, but you weaken it`}>
          <select value={parsed.raid ? 'raid' : 'full'} onChange={(e) => onPick(withMark(pick, 'raid', e.target.value === 'raid'))}>
            <option value="full">Full attack ({rating} Supply garrison{underdogXp(rating, supply) ? `, +${underdogXp(rating, supply)} XP on a win` : ''})</option>
            <option value="raid">Raid (garrison at your {supply} Supply)</option>
          </select>
        </label>
      )}
      {factionForces(state.forces, f.nexus!.factionId).length > 1 && (
        <label data-tip="Two of your faction's detachments attacking one sector the same way fight it as one army (a muster). Tick this to fight alone">
          <input type="checkbox" checked={parsed.apart} onChange={(e) => onPick(withMark(pick, 'apart', e.target.checked))} /> Fight apart, not in a muster
        </label>
      )}
      {setPiece(target) && aiDefended(target) && (
        <label data-tip="If another faction attacks this set piece too: ally with them (they must tick it too) and fight the garrison together, or it's a 3-way battle">
          <input type="checkbox" checked={parsed.allied} onChange={(e) => onPick(withMark(pick, 'allied', e.target.checked))} /> Ally with another faction attacking it
        </label>
      )}
    </div>
  );
}
