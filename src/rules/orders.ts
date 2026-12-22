import type { Campaign, CampaignEvent, Force, ForcePosition, Sector } from '../model/types';
import { frontier, hexDistance, isPlaced } from './hexmap';
import { PRODUCTION, homeChallengeBlock, stormed } from './nexus';
import { hasBuilding } from './production';
import { isOpen, positionOf, reach, setPosition } from './movement';
import { fallBack, meetingOutcomes, meetingState, meetings, settleMeeting } from './meetings';
import { siegeAttack, siegeOf } from './sieges';
import { aiDefended, setPiece } from './difficulty';

// Nexus Wars sealed orders: each player picks where their detachments move or what they attack this round (or holds).
// Nobody sees anyone else's picks until that player locks them in. Locking in is final: the player's moves are made on
// the map straight away (resolveMoves) and their attacks are theirs to fight. The GM can still reveal everyone's at once
// and correct an order. Each force linked to a faction is a detachment and declares its own order, within its reach on
// the map (movement.ts). The round ends on its own at the weekly rollover (rounds.ts roundDue); picks saved but not
// locked in by then are used as it ends (lateOrders.ts), though an attack nobody fought in time lapses
// unless it has to be played at the table: that one opens its siege.

export const HOLD = 'hold';

/** A pick that attacks open empty space (which could also just be walked into) carries this mark before the sector id. */
export const CLAIM = 'attack:';
/** Marks on an attack pick, before the sector id (any of them makes it an attack, even on open ground). */
export const PICK_MARKS = { raid: 'raid:', apart: 'apart:', allied: 'allied:' } as const;
export interface ParsedPick {
  sectorId: string;
  /** Marked `attack:` (on open ground it would otherwise be a move). Other marks make it an attack too: isAttackPick. */
  claim: boolean;
  /** A raid (rules/fieldCap.ts): the garrison matches the raiders, a win cuts it rather than taking the sector. */
  raid: boolean;
  /** Fight alone: don't muster with the faction's other detachments attacking the same sector. */
  apart: boolean;
  /** On a set piece another faction attacks too: fight it together as allies (both must say so), not 3-way. */
  allied: boolean;
}
/** Read a pick's marks and sector. */
export function parsePick(pick: string): ParsedPick {
  const out: ParsedPick = { sectorId: pick, claim: false, raid: false, apart: false, allied: false };
  for (let again = true; again;) {
    again = false;
    if (out.sectorId.startsWith(CLAIM)) { out.claim = true; out.sectorId = out.sectorId.slice(CLAIM.length); again = true; }
    for (const [k, mark] of Object.entries(PICK_MARKS))
      if (out.sectorId.startsWith(mark)) { out[k as keyof typeof PICK_MARKS] = true; out.sectorId = out.sectorId.slice(mark.length); again = true; }
  }
  return out;
}
/** Write a pick: the marks, then the attack mark (if any), then the sector id. */
export function makePick(p: Partial<ParsedPick> & { sectorId: string }): string {
  const marks = (Object.keys(PICK_MARKS) as (keyof typeof PICK_MARKS)[]).filter((k) => p[k]).map((k) => PICK_MARKS[k]).join('');
  return marks + (p.claim ? CLAIM : '') + p.sectorId;
}
/** A pick without its raid/apart/allied marks: the attack it names, as the target list writes it. */
export const pickBase = (pick: string) => makePick({ sectorId: parsePick(pick).sectorId, claim: parsePick(pick).claim });
/** Any mark makes a pick an attack, even on open ground. */
export const isAttackPick = (p: ParsedPick) => p.claim || p.raid || p.apart || p.allied;
/** The sector a pick names. */
export const pickSector = (pick: string) => parsePick(pick).sectorId;
/** The same pick with one mark set or cleared. */
export const withMark = (pick: string, mark: keyof typeof PICK_MARKS, on: boolean) => makePick({ ...parsePick(pick), [mark]: on });
/** The pick that attacks this sector: marked when the sector is open ground for the faction. */
export const attackPick = (s: Sector, factionId: string) => (isOpen(s, factionId) ? CLAIM + s.id : s.id);

/** A detachment holding on its own faction's sector digs in: if the sector is attacked that round, it defends it. */
export const digsIn = (c: Campaign, force: Force) => !!force.nexus && positionOf(c, force)?.owner === force.nexus.factionId;

