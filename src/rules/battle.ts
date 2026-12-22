import type { BattleResult, Force, Unit } from '../model/types';
import {
  BATTLE_RP,
  LEVEL_THRESHOLDS,
  CATEGORIES,
  RELICS,
  MARKED_XP,
  NO_AGENDA_XP,
  PARTICIPATION_XP,
  REWARD_TABLES,
  SCAR_TABLE,
  type RewardEntry,
  type RewardTableKey,
} from './data';
import { applyScar, levelForXp, rollDie, previousBracketXp, relicBearer, sufferingRolls, xpShown, type DeathOutcome, type ScarResult } from './engine';
import { grantRelic } from './relicVault';
import { MANIPULATION_PREFIX, NEXUS_ROUNDS, RELIC_TAKEN, emptyNexusPick, expireNexus, nexusEntry, type NexusContext, type NexusPick } from './nexus';
import { ZONE_REWARDS, type ZoneMode } from './zone/rewards';
import { SOLO_PATROL } from './downtimeData';
import { RAID } from './nexusData';

// Post-battle resolution ("Gaining Experience", "Gaining RP", "Deaths").
// resolveBattle() mutates a force draft, so the wizard can preview on a clone and apply the same code for real.

export const RISKY_GAMBLE = 'Risky Gamble';
export const RESULT_LABEL: Record<BattleResult, string> = { win: 'Victory', loss: 'Defeat', draw: 'Draw' };

export interface UnitBattle {
  in: boolean;
  destroyed: boolean;
  marked: boolean;
  /** Holding an objective at the end (for "unit holding a point" rewards). */
  holding: boolean;
  kills: number;
  /** Wounds of the models it destroyed (½ per model in 10+ model, 1-wound units). */
  killXp: number;
  /** Agenda and other bonus XP. */
  bonusXp: number;
  death: { dice: number[]; outcome: DeathOutcome } | null;
  /** How a scar was resolved: "scar:<name>" or "trait:<upgradeId>" (lose a trait instead). */
  scar: string;
}

export interface RewardPick {
  /** 1-based roll on the row's table. */
  roll: number | null;
  /** XP distributed per unit, for "to distribute" rewards. */
  alloc: Record<string, number>;
  /** Unit id for single-unit rewards; "<unitId>:<scarId>" or "<unitId>:battle" for scar removal. */
  target: string;
}

export interface BattleInput {
  date: string;
  opponent: string;
  result: BattleResult;
  vsAi: boolean;
  agendas: string[];
  /** How each agenda went at the table, from the battle tracker: a tally and whether it was done. */
  agendaTally?: { name: string; count: number; done: boolean }[];
  myBp: number;
  oppBp: number;
  notes: string;
  /** Override for the result table ('' = by result). */
  table: RewardTableKey | '';
  /** Extra RP from agendas (Priority Target, Overwhelming Victory, ...). */
  agendaRp: number;
  units: Record<string, UnitBattle>;
  rewards: Record<string, RewardPick>;
  /** Nexus Wars: the sector fought over ('' = none). */
  sectorId?: string;
  sectorName?: string;
  /** What the force's faction earns this match (from nexusGeneration). */
  nexus?: NexusContext;
  nexusPicks?: Record<string, NexusPick>;
  /** The tracked battle and side this report claims the rewards of. */
  from?: { battleId: string; sideId: string };
  /** Solo patrol (downtime): participation and kill XP only — no RP, reward rolls or Marked for Greatness. */
  patrol?: boolean;
  /** Fought as a zone battle: Command or Quick (ZONE_REWARDS: XP share, and whether it rolls rewards). Neither earns the match bonus. */
  zone?: ZoneMode;
  /** Nexus Wars: Combat Manipulations a zone or quick battle had no use for: they stay for a later battle. */
  keepManipulations?: string[];
  /** The same, for ones the side got for that battle alone (a Space Port, Covert support, added by hand): the force has them now. */
  gainManipulations?: string[];
  /** Nexus Wars: XP each unit that fought gets on a win, for attacking a garrison over its Supply (rules/fieldCap.ts). */
  underdog?: number;
  /** Nexus Wars: the side raided the sector: a win pays `raidUs` Umbra Shards (RAID.us when not given). */
  raid?: boolean;
  raidUs?: number;
  /** Who gets the overflow XP, by unit id (see shareOverflow). Absent: the units with the least XP. */
  overflow?: Record<string, number>;
}

