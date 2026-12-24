// Homebrew: things a force can do between games. Each unit can go on one a round. Worth about a quarter of a battle.

/** Solo patrol: a quick game against the AI with a small part of the force. */
export const SOLO_PATROL = {
  points: 500,
  /** The enemy the patrol runs into: anywhere from enemyMin to enemyMax pts, in steps of enemyStep. */
  enemyMin: 400,
  enemyMax: 700,
  enemyStep: 50,
  /** XP each unit gets for spotting the enemy, when the patrol turns the fight down. */
  declineXp: 1,
  /** Turning back pays for one patrol a campaign round. Outside a campaign: this many patrols a day. */
  paidPerDay: 1,
  /** The share of a battle's XP a patrol pays (participation, kills, death roll): all of it. No table rewards,
   *  Marked for Greatness or agendas, so it stays below a full battle, and above a typical Expedition. */
  xp: 1,
  /** RP for a patrol that fights. */
  rp: 1,
};

/** How hard a choice is. Each tier rolls its dice, adds the squad bonus, and needs the target or more. */
export type ExpeditionCheck = 'safe' | 'easy' | 'medium' | 'hard' | 'heroic';

export const EXPEDITION = {
  /** Units in an expedition squad. Each unit that comes home unhurt brings back 1/squadMax of the haul (downtime.ts broughtHome). */
  squadMax: 3,
  /** Expeditions a faction can record a round, across all its forces: a second detachment doesn't double them. */
  perFaction: 3,
  /** Encounters before the squad comes home on its own. */
  encounters: 3,
  /** Rewards grow the deeper the squad goes: encounter 1, 2, 3. */
  depth: [1, 1.5, 2],
  /** Dice and target for each check. Rolling all 1s always fails. */
  checks: {
    safe: { dice: 1, target: 2 },
    easy: { dice: 2, target: 7 },
    medium: { dice: 3, target: 12 },
    hard: { dice: 3, target: 14 },
    heroic: { dice: 4, target: 19 },
  } as Record<ExpeditionCheck, { dice: number; target: number }>,
  /** Squad bonus: +1 for each unit after the first, +1 for every this many levels across the squad, up to the cap. */
  levelsPerBonus: 3,
  bonusCap: 6,
  /** Danger gained by a failed roll, and by a fumble (all 1s, or missing by this much or more). */
  failDanger: 1,
  fumbleDanger: 2,
  fumbleMiss: 6,
  /** Pressing on, roll a D6: equal to or under the danger, the squad is ambushed. On the ambush's D6, this or lower is a scar; higher, the unit is Lost (sits out the next battle). */
  ambushScarOn: 2,
};

export interface ExpeditionReward {
  /** XP for each unit in the squad. */
  xp?: number;
  supply?: number;
  rp?: number;
  us?: number;
  /** Materials: banked at the faction's producing sector nearest the force. */
  materials?: number;
}

export interface ExpeditionChoice {
  label: string;
  /** The roll it takes (none: it just happens). */
  check?: ExpeditionCheck;
  reward: ExpeditionReward;
  win: string;
  lose: string;
}

/** One take on an encounter: what the squad sees and what it can do about it. */
export interface ExpeditionVariant {
  title: string;
  text: string;
  choices: ExpeditionChoice[];
}

/** An encounter at a site. It comes in a few variants, and the squad meets one of them at random. */
export interface ExpeditionEncounter {
  id: string;
  variants: ExpeditionVariant[];
}

export interface ExpeditionSite {
  id: string;
  name: string;
  desc: string;
  /** Paid on top of the haul when the squad makes it through every encounter. */
  finish: { text: string; reward: ExpeditionReward };
  encounters: ExpeditionEncounter[];
}

// Unit tasks (Nexus Wars): one unit, one task, for the whole round. A unit on a task is busy: no patrol, Expedition or
// second task. It can still fight, Battle-Worn at the table and in a quick battle (not a zone battle). Set at once.

/** Mentoring: a veteran teaches a unit of the same category and a lower level. Both are busy. */
export const MENTORING = {
  /** XP the pupil gains for each of the mentor's levels. */
  xpPerLevel: 3,
};

/** Garrison: units stand guard on one of their faction's worlds through the round, against the Marauders. */
export const GARRISON = {
  /** The garrison throws a raid back when its points are at least this share of the band's Supply. */
  holdShare: 0.5,
  /** Weaker than that, the band still gets in but carries off only this share of what it would have. */
  weakTheft: 0.5,
  /** XP for each unit in the garrison when a band comes, held or not. */
  raidXp: 2,
  /** Rounds a garrison is kept on the sector after it stood, waiting for its units to take their XP. */
  keepRounds: 3,
};

/** Recon: a unit scouts beyond the faction's sight. */
export const RECON = {
  /** How far the target can be from one of the faction's sectors or detachments. */
  range: 3,
  /** The target and everything within this many hexes of it are seen. */
  radius: 1,
  /** Seen this round and the next. */
  rounds: 2,
};

export interface ProjectDef {
  id: string;
  name: string;
  desc: string;
  /** Progress it takes. Each unit set to it adds a D3. */
  goal: number;
  /** Not on a world already Reinforced (or Walled). */
  needsUnfortified?: boolean;
  reward: { reinforce?: boolean; materials?: number; research?: number; relic?: 'Common' | 'Rare' };
}

/** Projects: worked on a world the faction holds, one at a time per world, a D3 of progress per unit per round. */
export const PROJECT_DIE = 3;
export const PROJECTS: ProjectDef[] = [
  { id: 'fortify', name: 'Fortify', goal: 6, needsUnfortified: true, desc: 'Dig in: the world is Reinforced (+200 Supply defending it, and Marauders are thrown back).', reward: { reinforce: true } },
  { id: 'salvage', name: 'Salvage', goal: 4, desc: 'Strip wrecks and old works: +100 Materials into the world\'s bank.', reward: { materials: 100 } },
  { id: 'research', name: 'Research', goal: 6, desc: 'Study what the world holds: +2 Research for the faction.', reward: { research: 2 } },
  { id: 'relic', name: 'Forge a relic', goal: 8, desc: 'A free Common relic, taken with Spend by the force that finishes it.', reward: { relic: 'Common' } },
  { id: 'rareRelic', name: 'Forge a rare relic', goal: 18, desc: 'A free Rare relic, taken with Spend by the force that finishes it.', reward: { relic: 'Rare' } },
];

/** Off-table XP: the most a unit banks from free Sorties and Training runs together in a week (Monday to Sunday), in a campaign or not: rounds come about twice a week, so a per-round limit paid double. */
export const OFF_TABLE_XP = { perWeek: 5 };

/**
 * Training sim: a Gem TD-like run between games. Before every wave five Shards are drawn and set on the map, one is
 * kept and the rest crumble to rubble, so the map fills up into the maze the Echoes walk. Shards that match a unit's
 * recipe are crafted into that unit, a real tower with its own weapons and rules. Nothing in it touches the campaign
 * but XP: units don't become busy. The logic is in rules/training/; the game is components/training/.
 */
