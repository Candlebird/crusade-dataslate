import { SHARD_TYPES, TRAINING, TRAINING_ENEMIES, type TrainingEnemyKind } from '../downtimeData';
import { centreOf, dist, routeOf, towers } from './board';
import { foeCount, hitsAir, hitsLand, lightHit } from './brief';
import { laneDist } from './flightLane';
import { reach } from './harm';
import { bossNameAt } from './nextRound';
import { gradeName } from './shards';
import { colossusDealt, isColossusWave } from './siege';
import type { Enemy, Tower, TrainingRun } from './types';
import { atBase, leakCost } from './waves';

// Why a wave went as it did, in a line: what got through and what the run can show for why, or who won it. The leaks
// are noted as they happen (noteLeaks, round each step of the game loop), and the line is written once when the wave
// ends (closeReport), while the towers that fought it still stand. For show only: no rule reads it.

/** Enemies of one kind that got through. */
export interface WaveLeak {
  kind: TrainingEnemyKind;
  flies: boolean;
  n: number;
  /** Their shares of wounds left, summed. */
  left: number;
}

export interface WaveReport {
  w: number;
  through: WaveLeak[];
  /** Base HP lost to something other than a leak: a nemesis's tremors. */
  other?: number;
  /** Written at the wave's end: what happened, and why when something got through. */
  text?: string;
  why?: string;
}

/** Run one step of the wave (`go`), noting on run.report each enemy it lets through, and any base HP lost without one. */
export function noteLeaks(run: TrainingRun, go: () => void): void {
  const was = run.enemies;
  const n = run.leaked;
  const hp = run.baseHp;
  if (run.report?.w !== run.wave || run.report.text) run.report = { w: run.wave, through: [] };
  go();
  let other = hp - run.baseHp;
  if (run.leaked > n) {
    for (const e of was) {
      if (e.hp <= 0 || !atBase(e) || run.enemies.includes(e)) continue;
      addLeak(run.report, e);
      other -= leakCost(e);
    }
  }
  if (other > 0) run.report.other = (run.report.other ?? 0) + other;
}

function addLeak(rep: WaveReport, e: Enemy): void {
  let g = rep.through.find((x) => x.kind === e.kind && x.flies === e.flies);
  if (!g) rep.through.push((g = { kind: e.kind, flies: e.flies, n: 0, left: 0 }));
  g.n += 1;
  g.left += Math.min(1, e.hp / e.maxHp);
}

/** Can this tower hit flyers somewhere on their fixed line? */
export const coversLane = (t: Tower): boolean => {
  const c = centreOf(t);
  return t.guns.some((g) => hitsAir(g) && laneDist(c.x, c.y) <= reach(t, g));
};

/** Can it hit walkers somewhere on the path? */
export const coversRoute = (run: TrainingRun, t: Tower): boolean => {
  const c = centreOf(t);
  const far = Math.max(0, ...t.guns.filter(hitsLand).map((g) => reach(t, g)));
  return far > 0 && routeOf(run).some((p) => dist(c.x, c.y, p.x + 0.5, p.y + 0.5) <= far);
};

/** "Only 2 of your 9 towers can hit flyers." */
const only = (n: number, all: number, what: string) =>
  (all === 1 ? `Your one tower can’t ${what}.` : `${n ? `Only ${n}` : 'None'} of your ${all} towers can ${what}.`);