export interface RewardRow {
  key: string;
  table: RewardTableKey;
  source: string;
  entry: RewardEntry | null;
  /** Not rolled — granted outright (e.g. Risky Gamble). */
  fixed?: boolean;
}

export const emptyPick = (): RewardPick => ({ roll: null, alloc: {}, target: '' });

export function emptyUnitBattle(u: Unit): UnitBattle {
  return { in: u.status === 'active', destroyed: false, marked: false, holding: false, kills: 0, killXp: 0, bonusXp: 0, death: null, scar: '' };
}

/**
 * "Start blank instead" on a report filled in from the tracker: a fresh report that still remembers which battle it
 * came from and whether it was a solo patrol, with the `used` units left out.
 */
export function restartInput(blank: BattleInput, prev: BattleInput, used: string[]): BattleInput {
  const next: BattleInput = { ...blank, units: { ...blank.units }, from: prev.from };
  if (prev.patrol) Object.assign(next, { patrol: true, vsAi: prev.vsAi });
  if (prev.zone) next.zone = prev.zone;
  if (prev.raid) next.raid = true;
  if (prev.underdog) next.underdog = prev.underdog;
  for (const id of used) if (next.units[id]) next.units[id] = { ...next.units[id], in: false };
  return next;
}

/** A win away from the map: it goes into the campaign log. A patrol's counts even when fought on the zone board. */
export function winsSkirmish(input: BattleInput, crisis?: unknown): boolean {
  return input.result === 'win' && !input.sectorId && !crisis && (!input.zone || !!input.patrol);
}

export const unitName = (u: Unit) => u.name || u.unitType || 'Unnamed unit';

export function mainTable(input: BattleInput): RewardTableKey {
  if (input.table) return input.table;
  if (input.vsAi) return 'ai';
  return input.result === 'win' ? 'winner' : 'loser';
}

export function participationXp(input: BattleInput): number {
  if (input.patrol) return PARTICIPATION_XP;
  if (input.agendas.includes(RISKY_GAMBLE) && input.result !== 'win') return 0;
  return input.agendas.length === 0 ? NO_AGENDA_XP : PARTICIPATION_XP;
}

export function sufferingCount(input: BattleInput): number {
  return input.result === 'loss' && !input.vsAi ? sufferingRolls(input.myBp, input.oppBp) : 0;
}

/** Every reward roll this battle earns, with special-table follow-ups inserted after their parent. */
export function rewardRows(input: BattleInput): RewardRow[] {
  if (input.patrol || (input.zone && !ZONE_REWARDS[input.zone].rolls)) return [];
  const entryOf = (key: string, table: RewardTableKey) => {
    const roll = input.rewards[key]?.roll;
    return roll ? REWARD_TABLES[table].entries[roll - 1] ?? null : null;
  };
  const base: RewardRow[] = [];
  const main = mainTable(input);
  base.push({ key: 'main', table: main, source: REWARD_TABLES[main].label, entry: entryOf('main', main) });
  if (input.agendas.includes(RISKY_GAMBLE) && input.result === 'win')
    base.push({ key: 'gamble', table: main, source: RISKY_GAMBLE, fixed: true, entry: { text: '12 XP to distribute and +1 RP', xp: 12, xpTarget: 'any', rp: 1 } });
  const n = sufferingCount(input);
  for (let i = 0; i < n; i++)
    base.push({ key: `suffer${i}`, table: 'suffering', source: `Growth Through Suffering${n > 1 ? ` ${i + 1}/${n}` : ''}`, entry: entryOf(`suffer${i}`, 'suffering') });
  // Nexus Wars: retaking a sector from the Void Echoes pays a bounty.
  if (input.nexus?.bounty) base.push({ key: 'bounty', table: 'aiSpecial', source: 'Echo bounty', entry: entryOf('bounty', 'aiSpecial') });

  const rows: RewardRow[] = [];
  for (const r of base) {
    rows.push(r);
    const sub = r.entry?.subtable;
    if (sub) rows.push({ key: `${r.key}/sub`, table: sub, source: REWARD_TABLES[sub].label, entry: entryOf(`${r.key}/sub`, sub) });
  }
  return rows;
}

/** A reward only a Nexus Wars force can take (trait tokens, a Combat Manipulation). */
export const nexusOnlyReward = (e: RewardEntry) => !!(e.traitTokens || e.manipulation);