export const TRAINING = {
  /** Debug: the HUD's Auto button lets the balance bot (training/bot.ts) play the live run; a run that uses it banks
   *  nothing. Set false to take the button away. */
  debugAuto: true,
  /** XP each crafted unit earns for every `xpEvery` waves cleared since it was crafted, up to `xpCap` a run. */
  xpPerWave: 1,
  xpEvery: 5,
  xpCap: 5,
  /** The map is this many cells square; every piece on it (Shard, rubble, unit) is 2×2 cells. */
  mapSize: 62,
  /**
   * The enemy's route: it comes in on the spawn, walks over each pad in turn, then makes for the base, finding its own
   * way through the maze (every piece blocks its cells). Nothing can be built on a pad, the base, or where x and y are
   * both within `noBuild` of the corner, and no placement may cut the route off. Scouts come in on pad `scoutAt`;
   * Ambushers walk from the spawn and, reaching pad `ambushFrom`, vanish and come out on pad `ambushAt` (counting from 1).
   */
  route: {
    spawn: { x: 4, y: 4 },
    pads: [{ x: 4, y: 24 }, { x: 44, y: 24 }, { x: 44, y: 4 }, { x: 24, y: 4 }, { x: 24, y: 54 }],
    base: { x: 48, y: 54 },
    noBuild: 9,
    scoutAt: 1,
    ambushFrom: 1,
    ambushAt: 3,
  },
  /** Enemies walk this many cells a second for each point of their speed (a 1405-cell maze takes a drone about 70 s). */
  walkMul: 18,
  /**
   * Game time: a second of play at 1× runs this many seconds of the sim (walking, spawns, fire clocks, fx), so 2× and
   * 4× scale with it. Only the screen's loop reads it (clock.ts); the engine and the bot count in sim seconds.
   */
  timeScale: 0.5,
  /** Every shooting weapon (unit, Shard, default, relic shot, barrage) reaches this share of its listed range in cells. */
  rangeMul: 0.5,
  /** The base's HP, and what each leak costs it: an enemy's own `leak`, or `elite` for an elite (whichever is more); an
   *  Echo Lord its `leak` × the share of its wounds left (rounded up), never below `bossMin`. Four times the old 20,
   *  since waves come four times as thick (`wave.crowd`): a leaking wave costs the same share of the base as before. */
  baseHp: 80,
  /** `waveCap`: no one wave (its leaks and a lord's tremors together) takes more than this share of `baseHp`; the rest is
   *  lost, so a wave the maze can't answer hurts but never wipes a whole base in one go. */
  leak: { elite: 3, bossMin: 4, waveCap: 0.5 },
  /** Melee weapons reach this many cells from the middle of their piece (so they hit walkers squeezing past). */
  meleeReach: 2,
  /** Seconds between a tower's volleys: shooting, and melee (every tower: units, Shards, defaults). A volley spreads its
   *  shots over `volleySpread` of the wait. A quarter of the old 2 s and 1.2 s, for waves four times as thick. */
  shootEvery: 0.5,
  meleeEvery: 0.3,
  /** A crafted unit's melee blows do this many times their damage: a blade reaches only `meleeReach` cells of the
   *  maze, a gun most of it (2026-11-13 fairness pass; probe: fairness.balance.test.ts). 1.25 from 1.5 on 2026-11-27, with the
   *  class kits (Charge, Stampede, Lance) giving melee its own edge. */
  unitMelee: 1.25,
  /** Damage floor (2026-11-13): crafting uses up its Shards, so a unit is never weaker than they were worth. Its hits
   *  are raised until its expected damage (dps.ts at defaults.dpsDefense, melee guns counted at `melee` since they reach
   *  little of the maze; 0.2, not 0.4, lifts melee books such as Large Alien Beasts to par) is at least `share` x defaults.unitDps a point of its recipe's Shard value (recipes.floorMul). */
  unitFloor: { share: 1, melee: 0.2 },
  volleySpread: 0.5,
  /** Blast(X) hits up to X enemies within this many cells of the target. */
  blastRadius: 2,
  /** A Hero's aura gives +1 to hit to every tower within this many cells of it, itself included. */
  auraRadius: 6,
  /** Every enemy has this many times its listed wounds (tuned with the balance bot, bot.balance.test.ts: a fresh sample force
   *  reaches about wave 18-23, as hard as the old waves with a fifth more wounds, since the players maze well). */
  enemyHp: 0.26,
  /**
   * Holds: a crafted unit with Tough above 1 (not an Aircraft) grabs one walker in melee reach and holds it `perTough`
   * seconds per Tough, up to `max`; a boss or a monster is held `bigMul` as long. Let go, an enemy can't be grabbed
   * again (by anyone) for `regrab` seconds: `[at Defense 6+, at Defense 2+]`, straight between.
   */
  holds: { perTough: 0.3, max: 1.5, bigMul: 0.5, regrab: [3, 1.5] as [number, number] },
  /**
   * Mass (2026-11-13): a crafted unit's datasheet Tough (a model's) above `from`, fixed at its craft (levels, cards
   * and trophies that add Tough don't add Mass). Holds top out by Tough 5, so a monster paid for wounds it couldn't
   * use; Mass turns them into damage, never into longer holds. Its melee blows cleave: a blow that wounds also strikes
   * up to ceil(Mass / `cleavePer`) (at most `cleaveMax`) other enemies within `cleaveRadius` cells of its target, each
   * saving on its own, for `cleaveShare` of the damage. And every gun hits a lone enemy (none other within
   * `loneRadius` cells of it) or a boss `lone` harder a point of Mass, up to `loneMax`.
   */
  mass: { from: 3, cleavePer: 3, cleaveMax: 3, cleaveShare: 0.5, cleaveRadius: 1.5, lone: 0.05, loneMax: 0.6, loneRadius: 1.5 },
  /** Hardy (2026-11-13): towers are never attacked, so a unit's Defense better than `from`+ and its Regeneration buy
   *  nothing; each Defense step better adds `perDef` to its damage (recipes.hardyMul), Regeneration `regen`. */
  hardy: { from: 5, perDef: 0.15, regen: 0 },
  /**
   * Level-ups, bought with credits between waves. A unit's cap by its points (`upTo` or less); the first costs `base` ×
   * points / `perPoints` (its Training points: economy.trainPoints) × `costMul`, at least `minCost`, each after `growth`
   * times the last. Each gives +1 Tough (a longer hold),
   * `dmg` a hit (`meleeDmg` in melee), `rate` faster fire and `range` cells to shooting weapons and auras.
   */
  /**
   * Immobile units (and Fortifications) are cheap in OPR for a rule that costs nothing in a tower defence: wherever
   * Training prices a unit by its points (recipe tier, level cap and cost, the waves' power) they count this many times
   * their points (economy.trainPoints). Their real points are untouched everywhere else. A long-range turret (one whose
   * longest gun reaches `longRange.from`" or more) counts `longRange.surcharge` times instead, since from a fixed spot it
   * still rakes most of the maze.
   */
  immobileSurcharge: 1.125,
  longRange: { from: 30, surcharge: 1.25 },
  levels: {
    caps: [{ upTo: 100, cap: 2 }, { upTo: 200, cap: 3 }, { upTo: 350, cap: 4 }, { upTo: Infinity, cap: 5 }],
    base: 30,
    perPoints: 100,
    costMul: 1.1,
    minCost: 5,
    growth: 1.25,
    dmg: 0.5,
    meleeDmg: 1,
    /** Even ladders (2026-11-13): a level of a unit capped below the top cap counts (top cap / its cap) ^ `even`
     *  levels for rate and damage (harm.upPower), so a dear unit's few levels add up to a cheap one's many. */
    even: 1,
    rate: 0.25,
    range: 1,
  },
  /** Credits: a kill pays its enemy's cost × `perCost` (at least 1), shared out over the `wave.crowd` that come in its
   *  place (all but the Lord: a fraction of a credit each, so a wave pays as before); a wave cleared pays `wave` + `perWave` × its number, and `noLeak` more if nothing got through. */
  credits: { start: 20, perCost: 0.5, wave: 8, perWave: 1, noLeak: 10 },
  /** Mending the base: +`hp` for `cost` credits (each mend this run `growth` times dearer), never above `baseHp`. */
  mend: { hp: 20, cost: 40, growth: 1.2 },
  /**
   * Waves. Wave w's enemies cost `base` for every `perPoints` points in the force × w^`curve` × `growth`^(w-1), each
   * point past `fullPoints` (the size the waves are tuned for) counting only `overRate` of one (waves.ts wavePoints: new
   * level-0 units are slow to earn their keep, so a bigger force mustn't fall sooner); past
   * `maxCount` enemies (`flyMax` on a flying wave) the rest of the budget makes them tougher instead. Every enemy has
   * `hpGrowth` times more wounds a wave from wave `hpFrom` to `hpTo`, `lateGrowth` times a wave after (waves.ts lateHp).
   * Ground waves (every wave but a flying one) are tougher again from `groundFrom`, about when the first units
   * are crafted: `groundGrowth` times a wave to `groundTo`, `groundLate` a wave after (waves.ts groundHpAt), since crafted
   * units with long guns rake the whole maze while flyers only cross their reach once; from `easeFrom` to `easeTo` they
   * are `ease` times as tough a wave (the run-up to the wave-25 Lord, held after: later waves climb as before from there).
   * The first waves, while a Shard or two holds the maze, are gentler: wave w has `earlyBudget`[w-1] of its budget (fewer
   * enemies), `earlyHp`[w-1] of its wounds and walks at `earlyPace`[w-1]. Every flying wave is as it was. Every `flyEvery`th wave but a boss wave flies, with `flyShare` of the budget (flyers skip the maze), its flyers `flyHp` × `flyFade`^(w-1)
   * as tough (thinner as the maze grows). Every enemy but the Lord is `minionGrowth` times tougher again a wave from wave 1
   * (waves.ts minionHpAt; the Lord's wounds go by `bossHp` alone). Every `bossEvery`th brings an Echo Lord with `escorts` of its budget as escorts
   * (the rest toughens the boss, never below `bossMin` of its wounds), the Lord `bossHp` times tougher again (one entry a
   * boss wave, the last holding on; `midLord` on top in the middle waves). A boss wave never flies (since 2026-11-10: every Lord walks, the damage checks too).
   * Scouts come in with `scoutHp` of their wounds, Ambushers with `ambushHp`. Enemies come in `gap` seconds apart
   * (about). Every enemy (the Lord too) costs the budget its `cost` / `crowd`, so a wave is `crowd` times as thick as
   * its costs say (towers fire as much faster); a kill pays `crowd` times less, bar the Lord's. Each wave is one kind (a boss wave the boss and one kind of escort), drawn by `kinds` weight from those that
   * can turn up (a flying wave's from the `main` ones); as many come as the budget buys, their wounds evened out so the
   * wave costs its budget. From wave `eliteFrom` every `eliteEvery`th is an elite, with `eliteHp` times the wounds (drawn
   * with a gold rim). Tuned with the balance bot (bot.balance.test.ts): a boss gets a pad or two into the maze, the bot leaks
   * now and then in waves 8-15, a fresh force reaches about wave 21, and no flying wave is a wall.
   */
  wave: {
    base: 1.6,
    perPoints: 1000,
    fullPoints: 850,
    overRate: 0.25,
    growth: 1.15,
    curve: 0.7,
    crowd: 4.2,
    maxCount: 96,
    hpFrom: 4,
    hpTo: 20,
    hpGrowth: 1.15,
    lateGrowth: 1.17,
    groundFrom: 8,
    groundTo: 16,
    groundGrowth: 1.08,
    groundLate: 1.05,
    minionGrowth: 1.008,
    earlyHp: [0.5, 0.65, 0.8] as number[],
    earlyPace: [0.5, 0.7, 0.9] as number[],
    earlyBudget: [0.4, 0.6, 1] as number[],
    easeFrom: 20,
    easeTo: 25,
    ease: 0.9,
    flyEvery: 4,
    flyShare: 0.4,
    flyMax: 48,
    flyHp: 1.8,
    flyFade: 0.9,
    bossEvery: 5,
    escorts: 0.5,
    bossMin: 0.1,
    bossHp: [2.0, 2.6, 3.5, 1.3, 0.45, 0.375] as number[],
    scoutHp: 0.8,
    ambushHp: 0.65,
    gap: 0.15,
    kinds: { swarm: 3, drone: 3, spitter: 2, outrider: 1.5, carapace: 2, mirror: 1.5, stalker: 1.5, brute: 1.5 } as Partial<Record<TrainingEnemyKind, number>>,
    eliteFrom: 6,
    eliteEvery: 6,
    eliteHp: 2,
    /** The Echo Lord on these waves has this many times its wounds besides `bossHp`, so the maze leaks now and then in the
     *  middle of a run: a hurt Lord that gets through costs the base some HP, seldom the run. (More wounds on the rest don't
     *  do it: a wide force slays them a sixth of the way in, and a narrow one then falls.) Not in the Weekly Siege. */
    midLord: { 10: 1.6, 15: 1.6 } as Record<number, number>,
    /** A wide force's waves (waves.ts wideMul), from wave `fromWave`: `per` more budget for each unit that can train
     *  past `from`, up to `max`. */
    wide: { from: 3, per: 0.04, max: 8, fromWave: 4 },
    /** Every wave brings one kind (a boss wave: its boss and one kind), from the wave's own dice, so the `preview`
     *  waves ahead show what will come. */
    preview: 3,
  },
  /**
   * Pinning a recipe (pin.ts): for `base` + `perWave` × the wave credits, the next draft holds one of the Shards the
   * recipe still needs (its type and grade). One draft only.
   */
  pin: { base: 8, perWave: 2 },
  /** Tower swap (moves.ts): between waves, one tower (any) may trade places with another piece; the run's next swap comes
   *  `every` waves on. One for the whole run, not one for each tower. */
  swap: { every: 10 },
  /** What counters each kind of Echo (soft: a force without it loses base HP, not the run): the classes whose kits
   *  answer it best. Shown on the wave preview; the bot's planner reads it. */
  counters: {
    swarm: ['artillery', 'mystic', 'skirmisher', 'flyer'],
    drone: ['gunline', 'skirmisher', 'artillery'],
    spitter: ['gunline', 'skirmisher', 'reaver'],
    outrider: ['fortress', 'support', 'hunter'],
    carapace: ['hunter', 'charger', 'phantom'],
    mirror: ['charger', 'reaver', 'phantom', 'bulwark'],
    stalker: ['ambusher', 'fortress', 'support'],
    brute: ['hunter', 'ambusher', 'bulwark'],
    lord: ['hunter', 'charger'],
    flyers: ['flyer', 'gunline', 'hunter'],
  } as Record<TrainingEnemyKind | 'flyers', import('./warpath/types').SquadRole[]>,
  /**
   * Default towers (emplacements.ts): generic emplacements any force can build from Shards of exactly these types and
   * grades (Flawed means Flawed). Between them the recipes use each of the 40 Shard kinds once. Each slot brings its
   * type's rule; only the `guns` slots bring a gun (one weapon, two for the Citadel), scaled so the whole does `dpsShare` of the damage a crafted unit from Shards of
   * the same value does: `unitDps` a point of recipe value at Defense `dpsDefense` (dps.ts towerDps; the sample
   * forces' mean, pinned as measured before the 2026-11-10 recipe pass made units cheaper; emplacements.test.ts checks
   * a unit still out-hits a default of the same Shards). Quality is the best of its Shards' less
   * `qualityBonus` (lower is better), never below 2+. A default takes no XP, levels, traits or relics, and is hidden
   * while one of the force's uncrafted unit recipes can be filled from its Shards. Each can be upgraded once between
   * waves (emplacements.upgradeDefault): `upgrade.dmg` more damage and `upgrade.reach` cells more reach, for
   * `upgrade.perValue` credits a point of its Shards' value (Cracked 1 … Pristine 16; at least `upgrade.min`).
   * A recipe's `strength` multiplies its damage: the Citadel, four Pristines, out-hits a unit of the same Shards.
   * `combined`: the strength of a combined Perfect (two Perfects of different types fused; emplacements.ts COMBINED).
   */
  defaults: {
    upgrade: { dmg: 0.25, reach: 1, perValue: 4, min: 10 },
    dpsShare: 1,
    unitDps: 1.384,
    dpsDefense: 5,
    qualityBonus: 1,
    combined: 1.75,
    recipes: [
      { key: 'picket', name: 'Picket Post', text: 'A sentry nest that watches the sky.', slots: [['firepower', 1], ['swift', 1], ['command', 1]], guns: ['firepower'] },
      { key: 'barricade', name: 'Barricade', text: 'Sharpened stakes behind a sandbag wall.', slots: [['bulwark', 1], ['assault', 1], ['vigor', 1]], guns: ['assault'] },
      { key: 'mortar', name: 'Mortar Pit', text: 'Lobbed shells that burst among the pack.', slots: [['blast', 1], ['breach', 1], ['firepower', 2]], guns: ['blast'] },
      { key: 'razorwire', name: 'Razorwire Run', text: 'Coils of wire that slow and cut.', slots: [['assault', 2], ['swift', 2], ['bulwark', 2]], guns: ['swift'] },
      { key: 'shrine', name: 'Field Shrine', text: 'A blessed post that steadies the guns round it.', slots: [['vigor', 2], ['command', 2], ['blast', 2]], guns: ['command'] },
      { key: 'lascannon', name: 'Lascannon Nest', text: 'A heavy beam that cuts through armour.', slots: [['breach', 2], ['firepower', 3], ['command', 3]], guns: ['breach'] },
      { key: 'pylon', name: 'Bastion Pylon', text: 'A shield pylon that dazes what brushes it.', slots: [['bulwark', 3], ['vigor', 3], ['command', 4]], guns: ['bulwark'] },
      { key: 'flak', name: 'Flak Battery', text: 'Quick-firing guns that fill the sky.', slots: [['swift', 3], ['firepower', 4], ['blast', 3]], guns: ['firepower'] },
      { key: 'ram', name: 'Breaker Ram', text: 'Piston-driven blades for anything that comes close.', slots: [['assault', 3], ['breach', 3], ['bulwark', 4]], guns: ['assault'] },
      { key: 'hellfire', name: 'Hellfire Array', text: 'Burning shells that leave the road aflame.', slots: [['blast', 4], ['breach', 4], ['vigor', 4]], guns: ['blast'] },
      { key: 'spire', name: 'Storm Spire', text: 'A crackling mast that strikes fast and far.', slots: [['swift', 4], ['swift', 5], ['firepower', 5]], guns: ['swift'] },
      { key: 'titan', name: 'Titan Bulwark', text: 'A wall of iron fists.', slots: [['assault', 4], ['assault', 5], ['bulwark', 5]], guns: ['assault'] },
      { key: 'citadel', name: 'Nexus Citadel', text: 'A fortress that does a little of everything.', slots: [['breach', 5], ['blast', 5], ['command', 5], ['vigor', 5]], guns: ['breach', 'blast'], strength: 1.5 },
    ] as DefaultRecipeDef[],
  },
  /**
   * The flight lane: flyers go straight pad to pad. Building is open along it (only the pads and the spawn corner are
   * barred); a gun within reach of a leg can shoot what flies it. Firepower and Swift Shards (SHARD_TYPES `air`) do
   * more to flyers; a Firepower gun shoots only flyers and a Blast one only walkers (SHARD_TYPES `only`). `width` cells either side of a leg are drawn as the lane.
   */
  flightLane: { width: 1.5 },
  /** Dangerous terrain: `patches` (a range) of `size`×`size` patches laid out each run, `onRoute` of them centred on
   * cells of the empty map's route. It never blocks building or walking; an Echo walking through it is `slow` slower
   * (an Echo Lord only `bossSlow`), and flyers pass over it. */
  terrain: { patches: [6, 8] as [number, number], size: 3, onRoute: 0.7, slow: 0.25, bossSlow: 0.1 },
  /**
   * Boon cards (training/cards.ts): when a boss dies, pick one of `offer` drawn (never more), each one's rarity drawn with these odds (Legendary first). A card's rarity is its strength. (`every` is only
   * for the rules text.)
   */
  cards: {
    every: 5, offer: 3, odds: { Legendary: 0.1, Rare: 0.3 },
    /** Pack tactics counts the other crafted units this near (centre to centre, so a diagonal neighbour counts). */
    pack: { radius: 3, max: 4 },
    /** Kill chain: a kill's speed-up lasts this long, and stacks this many times. */
    chain: { secs: 3, max: 5 },
    /** Ace: its bonus counts once for every this many kills this run, at most `max` times (so a higher rarity tops out higher). */
    ace: { per: 10, max: 8 },
  },
  /** Seconds in an ability round: an ability that comes back every 2 rounds comes back every 12 seconds. */
  abilityRound: 6,
  /** Seconds each status lasts once a hit leaves it. */
  status: { stun: 1, slow: 2.5, daze: 3, mark: 4, bleed: 3 },
  /** A slowed enemy moves at this share of its speed. */
  slowMul: 0.5,
  /** A dazed enemy moves at this share of its speed (with a slow too, both apply). */
  dazeMul: 0.75,
  /** A marked enemy takes this much more damage from every hit. */
  markDmg: 1,
  /** A bleeding enemy loses this much a second, credited to whoever made it bleed. */
  bleedDps: 1,
  /** A bleed field (Vigor Shards, a relic's heal): `n` × `dmg` over `secs` to every enemy within `radius` cells, every ability round. */
  bleedField: { dmg: 2, secs: 2, radius: 2 },
  /**
   * A unit's heal skill is a bleed on what it strikes instead: every enemy it hits in melee bleeds `dps` a second for each
   * point of the heal (n, a round), for `secs` after its latest hit. A unit with no melee weapon bleeds what it shoots.
   */
  bleedHit: { dps: 1, secs: 5 },
  /** A shield skill instead gives a random other tower +n × `perN` damage for one ability round. */
  shieldBoost: { perN: 0.1 },
  /** A knock pushes an enemy this many cells back up its route. */
  knock: 4,
  /** An execute finishes off an enemy (not the boss) below this share of its wounds. */
  executeAt: 0.25,
  /** A field's slow or daze lingers this many seconds after an enemy leaves it. */
  fieldLinger: 0.5,
  /**
   * Archetype kits (training/kits.ts): each class's signature, on from its craft, and its two specs (training/specs.ts,
   * picked as before). Cells, seconds and shares. `boostCap`: the most the kit boosts on one hit may add up to (Killzone,
   * Focus fire, Killbox, Furious, Dogfighter), so a stack of them can't multiply without end. Executes never touch a
   * boss or the Final; elites go under `eliteAt` instead of `at`.
   */
  kits: {
    boostCap: 0.6,
    execute: { eliteAt: 0.15 },
    charger: {
      /** Charge: a free blow on an enemy as it comes into its melee reach, at most one each `every` s. */
      charge: { every: 1 },
      /** Stampede: every `every`th blow also hits walkers within `radius` of the target for `share` of it, and dazes them. */
      stampede: { every: 5, radius: 1.5, share: 0.6, max: 4 },
      /** Lance: +`ap` AP on elites and bosses; the first blow on a boss each `secs` does `mul` times. */
      lance: { ap: 2, secs: 6, mul: 3 },
    },
    ambusher: {
      /** Lie in wait: after `idle` s with nothing to hit, its next attack can't miss and does `mul` times. */
      wait: { idle: 1.5, mul: 2.5 },
      /** Killzone: a hit on an enemy still at full wounds +`dmg`, and marks it. */
      killzone: { dmg: 0.5 },
      /** Executioner: a wound kills a non-boss below `at` of its wounds. */
      executioner: { at: 0.25 },
    },
    hunter: {
      /** Quarry: aims at the toughest in reach; +`ap` AP on elites and bosses. */
      quarry: { ap: 1 },
      /** Piercing: a shot that hits carries on to the next enemy within `radius` of its target, for `share`, and slows it. */
      piercing: { share: 0.7, radius: 1.5 },
    },
    phantom: {
      /** Phase blade: a roll of `on`+ to hit ignores the save, and its blows reach `reach` cells further. */
      phase: { on: 3, reach: 1 },
      /** Reaper: a wound kills a non-boss below `at`; a kill so made readies its next attack at once. */
      reaper: { at: 0.2 },
      /** Blink: every `secs`, a blow on the enemy furthest along within `reach` times its reach. */
      blink: { secs: 6, reach: 2 },
    },
    bulwark: {
      /** Hold fast: its holds last `hold` longer. */
      holdFast: { hold: 0.5 },
      /** Noxious aura: walkers within `radius` lose `share` of their wounds a second (`boss` on bosses; none on the Final). */
      noxious: { radius: 1.5, share: 0.012, boss: 0.01 },
      /** Backlash: when a hold ends, walkers within `radius` are knocked back `cells`. */
      backlash: { radius: 1.5, cells: 1 },
    },
    support: {
      /** Command aura: towers within `radius` (itself too) attack `rate` faster. */
      command: { radius: 3, rate: 0.06 },
      /** Overcharge: every `secs`, the top-damage tower within `radius` attacks `rate` faster for `for` s. */
      overcharge: { secs: 8, radius: 3, rate: 0.4, for: 3 },
      /** Stasis field: enemies within `radius` move `slow` slower (their own speed share, not the slow status). */
      stasis: { radius: 3, slow: 0.2 },
    },
    reaver: {
      /** Bloodlust: each kill `rate` faster for `secs`, stacking `max`. */
      bloodlust: { rate: 0.08, secs: 4, max: 5 },
      /** Bloodbath: wounds bleed `dps` a second for status.bleed, stacking `max` (each stack from its own wounds). */
      bloodbath: { dps: 1, max: 3 },
      /** Overkill: damage past a kill goes to the nearest enemy within `radius`. */
      overkill: { radius: 1.5 },
    },
    artillery: {
      /** Lobbed: its shots splash on walkers within `radius` of the target, `max` of them, each saving; at flyers
       *  they do `air` times and don't splash. Nothing closer than `min` cells. */
      lob: { radius: 1.5, max: 4, air: 0.5, min: 2 },
      /** Cluster: each hit also scatters `n` bomblets on walkers within `radius`, at `share`. */
      cluster: { n: 3, radius: 2, share: 0.3 },
      /** Incendiary: what a hit splashes burns `dps` × its damage a second for `secs`. */
      incendiary: { share: 0.25, secs: 3 },
    },
    flyer: {
      /** Strafe: every `every`th volley hits every enemy within `width` of the line to its target, at `share`. */
      strafe: { every: 2, width: 0.8, share: 1, max: 10 },
      /** Dogfighter: aims at flyers first; +`dmg` on them. */
      dogfighter: { dmg: 0.6 },
      /** Bomb run: every `secs`, a bomb on the densest walker group in reach: `dmg` × its best gun's hit to all within `radius`. */
      bomb: { secs: 6, radius: 2, hits: 3, max: 10 },
    },
    fortress: {
      /** Suppression: its hits slow for `slow` s; its guns reach `reach` cells further. */
      suppression: { slow: 0.5, reach: 1 },
      /** Killbox: enemies within `radius` of it take `dmg` more from every tower. */
      killbox: { radius: 2, dmg: 0.2 },
      /** Bastion: holds by units within `radius` of it last `hold` longer. */
      bastion: { radius: 3, hold: 0.3 },
    },
    gunline: {
      /** Focus fire: each hit in a row on the same enemy +`per`, up to +`max`. */
      focus: { per: 0.1, max: 0.5 },
    },
    mystic: {
      /** Chain bolt: a wound jumps to `shares.length` more enemies within `radius`, each at its share of the hit. */
      chain: { radius: 2.5, shares: [0.8, 0.6, 0.4] },
      /** Miasma: enemies within `radius` (flyers too) take `dps` + `perUp` × its level-ups a second. */
      miasma: { radius: 3, dps: 2, perUp: 1 },
    },
    skirmisher: {
      /** Split shot: each shot also hits `n` more enemies near its target (within `radius`), at `share`; Fan: `fan`. */
      split: { n: 1, share: 0.6, radius: 2.5 },
      fan: { n: 2, share: 0.45 },
    },
    /** Rule extras on any class (archetype/extras.ts). Impact(X): every `secs`, X blows on the first enemy into its melee
     *  reach. Furious: a unit's first blow on each enemy +`dmg`. A weapon's Suppressing Fire slows on a wound `suppress`
     *  of the time, Shock dazes `shock` of the time, Quake blows slow walkers `quake` s. */
    extras: { impact: { secs: 4 }, furious: { dmg: 0.25 }, suppress: 0.25, shock: 0.2, quake: 0.5 },
  },
  /**
   * Sortie quirks count here too (habits.ts): each point of initiative attacks `rate` faster; Jumpy attacks
   * at `jumpyMul` for the first `jumpySecs` of a wave; Short-sighted is -1 to hit past `myopicFrom` of a gun's reach.
   * Morale becomes hold time: Steady holds `steady` longer, Shaky `shaky`; wounds become Tough: Hardy `hardy`, Frail
   * `frail` (never below 1). A region quirk is about dangerous terrain: shots at an Echo in it are at `native` to hit
   * (it knows the ground), or `haunted`.
   */
  habits: {
    rate: 0.1, jumpySecs: 5, jumpyMul: 0.6, myopicFrom: 2 / 3,
    steady: 0.1, shaky: -0.1, hardy: 1, frail: -1, native: 1, haunted: -1,
  },
  /**
   * Shards. Each build phase `draw` are drawn, each of a random type and grade, the grade by the odds for the luck level
   * (bought with credits, `luckCost` each step). A grade's value is 2^(grade-1): a merge of two alike keeps the value
   * it took. A Shard's to-hit Quality by grade. Recipes: a unit costing `upTo` points or less needs `count` Shards, each
   * of grade `grades[0]`–`grades[1]`, and hits `dmg` as hard (1 when unset). The 100–249 pt tier asks only Cracked and
   * Chipped Shards, so most forces have two units out before wave 10, and hits 15% softer to pay for it; the top tier asks
   * Chipped and Flawed (2026-11-10 pass: Flawed and Flawless Shards came too late for a pricey force to field anything).
   */
  shards: {
    draw: 5,
    grades: ['Cracked', 'Chipped', 'Flawed', 'Flawless', 'Pristine'],
    odds: [
      [1, 0, 0, 0, 0],
      [0.85, 0.15, 0, 0, 0],
      [0.67, 0.31, 0.02, 0, 0],
      [0.57, 0.34, 0.08, 0.01, 0],
      [0.47, 0.35, 0.16, 0.02, 0],
      [0.4, 0.35, 0.19, 0.06, 0],
      [0.33, 0.35, 0.21, 0.1, 0.01],
      [0.29, 0.32, 0.23, 0.13, 0.03],
      [0.25, 0.3, 0.25, 0.15, 0.05],
      [0.2, 0.28, 0.27, 0.17, 0.08],
      [0.15, 0.25, 0.3, 0.2, 0.1],
    ],
    luckCost: [12, 16, 25, 33, 38, 46, 60, 76, 94, 110],
    quality: [5, 4, 4, 3, 3, 2],
    /** Every Shard tower's hits do this many times their damage (a plain Shard holds the maze a little longer). */
    dmg: 1.3,
    recipes: [
      { upTo: 99, count: 2, grades: [1, 2] as [number, number] },
      { upTo: 249, count: 3, grades: [1, 2] as [number, number], dmg: 0.85 },
      { upTo: Infinity, count: 4, grades: [2, 3] as [number, number] },
    ] as { upTo: number; count: number; grades: [number, number]; dmg?: number }[],
    /**
     * Picking a recipe: the dearer a unit within its tier, the more of its slots at the tier's higher grade (the top
     * tier counts `topSpan` points as its width). A type's second slot fits `repeat` as well as its first (the third
     * `repeat`² …); each slot more or fewer at the higher grade than its points call for costs `grade`, and a grade
     * outside the tier (only when every in-tier recipe is taken) `offTier` a step.
     */
    recipeFit: { topSpan: 250, repeat: 0.5, grade: 0.15, offTier: 2 },
  },
  /**
   * Living recipes (veterans.ts): a unit's crusade record reworks its recipe. Every `traitsPerLift` traits (net of
   * scars) are +1 grade on the lowest slot short of Pristine (of the first one's own Shard type when several are lowest:
   * `traitTypes`, else what its effect is: see veterans.ts), so a veteran asks for a commoner Shard, not a rarer one; with every slot Pristine a lift adds a slot (up to `maxSlots`). Each scar is −1 grade on the dearest slot, never below
   * Cracked. Traits and scars net out, at most `cap` grades either way. `notScars` don't count. What a trait or scar does
   * in a fight that never reaches a tower (towers are never attacked) comes in as `grit`: `hold` a share longer holds,
   * `tough` more Tough (holds, and grabs at all), `atk` a share more damage. Traits that move a unit mid-game (redeploy)
   * give `redeployInit` initiative a use; ones that bring it back from the dead (revive) `reviveHold` longer holds. A
   * weapon's +6" range trait adds `rangeTrait` cells. A veteran hits harder: each net trait (up to `cap`) is `liftDmg`
   * more damage, each grade a scar cracks `crackDmg` less. Grades are lifted softly (`traitsPerLift`) since recipes need
   * exact grades and the high ones are rare at the luck a run has.
   */
  veterans: {
    cap: 3,
    traitsPerLift: 2,
    maxSlots: 5,
    notScars: ['Comatose'],
    traitTypes: {
      'Tough +3': 'bulwark', 'Toughened Scars': 'bulwark', Resilient: 'bulwark', Fortified: 'bulwark', Enhanced: 'bulwark',
      'Dug In': 'bulwark', Protected: 'bulwark', 'Armoured Prow': 'bulwark', Ghostly: 'bulwark', 'Heroic Presence': 'bulwark',
      Regeneration: 'vigor',
      'Blade Master': 'assault', Berserkers: 'assault', 'Impact +3': 'assault', 'Impact +6': 'assault', Momentum: 'assault',
      'Point Blank': 'firepower', 'Targeting Array': 'firepower', '+6" range': 'firepower', 'Spread Shot': 'blast',
      Surge: 'firepower', Specialists: 'firepower', Elite: 'firepower', '+1 A': 'firepower',
      'Precise Strikes': 'breach', Mutations: 'breach', '+1 AP': 'breach', Rending: 'breach', Unstoppable: 'breach', Brutal: 'breach',
      Fast: 'swift', Swift: 'swift', Stealth: 'swift', Evasive: 'swift', 'Flying + Fast': 'swift',
      'Caster +1': 'command',
    } as Record<string, ShardType>,
    grit: {
      Resilient: { hold: 0.15 }, Fortified: { hold: 0.1 }, Protected: { hold: 0.1 }, Ghostly: { hold: 0.1 },
      'Heroic Presence': { hold: 0.1 }, Evasive: { hold: 0.1 }, Regeneration: { hold: 0.15 }, 'Dug In': { hold: 0.05 },
      'Armoured Prow': { hold: 0.05 }, Stealth: { hold: 0.05 }, 'Tough +3': { tough: 3 }, 'Toughened Scars': { tough: 3 },
      Enhanced: { tough: 3, hold: 0.1 }, 'Impact +3': { atk: 0.05 }, 'Impact +6': { atk: 0.1 }, Momentum: { atk: 0.05 },
      'Weakened Armor': { hold: -0.15 }, 'Weak Spot': { hold: -0.1 }, 'Lowered Constitution': { hold: -0.15 },
    } as Record<string, { hold?: number; tough?: number; atk?: number }>,
    redeployInit: 0.5,
    reviveHold: 0.2,
    /** Holds never drop below this share, however the record cuts them. */
    minHold: 0.25,
    liftDmg: 0.4,
    crackDmg: 0.18,
    rangeTrait: 6,
  },
  /**
   * Relic sockets (relics.ts): every relic on a crafted unit goes off by itself during waves, every `cd[tier]` seconds ×
   * `actMul` for what it does, the first time at `first` of that into the wave. A weapon relic keeps its gun and fires a
   * special shot: `shot.attacks` attacks at once. A relic with a mapped effect uses it; any other does what its kind
   * does: wargear a damage pulse (`pulse.share[tier]` of each enemy's wounds within `pulse.radius` cells, a boss
   * `pulse.bossShare` of that; the Weekly Siege's colossus counts as `pulse.siegeBase` wounds, about a 750 pt force's
   * wave-25 Final boss), armour a longer next hold (`brace.mul` ×; a unit that can't hold deals `brace.ward` more
   * for `brace.secs`), an artefact marks the enemies in its reach (+markDmg a hit), a banner or icon makes towers within
   * `rally.radius` attack `rally.mul` faster for `rally.secs`. A mapped hit status lands on up to `status.max` enemies in
   * reach; a mapped field holds its status on what is in it for `field.secs`; a mapped heal bleeds (as bleedField) with
   * `bleed.mul` × its wounds. A relic named in `named` does that act instead: a sunder (the Crown of the Last Lord)
   * picks one enemy in reach, a boss first, else the furthest along, and every hit on it has AP(+`sunder.ap`) for
   * `sunder.secs`.
   */
  relics: {
    cd: { Common: 20, Rare: 12, Legendary: 6 } as Record<string, number>,
    first: 0.25,
    actMul: { shot: 1, pulse: 1, brace: 0.75, mark: 0.75, rally: 1, barrage: 1, shield: 0.75, frenzy: 1.25, field: 1, bleed: 0.75, status: 0.75, sunder: 1 } as Record<string, number>,
    named: { 'Crown of the Last Lord': 'sunder' } as Record<string, string>,
    sunder: { ap: 1, secs: 6 },
    shot: { attacks: 4 },
    pulse: { radius: 4, share: { Common: 0.35, Rare: 0.45, Legendary: 0.55 } as Record<string, number>, bossShare: 0.25, siegeBase: 1100 },
    brace: { mul: 1.5, ward: 0.3, secs: 4 },
    rally: { radius: 4, mul: 0.5, secs: 5 },
    status: { max: 6 },
    field: { secs: 3 },
    bleed: { mul: 2 },
  },
  /**
   * The Sortie layer shared with Training (quirks.ts, bestiary.ts, nemesis.ts). Quirks: a run reaching
   * wave `goodFrom` gives its MVP a good quirk `good` of the time, picked by what it did most (`goods`: shots, blows or
   * holds, a hold counting as `holdDmg` damage; the first it hasn't got); a crafted unit a boss walked past in its
   * reach without taking a hit from it picks up a bad one (`bads`, the same way) `bad` of the time. Bestiary: each
   * Training kind counts as this Echo of the Sortie bestiary. Nemesis: see `nemesis`.
   */
  shared: {
    quirks: {
      goodFrom: 10, good: 0.3, bad: 0.2, holdDmg: 8,
      goods: { shot: ['eagle', 'quick', 'steady'], melee: ['brute', 'quick', 'hardy'], holds: ['hardy', 'steady', 'quick'] },
      bads: { shot: ['myopic', 'jumpy', 'shaky'], melee: ['clumsy', 'jumpy', 'frail'], holds: ['frail', 'shaky', 'jumpy'] },
    } as { goodFrom: number; good: number; bad: number; holdDmg: number; goods: Record<'shot' | 'melee' | 'holds', string[]>; bads: Record<'shot' | 'melee' | 'holds', string[]> },
    beasts: {
      swarm: 'Fang Swarms', drone: 'Scourges', spitter: 'Spectres', outrider: 'Shadow Hounds', carapace: 'Reapers',
      mirror: 'Phantoms', stalker: 'Fiends', brute: 'Butchers', lord: 'Terror Beast',
    } as Record<TrainingEnemyKind, string>,
    /**
     * A force's Sortie nemesis (the lord with the biggest grudge) is the boss of wave `wave`: `hp` more wounds per grudge
     * level, and its tricks. Rage: walks `rage.per` faster a second it lives, up to `rage.max`. Dive: every `dive.every`
     * seconds it leaps `dive.cells` cells on (out of any hold). Dirge: for `dirge.secs` of every `dirge.every` towers
     * within `dirge.radius` cells are at -1 to hit. Tremor: every `tremor.every` seconds the base takes `tremor.dmg`.
     * Dread: nothing can hold it. Brood: every `brood.every` seconds `brood.n` Swarmlings, `brood.hp` × as tough as the
     * wave's own, crawl out where it stands (`brood.spread` cells apart). Rematch tricks (one per time the force has slain it on a Sortie): Hardened
     * SORTIE.rematch.hp more wounds, Vengeful `vengeful` × as fast, Regenerating mends `regen` of its wounds every `regenEvery` seconds.
     * Slain here, it starts the next Sortie fight against the force `bled` of its wounds down, a trick short.
     */
    nemesis: {
      wave: 25, hp: 0.2,
      rage: { per: 0.02, max: 0.6 },
      dive: { every: 8, cells: 5 },
      dirge: { every: 8, secs: 4, radius: 6 },
      tremor: { every: 6, dmg: 4 },
      brood: { every: 6, n: 8, hp: 1.5, spread: 0.3 },
      vengeful: 1.25, regen: 0.05, regenEvery: 2,
      bled: 0.15,
    },
  },
  /**
   * The Nexus in Training (F3, training/nexus.ts, affixes.ts, lords.ts), for a force in a campaign; outside one threat
   * is 0, there is no event and every boss is the generic lord. Threat is Campaign.threat (Rising Dark adds 1), up to
   * `threatMax`; earned credits are 1 + `credit` × threat times as many. A run takes one affix (Sortie's affixes and
   * pact marks, remapped) per `affixes.per` threat levels, rounded up, at most `affixes.max`, the same for every force
   * that round. Each affix scales with threat (the `per` numbers are per threat level):
   * - armoured: `share` of each wave's Echoes (at most `max`) save at +1.
   * - swift: Echoes walk `per` faster. - frenzied: `per` more wounds. - fierce: `per` bigger waves.
   * - regenerating: every Echo but a lord mends `per` of its wounds a second.
   * - vengeful: an Echo slain makes those within `radius` cells walk `mul` × as fast for `secs` × threat seconds.
   * - shrouded: shots at an Echo more than `from` − `per` × threat of the gun's reach away (at least `min`) are at -1.
   * - proud: `per` of the plain Echoes from wave 1 come as elites too. - bleed: the base starts `per` lower.
   * Events (`events`, by GALACTIC_EVENTS id) that map to the maze; any other is flavour on the start screen and HUD.
   * `budget` scales waves, `hp` every Echo's wounds, `credits` (a share) what kills and waves pay or (a number) the
   * credits to start, `threat` the run's threat.
   * Lords: up to `lords.max` of the campaign's own (Echo-held guardians by tier, then the Nexus Crisis lord last)
   * take the boss waves from `lords.from` on, in tier order, skipping the nemesis's wave; their wounds × `lords.hp` by
   * tier (the crisis lord counts as Legendary). Each has one trick (`tricks`, by ECHO_LORDS id; a guardian's from its
   * rules, else by its name from `tricks.plain`); see lords.ts trickText for what each number means.
   */
  nexus: {
    threatMax: 7, credit: 0.1,
    affixes: { per: 2, max: 3 },
    armoured: { share: 0.1, max: 0.6 },
    swift: { per: 0.03 },
    frenzied: { per: 0.04 },
    fierce: { per: 0.03 },
    regenerating: { per: 0.003 },
    vengeful: { radius: 3, mul: 1.4, secs: 0.4 },
    shrouded: { from: 0.8, per: 0.05, min: 0.4 },
    proud: { per: 0.04 },
    bleed: { per: 8 },
    events: {
      warpCurrents: { walk: 1.1 },
      ionStorm: { from: 9 },
      shardRush: { luck: 1 },
      convoys: { credits: 25 },
      echoSurge: { budget: 1.1 },
      voidLull: { budget: 0.9 },
      risingDark: { threat: 1 },
      derelicts: { cover: 2 },
      glory: { xp: 1 },
      huntingSeason: { budget: 1.1, credits: 1.15 },
      bloodMoon: { hp: 1.1, credits: 1.15 },
      forgeSurge: { credits: 40, threat: 1 },
    },
    lords: {
      max: 5, from: 5,
      hp: { Common: 1, Rare: 1.25, Legendary: 1.5 } as Record<'Common' | 'Rare' | 'Legendary', number>,
    },
    tricks: {
      teleport: { every: 7, cells: 4 },
      shield: { share: 0.25, every: 10 },
      summon: { every: 6, n: 8, hp: 1.5, spread: 0.3 },
      burst: { every: 8, secs: 2, mul: 2 },
      regen: { every: 2, share: 0.03 },
      fear: { radius: 5 },
      storm: { every: 8, secs: 2, radius: 6 },
      armour: { from: 12, mul: 0.5 },
      stealth: {},
      byLord: {
        devourer: 'regen', hollowKing: 'fear', stormHerald: 'storm', broodmother: 'summon', umbralTitan: 'armour',
        whisperer: 'teleport', shardEater: 'burst', nexusWarden: 'shield', mirrorWraith: 'stealth', rift: 'summon',
      } as Record<string, string>,
      /** A guardian's trick from the first of its rules found here, else one of `plain` by its name. */
      byRule: [
        ['Regeneration', 'regen'], ['Fear', 'fear'], ['Caster', 'storm'], ['Stealth', 'stealth'], ['Ambush', 'teleport'],
        ['Scout', 'teleport'], ['Fast', 'burst'], ['Flying', 'burst'], ['Shielded', 'shield'],
      ] as [string, string][],
      plain: ['teleport', 'shield', 'summon', 'burst'],
    },
  },
  /**
   * Unit titles (F4, training/titles.ts), ONE list shared by Training and Sorties: a unit keeps every title it earns and
   * shows the one its player picks (the latest, until then). Each title's `n` is its threshold (see titles.ts for what
   * it counts). Sortie: `roadWorn` / `ashWalker` / `hollowSworn` runs come home standing; `curseborn` a win at this
   * Ascension or higher; `pyreWalker` a lord slain under this pact heat. Training: `echoReaper` kills and `unmoved`
   * holds in one run; `wallWarden` waves cleared in a run; `gatekeeper` the first waves cleared with nothing getting through;
   * `unbowed` the MVP of a run of `n` waves with `scars` or more scars; `drillmaster` MVPs, `legionBane` kills and
   * `mazeHardened` runs over its Training record. Both: `lordbane` Echo lords slain on Sorties and in Training
   * together; `twiceTested` Sorties come home from and Training runs, each.
   */
  titles: {
    roadWorn: { name: 'Road-worn', n: 3 },
    ashWalker: { name: 'Ash-walker', n: 6 },
    hollowSworn: { name: 'Hollow-sworn', n: 10 },
    lordbane: { name: 'Lordbane', n: 3 },
    grudgebreaker: { name: 'Grudgebreaker', n: 1 },
    deepstrider: { name: 'Deepstrider', n: 1 },
    lastStanding: { name: 'Last One Standing', n: 1 },
    peakwalker: { name: 'Peakwalker', n: 1 },
    curseborn: { name: 'Curse-born', n: 4 },
    pyreWalker: { name: 'Pyre-walker', n: 6 },
    echoReaper: { name: 'Echo-reaper', n: 1200 },
    unmoved: { name: 'the Unmoved', n: 150 },
    lordslayer: { name: 'Lordslayer', n: 1 },
    wallWarden: { name: 'Wall-warden', n: 30 },
    gatekeeper: { name: 'Gatekeeper', n: 15 },
    unbowed: { name: 'Unbowed', n: 20, scars: 2 },
    drillmaster: { name: 'Drillmaster', n: 5 },
    legionBane: { name: 'Legion-bane', n: 10000 },
    mazeHardened: { name: 'Maze-hardened', n: 15 },
    twiceTested: { name: 'Twice-tested', n: 5 },
  },
  /**
   * Training records and tales (F4, training/records.ts, tales.ts): a run tells at most `tales` stories (a new best,
   * a real lord slain, the nemesis slain, a title earned; one each), and the force keeps its last `keep`.
   */
  records: { tales: 3, keep: 30 },
  /**
   * Drill Honours (F5, training/drill.ts): a force's season-long unlock track. A new force buys luck up to
   * `luckAtStart` and draws boss cards only from `cardsAtStart`; each goal reached (in any order)
   * unlocks a luck level, a card group, or a level of a small run perk. Perks, a level each: `purse` more starting
   * credits, `mend` more HP a base mend, `reroll` card offers re-drawn a run, `thrift` off the price of luck (a share),
   * (a draft is always TRAINING.shards.draw and a card offer always TRAINING.cards.offer: no perk changes them); thrift never takes more than `thriftMax` off. Goals count
   * over every run (drill.ts goalText).
   */
  drill: {
    luckAtStart: 5,
    cardsAtStart: ['whet', 'aim', 'barrels', 'grip', 'promote', 'rapid', 'bounty', 'heroes'],
    groups: {
      fieldcraft: { name: 'Fieldcraft cards', cards: ['spotter', 'ap', 'blast'] },
      hold: { name: 'Hold-fast cards', cards: ['nets', 'thirst', 'snare', 'crossfire'] },
      support: { name: 'Support cards', cards: ['medic', 'drill', 'banner', 'pack'] },
      fury: { name: 'Fury cards', cards: ['trance', 'uplink', 'deadly', 'chain', 'ace'] },
    } as Record<string, { name: string; cards: string[] }>,
    perks: { purse: 10, mend: 8, reroll: 1, thrift: 0.1 },
    thriftMax: 0.9,
    goals: [
      { goal: 'runs', n: 1, unlock: { cards: 'fieldcraft' } },
      { goal: 'best', n: 5, unlock: { perk: 'purse' } },
      { goal: 'kills', n: 1000, unlock: { cards: 'hold' } },
      { goal: 'bosses', n: 3, unlock: { luck: 6 } },
      { goal: 'runs', n: 4, unlock: { perk: 'reroll' } },
      { goal: 'best', n: 10, unlock: { perk: 'mend' } },
      { goal: 'clean', n: 5, unlock: { cards: 'support' } },
      { goal: 'lords', n: 1, unlock: { perk: 'purse' } },
      { goal: 'kills', n: 4000, unlock: { perk: 'thrift' } },
      { goal: 'best', n: 15, unlock: { luck: 7 } },
      { goal: 'crafted', n: 6, unlock: { cards: 'fury' } },
      { goal: 'bosses', n: 12, unlock: { perk: 'mend' } },
      { goal: 'best', n: 20, unlock: { luck: 8 } },
      { goal: 'titles', n: 2, unlock: { perk: 'reroll' } },
      { goal: 'runs', n: 10, unlock: { perk: 'purse' } },
      { goal: 'sieges', n: 3, unlock: { perk: 'thrift' } },
      { goal: 'lore', n: 6, unlock: { perk: 'reroll' } },
      { goal: 'clean', n: 12, unlock: { perk: 'mend' } },
      { goal: 'kills', n: 16000, unlock: { perk: 'purse' } },
      { goal: 'lords', n: 4, unlock: { perk: 'thrift' } },
      { goal: 'bosses', n: 25, unlock: { luck: 9 } },
      { goal: 'final', n: 25, unlock: { perk: 'reroll' } },
      { goal: 'final', n: 30, unlock: { luck: 10 } },
      { goal: 'final', n: 35, unlock: { perk: 'purse' } },
      { goal: 'final', n: 50, unlock: { perk: 'reroll' } },
    ] as { goal: DrillGoal; n: number; unlock: DrillUnlock }[],
  },
  /**
   * The Weekly Siege (F5, training/siege.ts, siegeBoard.ts): the week's waves (the same enemies every attempt,
   * scaled by the force's points) on each attempt's own cover and drafts, every luck level and card open, no perks,
   * nemesis or Nexus. Score: the wave reached. A campaign's board keeps each force's best for the last `weeks` weeks;
   * the week's top score wins its faction one Strategic Asset (within NEXUS_ROUNDS.assetsMax) in the round it is
   * settled, and the last `keep` winners are kept.
   * From week `checksFrom` on (ISO week keys compare as strings) a siege runs to wave `checks`' last and meets the
   * lone colossus at each of `checks`: a damage check. Each check's damage is tracked and has its own board; the one
   * at the last wave ends the attempt, an earlier one walks off the map at the base (costing it nothing) and the run
   * goes on. Once the week is over each check's top force wins its `rewards` (by check wave): Umbra Shards and RP
   * to the force, and `asset` Strategic Assets to its faction. Weeks before `checksFrom` keep the one wave-25 check.
   */
  siege: {
    weeks: 4,
    keep: 36,
    checksFrom: '2026-W45',
    checks: [10, 20, 30],
    rewards: {
      10: { us: 2, rp: 0, asset: 0 },
      20: { us: 3, rp: 1, asset: 0 },
      30: { us: 5, rp: 2, asset: 1 },
    } as Record<number, { us: number; rp: number; asset: number }>,
    /** Damage milestones: a force's best damage at the last check (wave 30) of a week, in each mode, pays each one it
     *  passes once (times the mode's `reward`), straight to the force when the run is banked. */
    milestones: [
      { dmg: 10_000, us: 1, rp: 0 },
      { dmg: 25_000, us: 2, rp: 0 },
      { dmg: 50_000, us: 3, rp: 1 },
      { dmg: 100_000, us: 5, rp: 2 },
    ],
  },
  /**
   * Hard and Insane (training/modes.ts): the waves' wounds times `siege` (a Weekly Siege) or `train` (any other run),
   * rising from 1 at wave 1 by the same factor each wave to the whole of it by wave `rampTo` (the first waves stay a
   * Shard's to hold). Tuned from a force that dealt 60,000 to the W44 colossus (the bot, its waves eased to play as that
   * force): on Hard it reaches the siege's last check, or wins the Final at 25, most of the time; on Insane (twice Hard)
   * less than half the time (modes.balance.test.ts). 20% under the first tuning (x12/x14, x24/x28 on an even ramp,
   * which leaked on wave 2 on Insane), then ramped in to wave 15, not 10 (players couldn't finish Hard: the early waves outgrew a young maze); 2026-11-13 eased again to x8/x10 and x16/x20 (GM: Hard too hard); 2026-11-27, with the class kits, other runs to x4.5 and x9, sieges kept at x8 and x16 (a strong force wins Hard about 1 in 3 on the live bench, live.balance.test.ts); 2026-11-29 sieges to x1.75 and x3 (no player had tried a Hard siege since the kits, and the bot playing the live forces met the wave-30 check 0% of the time at x8, 48% at x1.6, 29% at x2, 7% of Insane at x3.2, 86% of Normal; players met it on Normal 7 of 7, a little above the bot, so the target is the GM's ~90/50/10 for players, the bot a little under: zsiege probe on the live forces); 2026-11-29 again to x3.5 and x6.5 (GM: both too easy; the GM's 1st Warhost Dothea met the last check on Hard losing 2 base HP and on Insane with 40/80 left, dealing 104-110k there to the bot's 55k for the same force: a player plays about twice the bot's multiplier, so the target is the ~50/10 for players with the bot at half: the live forces' bot meets it 51% of the time at x1.75 and 7% at x3.25). `reward`: the damage checks' and milestones'
   * rewards times this, rounded up. A siege's modes start with the damage checks (siege.checksFrom); the colossus is the
   * same in every mode, and each mode has its own boards.
   */
  modes: {
    rampTo: 15,
    /** A boss's wounds take the multiplier to this power (Hard x10 is x3.2 on the boss); its escorts take all of it. */
    bossShare: 0.5,
    /** A boss on these waves has this share of its wounds besides (Hard and Insane only): the wave-15 Lord, Normal's toughest, lands as the ramp tops out. */
    bossWave: { 15: 0.9 } as Record<number, number>,
    hard: { name: 'Hard', siege: 3.5, train: 4.5, reward: 1.5 },
    insane: { name: 'Insane', siege: 6.5, train: 9, reward: 2 },
    /** New siege multipliers from a week on (ISO week keys compare as strings), latest last: earlier weeks keep what they
     *  had, so scores on their boards stay comparable. A run keeps the multiplier it started with (run.modeHp).
     *  2026-W53: Insane x6.5 to x9.5, so about 10% of attempts meet the last check, not 21-24% (the bot at half, 152
     *  attempts over 8 weeks: 24% at x6.5, 14% at x8, 11% at x9.5; single weeks range from 0% to 26%). */
    siegeFrom: [{ week: '2026-W53', insane: 9.5 }] as { week: string; hard?: number; insane?: number }[],
  },
  /**
   * Final waves (training/finale.ts, veterancy.ts). A run has a Final wave: `from` at first, `step` more for each step
   * the force has opened, up to `to`; the run always uses the highest one open. Step N + step opens once the force has
   * won the Final at N and its veterancy (every XP its units have ever earned; it never drops) reaches `bars[N + step]`.
   * Killing the Final boss with the base standing is a Victory: bank it, or go on into Endless.
   * The bars are paced to a full campaign. A round (a week outside one) a unit takes about 3 XP from a table game
   * (participation 2, an agenda or Marked for Greatness now and then; 0-2 games a week, so about one) and most of its
   * off-table 5 (OFF_TABLE_XP.perWeek: Training and Sorties), so about 7-8 XP; a force of about 8 units banks some 60
   * a round. A season of about 12 rounds is some 700: `to` opens near its end, a step every two rounds or so.
   * Past wave `from` every wave is planned at that wave's level (budget, wounds) and `climb` times tougher a wave up to
   * the Final; past the Final (Endless) `endless` a wave, `rise` more for every `riseEvery` waves gone, never more than
   * `endlessMax` a wave (so no wave is a cliff); its Echo Lords `endlessBoss` and its flyers `endlessFly` tougher a wave past the Final (on
   * top of the climb: neither is an escort the cliff check weighs). Going into Endless keeps at most `endlessCarry` of
   * the run's credits (a purse saved up is no road to wave 40), and Endless kills and waves pay `endlessCredits` as much. From `from` on a
   * boss wave's escorts take `escorts` of its budget (the boss keeps its old share), so a boss wave weighs about as
   * much as the waves round it and the one after is no cliff. The Final boss: the nemesis at `from`, the Nexus Crisis
   * lord at `to` (in a campaign), else `lords[N]` (ECHO_LORDS ids, its trick by TRAINING.nexus.tricks.byLord), with
   * `bossHp[N]` times the wounds a boss of its wave has; a ward or mending that goes by its wounds (Shield, Regeneration) is
   * `trick` as much, or the Crisis lord would be a wall. A Weekly Siege's Final is `from` (siege.checks' last from
   * siege.checksFrom, each check wave meeting the same colossus): a lone Echo Lord of
   * `siegeHp` wounds and no escorts, the attempt over when it reaches the base; its score is the damage dealt to it.
   * It walks `siegeSpeed` as fast as a lord, and dangerous terrain never slows it.
   */
  finale: {
    from: 25,
    step: 5,
    to: 50,
    bars: { 30: 120, 35: 250, 40: 400, 45: 550, 50: 700 } as Record<number, number>,
    climb: 1.06,
    endless: 1.22,
    rise: 0.03,
    riseEvery: 2,
    endlessMax: 1.23,
    endlessBoss: 1.3,
    endlessFly: 1.25,
    endlessCarry: 60,
    endlessCredits: 0.5,
    escorts: 0.85,
    lords: { 25: 'whisperer', 30: 'hollowKing', 35: 'stormHerald', 40: 'umbralTitan', 45: 'mirrorWraith', 50: 'shardEater' } as Record<number, string>,
    bossHp: { 25: 0.5, 30: 0.8, 35: 1.4, 40: 4, 45: 3, 50: 3 } as Record<number, number>,
    trick: 0.3,
    siegeHp: 9_999_999,
    siegeSpeed: 1.25,
  },
  /** A force's power (squadPower, which Sorties scale by too): its points, with each veteran level adding this share. */
  levelPower: 0.05,
  /** Legacy: only the old rules text and force page read these, until their rework. Nothing in the run uses them. */
  squadMax: 5,
  toughMul: 1,
  meleeDmgPerLevel: 2,
  heal: { share: 0, cost: 0 },
};

