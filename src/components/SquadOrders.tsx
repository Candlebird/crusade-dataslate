// Giving sealed orders on the map: the tray of your detachments above it, the orders drawn on it, and the picked one's order beside it.
import { WarWord } from './WarWord';
import type { Campaign, Force, Sector } from '../model/types';
import { aiDefended, ratingFor } from '../rules/difficulty';
import { isPlaced, hexCorners, toPixel, type Hex } from '../rules/hexmap';
import { factionColor, factionName } from '../rules/nexus';
import { moveOf, positionOf } from '../rules/movement';
import { HOLD, foughtFor } from '../rules/orders';
import { readOrder, type OrderChoice } from '../rules/orderMap';
import { siegeOf } from '../rules/sieges';
import { emblemLayers } from '../model/emblem';
import { EmblemBadge } from './Emblem';
import { Icon, SvgIcon } from './Icon';
import { OrderMarks, OrderMeans, type MyOrders } from './sealedOrders';

export type Choices = Map<string, OrderChoice>;

const sectorOf = (c: Campaign, id: string) => c.sectors.find((s) => s.id === id);

/** An order in a few words, for a card. */
function orderLine(c: Campaign, f: Force, orders: MyOrders): { text: string; kind: 'none' | 'hold' | 'move' | 'attack' | 'pinned' } {
  const siege = siegeOf(c, f.id);
  if (siege) return { text: `Pinned: besieging ${sectorOf(c, siege.sectorId)?.name ?? 'a sector'}`, kind: 'pinned' };
  const read = readOrder(c, f, orders.pickFor(f));
  switch (read.kind) {
    case 'hold': return { text: 'Holds here', kind: 'hold' };
    case 'move': return { text: `Moves to ${read.target.name}`, kind: 'move' };
    case 'attack': return { text: `Attacks ${read.target.name}`, kind: 'attack' };
    case 'lost': return { text: 'Out of reach: pick again', kind: 'none' };
    default: return { text: 'No order yet', kind: 'none' };
  }
}

const KIND_ICON = { hold: 'g:shield', move: 'l:arrow-right', attack: 'g:crossed-swords', pinned: 'g:camping-tent' } as const;

/** Your detachments, one card each, and Lock in: pick a card (or its sector on the map), then a lit sector. */
export function SquadTray({ c, orders, squad, onSquad }: { c: Campaign; orders: MyOrders; squad?: Force; onSquad: (f: Force) => void }) {
  const { mine, idle } = orders;
  const done = mine.length - idle.length;
  const pinned = squad && siegeOf(c, squad.id);
  return (
    <div className="squad-tray">
      <div className="squad-say" role="status">
        <b className="squad-count">{done} of {mine.length}</b>{' '}
        {squad
          ? pinned ? <>ordered. <b>{orders.label(squad)}</b> is pinned by its <WarWord say="Siege">siege</WarWord> and needs no order.</>
            : <>ordered. Where does <b>{orders.label(squad)}</b> go? <span className="say-move">blue moves</span>, <span className="say-attack">red attacks</span>.</>
          : idle.length ? <>ordered. Pick a <WarWord say="Detachment">detachment</WarWord>, then where it goes.</>
            : <>ordered. <WarWord say="Lock in orders">Lock in</WarWord> when you&apos;re happy.</>}
      </div>
      <div className="squad-cards">
        {mine.map((f) => {
          const line = orderLine(c, f, orders);
          const on = squad?.id === f.id;
          return (
            <button key={f.id} className={`squad-card is-${line.kind}${on ? ' on' : ''}`} aria-pressed={on} onClick={() => onSquad(f)}>
              {emblemLayers(f.emblem) ? <EmblemBadge emblem={f.emblem} size={30} /> : <span className="squad-face" style={{ background: factionColor(c, f.nexus!.factionId) }}><Icon name="g:barbute" /></span>}
              <span className="squad-text">
                <b>{orders.label(f)}</b>
                <span className="squad-order">{line.kind !== 'none' && <Icon name={KIND_ICON[line.kind]} />} {line.text}</span>
                <span className="squad-at">at {positionOf(c, f)?.name ?? 'no sector'}</span>
              </span>
            </button>
          );
        })}
      </div>
      <button className={`squad-lock${idle.length ? '' : ' primary'}`} onClick={orders.lockIn} data-tip="Final: your moves are made and your attacks open to fight">
        <Icon name="l:lock" /> Lock in
      </button>
    </div>
  );
}

