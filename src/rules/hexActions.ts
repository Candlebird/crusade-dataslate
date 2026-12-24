import type { Campaign, Force, Sector } from '../model/types';
import { visibleTo } from './fog';
import { moveOf, positionOf } from './movement';
import { BUILDINGS, type Building } from './nexusData';
import { orderChoices } from './orderMap';
import { HOLD, parsePick } from './orders';
import { buildBlock, factionBanked, freeSlots, hasBuilding, isStation, produces } from './production';
import { siegeOf } from './sieges';
import { activeProject, freeUnits, garrisonNow, projectProblem, reconArea, reconTargets } from './tasks';
import { knows } from './tech';
import { PROJECTS, type ProjectDef } from './downtimeData';

// What can be done on one hex now: the orders your detachments could take there, the buildings it could start and the
// jobs a unit could do. Each list comes in two halves, what can be done and what can't (with why), so the map shows the
// first and folds the second away. The doing itself is where it always was: orders.ts, production.ts and tasks.ts.

export interface Blocked { label: string; why: string }

export interface HexOrder {
  force: Force;
  kind: 'hold' | 'move' | 'attack';
  /** The pick to save for it. */
  pick: string;
  /** It is that detachment's order already. */
  ordered: boolean;
}

/** The orders your detachments could be given for this sector. */
export function ordersHere(c: Campaign, mine: Force[], s: Sector, pickFor: (f: Force) => string, label = (f: Force) => f.name): { can: HexOrder[]; cannot: Blocked[] } {
  const can: HexOrder[] = [];
  const cannot: Blocked[] = [];
  for (const force of mine) {
    const siege = siegeOf(c, force.id);
    if (siege) {
      cannot.push({ label: label(force), why: siege.sectorId === s.id ? 'Already besieging it: play that battle at the table' : 'Pinned by its siege' });
      continue;
    }
    const now = pickFor(force);
    if (positionOf(c, force)?.id === s.id) {
      can.push({ force, kind: 'hold', pick: HOLD, ordered: now === HOLD });
      continue;
    }
    const choice = orderChoices(c, force).get(s.id);
    if (!choice) {
      const { move } = moveOf(c, force);
      cannot.push({ label: label(force), why: `Can't reach it this round (moves ${move})` });
      continue;
    }
    const there = !!now && now !== HOLD && parsePick(now).sectorId === s.id;
    // An order keeps the marks it already carries (raid, fight apart, ally).
    if (choice.attack) can.push({ force, kind: 'attack', pick: there && now !== choice.move ? now : choice.attack, ordered: there && now !== choice.move });
    if (choice.move) can.push({ force, kind: 'move', pick: choice.move, ordered: now === choice.move });
  }
  return { can, cannot };
}

/** The buildings this sector could start, cheapest first. `payer`: the force its Umbra Shards would come from. */
export function buildsHere(c: Campaign, s: Sector, payer?: Force): { can: Building[]; cannot: (Blocked & { building: Building })[]; toResearch: number } {
  const owner = c.factions.find((f) => f.id === s.owner);
  if (!owner || !(produces(s) || isStation(s)) || s.construction || freeSlots(s, c) <= 0) return { can: [], cannot: [], toResearch: 0 };
  // Not listed at all: what is here already, home-only ones elsewhere, and what a station has no use for.
  const fits = BUILDINGS.filter((b) => !hasBuilding(s, b.id) && (!b.homeOnly || s.type === 'home') && !(isStation(s) && b.producing));
  const known = fits.filter((b) => knows(owner, b)).sort((a, b) => a.cost - b.cost || a.shards - b.shards);
  const why = (b: Building) => buildBlock(s, b.id, payer, c);
  return {
    can: known.filter((b) => !why(b)),
    cannot: known.flatMap((b) => { const w = why(b); return w ? [{ building: b, label: b.name, why: w }] : []; }),
    toResearch: fits.length - known.length,
  };
}

/** What this sector's buildings are paid from: its own bank, or every bank of the faction's for a space station. */
export const buildingFunds = (c: Campaign, s: Sector) => (isStation(s) ? factionBanked(c, s.owner!) : s.bank ?? 0);

export type HexTask = 'recon' | 'garrison' | 'project';
export interface HexTaskOption {
  kind: HexTask;
  /** Recon: how many sectors it would bring into sight. */
  sees?: number;
  /** Project: the ones this world can take (only the one under way, if there is one). */
  projects?: ProjectDef[];
}

/** The jobs one of these forces' units could do on this sector. Nothing is listed that makes no sense here. */
export function tasksHere(c: Campaign, s: Sector, factionId: string, forces: Force[]): { can: HexTaskOption[]; cannot: Blocked[] } {
  const all: HexTaskOption[] = [];
  const cannot: Blocked[] = [];
  const world = s.owner === factionId && produces(s);
  if (world) {
    const on = activeProject(s);
    const projects = PROJECTS.filter((p) => (!on || on.id === p.id) && !projectProblem(s, p.id, factionId));
    if (projects.length) all.push({ kind: 'project', projects });
    all.push({ kind: 'garrison' });
  }
  if (reconTargets(c, factionId).some((x) => x.id === s.id)) {
    const seen = visibleTo(c, factionId);
    const sees = reconArea(c, s).filter((x) => !seen.has(x.id)).length;
    // Your own sectors see round themselves: scouting there would only waste the unit.
    if (sees) all.push({ kind: 'recon', sees });
  }
  const idle = forces.some((f) => freeUnits(f, c).length > 0);
  if (idle || !all.length) return { can: all, cannot };
  return { can: [], cannot: all.map((t) => ({ label: TASK_LABEL[t.kind], why: 'Every unit is busy or already fought this round' })) };
}

export const TASK_LABEL: Record<HexTask, string> = { recon: 'Scout', garrison: 'Stand guard', project: 'Work on a project' };

/** The points already on guard here. */
export const guarded = (c: Campaign, s: Sector) => (garrisonNow(c, s)?.units ?? []).reduce((n, u) => n + u.points, 0);