/** What a Drill Honour counts (training/drill.ts drillProgress). */
export type DrillGoal = 'runs' | 'best' | 'kills' | 'bosses' | 'lords' | 'clean' | 'crafted' | 'titles' | 'lore' | 'sieges' | 'final';
/** A small run option a Drill Honour unlocks a level of (TRAINING.drill.perks). */
export type DrillPerk = 'purse' | 'mend' | 'reroll' | 'thrift';
/** What a Drill Honour unlocks: a luck level, a card group (TRAINING.drill.groups) or a perk level. */
export type DrillUnlock = { luck: number } | { cards: string } | { perk: DrillPerk };

/** A default tower's recipe (TRAINING.defaults): Shards of exactly these types and grades. */
export interface DefaultRecipeDef {
  key: string;
  name: string;
  text: string;
  slots: [ShardType, number][];
  /** The slot types that carry its weapon (one, but for a theme that needs two), each at its slot's grade; every
   *  slot's rule (daze, slow, aura, bleed) still counts. */
  guns: ShardType[];
  /** Times the damage dpsShare gives it (default 1). */
  strength?: number;
  /** It makes a Perfect Shard of this type (grade 6), not a tower of its own. */
  perfect?: ShardType;
}

export type ShardType = 'assault' | 'firepower' | 'breach' | 'blast' | 'bulwark' | 'swift' | 'command' | 'vigor';