/** The orders round: open for orders (each player locks in their own) until the campaign round ends, or the GM reveals them all. */
export interface OrderRound {
  campaignId: string;
  round: number;
  revealed: boolean;
  /** The campaign round these orders are for: a new orders round opens when the campaign round moves on (absent on older rounds). */
  campaignRound?: number;
  /** When it was opened (ISO). */
  at?: string;
  /** The GM's last undo or restore these orders are in step with (Campaign.wentBack; rules/orderRound.ts). */
  wentBack?: string;
  /** Set while the GM's device has them opened up only to end the round: when it began (ISO), and which device. */
  ending?: string;
}

/** One player's orders for a round: force id (or, from older orders, faction id) → target sector id, or HOLD. */
export interface PlayerOrders {
  email: string;
  round: number;
  picks: Record<string, string>;
  /** Locked in: final, readable by everyone, and acted on (moves made, attacks open to fight). */
  locked?: boolean;
}

/** Who has declared for a round, without what: readable by everyone before the reveal. */
export interface Declared {
  email: string;
  round: number;
  /** The keys of their picks: force ids (faction ids in older orders). */
  factions: string[];
  /** They've locked them in. */
  locked?: boolean;
}

/** The orders that count while the round runs: everyone's once the GM has revealed them, else those locked in.
 *  Picks saved but never locked in are used when it ends (lateOrders.ts). */
export const countingOrders = (orders: PlayerOrders[], round: number, revealed: boolean) =>
  orders.filter((o) => o.round === round && (revealed || o.locked));

/** The detachments this player commands: their forces linked to one of the campaign's factions, by faction then name. */
export function myDetachments(c: Campaign, forces: Force[], email: string | null): Force[] {
  const order = c.factions.map((f) => f.id);
  return forces
    .filter((f) => (!f.owner || f.owner === email) && f.nexus && order.includes(f.nexus.factionId))
    .sort((a, b) => order.indexOf(a.nexus!.factionId) - order.indexOf(b.nexus!.factionId) || a.name.localeCompare(b.name));
}

/** Every detachment a player plays in the campaign (forces with an owner, linked to a faction). */
export const playedDetachments = (c: Campaign, forces: Force[]) =>
  forces.filter((f) => f.owner && f.nexus && c.factions.some((x) => x.id === f.nexus!.factionId));

/** Sectors a faction may attack: placed ones next to its territory, or in a Warp Gate's reach, by name (orders picked per faction). */
export function attackTargets(c: Campaign, factionId: string) {
  const front = frontier(c, factionId);
  const gates = c.sectors.filter((s) => s.owner === factionId && hasBuilding(s, 'warpGate')).filter(isPlaced);
  for (const s of c.sectors)
    if (s.owner !== factionId && isPlaced(s) && gates.some((g) => hexDistance(g, s) <= PRODUCTION.warpRange)) front.add(s.id);
  return c.sectors.filter((s) => isPlaced(s) && front.has(s.id) && !stormed(c, s.id)).sort((a, b) => a.name.localeCompare(b.name));
}

export interface Attack {
  email: string;
  factionId: string;
  /** The detachment attacking (absent in older orders, picked per faction). */
  forceId?: string;
  sectorId: string;
  /** Who holds the sector now ('' when unclaimed). */
  defender: string;
  /** Why this attack needs the GM's attention. */
  flags: string[];
  /** The defender's detachment dug in there: it fights the battle and picks the deployment. */
  dugIn?: string;
  /** A muster (rules/fieldCap.ts): every detachment of the faction attacking the sector together, `forceId` first. */
  forceIds?: string[];
  /** A raid: the garrison matches the raiders, and a win cuts it rather than taking the sector. */
  raid?: boolean;
  /** The pick said fight alone, not in a muster. */
  apart?: boolean;
  /** The pick said ally with another faction on a set piece. */
  allied?: boolean;
}

/**
 * Musters: the detachments of one faction attacking the same sector, the same way (raid or full attack), fight it
 * together as one army unless one said apart. The first one declared leads (`forceId`); `forceIds` lists them all.
 * Sieges don't muster (their detachment is pinned to its own battle).
 */
