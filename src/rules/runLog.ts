import type { Force, SortieRecap } from '../model/types';
import { CARDS } from './training/cards';
import { modeName } from './training/modes';
import { checkDmg, checkWaves, hasChecks, siegeDmg } from './training/siege';
import { CHECK_OTHER, CHECK_SHARDS } from './training/tally';
import { specById } from './training/specs';
import { TROPHIES } from './training/trophies';
import type { TrainingRun, WaveNote } from './training/types';
import type { SortieRun } from './sortie';
import type { WarpathRun } from './warpath/types';

// A finished game, written once to the cloud (runlogs/<id>) so the GM can look back at how each player's runs went:
// what they built, where it went wrong, how it compares with the other forces and with the bot playing the same force.
// Plain data; the app never reads one back into its own state. A sandbox run (the GM's admin copy) writes none.

export type RunLogMode = 'training' | 'siege' | 'sortie' | 'warpath';

export interface RunLogUnit {
  name: string;
  points?: number;
  /** Damage dealt and kills this run. */
  dealt?: number;
  kills?: number;
  /** Training: the wave it was crafted after (waves cleared then), its level-ups and specialisation. */
  at?: number;
  up?: number;
  spec?: string;
  /** Anything else worth a word (Sortie: wounds taken; Warpath: level). */
  note?: string;
}

/** A Weekly Siege damage check met: its wave, the damage dealt to the colossus, and who dealt it (most first). */
export interface RunLogCheck {
  wave: number;
  dmg: number;
  by: { name: string; dealt: number }[];
}

/** A piece of a Training run's last maze: u unit, d defence, s Shard, r rubble, by its top-left cell. */
export interface RunLogPiece { k: 'u' | 'd' | 's' | 'r'; x: number; y: number; n?: string }

export interface RunLog {
  v: 1;
  id: string;
  /** The signed-in player who played it, and their force. */
  owner: string;
  forceId: string;
  forceName: string;
  army: string;
  /** The force's points when the run began. */
  points: number;
  mode: RunLogMode;
  /** Normal, Hard or Insane; a Sortie's free or Shard run and its length; a Warpath's mode. */
  variant: string;
  /** When it ended (ISO). */
  at: string;
  /** The headline number and what it counts (waves, nodes, minutes). */
  score: number;
  unit: string;
  /** A one-line outcome. */
  result: string;
  won?: boolean;
  /** The bot played some of it (Auto): it banked nothing. */
  auto?: boolean;
  /** Played in the sandbox (a player's Playtest, or the GM's): a balance check on a copy, kept out of the force's own
   *  numbers. `owner` is who played it; the force may be someone else's. */
  playtest?: boolean;
  units: RunLogUnit[];
  waves?: WaveNote[];
  cards?: string[];
  trophies?: string[];
  maze?: RunLogPiece[];
  /** Training: credits left unspent and the Luck level at the end, mends bought. */
  credits?: number;
  luck?: number;
  mends?: number;
  /** Siege damage to the colossus (with damage checks, the total over the checks met). */
  dmg?: number;
  /** A damage-check siege: each check it met, in order. */
  checks?: RunLogCheck[];
  log: string[];
}

/** Lines of log a run log keeps (the newest). */
export const RUN_LOG_LINES = 400;
/** Most bytes a run log's JSON may take (a Firestore document holds 1 MiB). */
export const RUN_LOG_MAX_BYTES = 250_000;

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The log trimmed until it fits (older lines go first). */
export function fitLog(l: RunLog): RunLog {
  const out = { ...l, log: l.log.slice(-RUN_LOG_LINES) };
  while (out.log.length && bytes(JSON.stringify(out)) > RUN_LOG_MAX_BYTES) out.log = out.log.slice(Math.ceil(out.log.length / 4));
  if (bytes(JSON.stringify(out)) > RUN_LOG_MAX_BYTES) delete out.maze;
  return out;
}

const pts = (f: Force) => f.units.filter((u) => u.status === 'active').reduce((n, u) => n + (u.points ?? 0), 0);

interface Base { id: string; owner: string; at: string }

const head = (f: Force, b: Base) => ({ v: 1 as const, id: b.id, owner: b.owner, forceId: f.id, forceName: f.name, army: f.faction, at: b.at });

/** Who dealt each of a siege's damage checks, by name: crafted units by their piece's (else the force's) name,
 *  Shards and defences together, other damage last. Each check's names add up to its damage, rounded. */
