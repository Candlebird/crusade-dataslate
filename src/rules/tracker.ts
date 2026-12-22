import type { ArmyList, BattleResult, Campaign, CampaignEvent, Force, Settings, Unit } from '../model/types';
import { battlePoints } from './engine';
import { listUnits } from './lists';
import { emptyUnitBattle, unitName, type BattleInput } from './battle';
import { keptManipulations } from './browserBattle';
import { NEXUS_CRISIS, NEXUS_REINFORCE_BONUS, activeEvent, unitsUsed, benefitOf, ECHOES, factionName, lordById, ORGANIZED_STRIKE, ownedSectors } from './nexus';
import type { MissionDef, MissionRule, ObjectiveRoll } from './missions';
import { aiStyleFor, type AiStyle } from './aiTrees';
import { aiDefended, modifierOf, ratingFor } from './difficulty';
import { supplyLimit } from './detachments';
import { raidShards, underdogXp } from './fieldCap';
import { hasBuilding, isReinforced } from './production';
import { BUILDINGS, FORTUNE_REROLLS, MANIPULATION_PREFIX, STRATEGIC_ASSETS } from './nexusData';
import { hexDistance, isPlaced } from './hexmap';
import { currentRound } from './nexus';
import { randomEchoes } from './echoForce';
import { garrison, garrisonRand } from './guardians';
import type { CatalogBook } from '../model/types';
import type { NightTable } from './gameNight';
import type { ZoneMode } from './zone/rewards';

// The battle tracker: one game in progress, scored from the mission it was started with.
// The mission is copied in, so editing the library mid-game doesn't change a running battle.

// Any number of players split into teams: 1v1, 1v1v1, 2v1, 3 players vs the AI… Objectives and mission VP
// belong to a team; a free-for-all is just one player per team.

export const TEAMS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type TeamKey = (typeof TEAMS)[number];
/** Who holds an objective: nobody, a team, or contested. */
export type Holder = '' | TeamKey | 'x';

/** Quick set-ups for the start screen. Each inner list is a team; 'ai' is a side run by the OPR solo/co-op AI rules. */
export const FORMATS: { label: string; teams: ('player' | 'ai')[][] }[] = [
  { label: '1 v 1', teams: [['player'], ['player']] },
  { label: '1 v 1 v 1', teams: [['player'], ['player'], ['player']] },
  { label: '2 v 1', teams: [['player', 'player'], ['player']] },
  { label: '2 v 2', teams: [['player', 'player'], ['player', 'player']] },
  { label: '1 v 1 v 1 v 1', teams: [['player'], ['player'], ['player'], ['player']] },
  { label: '1 v AI', teams: [['player'], ['ai']] },
  { label: '2 v AI', teams: [['player', 'player'], ['ai']] },
  { label: '3 v AI', teams: [['player', 'player', 'player'], ['ai']] },
];

export interface TrackerUnit {
  id: string;
  /** The force's unit, when the side was loaded from a force. */
  unitId?: string;
  name: string;
  /** Wounds the whole unit can take (models × Tough). */
  maxWounds: number;
  wounds: number;
  shaken: boolean;
  activated: boolean;
  destroyed: boolean;
  /** Kill XP the unit earned this battle, tallied as models fall (the record wizard picks it up). Older battles tracked kills instead. */
  xp: number;
  kills?: number;
  /** The unit's points cost, when it came from a force or the army book. */
  points?: number;
  /** Which AI decision tree the unit follows when its side is run by the AI (hybrid if unset). */
  aiStyle?: AiStyle;
  /** Battle-Worn: it already fought this round (a Solo patrol, an Expedition or a task), so it fights at -1 Quality and -1 Defense. */
  worn?: boolean;
  /** Held in reserve (a Strategic Asset) gave it Ambush for this battle. */
  ambush?: boolean;
}

export interface TrackerAgenda {
  name: string;
  /** Free tally (objectives held, models killed…), as the agenda needs. */
  count: number;
  done: boolean;
}

export interface TrackerSide {
  id: string;
  name: string;
  team: TeamKey;
  /** Played by the AI rather than a person. */
  ai?: boolean;
  forceId?: string;
  listId?: string;
  bp: number;
  /** Manual VP adjustment (penalties, house rules…). */
  vpAdjust: number;
  agendas: TrackerAgenda[];
  /** Combat Manipulations and other one-use effects for this match. */
  manipulations: {
    text: string;
    used: boolean;
    /** The line as it was before the player picked what a free one is. */
    was?: string;
    /** Given for this battle (a Space Port, Covert support, added by hand), so not one of the force's own. */
    extra?: boolean;
  }[];
  units: TrackerUnit[];
  /** A generated army's full units (no crusade force to look them up in), for its printable sheet. */
  roster?: Unit[];
  /** Names of the force's comatose units: they stay home. */
  away?: string[];
  /** Strategic Assets its faction spent on this round's Battle (addExtras). */
  assets?: { id: string; key: string; used: boolean; /** Fortune favours: how many of its re-rolls are ticked. */ rolled?: number }[];
}