/** The picked detachment beside the map: what its order means, the marks an attack can carry, and its targets as a list. */
export function SquadDetail({ c, f, orders, choices, onOrder, onSector }: {
  c: Campaign; f: Force; orders: MyOrders; choices: Choices; onOrder: (pick: string, choice?: OrderChoice) => void;
  /** Show a sector's own panel: the one it stands in. */
  onSector: (s: Sector) => void;
}) {
  const picked = orders.pickFor(f);
  const read = readOrder(c, f, picked);
  const { move, why } = moveOf(c, f);
  const siege = siegeOf(c, f.id);
  const here = positionOf(c, f);
  const bands = here ? (c.marauders ?? []).filter((m) => m.sectorId === here.id) : [];
  const list = (kind: 'move' | 'attack') => [...choices.values()].filter((o) => o[kind]).map((o) => {
    const s = o.sector;
    const r = kind === 'attack' && aiDefended(s) ? ratingFor(s, f.nexus!.factionId, c) : undefined;
    return (
      <button key={s.id} className={`squad-target is-${kind}${read.kind === kind && read.target.id === s.id ? ' on' : ''}`} onClick={() => onOrder(o[kind]!, o)}>
        <span>{s.name}</span>
        <span className="muted small">{!s.owner && s.type === 'empty' ? 'Empty space' : factionName(c, s.owner)}{r !== undefined && ` · ${r} Supply`}</span>
      </button>
    );
  });
  const moves = list('move'), attacks = list('attack');
  return (
    <div className="squad-detail">
      <h3>{orders.label(f)}</h3>
      <p className="muted small" data-tip={why.join(', ') || undefined}>At {here ? <button className="link" onClick={() => onSector(here)}>{here.name}</button> : 'no sector'}, moves {move}</p>
      {here && bands.length > 0 && <p className="small"><button className="link" onClick={() => { onSector(here); setTimeout(() => document.querySelector('.marauder-box')?.scrollIntoView({ block: 'nearest' })); }}><Icon name="g:hood" /> {bands.map((m) => m.name).join(' and ')} {bands.length > 1 ? 'bands are' : 'band is'} here: fight them</button></p>}
      {siege ? <p className="small">Besieging <b>{sectorOf(c, siege.sectorId)?.name}</b> until round {siege.until}. It attacks again this round and can&apos;t move. Play the battle at the table to end it.</p> : (
        <>
          <p className="small"><OrderMeans c={c} f={f} pick={picked} tapWords /></p>
          <OrderMarks c={c} f={f} pick={picked} onPick={(p) => orders.pick(f.id, p)} />
          <div className="row">
            <button className={picked === HOLD ? 'on' : ''} onClick={() => onOrder(HOLD)}><Icon name="g:shield" /> Hold here</button>
            {picked && <button onClick={() => orders.pick(f.id, '')}><Icon name="l:x" /> Clear order</button>}
          </div>
          {(moves.length > 0 || attacks.length > 0) && (
            <details className="squad-list" open>
              <summary>Where to? <span className="muted">{choices.size} in reach</span></summary>
              {attacks.length > 0 && <><h4>Attack</h4>{attacks}</>}
              {moves.length > 0 && <><h4>Move</h4>{moves}</>}
            </details>
          )}
        </>
      )}
    </div>
  );
}

/** Phones: the picked detachment over the foot of the map, since its own panel is further down. */
export function SquadBar({ c, f, orders, onHold, onMore, onClose }: { c: Campaign; f: Force; orders: MyOrders; onHold: () => void; onMore: (s: Sector) => void; onClose: () => void }) {
  const here = positionOf(c, f);
  return (
    <div className="order-ask squad-bar" role="group" aria-label={`Order for ${orders.label(f)}`}>
      <b className="grow">{orders.label(f)}</b>
      {!siegeOf(c, f.id) && <button className={orders.pickFor(f) === HOLD ? 'on' : ''} onClick={onHold}><Icon name="g:shield" /> Hold</button>}
      {here && <button onClick={() => onMore(here)} aria-label={`What you can do at ${here.name}`}>More here</button>}
      <button className="ghost" aria-label="Put the detachment down" onClick={onClose}><Icon name="l:x" /></button>
    </div>
  );
}

