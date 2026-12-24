import type { Ctx } from './combat';
import { woundsLeft } from './combat';
import { mulberry32 } from './dice';
import { charge, chargeTargets, fight, shoot } from './engine';
import type { ZBattle, ZUnit } from './state';

// What an attack is likely to do: the attack itself, tried out on copies of the battle with dice of its own. The
// battle's own dice are never looked at, so a preview says what's likely and never what will happen.

export type AttackKind = 'shoot' | 'charge' | 'melee';

export interface ZPreview {
  /** Wounds dealt and taken back, on average. */
  wounds: number;
  back: number;
  /** Chances (0 to 1): the target is destroyed or driven off, and it's left Shaken. */
  kill: number;
  shake: number;
  /** Chance the attacker itself is destroyed or driven off. */
  lose: number;
}

export const PREVIEW_TRIES = 30;

/** Tries out `u` attacking `t`; a charge strikes from `from` (the nearest square if left out). */
export function previewAttack(b: ZBattle, u: ZUnit, t: ZUnit, kind: AttackKind, from?: number, tries = PREVIEW_TRIES): ZPreview {
  const at = kind === 'charge' ? from ?? chargeTargets(b, u).find((c) => c.target.id === t.id)?.from ?? u.sq : u.sq;
  const out: ZPreview = { wounds: 0, back: 0, kill: 0, shake: 0, lose: 0 };
  // Everyone within reach of the blow is copied; the board and the rest of the battle are only read.
  for (let i = 0; i < tries; i++) {
    const sim: ZBattle = { ...b, log: [], units: b.units.map(copyUnit), board: { ...b.board, objectives: b.board.objectives.map((o) => ({ ...o })) }, control: [...b.control], carried: [...b.carried], gone: [...b.gone] };
    const me = sim.units.find((x) => x.id === u.id)!, foe = sim.units.find((x) => x.id === t.id)!;
    const c: Ctx = { b: sim, rng: mulberry32(Math.imul(i + 1, 0x9e3779b1)), out: [] };
    const had = woundsLeft(foe), mine = woundsLeft(me), wasShaken = foe.shaken;
    if (kind === 'shoot') shoot(c, me, foe.id);
    else if (kind === 'charge') charge(c, me, foe, at);
    else fight(c, me, foe, me.sq, false);
    const gone = foe.destroyed || foe.routed;
    out.wounds += had - woundsLeft(foe);
    out.back += mine - woundsLeft(me);
    if (gone) out.kill++;
    else if (foe.shaken && !wasShaken) out.shake++;
    if (me.destroyed || me.routed) out.lose++;
  }
  for (const k of Object.keys(out) as (keyof ZPreview)[]) out[k] /= tries;
  return out;
}

const copyUnit = (u: ZUnit): ZUnit => ({
  ...u, used: { ...u.used }, xp: { ...u.xp }, effects: u.effects.map((e) => ({ ...e })),
  p: { ...u.p, models: u.p.models.map((m) => ({ ...m, guns: [...m.guns] })) },
});

const pct = (x: number) => `${Math.round(x * 20) * 5}%`;
const about = (n: number) => (n > 0 && n < 0.75 ? 'under 1 wound' : `about ${Math.round(n)} wound${Math.round(n) === 1 ? '' : 's'}`);

/** A preview in a few words: "about 4 wounds, 35% destroyed; about 2 back". */
export function previewText(p: ZPreview, t: ZUnit, kind: AttackKind): string {
  const bits = [p.wounds < 0.1 ? 'hardly a scratch' : `${about(p.wounds)} of ${woundsLeft(t)}`];
  if (p.kill >= 0.05) bits.push(`${pct(p.kill)} destroyed`);
  else if (p.shake >= 0.1) bits.push(`${pct(p.shake)} Shaken`);
  if (kind !== 'shoot') bits.push(p.back < 0.1 ? 'little back' : `${about(p.back)} back`);
  return bits.join(' · ');
}
