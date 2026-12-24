import type { ReactNode } from 'react';
import { TRAINING } from '../../rules/downtimeData';
import { checkWaves, endlessDepth, eventInfo, finalBoss, finalOf, hasChecks, inEndless, lordLine, luckCap, modeHpAt, modeName, nemesisTricks, nexusLines, nextLord, type TrainingRun } from '../../rules/training';
import { Icon, type IconName } from '../Icon';

/** One thing about the run: its name and value, and in small print what it means (a phone has no tooltips). */
function Row({ icon, name, value, children, tone }: { icon: IconName; name: string; value?: ReactNode; children?: ReactNode; tone?: 'red' | 'gold' }) {
  return (
    <div className="training-more-row">
      <Icon name={icon} />
      <span className="grow">
        <span className="training-more-name">{name}{value !== undefined && <> <b style={tone ? { color: `var(--${tone})` } : undefined}>{value}</b></>}</span>
        {children && <span className="training-more-text muted">{children}</span>}
      </span>
    </div>
  );
}

/** All the HUD leaves out, opened by its More button: the buttons used now and then, then how the run stands (best,
 *  luck, the Final, the siege, the mode, the campaign's threat and lords, the nemesis). */
export function HudMore({ run, best, speeds, auto, onAuto, onStats, meter, onMeter }: {
  run: TrainingRun;
  best?: number;
  /** The speed buttons (between waves; during one they are on the HUD). */
  speeds?: ReactNode;
  auto?: boolean;
  onAuto?: () => void;
  onStats?: () => void;
  meter?: boolean;
  onMeter?: () => void;
}) {
  const fin = finalOf(run);
  const nx = run.nexus;
  const lines = nx && nexusLines(nx, !!run.nemesis, fin);
  const ev = nx && eventInfo(nx.event);
  const lord = nx && nextLord(run, run.phase === 'wave' ? run.wave - 1 : run.wave);
  return (
    <div className="training-more small" role="dialog" aria-label="More about this run">
      <div className="training-more-acts">
        {speeds}
        {onStats && <button onClick={onStats} aria-keyshortcuts="B">Tower stats (B)</button>}
        {onMeter && <button className={meter ? 'on' : ''} aria-pressed={!!meter} onClick={onMeter}>Damage meter {meter ? 'on' : 'off'}</button>}
        {auto !== undefined && onAuto && <button className={auto ? 'on' : ''} aria-pressed={auto} onClick={onAuto}>Auto (debug)</button>}
      </div>
      {run.auto && <Row icon="g:death-skull" name="Auto was used" tone="red">Nothing from this run is banked.</Row>}
      <Row icon="g:crossed-swords" name="Waves cleared" value={run.cleared}>{best ? `Your best: ${Math.max(best, run.cleared)}.` : null}</Row>
      <Row icon="g:sparkles" name="Luck" value={`${run.luck}/${luckCap(run)}`}>Better Shard grades in each draft. Raise it in the Shop.</Row>
      {run.finale && (inEndless(run)
        ? <Row icon="g:medal" name="Endless" value={`+${endlessDepth(run)}`}>Victory at the Final wave {fin}. Every wave past it climbs steeper.</Row>
        : (
          <Row icon="g:crown" name="Final wave" value={fin}>
            {run.siege
              ? `It is ${finalBoss(run)}. It cannot fall: hurt it all you can.${hasChecks(run.siege) ? ` Damage checks: waves ${checkWaves(run.siege).join(', ')}.` : ''}`
              : `Slay ${finalBoss(run)} with the base standing for a Victory.`}
          </Row>
        ))}
      {run.siege && <Row icon="g:castle" name="Weekly Siege" value={run.siege}>The same enemies for everyone this week, on your own terrain and drafts. Score: damage to the Final boss, or the wave reached.</Row>}
      {run.mode && (
        <Row icon="g:death-skull" name="Mode" value={modeName(run.mode)} tone={run.mode === 'insane' ? 'red' : 'gold'}>
          Enemy wounds ×{modeHpAt(run, run.wave || 1).toFixed(1)} now, up to ×{run.modeHp ?? 1} by wave {TRAINING.modes.rampTo}.{run.siege ? ' Its own siege boards and bigger rewards.' : ''} Its own feats.
        </Row>
      )}
      {nx && lines && (
        <Row icon="g:death-skull" name="Threat" value={nx.threat} tone={nx.threat ? 'red' : undefined}>
          {[lines.threat, ...lines.affixes, lines.event].filter(Boolean).map((l, i) => <span key={i} className="training-more-line">{l}</span>)}
          {ev && !ev.effect && <span className="training-more-line">{ev.name} is only flavour here.</span>}
        </Row>
      )}
      {lord && <Row icon="g:crown" name={`Wave ${lord.wave}:`} value={lord.lord.name}>{lordLine(lord.lord, lord.wave)}</Row>}
      {run.nemesis && !run.nemesis.slain && run.wave <= TRAINING.shared.nemesis.wave && (
        <Row icon="g:crown" name={`Wave ${TRAINING.shared.nemesis.wave}:`} value={run.nemesis.name} tone="red">
          Your Sortie nemesis leads it. {nemesisTricks(run.nemesis).map((t) => `${t.name}: ${t.text}`).join(' ')}
        </Row>
      )}
    </div>
  );
}
