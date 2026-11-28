import type { Unit } from '../../model/types';
import type { Effect } from '../abilities';
import { TRAINING } from '../downtimeData';
import { fileUnit } from '../archetype/filing';
import type { SquadRole } from '../warpath/types';
import type { TrainingRun, UnitTower } from './types';

// Classes and specialisations: a crafted unit's class (the shared filing, archetype/filing.ts; a hybrid's pick at
// its craft) gives it a signature from the craft on (kits.ts), and two specs: once it has SPEC.level level-ups (or its
// cap, if lower) or SPEC.kills kills, the player picks one for good. Free, no credits. Defaults and kept Shards have
// none. A spec's work is in kits.ts, keyed by its id; the few that are plain numbers (a speed-up, an onHit status)
// are here. Spec ids never change, so a pick in a saved run keeps its meaning.

export type RoleId = SquadRole;

/** When a unit may specialise: level-ups (its cap if lower) or kills this run. */
export const SPEC = { level: 3, kills: 60 } as const;

export interface TrainingSpec {
  id: string;
  role: RoleId;
  name: string;
  text: string;
  /** Attacks this share faster. */
  rate?: number;
  /** A skill it gains at the pick (an onHit status). */
  skill?: Effect;
  /** It only does anything for a unit that holds walkers (the bot's pick skips it otherwise). */
  holds?: boolean;
}

const KT = TRAINING.kits;
const pc = (n: number) => `${Math.round(n * 100)}%`;
/** 2 → '2nd', 3 → '3rd', 5 → '5th'. */
const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** Each class's signature, on from its craft (kits.ts does the work). */
export const SIGNATURES: Record<RoleId, { name: string; text: string }> = {
  charger: { name: 'Charge', text: `A free blow on an enemy as it comes into its reach, at most one each ${KT.charger.charge.every} s.` },
  ambusher: { name: 'Lie in wait', text: `After ${KT.ambusher.wait.idle} s with nothing to hit, its next attack can't miss and does ×${KT.ambusher.wait.mul}.` },
  hunter: { name: 'Quarry', text: `Aims at the toughest enemy in reach; +${KT.hunter.quarry.ap} AP on elites and bosses.` },
  phantom: { name: 'Phase blade', text: `A ${KT.phantom.phase.on}+ to hit ignores the save; its blows reach ${KT.phantom.phase.reach} cell further.` },
  bulwark: { name: 'Hold fast', text: `Its holds last ${pc(KT.bulwark.holdFast.hold)} longer.` },
  support: { name: 'Command aura', text: `Towers within ${KT.support.command.radius} cells (itself too) attack ${pc(KT.support.command.rate)} faster.` },
  reaver: { name: 'Bloodlust', text: `Each kill: ${pc(KT.reaver.bloodlust.rate)} faster for ${KT.reaver.bloodlust.secs} s, stacking ${KT.reaver.bloodlust.max}.` },
  artillery: { name: 'Lobbed', text: `Shots splash walkers within ${KT.artillery.lob.radius} cells of the target. Half damage to flyers; nothing closer than ${KT.artillery.lob.min} cells.` },
  flyer: { name: 'Strafe', text: `Every ${nth(KT.flyer.strafe.every)} attack also hits each enemy on the line to its target, at ${pc(KT.flyer.strafe.share)}.` },
  fortress: { name: 'Suppression', text: `Its shots slow for ${KT.fortress.suppression.slow} s; its guns reach ${KT.fortress.suppression.reach} cell further.` },
  gunline: { name: 'Focus fire', text: `Each hit in a row on the same enemy +${pc(KT.gunline.focus.per)}, up to +${pc(KT.gunline.focus.max)}.` },
  mystic: { name: 'Chain bolt', text: `A shot that wounds jumps to ${KT.mystic.chain.shares.length} more enemies within ${KT.mystic.chain.radius} cells, at ${KT.mystic.chain.shares.map(pc).join(' then ')}.` },
  skirmisher: { name: 'Split shot', text: `Each shot also hits ${KT.skirmisher.split.n} more enemy near its target, at ${pc(KT.skirmisher.split.share)}.` },
};

