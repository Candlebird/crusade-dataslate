import type { Side } from '../../rules/skirmish/data';
import { GameFrame } from '../GameFrame';
import { ResultPage } from '../ResultPage';

/** The end of a duel, over the field: the same result page every game has. */
export function DuelResult({ game, over, mine, names, how, last, onSeeField, onWatch, watch = 'Watch the last round', onClose }: {
  game: string;
  over: Side | 'draw';
  /** Sides this device plays (both, passing the phone). */
  mine: Side[];
  names: Record<Side, string>;
  /** One sentence saying how it ended. */
  how: string;
  /** How the last round or turn went. */
  last?: string;
  onSeeField: () => void;
  onWatch?: () => void;
  /** What the button that plays the end again says. */
  watch?: string;
  onClose: () => void;
}) {
  const solo = mine.length === 1;
  const won = solo && over === mine[0];
  const title = over === 'draw' ? 'Draw' : !solo ? `${names[over]} wins` : won ? 'Victory' : 'Defeat';
  const tone = over === 'draw' ? 'draw' : !solo ? 'plain' : won ? 'win' : 'loss';
  return (
    <div className="duel-result">
      <GameFrame title={game} onBack={onClose} backTip="Leave" result={
        <ResultPage title={title} tone={tone} outcome={how} details={last ? [{ title: 'The last round', body: <p className="small">{last}</p> }] : undefined}
          actions={<>
            <button onClick={onSeeField}>See the field</button>
            {onWatch && <button onClick={onWatch}>{watch}</button>}
            <button className="primary" onClick={onClose}>Done</button>
          </>}>
          <p className="muted small">These are for fun and earn no XP.</p>
        </ResultPage>
      } />
    </div>
  );
}
