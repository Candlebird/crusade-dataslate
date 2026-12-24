import { TRAINING_ENEMIES } from '../../rules/downtimeData';
import { leakCost, type Enemy } from '../../rules/training';
import { foeBrief } from '../../rules/training/brief';
import { BriefLines } from './PieceInfo';
import { EnemyIcon } from './WavePreview';

/** An enemy tapped during a wave, in short: what it does, how strong it is, what it is weak at. */
export function FoeInfo({ foe, onClose }: { foe: Enemy; onClose: () => void }) {
  const d = TRAINING_ENEMIES[foe.kind];
  return (
    <div className="panel training-info small">
      <div className="row">
        <EnemyIcon def={d} elite={!!foe.elite} />
        <b className="grow">{d.name}{foe.elite && <span className="muted"> · elite</span>}{foe.flies && <span className="muted"> · flies</span>}</b>
        <button className="ghost small" onClick={onClose} aria-label="Deselect">×</button>
      </div>
      <BriefLines brief={foeBrief(foe, leakCost(foe))} />
    </div>
  );
}
