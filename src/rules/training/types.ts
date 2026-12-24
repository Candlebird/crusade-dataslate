import type { Category, RelicTier } from '../data';
import type { Gun } from '../autoBattle';
import type { AuraStat, Effect } from '../abilities';
import type { DrillPerk, ShardType } from '../downtimeData';
import type { Tile } from './map';
import type { RunFinale, RunNexus } from './nexusTypes';
import type { Enemy, RunBeast, RunNemesis, SpawnPlan } from './enemyTypes';
import type { ForceTale, TrainingRecord } from '../../model/types';

export type { LordState, LordTrick, NexusAffixId, RunFinale, RunLord, RunNexus } from './nexusTypes';
export type { Dot, Enemy, NemesisState, RunBeast, RunNemesis, SpawnPlan } from './enemyTypes';

// Every shape a Training run holds. A run is plain data all the way down (no classes, functions or Maps), so it saves
// as JSON and loads back as it was; map caches (map.ts mapFor) rebuild from the pieces.

export type { Tile };

/** Shard grade: 1 Cracked … 5 Pristine, and 6 Perfect (never drawn: fused from two alike Pristines, emplacements.ts).
 *  A grade's value is 2^(grade-1). */
export type Grade = 1 | 2 | 3 | 4 | 5 | 6;

export type Phase = 'build' | 'wave' | 'over';

/** A weapon as a tower fires it, with its volley clock. */
export interface TowerGun extends Gun {
  /** Seconds until it can start another volley. */
  cd: number;
  /** Shots of the current volley still to come, one every `gap` seconds; `next` counts down to the next. */
  pending: number;
  gap: number;
  next: number;
  /** A relic weapon's gun: its shots draw in gold. */
  relic?: boolean;
  /** A Shard's (or a default tower slot's) gun: the Shard type whose rule its hits carry (daze, slow). */
  shard?: ShardType;
  /** Times the damage against flyers (anti-air: SHARD_TYPES `air`; 1 if unset). */
  air?: number;
  /** It aims only at flyers ('air': Firepower) or only at walkers ('land': Blast); SHARD_TYPES `only`. */
  only?: 'air' | 'land';
}

/** One effect of one ability on a crafted unit, with its own timer. */
export interface TowerSkill {
  /** The rule, trait, relic or card it comes from. */
  source: string;
  effect: Effect;
  /** A weapon's rule: only that weapon's hits carry it. */
  gun?: string;
  /** Seconds until a timed effect can go again; for a field, until it next pulses. */
  cd: number;
}

/** What every piece has: an id unique in the run, and its top-left cell (pieces are 2×2). */
export interface PieceBase extends Tile {
  id: number;
}

/** What shoots: kept Shards and crafted units. */
export interface Armed {
  quality: number;
  guns: TowerGun[];
  /** To-hit modifiers, shooting and melee (habits, cards). */
  hitShoot: number;
  hitMelee: number;
  /** Damage multiplier (cards). */
  atkBonus: number;
  /** What allies' auras give it right now (recomputed every step): to hit, (unused) save, share faster, cells of reach. */
  boost: Record<AuraStat, number>;
  /** A shield-skill boost on it: extra damage share and seconds left. */
  dmgBoost: { mul: number; left: number };
  /** A banner relic's rally on it (relics.ts): a share faster and seconds left. */
  rush?: { mul: number; left: number };
  /** The Crossfire card: a share more damage to an enemy being held. */
  crossfire?: number;
  /** The Kill chain card: a share faster per stack, the stacks (one a kill, TRAINING.cards.chain.max at most) and
   *  seconds left before they drop. */
  chain?: { per: number; stacks: number; left: number };
  kills: number;
  dealt: number;
  /** Damage dealt in the current (or last) wave, for the damage meter; reset when a wave starts. */
  waveDealt?: number;
}

export interface ShardPiece extends PieceBase, Armed {
  kind: 'shard';
  type: ShardType;
  grade: Grade;
  /** Placed from the current draft and not yet kept: it turns to rubble unless kept (or used in a craft). */
  draft: boolean;
}

/** A default tower (emplacements.ts): a generic emplacement from Shards of exact grades. No XP, levels, traits or relics. */
export interface DefaultTower extends PieceBase, Armed {
  kind: 'default';
  /** Its TRAINING.defaults recipe. */
  key: string;
  name: string;
  /** The Shards it was built from, by type and grade (their rules: auras, bleeds). */
  slots: [ShardType, Grade][];
  /** Upgraded (once a defence; emplacements.upgradeDefault): TRAINING.defaults.upgrade more damage and reach. */
  upgraded?: boolean;
}

