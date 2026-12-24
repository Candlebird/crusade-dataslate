import type { Unit } from '../../model/types';
import { SHARD_TYPES, TRAINING, type ShardType } from '../downtimeData';
import type { SquadRole } from '../warpath/types';
import { centreOf, dist, pieceById, routeOf } from './board';
import { hitsAir, hitsLand } from './brief';
import { gunDps } from './dps';
import { craftDefault, defaultByKey, defaultTower, defaultValue, readyDefaults } from './emplacements';
import { laneDist } from './flightLane';
import { reach } from './harm';
import { minReach } from './kits';
import { readyRecipes, recipeValue, unitTower } from './recipes';
import { craft } from './run';
import { gradeName, keep, keepOptions, PERFECT, shardPiece, shardValue } from './shards';
import { rolesFor } from './specs';
import type { Grade, ShardPiece, Tile, Tower, TrainingRun } from './types';

// Everything that can be combined right now, in one list: units, defences and Perfects whose Shards are all there, and
// alike draft Shards that merge a grade up. Each comes with the Shards it uses up and the best of them to stand on. It
// only gathers what the rules allow (readyRecipes, readyDefaults, keepOptions) and does it through them.

export interface Combine {
  key: string;
  kind: 'unit' | 'defence' | 'perfect' | 'merge';
  /** What comes of it: "Tech Druid", "Barricade", "Chipped Firepower". */
  name: string;
  unitId?: string;
  def?: string;
  /** A merge: the type, the grade it makes and how many alike Shards go in. */
  merge?: { type: ShardType; grade: Grade; n: number };
  /** The Shards (piece ids) it may stand on. */
  spots: number[];
  /** The one of them that covers the most of the enemies' way. */
  at: number;
  /** It uses a Shard of this draft, so it is this draft's keep: the draft's others crumble. */
  keeps: boolean;
  /** A hybrid's classes, to choose from. */
  roles?: SquadRole[];
}

/** How much of the enemies' way tower `t` covers where it stands, weighed by its guns: the path's tiles in reach, and
 *  the flyers' line for the one wave in flyEvery that flies. */
export function coverage(run: TrainingRun, t: Tower, route: Tile[] = routeOf(run)): number {
  const c = centreOf(t);
  let v = 0;
  for (const g of t.guns) {
    const far = reach(t, g);
    const near = minReach(t, g);
    let tiles = 0;
    if (hitsLand(g)) for (const p of route) {
      const d = dist(c.x, c.y, p.x + 0.5, p.y + 0.5);
      if (d <= far && d >= near) tiles += 1;
    }
    // The stretch of a straight line within reach is a chord.
    const off = laneDist(c.x, c.y);
    const air = hitsAir(g) && off < far ? 2 * Math.sqrt(far * far - off * off) : 0;
    v += gunDps(t, g) * (tiles + (air * (g.air ?? 1)) / TRAINING.wave.flyEvery);
  }
  return v;
}

/** The Shard (of `spots`) whose place suits the tower `make` builds best; the first on a tie. */
function bestSpot(run: TrainingRun, spots: number[], make: (at: ShardPiece) => Tower, route: Tile[]): number {
  let best = spots[0];
  let most = -1;
  for (const id of spots) {
    const v = coverage(run, make(pieceById(run, id) as ShardPiece), route);
    if (v > most + 1e-9) [best, most] = [id, v];
  }
  return best;
}