/** The clearest reason the run's own numbers give for a leak, if one stands out. `mixed`: other kinds got through too. */
function reason(run: TrainingRun, g: WaveLeak, mixed: boolean): string | undefined {
  const ts = towers(run);
  if (!ts.length) return 'You had no towers.';
  const few = (n: number) => n <= ts.length / 2;
  const d = TRAINING_ENEMIES[g.kind];
  const name = `${d.name}s`;
  if (g.flies) {
    const air = ts.filter(coversLane).length;
    if (few(air)) return only(air, ts.length, 'hit flyers on their line');
  }
  if ((d.shotMul ?? 1) < 1) {
    const shoot = ts.filter((t) => t.guns.length > 0 && t.guns.every((x) => !x.melee)).length;
    if (!few(shoot)) return `${shoot} of your ${ts.length} towers only shoot, and ${name} take ${Math.round(d.shotMul! * 100)}% from shots.`;
  }
  if (d.armor) {
    const light = ts.filter((t) => t.guns.length > 0 && t.guns.every((x) => lightHit(t, x))).length;
    if (!few(light)) return `${light} of your ${ts.length} towers hit too lightly for ${mixed ? `the ${name}’` : 'their'} armour.`;
  }
  if (g.flies) return undefined;
  const near = ts.filter((t) => coversRoute(run, t)).length;
  if (few(near)) return only(near, ts.length, 'hit walkers on their path');
  if (d.spawn === 'ambush') return `${name} jump from pad ${TRAINING.route.ambushFrom} to pad ${TRAINING.route.ambushAt}, past what stands between.`;
  if (d.spawn === 'scout') return `${name} start at pad ${TRAINING.route.scoutAt}, past the towers before it.`;
  return undefined;
}

/** A name at the head of a sentence: "2 Carapaces" and "an Echo Lord" take a "The", a named boss none. */
const subject = (name: string): string => (/^(\d+|the|an?) /i.test(name) ? `The ${name.replace(/^(the|an?) /i, '')}` : name);

/** How hurt they were, on the whole. `name`: whom it is about, when other kinds got through too. */
function woundsLeft(g: WaveLeak, name?: string): string {
  const who = name ?? (g.n === 1 ? 'It' : 'They');
  const whose = g.n === 1 ? 'its' : 'their';
  if (g.left > g.n - 1e-9) return `${who} got there unhurt.`;
  const pct = Math.min(99, Math.max(1, Math.round((g.left / g.n) * 100)));
  if (pct >= 75) return `${who} got there barely hurt (${pct}% of ${whose} wounds left).`;
  if (pct <= 25) return `${who} got there nearly dead (${pct}% of ${whose} wounds left).`;
  return `${who} got there with ${pct}% of ${whose} wounds left.`;
}

const towerName = (t: Tower) => (t.kind === 'shard' ? `${gradeName(t.grade)} ${SHARD_TYPES[t.type].name} Shard` : t.name);

/** Write the wave's line (once, when it ends). */
export function closeReport(run: TrainingRun): void {
  const note = run.history?.[run.history.length - 1];
  if (!note || note.leaked === undefined || run.report?.w !== note.w || run.report.text) return;
  const rep = run.report;
  if (isColossusWave(run, note.w)) {
    rep.text = `Wave ${note.w}: ${Math.round(colossusDealt(run)).toLocaleString()} damage to the colossus.`;
    return;
  }
  const shook = rep.other ? `${run.nemesis?.name ?? 'the boss'}’s tremors` : '';
  if (!note.leaked && shook) {
    rep.text = `Wave ${note.w}: nothing got through, but ${shook} cost the base ${rep.other} HP.`;
    return;
  }
  if (!note.leaked) {
    const ts = towers(run);
    const total = ts.reduce((n, t) => n + (t.waveDealt ?? 0), 0);
    const top = [...ts].sort((a, b) => (b.waveDealt ?? 0) - (a.waveDealt ?? 0))[0];
    rep.text = `Wave ${note.w}: nothing got through.${total > 0 ? ` ${towerName(top)} did the most: ${Math.round(((top.waveDealt ?? 0) / total) * 100)}% of the damage.` : ''}`;
    return;
  }
  const groups = [...rep.through].sort((a, b) => b.n * TRAINING_ENEMIES[b.kind].leak - a.n * TRAINING_ENEMIES[a.kind].leak);
  const names = groups.map((g) => (TRAINING_ENEMIES[g.kind].spawn === 'boss' && g.n === 1 ? bossNameAt(run, note.w) : `${foeCount(g.kind, g.n)}${g.flies ? ' (flying)' : ''}`));
  rep.text = `Wave ${note.w}: ${names.length ? names.join(' and ') : `${note.leaked} of ${note.n}`} got past. Base −${note.lost ?? 0} HP${shook ? `, ${rep.other} of it from ${shook}` : ''}.`;
  if (groups[0]) rep.why = [reason(run, groups[0], groups.length > 1), woundsLeft(groups[0], groups.length > 1 ? subject(names[0]) : undefined)].filter(Boolean).join(' ');
}
