import type { Campaign, CampaignEvent, Force, ForcePosition, Sector } from '../model/types';
import { starRoad } from './greatWorks';
import { hexDistance, hexKey, isPlaced, neighbors, type Hex } from './hexmap';
import { activeEvent, currentRound, homeOf, stormed } from './nexus';
import { FIELD_CAP, NEXUS_MOVE, PRODUCTION, WARLORDS } from './nexusData';
import { hasBuilding } from './production';
import { hasPerk, leadsWith } from './warlords';

// Detachments on the Nexus map (Nexus Wars). Each force linked to a faction stands in one sector, its faction's home
// until it first moves. A round it moves up to NEXUS_MOVE.base hexes: through its faction's sectors and unclaimed empty
// space freely, and into anything else as an attack, which ends its move. Unclaimed empty space can be attacked too, to take it. It takes the sector by winning there, and is
// pushed back to its faction's nearest sector if someone else takes the one it stands in.

export type MoveKind = 'move' | 'attack';

/** Passing through it is a plain move: the faction holds it, or it's unclaimed empty space with nothing guarding it. */
export const isOpen = (s: Sector, factionId: string) => s.owner === factionId || claimable(s);

/** Unclaimed, unguarded empty space: free to pass through, or to attack (its AI garrison) to take it as a space station. */
export const claimable = (s: Sector) => !s.owner && s.type === 'empty' && !s.guardian;

/** The faction's sector nearest a hex: where its detachments fall back to. */
export function nearestHeld(c: Campaign, factionId: string, from?: Hex): (Sector & Hex) | undefined {
  const held = c.sectors.filter((s): s is Sector & Hex => s.owner === factionId && isPlaced(s));
  const home = homeOf(c, factionId);
  if (!from) return held.find((s) => s.id === home?.id) ?? held[0];
  return held.reduce<(Sector & Hex) | undefined>((best, s) => (!best || hexDistance(s, from) < hexDistance(best, from) ? s : best), undefined);
}

/** Where a detachment stands: where it last moved for its faction, else its faction's home (or another of its sectors). */
export function positionOf(c: Campaign, force: Force): (Sector & Hex) | undefined {
  const fid = force.nexus?.factionId;
  if (!fid) return undefined;
  const p = c.positions?.[force.id];
  const s = p?.factionId === fid ? c.sectors.find((x) => x.id === p.sectorId) : undefined;
  return s && isPlaced(s) ? s : nearestHeld(c, fid);
}

export function setPosition(c: Campaign, forceId: string, p: ForcePosition | null) {
  const next = { ...(c.positions ?? {}) };
  if (p) next[forceId] = p;
  else delete next[forceId];
  c.positions = next;
}

/** The detachment has a Forced March (Strategic Asset) this round. */
export const forcedMarch = (c: Campaign, forceId: string) =>
  (c.assetsSpent ?? []).some((a) => a.asset === 'forcedMarch' && a.forceId === forceId && a.round === currentRound(c));

/** How far a detachment moves this round, and why, from what it starts next to, its Assets and the Galactic Event. */
export function moveOf(c: Campaign, force: Force): { move: number; why: string[] } {
  const fid = force.nexus?.factionId;
  const start = positionOf(c, force);
  const why = [`${NEXUS_MOVE.base} base`];
  let move = NEXUS_MOVE.base;
  if (start && c.sectors.some((b) => b.owner === fid && hasBuilding(b, 'beacon') && isPlaced(b) && hexDistance(b, start) <= 1)) {
    move += NEXUS_MOVE.beacon;
    why.push(`+${NEXUS_MOVE.beacon} Hyperlane Beacon`);
  }
  if (forcedMarch(c, force.id)) {
    move += NEXUS_MOVE.forcedMarch;
    why.push(`+${NEXUS_MOVE.forcedMarch} Forced March`);
  }
  if (leadsWith(c, force, 'march')) {
    move += WARLORDS.march;
    why.push(`+${WARLORDS.march} Warlord (Spearhead)`);
  }
  if (hasPerk(c, fid, 'blitz')) {
    move += WARLORDS.blitz;
    why.push(`+${WARLORDS.blitz} Warlord (Blitzkrieg)`);
  }
  // Crossroads Journal marks on the detachment's next order (struck off once used).
  const round = currentRound(c);
  for (const m of c.factions.find((f) => f.id === fid)?.marks ?? []) {
    if (m.kind !== 'order' || !m.move || m.forceId !== force.id || m.from > round || (m.until != null && m.until < round)) continue;
    move += m.move;
    why.push(`${m.move > 0 ? '+' : ''}${m.move} ${m.name}`);
  }
  // A lean detachment (few points in the field, but some) moves further.
  const fielded = force.units.filter((u) => u.status === 'active');
  if (fielded.length && fielded.reduce((n, u) => n + u.points, 0) <= FIELD_CAP.lean) {
    move += FIELD_CAP.leanMove;
    why.push(`+${FIELD_CAP.leanMove} lean`);
  }
  const event = activeEvent(c);
  if (event?.move) {
    move += event.move;
    why.push(`${event.move > 0 ? '+' : ''}${event.move} ${event.name}`);
  }
  return { move: Math.max(NEXUS_MOVE.min, move), why };
}

