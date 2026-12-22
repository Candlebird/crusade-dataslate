import type { Hook } from './oprRules';
import type { Fighter } from './autoBattle';
import { COMBAT_MANIPULATIONS, MANIPULATION_PREFIX } from './nexusData';
import { lordById } from './nexus';
import { jammed, type TrackedBattle } from './tracker';
import type { Campaign } from '../model/types';

// What a zone battle and a quick battle do with the things a table battle leaves to its players: Combat Manipulations,
// and the Echo Lord's own power. Both say what counts here and what doesn't.

/** A Combat Manipulation played in a browser battle: whose it is, and its line on the side. */
export interface PlayedManipulation { side: string; text: string }

/** The Combat Manipulation a line on a side names; '' when the player picks it (a free one). Undefined: not one at all. */
export function manipulationName(text: string): string | undefined {
  if (!text.startsWith(MANIPULATION_PREFIX)) return undefined;
  return COMBAT_MANIPULATIONS.find((m) => text.includes(m.name))?.name ?? '';
}

/**
 * Runs each side's unspent manipulations through `play`, which returns what one did, or nothing if it has no use here.
 * Those are kept for a later battle, and `effects` says so. A side attacking under a Signal Jammer keeps all of its own.
 */
export function playManipulations(b: TrackedBattle, effects: string[], c: Campaign | undefined, play: (name: string, side: string) => string | undefined): PlayedManipulation[] {
  const played: PlayedManipulation[] = [];
  for (const side of b.sides) for (const m of side.manipulations ?? []) {
    const name = m.used ? undefined : manipulationName(m.text);
    if (name === undefined) continue;
    const blocked = jammed(b, side, c);
    const did = name && !blocked ? play(name, side.id) : undefined;
    if (did) played.push({ side: side.id, text: m.text });
    if (blocked) { effects.push(`${name || 'Free Combat Manipulation'} (${side.name}): blocked by a Signal Jammer, so it is kept for a later battle.`); continue; }
    effects.push(did ? `${name} (${side.name}): ${did}` : `${name || 'Free Combat Manipulation'} (${side.name}): not used here, so it is kept for a later battle.`);
  }
  return played;
}

/** Ticks off the manipulations a browser battle played, so the report spends those and keeps the rest. */
export function spendManipulations(b: TrackedBattle, played: PlayedManipulation[] | undefined) {
  for (const p of played ?? []) {
    const m = b.sides.find((s) => s.id === p.side)?.manipulations.find((x) => x.text === p.text && !x.used);
    if (m) m.used = true;
  }
}

/**
 * The manipulations a side still has after a browser battle, for its report: `keep` came with the force, `gain` was given
 * for this battle. A free one picked but not played is free to pick again.
 */
export function keptManipulations(b: TrackedBattle, sideId: string): { keep: string[]; gain: string[] } {
  const left = (b.sides.find((s) => s.id === sideId)?.manipulations ?? []).filter((m) => !m.used && manipulationName(m.text) !== undefined);
  const texts = (extra: boolean) => left.filter((m) => !!m.extra === extra).map((m) => m.was ?? m.text);
  return { keep: texts(false), gain: texts(true) };
}

/** The Echo Lord leading the AI's side of a Nexus Crisis battle. */
export function lordOf(b: TrackedBattle, c: Campaign | undefined) {
  return c?.crisis && b.crisis && c.crisis.round === b.crisis ? lordById(c.crisis.lord) : undefined;
}

export interface LordPlay {
  /** Zone battle: hooks for the whole battle, and for round 1 only, given its Defense. */
  zone?: (defense: number) => Hook[];
  zoneRound1?: (defense: number) => Hook[];
  /** Zone battle: Tough added to its leading model. */
  tough?: number;
  /** What a zone battle leaves out. */
  zoneNot?: string;
  /** Quick battle: what it does to the lord, its friends and its enemies. */
  quick?: (lord: Fighter, friends: Fighter[], foes: Fighter[]) => void;
  quickNot?: string;
}

