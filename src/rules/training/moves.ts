import { TRAINING } from '../downtimeData';
import { pieceById } from './board';
import { noBuild, open, overlaps } from './map';
import type { DefaultTower, Piece, TrainingRun, UnitTower } from './types';

// Moves between waves. Scout and Ambush (datasheet rules): once a build phase a Scout unit may move to any open spot,
// and an Ambush unit may swap places with another piece (a defence, a Shard or rubble). And the run has one tower
// swap every TRAINING.swap.every waves: one tower (a crafted unit or a defence) trades places with another piece. The
// route must stay open.

const unitPiece = (run: TrainingRun, id: number): UnitTower | undefined => {
  const p = pieceById(run, id);
  return p?.kind === 'unit' ? p : undefined;
};

/** Why unit piece `id` can't make its `rule` move now (the checks both moves share), or null. */
function moveProblem(run: TrainingRun, id: number, rule: 'scout' | 'ambush'): string | null {
  if (run.phase !== 'build') return 'Units move between waves.';
  const t = unitPiece(run, id);
  if (!t) return 'Only a crafted unit moves.';
  if (!t[rule]) return `${t.name} has no ${rule === 'scout' ? 'Scout' : 'Ambush'} rule.`;
  if (run.moved?.includes(id)) return `${t.name} has already moved this build phase.`;
  return null;
}

const markMoved = (run: TrainingRun, id: number) => { run.moved = [...(run.moved ?? []), id]; };

/** Why Scout unit `id` can't move with its top-left cell to (x, y), or null: on the map, off the pads and spawn,
 *  clear of every other piece, and the route left open. */
export function scoutMoveProblem(run: TrainingRun, id: number, x: number, y: number): string | null {
  const why = moveProblem(run, id, 'scout');
  if (why) return why;
  const t = unitPiece(run, id)!;
  if (t.x === x && t.y === y) return `${t.name} is already there.`;
  const no = noBuild(x, y);
  if (no) return no;
  const others = run.pieces.filter((p) => p !== t);
  const at = { x, y };
  if (others.some((p) => overlaps(p, at))) return 'Something already stands there.';
  if (!open([...others, at])) return 'That would wall the route off.';
  return null;
}

/** Move Scout unit `id` to (x, y), once this build phase. Throws on a problem. */
export function scoutMove(run: TrainingRun, id: number, x: number, y: number): void {
  const why = scoutMoveProblem(run, id, x, y);
  if (why) throw new Error(why);
  const t = unitPiece(run, id)!;
  t.x = x;
  t.y = y;
  markMoved(run, id);
  run.log.push(`${t.name} scouts to a new spot.`);
}

/** Where every piece would stand with `a` and `b` swapped. */
const swapped = (run: TrainingRun, a: Piece, b: Piece) =>
  run.pieces.map((p) => (p === a ? { x: b.x, y: b.y } : p === b ? { x: a.x, y: a.y } : p));

/** Why piece `t` can't trade places with piece `otherId`, or null: another piece, and the route left open. */
function swapWith(run: TrainingRun, t: Piece, otherId: number): string | null {
  const o = pieceById(run, otherId);
  if (!o || o === t) return 'Pick another piece on the map to swap with.';
  if (!open(swapped(run, t, o))) return 'That would wall the route off.';
  return null;
}

const trade = (run: TrainingRun, t: Piece, otherId: number) => {
  const o = pieceById(run, otherId)!;
  [t.x, t.y, o.x, o.y] = [o.x, o.y, t.x, t.y];
};

/** Why Ambush unit `id` can't swap places with piece `otherId` (a defence, unit, Shard or rubble), or null. */
export function ambushSwapProblem(run: TrainingRun, id: number, otherId: number): string | null {
  const why = moveProblem(run, id, 'ambush');
  if (why) return why;
  return swapWith(run, unitPiece(run, id)!, otherId);
}

/** Swap Ambush unit `id` with piece `otherId`, once this build phase. Throws on a problem. */
export function ambushSwap(run: TrainingRun, id: number, otherId: number): void {
  const why = ambushSwapProblem(run, id, otherId);
  if (why) throw new Error(why);
  const t = unitPiece(run, id)!;
  trade(run, t, otherId);
  markMoved(run, id);
  run.log.push(`${t.name} springs an ambush, trading places.`);
}

const towerPiece = (run: TrainingRun, id: number): UnitTower | DefaultTower | undefined => {
  const p = pieceById(run, id);
  return p?.kind === 'unit' || p?.kind === 'default' ? p : undefined;
};

/** The wave from which the run's next tower swap is ready (0: now; none made yet). One for the whole run, not each tower. */
export const swapReadyAt = (run: TrainingRun): number => (run.lastSwap === undefined ? 0 : run.lastSwap + TRAINING.swap.every);

/** Why tower `id` (a crafted unit or a defence) can't make the run's tower swap now, or null. */
export function towerSwapReady(run: TrainingRun, id: number): string | null {
  if (run.phase !== 'build') return 'Towers swap between waves.';
  if (!towerPiece(run, id)) return 'Only a tower swaps.';
  const at = swapReadyAt(run);
  if (run.wave < at) return `The tower swap is used: the next one comes after wave ${at}.`;
  return null;
}

/** Why tower `id` can't swap places with piece `otherId` now, or null. */
export function towerSwapProblem(run: TrainingRun, id: number, otherId: number): string | null {
  return towerSwapReady(run, id) ?? swapWith(run, towerPiece(run, id)!, otherId);
}

/** Swap tower `id` with piece `otherId`: the run's tower swap, back TRAINING.swap.every waves on. Throws on a problem. */
export function towerSwap(run: TrainingRun, id: number, otherId: number): void {
  const why = towerSwapProblem(run, id, otherId);
  if (why) throw new Error(why);
  const t = towerPiece(run, id)!;
  trade(run, t, otherId);
  run.lastSwap = run.wave;
  run.log.push(`${t.name} trades places.`);
}

/** Has unit piece `id` made its Scout or Ambush move this build phase? */
export const hasMoved = (run: TrainingRun, id: number): boolean => !!run.moved?.includes(id);