export function runChecks(run: TrainingRun, f?: Force): RunLogCheck[] {
  if (!hasChecks(run.siege) || !run.checks?.length) return [];
  const waves = checkWaves(run.siege);
  const nameOf = (k: string) => {
    if (k === CHECK_SHARDS) return 'Shards and defences';
    if (k === CHECK_OTHER) return 'Other (cards, burns)';
    const p = run.pieces.find((x) => x.kind === 'unit' && x.unitId === k);
    return (p && p.kind === 'unit' ? p.name : f?.units.find((u) => u.id === k)?.name) || 'A unit';
  };
  return checkDmg(run).map((dmg, i) => {
    const row = run.checkBy?.[i] ?? {};
    const by = Object.entries(row).filter(([, n]) => n > 0).map(([k, n]) => ({ name: nameOf(k), dealt: Math.round(n), other: k === CHECK_OTHER }))
      .sort((a, c) => Number(a.other) - Number(c.other) || c.dealt - a.dealt).map(({ name, dealt }) => ({ name, dealt }));
    return { wave: waves[i], dmg, by };
  });
}

/** A finished Training run (or Weekly Siege). */
export function trainingLog(run: TrainingRun, f: Force, b: Base): RunLog {
  const units: RunLogUnit[] = [];
  const maze: RunLogPiece[] = [];
  for (const p of run.pieces) {
    if (p.kind === 'unit') {
      units.push({
        name: p.name, points: p.points, dealt: Math.round(p.dealt), kills: p.kills, at: p.craftedAt, up: p.up,
        ...(p.spec ? { spec: specById(p.spec)?.name ?? p.spec } : {}),
      });
      maze.push({ k: 'u', x: p.x, y: p.y, n: p.name });
    } else if (p.kind === 'default') maze.push({ k: 'd', x: p.x, y: p.y, n: p.name });
    else if (p.kind === 'shard') maze.push({ k: 's', x: p.x, y: p.y, n: `${p.type} ${p.grade}` });
    else maze.push({ k: 'r', x: p.x, y: p.y });
  }
  const def = run.pieces.reduce((n, p) => n + (p.kind === 'default' || p.kind === 'shard' ? p.dealt : 0), 0);
  if (def > 0) units.push({ name: 'Shards and defences', dealt: Math.round(def), kills: run.pieces.reduce((n, p) => n + (p.kind === 'default' || p.kind === 'shard' ? p.kills : 0), 0) });
  units.sort((a, c) => (c.dealt ?? 0) - (a.dealt ?? 0));
  const dmg = run.siege ? siegeDmg(run) : undefined;
  const checks = runChecks(run, f);
  // The end's own line (quirks rolled at the end may come after it), else the last.
  const last = [...run.log].reverse().find((x) => x.includes('Waves cleared:')) ?? run.log[run.log.length - 1] ?? '';
  return fitLog({
    ...head(f, b), points: run.power, mode: run.siege ? 'siege' : 'training', variant: `${modeName(run.mode)}${run.siege ? ` · ${run.siege}` : ''}`,
    score: run.cleared, unit: 'waves', result: last, won: !!run.finale && (run.finale.victory === 'banked' || run.finale.victory === 'endless'),
    ...(run.auto ? { auto: true } : {}),
    units, waves: run.history ?? [], maze,
    cards: run.cards.map((c) => `${CARDS.find((x) => x.id === c.id)?.name ?? c.id} (${c.rarity})`),
    trophies: (run.trophies ?? []).map((t) => TROPHIES.find((x) => x.id === t)?.name ?? t),
    credits: Math.floor(run.credits), luck: run.luck, mends: run.mends,
    ...(dmg !== undefined ? { dmg: Math.round(dmg) } : {}),
    ...(checks.length ? { checks } : {}),
    log: run.log,
  });
}