export interface TrackedBattle {
  id: string;
  startedAt: string;
  mission: MissionDef;
  round: number;
  objectives: number;
  /** control[round - 1][marker] = who held it at the end of that round. */
  control: Holder[][];
  sides: TrackerSide[];
  /** Mission tallies, per team: counters[team][counter id]. */
  counters: Partial<Record<TeamKey, Record<string, number>>>;
  /** Nexus Wars: the sector fought over, and which team attacks it (every other team defends). */
  sectorId?: string;
  attacker?: TeamKey;
  /** Nexus Wars: the Nexus Crisis battle of this round (every faction on team A against the Echo Lord). */
  crisis?: number;
  /** A solo patrol (downtime): reduced rewards, see SOLO_PATROL. */
  patrol?: boolean;
  /** Nexus Wars: a raid (rules/fieldCap.ts): the garrison matches the raiders; a win cuts it instead of taking the sector. */
  raid?: boolean;
  /** Nexus Wars: XP each attacking unit gets on a win for taking on a garrison over its Supply (rules/fieldCap.ts underdogXp). Fixed when the battle is
   *  finished: a won sector has no garrison left to measure. */
  underdog?: number;
  /** Fought as a zone battle instead of at the table: Command or Quick rewards (zone/setup.ts ZONE_REWARDS). */
  zoneMode?: ZoneMode;
  /** OPR Advanced deployment style, if one was picked or rolled. */
  deploymentStyle?: string;
  notes: string;
  /** What the game night plan said about this table. Shown during the battle, left out of the report. */
  brief?: string[];
  /** Army size agreed for the table, in points. */
  points?: number;
  /** Started without any force on purpose: nothing to record at the end. */
  practice?: boolean;
  ended: boolean;
  /** Settled by auto-battle instead of being played: who won, and the points of enemy each team destroyed. */
  auto?: { winner: TeamKey | 'draw'; dealt: Partial<Record<TeamKey, number>>;
    /** The fight's war stories (autoBattle.ts warStories), for the log and the turn report. */
    stories?: string[] };
  /** Ids of the sides already recorded in their force's crusade log. */
  recorded: string[];
}

export const newSide = (id: string, name: string, team: TeamKey, ai = false): TrackerSide => ({
  id, name, team, ...(ai ? { ai } : {}), bp: 0, vpAdjust: 0, agendas: [], manipulations: [], units: [],
});

/** Add a player (or the AI) to a team, with the next free id. */
export function addSide(b: TrackedBattle, team: TeamKey, ai = false): TrackerSide {
  let n = b.sides.length + 1;
  while (b.sides.some((x) => x.id === `s${n}`)) n++;
  const side = newSide(`s${n}`, ai ? 'AI' : `Player ${b.sides.filter((x) => !x.ai).length + 1}`, team, ai);
  b.sides.push(side);
  return side;
}

/** Drop a side. Markers held by a team that no longer has anyone go back to nobody. */
export function removeSide(b: TrackedBattle, id: string) {
  b.sides = b.sides.filter((x) => x.id !== id);
  b.recorded = b.recorded.filter((x) => x !== id);
  cleanTeams(b);
}

export function setTeam(b: TrackedBattle, id: string, team: TeamKey) {
  const side = b.sides.find((x) => x.id === id);
  if (side) side.team = team;
  cleanTeams(b);
}

function cleanTeams(b: TrackedBattle) {
  const live = new Set<Holder>(teamsOf(b));
  b.control = b.control.map((row) => row.map((h) => (h === '' || h === 'x' || live.has(h) ? h : '')));
  if (b.attacker && !live.has(b.attacker)) b.attacker = undefined;
}

/** The side's points: every unit it started with. */
export const sidePoints = (side: TrackerSide) => side.units.reduce((n, u) => n + (u.points ?? 0), 0);

/** Load a generated army (no crusade force) into a side. */
export function loadUnits(side: TrackerSide, name: string, units: Unit[]) {
  Object.assign(side, { name, forceId: undefined, listId: undefined, units: units.map(trackerUnit), roster: structuredClone(units), bp: 0, manipulations: [], away: undefined, assets: undefined });
}

/** The teams in play, in A, B, C order. */
export const teamsOf = (b: TrackedBattle): TeamKey[] => TEAMS.filter((t) => b.sides.some((x) => x.team === t));
export const membersOf = (b: TrackedBattle, t: TeamKey) => b.sides.filter((x) => x.team === t);
export const teamName = (b: TrackedBattle, t: TeamKey) => membersOf(b, t).map((x) => x.name).join(' & ') || `Team ${t}`;

const d3 = (rng: () => number) => 1 + Math.floor(rng() * 3);
export const rollObjectives = (roll: ObjectiveRoll = 'D3+2', rng = Math.random) => d3(rng) + (roll === 'D3+2' ? 2 : 0);

export function newBattle(mission: MissionDef, id: string, startedAt: string, rng = Math.random, format = FORMATS[0]): TrackedBattle {
  const objectives = typeof mission.objectives === 'number' ? mission.objectives : rollObjectives(mission.objectives, rng);
  const b: TrackedBattle = {
    id, startedAt, mission: structuredClone(mission), round: 1, objectives,
    control: [Array<Holder>(objectives).fill('')],
    sides: [], counters: {}, notes: '', ended: false, recorded: [],
  };
  format.teams.forEach((team, i) => team.forEach((kind) => addSide(b, TEAMS[i], kind === 'ai')));
  return b;
}

/** Battles saved before multiplayer had two fixed sides, a and b. */
export function migrateBattle(b: any): TrackedBattle | undefined {
  if (!b || Array.isArray(b.sides)) return b;
  const team = (k: unknown): any => (k === 'a' ? 'A' : k === 'b' ? 'B' : k);
  const side = (k: 'a' | 'b'): TrackerSide => {
    const { counters: _c, ...rest } = b.sides[k];
    return { ...rest, id: k, team: team(k), ...(k === 'b' && b.vsAi ? { ai: true } : {}) };
  };
  const { vsAi: _v, ...rest } = b;
  return {
    ...rest,
    sides: [side('a'), side('b')],
    counters: { A: b.sides.a.counters ?? {}, B: b.sides.b.counters ?? {} },
    control: b.control.map((row: Holder[]) => row.map(team)),
    attacker: team(b.attacker),
  };
}

export function trackerUnit(u: Unit): TrackerUnit {
  const maxWounds = Math.max(1, u.size) * Math.max(1, u.tough || 1);
  return { id: u.id, unitId: u.id, name: unitName(u), maxWounds, wounds: maxWounds, shaken: false, activated: false, destroyed: false, xp: 0, points: u.points, aiStyle: aiStyleFor(u) };
}

