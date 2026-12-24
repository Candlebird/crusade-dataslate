import type { TrainingRun } from '../../rules/training';
import { Icon } from '../Icon';

/** How the last wave went: what got through and why, or that nothing did and who did the most (waveReport.ts). */
export function WaveLine({ run }: { run: TrainingRun }) {
  const r = run.report;
  // (An older version of the app can play a run on without writing one: a line from an earlier wave says nothing now.)
  if (!r?.text || r.w !== run.wave) return null;
  const bad = r.through.length > 0 || !!r.other;
  return (
    <div className={`training-waveline small${bad ? ' bad' : ''}`} role="status">
      <Icon name={bad ? 'g:castle' : 'g:check-mark'} />
      <span><b>{r.text}</b>{r.why && <> {r.why}</>}</span>
    </div>
  );
}