/**
 * Shard types. A kept Shard is a weak tower: its weapon (attacks per point of value, range in inches = cells) and its
 * own rule, which grows with grade. The rule numbers: `daze`/`slow`, the chance a hit leaves it; `aura`, cells of +1 to
 * hit round it at grade 1 and `perGrade` more each grade; `bleed`, a bleed field's damage per point of value each
 * ability round (2 cells round it).
 */
export const SHARD_TYPES: Record<ShardType, {
  name: string;
  color: string;
  text: string;
  gun: { melee?: boolean; range: number; attacks: number; ap: number; blast?: number };
  daze?: number;
  slow?: number;
  aura?: { radius: number; perGrade: number };
  bleed?: number;
  /** Damage against flyers, as a multiple (anti-air). */
  air?: number;
  /** Its gun attacks only flyers ('air') or only walkers ('land'). */
  only?: 'air' | 'land';
}> = {
  assault: { name: 'Assault', color: '#d0603a', text: 'Strikes hard in melee.', gun: { melee: true, range: 0, attacks: 2, ap: 1 } },
  firepower: { name: 'Firepower', color: '#e0b040', text: 'Shoots a long way, but only at flyers.', gun: { range: 24, attacks: 1, ap: 0 }, air: 1.5, only: 'air' },
  breach: { name: 'Breach', color: '#c04a8a', text: 'Few shots, but they punch through armour.', gun: { range: 18, attacks: 0.5, ap: 2 } },
  blast: { name: 'Blast', color: '#ff9a4a', text: 'Each hit spills onto the enemies round it; it can’t hit flyers.', gun: { range: 12, attacks: 0.5, ap: 0, blast: 3 }, only: 'land' },
  bulwark: { name: 'Bulwark', color: '#8d8778', text: 'Its blows leave enemies dazed (slower).', gun: { melee: true, range: 0, attacks: 1, ap: 0 }, daze: 0.4 },
  swift: { name: 'Swift', color: '#5fb3d0', text: 'Quick, short-ranged shots that slow what they hit; good against flyers.', gun: { range: 9, attacks: 1.5, ap: 0 }, slow: 0.25, air: 1.5 },
  command: { name: 'Command', color: '#c9a24a', text: 'Towers round it get +1 to hit.', gun: { range: 12, attacks: 0.5, ap: 0 }, aura: { radius: 4, perGrade: 1 } },
  vigor: { name: 'Vigor', color: '#6fdc6f', text: 'Enemies near it bleed.', gun: { range: 12, attacks: 0.5, ap: 0 }, bleed: 0.5 },
};