/** A force's unit on the tracker, Battle-Worn when it already fought this round. */
const wornUnit = (worn: Set<string>) => (u: Unit): TrackerUnit => ({ ...trackerUnit(u), ...(worn.has(u.id) ? { worn: true } : {}) });

/**
 * Fill a side from a force (and one of its lists, or every active unit). Only comatose units stay home: with the
 * campaign, units that already fought this round come Battle-Worn. `only`: the units ticked as brought.
 */
export function loadForce(side: TrackerSide, f: Force, list: ArmyList | undefined, s: Settings, c?: Campaign, only?: string[]) {
  const all = list ? listUnits(f, list) : f.units;
  const units = all.filter((u) => u.status === 'active' && (!only || only.includes(u.id)));
  side.away = all.filter((u) => u.status === 'comatose').map(unitName);
  side.assets = undefined;
  side.name = f.name;
  side.forceId = f.id;
  side.listId = list?.id;
  side.roster = undefined;
  side.units = units.map(wornUnit(new Set(unitsUsed(f, c))));
  side.bp = units.reduce((n, u) => n + battlePoints(u, s), 0);
  side.manipulations = (f.nexus?.pending ?? []).map((text) => ({ text, used: false }));
}

/** The units to tick for a force: those it brought last time, else its latest list, else as many as fit the points. */
export function suggestUnits(f: Force, points: number, last?: string[]): string[] {
  const active = f.units.filter((u) => u.status === 'active');
  const known = (ids: string[] | undefined) => active.filter((u) => ids?.includes(u.id)).map((u) => u.id);
  const before = known(last);
  if (before.length) return before;
  const listed = known(f.lists?.[f.lists.length - 1]?.unitIds);
  if (listed.length) return listed;
  let left = points || Infinity;
  const fit = active.filter((u) => u.points <= left && ((left -= u.points), true));
  return (fit.length ? fit : active).map((u) => u.id);
}

/** A solo patrol: some of one force's active units against the AI, and a random Void Echoes army when one is given. */
export function patrolBattle(mission: MissionDef, id: string, startedAt: string, f: Force, unitIds: string[], s: Settings, echoes?: Unit[], c?: Campaign): TrackedBattle {
  const b = newBattle(mission, id, startedAt, Math.random, FORMATS.find((x) => x.label === '1 v AI'));
  b.patrol = true;
  const me = b.sides.find((x) => !x.ai)!;
  const units = f.units.filter((u) => u.status === 'active' && unitIds.includes(u.id));
  loadForce(me, f, undefined, s);
  me.units = units.map(wornUnit(new Set(unitsUsed(f, c))));
  me.bp = units.reduce((n, u) => n + battlePoints(u, s), 0);
  const ai = b.sides.find((x) => x.ai);
  if (ai && echoes) loadUnits(ai, ECHOES.name, echoes);
  return b;
}

/** Resize every round's markers, keeping what was already set. */
export function setObjectives(b: TrackedBattle, n: number) {
  b.objectives = Math.max(0, n);
  b.control = b.control.map((row) => Array.from({ length: b.objectives }, (_, i) => row[i] ?? ''));
}

/** Markers stay seized, so a new round starts with the last round's control. */
export function nextRound(b: TrackedBattle) {
  const last = b.control[b.round - 1] ?? [];
  b.round += 1;
  b.control[b.round - 1] ??= [...last];
  for (const side of b.sides) for (const u of side.units) u.activated = false;
}

export function prevRound(b: TrackedBattle) {
  if (b.round > 1) b.round -= 1;
}

/** Take a "next round" back (`before`: the battle as it was), keeping what has been marked since: only the round, its row of
 *  markers and the activations it cleared go back. Nothing happens once the battle is further on still. */
export function undoNextRound(b: TrackedBattle, before: TrackedBattle) {
  const to = before.round + 1;
  if (b.round > to) return;
  for (const side of b.sides) {
    const was = before.sides.find((x) => x.id === side.id);
    for (const u of side.units) u.activated ||= !!was?.units.find((x) => x.id === u.id)?.activated;
  }
  // The row it added goes; a marker tapped in it since was tapped in what is now the running round again.
  if (before.control.length < to && b.control.length === to) {
    const added = b.control.pop()!;
    const started = before.control[before.round - 1] ?? [];
    const row = b.control[before.round - 1];
    if (row) added.forEach((h, i) => { if (h !== (started[i] ?? '')) row[i] = h; });
  }
  if (b.round === to) b.round = before.round;
}

/** Take a lower marker count (`to`) back: the dropped markers return with who held them, the rest stay as they are now. */
export function undoFewerMarkers(b: TrackedBattle, before: TrackedBattle, to: number) {
  b.objectives = Math.max(b.objectives, before.objectives);
  b.control = b.control.map((row, r) => {
    // A round played since has no row from before: the dropped markers carry on from the last one that does.
    const old = before.control[Math.min(r, before.control.length - 1)] ?? [];
    return Array.from({ length: b.objectives }, (_, i) => (row[i] === undefined || (i >= to && !row[i]) ? old[i] ?? '' : row[i]));
  });
}

/** Tapping a marker steps through nobody, each team, then contested. */
export function cycleHolder(b: TrackedBattle, h: Holder): Holder {
  const cycle: Holder[] = ['', ...teamsOf(b), 'x'];
  return cycle[(cycle.indexOf(h) + 1) % cycle.length];
}

/** Set a marker for the current round. Later rounds that still matched the old value follow along. */
export function setHolder(b: TrackedBattle, marker: number, h: Holder) {
  const r = b.round - 1;
  const old = b.control[r][marker];
  b.control[r][marker] = h;
  for (let i = r + 1; i < b.control.length && b.control[i][marker] === old; i++) b.control[i][marker] = h;
}