/** Everything that can be combined now, the most valuable first (units, then defences and Perfects, then merges). */
export function combineNow(run: TrainingRun, units: Unit[]): Combine[] {
  if (run.phase !== 'build') return [];
  const isDraft = (id: number) => (pieceById(run, id) as ShardPiece).draft;
  const list: (Combine & { v: number })[] = [];
  const merges = keepOptions(run).filter((o) => o.with.length);
  const recipes = readyRecipes(run);
  const defs = readyDefaults(run);
  if (!merges.length && !recipes.length && !defs.length) return [];
  const route = routeOf(run);
  for (const { unitId, uses } of recipes) {
    const unit = units.find((u) => u.id === unitId);
    const recipe = run.recipes.find((r) => r.unitId === unitId)!;
    if (!unit) continue;
    const roles = rolesFor(unit);
    const v = recipeValue(recipe);
    list.push({
      key: `unit:${unitId}`, kind: 'unit', name: recipe.name, unitId, spots: uses, keeps: uses.some(isDraft), v: 1000 + v,
      at: bestSpot(run, uses, (at) => unitTower(unit, at.id, at, run.cleared, v), route), ...(roles.length > 1 ? { roles } : {}),
    });
  }
  for (const { key, uses } of defs) {
    const d = defaultByKey(key)!;
    list.push({
      key: `def:${key}`, kind: d.perfect ? 'perfect' : 'defence', name: d.name, def: key, spots: uses, keeps: uses.some(isDraft), v: 100 + defaultValue(d),
      at: bestSpot(run, uses, (at) => (d.perfect ? shardPiece(at.id, at, d.perfect, PERFECT, false) : defaultTower(d, at.id, at)), route),
    });
  }
  const seen = new Set<string>();
  for (const o of merges) {
    const { type } = pieceById(run, o.pieceId) as ShardPiece;
    const n = o.with.length + 1;
    const key = `merge:${type}:${o.grade}:${n}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const spots = merges.filter((m) => m.grade === o.grade && m.with.length === o.with.length && (pieceById(run, m.pieceId) as ShardPiece).type === type).map((m) => m.pieceId);
    list.push({
      key, kind: 'merge', name: `${gradeName(o.grade)} ${SHARD_TYPES[type].name}`, merge: { type, grade: o.grade, n }, spots, keeps: true, v: shardValue(o.grade),
      at: bestSpot(run, spots, (at) => shardPiece(at.id, at, type, o.grade, false), route),
    });
  }
  return list.sort((a, b) => b.v - a.v).map(({ v: _v, ...c }) => c);
}

/** The Shards combining `c` on `at` uses up, `at` first. */
export function usedUp(run: TrainingRun, c: Combine, at: number = c.at): ShardPiece[] {
  const from = c.merge ? mergeAt(run, c, at)?.with ?? [] : c.spots.filter((id) => id !== at);
  return [at, ...from].map((id) => pieceById(run, id)).filter((p): p is ShardPiece => p?.kind === 'shard');
}

const mergeAt = (run: TrainingRun, c: Combine, at: number) =>
  keepOptions(run).find((o) => o.pieceId === at && o.grade === c.merge!.grade && o.with.length === c.merge!.n - 1);

/** Other things ready now that couldn't be made any more without the kept Shards `c` uses up (a spare alike one does
 *  as well). (Draft Shards go either way, only one of them being kept.) */
export function rivals(run: TrainingRun, c: Combine, all: Combine[]): Combine[] {
  const mine = usedUp(run, c).filter((p) => !p.draft).map((p) => p.id);
  const others = all.filter((o) => o.key !== c.key && usedUp(run, o).some((p) => mine.includes(p.id)));
  if (!others.length) return [];
  const left = { ...run, pieces: run.pieces.filter((p) => !mine.includes(p.id)) };
  const still = new Set([...readyRecipes(left).map((r) => `unit:${r.unitId}`), ...readyDefaults(left).map((d) => `def:${d.key}`)]);
  return others.filter((o) => !still.has(o.key));
}

/** Combine `c`, the result standing on Shard `at`; a pin on it is done. Throws on a problem. */
export function combine(run: TrainingRun, units: Unit[], c: Combine, at: number = c.at, role?: SquadRole): void {
  if (c.merge) {
    const o = mergeAt(run, c, at);
    if (!o) throw new Error('Those Shards can’t be combined there.');
    keep(run, o);
  } else if (c.def) craftDefault(run, c.def, c.spots, at);
  else {
    const unit = units.find((u) => u.id === c.unitId);
    if (!unit) throw new Error('That unit has left the force.');
    craft(run, unit, c.spots, at, role);
  }
  if (run.goal === c.key) delete run.goal;
}

/** A key that changes whenever the board does (what is combinable, the route): for memos in the UI. */
export const boardKey = (run: TrainingRun): string =>
  `${run.phase}|${run.draft.step}|${run.wave}|${run.crafted.length}|${run.pieces.map((p) => `${p.id}${p.kind[0]}${p.x},${p.y}${p.kind === 'shard' ? `${p.type}${p.grade}${p.draft ? 'd' : ''}` : ''}`).join(' ')}`;

/** Remember the run as it stands; the function returned puts it back (the same object, as the UI holds it). */
export function rewind(run: TrainingRun): () => void {
  const was = JSON.stringify(run);
  return () => {
    const old = JSON.parse(was) as TrainingRun;
    for (const k of Object.keys(run) as (keyof TrainingRun)[]) if (!(k in old)) delete run[k];
    Object.assign(run, old);
  };
}
