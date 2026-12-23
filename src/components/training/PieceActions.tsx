import { TRAINING } from '../../rules/downtimeData';
import {
  buyLevel, defaultUpgradeCost, defaultUpgradeProblem, hasMoved, levelCost, levelProblem, towerSwapReady, upgradeDefault,
  type DefaultTower, type TrainingRun, type UnitTower,
} from '../../rules/training';
import { Icon } from '../Icon';
import { act } from './act';
import { creditsWhy } from './creditsWhy';
import { play } from '../../sound/sound';

/** A Scout move (to an open spot), an Ambush swap or a tower swap (with another piece), picked on the map. */
export type MoveRule = 'scout' | 'ambush' | 'swap';

export interface PieceActionsProps {
  run: TrainingRun;
  piece: UnitTower | DefaultTower;
  onChange: () => void;
  /** Start a Scout move or Ambush swap: the shell then waits for a tap on the map. */
  onMove?: (rule: MoveRule) => void;
}

const L = TRAINING.levels;
const U = TRAINING.defaults.upgrade;
export const LEVEL_TEXT = `Each level: +1 Tough (longer holds), +${L.dmg} damage a hit (+${L.meleeDmg} in melee), ${Math.round(L.rate * 100)}% faster, +${L.range} cell of range.`;
const UPGRADE_FX = `+${Math.round(U.dmg * 100)}% damage and +${U.reach} cell of reach`;
const UPGRADE_TEXT = `Once, between waves: ${UPGRADE_FX}.`;
const SWAP_TEXT = `Swap places with another tower, Shard or rubble. One swap for your whole army every ${TRAINING.swap.every} waves; the route must stay open.`;

/** A tower's swap button: the run's one tower swap, every TRAINING.swap.every waves. */
function SwapButton({ run, piece, onMove }: { run: TrainingRun; piece: UnitTower | DefaultTower; onMove?: (rule: MoveRule) => void }) {
  const why = towerSwapReady(run, piece.id);
  return <button disabled={!!why || !onMove} data-tip={why ?? SWAP_TEXT} onClick={() => onMove?.('swap')}>Swap</button>;
}

/** The buttons on a piece's card: a unit's level up and its Scout / Ambush move, or a defence's one upgrade. */
export function PieceActions({ run, piece, onChange, onMove }: PieceActionsProps) {
  if (run.phase === 'over') return null;
  if (piece.kind === 'default') {
    if (piece.upgraded) return <div className="training-info-actions muted"><Icon name="g:upgrade" /> Upgraded: {UPGRADE_FX} <SwapButton run={run} piece={piece} onMove={onMove} /></div>;
    const why = creditsWhy(defaultUpgradeProblem(run, piece.id), defaultUpgradeCost(piece), run.credits);
    return (
      <div className="training-info-actions">
        <button disabled={!!why} data-tip={why ?? UPGRADE_TEXT} onClick={() => { if (act(() => upgradeDefault(run, piece.id), onChange)) play('merge'); }}>
          <Icon name="g:upgrade" /> Upgrade · <Icon name="g:two-coins" /> {defaultUpgradeCost(piece)}
        </button>
        <SwapButton run={run} piece={piece} onMove={onMove} />
        <span className="training-info-fx muted">{why ?? UPGRADE_TEXT}</span>
      </div>
    );
  }
  const capped = piece.up >= piece.cap;
  const why = creditsWhy(levelProblem(run, piece.id), levelCost(piece), run.credits);
  const moveWhy = run.phase !== 'build' ? 'Units move between waves.' : hasMoved(run, piece.id) ? `${piece.name} has already moved this build phase.` : null;
  const move = (rule: MoveRule, label: string, tip: string) => (
    <button disabled={!!moveWhy || !onMove} data-tip={moveWhy ?? tip} onClick={() => onMove?.(rule)}>{label}</button>
  );
  return (
    <div className="training-info-actions">
      {capped ? <span className="muted">Max level ({piece.cap})</span> : (
        <button className={why ? '' : 'primary'} disabled={!!why} data-tip={why ?? LEVEL_TEXT} onClick={() => { if (act(() => buyLevel(run, piece.id), onChange)) play('level'); }}>
          <Icon name="g:upgrade" /> Level up · <Icon name="g:two-coins" /> {levelCost(piece)}
        </button>
      )}
      {piece.scout && move('scout', 'Scout move', 'Scout: move it to any open spot, once a build phase. The route must stay open.')}
      <SwapButton run={run} piece={piece} onMove={onMove} />
      {piece.ambush && move('ambush', 'Ambush swap', 'Ambush: swap places with another defence, Shard or rubble, once a build phase. The route must stay open.')}
      {!capped && <span className="training-info-fx muted">{why ?? LEVEL_TEXT}</span>}
    </div>
  );
}