export const held = (row: Holder[] | undefined, t: TeamKey) => (row ?? []).filter((h) => h === t).length;

export interface TeamScore {
  objectives: number;
  counters: number;
  total: number;
}

/** VP so far, per team. With 'last' scoring, objectives (and the bonus for holding the most) count the most recent round only. */
export function score(b: TrackedBattle): Partial<Record<TeamKey, TeamScore>> {
  const { objectiveVp, when, mostBonus } = b.mission.scoring;
  const teams = teamsOf(b);
  const rounds = b.control.slice(0, b.round);
  const scored = (w: 'every' | 'last') => (w === 'every' ? rounds : rounds.slice(-1));
  const out: Partial<Record<TeamKey, TeamScore>> = {};
  for (const t of teams) {
    let objectives = scored(when).reduce((n, row) => n + held(row, t), 0) * objectiveVp;
    if (mostBonus) objectives += scored(mostBonus.when).filter((row) => teams.every((o) => o === t || held(row, t) > held(row, o))).length * mostBonus.vp;
    const counters = (b.mission.counters ?? []).reduce((n, c) => n + (b.counters[t]?.[c.id] ?? 0) * c.vp, 0);
    const adjust = membersOf(b, t).reduce((n, x) => n + x.vpAdjust, 0);
    out[t] = { objectives, counters, total: objectives + counters + adjust };
  }
  return out;
}

/** The teams on the most VP: one is a win, several a draw between them. */
export function leaders(b: TrackedBattle): TeamKey[] {
  const teams = teamsOf(b);
  if (b.auto) return b.auto.winner === 'draw' ? teams : teams.filter((t) => t === b.auto!.winner);
  const s = score(b);
  const top = Math.max(...teams.map((t) => s[t]!.total));
  return teams.filter((t) => s[t]!.total === top);
}

export function winner(b: TrackedBattle): TeamKey | 'draw' {
  const l = leaders(b);
  return l.length === 1 ? l[0] : 'draw';
}

/** A side's result: its team won, drew for first, or lost (in a free-for-all, everyone but the leader loses). */
export function resultFor(b: TrackedBattle, sideId: string): BattleResult {
  const t = b.sides.find((x) => x.id === sideId)?.team;
  const l = leaders(b);
  return !t || !l.includes(t) ? 'loss' : l.length === 1 ? 'win' : 'draw';
}

/** The mission rules to show this round. */
export function roundRules(b: TrackedBattle): MissionRule[] {
  return (b.mission.rules ?? []).filter((r) => r.round === undefined || r.round === b.round);
}

/** The buildings at the sector that change the battle, plus a Signal Jammer its owner has next door. For its defender. */
export function sectorDefences(c: Campaign | undefined, sectorId: string | undefined): { id: string; name: string; desc: string; from?: string }[] {
  const sector = c?.sectors.find((s) => s.id === sectorId);
  if (!c || !sector) return [];
  const here = BUILDINGS.filter((b) => b.rule === 'table' && hasBuilding(sector, b.id)).map(({ id, name, desc }) => ({ id, name, desc }));
  if (here.some((b) => b.id === 'jammer') || !sector.owner || !isPlaced(sector)) return here;
  const next = c.sectors.find((s) => s.owner === sector.owner && hasBuilding(s, 'jammer') && isPlaced(s) && hexDistance(s, sector) === 1);
  const jammer = next && BUILDINGS.find((b) => b.id === 'jammer');
  return jammer ? [...here, { id: jammer.id, name: jammer.name, desc: jammer.desc, from: next.name }] : here;
}

/** How many times a Strategic Asset can be ticked off in one battle, and how many are ticked (older battles only have `used`). */
export const assetUses = (key: string) => (key === 'rerolls' ? FORTUNE_REROLLS : 1);
export const assetTicked = (a: { key: string; used: boolean; rolled?: number }) => (a.used ? assetUses(a.key) : a.rolled ?? 0);

/** Can't this side use Combat Manipulations: it attacks a sector under a Signal Jammer. */
export const jammed = (b: TrackedBattle, side: TrackerSide, c: Campaign | undefined) =>
  !!b.attacker && side.team === b.attacker && sectorDefences(c, b.sectorId).some((d) => d.id === 'jammer');

const PORT = 'Militarized Space Port';

/**
 * Give each faction in the battle what it earned for it, once, on its first side: the free Combat Manipulations of its
 * Space Ports, and the Strategic Assets it spent this round that no other battle has used. Safe to call again.
 */
export function addExtras(b: TrackedBattle, c: Campaign | undefined, forces: Force[]) {
  if (!c || b.patrol || b.practice) return;
  const seen = new Set<string>();
  const factionOf = (x: TrackerSide) => forces.find((f) => f.id === x.forceId)?.nexus?.factionId;
  for (const side of b.sides) {
    const factionId = factionOf(side);
    if (!factionId || seen.has(factionId)) continue;
    seen.add(factionId);
    const team = b.sides.filter((x) => factionOf(x) === factionId);
    if (team.some((x) => x.assets)) continue;
    const free = (why: string) => side.manipulations.push({ text: `${MANIPULATION_PREFIX}: any (${why})`, used: false, extra: true });
    // One kept from an earlier zone or quick battle takes the place of a new one, so they don't pile up.
    const kept = team.flatMap((x) => x.manipulations).filter((m) => m.text.includes(PORT)).length;
    const ports = ownedSectors(c, factionId).filter((s) => benefitOf(s)?.id === 'spacePort').length;
    for (let i = kept; i < ports; i++) free(PORT);
    const spent = (c.assetsSpent ?? []).filter((a) => a.factionId === factionId && a.round === currentRound(c) && a.asset !== 'forcedMarch' && (!a.battleId || a.battleId === b.id));
    for (const a of spent) if (a.asset === 'manipulation') free(STRATEGIC_ASSETS.find((x) => x.key === a.asset)!.name);
    side.assets = spent.map((a) => ({ id: a.id, key: a.asset, used: false }));
  }
}