export interface RubblePiece extends PieceBase {
  kind: 'rubble';
}

/** A crafted unit: a real tower from its datasheet. Fixed where it was crafted, bar a Scout or Ambush move (moves.ts). */
export interface UnitTower extends PieceBase, Armed {
  kind: 'unit';
  unitId: string;
  name: string;
  category: Category;
  points: number;
  /** The points Training prices it by when they differ (Immobile: economy.trainPoints); level costs go by it. */
  price?: number;
  /** Its campaign level (from XP), for show. */
  rank: number;
  /** Datasheet Tough (at least 1), plus level-ups: how long it holds. */
  tough: number;
  size: number;
  impact: number;
  skills: TowerSkill[];
  /** The Pack tactics card: a share more damage per other crafted unit near it. */
  pack?: number;
  /** The Ace card: a share more damage per TRAINING.cards.ace.per kills this run (at most ace.max times). */
  ace?: number;
  /** Its class (the shared filing, or a hybrid's pick at its craft) and the specialisation it picked, for good. */
  role?: import('../warpath/types').SquadRole;
  spec?: string;
  /** Its rule extras (archetype/extras.ts) and its kit's clocks (kits.ts). */
  extras?: import('../archetype/extras').Extras;
  kit?: import('./kits').KitState;
  /** Level-ups bought this run, and the most it may have (by its points). */
  up: number;
  cap: number;
  /** The enemy it is holding (id), and seconds of the hold left. */
  holding?: number;
  holdLeft: number;
  /** Seconds of frenzy left, and how many times as fast it attacks meanwhile. */
  frenzy: number;
  frenzyMul: number;
  /** Its Mass (TRAINING.mass): datasheet Tough above mass.from, set at its craft; unset when 0. */
  mass?: number;
  /** run.cleared when it was crafted: it earns XP as waves cleared since reach xpEvery, 2 × xpEvery, … */
  craftedAt: number;
  /** XP earned this run (never above TRAINING.xpCap). */
  xp: number;
  /** Sortie habits: initiative as attack speed, Jumpy and Short-sighted. */
  init: number;
  jumpy: boolean;
  myopic: boolean;
  /** Its crusade record's share on every hold (veterans.ts gritOf; 1 if unset). */
  grit?: number;
  /** An armour relic's brace: the next hold lasts this many times as long (0 or unset: none). */
  brace?: number;
  /** Its relics, each going off by itself on its own clock during waves (relics.ts). */
  relics?: RelicSocket[];
  /** Its Sortie quirks as crafted (habits.ts). */
  quirks?: string[];
  /** To hit on its shots at an Echo in dangerous terrain (region quirks; 0 if unset). */
  terrainHit?: number;
  /** Datasheet Scout / Ambush: once a build phase it may move to any open spot / swap places with another piece (moves.ts). */
  scout?: boolean;
  ambush?: boolean;
  /** What it did this run, for the quirk it may pick up (tally.ts): damage by shots and blows, and holds. */
  tally?: Tally;
}

export interface Tally {
  shot: number;
  melee: number;
  holds: number;
}

/** What a relic does when it goes off (relics.ts). */
export type RelicAct = 'shot' | 'pulse' | 'brace' | 'mark' | 'rally' | 'barrage' | 'shield' | 'frenzy' | 'field' | 'bleed' | 'status' | 'sunder';

/** A relic on a crafted unit: what it does, every how many seconds, and its clock. */
export interface RelicSocket {
  name: string;
  tier: RelicTier;
  act: RelicAct;
  /** Seconds between goes, and until the next. */
  every: number;
  cd: number;
  /** The mapped effect it uses, if any. */
  effect?: Effect;
  /** A weapon relic's gun (its name). */
  gun?: string;
}

export type Piece = ShardPiece | RubblePiece | UnitTower | DefaultTower;
export type Tower = ShardPiece | UnitTower | DefaultTower;

/** A Shard drawn but not yet placed. */
export interface DrawnShard {
  type: ShardType;
  grade: Grade;
}

/**
 * The build phase's draft. 'place': Shards in `hand` still to set down. 'keep': all placed, one to keep (or a craft).
 * 'done': kept; the wave can start.
 */
export interface DraftState {
  step: 'place' | 'keep' | 'done';
  hand: DrawnShard[];
  /** Ids of the pieces placed from this draft (ShardPiece with draft: true). */
  placed: number[];
}