export type TrainingEnemyKind = 'swarm' | 'drone' | 'carapace' | 'mirror' | 'spitter' | 'outrider' | 'stalker' | 'brute' | 'lord';

/** An Echo in a Training wave. Enemies never attack: they only walk, and leak into the base. */
export interface TrainingEnemyDef {
  name: string;
  desc: string;
  hp: number;
  /** Speed: × walkMul cells a second. */
  speed: number;
  /** Its Defense: a hit is saved on this, plus the weapon's AP. */
  defense: number;
  /** Taken off the damage of every hit (a 6 to hit from a Rending weapon ignores it). */
  armor: number;
  /** Damage it takes from shooting and from melee, as multiples. */
  shotMul?: number;
  meleeMul?: number;
  /** Its share of the wave's budget; a kill pays credits by it. */
  cost: number;
  /** Base HP it costs if it reaches the base. */
  leak: number;
  /** A Vehicle/Monster-sized body: held half as long. */
  big?: boolean;
  /** The first wave it can turn up in. */
  from: number;
  /** Scout: comes in on a pad part-way along the route as the wave starts. Ambush: jumps ahead from one pad to a later one. */
  spawn: 'main' | 'scout' | 'ambush' | 'boss';
  color: string;
  /** Drawn radius, in cells. */
  size: number;
  shape: TrainingEnemyShape;
}

/** dart: a fast runner. diamond: line infantry. pentagon: a spitter. chevron: a scout. hexagon: armoured. shield: shrugs
 *  off shots. star: an ambusher. spikes: a heavy brute. crown: the boss. */
export type TrainingEnemyShape = 'dart' | 'diamond' | 'pentagon' | 'chevron' | 'hexagon' | 'shield' | 'star' | 'spikes' | 'crown';

export const TRAINING_ENEMIES: Record<TrainingEnemyKind, TrainingEnemyDef> = {
  swarm: { name: 'Swarmling', desc: 'Fast and frail, in numbers.', hp: 3, speed: 1.6, defense: 6, armor: 0, cost: 1, leak: 1, from: 3, spawn: 'main', color: '#c9b458', size: 0.4, shape: 'dart' },
  drone: { name: 'Echo Drone', desc: 'The line infantry of the Echoes.', hp: 6, speed: 1.1, defense: 5, armor: 0, cost: 2, leak: 1, from: 1, spawn: 'main', color: '#8fa7c4', size: 0.5, shape: 'diamond' },
  spitter: { name: 'Spitter', desc: 'Soft, but slick: Defense 4.', hp: 5, speed: 0.9, defense: 4, armor: 0, cost: 3, leak: 1, from: 2, spawn: 'main', color: '#7fbf6a', size: 0.45, shape: 'pentagon' },
  outrider: { name: 'Outrider', desc: `Scout: races in on pad ${TRAINING.route.scoutAt} as the wave starts.`, hp: 5, speed: 2, defense: 5, armor: 0, cost: 3, leak: 1, from: 2, spawn: 'scout', color: '#e0a040', size: 0.45, shape: 'chevron' },
  carapace: { name: 'Carapace', desc: 'Armour 1: each hit does 1 less damage. Bring AP.', hp: 10, speed: 0.8, defense: 4, armor: 1, cost: 4, leak: 2, from: 3, spawn: 'main', color: '#6c7a89', size: 0.55, shape: 'hexagon' },
  mirror: { name: 'Mirrorshell', desc: 'Mirrored hide: shots do 40% damage, melee 150%. Meet it with blades.', hp: 10, speed: 0.85, defense: 4, armor: 0, shotMul: 0.4, meleeMul: 1.5, cost: 5, leak: 2, from: 4, spawn: 'main', color: '#a8dce8', size: 0.6, shape: 'shield' },
  stalker: { name: 'Stalker', desc: `Ambush: on pad ${TRAINING.route.ambushFrom} it vanishes, and comes out on pad ${TRAINING.route.ambushAt}.`, hp: 7, speed: 1.3, defense: 5, armor: 0, cost: 4, leak: 1, from: 3, spawn: 'ambush', color: '#b05cc8', size: 0.5, shape: 'star' },
  brute: { name: 'Brute', desc: 'Slow and huge: held half as long.', hp: 22, speed: 0.6, defense: 4, armor: 0, cost: 6, leak: 2, big: true, from: 4, spawn: 'main', color: '#c0583e', size: 0.7, shape: 'spikes' },
  lord: { name: 'Echo Lord', desc: `Every ${TRAINING.wave.bossEvery}th wave. Held half as long; costs the base up to 16 if it gets there (less the more it is hurt). Kill it for a card.`, hp: 30, speed: 0.5, defense: 4, armor: 0, cost: 20, leak: 16, big: true, from: 1, spawn: 'boss', color: '#e04a6a', size: 0.9, shape: 'crown' },
};

/** One line each on what an enemy kind does, for the HUD's next-round icon (components/training/NextRound.tsx). */
export const TRAINING_ENEMY_BLURBS: Record<TrainingEnemyKind, string> = {
  swarm: 'Swarm: fast and frail, in big numbers.',
  drone: 'Line infantry: no special ability.',
  spitter: 'Slick: only Defense 4+, easy to wound.',
  outrider: `Scout: races in at pad ${TRAINING.route.scoutAt} as the wave starts.`,
  carapace: 'Carapace armour 1: each hit does 1 less damage. Bring AP.',
  mirror: 'Mirrored hide: shots do 40%, melee 150%.',
  stalker: `Ambusher: vanishes at pad ${TRAINING.route.ambushFrom} and teleports to pad ${TRAINING.route.ambushAt}.`,
  brute: 'Huge and slow: held half as long.',
  lord: 'Echo Lord: held half as long, costs the base up to 16; kill it for a card.',
};

/** One line each on a wave's marks, for the next-round icon. */
export const TRAINING_WAVE_BLURBS = {
  flies: 'Flyers: skip the maze, pad to pad. Never held.',
  elite: `Elites (gold rim): ×${TRAINING.wave.eliteHp} wounds, cost the base more.`,
  final: 'The Final wave: slay its boss with the base standing for a Victory; if it gets through the run ends.',
  siege: 'The Siege Final: a lone colossus that cannot fall. Hurt it all you can.',
  check: 'A damage check: a lone colossus that cannot fall. Hurt it all you can; your damage here has its own board.',
  endless: 'Endless: every wave climbs steeper.',
};