/**
 * Remember which battle the sides' Strategic Assets went into, so the round's next battle doesn't get them again. A zone or
 * quick battle doesn't play them, so there only the ticked ones went (Covert support is on the side's list, played or kept).
 */
export function settleAssets(b: TrackedBattle, c: Campaign) {
  const ids = new Set(b.sides.flatMap((x) => (x.assets ?? []).filter((a) => !b.auto || a.used || a.rolled || a.key === 'manipulation').map((a) => a.id)));
  if (ids.size) c.assetsSpent = (c.assetsSpent ?? []).map((a) => (ids.has(a.id) && !a.battleId ? { ...a, battleId: b.id } : a));
}

/** Nexus Wars context for the sector fought over: supply bonuses and free manipulations. */
export function nexusNotes(b: TrackedBattle, c: Campaign | undefined, forces: Force[]): string[] {
  const notes: string[] = [];
  const sector = c?.sectors.find((s) => s.id === b.sectorId);
  if (sector && b.attacker) {
    const defenders = b.sides.filter((x) => x.team !== b.attacker);
    if (isReinforced(sector) && defenders.length)
      notes.push(`${defenders.map((x) => x.name).join(' & ')} ${defenders.length > 1 ? 'defend' : 'defends'} a Reinforced sector: +200 Supply limit.`);
    const rating = c && ratingFor(sector, teamFaction(b, b.attacker, c, forces), c);
    if (rating !== undefined && aiDefended(sector)) notes.push(`${sector.name}'s AI garrison: ${rating} Supply.`);
    for (const m of (sector.modifiers ?? []).map(modifierOf)) if (m) notes.push(`Sector modifier, ${m.name}: ${m.desc}`);
    for (const x of membersOf(b, b.attacker))
      if (x.manipulations.some((m) => m.text.startsWith(ORGANIZED_STRIKE))) notes.push(`${x.name} attacks with an Organized Strike: +200 Supply limit.`);
  }
  if (c && b.crisis && c.crisis?.round === b.crisis) {
    const lord = lordById(c.crisis.lord);
    const at = c.sectors.find((s) => s.id === c.crisis!.sectorId);
    if (lord) notes.push(`Nexus Crisis at ${at?.name ?? 'the Voidspawn'}: ${lord.name} leads the ${ECHOES.name}, as their most expensive unit. ${lord.desc}`);
    notes.push(`Destroying ${lord?.name ?? 'the Echo Lord'} is worth +${NEXUS_CRISIS.lordVp} VP. Win: every force earns ${NEXUS_CRISIS.winUs} Umbra Shards, and the force with the most unit XP gets a ${NEXUS_CRISIS.mvpTier} relic.`);
  }
  const event = c && activeEvent(c);
  if (event?.battle) notes.push(`Galactic event, ${event.name}: ${event.battle}`);
  return notes;
}

/** The Nexus faction a team plays for: its first force linked to a faction, else 'ai' for an AI team, else ''. */
export function teamFaction(b: TrackedBattle, t: TeamKey, c: Campaign, forces: Force[]): string {
  for (const x of membersOf(b, t)) {
    const id = forces.find((f) => f.id === x.forceId)?.nexus?.factionId;
    if (id && c.factions.some((f) => f.id === id)) return id;
  }
  return membersOf(b, t).some((x) => x.ai) ? 'ai' : '';
}

/**
 * Set a new battle up to be fought over a sector: team A attacks for a faction, team B defends.
 * A team's first player gets their faction's force loaded: the attacking detachment if given, else the faction's only force.
 */
export function atSector(b: TrackedBattle, c: Campaign, forces: Force[], s: Settings, sectorId: string, attacker: string, forceId?: string | string[]) {
  b.sectorId = sectorId;
  b.attacker = 'A';
  const owner = c.sectors.find((x) => x.id === sectorId)?.owner;
  const load = (t: TeamKey, factionId: string | undefined, pick?: string, side = membersOf(b, t).find((x) => !x.ai)) => {
    const theirs = forces.filter((f) => factionId && f.nexus?.factionId === factionId);
    const one = theirs.find((f) => f.id === pick) ?? (theirs.length === 1 ? theirs[0] : undefined);
    if (side && one) loadForce(side, one, undefined, s, c);
  };
  // A muster: each of the faction's detachments takes its own side on team A.
  const ids = Array.isArray(forceId) ? forceId : forceId ? [forceId] : [];
  if (ids.length > 1) {
    const players = () => membersOf(b, 'A').filter((x) => !x.ai);
    while (players().length < ids.length) addSide(b, 'A');
    ids.forEach((id, i) => load('A', attacker, id, players()[i]));
  } else load('A', attacker, ids[0]);
  if (owner !== attacker) load('B', owner);
}

/** How big an army to make for an AI side: the garrison it stands for, else the biggest team against it, else the table's points. */
export function enemyPoints(b: TrackedBattle, side: TrackerSide, c: Campaign | undefined, forces: Force[]): number {
  const against = teamsOf(b).filter((t) => t !== side.team);
  const loaded = Math.max(0, ...against.map((t) => membersOf(b, t).reduce((n, x) => n + sidePoints(x), 0)));
  const sector = c?.sectors.find((x) => x.id === b.sectorId);
  if (c && sector && b.attacker && side.team !== b.attacker && aiDefended(sector)) {
    if (b.raid) {
      const raiders = membersOf(b, b.attacker).reduce((n, x) => {
        const f = forces.find((y) => y.id === x.forceId);
        return n + (f ? supplyLimit(f) : 0);
      }, 0);
      if (raiders) return raiders;
    } else {
      const rating = ratingFor(sector, teamFaction(b, b.attacker, c, forces), c);
      if (rating) return rating;
    }
  }
  const reinforced = sector && isReinforced(sector) && b.attacker && side.team !== b.attacker ? NEXUS_REINFORCE_BONUS : 0;
  return (loaded || b.points || 0) + reinforced;
}