/** A finished Sortie, from the run and the recap the force just filed for it (applySortie). */
export function sortieLog(run: SortieRun, f: Force, recap: SortieRecap | undefined, b: Base): RunLog {
  const units: RunLogUnit[] = run.party.map((m, i) => {
    const hp = m.models.reduce((n, x) => n + x.hp, 0);
    const max = m.models.reduce((n, x) => n + x.max, 0);
    const meter = run.meter?.[i];
    return {
      name: m.unit.name, points: m.unit.points, ...(meter ? { dealt: Math.round(meter.dealt) } : {}),
      ...(m.spec ? { spec: m.spec } : {}),
      note: `${hp}/${max} wounds left${meter ? `, ${Math.round(meter.taken)} taken` : ''}${m.scars?.length ? `, scars: ${m.scars.join(', ')}` : ''}`,
    };
  });
  const lines = recap?.lines ?? run.journal.map((j) => j.text);
  return fitLog({
    ...head(f, b), points: run.power, mode: 'sortie',
    variant: `${run.mode === 'shard' ? 'Shard' : 'Free'} · ${run.length}${recap?.tier ? ` · tier ${recap.tier}` : ''}${recap?.ascension ? ` · ascension ${recap.ascension}` : ''}${recap?.weekly ? ` · weekly ${recap.weekly}` : ''}`,
    score: run.depth, unit: 'nodes', result: `${run.over ?? 'over'}${recap?.lord ? ` vs ${recap.lord}` : ''}${recap?.region ? ` in ${recap.region}` : ''}. ${recap?.gained ?? ''}`.trim(),
    won: run.over === 'won', units, cards: run.boons.map(String), log: lines,
  });
}

/** A finished Warpath run. */
export function warpathLog(run: WarpathRun, f: Force, b: Base): RunLog {
  const units: RunLogUnit[] = run.squads.map((s) => ({ name: s.name, points: s.points, dealt: Math.round(s.dealt), kills: s.kills, note: `level ${s.level}` }));
  units.sort((a, c) => (c.dealt ?? 0) - (a.dealt ?? 0));
  const mins = Math.floor(run.t / 60);
  return fitLog({
    ...head(f, b), points: run.points || pts(f), mode: 'warpath', variant: run.mode === 'hard' ? 'Hard' : 'Normal',
    score: run.bossesDone, unit: 'bosses', result: `${mins}:${String(Math.floor(run.t % 60)).padStart(2, '0')} survived, ${run.kills} kills, ${run.captains} captains, ${run.lordKills} lords, level ${run.level}.`,
    ...(run.auto ? { auto: true } : {}),
    units, cards: Object.keys(run.doctrines ?? {}).map((d) => `${d} ${run.doctrines[d as keyof typeof run.doctrines]}`),
    trophies: Object.keys(run.trophies ?? {}), log: run.log,
  });
}

// ---- Reading them back (the GM's review) ----