export const SPECS: TrainingSpec[] = [
  { id: 'firingLine', role: 'gunline', name: 'Firing Line', text: 'Attacks 12% faster.', rate: 0.12 },
  { id: 'suppressing', role: 'gunline', name: 'Suppressing Fire', text: 'A shot that wounds has a 25% chance to slow the enemy.', skill: { kind: 'onHit', status: 'slow', chance: 0.25, only: 'shoot' } },
  { id: 'heavyShells', role: 'artillery', name: 'Cluster', text: `Each hit also scatters ${KT.artillery.cluster.n} bomblets on walkers near it, at ${pc(KT.artillery.cluster.share)}.` },
  { id: 'creeping', role: 'artillery', name: 'Incendiary', text: `What it hits burns for ${KT.artillery.incendiary.secs} s, ${pc(KT.artillery.incendiary.share)} of the hit a second.` },
  { id: 'overwatch', role: 'fortress', name: 'Killbox', text: `Enemies within ${KT.fortress.killbox.radius} cells of it take ${pc(KT.fortress.killbox.dmg)} more from every tower.` },
  { id: 'strongpoint', role: 'fortress', name: 'Bastion', text: `Holds by units within ${KT.fortress.bastion.radius} cells of it last ${pc(KT.fortress.bastion.hold)} longer.`, holds: true },
  { id: 'gunship', role: 'flyer', name: 'Dogfighter', text: `Aims at flyers first; +${pc(KT.flyer.dogfighter.dmg)} on them.` },
  { id: 'bombRun', role: 'flyer', name: 'Bomb Run', text: `Every ${KT.flyer.bomb.secs} s, a bomb on the thickest group of walkers in reach (${KT.flyer.bomb.radius} cells).` },
  { id: 'momentum', role: 'charger', name: 'Stampede', text: `Every ${nth(KT.charger.stampede.every)} blow also hits walkers within ${KT.charger.stampede.radius} cells at ${pc(KT.charger.stampede.share)}, and dazes them.` },
  { id: 'trample', role: 'charger', name: 'Lance', text: `+${KT.charger.lance.ap} AP on elites and bosses; its first blow on a boss each ${KT.charger.lance.secs} s does ×${KT.charger.lance.mul}.` },
  { id: 'reaper', role: 'phantom', name: 'Reaper', text: `A wound kills a non-boss under ${pc(KT.phantom.reaper.at)} of its wounds, and readies its next attack at once.` },
  { id: 'wraith', role: 'phantom', name: 'Blink', text: `Every ${KT.phantom.blink.secs} s, a blow on the enemy furthest along within ${KT.phantom.blink.reach}× its reach.` },
  { id: 'deepStrike', role: 'ambusher', name: 'Executioner', text: `A wound kills a non-boss under ${pc(KT.ambusher.executioner.at)} of its wounds (an elite under ${pc(KT.execute.eliteAt)}).` },
  { id: 'alphaStrike', role: 'ambusher', name: 'Killzone', text: `Hits an enemy still at full wounds ${pc(KT.ambusher.killzone.dmg)} harder, and marks it.` },
  { id: 'adept', role: 'mystic', name: 'Hex', text: 'Enemies its bolts jump to are slowed.' },
  { id: 'massSpell', role: 'mystic', name: 'Miasma', text: `Enemies within ${KT.mystic.miasma.radius} cells, flyers too, take ${KT.mystic.miasma.dps} a second, +${KT.mystic.miasma.perUp} a level-up.` },
  { id: 'fieldSurgeon', role: 'support', name: 'Overcharge', text: `Every ${KT.support.overcharge.secs} s, the top-damage tower within ${KT.support.overcharge.radius} cells attacks ${pc(KT.support.overcharge.rate)} faster for ${KT.support.overcharge.for} s.` },
  { id: 'warBanner', role: 'support', name: 'Stasis Field', text: `Enemies within ${KT.support.stasis.radius} cells move ${pc(KT.support.stasis.slow)} slower.` },
  { id: 'marksman', role: 'hunter', name: 'Piercing', text: `A shot that hits carries on to the next enemy behind at ${pc(KT.hunter.piercing.share)}, and slows it.` },
  { id: 'spotter', role: 'hunter', name: 'Spotter', text: `A shot that wounds marks the enemy: +${TRAINING.markDmg} damage from every hit on it.`, skill: { kind: 'onHit', status: 'mark', chance: 1, only: 'shoot' } },
  { id: 'outrider', role: 'skirmisher', name: 'Fan', text: `Each shot hits ${KT.skirmisher.fan.n} more enemies near its target instead, at ${pc(KT.skirmisher.fan.share)}.` },
  { id: 'harrier', role: 'skirmisher', name: 'Harrier', text: 'A wound has a 25% chance to slow the enemy.', skill: { kind: 'onHit', status: 'slow', chance: 0.25 } },
  { id: 'shieldWall', role: 'bulwark', name: 'Noxious Aura', text: `Walkers within ${KT.bulwark.noxious.radius} cells lose ${pc(KT.bulwark.noxious.share)} of their wounds a second (${pc(KT.bulwark.noxious.boss)} on bosses).` },
  { id: 'retribution', role: 'bulwark', name: 'Backlash', text: `When a hold ends, walkers within ${KT.bulwark.backlash.radius} cells are knocked back ${KT.bulwark.backlash.cells} cell.`, holds: true },
  { id: 'bloodbath', role: 'reaver', name: 'Bloodbath', text: `Its wounds bleed, stacking ${KT.reaver.bloodbath.max}.` },
  { id: 'frenzy', role: 'reaver', name: 'Overkill', text: `Damage past a kill goes to the nearest enemy within ${KT.reaver.overkill.radius} cells.` },
];