/** Make an AI side's Echo army: the sector's own garrison when it holds one, else a random one of that size. Units with the same name get a letter. */
export function echoArmy(b: TrackedBattle, side: TrackerSide, c: Campaign | undefined, book: CatalogBook, points: number, rand = Math.random) {
  const sector = c?.sectors.find((x) => x.id === b.sectorId);
  const holds = sector && b.attacker && side.team !== b.attacker && aiDefended(sector);
  const units = holds ? garrison(sector, book, points, garrisonRand(sector, c?.round)) : randomEchoes(book, points, rand);
  loadUnits(side, /^AI( \d+)?$/.test(side.name) ? ECHOES.name : side.name, units);
  const names = side.units.map((u) => u.name);
  side.units.forEach((u, i) => {
    if (names.filter((n) => n === names[i]).length > 1) u.name = `${names[i]} ${String.fromCharCode(65 + names.slice(0, i).filter((n) => n === names[i]).length)}`;
  });
}

/** Another set of sides, keeping the armies already picked: players stay players in order, and so do AI sides. */
export function reformat(b: TrackedBattle, format: (typeof FORMATS)[number]) {
  const old = { player: b.sides.filter((x) => !x.ai && (x.units.length || x.forceId)), ai: b.sides.filter((x) => x.ai && x.units.length) };
  b.sides = [];
  format.teams.forEach((team, i) => team.forEach((kind) => {
    const side = addSide(b, TEAMS[i], kind === 'ai');
    const was = old[kind].shift();
    if (was) Object.assign(side, { ...was, id: side.id, team: side.team, ai: side.ai });
  }));
  cleanTeams(b);
}

/** Why a battle can't start yet: nobody has an army (unless it's a practice game), or the map couldn't tell the sides apart. */
export function startProblem(b: TrackedBattle, c: Campaign | undefined, forces: Force[]): string | undefined {
  if (b.practice) return undefined;
  const players = b.sides.filter((x) => !x.ai);
  if (!players.some((x) => x.units.length)) return players.some((x) => x.forceId) ? 'Tick the units you brought.' : 'Pick a force first.';
  const twice = b.sides.find((x, i) => x.forceId && b.sides.findIndex((y) => y.forceId === x.forceId) < i);
  if (twice) return `${twice.name} is on two sides.`;
  if (!c || !b.sectorId || !b.attacker) return undefined;
  const attacker = teamFaction(b, b.attacker, c, forces);
  if (!attacker) return "Pick the attacker's force.";
  if (teamsOf(b).some((t) => t !== b.attacker && teamFaction(b, t, c, forces) === attacker)) return `Both sides are ${factionName(c, attacker)}. Change one of them.`;
  return undefined;
}

/**
 * The set-up a game night table needs: its sides, points, mission and notes. A Marauder or skirmish table isn't fought
 * over a sector. A side whose force the table doesn't name gets one of its faction's, from `mine` (force ids) first.
 */
export function atTable(t: NightTable, id: string, startedAt: string, c: Campaign, forces: Force[], s: Settings, rand = Math.random, mine: string[] = []): TrackedBattle {
  const label = t.factions.length > 1 ? '1 v 1' : '1 v AI';
  const b = newBattle(t.mission, id, startedAt, rand, FORMATS.find((f) => f.label === label));
  b.points = t.points;
  if (t.notes.length) b.brief = t.notes.map((n) => (/[.!?]$/.test(n) ? n : `${n}.`));
  if (t.sectorId && t.kind !== 'marauder') {
    atSector(b, c, forces, s, t.sectorId, t.factions[0], t.forceIds ?? t.forceId);
    if (t.raid) b.raid = true;
  }
  for (const side of b.sides) {
    if (side.ai || side.forceId) continue;
    const factionId = t.factions[side.team === b.sides[0].team ? 0 : 1];
    const theirs = forces.filter((f) => f.nexus?.factionId === factionId && f.units.some((u) => u.status === 'active') && !b.sides.some((x) => x.forceId === f.id));
    const pick = theirs.find((f) => mine.includes(f.id)) ?? theirs[0];
    if (pick) loadForce(side, pick, undefined, s, c);
  }
  const ai = b.sides.find((x) => x.ai);
  if (ai && t.foe) ai.name = t.foe;
  return b;
}

const aiDefendedSector = (s: { owner?: string }) => !s.owner || s.owner === ECHOES.id;

export type SectorGame = { event: Omit<CampaignEvent, 'id' | 'date'> } | { problem: string };

/**
 * The campaign log entry a battle over a Nexus sector makes when it's finished, or why it can't make one.
 * Undefined when the battle isn't fought over a sector. The defender is the team holding the sector, if one does.
 */