/**
 * Roll a reward table. A force outside Nexus Wars rerolls results it can't take, unless the whole table is Nexus-only
 * (then the result stands and the wizard flags it as a To do).
 */
export function rollReward(table: RewardTableKey, inNexus: boolean, die: (sides: number) => number = rollDie): number {
  const entries = REWARD_TABLES[table].entries;
  const allowed = inNexus || entries.some((e) => !nexusOnlyReward(e));
  for (;;) {
    const roll = die(entries.length);
    if (!allowed || inNexus || !nexusOnlyReward(entries[roll - 1])) return roll;
  }
}

/** Units eligible for a single-unit XP reward. */
export function xpCandidates(units: Unit[], input: BattleInput, target: RewardEntry['xpTarget']): Unit[] {
  return units.filter((u) => {
    const r = input.units[u.id];
    if (!r?.in) return false;
    if (target === 'survivor') return !r.destroyed;
    if (target === 'holder') return r.holding;
    if (target === 'dead') return r.destroyed;
    return true;
  });
}

/** Scars gained this battle (death rolls resolved as a scar, not Comatose). */
export function battleScarUnits(units: Unit[], input: BattleInput): Unit[] {
  return units.filter((u) => {
    const r = input.units[u.id];
    return r?.in && r.destroyed && r.death?.outcome === 'scar' && r.scar.startsWith('scar:') && r.scar !== 'scar:Comatose';
  });
}

export interface UnitOutcome {
  unitId: string;
  name: string;
  played: boolean;
  parts: { label: string; xp: number }[];
  gain: number;
  xpBefore: number;
  xpAfter: number;
  levelsGained: number;
  scarName?: string;
  scarResult?: ScarResult;
  scarUndone?: boolean;
  lostTrait?: string;
  removedScars: string[];
  free: string[];
  wokeUp: boolean;
}

