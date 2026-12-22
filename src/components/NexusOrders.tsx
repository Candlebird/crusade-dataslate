import { useEffect, useState, type ReactNode } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign, Force } from '../model/types';
import { detachmentName } from '../rules/detachments';
import { aiDefended, ratingFor } from '../rules/difficulty';
import { raidCut } from '../rules/fieldCap';
import { currentRound, factionName } from '../rules/nexus';
import { moveOf, moveTargets, positionOf } from '../rules/movement';
import { HOLD, attackPick, hasMoved, pickBase, pickSector, beforeMoves, digsIn, replaceMovedOrder, foughtFor, revealOrders, roundStart, type PlayerOrders } from '../rules/orders';
import { nowIso } from '../model/factory';
import { autoRounds, roundEndsAt } from '../rules/rounds';
import { timeLeft } from '../model/date';
import { standingEffects } from '../rules/standing';
import { callMeeting, meetingBattle, meetingState, meetings, settleMeeting, unsettleMeeting, type Meeting } from '../rules/meetings';
import type { AutoResult } from '../rules/autoBattle';
import type { TrackedBattle } from '../rules/tracker';
import AutoBattleModal from './AutoBattleModal';
import ZoneFight, { useZoneBattles } from './ZoneFight';
import { attackTableOnly } from '../rules/zone/eligible';
import { siegeOf } from '../rules/sieges';
import { go, href } from '../route';
import { attackBattle, attackSupply, overrunBlock } from '../rules/overrun';
import { Panel, confirmAction, toast } from './ui';
import { Icon } from './Icon';
import { OrderMarks, OrderMeans, errorText, lockedIn, useMyOrders, useSealedOrders, type Firebase } from './sealedOrders';

export { lockedIn, useSealedOrders };

/** A short line near the top of the campaign page: how many detachments have locked in orders, and whose. It never shows the picks.
 *  `byFaction` (the players' view): one row per faction instead, yes or no. */