export function sectorGame(b: TrackedBattle, c: Campaign | undefined, forces: Force[]): SectorGame | undefined {
  if (!c || !b.sectorId || b.practice) return undefined;
  if (b.sectorId.startsWith('band-')) return undefined; // a Marauder band fight, not over a sector
  const sector = c.sectors.find((s) => s.id === b.sectorId);
  if (!sector) return { problem: 'The sector fought over is no longer in the campaign.' };
  if (!b.attacker) return { problem: 'Pick the attacking team under Setup to update the war map.' };
  const faction = (t: TeamKey) => teamFaction(b, t, c, forces);
  const attacker = faction(b.attacker);
  if (!attacker) return { problem: `${teamName(b, b.attacker)} isn't playing for a Nexus faction: load a force linked to one, or set the side to the AI.` };
  const defenders = teamsOf(b).filter((t) => t !== b.attacker).map(faction);
  const standIn = standInFor(b, c, forces);
  const defender = standIn || (defenders.find((x) => x && x === sector.owner) ?? defenders.find(Boolean) ?? sector.owner ?? '');
  const w = winner(b);
  let won = w === 'draw' ? '' : faction(w);
  if (w !== 'draw' && !won) return { problem: `${teamName(b, w)} won but isn't playing for a Nexus faction, so the map can't tell who takes ${sector.name}.` };
  if (standIn && won === ECHOES.id) won = standIn;
  const sc = score(b);
  const notes = (b.auto
    ? `Quick battle: ${teamsOf(b).map((t) => `${teamName(b, t)} dealt ${b.auto!.dealt[t] ?? 0}`).join(', ')} pts.`
    : `${b.mission.name}: ${teamsOf(b).map((t) => `${teamName(b, t)} ${sc[t]!.total}`).join(', ')} VP.`)
    + (standIn ? ` The ${ECHOES.name} stood in for ${factionName(c, standIn)}.` : '');
  const mine = [...new Set(membersOf(b, b.attacker).map((x) => forces.find((f) => f.id === x.forceId)).filter((f) => f?.nexus?.factionId === attacker).map((f) => f!.id))];
  const forceId = mine[0];
  const stories = b.auto?.stories;
  // A raid takes nothing: the win cuts the garrison instead (recordSectorGame).
  const raidSupply = mine.reduce((n, id) => n + supplyLimit(forces.find((f) => f.id === id)!), 0);
  const raid = b.raid && aiDefendedSector(sector) ? { raid: { cut: 0, ...(raidSupply ? { supply: raidSupply } : {}) } } : {};
  return { event: { sectorId: sector.id, attacker, defender, winner: won, notes: (b.raid ? 'Raid. ' : '') + notes, battleId: b.id, ...(forceId ? { forceId } : {}), ...(mine.length > 1 ? { forceIds: mine } : {}), ...raid, ...(stories?.length ? { stories } : {}) } };
}

/**
 * Set a new battle up as this round's Nexus Crisis: every faction's player on team A, against the AI on team B. A
 * faction with a single force gets it loaded. The battle is not fought over a sector.
 */
export function atCrisis(b: TrackedBattle, c: Campaign, forces: Force[], s: Settings) {
  if (!c.crisis) return;
  b.crisis = c.crisis.round;
  const players = membersOf(b, 'A').filter((x) => !x.ai);
  c.factions.forEach((f, i) => {
    const theirs = forces.filter((x) => x.nexus?.factionId === f.id);
    if (players[i] && theirs.length === 1) loadForce(players[i], theirs[0], undefined, s, c);
  });
}

/** The force whose units earned the most XP in the battle (the Crisis MVP); the first on a tie. */
export function mvpForce(b: TrackedBattle): string | undefined {
  let best: TrackerSide | undefined;
  let most = 0; // no XP earned, no MVP
  const xp = (x: TrackerSide) => x.units.reduce((n, u) => n + (u.xp ?? 0), 0);
  for (const x of b.sides) if (!x.ai && x.forceId && xp(x) > most) [best, most] = [x, xp(x)];
  return best?.forceId;
}

/** How a Crisis battle went, and its campaign log entry. A draw doesn't stop the Lord: only a win counts. */
export function crisisGame(b: TrackedBattle, c: Campaign | undefined, forces: Force[]) {
  if (!c || !b.crisis || b.practice || c.crisis?.round !== b.crisis) return undefined;
  const w = winner(b);
  const won = w !== 'draw' && membersOf(b, w).every((x) => !x.ai);
  const sc = score(b);
  const event: Omit<CampaignEvent, 'id' | 'date'> = {
    sectorId: c.crisis.sectorId, attacker: teamFaction(b, 'A', c, forces), defender: ECHOES.id, winner: won ? teamFaction(b, 'A', c, forces) : ECHOES.id,
    notes: `Nexus Crisis against ${lordById(c.crisis.lord)?.name ?? 'the Echo Lord'}: ${teamsOf(b).map((t) => `${teamName(b, t)} ${sc[t]!.total}`).join(', ')} VP.`,
    battleId: b.id, crisis: true, round: b.crisis,
  };
  return { result: won ? ('won' as const) : ('lost' as const), mvp: won ? mvpForce(b) : undefined, event };
}

/**
 * The faction an AI defender stands in for: when a player's sector is attacked and they can't make the Battle,
 * the Void Echoes fight for it, and their win holds the sector for its owner. '' when no one is standing in.
 */
export function standInFor(b: TrackedBattle, c: Campaign, forces: Force[]): string {
  const owner = c.sectors.find((s) => s.id === b.sectorId)?.owner;
  if (!b.attacker || !owner || owner === ECHOES.id || owner === teamFaction(b, b.attacker, c, forces)) return '';
  const defenders = teamsOf(b).filter((t) => t !== b.attacker).map((t) => teamFaction(b, t, c, forces));
  return defenders.length && defenders.every((x) => x === ECHOES.id) ? owner : '';
}

