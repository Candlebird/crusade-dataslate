import { useEffect, useRef } from 'react';
import type { SortieFx } from '../rules/sortie';
import type { Fx as FieldFx } from '../rules/skirmish/sim';
import { isBoss } from '../rules/training/harm';
import type { Fx as TrainingFx, Phase, TrainingRun } from '../rules/training/types';
import type { Fight } from '../rules/versus/fight';
import type { Fx as WarpathFx, WarpathRun } from '../rules/warpath/types';
import { play, unheard, type SoundName } from './sound';

/**
 * What each game sounds like. The games already list what to draw (shots, blows, blasts); these turn the same lists into
 * sounds, so the rules know nothing about sound.
 */

/** A sound, and how loud next to its usual level. */
export type Cue = [SoundName, number?];

const cue = (c: Cue | null, delay = 0) => (c ? play(c[0], { vol: c[1] ?? 1, delay }) : undefined);

/* ---------- Warpath ---------- */

export function warpathCue(f: WarpathFx): Cue | null {
  switch (f.kind) {
    case 'dmg': return f.hurt && f.hero ? ['hurt'] : null; // only wounds on the hero: the shot or swing that dealt it has its own sound
    case 'shot': return ['gun', f.hero ? 1 : 0.6];
    case 'melee': return ['melee', f.hero ? 1 : 0.6];
    case 'boom': return (f.n ?? 0) >= 6 ? ['bigboom', 0.8] : ['boom', 0.8];
    case 'land': return ['boom'];
    case 'heal': return f.hurt ? null : ['heal']; // `hurt`: an enemy mending its own
    case 'relic': return ['spell', 0.7];
    case 'spell': return ['spell'];
    case 'ward': return ['ward'];
    case 'dash': return ['swing'];
    case 'boon': return ['ward', 0.6];
    case 'level': return ['level'];
    case 'fall': return ['fall'];
    case 'pop': return null; // every kill pops: too many to hear
  }
}

/** What to play for a Warpath run after each frame's steps. Keep one per run on screen. */
export function warpathEar(run: WarpathRun) {
  const heard = new WeakSet<object>();
  let phase = run.phase;
  unheard(run.fx, heard);
  unheard(run.enemies.filter((x) => x.boss), heard); // a saved run opened again: its boss is no news
  return () => {
    for (const f of unheard(run.fx, heard)) {
      // The cards coming up made this sound already. Auto-play can pick before they are ever seen; then it sounds here.
      if (f.kind === 'level' && phase === 'card' && run.phase !== 'card') continue;
      cue(warpathCue(f));
    }
    for (const e of unheard(run.enemies.filter((x) => x.boss), heard)) cue([(e.boss === 'lord' ? 'boss' : 'roar')]);
    if (run.phase === phase) return;
    phase = run.phase;
    if (phase === 'card') cue(['level']);
    else if (phase === 'over') {
      cue(['fall']);
      cue([run.bossesDone > 0 ? 'goodend' : 'lose'], 500);
    }
  };
}

/* ---------- Training ---------- */

export function trainingCue(f: TrainingFx): Cue | null {
  const vol = f.miss ? 0.4 : 1;
  if (f.melee) return ['melee', vol];
  switch (f.kind) {
    case 'heal': case 'hold': return null; // lines that stay up, not blows
    case 'lob': return ['cannon', vol];
    case 'bolt': return ['laser', vol];
    case 'pulse': return ['boom', vol];
    default: return ['gun', vol];
  }
}

/** The sound of a Training run's phase changing: a wave starting, the Final boss beaten, the run over. */
export function trainingPhaseCue(run: Pick<TrainingRun, 'phase' | 'finale'>, was: Phase): Cue | null {
  if (run.phase === 'wave') return ['wave'];
  if (run.phase !== 'over') return was === 'wave' && run.finale?.victory === 'pending' ? ['win'] : null;
  if (was === 'wave') return [run.finale?.victory ? 'goodend' : 'lose']; // falling in Endless comes after a win
  return run.finale?.victory ? null : ['goodend']; // banking a Victory: its sound has already played
}

/** What to play for a Training run after each frame's steps. */
export function trainingEar(run: TrainingRun) {
  const heard = new WeakSet<object>();
  let phase = run.phase;
  let hp = run.baseHp;
  unheard(run.fx, heard);
  return () => {
    for (const f of unheard(run.fx, heard)) cue(trainingCue(f));
    for (const e of unheard(run.enemies.filter(isBoss), heard)) if (e) cue(['boss']);
    if (run.baseHp < hp) cue(['leak']);
    hp = run.baseHp;
    if (run.phase === phase) return;
    cue(trainingPhaseCue(run, phase));
    phase = run.phase;
  };
}

/* ---------- Barrage ---------- */

export function fieldCue(f: Pick<FieldFx, 'k' | 'r'>): Cue | null {
  switch (f.k) {
    case 'boom': return (f.r ?? 0) >= 19 ? ['bigboom'] : ['boom'];
    case 'chip': return ['ricochet'];
    case 'splash': return ['splash'];
    case 'strike': return ['melee'];
    case 'miss': return ['swing', 0.7];
    case 'dmg': return null; // the number over a blow that has its own sound
  }
}

interface FlyingShot { done: boolean; wait: number; gun: { melee: boolean; blast: number } }