const NOT_AT_ALL = "The lord's power is not played here.";
const ability = (f: Fighter, source: string, effect: Fighter['abilities'][number]['effects'][number]) => { f.abilities = [...f.abilities, { source, effects: [effect] }]; };

/** How each Echo Lord's power (ECHO_LORDS) plays without a table. Numbers follow its text; a quick battle has no distances, so there they are rough. */
export const LORD_PLAY: Record<string, LordPlay> = {
  devourer: {
    zone: () => [{ k: 'ignore', on: 5, regen: true }, { k: 'heal', n: 'D3', at: 'kill', who: 'self' }],
    quick: (f) => { f.ignore = Math.max(f.ignore, 1 / 3); ability(f, 'The Devourer', { kind: 'leech', n: 2 }); },
  },
  hollowKing: {
    zone: () => [{ k: 'fear', n: 2 }, { k: 'aura', side: 'enemy', range: 12, give: [{ k: 'morale', n: -1 }] }],
    quick: (_, __, foes) => foes.forEach((f) => { f.morale -= 1; }),
    quickNot: 'Fear(2) is not played here.',
  },
  stormHerald: {
    zone: () => [{ k: 'caster', n: 3 }, { k: 'hits', n: 6, ap: 1, at: 'activation', range: 18, who: 'enemy', per: 'round' }],
    quick: (f) => ability(f, 'The Storm Herald', { kind: 'barrage', hits: 6, ap: 1, every: 1 }),
    quickNot: 'Caster(3) is not played here.',
  },
  broodmother: { zoneNot: NOT_AT_ALL, quickNot: NOT_AT_ALL },
  umbralTitan: {
    tough: 6,
    zone: (d) => [{ k: 'def', n: Math.max(0, d - 2), c: { when: 'shoot', over: 12 } }],
    quick: (f) => { f.hp += 6; f.maxHp += 6; if (f.size === 1) f.tough += 6; f.r1Def += Math.max(0, f.defense - 2); },
    quickNot: 'Defense 2+ counts in round 1 only.',
  },
  whisperer: {
    zone: () => [{ k: 'ambush' }, { k: 'terror', range: 12, per: 'round' }],
    quick: (f) => { f.fast = true; },
    quickNot: 'Its test to Shake an enemy is not played here.',
  },
  shardEater: {
    zone: () => [{ k: 'buff', at: 'kill', side: 'friend', self: true, range: 0, until: 'game', give: [{ k: 'hit', n: 1 }] }],
    zoneNot: 'Only units it destroys in melee count.',
    quickNot: NOT_AT_ALL,
  },
  nexusWarden: {
    zoneRound1: (d) => [{ k: 'def', n: Math.max(0, d - 2) }],
    zone: () => [{ k: 'aura', side: 'friend', range: 6, give: [{ k: 'def', n: 1 }] }],
    quick: (f, friends) => { f.r1Def += Math.max(0, f.defense - 2); friends.forEach((x) => { x.defMod += 0.5; }); },
    quickNot: 'Its friends get half the Defense bonus, as they are often too far away.',
  },
  mirrorWraith: {
    zone: () => [{ k: 'hitIn', n: -1, c: { when: 'shoot', over: 9 } }],
    zoneNot: 'Its hits back for misses are not played here.',
    quick: (f) => { f.evasive += 0.5; },
    quickNot: 'Its hits back for misses are not played here.',
  },
  rift: {
    zone: () => [{ k: 'immobile' }],
    zoneNot: 'Destroyed units do not return here.',
    quick: (f) => { f.immobile = true; },
    quickNot: 'Destroyed units do not return here.',
  },
};

/** The line that says who the lord is, what its power is, and what doesn't count. */
export const lordLine = (lord: { name: string; desc: string }, unit: string, not?: string) =>
  not === NOT_AT_ALL ? `${unit} is ${lord.name} (Echo Lord). ${NOT_AT_ALL} At the table: ${lord.desc}` : `${unit} is ${lord.name} (Echo Lord): ${lord.desc}${not ? ` In this battle: ${not}` : ''}`;