/** What the post-battle wizard can fill in for one side of a tracked battle. */
export function wizardPrefill(b: TrackedBattle, sideId: string, input: BattleInput, f: Force, c?: Campaign, forces: Force[] = [f]): BattleInput {
  const side = b.sides.find((x) => x.id === sideId)!;
  const opps = b.sides.filter((x) => x.team !== side.team);
  const allies = membersOf(b, side.team).filter((x) => x !== side);
  const teamBp = (t: TeamKey) => membersOf(b, t).reduce((n, x) => n + x.bp, 0);
  // Suffering rolls compare team strength: my team against the strongest opposing team.
  const oppBp = Math.max(0, ...teamsOf(b).filter((t) => t !== side.team).map(teamBp));
  const units = { ...input.units };
  const tracked = new Map(side.units.filter((t) => t.unitId).map((t) => [t.unitId!, t]));
  for (const u of f.units) {
    if (!units[u.id]) continue;
    const t = tracked.get(u.id);
    units[u.id] = t
      ? { ...emptyUnitBattle(u), in: true, destroyed: t.destroyed, killXp: t.xp ?? 0, kills: t.kills ?? 0 }
      : { ...units[u.id], in: tracked.size === 0 ? units[u.id].in : false };
  }
  const s = score(b);
  const scores = [side.team, ...teamsOf(b).filter((t) => t !== side.team)].map((t) => s[t]!.total).join('–');
  const sector = c?.sectors.find((x) => x.id === b.sectorId);
  return {
    ...input,
    opponent: opps.map((x) => x.name).join(' & '),
    result: resultFor(b, sideId),
    vsAi: opps.some((x) => x.ai),
    agendas: side.agendas.map((a) => a.name),
    ...(side.agendas.some((a) => a.count || a.done) ? { agendaTally: side.agendas.map(({ name, count, done }) => ({ name, count, done })) } : {}),
    myBp: teamBp(side.team) || input.myBp,
    oppBp: oppBp || input.oppBp,
    sectorId: sector?.id ?? input.sectorId,
    sectorName: sector?.name ?? input.sectorName,
    notes: [
      b.zoneMode
        ? `Zone battle, ${b.zoneMode === 'command' ? 'Command' : 'Quick'} (${b.mission.name}): destroyed ${b.auto?.dealt[side.team] ?? 0} pts, lost ${teamsOf(b).filter((t) => t !== side.team).reduce((n, t) => n + (b.auto?.dealt[t] ?? 0), 0)} pts.`
        : b.auto
        ? `Quick battle (${b.mission.name}): destroyed ${b.auto.dealt[side.team] ?? 0} pts, lost ${teamsOf(b).filter((t) => t !== side.team).reduce((n, t) => n + (b.auto!.dealt[t] ?? 0), 0)} pts.`
        : `${b.mission.name}, ${scores} VP after round ${b.round}.`,
      allies.length ? `Allied with ${allies.map((x) => x.name).join(' & ')}.` : '',
      ...(b.auto?.stories ?? []),
      b.notes,
    ].filter(Boolean).join(' '),
    units,
    from: { battleId: b.id, sideId },
    ...(b.patrol ? { patrol: true } : {}),
    ...(b.zoneMode ? { zone: b.zoneMode } : {}),
    ...(() => {
      if (!b.auto) return {};
      const { keep, gain } = keptManipulations(b, sideId);
      return { ...(keep.length ? { keepManipulations: keep } : {}), ...(gain.length ? { gainManipulations: gain } : {}) };
    })(),
    ...(() => {
      if (!b.raid || side.team !== b.attacker) return {};
      const f = forces.find((x) => x.id === side.forceId);
      return { raid: true, ...(f ? { raidUs: raidShards(c, supplyLimit(f)) } : {}) };
    })(),
    ...(() => {
      const xp = side.team === b.attacker ? b.underdog ?? battleUnderdog(b, c, forces) : 0;
      return xp ? { underdog: xp } : {};
    })(),
  };
}

/**
 * Underdog XP for the attackers of a battle over an AI-held sector (not a raid): its garrison over their Supply, every
 * detachment on the attacking team counted (rules/fieldCap.ts underdogXp). Paid on a win.
 */
export function battleUnderdog(b: TrackedBattle, c: Campaign | undefined, forces: Force[]): number {
  const sector = c?.sectors.find((x) => x.id === b.sectorId);
  if (!c || !sector || !b.attacker || b.raid || b.patrol || !aiDefended(sector)) return 0;
  const supply = membersOf(b, b.attacker).reduce((n, x) => {
    const f = forces.find((y) => y.id === x.forceId);
    return n + (f ? supplyLimit(f) : 0);
  }, 0);
  return underdogXp(ratingFor(sector, undefined, c), supply);
}

/** Which side of the tracked battle a force played, if it still needs recording. */
export function sideOfForce(b: TrackedBattle | undefined, forceId: string): string | undefined {
  if (!b?.ended) return undefined;
  return b.sides.find((x) => x.forceId === forceId && !b.recorded.includes(x.id))?.id;
}

// ---- Finished battles ----

/** A finished battle, shared with the group so each player can claim their rewards from it later. */
export interface FinishedBattle extends TrackedBattle {
  finishedAt: string;
}

/** Call it before the result goes into the campaign (recordSectorGame): it keeps what the sector was worth. */
export const finishBattle = (b: TrackedBattle, finishedAt: string, c?: Campaign, forces: Force[] = []): FinishedBattle => ({
  ...structuredClone(b), ...(c && b.sectorId ? { underdog: battleUnderdog(b, c, forces) } : {}), ended: true, finishedAt,
});

/**
 * Sides whose rewards have been claimed, with the force that claimed them. A claim is the battle log entry
 * the record wizard writes into the player's own force, so players never write to the same document.
 */
export function claims(b: TrackedBattle, forces: Force[]): Record<string, Force | undefined> {
  const out: Record<string, Force | undefined> = {};
  for (const id of b.recorded) out[id] = forces.find((f) => f.id === b.sides.find((x) => x.id === id)?.forceId);
  for (const f of forces) for (const r of f.battleLog ?? []) if (r.battleId === b.id && r.sideId) out[r.sideId] = f;
  return out;
}

/** "Team A wins", "Draw: A and B"… */
export function resultTitle(b: TrackedBattle): string {
  const w = winner(b);
  const drawn = leaders(b);
  if (w !== 'draw') return `${teamName(b, w)} ${membersOf(b, w).length > 1 ? 'win' : 'wins'}`;
  return drawn.length < teamsOf(b).length ? `Draw: ${drawn.map((t) => teamName(b, t)).join(' and ')}` : 'Draw';
}