export function musterAttacks(c: Campaign, attacks: Attack[]) {
  const groups = new Map<string, Attack[]>();
  for (const a of attacks) {
    if (!a.forceId || a.apart || siegeOf(c, a.forceId)) continue;
    const key = `${a.factionId}|${a.sectorId}|${a.raid ? 'raid' : ''}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [lead, ...rest] = group;
    lead.forceIds = group.map((a) => a.forceId!);
    lead.flags = [...new Set(group.flatMap((a) => a.flags))];
    for (const a of rest) attacks.splice(attacks.indexOf(a), 1);
  }
}

/** A detachment moving through its own or empty space: no game, the GM moves it on the map. */
export interface Move {
  email: string;
  factionId: string;
  forceId: string;
  sectorId: string;
  flags: string[];
}

export interface Revealed {
  attacks: Attack[];
  moves: Move[];
  holds: { email: string; factionId: string; forceId?: string }[];
}

/** Turn everyone's revealed orders into a list of attacks, flagging clashes and stale picks. */
export function revealOrders(c: Campaign, orders: PlayerOrders[], round: number, forces: Force[] = []): Revealed {
  const attacks: Attack[] = [];
  const moves: Move[] = [];
  const holds: Revealed['holds'] = [];
  const seen = new Set<string>();
  for (const o of orders) {
    if (o.round !== round) continue;
    for (const [key, pick] of Object.entries(o.picks)) {
      const force = forces.find((f) => f.id === key);
      const factionId = force ? force.nexus?.factionId : key;
      const forceId = force?.id;
      if (seen.has(key) || !factionId || !c.factions.some((f) => f.id === factionId)) continue;
      seen.add(key);
      // A detachment pinned by a siege can't move or attack anywhere else: it keeps the siege up (added below).
      const siege = siegeOf(c, forceId);
      if (siege) {
        seen.delete(key);
        continue;
      }
      if (pick === HOLD) {
        holds.push({ email: o.email, factionId, ...(forceId ? { forceId } : {}) });
        continue;
      }
      const parsed = parsePick(pick);
      const { sectorId } = parsed;
      const claim = isAttackPick(parsed);
      const s = c.sectors.find((x) => x.id === sectorId);
      if (!s) continue;
      const flags: string[] = [];
      if (force && forceId) {
        // A detachment's order: a move if it's open ground (unless it's marked as an attack), else an attack, either one within its reach.
        if (!reach(c, force).has(s.id)) flags.push('Out of reach');
        if (!claim && isOpen(s, factionId)) {
          moves.push({ email: o.email, factionId, forceId, sectorId: s.id, flags });
          continue;
        }
      } else if (!frontier(c, factionId).has(s.id)) flags.push('No longer next to their territory');
      const blocked = homeChallengeBlock(c, s);
      if (blocked) flags.push(blocked);
      attacks.push({
        email: o.email, factionId, ...(forceId ? { forceId } : {}), sectorId: s.id, defender: s.owner ?? '', flags,
        ...(parsed.raid ? { raid: true } : {}), ...(parsed.apart ? { apart: true } : {}), ...(parsed.allied ? { allied: true } : {}),
      });
    }
  }
  musterAttacks(c, attacks);
  // Standing sieges attack again every round.
  for (const f of forces) {
    const siege = siegeOf(c, f.id);
    if (!siege || seen.has(f.id)) continue;
    seen.add(f.id);
    const own = orders.find((o) => o.round === round && (o.picks[f.id] ?? HOLD) !== HOLD && pickSector(o.picks[f.id]) !== siege.sectorId);
    const a = siegeAttack(c, siege, f.owner ?? '');
    if (own) a.flags.push(`Pinned by the siege: its order to ${c.sectors.find((x) => x.id === pickSector(own.picks[f.id]))?.name ?? 'move'} doesn't count`);
    attacks.push(a);
  }
  const name = (id: string) => c.factions.find((f) => f.id === id)?.name ?? id;
  for (const a of attacks) {
    const dug = a.defender && a.defender !== a.factionId
      ? holds.map((h) => forces.find((f) => f.id === h.forceId)).find((f) => f && f.nexus?.factionId === a.defender && positionOf(c, f)?.id === a.sectorId)
      : undefined;
    if (dug) {
      a.dugIn = dug.id;
      a.flags.push(`Dug in: ${dug.name} defends it and picks the deployment`);
    }
    if (a.forceIds && a.forceIds.length > 1) {
      const names = a.forceIds.map((id) => forces.find((f) => f.id === id)?.name ?? 'a detachment');
      a.flags.unshift(`Muster: ${names.join(' + ')} fight as one army; on a win all move in`);
    }
    const rivals = attacks.filter((x) => x !== a && x.sectorId === a.sectorId);
    const others = [...new Set(rivals.filter((x) => x.factionId !== a.factionId).map((x) => x.factionId))];
    if (others.length) a.flags.push(`Also attacked by ${others.map(name).join(', ')}`);
    if (rivals.some((x) => x.factionId === a.factionId)) a.flags.push(`Another detachment of ${name(a.factionId)} attacks it too, apart: fight one battle each, or one of them stands down`);
    const sector = c.sectors.find((s) => s.id === a.sectorId);
    if (others.length && sector && setPiece(sector) && aiDefended(sector)) {
      const allies = rivals.filter((x) => x.factionId !== a.factionId);
      a.flags.push(a.allied && allies.every((x) => x.allied)
        ? `Allied with ${others.map(name).join(', ')}: one battle together against the garrison; agree who takes the prize`
        : `3-way battle with ${others.map(name).join(', ')}: the garrison is sized to the biggest attacker, the most VP wins`);
    }
    if (rivals.length && c.sectors.find((s) => s.id === a.sectorId)?.type === 'home') a.flags.push('A home sector can only be challenged once per round');
    if (a.defender && a.defender !== a.factionId && attacks.some((x) => x.factionId === a.defender && c.sectors.find((s) => s.id === x.sectorId)?.owner === a.factionId))
      a.flags.push(`${name(a.defender)} is attacking them too`);
  }
  return { attacks, moves, holds };
}