export const specById = (id: string | undefined) => SPECS.find((s) => s.id === id);
export const specsOf = (role: RoleId | undefined): TrainingSpec[] => SPECS.filter((s) => s.role === role);

/** A unit's class when nobody picks (set at its craft; an old save's unit, none: read from its category), and the
 *  classes a hybrid may be crafted as. */
export const roleFor = (u: Unit): RoleId => fileUnit(u).role;
export const rolesFor = (u: Unit): RoleId[] => fileUnit(u).options;
export function roleOfTower(t: UnitTower): RoleId {
  if (t.role) return t.role;
  return t.category === 'Aircraft' ? 'flyer' : t.category === 'Fortification' ? 'fortress' : t.category === 'Vehicle/Monster' ? 'bulwark' : 'gunline';
}

/** Has unit `t` earned its pick (whether or not it has made it)? */
export const specReady = (t: UnitTower) => t.up >= Math.min(SPEC.level, t.cap) || t.kills >= SPEC.kills;

/** Units on the field that may pick a spec now. */
export const specDue = (run: TrainingRun): UnitTower[] =>
  run.pieces.filter((p): p is UnitTower => p.kind === 'unit' && !p.spec && specReady(p));

/** How far a unit is from its pick, in words (for the screens). */
export function specProgress(t: UnitTower): string {
  if (t.spec) return specById(t.spec)?.name ?? t.spec;
  if (specReady(t)) return 'Ready to specialise';
  return `Specialises at ${Math.min(SPEC.level, t.cap)} level-up${Math.min(SPEC.level, t.cap) === 1 ? '' : 's'} (${t.up} now) or ${SPEC.kills} kills (${t.kills} now)`;
}

/** Why unit `id` can't take spec `spec`, or null. */
export function specProblem(run: TrainingRun, id: number, spec: string): string | null {
  if (run.phase === 'over') return 'The run is over.';
  const t = run.pieces.find((p) => p.id === id);
  if (!t || t.kind !== 'unit') return 'Only crafted units specialise.';
  if (t.spec) return 'It has already specialised.';
  if (!specReady(t)) return specProgress(t) + '.';
  const s = specById(spec);
  if (!s || s.role !== roleOfTower(t)) return 'Not one of its specialisations.';
  return null;
}

/** Take spec `spec` for unit `id`, for good. Throws on a problem. */
export function pickSpec(run: TrainingRun, id: number, spec: string): void {
  const why = specProblem(run, id, spec);
  if (why) throw new Error(why);
  const t = run.pieces.find((p) => p.id === id) as UnitTower;
  const s = specById(spec)!;
  t.spec = s.id;
  if (s.skill) t.skills.push({ source: s.name, effect: s.skill, cd: 0 });
  run.log.push(`${t.name} specialises: ${s.name}. ${s.text}`);
}

/** A unit's spec speed-up now (a share; 0 without one). */
export const specRate = (_run: TrainingRun, t: UnitTower): number => specById(t.spec)?.rate ?? 0;