/** Open space takes a move or an attack (which claims it): ask which, over the foot of the map. */
export function AskOrder({ choice, onOrder, onClose }: { choice: OrderChoice; onOrder: (pick: string) => void; onClose: () => void }) {
  return (
    <div className="order-ask" role="group" aria-label={`Order for ${choice.sector.name}`}>
      <b>{choice.sector.name}</b>
      <button className="ask-move" onClick={() => onOrder(choice.move!)}><Icon name="l:arrow-right" /> Move there</button>
      <button className="ask-attack" onClick={() => onOrder(choice.attack!)}><Icon name="g:crossed-swords" /> Fight to claim it</button>
      <button className="ghost" aria-label="Cancel" onClick={onClose}><Icon name="l:x" /></button>
    </div>
  );
}

/** Your orders drawn over the map: where the picked detachment can go, and an arrow for each order. They are hidden from the others, so an
 *  exported picture must leave this layer out (HexMap's exportPng removes `.order-layer`). */
export function OrderLayer({ c, orders, squad, choices, size }: { c: Campaign; orders: MyOrders; squad?: Force; choices: Choices; size: number }) {
  const at = (s?: Sector) => (s && isPlaced(s) ? toPixel(s as Hex, size) : undefined);
  const here = squad && at(positionOf(c, squad));
  return (
    <g className="order-layer" pointerEvents="none">
      <defs>
        {(['move', 'attack'] as const).map((k) => (
          <marker key={k} id={`order-arrow-${k}`} viewBox="0 0 10 10" refX={7} refY={5} markerWidth={3.6} markerHeight={3.6} orient="auto">
            <path d="M0,0 L10,5 L0,10 z" className={`order-head is-${k}`} />
          </marker>
        ))}
      </defs>
      {squad && [...choices.values()].map((o) => {
        const p = at(o.sector);
        if (!p) return null;
        const kind = o.move && o.attack ? 'both' : o.attack ? 'attack' : 'move';
        return (
          <g key={o.sector.id} className={`order-lit is-${kind}`}>
            <polygon points={hexCorners(p.x, p.y, size - 2)} />
            <SvgIcon name={kind === 'attack' ? 'g:crossed-swords' : 'l:arrow-right'} x={p.x} y={p.y - 24} size={12} />
          </g>
        );
      })}
      {here && <polygon className="order-from" points={hexCorners(here.x, here.y, size - 2)} />}
      {orders.mine.map((f) => {
        const from = at(positionOf(c, f));
        if (!from) return null;
        const siege = siegeOf(c, f.id);
        const read = readOrder(c, f, orders.pickFor(f));
        // Locked in: the moves are made, so only the attacks still to fight are left to show.
        const target = siege ? sectorOf(c, siege.sectorId)
          : read.kind === 'attack' && !(orders.current && foughtFor(c, { factionId: f.nexus!.factionId, sectorId: read.target.id }, orders.current.round)) ? read.target
          : read.kind === 'move' && !orders.locked ? read.target : undefined;
        if (!target) {
          return read.kind === 'hold' && !orders.locked ? <SvgIcon key={f.id} name="g:shield" x={from.x - 4} y={from.y + 2} size={13} className="order-hold" /> : null;
        }
        const to = at(target);
        if (!to) return null;
        const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
        const ux = (to.x - from.x) / len, uy = (to.y - from.y) / len;
        const kind = !siege && read.kind === 'move' ? 'move' : 'attack';
        const line = { x1: from.x + ux * 14, y1: from.y + uy * 14, x2: to.x - ux * 15, y2: to.y - uy * 15 };
        return (
          <g key={f.id} className={`order-line is-${kind}`}>
            <line {...line} className="order-line-back" />
            <line {...line} markerEnd={`url(#order-arrow-${kind})`} />
          </g>
        );
      })}
      {orders.open && orders.mine.map((f) => {
        const p = at(positionOf(c, f));
        return p && <circle key={f.id} className={`order-mine${orders.idle.includes(f) ? ' idle' : ''}`} cx={p.x - 21} cy={p.y - 3} r={11} />;
      })}
    </g>
  );
}