/**
 * Make the revealed moves on the map: those still in reach, after the meeting engagements (meetings.ts) — a detachment
 * that lost one falls back to its faction's nearest sector, one that drew stays where it was. Returns how many moved.
 */
export function applyMoves(c: Campaign, moves: Move[], forces: Force[], round?: number): number {
  let n = 0;
  const outcomes = round === undefined ? new Map() : meetingOutcomes(c, meetings(c, { moves }, forces), round);
  for (const [id, o] of outcomes) {
    const force = forces.find((f) => f.id === id);
    if (force && o.to === 'back' && fallBack(c, force, o.from)) n++;
  }
  for (const m of moves) {
    if (outcomes.has(m.forceId)) continue;
    const force = forces.find((f) => f.id === m.forceId);
    const s = c.sectors.find((x) => x.id === m.sectorId);
    if (!force || !s || force.nexus?.factionId !== m.factionId || reach(c, force).get(s.id)?.kind !== 'move') continue;
    setPosition(c, force.id, { sectorId: s.id, factionId: m.factionId });
    n++;
  }
  return n;
}

/** The game already recorded for a revealed attack this round, if it has been fought. */
export function foughtFor(c: Campaign, a: Pick<Attack, 'factionId' | 'sectorId'>, round: number): CampaignEvent | undefined {
  return [...c.log].reverse().find((e) => e.round === round && e.sectorId === a.sectorId && e.attacker === a.factionId && !e.spread && !e.skirmish && !e.crisis && !e.marauder);
}

/** Before the GM moves a round's detachments: note where each mover stands, so an order can be changed afterwards. */
export function noteMoveOrigins(c: Campaign, moves: Move[], round: number) {
  const positions: Record<string, ForcePosition | null> = {};
  for (const m of moves) positions[m.forceId] = c.positions?.[m.forceId] ?? null;
  c.movedFrom = { round, positions };
}

/** Where a detachment stood before this round's moves were made: undefined if it wasn't moved by them. */
export function moveOrigin(c: Campaign, forceId: string, round: number): ForcePosition | null | undefined {
  if (c.movedFrom?.round !== round || !(forceId in c.movedFrom.positions)) return undefined;
  return c.movedFrom.positions[forceId];
}

/** Whether this round's orders have already moved the detachment (or settled it in a meeting). */
export const hasMoved = (c: Campaign, forceId: string, round: number) => moveOrigin(c, forceId, round) !== undefined;

