import type { Campaign, CampaignFaction, GreatWorkState, Sector } from '../model/types';
import { GREAT_WORKS, type GreatWork, type GreatWorkId } from './nexusData';

// Great Works (Nexus Wars): what a faction has raised and what stands. A Work is paid for in stages, one a round, and
// everyone sees it on the map. How far it is, and whether it works, is always worked out from its payments and from who
// holds its sector, never stored: so a sector lost, a game deleted or a round ended by an older version can't leave it wrong.
// Paying for them and using them is in greatWorkDeeds.ts. Doesn't import movement.ts, fog.ts or production.ts: they read this.

export const workById = (id: string): GreatWork | undefined => GREAT_WORKS.find((w) => w.id === id);

const roundOf = (c: Campaign) => c.round ?? 1;
export const factionIn = (c: Campaign, factionId: string | undefined): CampaignFaction | undefined => c.factions.find((f) => f.id === factionId);

/** Stages paid. Two players who paid at the same moment both count. */
export const stagesPaid = (def: GreatWork, w: GreatWorkState) => Math.min(def.stages, Object.keys(w.paid).length);
const lastPaid = (w: GreatWorkState) => Math.max(0, ...Object.values(w.paid).map((p) => p.round));

/** Every stage is paid and the round of the last one is over. */
export const finished = (c: Campaign, def: GreatWork, w: GreatWorkState) => stagesPaid(def, w) >= def.stages && lastPaid(w) < roundOf(c);

/** `lost`: the faction doesn't hold its sector, so it does nothing (and can't be paid for) until it does again. */
export type WorkStatus = 'raising' | 'stands' | 'lost';

export interface RaisedWork {
  def: GreatWork;
  factionId: string;
  site?: Sector;
  paid: number;
  status: WorkStatus;
  /** Fully paid: it stands from the next round. */
  ready: boolean;
}

function read(c: Campaign, factionId: string, id: string, w: GreatWorkState): RaisedWork | undefined {
  const def = workById(id);
  if (!def || !w?.paid) return undefined;
  const site = c.sectors.find((s) => s.id === w.sectorId);
  const paid = stagesPaid(def, w);
  const status = site?.owner !== factionId ? 'lost' : finished(c, def, w) ? 'stands' : 'raising';
  return { def, factionId, site, paid, status, ready: paid >= def.stages };
}

/** A faction's Great Works, in the order of the list. */
export const worksOf = (c: Campaign, factionId: string): RaisedWork[] =>
  GREAT_WORKS.flatMap((d) => {
    const w = factionIn(c, factionId)?.works?.[d.id];
    return (w && read(c, factionId, d.id, w)) ?? [];
  });

/** Everyone's Great Works. */
export const allWorks = (c: Campaign): RaisedWork[] => c.factions.flatMap((f) => worksOf(c, f.id));

/** The Work at a sector, if its faction still holds it. */
export const workAt = (c: Campaign, sectorId: string): RaisedWork | undefined =>
  allWorks(c).find((w) => w.site?.id === sectorId && w.status !== 'lost');

/** Does the faction have this Work standing now, in a sector it holds? */
export const hasWork = (c: Campaign | undefined, factionId: string | undefined, id: GreatWorkId): boolean =>
  !!c && !!factionId && worksOf(c, factionId).some((w) => w.def.id === id && w.status === 'stands');

export const workSite = (c: Campaign, factionId: string, id: GreatWorkId): Sector | undefined =>
  worksOf(c, factionId).find((w) => w.def.id === id && w.status === 'stands')?.site;

/** The two ends of the faction's Star Road (its home and the Work's sector), when it can be used. */
export function starRoad(c: Campaign, factionId: string): [Sector, Sector] | undefined {
  const site = workSite(c, factionId, 'starRoad');
  const home = c.sectors.find((s) => s.type === 'home' && s.owner === factionId);
  return site && home && site.id !== home.id ? [home, site] : undefined;
}

/** Works whose first stage was paid in this round, in a sector their faction still holds. */
export const begunIn = (c: Campaign, round: number): RaisedWork[] => allWorks(c)
  .filter((w) => w.status !== 'lost' && Math.min(...Object.values(factionIn(c, w.factionId)!.works![w.def.id].paid).map((p) => p.round)) === round);

/** Works whose last stage was paid in this round, in a sector their faction still holds: they stand once it ends. */
export const finishedIn = (c: Campaign, round: number): RaisedWork[] => allWorks(c)
  .filter((w) => w.ready && w.status !== 'lost' && lastPaid(factionIn(c, w.factionId)!.works![w.def.id]) === round);

/** Uses a faction has made of its Works this round, by use id. */
export const usesNow = (c: Campaign, factionId: string) =>
  Object.entries(factionIn(c, factionId)?.workUses ?? {}).filter(([, u]) => u.round === roundOf(c)).map(([id, u]) => ({ id, ...u }));