/** What to play for Barrage while a turn runs. Give it the effects on screen when the game opens, so they stay silent. */
export function fieldEar(old: readonly FieldFx[]) {
  const heard = new WeakSet<object>();
  const whistles = new Map<FlyingShot, () => void>();
  unheard(old, heard);
  return (fx: readonly FieldFx[], shots: readonly FlyingShot[]) => {
    for (const s of unheard(shots.filter((x) => x.wait <= 0), heard)) {
      if (s.gun.melee) continue;
      const shell = s.gun.blast > 1;
      cue(shell ? ['launch'] : ['cannon']);
      const stop = shell && !s.done && cue(['whistle'], 150);
      if (stop) whistles.set(s, stop);
    }
    // The whistle ends where the shell does, however long it flew.
    for (const [s, stop] of whistles) if (s.done || !shots.includes(s)) { stop(); whistles.delete(s); }
    for (const f of unheard(fx, heard)) cue(fieldCue(f));
  };
}

/* ---------- Bastion and Castle War ---------- */

/**
 * What to play for a Bastion or Castle War round. In Castle War a hit on a castle sounds the alarm, one on a tower rings,
 * and a tower that falls crashes. A creep that leaves the field alive sounds the alarm too, if `creeps` get through that
 * way (Bastion).
 */
export function fightEar(creeps = false) {
  const heard = new WeakSet<object>();
  const dead = new WeakMap<Fight, number>();
  const walls = new WeakMap<object, number>();
  return (fights: readonly (Fight | undefined)[]) => {
    for (const f of fights) {
      if (!f) continue;
      for (const s of unheard(f.shots, heard)) cue(s.melee ? ['melee', 0.7] : ['gun', 0.7]);
      const n = f.dead.length;
      if (n > (dead.get(f) ?? n)) cue(['fall', 0.4]);
      dead.set(f, n);
      if (creeps && unheard(f.agents.filter((a) => a.out && a.hp > 0 && !a.struct), heard).length) cue(['leak']);
      for (const a of f.agents) {
        if (!a.struct || (a.tag ?? 0) >= 0) continue;
        const was = walls.get(a) ?? a.hp;
        walls.set(a, a.hp);
        if (a.hp >= was) continue;
        if (a.tag === -1) cue(['leak', 0.7]);
        else cue(a.out ? ['bigboom'] : ['ricochet', 0.6]);
      }
    }
  };
}

/* ---------- Sortie ---------- */

export function sortieCue(f: Pick<SortieFx, 'melee' | 'hits' | 'mended' | 'sure'>): Cue {
  if (f.mended) return ['heal'];
  if (f.sure) return ['spell', 0.7]; // a burn or a signature, not a weapon
  return f.melee ? [f.hits ? 'melee' : 'swing'] : ['gun', f.hits ? 1 : 0.4];
}

/** A Sortie exchange: each blow in turn, `gap` ms apart, as its trail is drawn. */
export function playBlows(fresh: readonly SortieFx[], gap: number) {
  fresh.forEach((f, i) => {
    cue(sortieCue(f), i * gap);
    if (f.routed) cue(['fall'], i * gap + 120);
  });
}

/* ---------- Zone battles ---------- */

export interface ZoneBlow { kind: 'shot' | 'melee' | 'bolt' | 'burst'; miss: boolean; delay: number }

export function zoneCue(f: Pick<ZoneBlow, 'kind' | 'miss'>): Cue {
  const vol = f.miss ? 0.4 : 1;
  if (f.kind === 'melee') return f.miss ? ['swing'] : ['melee'];
  return f.kind === 'shot' ? ['gun', vol] : f.kind === 'bolt' ? ['spell', vol] : ['boom'];
}

export const playZone = (blows: readonly ZoneBlow[]) => blows.forEach((f) => cue(zoneCue(f), f.delay));

/** Whether a marker has a new holder: a side took it, not just let it go. */
export const captured = (was: readonly unknown[], now: readonly unknown[]) =>
  now.some((h, i) => (h === 0 || h === 1) && was.length > i && was[i] !== h);

export function useCaptures(control: readonly unknown[]) {
  const was = useRef(control);
  useEffect(() => {
    if (captured(was.current, control)) play('capture');
    was.current = control;
  }, [control]);
}

/* ---------- Endings ---------- */

export type Ending = 'playing' | 'win' | 'loss' | 'draw';

const ENDINGS = { win: 'win', loss: 'lose', draw: 'goodend' } as const;

/** Who won, as the person watching hears it. With several sides theirs (or none), any end is just an end. */
export function endingFor<S>(winner: S | 'draw' | undefined, mine: readonly S[]): Ending {
  if (winner === undefined) return 'playing';
  if (winner === 'draw' || mine.length !== 1) return 'draw';
  return mine[0] === winner ? 'win' : 'loss';
}

/** The sound to play when a game goes from one state to the next: none for a game that was already over when opened. */
export const endingCue = (was: Ending | undefined, now: Ending | undefined): SoundName | null =>
  (was === 'playing' && now && now !== 'playing' ? ENDINGS[now] : null);

/** Play the win, loss or plain ending when the game on screen finishes. */
export function useEnding(state: Ending | undefined) {
  const was = useRef(state);
  useEffect(() => {
    const name = endingCue(was.current, state);
    was.current = state;
    if (name) play(name, { delay: 250 });
  }, [state]);
}