/** The map as it stood when the orders round began: every detachment moved since put back where it started. */
export function roundStart(c: Campaign, round: number): Campaign {
  if (c.movedFrom?.round !== round) return c;
  const positions = { ...(c.positions ?? {}) };
  for (const [id, p] of Object.entries(c.movedFrom.positions)) {
    if (p) positions[id] = p;
    else delete positions[id];
  }
  return { ...c, positions };
}

/**
 * Make the locked-in moves on the map, each once, as soon as it can be made. Meetings (meetings.ts) are worked out from
 * where everyone stood when the round began, so they don't change as detachments move: a mover in one waits until it's
 * settled; then the loser falls back to its faction's nearest sector, a draw leaves both where they were, and the
 * winner (or both, if they passed) moves on. `mine` limits it to the detachments this device acts for (the GM: all).
 * `closing` (the round is ending): meetings nobody called pass by, and fights nobody played are draws.
 * Returns how many detachments moved or fell back.
 */
export function resolveMoves(c: Campaign, moves: Move[], forces: Force[], round: number, mine: (forceId: string) => boolean = () => true, closing = false): number {
  if (c.movedFrom?.round !== round) c.movedFrom = { round, positions: {} };
  const done = c.movedFrom.positions;
  const start = roundStart(c, round);
  const ms = meetings(start, { moves }, forces);
  const force = (id: string) => forces.find((f) => f.id === id);
  const note = (id: string) => { if (!(id in done)) done[id] = c.positions?.[id] ?? null; };
  const applied = new Set(c.movedFrom.met ?? []);
  let n = 0;
  for (const m of ms) {
    if (applied.has(m.key) || !(closing || m.sides.some(mine))) continue;
    if (closing && meetingState(c, m, round) === 'fight') settleMeeting(c, round, m.key, '');
    if (meetingState(c, m, round) !== 'settled') continue;
    const winner = c.meetings!.results[m.key];
    for (const id of m.sides) {
      const f = force(id);
      if (id === winner || !f) continue;
      // A draw: back where it stood when the round began. A loss: back to its faction's nearest sector.
      const from = id in done ? done[id] : c.positions?.[id] ?? null;
      note(id);
      if (winner === '') setPosition(c, id, from);
      else fallBack(c, f, m.sectorId);
      n++;
    }
    applied.add(m.key);
  }
  c.movedFrom.met = [...applied];
  for (const mv of moves) {
    if (mv.forceId in done || !(closing || mine(mv.forceId))) continue;
    if (ms.some((m) => m.sides.includes(mv.forceId) && ['open', 'fight'].includes(meetingState(c, m, round)))) {
      if (!closing) continue;
    }
    const f = force(mv.forceId);
    if (!f || f.nexus?.factionId !== mv.factionId) continue;
    note(mv.forceId);
    // Out of reach now (the map changed since): it stays where it is.
    if (reach(start, f).get(mv.sectorId)?.kind !== 'move') continue;
    setPosition(c, f.id, { sectorId: mv.sectorId, factionId: mv.factionId });
    n++;
  }
  return n;
}

/** The campaign as it was for this detachment's order: put back where it stood if this round's moves already moved it. */
export function beforeMoves(c: Campaign, force: Force, round: number): Campaign {
  const from = moveOrigin(c, force.id, round);
  if (from === undefined) return c;
  const positions = { ...(c.positions ?? {}) };
  if (from) positions[force.id] = from;
  else delete positions[force.id];
  return { ...c, positions };
}

/**
 * The GM changed a detachment's order after this round's moves were made: put it back where it started, then, if the
 * new order is a move still in reach from there, make that move. Before the moves are made the map needs nothing.
 */
export function replaceMovedOrder(c: Campaign, force: Force, pick: string, round: number) {
  if ((c.movedOrders !== round && c.movedFrom?.round !== round) || !force.nexus) return;
  let from = moveOrigin(c, force.id, round);
  if (from === undefined) {
    from = c.positions?.[force.id] ?? null;
    c.movedFrom = { round, positions: { ...(c.movedFrom?.round === round ? c.movedFrom.positions : {}), [force.id]: from } };
  }
  setPosition(c, force.id, from);
  if (pick && pick !== HOLD && reach(c, force).get(pick)?.kind === 'move') setPosition(c, force.id, { sectorId: pick, factionId: force.nexus.factionId });
}