/**
 * Sortie: a Darkest Dungeon-like run between games. A party of three units sets out across a branching map of fights
 * with the Void Echoes, camps, shrines and caches. Fights are turn based: the party stands in a line of front, middle
 * and back (a Fortification always at the back) that turns every round, the Echo squads stand at Close, Mid or Far
 * range (several can share one), and every model on both sides acts on its own initiative. A free run earns XP only; a
 * Shard run costs Umbra Shards and all three units' downtime task, earns more XP and brings home a haul, but each
 * unit wiped out takes a scar. The logic is in sortie.ts; the game is components/SortieModal.tsx.
 */
/** Sortie quirks, each with its opposite: picking one up drops the other. The region ones are `native:<region>` and
 * `haunted:<region>` (rules/sortie.ts quirkInfo). */
export const SORTIE_QUIRKS: Record<string, { name: string; text: string; good: boolean; foe: string }> = {
  steady: { name: 'Steady', text: '+1 to morale tests.', good: true, foe: 'shaky' },
  shaky: { name: 'Shaky', text: '-1 to morale tests.', good: false, foe: 'steady' },
  quick: { name: 'Quick', text: '+1 initiative.', good: true, foe: 'jumpy' },
  jumpy: { name: 'Jumpy', text: '-2 initiative in the first round of a fight.', good: false, foe: 'quick' },
  eagle: { name: 'Eagle-eyed', text: '+1 to hit when shooting.', good: true, foe: 'myopic' },
  myopic: { name: 'Short-sighted', text: '-1 to hit when shooting at Far.', good: false, foe: 'eagle' },
  brute: { name: 'Brawler', text: '+1 to hit in melee.', good: true, foe: 'clumsy' },
  clumsy: { name: 'Clumsy', text: '-1 to hit in melee.', good: false, foe: 'brute' },
  hardy: { name: 'Hardy', text: '+2 wounds on each model.', good: true, foe: 'frail' },
  frail: { name: 'Frail', text: '-2 wounds on each model.', good: false, foe: 'hardy' },
};

export const SORTIE = {
  /** Rows of the map before the boss (the last of them all camps); each row holds up to `width` nodes. */
  rows: { short: 5, long: 8 },
  width: 3,
  /** XP earned for each fight won, up to the cap of the run's mode and length. */
  xp: { fight: 0.5, elite: 1, boss: { short: 1, long: 2 } },
  caps: { free: { short: 2, long: 4 }, shard: { short: 4, long: 6 } },
  /** A Shard run's haul for each fight won and cache found. Falling loses it; heading home from a camp keeps it. */
  haul: {
    fight: { supply: 5 },
    elite: { supply: 10, rp: 1, us: 1 },
    boss: { supply: 15, rp: 1, us: 2 },
    cache: { supply: 5 },
    /** The boss of a long run drops one more Umbra Shard this often. */
    longShard: 0.5,
    /** The most Umbra Shards a run can bring home: one more than it cost. */
    maxUs: 4,
  },
  /** Umbra Shards a Shard run costs. */
  cost: 3,
  /** Every model's wounds are its Tough times this. */
  hpMul: 3,
  /** Sortie fights only: every attack (party and Echoes) rolls to hit twice and keeps the better, shown as one roll. */
  hitTwice: true,
  /**
   * Distances: 1 Close, 2 Mid, 3 Far, and each slot back in the party's line adds one. How far a gun reaches by its
   * range: up to 12" one step, up to 24" two, up to 36" three, longer four (so the Back is for the longest guns).
   */
  ranges: [[12, 1], [24, 2], [36, 3], [999, 4]] as [number, number][],
  /** How likely an Echo shot is to pick each slot, Front to Back. */
  aim: [3, 2, 1],
  /** Each boon offered draws its rarity with these odds (Legendary first, the rest Common); an elite always offers a Rare or better. */
  boonOdds: { Legendary: 0.1, Rare: 0.3 },
  /** Pair nudge: with one half of an open stratagem held, a plain offer shows the other half (in place of its last boon) this often. */
  pairNudge: 0.75,
  ranks: 3,
  /** Initiative is a d6 a model, +`fast` for Fast or Flying, −`slow` for Slow (or slowed). */
  fast: 2,
  slow: 2,
  /** Rounds before a skill can be used again. */
  cooldown: { charge: 2, regroup: 2, heal: 2, shield: 2, barrage: 2, field: 3, outflank: 3 } as Record<string, number>,
  /** Charge reaches this far (Jump Packs one more) and brings its target to Close. */
  chargeReach: 2,
  /** Fearless rerolls a failed morale test; a Hero (or Combat Stims) adds this to the roll. */
  heroMorale: 1,
  /**
   * A fight's Echoes cost this many times the unit's power (its points, with each level adding a share), as bent by
   * the size-up, climbing by `ramp` of that from the first row to the last before the boss, whatever the run's length.
   */
  budget: 1,
  /**
   * Sizing the party up (sortie.ts sizeUp). The most trial fights per step (a step ends from `few` on, once the answer
   * is `sure` standard errors clear), halving steps and the range of scales; how worn down the party goes into them, and
   * the share of those wounds it should keep on average (a loss keeps none), in each kind of fight. Then `batches` of
   * `runs` whole runs on autopilot, to win `wins` of them: `slope` is how fast the log-odds of a win fall as the sizes
   * grow, `prior` how far (on a log scale) the trial fights tend to be out. `old` is how it was before; the weekly
   * challenge keeps that until the week `weekly`, so a week's runs are all sized up alike.
   */
  sizeUp: {
    tries: 8, few: 3, sure: 1.5, steps: 6, min: 0.2, max: 30,
    wear: { fight: 0.25, elite: 0.2, boss: 0.15 } as Record<'fight' | 'elite' | 'boss', number>,
    left: { fight: 0.72, elite: 0.56, boss: 0.5 } as Record<'fight' | 'elite' | 'boss', number>,
    runs: 12, batches: 10, wins: 0.6, slope: 4, prior: 0.6,
    weekly: '2026-W53',
    old: {
      tries: 30, few: 30, max: 8, swell: 8, wear: { fight: 0, elite: 0, boss: 0 } as Record<'fight' | 'elite' | 'boss', number>,
      left: { fight: 0.85, elite: 0.72, boss: 0.5 } as Record<'fight' | 'elite' | 'boss', number>,
    },
  },
  ramp: 0.5,
  /** At most this many Echo squads in a fight. */
  squads: 3,
  /** A fight's budget its squads can't spend (a strong party's) swells them, up to this many times (sortie.ts swell). */
  swell: 24,
  /** The Echo lord comes in late, in a round from the first to the second of these, while its escorts hold the field
   * (the round after, if they all fall first); the lord's fight is won only once it falls too. */
  lordArrives: [2, 3] as [number, number],
  /** The share of the lord's fight's budget the lord's wounds are sized to (so it stays as tough as ever). Its wounds
   *  stretch up to `lordWounds` times; a bigger share swells its blows too (sortie.ts lordSwell). */
  lordShare: 0.7,
  lordWounds: 3,
  /** The share of the lord's fight's budget its escorts always get on top, enough to hold the field until it comes. */
  escortShare: 0.5,
  /** A lord's escorts are never this Tough or tougher (and at most one is Tough 6 or more). */
  escortMaxTough: 12,
  /** Party melee attacks count this much: in OPR melee is a part of the game, here the Front could fight every round. */
  meleeCut: 0.85,
  /**
   * No one-shots: one Echo squad's turn (its charge, blows, shots and abilities together) takes at most this share of a
   * party unit's full wounds; the rest is lost. Several Echoes in a round can still finish a unit.
   */
  burstCap: 0.35,
  /** Echo-Ward (Rare on): the wounds the shield soaks that goes up round the model it saves, through the next round. */
  wardShield: 6,
  /**
   * Rule extras (archetype/extras.ts) in Sortie numbers, on any squad. Impact(X): X impact hits a model when it charges.
   * Furious: a squad's first melee strike on each enemy squad in a fight makes `furious` more attacks. A weapon's marks,
   * each this likely for a model's worth of wounds it deals: Suppressing Fire slows (`suppress`), Shock dazes
   * (`shock`), Quake slows in melee (`quake`).
   */
  extras: { furious: 0.5, suppress: 0.25, shock: 0.2, quake: 0.5 },
  /**
   * The control meter (archetype/control.ts) on Echo squads: each round of slow, daze, stun or knock-back counts
   * `round` seconds on it, and it wears `round` seconds a round. The lord and an elite fight's Echoes are big.
   */
  control: { round: 1.5 },
  /** An execute finishes off a model under this share of its wounds; never the lord. */
  executeAt: 0.25,
  /**
   * Camp: rest mends this share of each model's wounds and brings back `raise` of the squad's fallen (at least one).
   * After a fight, patching up mends `patch` and brings one back.
   */
  rest: 0.5,
  raise: 0.3,
  patch: 0.4,
  /** Node kinds by chance, rows 1 on (row 0 is all fights, the last row all camps). Elites only from 40% of the way in.
   * A camp, encounter, cache or shop never leads to another one. */
  odds: { fight: 0.42, elite: 0.15, camp: 0.11, shrine: 0.21, cache: 0.05, shop: 0.06 },
  /** Supply prices at a shop (for a boon by its rarity, and a heal of `healShare`), on any run. */
  shop: { price: { Common: 10, Rare: 18, Legendary: 28 }, heal: 8, healShare: 0.4, boons: 3 },
  /** How a pick of the next encounter weighs a thread's next step, a region's own encounter and a common one. */
  storyWeight: { next: 12, region: 3, common: 1 },
  /** At most this share of the Echo lord's wounds can be taken by story choices before the fight. */
  maxWeaken: 0.5,
  /** An elite's lead-in: one affix each, at random. */
  affixes: {
    armoured: { name: 'Armoured', text: '+1 Defense.' },
    swift: { name: 'Swift', text: 'Fast: +2 initiative and they close in quicker.' },
    regenerating: { name: 'Regenerating', text: 'Every round each Echo mends a share of its wounds.' },
    vengeful: { name: 'Vengeful', text: 'When one of their squads is wiped out, the Front unit takes wounds.' },
    frenzied: { name: 'Frenzied', text: 'A quarter more attacks.' },
    shrouded: { name: 'Shrouded', text: 'Stealth: -1 to hit them from Mid or Far.' },
  },
  /** An Echo lord that wipes out or turns back a party is remembered: it turns up again `odds` of the time, a share
   * tougher per grudge level (up to `max`), and slaying it pays `bounty` RP per level. */
  nemesis: { odds: 0.5, tough: 0.2, max: 3, bounty: 1 },
  /** An Echo lord's own (Legendary) relic comes home with a win that slays it on tier `lordTier` or harder. */
  relics: { lordTier: 3 },
  /** Difficulty tiers, unlocked one at a time by winning a run at the hardest one open. Each adds its twist to those
   * before it, and multiplies the XP (cap included) and the haul by `pay`. */
  tiers: [
    { name: 'Standard', text: 'The Echoes as they come.', pay: 1 },
    { name: 'Tier 1', text: 'Elite Echoes come a fifth bigger.', pay: 1.2 },
    { name: 'Tier 2', text: 'Half the camps along the way are Echo packs instead.', pay: 1.4 },
    { name: 'Tier 3', text: 'The Echo lord has a second signature ability.', pay: 1.6 },
    { name: 'Tier 4', text: 'Every fight is a tenth bigger.', pay: 1.8 },
    { name: 'Tier 5', text: 'Echo packs carry an affix too.', pay: 2 },
  ],
  tierTwist: { elite: 1.2, camps: 0.5, fights: 1.1 },
  /** Quirks a unit picks up on a run: at most `max`; a unit still standing deep enough in (`depth` nodes) may pick up a
   * good one (`good`, `goodWon` if the run was won), a unit wiped out a bad one (`bad`); `region` of them are about the
   * region. */
  quirks: { max: 3, depth: 3, good: 0.25, goodWon: 0.5, bad: 0.5, region: 1 / 3 },
  /** A region's deep version (unlocked by finishing its thread): fights are bigger by `budget`, the haul by `haul`. */
  deep: { budget: 1.2, haul: 1.5 },
  /**
   * Stress, for the run only: each unit fills a bar up to `max` from wounds (`wounds` times the share of the unit's
   * wounds a fight cost it), a shaken model (`shaken`), a unit of the party wiped out (`lost`), a choice gone wrong
   * (`fail`), a curse or a shrine's wounds (`hurt`). A fight won takes off `won`, a camp `camp`, patching up or field
   * dressings `patch`. A full bar cracks the unit at the start of a round: it refuses its orders for the round, or
   * fights wild at -1 to hit, and comes back down to `after`.
   */
  stress: { max: 10, after: 5, wounds: 6, shaken: 1, lost: 3, fail: 2, hurt: 1, won: 1, camp: 6, patch: 3, refuse: 0.5 },
  /** The weekly challenge: one seed a week, the same region, lord and map for every force, at this tier and length.
   * Its score is `depth` per node, `won` per fight won, `boss` for the lord and `alive` per unit still standing. */
  weekly: { tier: 1, length: 'long' as const, depth: 10, won: 5, boss: 50, alive: 10, weeks: 4 },
  /** Run recaps a force keeps, newest first. */
  recaps: 8,
  /** Hidden nodes: this share of the middle rows shows as '?' until the party can see it. It sees `sight` steps
   * ahead, one more with a scout (Scout, Strider or Ambush) in the party. */
  hidden: { share: 0.35, sight: 1 },
  /** Ambushes: stepping onto a fight that started hidden, the Echoes may strike first (`init` more initiative in the
   * first round), `odds` of the time. A scout in the party, or the lantern, stops it. */
  ambush: { odds: 0.25, init: 10 },
  /** Marauders (rules/raiders.ts): a run picks `pick` squads out of the other armies in the app; a plain or elite fight
   * is a band of them `odds` of the time, `ambush` of the time when it's an ambush. Never the lord's fight. */
  raiders: { pick: 6, odds: 0.15, ambush: 0.5 },
  /** Last stands: a party unit knocked down to its last model (or a lone model to a third of its wounds) may stand
   * fast, `odds` of the time and once a fight: for this round and the next it hits at +1, makes `mul` times the
   * attacks and takes no morale tests. */
  lastStand: { odds: 0.35, rounds: 2, mul: 1.5 },
  /** Pact marks: hardships a party takes on before a run (once the force has won one), each paying `pay` more XP and
   * Requisition per point of heat. The most heat a lord was slain under goes in the bestiary. Not on the weekly. */
  marks: {
    pay: 0.1,
    proud: 1 / 3,
    fierce: 1.15,
    bleed: 0.75,
    list: [
      { id: 'proud', name: 'Mark of Pride', heat: 2, text: 'A third of the plain fights are elites.' },
      { id: 'fierce', name: 'Mark of Fury', heat: 2, text: 'Every Echo makes 15% more attacks.' },
      { id: 'scarred', name: 'Mark of the Scarred', heat: 2, text: 'The lord comes with one more rematch trick (up to three).' },
      { id: 'bleed', name: 'Mark of Blood', heat: 1, text: 'The party sets out at three quarters of its wounds.' },
      { id: 'fuse', name: 'Mark of the Short Fuse', heat: 1, text: 'No last stands.' },
      { id: 'silent', name: 'Mark of Silence', heat: 1, text: 'No omens on the road.' },
    ] as { id: SortieMarkId; name: string; heat: number; text: string }[],
  },
  /** Battle scars: run-only traits a party unit earns once each, named in the recap. */
  scars: {
    blooded: { name: 'Blooded', text: '+1 to its morale tests.', how: 'made a last stand in a fight it won' },
    headhunter: { name: 'Headhunter', text: 'a tenth more attacks.', how: 'struck the last blow against elites', mul: 1.1 },
    survivor: { name: 'Survivor', text: 'more wounds on every model.', how: 'came through a won fight at a quarter of its wounds or less' },
  } as Record<SortieScarId, { name: string; text: string; how: string; mul?: number }>,
  /** Lord omens: nodes that tell of the lord. Each of the first `need` read weakens its own signature ability by `step`
   * (never switches it off). About `share` of the nodes past the first row have one, and never fewer than `need` + 1.
   * Before the lord's fight the party braces for one of a few signatures: the right one is `brace` weaker again. No
   * signature drops under `floor` strength. A tell the round before a signature fires, answered with the fitting order,
   * cuts that firing to `answer` (see sortie.ts TELLS). */
  omens: { share: 0.2, need: 3, step: 0.15, brace: 0.25, floor: 0.3, answer: 0.5 },
  /** Rematches: a lord slain by the force before comes back changed, with one more trick for each time (up to all three). */
  rematch: {
    /** Hardened: this share more wounds. */
    hp: 0.2,
    atk: 1.25,
    regen: 0.05,
    tricks: [
      { name: 'Hardened', text: '20% more wounds.' },
      { name: 'Vengeful', text: 'a quarter more attacks.' },
      { name: 'Regenerating', text: 'mends a twentieth of its wounds at the start of each round.' },
    ],
  },
  /** Battle Drill: how many rounds of a fight it lasts, by rarity (its texts say so too). */
  drillRounds: [1, 3, 3],
  /** Boons a force's parties are offered from the start; the rest unlock one by one as its runs reach `unlocks` goals.
   * Curses are always on offer, and the weekly challenge offers every boon. */
  boonsAtStart: ['scope', 'blades', 'bayonets', 'medic', 'drill', 'trophy', 'stims', 'wall', 'relay', 'dressing', 'grit', 'veteran', 'holdline',
    // Two stratagems whose pairs are both open from the start, and the elite trophies (only ever won off an elite).
    'ironwall', 'harvest', 'plate', 'quick', 'core', 'seal', 'fang', 'veil'] as string[],
  unlocks: {
    blitz: { goal: 'wins', n: 2 },
    redharvest: { goal: 'wins', n: 4 },
    killzone: { goal: 'beasts', n: 6 },
    crossfire: { goal: 'lore', n: 4 },
    secondwind: { goal: 'runs', n: 5 },
    steelnerve: { goal: 'flawless', n: 2 },
    deadeye: { goal: 'deepest', n: 6 },
    rally: { goal: 'runs', n: 2 },
    salvo: { goal: 'wins', n: 1 },
    hymn: { goal: 'lore', n: 3 },
    respite: { goal: 'runs', n: 4 },
    ward: { goal: 'lords', n: 2 },
    lantern: { goal: 'beasts', n: 8 },
    hide: { goal: 'flawless', n: 1 },
    cells: { goal: 'tier', n: 2 },
    banner: { goal: 'wins', n: 3 },
    scavenge: { goal: 'deepest', n: 7 },
    packs: { goal: 'deep', n: 1 },
    rounds: { goal: 'relics', n: 2 },
    signature: { goal: 'wins', n: 3 },
    bodyguard: { goal: 'runs', n: 2 },
    hunter: { goal: 'lords', n: 2 },
    rotation: { goal: 'runs', n: 4 },
    momentum: { goal: 'flawless', n: 1 },
    pinning: { goal: 'beasts', n: 8 },
    decoy: { goal: 'runs', n: 1 },
    finisher: { goal: 'runs', n: 3 },
    riposte: { goal: 'lords', n: 1 },
  } as Record<string, { goal: SortieGoal; n: number }>,
  /** Ascension, past the top tier: each level adds the next curse in order, and pays `pay` more. */
  ascension: {
    pay: 0.1,
    curses: [
      { id: 'swollen', name: 'Swollen packs', text: 'Every fight but the lord’s is a tenth bigger again.' },
      { id: 'thin', name: 'Thin camps', text: 'Camps mend half as much.' },
      { id: 'dear', name: 'Dear wares', text: 'Shop prices are half again as much.' },
      { id: 'grim', name: 'Grim lord', text: 'The Echo lord has a quarter more wounds.' },
      { id: 'frayed', name: 'Frayed nerves', text: 'The party sets out with 3 stress each.' },
      { id: 'lean', name: 'Lean pickings', text: 'Fights won offer one boon fewer.' },
      { id: 'dark', name: 'Darker roads', text: 'More of the map is hidden.' },
      { id: 'hunted', name: 'Hunted', text: 'Ambushes come twice as often.' },
    ] as { id: SortieCurseId; name: string; text: string }[],
    fights: 1.1, rest: 0.5, prices: 1.5, lord: 1.25, stress: 3, hidden: 0.6, ambush: 2,
  },
};