export interface BattleOutcome {
  units: UnitOutcome[];
  ledger: { label: string; rp: number; supply: number; us?: number }[];
  rp: number;
  supply: number;
  us: number;
  /** Materials won (Nexus Wars): banked by the wizard at the faction's bank nearest the battle (materialsLine in the summary). */
  materials: number;
  /** Nexus Wars lines (rolls, unlocks, relics). */
  nexus: string[];
  warnings: string[];
  summary: string[];
  overflow?: Overflow;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** XP past what levels a unit once: who passes it on, and who can take it. */
export interface Overflow {
  /** XP to share out: each giver's excess, halved and rounded up. */
  pool: number;
  takers: { unitId: string; name: string; room: number; given: number }[];
  /** XP the player could still hand to a unit with room (only when they share it out themselves). */
  unshared: number;
  /** XP no unit has room for. */
  lost: number;
}

/**
 * Overflow XP (the Rules page): a unit only gains enough XP to level up once a battle. The rest is halved, rounding
 * up, and handed to other units that took part, up to their own next level. `input.overflow` is the player's split;
 * without it the units with the least XP get it first. Adds the parts to each outcome.
 */
function shareOverflow(outcomes: UnitOutcome[], byId: Map<string, Unit>, input: BattleInput): Overflow | undefined {
  let pool = 0;
  const takers: (Overflow['takers'][number] & { xp: number })[] = [];
  for (const o of outcomes) {
    const u = byId.get(o.unitId)!;
    const total = round1(o.parts.reduce((n, p) => n + p.xp, 0));
    // From the XP it has now: a unit that lost a trait this battle dropped a level first.
    const next = LEVEL_THRESHOLDS.find((t) => t > u.xp) ?? Infinity;
    const room = round1(next - u.xp - total);
    if (room < 0) {
      o.parts.push({ label: 'Over one level', xp: room });
      pool += Math.min(-room, Math.ceil(-room / 2));
    } else if (room > 0 && o.played && u.status !== 'removed') {
      takers.push({ unitId: o.unitId, name: o.name, room, given: 0, xp: u.xp + total });
    }
  }
  pool = round1(pool);
  if (!pool) return undefined;
  let left = pool;
  const give = (t: (typeof takers)[number], n: number) => {
    const k = round1(Math.max(0, Math.min(n, t.room - t.given, left)));
    t.given = round1(t.given + k);
    left = round1(left - k);
  };
  if (input.overflow) for (const t of takers) give(t, input.overflow[t.unitId] ?? 0);
  else {
    // One point at a time to whoever has the least XP and still has room.
    while (left > 0) {
      const open = takers.filter((t) => t.given < t.room).sort((a, b) => a.xp + a.given - (b.xp + b.given));
      if (!open.length) break;
      give(open[0], 1);
    }
  }
  for (const t of takers) if (t.given) outcomes.find((o) => o.unitId === t.unitId)!.parts.push({ label: 'Shared overflow', xp: t.given });
  const unshared = round1(Math.min(left, takers.reduce((n, t) => n + t.room - t.given, 0)));
  return { pool, takers: takers.map(({ xp: _, ...t }) => t), unshared, lost: round1(left - unshared) };
}

/** The summary line for a battle's Materials until they're banked (the wizard swaps in where they went). */
export const materialsLine = (n: number) => `+${n} Materials for the bank nearest the battle`;

export function resolveBattle(force: Force, input: BattleInput, newId: () => string): BattleOutcome {
  const units = force.units.filter((u) => u.status !== 'removed' && input.units[u.id]);
  const warnings: string[] = [];
  const extra: Record<string, { label: string; xp: number }[]> = {};
  const addXp = (id: string, label: string, xp: number) => void (extra[id] ??= []).push({ label, xp });
  const undoBattleScar = new Set<string>();
  const removeScars: Record<string, string[]> = {};
  const free: Record<string, string[]> = {};
  const byId = new Map(units.map((u) => [u.id, u]));
  let us = 0;
  let materials = 0;
  let lostMaterials = false;
  /** Nexus rewards from the reward tables, applied once last match's Nexus items expire. */
  const nexusRewards: { source: string; tokens: number; manipulation: boolean }[] = [];

  const ledger: BattleOutcome['ledger'] = [{
    label: `${input.patrol ? 'Solo patrol' : 'Battle'} vs ${input.opponent || 'unknown'} — ${RESULT_LABEL[input.result]}${input.vsAi ? ' (AI)' : ''}`,
    rp: input.patrol ? SOLO_PATROL.rp : BATTLE_RP + input.agendaRp,
    supply: 0,
  }];

  if (units.filter((u) => input.units[u.id].in && input.units[u.id].marked).length > 1)
    warnings.push('Only one unit can be Marked for Greatness.');

  for (const row of rewardRows(input)) {
    const e = row.entry;
    const pick = input.rewards[row.key] ?? emptyPick();
    if (!e) {
      warnings.push(`${row.source}: not rolled yet.`);
      continue;
    }
    if (e.materials) {
      if (force.nexus) materials += e.materials;
      else lostMaterials = true;
    }
    if (e.rp || e.supply || e.us || e.materials) {
      ledger.push({ label: `${row.source}: ${e.text}`, rp: e.rp ?? 0, supply: e.supply ?? 0, ...(e.us ? { us: e.us } : {}) });
      us += e.us ?? 0;
    }
    if (nexusOnlyReward(e)) {
      if (force.nexus) nexusRewards.push({ source: row.source, tokens: e.traitTokens ?? 0, manipulation: !!e.manipulation });
      else warnings.push(`${row.source}: this force isn't in Nexus Wars — re-roll.`);
    }
    if (e.xp) {
      if (e.xpTarget === 'any') {
        let given = 0;
        for (const [id, xp] of Object.entries(pick.alloc)) {
          if (xp > 0 && byId.has(id) && input.units[id].in) {
            addXp(id, row.source, xp);
            given += xp;
          }
        }
        if (given < e.xp) warnings.push(`${row.source}: ${e.xp - given} of ${e.xp} XP not distributed.`);
        if (given > e.xp) warnings.push(`${row.source}: ${given} XP distributed but only ${e.xp} available.`);
      } else if (pick.target && xpCandidates(units, input, e.xpTarget).some((u) => u.id === pick.target)) {
        addXp(pick.target, row.source, e.xp);
      } else {
        warnings.push(`${row.source}: choose a unit for ${e.xp} XP.`);
      }
    }
    if (e.removeScar) {
      const [id, scarId] = pick.target.split(':');
      const noBattleScars = e.removeScar === 'battle' && battleScarUnits(units, input).length === 0;
      if (!id || !byId.has(id)) {
        // Winners 1 still gives its XP without a scar to undo; a scar-only reward is re-rolled.
        if (!noBattleScars) warnings.push(`${row.source}: choose a scar to remove.`);
        else if (!e.xp) warnings.push(`${row.source}: no scars were gained this battle — re-roll.`);
      }
      else if (scarId === 'battle') undoBattleScar.add(id);
      else (removeScars[id] ??= []).push(scarId);
    }
    if (e.free) {
      if (byId.has(pick.target)) (free[pick.target] ??= []).push(e.free);
      else warnings.push(`${row.source}: choose a unit for the ${e.free.toLowerCase()}.`);
    }
  }

  // ---- Nexus Wars ----
  const nexusLines: string[] = [];
  const relicGains: { unitId: string; name: string }[] = [];
  if (force.nexus) {
    const n = force.nexus;
    expireNexus(n, input.keepManipulations, input.gainManipulations);
    for (const r of nexusRewards) {
      if (r.tokens) {
        n.traitTokens += r.tokens;
        nexusLines.push(`${r.source}: +${r.tokens} Nexus trait token${r.tokens > 1 ? 's' : ''}.`);
      }
      if (r.manipulation) {
        n.pending.push(`${MANIPULATION_PREFIX}: any (free)`);
        nexusLines.push(`${r.source}: a free Combat Manipulation for the next match.`);
      }
    }
    nexusLines.push(...(input.nexus?.notes ?? []));
    const addUs = (source: string, k: number) => {
      us += k;
      ledger.push({ label: `Nexus — ${source}`, rp: 0, supply: 0, us: k });
    };
    const addSupply = (source: string, k: number) => ledger.push({ label: `Nexus — ${source}`, rp: 0, supply: k });
    const relic = (source: string, pick: NexusPick, fixed?: string) => {
      const name = fixed ?? pick.choice;
      if (name && byId.has(pick.target)) relicGains.push({ unitId: pick.target, name });
      else warnings.push(`${source}: choose a relic and a unit.`);
    };
    // A won raid pays Umbra Shards.
    if (input.raid && input.result === 'win') addUs('Raid', input.raidUs ?? RAID.us);
    for (const item of input.nexus?.items ?? []) {
      const pick = input.nexusPicks?.[item.key] ?? emptyNexusPick();
      const src = item.source;
      switch (item.kind) {
        case 'us': addUs(src, item.us ?? 0); break;
        case 'matchBonus': {
          const round = input.nexus?.round ?? 0;
          const mb = n.matchBonus?.round === round ? n.matchBonus : { round, count: 0 };
          if (mb.count + (input.nexus?.matchesElsewhere ?? 0) >= NEXUS_ROUNDS.matchBonusMax) nexusLines.push(`${src}: already earned ${NEXUS_ROUNDS.matchBonusMax} this round.`);
          else {
            n.matchBonus = { round, count: mb.count + 1 };
            addUs(src, item.us ?? 0);
          }
          break;
        }
        case 'supply': addSupply(src, item.supply ?? 0); break;
        case 'shardRoll':
          if (!pick.roll) warnings.push(`${src}: not rolled yet.`);
          else if (pick.roll >= NEXUS_ROUNDS.shardMineRoll) addUs(`${src} (rolled ${pick.roll})`, NEXUS_ROUNDS.shardMineUs);
          else nexusLines.push(`${src}: rolled ${pick.roll} — no shard.`);
          break;
        case 'relic':
          relic(src, pick, item.relic);
          break;
        case 'relicSteal':
          if (pick.choice !== RELIC_TAKEN) nexusLines.push(`${src}: not taken.`);
          else if (!relicBearer(byId.get(pick.target))) warnings.push(`${src}: choose the Hero (or Heroic Rise unit) that took it.`);
          else relicGains.push({ unitId: pick.target, name: item.relic! });
          break;
        case 'relicRoll':
          if (!pick.roll) warnings.push(`${src}: not rolled yet.`);
          else if (pick.roll === 6) relic(src, pick);
          else nexusLines.push(`${src}: rolled ${pick.roll} — no relic.`);
          break;
        case 'research':
          if (!CATEGORIES.includes(pick.choice as never)) warnings.push(`${src}: choose a Nexus Traits table.`);
          else {
            if (n.tempTables !== 'all' && !n.tempTables.includes(pick.choice as never)) n.tempTables.push(pick.choice as never);
            nexusLines.push(`${src}: ${pick.choice} Nexus traits unlocked until your next round income.`);
          }
          break;
        case 'manipulation':
          n.pending.push(`${MANIPULATION_PREFIX}: ${pick.choice || 'any'} (free)`);
          nexusLines.push(`${src}: a free Combat Manipulation for the next match.`);
          break;
        case 'medicae':
        case 'anomaly':
        case 'void': {
          const e = nexusEntry(item, pick);
          if (!e) {
            warnings.push(`${src}: not rolled yet.`);
            break;
          }
          const label = `${src}${pick.roll && item.kind !== 'medicae' ? ` (${pick.roll})` : ''}: ${e.text}`;
          if (e.us) addUs(label, e.us);
          if (e.supply) addSupply(label, e.supply);
          if (e.materials) materials += e.materials;
          if (e.xp) {
            let given = 0;
            for (const [id, xp] of Object.entries(pick.alloc)) {
              if (xp > 0 && byId.has(id)) {
                addXp(id, src, xp);
                given += xp;
              }
            }
            if (given !== e.xp) warnings.push(`${src}: ${given} of ${e.xp} XP distributed.`);
          }
          if (e.removeScar) {
            const [id, scarId] = pick.target.split(':');
            if (id && byId.has(id) && scarId) (removeScars[id] ??= []).push(scarId);
            else warnings.push(`${src}: choose a scar to remove.`);
          }
          if (e.free) {
            if (byId.has(pick.target)) (free[pick.target] ??= []).push(e.free);
            else warnings.push(`${src}: choose a unit for the ${e.free.toLowerCase()}.`);
          }
          if (e.nexusRelic) relic(src, pick);
          if (e.unlockAll) n.tempTables = 'all';
          if (e.traitToken) n.traitTokens += 1;
          if (!e.us && !e.supply) nexusLines.push(label);
          break;
        }
      }
    }
  }
  force.umbraShards += us;

  const part = participationXp(input);
  const outcomes: UnitOutcome[] = [];
  for (const u of units) {
    const r = input.units[u.id];
    const name = unitName(u);
    const xpBefore = u.xp;
    const parts: { label: string; xp: number }[] = [];
    // A solo patrol is too small to count as the battle a comatose unit sits out.
    const wokeUp = u.status === 'comatose' && !input.patrol;
    if (wokeUp) u.status = 'active';

    if (r.in) {
      u.battles += 1;
      u.kills += r.kills;
      if (part) parts.push({ label: 'Participation', xp: part });
      if (r.marked && !input.patrol) parts.push({ label: 'Marked for Greatness', xp: MARKED_XP });
      if (r.killXp) parts.push({ label: 'Kills', xp: r.killXp });
      if (r.bonusXp && !input.patrol) parts.push({ label: 'Agendas / bonus', xp: r.bonusXp });
      if (r.destroyed && r.death?.outcome === 'xp') parts.push({ label: 'Death roll', xp: 1 });
      if (input.underdog && input.result === 'win' && !input.patrol) parts.push({ label: 'Underdog', xp: input.underdog });
    }
    // A zone battle earns a share of the XP a table game would (what its reward rolls give comes on top, in full).
    // That goes for a solo patrol fought there too: a browser battle always pays less than one at the table.
    if (input.zone) for (const p of parts) p.xp = Math.round(p.xp * ZONE_REWARDS[input.zone].xp * 10) / 10;
    // A solo patrol pays its share of the battle's XP.
    if (input.patrol) for (const p of parts) p.xp = Math.round(p.xp * SOLO_PATROL.xp * 10) / 10;
    // Glory Seekers: every unit that fought and lived earns a little more, in full however the battle was fought.
    if (r.in && !r.destroyed && input.nexus?.glory && !input.patrol) parts.push({ label: 'Glory Seekers', xp: input.nexus.glory });
    parts.push(...(extra[u.id] ?? []));

    const o: UnitOutcome = { unitId: u.id, name, played: r.in, parts, gain: 0, xpBefore, xpAfter: 0, levelsGained: 0, removedScars: [], free: free[u.id] ?? [], wokeUp };

    const drop = removeScars[u.id] ?? [];
    o.removedScars = u.scars.filter((s) => drop.includes(s.id)).map((s) => s.name);
    u.scars = u.scars.filter((s) => !drop.includes(s.id));

    if (r.in && r.destroyed) {
      if (!r.death) warnings.push(`${name}: death roll not made.`);
      else if (r.death.outcome === 'scar') {
        if (r.scar.startsWith('trait:')) {
          const up = u.upgrades.find((x) => `trait:${x.id}` === r.scar);
          if (up) {
            u.upgrades = u.upgrades.filter((x) => x !== up);
            u.xp = previousBracketXp(u.xp);
            o.lostTrait = up.name;
          } else warnings.push(`${name}: the trait to lose no longer exists.`);
        } else if (r.scar.startsWith('scar:')) {
          const scar = r.scar.slice(5);
          // No unit gets the same scar twice (rollScarEntry): one it already has is left for another roll or pick.
          if (!undoBattleScar.has(u.id) && u.scars.some((s) => s.name === scar)) warnings.push(`${name}: already has ${scar}, so roll or pick another scar.`);
          else {
            o.scarName = scar;
            if (undoBattleScar.has(u.id)) o.scarUndone = true;
            else o.scarResult = applyScar(u, { id: newId(), name: scar, desc: SCAR_TABLE.find((s) => s.name === scar)?.desc });
          }
        } else warnings.push(`${name}: scar not resolved.`);
      }
    }

    outcomes.push(o);
  }

  const overflow = shareOverflow(outcomes, byId, input);
  if (overflow?.unshared) warnings.push(`${overflow.unshared} XP from levelling over is still to share out.`);
  for (const o of outcomes) {
    const u = byId.get(o.unitId)!;
    o.gain = round1(o.parts.reduce((n, p) => n + p.xp, 0));
    u.xp = round1(u.xp + o.gain);
    o.xpAfter = u.xp;
    o.levelsGained = levelForXp(u.xp) - levelForXp(o.xpBefore);
  }

  for (const g of relicGains) {
    const u = byId.get(g.unitId)!;
    const def = RELICS.find((r) => r.name === g.name);
    const relic = { id: newId(), name: g.name, tier: def?.tier ?? 'Common', profile: def?.profile, note: def?.note };
    nexusLines.push(grantRelic(force, u, relic) === 'unit' ? `${unitName(u)} gains ${g.name}.` : `${g.name} goes to the relic vault (${unitName(u)} has no room for it).`);
  }

  force.battles += 1;
  if (input.result === 'win') force.wins += 1;
  for (const l of ledger) force.ledger.push({ id: newId(), date: input.date, ...l });

  const summary: string[] = [];
  for (const o of outcomes) {
    const bits: string[] = [];
    if (o.gain || o.played) bits.push(`+${xpShown(o.xpAfter) - xpShown(o.xpBefore)} XP (${xpShown(o.xpBefore)} → ${xpShown(o.xpAfter)})`);
    if (o.levelsGained > 0) bits.push(`level ${levelForXp(o.xpAfter)}!`);
    if (o.lostTrait) bits.push(`lost ${o.lostTrait} instead of a scar`);
    if (o.scarUndone) bits.push(`${o.scarName} scar undone`);
    else if (o.scarResult === 'comatose') bits.push('comatose — sits out next game');
    else if (o.scarResult === 'removed') bits.push(`${o.scarName} — 4th scar, removed from the army`);
    else if (o.scarResult) bits.push(`scar: ${o.scarName}`);
    for (const s of o.removedScars) bits.push(`${s} removed`);
    for (const fr of o.free) bits.push(fr);
    if (bits.length) summary.push(`${o.name}: ${bits.join('; ')}`);
  }
  const rp = ledger.reduce((n, l) => n + l.rp, 0);
  const supply = ledger.reduce((n, l) => n + l.supply, 0);
  if (overflow?.lost) summary.push(`${overflow.lost} overflow XP had no unit with room for it.`);
  summary.push(...nexusLines);
  if (materials) summary.push(materialsLine(materials));
  if (lostMaterials) summary.push('Materials only go to a Nexus Wars faction: none banked.');
  summary.push(`Force: +${rp} RP${supply ? `, +${supply} Supply Limit` : ''}${us ? `, +${us} Umbra Shard${us > 1 ? 's' : ''}` : ''}`);

  force.battleLog ??= [];
  force.battleLog.push({
    id: newId(), date: input.date, opponent: input.opponent, result: input.result, vsAi: input.vsAi,
    agendas: input.agendas, myBp: input.myBp, oppBp: input.oppBp, summary, notes: input.notes,
    sectorId: input.sectorId || undefined, sectorName: input.sectorId ? input.sectorName : undefined,
    ...(input.patrol ? { patrol: true } : {}),
    ...(input.from ? { battleId: input.from.battleId, sideId: input.from.sideId } : {}),
  });

  return { units: outcomes, ledger, rp, supply, us, materials, nexus: nexusLines, warnings, summary, ...(overflow ? { overflow } : {}) };
}