export interface ForceStats {
  forceId: string;
  forceName: string;
  army: string;
  owner: string;
  mode: RunLogMode;
  /** Training's or the Weekly Siege's difficulty (Normal, Hard, Insane); '' for the other modes. */
  variant: string;
  runs: number;
  mean: number;
  median: number;
  best: number;
  /** The last five scores, newest first. */
  recent: number[];
  /** Runs won (a Final banked, a Sortie won). */
  wins: number;
  last: string;
  /** Mean base HP lost on waves 1-10 (Training), how early the second unit came out (mean waves cleared then). */
  earlyLost?: number;
  secondUnit?: number;
  /** Mean share of damage dealt by crafted units (Training), and credits left unspent at the end. */
  unitShare?: number;
  unspent?: number;
  /** Weekly Siege damage checks, check by check: how many runs met it, their median and best damage to the colossus. */
  checks?: { reached: number; median: number; best: number }[];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/** Training's or the siege's difficulty of a log (its variant's first word); '' for the other modes. */
export const diffOf = (l: RunLog) => (l.mode === 'training' || l.mode === 'siege' ? l.variant.split(' ')[0] : '');

/** Each force's numbers in each mode (Training by difficulty), from its logs (Auto runs left out). */
export function forceStats(logs: RunLog[]): ForceStats[] {
  const groups = new Map<string, RunLog[]>();
  for (const l of logs) {
    if (l.auto) continue;
    const k = `${l.forceId}|${l.mode}|${diffOf(l)}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  return [...groups.values()].map((ls) => {
    const s = [...ls].sort((a, b) => b.at.localeCompare(a.at));
    const scores = s.map((l) => l.score);
    const out: ForceStats = {
      forceId: s[0].forceId, forceName: s[0].forceName, army: s[0].army, owner: s[0].owner, mode: s[0].mode, variant: diffOf(s[0]),
      runs: s.length, mean: mean(scores), median: median(scores), best: Math.max(...scores), recent: scores.slice(0, 5),
      wins: s.filter((l) => l.won).length, last: s[0].at,
    };
    if (s[0].mode === 'training' || s[0].mode === 'siege') {
      const early = s.filter((l) => l.waves?.length).map((l) => l.waves!.filter((w) => w.w <= 10).reduce((n, w) => n + (w.lost ?? 0), 0));
      if (early.length) out.earlyLost = mean(early);
      const second = s.map((l) => l.units.filter((u) => u.at !== undefined).map((u) => u.at!).sort((a, b) => a - b)[1]).filter((x): x is number => x !== undefined);
      if (second.length) out.secondUnit = mean(second);
      const share = s.map((l) => {
        const all = l.units.reduce((n, u) => n + (u.dealt ?? 0), 0);
        const own = l.units.filter((u) => u.at !== undefined).reduce((n, u) => n + (u.dealt ?? 0), 0);
        return all > 0 ? own / all : 0;
      });
      out.unitShare = mean(share);
      out.unspent = mean(s.map((l) => l.credits ?? 0));
    }
    if (s[0].mode === 'siege' && s.some((l) => l.checks?.length)) out.checks = checkStats(s.map((l) => (l.checks ?? []).map((c) => c.dmg)));
    return out;
  });
}

/** Per damage check, from each run's damage at the checks it met: runs that met it, median and best. */
export function checkStats(runs: number[][]): { reached: number; median: number; best: number }[] {
  const n = Math.max(0, ...runs.map((r) => r.length));
  return Array.from({ length: n }, (_, i) => {
    const xs = runs.map((r) => r[i]).filter((x): x is number => x !== undefined);
    return { reached: xs.length, median: median(xs), best: Math.max(...xs) };
  });
}

/** Each name's median damage to the colossus at each check, over the runs that met that check (0 in a run it dealt
 *  none in): from logged runs' checks, or the bot's. Units sharing a name (two squads of Warriors) count together. */
export function checkUnitStats(runs: RunLogCheck[][]): Map<string, number[]> {
  const n = Math.max(0, ...runs.map((r) => r.length));
  const names = new Set(runs.flatMap((r) => r.flatMap((c) => c.by.map((b) => b.name))));
  const out = new Map<string, number[]>();
  for (const name of names) {
    out.set(name, Array.from({ length: n }, (_, i) => {
      const met = runs.filter((r) => r[i]);
      return median(met.map((r) => r[i].by.reduce((t, b) => t + (b.name === name ? b.dealt : 0), 0)));
    }));
  }
  return out;
}

/** Below this share of the bot's median damage at a check, the player's damage there counts as short. */
export const CHECK_SHORT = 0.7;

type CheckRow = { reached: number; median: number; best: number };

/** The player's damage checks next to the bot's, in plain words: how often each check was met, and where the
 *  player's damage falls short of the bot's (below CHECK_SHORT of it). `runs`: the player's logged runs, `botRuns` the bot's. */
export function checkLines(player: CheckRow[] | undefined, runs: number, bot: CheckRow[] | undefined, botRuns: number, waves: number[]): string[] {
  const lines: string[] = [];
  const n = Math.max(player?.length ?? 0, bot?.length ?? 0, waves.length);
  for (let i = 0; i < n; i++) {
    const p = player?.[i];
    const b = bot?.[i];
    const at = `Check ${i + 1}${waves[i] ? ` (wave ${waves[i]})` : ''}`;
    if (!p?.reached && !b?.reached) continue;
    // With no logged runs yet, only the bot's side is said (not that the player fell short of it).
    const mine = runs ? `met in ${p?.reached ?? 0} of ${runs} logged run${runs === 1 ? '' : 's'}` : '';
    const met = [mine, bot ? `${mine ? '' : 'met in '}${b?.reached ?? 0} of ${botRuns} bot runs` : ''].filter(Boolean).join(', ');
    if (p?.reached && b?.reached) {
      const share = b.median > 0 ? p.median / b.median : 1;
      lines.push(`${at}: the player deals a median ${Math.round(p.median).toLocaleString()}, the bot ${Math.round(b.median).toLocaleString()} (${pct(share)}); ${met}.${share < CHECK_SHORT ? ' Short of what these units can do here.' : ''}`);
    } else if (p?.reached) lines.push(`${at}: the player deals a median ${Math.round(p.median).toLocaleString()}; ${met}.`);
    else lines.push(`${at}: the bot deals a median ${Math.round(b!.median).toLocaleString()}; ${met}.${runs ? " The player hasn't got this far." : ''}`);
  }
  return lines;
}

/** The bot's numbers for a force (rules/training/bench.ts), as the review compares them. */
export interface BotStats {
  median: number; earlyLost: number; secondUnit?: number; unitShare: number; credits: number; runs: number;
  /** A Weekly Siege bench: each damage check's runs met, median and best damage. */
  checks?: { reached: number; median: number; best: number }[];
}

export interface Diagnosis {
  /** play: the bot does far better with the same units; power: the bot struggles with them too (next to the other
   *  forces); both; fine: nothing stands out; unknown: too little to go on. */
  verdict: 'play' | 'power' | 'both' | 'fine' | 'unknown';
  headline: string;
  lines: string[];
}

/** Waves the player may trail the bot by (or the bot the other forces) before it counts. */
export const GAP_WAVES = 4;
export const WEAK_WAVES = 3;

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Why a force's Training results are where they are: its player's logged runs (one difficulty), the bot playing its
 *  units at that difficulty, and the bot's median across the other forces benched (undefined: none benched yet). */
/** The army-against-army comparison: the bot's median with this force (`me`) and across the other forces benched
 *  (`others`), every force on the same Final wave (`final`), so what a force has unlocked doesn't count. `own` is the
 *  force's own unlocked Final, when it is later. */
export interface FieldBot { me: number; others?: number; final: number; own?: number }

export function diagnose(player: ForceStats | undefined, bot: BotStats | undefined, field?: FieldBot): Diagnosis {
  const lines: string[] = [];
  if (!bot) {
    return {
      verdict: 'unknown', headline: 'Run the bot benchmark to tell how the army is played from how strong it is.',
      lines: player ? [`${player.runs} logged run${player.runs === 1 ? '' : 's'}, median ${fmt(player.median)} waves.`] : [],
    };
  }
  const weak = field?.others !== undefined && field.me < field.others - WEAK_WAVES;
  lines.push(`The bot clears a median ${fmt(bot.median)} waves with these units${field?.own ? ` (the Final this force has unlocked, wave ${field.own})` : ''}.`);
  if (field?.others !== undefined) {
    lines.push(`With every force meeting the Final at wave ${field.final}, it clears ${fmt(field.me)}; across the other forces benched, ${fmt(field.others)}.`);
  } else lines.push('Bench the other forces to compare the armies.');
  if (!player || player.runs < 3) {
    return {
      verdict: weak ? 'power' : 'unknown',
      headline: weak ? 'The army is short of power: the bot struggles with it too.' : 'Too few logged runs (3 or more) to judge the play.',
      lines: [...lines, player ? `Only ${player.runs} logged run${player.runs === 1 ? '' : 's'} so far.` : 'No logged runs at this difficulty yet. Runs are logged from now on.'],
    };
  }
  const gap = bot.median - player.median;
  const play = gap >= GAP_WAVES;
  lines.push(`The player's median is ${fmt(player.median)} waves over ${player.runs} runs (best ${player.best}), ${gap >= 0 ? `${fmt(gap)} below` : `${fmt(-gap)} above`} the bot.`);
  if (player.earlyLost !== undefined && player.earlyLost > bot.earlyLost + 10) {
    lines.push(`Base HP lost on waves 1-10: ${fmt(player.earlyLost)} on average (bot: ${fmt(bot.earlyLost)}). The trouble is the opening: the first maze and the first crafts.`);
  }
  if (player.secondUnit !== undefined && bot.secondUnit !== undefined && player.secondUnit > bot.secondUnit + 3) {
    lines.push(`The second unit comes out after wave ${fmt(player.secondUnit)} on average (bot: ${fmt(bot.secondUnit)}). Units come out late: Shards for a recipe aren't being kept, or crafts are put off.`);
  }
  if (player.unitShare !== undefined && player.unitShare < bot.unitShare - 0.15) {
    lines.push(`Crafted units deal ${pct(player.unitShare)} of the damage (bot: ${pct(bot.unitShare)}). The defence leans on plain Shards: few units, crafted late, or placed off the route.`);
  }
  if (player.unspent !== undefined && player.unspent > bot.credits + Math.max(50, bot.credits)) {
    lines.push(`Runs end with ${fmt(player.unspent)} credits unspent on average (bot: ${fmt(bot.credits)}). Level-ups, Luck and mends go unbought.`);
  }
  const verdict = play && weak ? 'both' : play ? 'play' : weak ? 'power' : 'fine';
  const headline = {
    both: 'Both: the army is weaker than the others, and it is played well below what the bot gets out of it.',
    play: 'Mostly how it is played: the bot does much better with the very same units.',
    power: 'Mostly the army: the bot struggles with these units too, next to the other forces.',
    fine: 'Nothing stands out: the player does about as well as the bot, and the army holds up next to the others.',
  }[verdict];
  return { verdict, headline, lines };
}