/** What a boon's unlock counts: runs finished, runs won, wins with no unit wiped out, the deepest step reached, lords
 * slain, kinds of Echo met, Echo lore learned, the hardest tier unlocked, story threads finished, relics brought home. */
export type SortieGoal = 'runs' | 'wins' | 'flawless' | 'deepest' | 'lords' | 'beasts' | 'lore' | 'tier' | 'deep' | 'relics';

export type SortieMarkId = 'proud' | 'fierce' | 'scarred' | 'bleed' | 'fuse' | 'silent';
export type SortieScarId = 'blooded' | 'headhunter' | 'survivor';

export type SortieCurseId = 'swollen' | 'thin' | 'dear' | 'grim' | 'frayed' | 'lean' | 'dark' | 'hunted';

export type SortieAffix = keyof typeof SORTIE.affixes;

export type SortieMode = 'free' | 'shard';
export type SortieLength = 'short' | 'long';

export type SortieBoonId = 'scope' | 'blades' | 'ward' | 'medic' | 'drill' | 'cells' | 'packs' | 'hide' | 'trophy' | 'banner' | 'bayonets' | 'stims'
  | 'wall' | 'relay' | 'dressing' | 'salvo' | 'grit' | 'rally' | 'rounds' | 'scavenge'
  | 'pact' | 'fury' | 'adrenal' | 'hymn' | 'respite' | 'lantern'
  | 'veteran' | 'signature' | 'bodyguard' | 'hunter' | 'holdline' | 'rotation' | 'momentum' | 'pinning' | 'finisher' | 'decoy' | 'riposte'
  | 'killzone' | 'crossfire' | 'redharvest' | 'ironwall' | 'secondwind' | 'steelnerve' | 'blitz' | 'harvest' | 'deadeye'
  | 'plate' | 'quick' | 'core' | 'seal' | 'fang' | 'veil';

export type SortieBoonTier = 'Common' | 'Rare' | 'Legendary';
export const BOON_TIERS: SortieBoonTier[] = ['Common', 'Rare', 'Legendary'];

/**
 * Sortie boons. Each comes at one or more rarities, each stronger than the last, in OPR's own steps: whole-number stats
 * go up by 1 a rarity, to-hit and Defense go re-roll 1s (Common), +1 (Rare), +1 and re-roll 1s (Legendary), and the rest
 * reach further (one unit, a slot, the party). Many change how a unit fights instead: who acts first, who may charge or
 * shoot from where, who the Echoes shoot at, what follows a kill. A party holds a boon once; it can turn up again only at a higher rarity,
 * and taking it then upgrades it. A curse has the one strength.
 */
export const SORTIE_BOONS: Record<SortieBoonId, {
  name: string;
  /** What it does at each rarity it comes at. */
  tiers: Partial<Record<SortieBoonTier, string>>;
  ranged?: boolean;
  melee?: boolean;
  shard?: boolean;
  /** Goes to one unit of the party (picked at random among those it suits), and stays with it for the run. */
  unit?: boolean;
  /** Strong with a cost, and only ever from a shrine. */
  curse?: boolean;
  /** A stratagem: offered once, in the offer after the party holds both of these boons, in place of a card. */
  pair?: [SortieBoonId, SortieBoonId];
  /** An elite trophy: offered in place of a card after beating an elite with this affix. */
  spoil?: SortieAffix;
}> = {
  scope: { name: 'Targeting Scope', ranged: true, tiers: { Common: 'Re-roll 1s to hit when shooting at Far range.', Rare: '+1 to hit when shooting at Far range.', Legendary: '+1 to hit and re-roll 1s when shooting at Far range.' } },
  cells: { name: 'Overcharged Cells', ranged: true, tiers: { Common: "The Back unit's guns reach one step further.", Rare: "The Back and Middle units' guns reach one step further.", Legendary: 'Every ranged weapon reaches one step further.' } },
  rounds: { name: 'Rending Rounds', ranged: true, tiers: { Common: "The Back unit's guns get Rending (a 6 to hit gets AP(4)).", Rare: 'Ranged weapons get Rending (a 6 to hit gets AP(4)).', Legendary: 'Ranged weapons get Rending on a 5 or 6 to hit.' } },
  salvo: { name: 'Opening Salvo', ranged: true, tiers: { Common: 'In the first round of every fight, guns reach one step further.', Rare: 'In the first round of every fight, guns reach every distance from any slot.', Legendary: 'In the first two rounds of every fight, guns reach every distance from any slot.' } },
  relay: { name: 'Vox Relay', tiers: { Common: 'A squad the Middle unit wounds by shooting is marked: everyone gets +1 to hit it, this round and next.', Rare: 'A squad the Middle or Back unit wounds by shooting is marked: everyone gets +1 to hit it, this round and next.', Legendary: 'Any squad your units wound is marked: everyone gets +1 to hit it, this round and next.' } },
  blades: { name: 'Honed Blades', melee: true, tiers: { Common: 'Melee weapons get +1 AP.', Rare: 'Melee weapons get +2 AP.', Legendary: 'Melee weapons get +3 AP.' } },
  bayonets: { name: 'Bayonets', tiers: { Common: 'Every model makes 1 more melee attack.', Rare: 'Every model makes 1 more melee attack, and re-rolls 1s to hit in melee.', Legendary: 'Every model makes 2 more melee attacks.' } },
  packs: { name: 'Jump Packs', melee: true, tiers: { Common: 'Charge reaches Far range.', Rare: 'Charge reaches Far range, and the Middle unit can charge too, swapping places with the Front.', Legendary: 'Charge reaches Far range, the Middle unit can charge too, swapping places with the Front, and a unit gets +1 to hit in the round it charges.' } },
  ward: { name: 'Echo-Ward', tiers: { Common: 'Once a fight, an attack that would wipe out a unit leaves its last model up on 1 wound.', Rare: 'Once a fight, an attack that would wipe out a unit leaves its last model up on 1 wound, behind a shield of 6 wounds.', Legendary: 'Once a fight for each unit, an attack that would wipe it out leaves its last model up on 1 wound, behind a shield of 6 wounds.' } },
  wall: { name: 'Shield Wall', tiers: { Common: 'The Front unit re-rolls saves of 1.', Rare: 'The Front unit gets +1 Defense.', Legendary: 'The Front and Middle units get +1 Defense.' } },
  grit: { name: 'Grit', tiers: { Common: 'Models down to half their wounds or less re-roll saves of 1.', Rare: 'Models down to half their wounds or less get +1 Defense.', Legendary: 'Models down to half their wounds or less get +2 Defense.' } },
  hide: { name: 'Thick Hide', tiers: { Common: 'Every model gets +1 Tough.', Rare: 'Every model gets +2 Tough.', Legendary: 'Every model gets +3 Tough.' } },
  banner: { name: 'Tattered Banner', tiers: { Common: 'Every unit starts each fight with a shield of 1 wound per model standing.', Rare: 'Every unit starts each fight with a shield of 2 wounds per model standing.', Legendary: 'Every unit starts each fight with a shield of 3 wounds per model standing.' } },
  drill: { name: 'Battle Drill', tiers: { Common: 'The Front unit acts before every Echo in the first round of a fight.', Rare: 'The Front unit acts before every Echo in the first three rounds of a fight.', Legendary: 'The Front and Middle units act before every Echo in the first three rounds of a fight.' } },
  stims: { name: 'Combat Stims', tiers: { Common: '+1 to every morale test.', Rare: '+2 to every morale test.', Legendary: 'The party never fails a morale test.' } },
  rally: { name: 'Rally Cry', tiers: { Common: "At the start of every round, the Front unit's shaken models steady.", Rare: 'At the start of every round, shaken models steady.', Legendary: 'At the start of every round, shaken models steady, and a unit that steadies gets +1 to hit that round.' } },
  medic: { name: 'Field Medic', tiers: { Common: 'After each fight, one fallen model gets back up with a little health (or the most hurt mends some).', Rare: 'After each fight, two fallen models get back up with a little health (or the most hurt mend some).', Legendary: 'After each fight, two fallen models get back up, and every model standing mends a sixth of its wounds.' } },
  trophy: { name: 'Echo Trophy', tiers: { Common: 'Every Echo a unit kills mends 1 wound on that unit.', Rare: 'Every Echo a unit kills mends 2 wounds on that unit.', Legendary: 'Every Echo a unit kills mends 3 wounds on that unit.' } },
  dressing: { name: 'Field Dressing', tiers: { Common: "When the line turns, the unit falling back from the Front mends a sixth of each model's wounds.", Rare: "When the line turns, the unit falling back from the Front mends a quarter of each model's wounds.", Legendary: "When the line turns, the unit falling back from the Front mends a third of each model's wounds." } },
  hymn: { name: 'Battle Hymn', tiers: { Common: 'The party takes a quarter less stress.', Rare: 'The party takes half the stress.', Legendary: 'The party takes a quarter of the stress.' } },
  respite: { name: 'Brief Respite', tiers: { Common: 'Every fight won takes 2 more stress off each unit.', Rare: 'Every fight won takes 3 more stress off each unit.', Legendary: 'Every fight won takes 4 more stress off each unit.' } },
  lantern: { name: 'Pathfinder’s Lantern', tiers: { Rare: 'Shows every hidden node on the map, and the party sees a step further ahead.' } },
  scavenge: { name: 'Scavenger', shard: true, tiers: { Common: 'Every fight won adds a quarter to the haul.', Rare: 'Every fight won adds half again to the haul.', Legendary: 'Every fight won doubles the haul.' } },
  veteran: { name: 'Veteran’s Mark', unit: true, tiers: { Common: 're-rolls 1s to hit.', Rare: 'gets +1 to hit.', Legendary: 'gets +1 to hit and re-rolls 1s.' } },
  signature: { name: 'Signature Weapon', unit: true, tiers: { Common: 'its best weapon gets +1 AP.', Rare: 'its best weapon gets +1 AP and +1 attack.', Legendary: 'its best weapon gets +2 AP and +1 attack.' } },
  bodyguard: { name: 'Bodyguard', unit: true, tiers: { Common: 'gets +1 Tough while at the Front.', Rare: 'gets +2 Tough and re-rolls saves of 1 while at the Front.', Legendary: 'gets +2 Tough and +1 Defense while at the Front.' } },
  hunter: { name: 'Lord-Hunter', unit: true, tiers: { Common: '+1 AP against elites and lords.', Rare: '+1 to hit and +1 AP against elites and lords.', Legendary: '+1 to hit and +2 AP against elites and lords.' } },
  holdline: { name: 'Hold the Line', tiers: { Common: 'When an Echo charges the Front unit, the Front unit strikes first.', Rare: 'When an Echo charges the Front unit, the Front unit strikes first, at +1 to hit.', Legendary: 'When an Echo charges the Front unit, the Front unit strikes first at +1 to hit, and re-rolls saves of 1 against the charge.' } },
  rotation: { name: 'Rotation Drill', tiers: { Common: 'The Front unit can stand fast (a free action): the line doesn’t turn next round.', Rare: 'The Front unit can stand fast (a free action): the line doesn’t turn next round, and it gets +1 Defense that round.', Legendary: 'The Front unit can stand fast (a free action): the line doesn’t turn next round, and it gets +1 Defense and +1 to hit that round.' } },
  momentum: { name: 'Momentum', tiers: { Common: 'Once a fight, a unit that finishes off a squad attacks again at will.', Rare: 'Once a round, a unit that finishes off a squad attacks again at will.', Legendary: 'Once a round, a unit that finishes off a squad attacks again at will, at +1 to hit.' } },
  finisher: { name: 'Finish Them', tiers: { Common: '+1 to hit squads at half strength or less.', Rare: '+1 to hit and +1 AP against squads at half strength or less.', Legendary: '+1 to hit and +2 AP against squads at half strength or less.' } },
  decoy: { name: 'Bright Colours', tiers: { Common: 'Echoes that shoot aim at the Front unit whenever they can reach it, and it re-rolls saves of 1 against them.', Rare: 'Echoes that shoot aim at the Front unit whenever they can reach it, and it gets +1 Defense against them.', Legendary: 'Echoes that shoot aim at the Front unit whenever they can reach it, and it gets +1 Defense and re-rolls saves of 1 against them.' } },
  riposte: { name: 'Riposte', melee: true, tiers: { Common: 'Once a fight, the Front unit strikes back at a squad that fights it, with half its attacks.', Rare: 'Once a fight, the Front unit strikes back at a squad that fights it.', Legendary: 'Once a fight, the Front unit strikes back at a squad that fights it, at +1 to hit.' } },
  pinning: { name: 'Pinning Fire', ranged: true, tiers: { Common: 'A shot that wounds on a 6 to hit leaves its target slowed for a round.', Rare: 'Any shot that wounds leaves its target slowed for a round.', Legendary: 'Any shot that wounds leaves its target slowed for two rounds.' } },
  pact: { curse: true, name: 'Void Pact', tiers: { Common: '+1 to hit with everything, but every fight opens with each model losing a sixth of its wounds (never the last).' } },
  fury: { curse: true, name: 'Berserk Rite', melee: true, tiers: { Common: 'Melee weapons get +2 AP, but every unit has -1 Defense.' } },
  adrenal: { curse: true, name: 'Adrenal Surge', tiers: { Common: '+3 initiative for every model, but -1 to every morale test.' } },
  // Stratagems: one rarity, never upgraded.
  killzone: { name: 'Killing Ground', ranged: true, pair: ['scope', 'cells'], tiers: { Legendary: 'Shots at Far range get +1 AP.' } },
  crossfire: { name: 'Crossfire', ranged: true, pair: ['salvo', 'relay'], tiers: { Legendary: 'In the first round of every fight, shots get Rending (a 6 to hit gets AP(4)).' } },
  redharvest: { name: 'Red Harvest', melee: true, pair: ['blades', 'bayonets'], tiers: { Legendary: 'In melee, a 6 to hit deals 1 more wound.' } },
  ironwall: { name: 'Iron Wall', pair: ['wall', 'holdline'], tiers: { Legendary: 'The Front unit gets +1 Defense against melee.' } },
  secondwind: { name: 'Second Wind', pair: ['medic', 'dressing'], tiers: { Legendary: 'After each fight won, every model standing mends a sixth of its wounds.' } },
  steelnerve: { name: 'Nerves of Steel', pair: ['stims', 'rally'], tiers: { Legendary: 'Once a fight, the first party unit to fail a morale test passes it instead.' } },
  blitz: { name: 'Blitz', pair: ['drill', 'momentum'], tiers: { Legendary: 'The whole party acts before the Echoes in the first round of every fight.' } },
  harvest: { name: 'Grim Harvest', pair: ['trophy', 'grit'], tiers: { Legendary: 'Every Echo a unit kills mends 1 more wound on it, or 2 more if the unit is at half strength or less.' } },
  deadeye: { name: 'Deadeye', pair: ['veteran', 'signature'], tiers: { Legendary: 'The units with Veteran’s Mark and Signature Weapon get Rending (a 6 to hit gets AP(4)).' } },
  // Elite trophies: one rarity, won off an elite of their affix.
  plate: { name: 'Armoured Plate', spoil: 'armoured', tiers: { Rare: 'The Back unit gets +1 Defense.' } },
  quick: { name: 'Quicksilver Gland', spoil: 'swift', tiers: { Rare: '+1 initiative for every model.' } },
  core: { name: 'Mending Core', spoil: 'regenerating', tiers: { Rare: 'At the start of every round, each party unit in the line mends 3 wounds.' } },
  seal: { name: 'Vengeance Seal', spoil: 'vengeful', tiers: { Rare: 'When an Echo fells a party model, that Echo squad takes 3 wounds back.' } },
  fang: { name: 'Frenzied Fang', spoil: 'frenzied', tiers: { Rare: 'A unit at half strength or less makes a quarter more attacks.' } },
  veil: { name: 'Shroud Veil', spoil: 'shrouded', tiers: { Rare: 'Echoes get -1 to hit the Back unit when they shoot.' } },
};