/** A way to keep a draft piece: plain, or as a merge of `with` (alike draft pieces) into one `grade` up. */
export interface KeepOption {
  pieceId: number;
  /** The grade it ends at. */
  grade: Grade;
  /** The other draft pieces the merge uses up (empty for a plain keep). */
  with: number[];
  /** Kept a grade lower than drawn (to fit a recipe or default that wants that grade); never with a merge. */
  down?: boolean;
}

/** One Shard a recipe needs: its type, at exactly this grade. */
export interface RecipeSlot {
  type: ShardType;
  grade: Grade;
}

/** A unit's recipe: the Shards that craft it. Deterministic from the force. */
export interface Recipe {
  unitId: string;
  name: string;
  points: number;
  slots: RecipeSlot[];
}

/** A quirk a unit picks up from the run, applied when it is banked. */
export interface QuirkGain {
  unitId: string;
  name: string;
  quirk: string;
  good: boolean;
}

/** A shot, blow or effect, drawn for a moment. */
export interface Fx {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Seconds left on screen. */
  t: number;
  color: string;
  melee?: boolean;
  miss?: boolean;
  /** heal: a line (bleed-field / boost link); bolt: a barrage shot; pulse: a ring of `r` cells; hold: a grab line. */
  kind?: 'heal' | 'bolt' | 'pulse' | 'hold' | 'lob';
  r?: number;
}

/** A card as drawn: which card (cards.ts CARDS), its rarity (its strength), and the tower it would go to: a crafted
 *  unit, or a default emplacement by its piece id. */
export interface CardDraw {
  id: string;
  rarity: RelicTier;
  unitId?: string;
  pieceId?: number;
}

/** Run-wide modifiers cards give. */
/** A Training difficulty past Normal. */
export type RunMode = 'hard' | 'insane';

export interface RunMods {
  /** Kills pay this many times their credits. */
  bounty: number;
  /** Holds last this many times as long; re-grab waits this many seconds more. */
  holdMul: number;
  regrabAdd: number;
}

/** A title a crafted unit earned this run (records.ts). */
export interface TitleGain {
  unitId: string;
  name: string;
  title: string;
}

/** What a run hands the force's records (records.ts runHonours): each crafted unit's Training record after it, the
 *  titles earned, the tales told (at most TRAINING.records.tales), and whether it was the force's new best. */
export interface RunHonours {
  records: Record<string, TrainingRecord>;
  titles: TitleGain[];
  tales: Omit<ForceTale, 'id' | 'date' | 'round'>[];
  best: boolean;
}

/** What the force's Drill Honours open for a run (drill.ts drillOf): the luck cap, the boss cards that can be drawn,
 *  and perk levels. A run without one (bots, the Weekly Siege) has everything open and no perks. */
export interface RunDrill {
  luck: number;
  cards: string[];
  perks: Partial<Record<DrillPerk, number>>;
}