export function OrdersLockStrip({ c, byFaction }: { c: Campaign; byFaction?: boolean }) {
  const { state } = useStore();
  const { current, revealed, declared } = useSealedOrders(c);
  if (!current || revealed) return null;
  const { expected, isDeclared } = lockedIn(c, state.forces, declared, current.round);
  if (!expected.length) return null;
  if (byFaction) {
    // Only factions with detachments to declare for; the AI and empty factions don't pick orders.
    const rows = c.factions.flatMap((x) => {
      const own = expected.filter((f) => f.nexus!.factionId === x.id);
      return own.length ? [{ id: x.id, name: x.name, locked: own.every(isDeclared) }] : [];
    });
    const n = rows.filter((r) => r.locked).length;
    return (
      <div className="panel small lock-rows">
        <b><Icon name="l:lock" /> Sealed orders locked in: {n} of {rows.length} faction{rows.length === 1 ? '' : 's'}</b>
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <span>{r.name}</span>
              {r.locked
                ? <span className="tag green"><Icon name="l:check" /> Locked in</span>
                : <span className="tag" data-tip="Still picking">… Not yet</span>}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const done = expected.filter(isDeclared).length;
  return (
    <div className="panel row small" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
      <b><Icon name="l:lock" /> Orders locked in: {done} of {expected.length}</b>
      {expected.map((f) => (
        <span key={f.id} className={`tag${isDeclared(f) ? ' green' : ''}`} data-tip={isDeclared(f) ? 'Locked in' : 'Still picking'}>
          {isDeclared(f) ? <Icon name="l:check" /> : '…'} {detachmentName(c, state.forces, f)}
        </span>
      ))}
    </div>
  );
}

/** Sealed orders: every player picks a move, an attack or a hold per detachment, then locks them in and fights their battles.
 *  `onMap`: the map above takes the orders (SquadTray), so this panel only follows them. */
export default function OrdersPanel({ c, onMap }: { c: Campaign; onMap?: boolean }) {
  const { state } = useStore();
  const cloud = useCloud();
  const { fb, online, round, current, revealed, declared, counting, mine, own, locked, idle, label, fail, pickFor, pick, lockIn } = useMyOrders(c);

  const ends = autoRounds(c) ? roundEndsAt(c) : undefined;
  const endsIn = ends && <span data-tip={`The round ends on its own then: orders not locked in by then don't count`}>ends in {timeLeft(ends.getTime() - Date.now())}</span>;
  const status = round && round.campaignId === c.id && <span className="muted small">Round {currentRound(c)}{revealed ? ' · revealed' : ' · open'}{endsIn && <> · {endsIn}</>}</span>;
  // Every state renders in the same collapsible panel.
  const panel = (body: ReactNode) => <Panel id="campaign.orders" title="Sealed orders" extra={status}>{body}</Panel>;
  if (!online || !cloud.email) return panel(<p className="muted small">Before each game every detachment secretly picks a move, an attack or a hold. The orders live in the cloud: sign in to declare yours.</p>);
  if (round === undefined || !fb) return panel(<p className="muted small">Loading orders…</p>);

  if (!current) {
    return panel(
      <p className="muted small">
        Each round, every detachment picks a sector in reach to move to or attack, or holds. The orders open on their own as the round begins…
      </p>
    );
  }

  const { expected, isDeclared, waiting } = lockedIn(c, state.forces, declared, current.round);
  const sectorName = (id: string) => c.sectors.find((s) => s.id === id)?.name ?? 'Deleted sector';

  const reveal = () => {
    const who = waiting.map(label).join(', ');
    if (!confirmAction(`Reveal everyone's orders now?${waiting.length ? ` ${who} ${waiting.length === 1 ? "hasn't" : "haven't"} locked in: what ${waiting.length === 1 ? 'it has' : 'they have'} picked so far counts.` : ''} Nobody can change their orders after this.`)) return;
    fb.setRound({ ...current, revealed: true }).then(() => toast('Orders revealed.'), fail('reveal the orders'));
  };

  return panel(
    <>
      {!locked && onMap && mine.length > 0 && (
        <p className="small">
          {idle.length ? <><b>{idle.length}</b> of your {mine.length} detachment{mine.length === 1 ? '' : 's'} still {idle.length === 1 ? 'needs' : 'need'} an order.</> : <>Every detachment has its orders: lock them in.</>}{' '}
          <button className="small" onClick={() => document.getElementById('sector-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Give orders on the map</button>
        </p>
      )}
      {!locked && !(onMap && mine.length > 0) && (
        <>
          <p className="muted small">
            Your picks are sealed: only you see them, and you can change them until you lock them in. Locking in is final: your moves are
            made on the map and your attacks are ready to fight straight away.{ends && <> The round ends on its own on {ends.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}: orders not locked in by then don&apos;t count.</>}
          </p>
          {mine.length === 0 && <p className="muted small">Link a force to a faction to declare its orders.</p>}
          {mine.map((f) => {
            const at = positionOf(c, f);
            const { move, why } = moveOf(c, f);
            const siege = siegeOf(c, f.id);
            if (siege) return (
              <div key={f.id} className="field">
                <span>{label(f)} <span className="muted small">at {at?.name ?? '—'}</span></span>
                <span className="small"><span className="tag red"><Icon name="g:camping-tent" /> Pinned</span> Besieging <b>{sectorName(siege.sectorId)}</b> until round {siege.until}: it attacks again this round and can't move. Play the battle at the table to end it.</span>
              </div>
            );
            const picked = pickFor(f);
            return (
              <OrderPicker
                key={f.id}
                head={<span>{label(f)} <span className="muted small" data-tip={why.join(', ')}>at {at?.name ?? '—'}, moves {move}</span></span>}
                picked={picked}
                onPick={(v) => pick(f.id, v)}
                {...targetOptions(c, f)}
                means={(kind) => <OrderMeans c={c} f={f} pick={picked} kind={kind} />}
                marks={<OrderMarks c={c} f={f} pick={picked} onPick={(v) => pick(f.id, v)} />}
              />
            );
          })}
          {mine.length > 0 && (
            <div className="row" style={{ marginTop: 8 }}>
              <button className="primary" onClick={lockIn} data-tip="Final: your moves are made and your attacks open to fight"><Icon name="l:lock" /> Lock in orders</button>
            </div>
          )}
        </>
      )}
      {locked && (() => {
        // Locked in (or revealed): no more picking this round; say which of theirs sat it out.
        return mine.length > 0 && (
          <p className="small">
            {own?.locked ? <><span className="tag green"><Icon name="l:lock" /> Locked in</span> Your orders are final: fight your attacks below. </> : <>These orders are revealed and closed. </>}
            The next orders open when the round ends{ends ? ` (${ends.toLocaleDateString(undefined, { weekday: 'long' })})` : ''}.
            {idle.length > 0 && <> {idle.map(label).join(' and ')} didn&apos;t declare, so {idle.length === 1 ? 'it stays' : 'they stay'} where {idle.length === 1 ? 'it is' : 'they are'}.</>}
          </p>
        );
      })()}
      {!revealed && (
        <>
          <h3>Who has locked in</h3>
          {expected.length === 0 ? <p className="muted small">No forces are linked to factions yet.</p> : (
            <div className="row">
              {expected.map((f) => <span key={f.id} className={`tag${isDeclared(f) ? ' green' : ''}`} data-tip={isDeclared(f) ? 'Locked in' : 'Still picking'}>{isDeclared(f) ? <Icon name="l:check" /> : '…'} {label(f)}</span>)}
            </div>
          )}
        </>
      )}
      {(locked || cloud.isGm) && (
        <>
          <h3>Orders locked in this round</h3>
          <RevealedOrders c={c} orders={counting} round={current.round} gm={cloud.isGm} fb={fb} />
        </>
      )}
      {cloud.isGm && !revealed && (
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={reveal} data-tip="GM: close the orders now and count everyone's picks, locked in or not">Reveal everyone's orders now</button>
        </div>
      )}
    </>
  );
}

type OrderKind = '' | 'hold' | 'move' | 'attack';
type OrderTarget = { id: string; text: string };

/** A detachment's move and attack targets as dropdown entries (`at`: the campaign as it stood for the order). */
function targetOptions(c: Campaign, f: Force, at: Campaign = c): { moves: OrderTarget[]; attacks: OrderTarget[] } {
  const { moves, attacks } = moveTargets(at, f);
  const fx = (id: string) => {
    const t = standingEffects(c, id, f.nexus!.factionId);
    return t.length ? ` · ${t.join(' · ')}` : '';
  };
  return {
    moves: moves.map((s) => ({ id: s.id, text: `${s.name} (${s.owner ? factionName(c, s.owner) : 'empty space'})${fx(s.id)}` })),
    attacks: attacks.map((s) => {
      const r = aiDefended(s) ? ratingFor(s, f.nexus!.factionId, c) : undefined;
      return { id: attackPick(s, f.nexus!.factionId), text: `${s.name} (${!s.owner && s.type === 'empty' ? 'empty space' : factionName(c, s.owner)})${r !== undefined ? ` — ${r} Supply` : ''}${overrunBlock(s, f, c) ? '' : ' · ⚡ can overrun'}` };
    }),
  };
}

/** One detachment's sealed order: first the kind of order, then (for a move or an attack) where. Two boxes so a move can't be picked by mistake for an attack. */
function OrderPicker({ head, picked: full, onPick, moves, attacks, means, marks, lockTip = 'Saved and sealed: you can change it until you lock in' }: {
  head: ReactNode;
  /** Raid / fight apart / ally choices for an attack. */
  marks?: ReactNode;
  lockTip?: string;
  picked: string;
  onPick: (target: string) => void;
  moves: OrderTarget[];
  attacks: OrderTarget[];
  means: (kind: OrderKind) => ReactNode;
}) {
  // The target lists name the plain attack; raid/apart/ally marks ride on top of it.
  const picked = full === HOLD ? full : pickBase(full);
  const kindOf = (p: string): OrderKind => p === HOLD ? 'hold' : attacks.some((s) => s.id === p) ? 'attack' : moves.some((s) => s.id === p) ? 'move' : '';
  const [kind, setKind] = useState<OrderKind>(kindOf(picked));
  // A saved pick (here or from another device) sets the kind; an empty one leaves a half-made choice alone.
  useEffect(() => {
    const k = kindOf(picked);
    if (k) setKind(k);
  }, [picked]);
  const chooseKind = (k: OrderKind) => {
    setKind(k);
    if (k === 'hold') onPick(HOLD);
    else if (kindOf(picked) !== k && picked) onPick('');
  };
  const targets = kind === 'move' ? moves : kind === 'attack' ? attacks : [];
  return (
    <div className="order-field">
      {head}
      <div className="order-picks">
        <label>
          <span>Order</span>
          <select value={kind} onChange={(e) => chooseKind(e.target.value as OrderKind)}>
            <option value="">— Not declared —</option>
            <option value="hold">Hold: stay put, no battle</option>
            <option value="move" disabled={!moves.length}>Move: go to a free or friendly sector, no battle{moves.length ? '' : ' (none in reach)'}</option>
            <option value="attack" disabled={!attacks.length}>Attack: fight a battle to take a sector{attacks.length ? '' : ' (none in reach)'}</option>
          </select>
        </label>
        {(kind === 'move' || kind === 'attack') && (
          <label>
            <span>{kind === 'move' ? 'Move to' : 'Attack'}</span>
            <select className={kind === 'attack' ? 'order-attack' : undefined} value={kindOf(picked) === kind ? picked : ''} onChange={(e) => onPick(e.target.value)}>
              <option value="">{kind === 'move' ? '— Pick where to move —' : '— Pick a sector to attack —'}</option>
              {targets.map((s) => <option key={s.id} value={s.id}>{s.text}</option>)}
            </select>
          </label>
        )}
      </div>
      {kind === 'attack' && marks}
      <span className={`order-means${picked ? '' : ' muted'}`}>
        {picked && <span className="tag" data-tip={lockTip}><Icon name="l:check" /> Saved</span>} {means(kind)}
      </span>
    </div>
  );
}

function RevealedOrders({ c, orders, round, gm, fb }: { c: Campaign; orders: PlayerOrders[]; round: number; gm: boolean; fb: Firebase }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  // Orders are read against the map as it stood when the round began; locked-in moves are made as they come (NexusAuto).
  const start = roundStart(c, round);
  const { attacks, moves, holds } = revealOrders(start, orders, round, state.forces);
  const met = meetings(start, { moves }, state.forces);
  const waitsOn = (forceId: string) => met.some((m) => m.sides.includes(forceId) && ['open', 'fight'].includes(meetingState(c, m, round)));
  const who = (factionId: string, forceId?: string) => {
    const f = forceId && state.forces.find((x) => x.id === forceId);
    return f ? detachmentName(c, state.forces, f) : factionName(c, factionId);
  };
  const dug = (forceId?: string) => {
    const f = forceId && state.forces.find((x) => x.id === forceId);
    return !!f && digsIn(c, f);
  };
  const sectorName = (id: string) => c.sectors.find((s) => s.id === id)?.name ?? 'Deleted sector';
  // Off the table: set the attack up on the tracker for its auto-battle; finishing it there logs it like any battle.
  const zoneOn = useZoneBattles();
  // A zone battle is set up on the tracker too, so it's finished and logged there like any battle.
  const zoneBattle = (a: (typeof attacks)[number]) => {
    if (state.battle) return toast('A battle is already on the tracker. Finish or discard it first.');
    update((s) => void (s.battle = attackBattle(c, a, s.forces, s.books, s.settings)));
    go(href.tracker());
    toast('On the tracker: press Zone battle to fight it.');
  };
  const autoBattle = (a: (typeof attacks)[number]) => {
    if (state.battle) return toast('A battle is already on the tracker. Finish or discard it first.');
    update((s) => void (s.battle = attackBattle(c, a, s.forces, s.books, s.settings)));
    go(href.tracker());
    toast('On the tracker: press ⚡ Auto-battle, then finish to log it.');
  };
  const adjust = gm && <AdjustOrders c={c} orders={orders} round={round} fb={fb} />;
  if (!attacks.length && !moves.length && !holds.length) return <><p className="muted small">Nobody declared this round.</p>{adjust}</>;
  return (
    <>
      {moves.map((m) => {
        const moved = hasMoved(c, m.forceId, round);
        return (
          <div key={m.forceId} className="list-item small">
            <span className="grow">
              <b>{who(m.factionId, m.forceId)}</b> moves to <b>{sectorName(m.sectorId)}</b>
              {!moved && m.flags.map((f) => <span key={f} className="tag" style={{ marginLeft: 6 }}><Icon name="g:hazard-sign" /> {f}</span>)}
            </span>
            {moved ? <span className="tag green"><Icon name="l:check" /> {c.positions?.[m.forceId]?.sectorId === m.sectorId ? 'Moved' : 'Done'}</span>
              : waitsOn(m.forceId) ? <span className="tag" data-tip="It moves once the meeting engagement is settled">… Meeting first</span>
              : <span className="tag" data-tip="Its player's device (or the GM's) makes the move">… Moving</span>}
          </div>
        );
      })}
      {met.map((m) => <MeetingRow key={m.key} c={c} m={m} round={round} gm={gm} who={(id) => who('', id)} sectorName={sectorName} />)}
      {attacks.map((a) => {
        const fought = foughtFor(c, a, currentRound(c)); // games are logged by campaign round, not by orders #
        const sector = c.sectors.find((s) => s.id === a.sectorId);
        const force = state.forces.find((f) => f.id === a.forceId);
        const ids = a.forceIds ?? (a.forceId ? [a.forceId] : []);
        const muster = ids.length > 1;
        const supply = attackSupply(a, state.forces);
        const block = sector ? overrunBlock(sector, force, c, { supply, raid: a.raid, muster }) : 'the sector is gone';
        const mine = gm || (!!cloud.email && ids.some((id) => state.forces.find((f) => f.id === id)?.owner === cloud.email));
        // The battle is for its sides to start: the attackers, the defending faction's players (and the GM).
        const defends = !!cloud.email && state.forces.some((f) => f.owner === cloud.email && f.nexus?.factionId === a.defender);
        return (
          <div key={`${a.forceId ?? a.factionId}${a.raid ? ':raid' : ''}`} className="list-item small">
            <span className="grow">
              <b>{muster ? ids.map((id) => who(a.factionId, id)).join(' + ') : who(a.factionId, a.forceId)}</b> {a.raid ? 'raids' : 'attacks'} <b>{sectorName(a.sectorId)}</b> ({factionName(c, a.defender)})
              {muster && <span className="tag" style={{ marginLeft: 6 }} data-tip={`A muster: ${supply} Supply between them`}><Icon name="g:crossed-swords" /> Muster</span>}
              {a.raid && <span className="tag red" style={{ marginLeft: 6 }} data-tip={`The garrison meets the raiders at their ${supply} Supply; a win cuts it ${Math.round(raidCut(c, supply) * 100)}%`}>Raid</span>}
              {!fought && a.flags.map((f) => <span key={f} className="tag" style={{ marginLeft: 6 }}><Icon name="g:hazard-sign" /> {f}</span>)}
            </span>
            {fought ? (
              <span className="tag green" data-tip={fought.notes || undefined}><Icon name="l:check" /> Fought: {fought.winner ? `${factionName(c, fought.winner)} won` : 'a draw'}</span>
            ) : (
              <span className="row" style={{ gap: 4 }}>
                {(mine || defends) && <a className="btn" href={href.tracker(a.sectorId, a.factionId, muster ? ids : a.forceId, a.raid)}><Icon name="g:crossed-swords" /> Start battle</a>}
                {siegeOf(c, a.forceId) && mine && (
                  <button className="small" data-tip="Call the siege off: the detachment is free to move from the next orders" onClick={() => {
                    if (!confirmAction('Lift the siege? The attack is called off.')) return;
                    update((s) => {
                      if (!s.campaign) return;
                      s.campaign.sieges = (s.campaign.sieges ?? []).filter((x) => x.forceId !== a.forceId);
                      s.campaign.updatedAt = nowIso();
                    });
                  }}>Lift siege</button>
                )}
                {zoneOn ? (() => {
                  const why = attackTableOnly(c, a, state.forces);
                  return mine && <button className="small" disabled={!!why} onClick={() => zoneBattle(a)}
                    data-tip={why ? `${why}: it opens a siege until it's played` : 'Fight it as a zone battle, giving the orders yourself or watching the AI. Fight it this round or the attack lapses'}><Icon name="g:crossed-swords" /> Zone battle</button>;
                })() : !block && mine ? (
                  <button className="small" onClick={() => autoBattle(a)} data-tip="The garrison is small enough to auto-battle instead of playing at the table. It can still go wrong."><Icon name="g:power-lightning" /> Overrun</button>
                ) : gm && sector ? (
                  <button className="small" onClick={() => autoBattle(a)} data-tip={`GM fallback for an attack nobody can play at the table (no overrun: ${block})`}><Icon name="g:perspective-dice-six-faces-six" /> Auto-battle</button>
                ) : null}
              </span>
            )}
          </div>
        );
      })}
      {holds.map((h) => (
        <div key={h.forceId ?? h.factionId} className="list-item small"><span className="grow"><b>{who(h.factionId, h.forceId)}</b> holds{dug(h.forceId) && <span className="tag" style={{ marginLeft: 6 }} data-tip="If its sector is attacked this round, it fights and picks the deployment"><Icon name="g:trench-spade" /> Dug in</span>}</span></div>
      ))}
      {adjust}
    </>
  );
}

/**
 * GM only, after the reveal: change any detachment's order (a player picked a move meaning an attack, say). It's saved
 * over the player's order; if the detachments were already moved, the changed one goes back to where it started first.
 */
function AdjustOrders({ c, orders, round, fb }: { c: Campaign; orders: PlayerOrders[]; round: number; fb: Firebase }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const [open, setOpen] = useState(false);
  const sectorName = (id: string) => c.sectors.find((s) => s.id === id)?.name ?? 'Deleted sector';
  if (!open) return (
    <div className="row" style={{ marginTop: 8 }}>
      <button className="small" onClick={() => setOpen(true)} data-tip="Change a detachment's order after the reveal"><Icon name="l:pencil" /> Adjust orders</button>
    </div>
  );
  const forces = state.forces
    .filter((f) => f.nexus && c.factions.some((x) => x.id === f.nexus!.factionId))
    .sort((a, b) => factionName(c, a.nexus!.factionId).localeCompare(factionName(c, b.nexus!.factionId)) || a.name.localeCompare(b.name));
  return (
    <div className="order-adjust">
      <div className="row">
        <h3 className="grow">Adjust orders</h3>
        <button className="small" onClick={() => setOpen(false)}>Done</button>
      </div>
      <p className="muted small">
        GM only: change what a detachment was ordered to do this round. It's saved over the player's order, locked in.
        {' A detachment that has already moved goes back to where it started, and a new move is made straight away.'}
      </p>
      {forces.map((f) => {
        const fid = f.nexus!.factionId;
        // Whose orders hold this detachment's pick: the player who declared it, else its owner (or the GM's own).
        const doc = orders.find((o) => o.round === round && (f.id in o.picks || fid in o.picks))
          ?? orders.find((o) => o.round === round && o.email === (f.owner ?? cloud.email));
        const email = doc?.email ?? f.owner ?? cloud.email;
        const picks = doc?.picks ?? {};
        const picked = picks[f.id] ?? picks[fid] ?? '';
        const label = detachmentName(c, state.forces, f);
        const siege = siegeOf(c, f.id);
        if (siege) return (
          <div key={f.id} className="order-field">
            <span>{label}</span>
            <span className="muted small"><Icon name="g:camping-tent" /> Besieging {sectorName(siege.sectorId)}: lift the siege above to give it another order.</span>
          </div>
        );
        const at = beforeMoves(c, f, round);
        const from = positionOf(at, f);
        const save = (v: string) => {
          if (!email) return void toast('Nobody to save this order for: give the force an owner.', 'error');
          const next = { ...picks };
          delete next[fid];
          if (v) next[f.id] = v;
          else delete next[f.id];
          // The GM's correction counts: it's saved locked in.
          fb.saveOrders(email, round, next, true).then(() => {
            update((s) => {
              if (!s.campaign) return;
              const before = JSON.stringify([s.campaign.positions, s.campaign.movedFrom]);
              replaceMovedOrder(s.campaign, f, v, round);
              if (JSON.stringify([s.campaign.positions, s.campaign.movedFrom]) !== before) s.campaign.updatedAt = nowIso();
            });
            toast(`${label}'s order changed.`);
          }, (err: unknown) => toast(`Couldn't change the order: ${errorText(err)}`, 'error'));
        };
        const means = (kind: OrderKind) => !picked
          ? (kind === 'move' || kind === 'attack' ? <>Pick a sector.</> : <>No order: it stays where it is.</>)
          : picked === HOLD ? <>Holds at {from?.name ?? 'its sector'}.</>
          : kind === 'attack' ? <><span className="tag red">Attack</span> Attacks {sectorName(pickSector(picked))}.</>
          : <><span className="tag">Move</span> Moves to {sectorName(picked)}.</>;
        return (
          <OrderPicker
            key={f.id}
            head={<span>{label} <span className="muted small">{email && email !== f.owner ? `declared by ${email}, ` : ''}from {from?.name ?? '—'}</span></span>}
            picked={picked}
            onPick={save}
            {...targetOptions(c, f, at)}
            means={means}
            lockTip="The order as it stands now"
          />
        );
      })}
    </div>
  );
}

const HOW: Record<Meeting['how'], string> = { same: 'both move into', swap: 'pass each other on the way to', onto: 'runs into the other at' };

/**
 * Two factions' detachments run into each other on open ground: each side's player (or the GM) picks Fight or Pass.
 * Both pass and they pass by; either fights and they play it at the table or on the auto-battle, the winner takes the hex.
 */
function MeetingRow({ c, m, round, gm, who, sectorName }: {
  c: Campaign; m: Meeting; round: number; gm: boolean; who: (forceId: string) => string; sectorName: (id: string) => string;
}) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const [auto, setAuto] = useState<TrackedBattle | null>(null);
  const [zone, setZone] = useState<TrackedBattle | null>(null);
  const zoneOn = useZoneBattles();
  const zoneId = `meet-${round}-${m.key}`;
  const zoneSaved = state.zoneSaves?.some((z) => z.id === zoneId);
  const status = meetingState(c, m, round);
  const calls = c.meetings?.round === round ? c.meetings.calls[m.key] ?? {} : {};
  const result = c.meetings?.round === round ? c.meetings.results[m.key] : undefined;
  const force = (id: string) => state.forces.find((f) => f.id === id);
  const mine = (id: string) => gm || (!!cloud.email && force(id)?.owner === cloud.email);
  const either = m.sides.some(mine);
  const edit = (fn: (c: Campaign) => void) => update((s) => {
    if (!s.campaign) return;
    fn(s.campaign);
    s.campaign.updatedAt = nowIso();
  });
  const settle = (winner: string, how: string, stories: string[] = []) => {
    edit((x) => settleMeeting(x, round, m.key, winner, stories));
    toast(`${how}: ${winner ? `${who(winner)} wins and takes ${sectorName(m.sectorId)}` : 'a draw, both stay put'}.`);
  };
  const applyAuto = (r: AutoResult, stories: string[]) => settle(r.winner === 'A' ? m.sides[0] : r.winner === 'B' ? m.sides[1] : '', 'Auto-battle', stories);
  const stories = c.meetings?.round === round ? c.meetings.stories?.[m.key] ?? [] : [];
  const [a, b] = m.sides;
  return (
    <div className="list-item small" style={{ flexWrap: 'wrap' }}>
      <span className="grow">
        <Icon name="g:crossed-swords" /> <b>{who(a)}</b> and <b>{who(b)}</b> {HOW[m.how]} <b>{sectorName(m.sectorId)}</b>
        {status !== 'settled' && m.sides.map((id) => (
          <span key={id} className="tag" style={{ marginLeft: 6 }}>{who(id)}: {calls[id] === 'fight' ? <><Icon name="g:crossed-swords" /> Fight</> : calls[id] === 'pass' ? <><Icon name="l:redo-2" /> Pass</> : '…'}</span>
        ))}
      </span>
      {status === 'settled' ? (
        <>
          <span className="tag green"><Icon name="l:check" /> {result ? `${who(result)} won: ${who(result === a ? b : a)} falls back` : 'A draw: both stay put'}</span>
          {gm && <button className="small" onClick={() => edit((x) => unsettleMeeting(x, round, m.key))}>Undo</button>}
          {stories.map((x) => <div key={x} className="muted" style={{ flexBasis: '100%' }}><Icon name="g:quill-ink" /> {x}</div>)}
        </>
      ) : status === 'passed' ? (
        <span className="tag"><Icon name="l:redo-2" /> They pass by</span>
      ) : null}
      {status !== 'settled' && m.sides.filter(mine).map((id) => (
        <span key={id} className="row" style={{ gap: 4 }}>
          {m.sides.filter(mine).length > 1 && <span className="muted">{who(id)}:</span>}
          <button className={calls[id] === 'fight' ? 'primary small' : 'small'} onClick={() => edit((x) => callMeeting(x, round, m.key, id, 'fight'))}>Fight</button>
          <button className={calls[id] === 'pass' ? 'primary small' : 'small'} onClick={() => edit((x) => callMeeting(x, round, m.key, id, 'pass'))}>Pass</button>
        </span>
      ))}
      {status === 'fight' && either && (
        <span className="row" style={{ gap: 4 }}>
          {zoneOn ? (
            <button className="small" onClick={() => {
              const t = meetingBattle(c, m, state.forces, state.settings);
              // You give your own side's orders; the AI plays the other (or the GM plays both).
              t.sides.forEach((x, i) => { if (m.sides[i] && !mine(m.sides[i])) x.ai = true; });
              setZone(t);
            }} data-tip={zoneSaved ? 'Pick the zone battle up where you left it' : 'Fight it as a zone battle: the winner takes the hex, and the forces keep no losses'}>
              <Icon name="g:crossed-swords" /> {zoneSaved ? 'Resume zone battle' : 'Zone battle'}</button>
          ) : <button className="small" onClick={() => setAuto(meetingBattle(c, m, state.forces, state.settings))}><Icon name="g:power-lightning" /> Auto-battle</button>}
          {m.sides.map((id) => <button key={id} className="small" data-tip="Played at the table" onClick={() => settle(id, 'At the table')}>{who(id)} won</button>)}
          <button className="small" data-tip="Played at the table" onClick={() => settle('', 'At the table')}>Draw</button>
        </span>
      )}
      {zone && (
        <ZoneFight id={zoneId} title={`${who(a)} meets ${who(b)}`} tracked={zone} ctx={{ kind: 'meeting', key: m.key }} onClose={() => setZone(null)}
          stakes="Only the outcome counts: the winner takes the hex and the loser falls back to its nearest sector. The forces keep no losses and earn no XP."
          onApply={(z) => {
            const w = z.result?.winner;
            const team = w === undefined || w === 'draw' ? '' : z.teams[w];
            const ix = zone.sides.findIndex((x) => x.team === team);
            settle(ix >= 0 ? m.sides[ix] : '', 'Zone battle', z.result ? [z.result.why] : []);
          }} />
      )}
      {auto && (
        <AutoBattleModal b={auto} onClose={() => setAuto(null)} onApply={applyAuto}
          set={(fn) => setAuto((x) => { if (!x) return x; const y = structuredClone(x); fn(y); return y; })}
          applyNote="The winner takes the hex; the loser falls back to its nearest sector. The forces keep no losses." />
      )}
    </div>
  );
}