/** Rerolls of a boon offer, unlocked by a goal: each run gets `n`. A reroll redraws every card but a stratagem or trophy. */
export const SORTIE_REROLLS = { n: 2, goal: 'runs' as SortieGoal, need: 3 };

/** A party unit picks a speciality after this many fights won with it still standing. */
export const SORTIE_SPEC_AT = 2;

/**
 * Specialisations: two per archetype (the Warpath roles), picked once a run per unit. `auto` marks the one the
 * auto-player takes. Per speciality, the rule lives in sortie.ts under its id.
 */
export const SORTIE_SPECS: Record<string, { role: string; name: string; text: string; auto?: boolean }> = {
  firingLine: { role: 'gunline', name: 'Firing Line', text: '+1 to hit when shooting from the Middle or Back.', auto: true },
  suppressing: { role: 'gunline', name: 'Suppressing Fire', text: 'Any shot that wounds leaves its target slowed for a round.' },
  creeping: { role: 'artillery', name: 'Creeping Barrage', text: 'Blast weapons hit 1 more model.' },
  heavyShells: { role: 'artillery', name: 'Heavy Shells', text: 'Ranged weapons get +1 AP.', auto: true },
  overwatch: { role: 'fortress', name: 'Overwatch', text: 'Guns reach one step further.', auto: true },
  strongpoint: { role: 'fortress', name: 'Strongpoint', text: 'Starts every fight with a shield of a fifth of its wounds, for two rounds.' },
  gunship: { role: 'flyer', name: 'Gunship', text: 'A quarter more shooting attacks.', auto: true },
  bombRun: { role: 'flyer', name: 'Bomb Run', text: '+1 to hit and +1 AP in the first round of every fight.' },
  onslaught: { role: 'charger', name: 'Onslaught', text: '+1 to hit in the round it charges.', auto: true },
  trample: { role: 'charger', name: 'Trample', text: 'Melee weapons get +1 AP.' },
  reaper: { role: 'phantom', name: 'Reaper', text: 'Its attacks get Rending (a 6 to hit gets AP(4)).', auto: true },
  wraith: { role: 'phantom', name: 'Wraith', text: 'Echoes get -1 to hit it.' },
  deepStrike: { role: 'ambusher', name: 'Deep Strike', text: '+2 initiative for every model.' },
  alphaStrike: { role: 'ambusher', name: 'Alpha Strike', text: 'Half again as many attacks in the first round of every fight.', auto: true },
  adept: { role: 'mystic', name: 'Adept', text: 'Its abilities are ready a round sooner.', auto: true },
  massSpell: { role: 'mystic', name: 'Mass Spell', text: 'Its heals, shields and barrages are half again as strong.' },
  fieldSurgeon: { role: 'support', name: 'Field Surgeon', text: 'After each fight won, one fallen model in the party gets back up.', auto: true },
  warBanner: { role: 'support', name: 'War Banner', text: 'While it stands, every party unit gets +1 to morale tests.' },
  marksman: { role: 'hunter', name: 'Marksman', text: '+1 AP against elites and lords.', auto: true },
  spotter: { role: 'hunter', name: 'Spotter', text: 'A squad it wounds is marked (+1 to hit for everyone) for the rest of the round.' },
  outrider: { role: 'skirmisher', name: 'Outrider', text: '+1 initiative, and no -1 to hit shooting fresh from melee.' },
  harrier: { role: 'skirmisher', name: 'Harrier', text: 'Re-rolls 1s to hit when shooting.', auto: true },
  shieldWall: { role: 'bulwark', name: 'Shield Wall', text: '+1 Defense while at the Front.', auto: true },
  retribution: { role: 'bulwark', name: 'Retribution', text: 'An Echo squad that wounds it in melee takes 3 wounds back.' },
  bloodbath: { role: 'reaver', name: 'Bloodbath', text: 'Every Echo it kills mends 2 wounds on it.', auto: true },
  frenzy: { role: 'reaver', name: 'Frenzy', text: 'A quarter more melee attacks.' },
};

/** What a boon does at a rarity (its lowest, if it doesn't come at that one); a unit boon's text names the unit. */
export function boonText(id: SortieBoonId, tier?: SortieBoonTier, unit?: string): string {
  const b = SORTIE_BOONS[id];
  if (!b) return '';
  const t = (tier && b.tiers[tier]) || Object.values(b.tiers)[0] || '';
  return b.unit ? `${unit ?? 'One unit'}: ${t}` : t;
}

/** What a shrine choice does. A chance rolls once; `fail` happens instead when it misses. */
export interface SortieOutcome {
  text: string;
  boon?: boolean;
  /** Share of each model's wounds mended (1 = all), and fallen models brought back. */
  heal?: number;
  revive?: number;
  /** Wounds dealt, spread over the models (times the run's health multiplier). */
  hurt?: number;
  tough?: number;
  /** Haul, on a Shard run. */
  supply?: number;
  rp?: number;
  fight?: boolean;
  /** A cursed boon: strong, with a cost. */
  curse?: boolean;
  /** A rare boon instead of any. */
  rare?: boolean;
  /** Marks a step of a story thread done, so the next step can turn up. */
  flag?: string;
  /** The Echo lord starts the last fight short this share of its wounds (they add up, to at most `maxWeaken`). */
  weaken?: number;
}

export interface SortieChoice {
  label: string;
  /** Only for units with one of these rules, or 'ranged' / 'melee' for a weapon of that kind, or 'squad' / 'solo'. */
  needs?: string[];
  chance?: number;
  win: SortieOutcome;
  fail?: SortieOutcome;
}

export interface SortieEvent {
  id: string;
  name: string;
  text: string;
  choices: SortieChoice[];
  /** A story step: only turns up once a choice has set this flag. */
  after?: string;
}

export const SORTIE_EVENTS: SortieEvent[] = [
  {
    id: 'cache', name: 'Abandoned supply cache', text: 'Crates lie half-buried in ash, their seals cracked. Something has been at them, and may still be near.',
    choices: [
      { label: 'Take what lies on top', win: { text: 'A few sound crates.', supply: 5 } },
      { label: 'Dig through it all', chance: 0.5, win: { text: 'Deep in the pile: something worth carrying.', boon: true, supply: 5 }, fail: { text: 'Echoes boil out of the crates!', fight: true } },
      { label: 'Scout the area first', needs: ['Scout', 'Stealth', 'Ambush'], win: { text: 'You find the nest before it finds you, and the crates are yours.', boon: true, supply: 5 } },
    ],
  },
  {
    id: 'shrine', name: 'Void shrine', text: 'A spire of black glass hums at a pitch you feel in your teeth. Touching it would change you.',
    choices: [
      { label: 'Lay hands on it', win: { text: 'Strength floods in, and it burns going in.', tough: 1, hurt: 2 } },
      { label: 'Break it', needs: ['melee'], chance: 0.6, win: { text: 'It shatters, and the shards are worth something.', rp: 1 }, fail: { text: 'It bursts and cuts deep.', hurt: 3 } },
      { label: 'Leave it be', win: { text: 'You walk on, the hum fading behind you.' } },
    ],
  },
  {
    id: 'patrol', name: 'Echo patrol', text: 'A pack of Echoes drifts past, not yet aware of you.',
    choices: [
      { label: 'Strike first', win: { text: 'You fall on them.', fight: true } },
      { label: 'Let them pass', chance: 0.7, win: { text: 'They drift on.' }, fail: { text: 'One turns. They come for you.', fight: true } },
      { label: 'Slip past unseen', needs: ['Stealth', 'Scout', 'Strider', 'Flying'], win: { text: 'They never knew you were there, and you saw how they move.', boon: true } },
    ],
  },
  {
    id: 'battlefield', name: 'Old battlefield', text: 'Wrecks and bones from a fight nobody won. Some of the gear is still good.',
    choices: [
      { label: 'Scavenge the wrecks', win: { text: 'Salvage worth hauling home.', supply: 10 } },
      { label: 'Search for a weapon', chance: 0.5, win: { text: 'A fine piece, still working.', boon: true }, fail: { text: 'A booby trap.', hurt: 2 } },
      { label: 'Bury the fallen', needs: ['Hero'], win: { text: 'The rite steadies everyone.', heal: 1 } },
    ],
  },
  {
    id: 'rift', name: 'Rift in the ground', text: 'A crack in the world blocks the way, breathing cold. Going around would cost time.',
    choices: [
      { label: 'Fly over', needs: ['Flying'], win: { text: 'Easy, and you spot a safe place to rest.', heal: 0.5 } },
      { label: 'Climb across', needs: ['Strider', 'Scout'], win: { text: 'Sure-footed, you cross without a scratch, and find something on the far side.', boon: true } },
      { label: 'Jump it', chance: 0.5, win: { text: 'You make it, and something glints at the edge.', rp: 1 }, fail: { text: 'Some of you do not land well.', hurt: 3 } },
      { label: 'Go the long way', win: { text: 'Hours lost, but you rest on the way.', heal: 0.25 } },
    ],
  },
  {
    id: 'altar', name: 'Whispering altar', text: 'Something under the stone offers power, in a voice that sounds like your own. It will want something back.',
    choices: [
      { label: 'Take the bargain', win: { text: 'It is done, and you feel it settle in.', curse: true } },
      { label: 'Smash it', needs: ['melee'], chance: 0.5, win: { text: 'The voice cuts off. In the rubble, something useful.', boon: true }, fail: { text: 'It screams, and the stone bites back.', hurt: 3 } },
      { label: 'Walk away', win: { text: 'The whispering follows you a while, then stops.' } },
    ],
  },
  {
    id: 'survivor', name: 'A survivor', text: 'A lone soldier from a lost patrol stumbles out of the ruins, half-mad, clutching a field kit.',
    choices: [
      { label: 'Hear them out', win: { text: 'They teach you a hard-won trick and leave in the night.', boon: true } },
      { label: 'Take the kit', win: { text: 'Bandages and stims.', heal: 0.5, revive: 1 } },
      { label: 'Let them join', needs: ['squad'], chance: 0.5, win: { text: 'They fall in beside you. Two fallen get back up.', revive: 2 }, fail: { text: 'An Echo was wearing them.', fight: true } },
    ],
  },
];
