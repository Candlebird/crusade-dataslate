import { useEffect, useMemo, useRef } from 'react';
import { TRAINING, TRAINING_ENEMIES, TRAINING_ENEMY_BLURBS, type TrainingEnemyKind } from '../../rules/downtimeData';
import { nextRound, previewGroups, previewWave, type NextRound, type PreviewGroup, type TrainingRun } from '../../rules/training';
import { foeCount, foeWeak } from '../../rules/training/brief';
import { Tip } from '../Tooltip';
import { woundsText } from './WavePreview';
import { bossGlow, enemyShape, flyerWings } from './drawLive';

/** A wave's enemy as drawn on the map: its shape and colour, the gold rim of an elite, a flyer's wings, a boss's glow. */
function MarkIcon({ kind, elite, flies, boss }: { kind: TrainingEnemyKind; elite: boolean; flies: boolean; boss: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const d = TRAINING_ENEMIES[kind];
    ctx.clearRect(0, 0, 48, 48);
    const r = boss ? 11 : 12;
    const y = flies ? 30 : 25;
    if (boss) bossGlow(ctx, 24, y, r);
    if (flies) flyerWings(ctx, 24, y, r * 0.75);
    enemyShape(ctx, d.shape, 24, y, flies ? r * 0.8 : r, 0, d.color, elite);
  }, [kind, elite, flies, boss]);
  return <canvas ref={ref} width={48} height={48} style={{ width: 24, height: 24 }} aria-hidden />;
}

/** One enemy kind's numbers in the next wave: count, wounds, speed, Defense, armour and what a leak costs the base. */
function StatRow({ g }: { g: PreviewGroup }) {
  const d = TRAINING_ENEMIES[g.kind];
  const speed = Math.round(d.speed * TRAINING.walkMul * 10) / 10;
  const boss = d.spawn === 'boss';
  return (
    <div className="training-next-kind">
      <span className="training-next-name">
        <MarkIcon kind={g.kind} elite={g.elites > 0} flies={g.flies} boss={boss} />
        <b>{d.name}</b> <span className="muted">×{g.n}{g.flies ? ' · flies' : ''}{g.elites ? ` · ${g.elites} elite` : ''}</span>
      </span>
      <span className="training-next-stats">
        <span>Wounds <b>{woundsText(g.hp)}</b></span>
        <span>Speed <b>{speed}</b> cells/s</span>
        <span>Defense <b>{d.defense}+</b></span>
        {d.armor ? <span>Armour <b>{d.armor}</b></span> : null}
        <span>Costs the base <b>{d.leak}</b>{g.elites ? <span className="muted"> (elite {Math.max(d.leak, TRAINING.leak.elite)})</span> : null}</span>
      </span>
      {foeWeak(g.kind, g.flies) && <span className="training-next-line">{foeWeak(g.kind, g.flies)}</span>}
    </div>
  );
}

/** The next wave's popover: each kind's numbers, then one line each on what it does (its tricks, the boss's, the
 *  campaign's affixes). */
function WaveStats({ nr, groups }: { nr: NextRound; groups: PreviewGroup[] }) {
  return (
    <span className="training-next-pop">
      <b>Wave {nr.wave}</b>
      {groups.map((g) => <StatRow key={g.kind} g={g} />)}
      {nr.lines.map((l, i) => <span key={i} className="training-next-line">{l}</span>)}
    </span>
  );
}

/** The HUD's next-wave icons: its kind (and its boss), as drawn on the map. Hover, focus or tap opens a popover under
 *  them with each one's numbers and tricks. */
export function NextRoundIcon({ run }: { run: TrainingRun }) {
  // As the wave preview: a copy of the dice, so only a new wave (or a load) changes it.
  const plans = useMemo(() => previewWave(run), [run, run.wave, run.rng]);
  const nr = useMemo(() => nextRound(run, plans), [run, plans]);
  const groups = useMemo(() => previewGroups(plans), [plans]);
  if (!nr) return null;
  const lone = nr.kind === 'lord';
  return (
    <Tip place="below" content={<WaveStats nr={nr} groups={groups} />}>
      <span
        className="training-fact training-next"
        tabIndex={0}
        role="img"
        aria-label={`Next wave ${nr.wave}: ${groups.map((g) => `${g.n} ${TRAINING_ENEMIES[g.kind].name}`).join(', ')}${nr.boss ? `, boss ${nr.boss}` : ''}`}
      >
        <MarkIcon kind={nr.kind} elite={nr.elite} flies={nr.flies} boss={lone} />
        {nr.boss && !lone && <MarkIcon kind="lord" elite={false} flies={nr.bossFlies} boss />}
        <span className="training-next-what">
          <span className="training-fact-lbl">Next</span>{' '}
          <b>{lone ? nr.boss?.replace(/^the /, '') : foeCount(nr.kind, groups.find((g) => g.kind === nr.kind)?.n ?? 0)}</b>
          {nr.flies && <span className="training-next-fly"> fly</span>}
          {nr.boss && !lone && <span className="training-next-boss"> + boss</span>}
        </span>
      </span>
    </Tip>
  );
}

/** During a wave, in the same place: how many enemies are left and how many got through. Tap for what is out there. */
export function WaveNowIcon({ run }: { run: TrainingRun }) {
  const left = run.enemies.length + run.queue.length;
  const kinds = new Map<TrainingEnemyKind, { n: number; elite: boolean; flies: boolean }>();
  for (const e of [...run.enemies, ...run.queue]) {
    const k = kinds.get(e.kind) ?? { n: 0, elite: false, flies: e.flies };
    k.n += 1;
    k.elite ||= !!e.elite;
    kinds.set(e.kind, k);
  }
  const boss = (k: TrainingEnemyKind) => TRAINING_ENEMIES[k].spawn === 'boss';
  const [lead] = [...kinds].sort((a, b) => b[1].n - a[1].n);
  const pop = (
    <span className="training-next-pop">
      <b>Wave {run.wave}: {left} left{run.leaked ? `, ${run.leaked} got through` : ''}</b>
      {[...kinds].map(([k, g]) => (
        <span key={k} className="training-next-kind">
          <span className="training-next-name"><MarkIcon kind={k} elite={g.elite} flies={g.flies} boss={boss(k)} /> <b>{TRAINING_ENEMIES[k].name}</b> <span className="muted">×{g.n}{g.flies ? ' · flies' : ''}</span></span>
          <span className="training-next-line">{TRAINING_ENEMY_BLURBS[k]}</span>
          {foeWeak(k, g.flies) && <span className="training-next-line">{foeWeak(k, g.flies)}</span>}
        </span>
      ))}
    </span>
  );
  return (
    <Tip place="below" content={pop}>
      <span className="training-fact training-next" tabIndex={0}>
        {lead && <MarkIcon kind={lead[0]} elite={lead[1].elite} flies={lead[1].flies} boss={boss(lead[0])} />}
        <span className="training-next-what"><b>{left} left</b>{run.leaked > 0 && <span className="training-next-through"> · {run.leaked} got through</span>}</span>
      </span>
    </Tip>
  );
}