export interface Reach {
  kind: MoveKind;
  /** Hexes it takes to get there (the Warp Gate's reach: undefined). */
  steps?: number;
}

/**
 * Every sector a detachment can get to this round: a move through open sectors, or an attack that ends it. Storm-swallowed
 * sectors can't be entered at all. A Warp Gate its faction holds reaches anything within PRODUCTION.warpRange of it.
 */
export function reach(c: Campaign, force: Force): Map<string, Reach> {
  const out = new Map<string, Reach>();
  const fid = force.nexus?.factionId;
  const start = positionOf(c, force);
  if (!fid || !start) return out;
  const byKey = new Map(c.sectors.filter(isPlaced).map((s) => [hexKey(s.q, s.r), s]));
  const { move } = moveOf(c, force);
  let ring: (Sector & Hex)[] = [start];
  const seen = new Set([start.id]);
  // A Star Road's two ends count as next to each other.
  const road = starRoad(c, fid);
  const across = (h: Sector) => (road?.some((s) => s.id === h.id) ? road.filter((s): s is Sector & Hex => s.id !== h.id && isPlaced(s)) : []);
  for (let step = 1; step <= move && ring.length; step++) {
    const next: (Sector & Hex)[] = [];
    for (const h of ring)
      for (const n of [...neighbors(h), ...across(h)]) {
        const t = byKey.get(hexKey(n.q, n.r));
        if (!t || seen.has(t.id) || stormed(c, t.id)) continue;
        seen.add(t.id);
        const open = isOpen(t, fid);
        out.set(t.id, { kind: open ? 'move' : 'attack', steps: step });
        if (open) next.push(t);
      }
    ring = next;
  }
  const gates = c.sectors.filter((g): g is Sector & Hex => g.owner === fid && hasBuilding(g, 'warpGate') && isPlaced(g));
  for (const t of c.sectors.filter(isPlaced))
    if (t.id !== start.id && !out.has(t.id) && !stormed(c, t.id) && gates.some((g) => hexDistance(g, t) <= PRODUCTION.warpRange))
      out.set(t.id, { kind: isOpen(t, fid) ? 'move' : 'attack' });
  return out;
}

/** Where a detachment can go this round, by name: its moves and its attacks (empty space it can claim is both). */
export function moveTargets(c: Campaign, force: Force) {
  const r = reach(c, force);
  const all = c.sectors.filter((s) => r.has(s.id)).sort((a, b) => a.name.localeCompare(b.name));
  return { moves: all.filter((s) => r.get(s.id)!.kind === 'move'), attacks: all.filter((s) => r.get(s.id)!.kind === 'attack' || claimable(s)) };
}

/**
 * Detachments standing in a sector someone else now holds fall back to their faction's nearest sector (or home).
 * Returns where those it moved stood before.
 */
export function regroup(c: Campaign): Record<string, ForcePosition | null> {
  const was: Record<string, ForcePosition | null> = {};
  for (const [id, p] of Object.entries(c.positions ?? {})) {
    const s = c.sectors.find((x) => x.id === p.sectorId);
    if (s && (!s.owner || s.owner === p.factionId)) continue;
    was[id] = p;
    const back = nearestHeld(c, p.factionId, s && isPlaced(s) ? s : undefined);
    setPosition(c, id, back ? { sectorId: back.id, factionId: p.factionId } : null);
  }
  return was;
}

/**
 * What a recorded game does to the detachments: the attacking one moves in when its faction takes or holds the sector,
 * and anyone else's standing there falls back. Notes where they stood, so deleting the game can put them back.
 */
export function settleGame(c: Campaign, e: CampaignEvent, s: Sector, undo: NonNullable<CampaignEvent['undo']>) {
  const was: Record<string, ForcePosition | null> = {};
  // A muster moves in together.
  const ids = e.forceIds?.length ? e.forceIds : e.forceId ? [e.forceId] : [];
  if (e.winner === e.attacker && s.owner === e.winner && isPlaced(s))
    for (const id of ids) {
      was[id] = c.positions?.[id] ?? null;
      setPosition(c, id, { sectorId: s.id, factionId: e.winner });
    }
  Object.assign(was, regroup(c));
  if (Object.keys(was).length) undo.positions = was;
}

/** Put detachments back where a deleted game found them. */
export function unsettleGame(c: Campaign, was: Record<string, ForcePosition | null>) {
  for (const [id, p] of Object.entries(was)) setPosition(c, id, p);
}
