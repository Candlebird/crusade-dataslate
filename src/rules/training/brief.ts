import { SHARD_TYPES, TRAINING, TRAINING_ENEMIES, TRAINING_ENEMY_BLURBS, TRAINING_WAVE_BLURBS, type TrainingEnemyKind } from '../downtimeData';
import { rawDamage } from '../shots';
import { ROLES } from '../warpath/data';
import { towers } from './board';
import { towerDps } from './dps';
import { defaultByKey } from './emplacements';
import { levelDmg, reach } from './harm';
import { roleOfTower, SIGNATURES } from './specs';
import type { Enemy, Tower, TowerGun, TrainingRun } from './types';

// A tapped tower or enemy in three short lines: what it does, how strong it is, what it is weak at. Pure; the long
// version stays behind the card's "More".

export interface Brief {
  does: string;
  strong: string;
  /** Left out when nothing stands out. */
  weak?: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
/** The mirrored hide's share on shots, and the heaviest armour a wave brings. */
const MIRROR = TRAINING_ENEMIES.mirror;
const ARMOUR = Math.max(...Object.values(TRAINING_ENEMIES).map((d) => d.armor));

/** Can a gun aim at flyers, and at walkers? */
export const hitsAir = (g: TowerGun): boolean => g.only !== 'land';
export const hitsLand = (g: TowerGun): boolean => g.only !== 'air';

/** Does armour take a real bite (half or more) out of this gun's hits? */
export const lightHit = (t: Tower, g: TowerGun): boolean =>
  !g.rending && rawDamage(g.deadly, levelDmg(t, g)) - ARMOUR < rawDamage(g.deadly, levelDmg(t, g)) / 2 + 1e-9;

/** What a tower is weak at, from its weapons (every one of them has to share the weakness). */
export function towerWeak(t: Tower): string | undefined {
  const all = (f: (g: TowerGun) => boolean) => t.guns.length > 0 && t.guns.every(f);
  const out = [
    ...(all((g) => !hitsAir(g)) ? ['flyers (can’t hit them)'] : all((g) => !hitsLand(g)) ? ['walkers (can’t hit them)'] : []),
    ...(all((g) => g.melee) ? ['anything out of its short reach'] : all((g) => !g.melee) && !all((g) => !hitsLand(g)) ? [`${MIRROR.name}s (shots do ${Math.round(MIRROR.shotMul! * 100)}%)`] : []),
    ...(all((g) => lightHit(t, g)) && !all((g) => !hitsLand(g)) ? ['armour'] : []),
  ];
  return out.length ? `Weak at: ${out.join(', ')}.` : undefined;
}

/** Its place by damage in the last wave (or the one under way), or before it has fought its damage on paper. */
function towerStrong(run: TrainingRun, t: Tower): string {
  const far = t.guns.length ? Math.max(...t.guns.map((g) => reach(t, g))) : 0;
  const reachText = `Reach ${r1(far)} cells.`;
  const all = towers(run);
  const total = all.reduce((n, x) => n + (x.waveDealt ?? 0), 0);
  if (t.waveDealt !== undefined && total > 0 && all.includes(t)) {
    const place = all.filter((x) => (x.waveDealt ?? 0) > t.waveDealt!).length + 1;
    const when = run.phase === 'wave' ? 'this wave' : 'last wave';
    if (!t.waveDealt) return `No damage ${when}. ${reachText}`;
    return `${Math.round((t.waveDealt / total) * 100)}% of the damage ${when}${all.length > 1 ? ` (${place === 1 ? 'the most' : `${nth(place)} of ${all.length}`})` : ''}. ${reachText}`;
  }
  return `About ${r1(towerDps(t, TRAINING.defaults.dpsDefense))} damage a second. ${reachText}`;
}

export function towerBrief(run: TrainingRun, t: Tower): Brief {
  const role = t.kind === 'unit' ? roleOfTower(t) : undefined;
  const does = t.kind === 'shard' ? SHARD_TYPES[t.type].text
    : t.kind === 'default' ? defaultByKey(t.key)?.text ?? ''
      : `${ROLES[role!].name}. ${SIGNATURES[role!].name}: ${SIGNATURES[role!].text}`;
  const weak = towerWeak(t);
  return { does, strong: towerStrong(run, t), ...(weak ? { weak } : {}) };
}

/** An enemy kind's weak spot: what hurts it more, and the classes that answer it. */
export function foeWeak(kind: TrainingEnemyKind, flies: boolean): string | undefined {
  const d = TRAINING_ENEMIES[kind];
  const roles = TRAINING.counters[flies ? 'flyers' : kind]?.slice(0, 3).map((r) => ROLES[r].name) ?? [];
  const to = [...((d.meleeMul ?? 1) > 1 ? ['melee'] : []), ...(d.armor ? ['AP and heavy hits'] : []), ...(flies ? ['Firepower Shards'] : []), ...roles];
  return to.length ? `Weak to: ${to.join(', ')}.` : undefined;
}

/** "12 Echo Drones", "1 Brute". */
export const foeCount = (kind: TrainingEnemyKind, n: number): string => `${n} ${TRAINING_ENEMIES[kind].name}${n === 1 ? '' : 's'}`;

/** One enemy on the map, in short. */
export function foeBrief(e: Enemy, cost: number): Brief {
  const d = TRAINING_ENEMIES[e.kind];
  const weak = foeWeak(e.kind, e.flies);
  return {
    does: e.flies ? `${TRAINING_ENEMY_BLURBS[e.kind]} ${TRAINING_WAVE_BLURBS.flies}` : TRAINING_ENEMY_BLURBS[e.kind],
    strong: `${r1(Math.max(0, e.hp))} of ${r1(e.maxHp)} wounds left. Defense ${d.defense}+. Costs the base ${cost} HP if it gets through.`,
    ...(weak ? { weak } : {}),
  };
}