export interface TrainingRun {
  /** Save format version (save.ts SAVE_VERSION). */
  v: 10;
  forceId: string;
  seed: number;
  /** mulberry32 state: the same seed and the same moves play out the same. */
  rng: number;
  phase: Phase;
  /** Waves started, and waves cleared. */
  wave: number;
  cleared: number;
  /** Seconds into the current wave. */
  t: number;
  /** The force's total points when the run began: waves scale with it. */
  power: number;
  baseHp: number;
  credits: number;
  /** Luck level 0..10: the draft's grade odds. */
  luck: number;
  /** Base mends bought this run (each dearer). */
  mends: number;
  /** A recipe pinned for the next draft (pin.ts), by unit id; the draft uses it up. */
  pin?: string;
  /** The recipe the player is after (goal.ts): "unit:<id>" or "def:<key>". For show only. */
  goal?: string;
  /** Enemies that reached the base this wave. */
  leaked: number;
  /** Base HP lost this wave (TRAINING.leak.waveCap). */
  waveLost?: number;
  nextId: number;
  pieces: Piece[];
  draft: DraftState;
  recipes: Recipe[];
  /** Units crafted this run (each only once). */
  crafted: string[];
  /** Units (piece ids) that made their Scout or Ambush move this build phase (moves.ts); cleared when a wave starts. */
  moved?: number[];
  /** run.wave at the run's last tower swap (moves.ts towerSwap: one for the whole run, again TRAINING.swap.every waves on). */
  lastSwap?: number;
  enemies: Enemy[];
  queue: SpawnPlan[];
  /** Patches of dangerous terrain, each by its top-left cell (TRAINING.terrain.size square). */
  cover: Tile[];
  /** Cards on offer (after a boss kill), to pick one before the next wave; and those picked, oldest first. */
  offer?: CardDraw[];
  cards: CardDraw[];
  mods: RunMods;
  /** XP already handed to the app to bank, by unit id (run.ts takeXp). */
  banked: Record<string, number>;
  fx: Fx[];
  log: string[];
  /** The Sortie layer (F2): the nemesis waiting at its wave; Echoes met and slain for the bestiary; the units each boss
   *  walked past in reach and those that hit it (by enemy id); and the quirks the run gives, rolled once at its end. */
  nemesis?: RunNemesis;
  beasts?: Record<string, RunBeast>;
  watch?: Record<string, { passed: string[]; hit: string[] }>;
  gains?: QuirkGain[];
  /** The Sortie layer has been banked into the force (shared.ts bankShared). */
  shared?: boolean;
  /** The Nexus (F3, nexus.ts): the campaign's threat, affixes, event and real lords; none outside a campaign. */
  nexus?: RunNexus;
  /** Waves cleared in a row from the first with nothing getting through (run.ts), for the Gatekeeper title. */
  clean?: number;
  /** Records, titles and tales the run handed the force (F4, records.ts bankHonours), once. */
  honours?: RunHonours;
  /** Drill Honours (F5, drill.ts): what this run may use; none = everything, no perks. */
  drill?: RunDrill;
  /** The Weekly Siege it is (an ISO week, siege.ts): its rules, checks, boards and waves (the week's seed's; its cover and drafts are the run's own seed's). */
  siege?: string;
  /** A damage-check siege (siege.ts hasChecks): the damage dealt to the colossus at each check wave met, in order
   *  (the last is the one under way during its wave). */
  checks?: number[];
  /** Who dealt each damage check's damage, check by check as run.checks (tally.ts tallyHarm): a crafted unit by its
   *  unit id, CHECK_SHARDS for Shards and defences, CHECK_OTHER for damage with no piece behind it (a card, a burn). */
  checkBy?: Record<string, number>[];
  /** Hard or Insane (modes.ts); none = Normal. */
  mode?: RunMode;
  /** The mode's wave-wounds multiplier at full ramp, fixed when the run starts (modes.ts modeHpAt). */
  modeHp?: number;
  /** Test-only: a flat multiplier on every wave's wounds (the balance bot's stand-in for a stronger force). */
  hpFlat?: number;
  /** Trophies won (trophies.ts ids), oldest first; the trophy the next card offer holds (a boss with a trick just
   *  fell). An old save may still carry `stratagems` (the card pairs, cut 2026-11-11): ignored. */
  trophies?: string[];
  trophyDue?: CardDraw;
  /** Card offers re-drawn this run (cards.ts rerollCards). */
  rerolls?: number;
  /** The Drill Honours this run earned, banked into the force once (drillBank.ts bankDrill). */
  drilled?: { earned: number[] };
  /** The Auto (debug) button played some of it (TRAINING.debugAuto): the run banks nothing (useBank). Set by the UI. */
  auto?: boolean;
  /** The Final wave and its Victory (finale.ts); none on a run older than v9 (taken as Final finale.from). */
  finale?: RunFinale;
  /** One note a wave played, oldest first (run.ts): what came, what got through, the base HP it cost. For the GM's
   *  review of finished runs (rules/runLog.ts); an older save has none. */
  history?: WaveNote[];
  /** How the last wave went, in words, for the player (waveReport.ts); written by the game screen, read by no rule. */
  report?: import('./waveReport').WaveReport;
}

/** A wave played, for the run's history (run.ts startWave opens it, the wave's end fills it in). */
export interface WaveNote {
  w: number;
  /** Enemies in the wave, its main kind's name, a flying wave, a boss wave. */
  n: number;
  kind?: string;
  fly?: boolean;
  boss?: boolean;
  /** Base HP going in. */
  hpIn: number;
  /** Filled in at the wave's end: enemies through, base HP lost, credits after the pay, crafted units and defences
   *  standing, damage dealt by units and by everything else (Shards, defences) this wave. */
  leaked?: number;
  lost?: number;
  credits?: number;
  units?: number;
  uDealt?: number;
  dDealt?: number;
  /** The run ended during it. */
  fell?: boolean;
}

/** What a saved run looks like on disk (save.ts). */
export interface SavedRun {
  v: 10;
  savedAt: string;
  run: TrainingRun;
}
