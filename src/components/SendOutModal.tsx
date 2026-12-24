import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../model/store';
import { uid } from '../model/factory';
import { downtimeBlocks } from '../model/downtime';
import type { Campaign, Force, Sector, UnitTaskKind } from '../model/types';
import { unitName } from '../rules/battle';
import { levelForXp, xpShown } from '../rules/engine';
import { currentRound } from '../rules/nexus';
import { EXPEDITION, GARRISON, MENTORING, PROJECT_DIE, PROJECTS, RECON } from '../rules/downtimeData';
import { EXPEDITION_SITES } from '../rules/expeditionSites';
import { sightMap } from '../rules/fog';
import { hasWork } from '../rules/greatWorks';
import { hexDistance, isPlaced } from '../rules/hexmap';
import { expeditionNames, expeditionSite, expeditionsAllowed, expeditionsLeft, rewardText, scanSite, setOut, shareOf, squadBonus, startExpedition } from '../rules/downtime';
import { bankRoom } from '../rules/production';
import {
  TASK_NAMES, activeProject, busyReason, garrison, garrisonNow, garrisonPoints, mentor, mentorProblem, mentorXp, projectById, projectProblem,
  projectRewardText, reconArea, reconTargets, scout, workProject, worldsOf,
} from '../rules/tasks';
import { CarryNote } from './CarryNote';
import { StartBar } from './GameFrame';
import { GameRules } from './GameRules';
import { Modal, toast } from './ui';
import { useSetTask } from './unitTask';
import { play, warm } from '../sound/sound';

type TaskKind = Exclude<UnitTaskKind, 'sortie'>;
export type Job = 'expedition' | TaskKind;

const JOB_NAMES: Record<Job, string> = { expedition: 'Expedition', mentor: TASK_NAMES.mentor, project: TASK_NAMES.project, recon: TASK_NAMES.recon, garrison: TASK_NAMES.garrison };
/** How many units each job takes at most. */
const SEATS: Record<Job, number> = { expedition: EXPEDITION.squadMax, mentor: 2, project: 1, recon: 1, garrison: 1 };

const JOB_DESC: Record<Job, string> = {
  expedition: `Up to ${EXPEDITION.squadMax} units face ${EXPEDITION.encounters} encounters in the Nexus. After each, head home with the haul or press on.`,
  mentor: `A veteran teaches a lower-level unit of its category. The pupil gains +${MENTORING.xpPerLevel} XP per mentor level. Both units are busy.`,
  project: `Add D${PROJECT_DIE} progress to a world's Project (1 per world). It pays out at its goal.`,
  recon: `Scout a sector up to ${RECON.range} hexes from your sectors or detachments. It and its neighbors stay in sight for ${RECON.rounds} rounds.`,
  garrison: `Guard one of your worlds. A garrison worth at least half a Marauder band's Supply throws it back. A smaller one halves the theft. Each unit earns +${GARRISON.raidXp} XP per raid.`,
};

/** The one window for sending units out: pick the job, then the units. Each unit takes one job a round. */
export default function SendOutModal({ force, c, job: first, onClose }: { force: Force; c: Campaign; job: Job; onClose: () => void }) {
  const { state, updateForce } = useStore();
  const setTask = useSetTask();
  const factionId = force.nexus?.factionId ?? '';
  const [job, setJob] = useState<Job>(first);
  useEffect(() => { warm(); }, []);
  const [picks, setPicks] = useState<string[]>([]);
  const [sectorId, setSectorId] = useState('');
  const [projectId, setProjectId] = useState(PROJECTS[0].id);
  const [done, setDone] = useState<string | null>(null);

  // Comatose units are listed too, greyed out with the reason; the fallen are gone.
  const units = force.units.filter((u) => u.status !== 'removed');
  // A unit that stopped being free since it was picked (another device, another window) drops out of the pick.
  const picked = picks.flatMap((id) => units.filter((u) => u.id === id && u.status === 'active' && !busyReason(force, c, id)));
  const seats = SEATS[job];
  const left = expeditionsLeft(force, state.forces, c);
  const scan = force.nexus?.expeditionScan;
  const site = scan ? expeditionSite(scan) : undefined;
  const bonus = squadBonus(picked);
  // The higher level of a Mentoring pair teaches.
  const [teacher, pupil] = [...picked].sort((a, b) => levelForXp(b.xp) - levelForXp(a.xp));
  const unit = picked[0];
  const worlds = worldsOf(c, factionId);
  const targets = job === 'recon' ? reconTargets(c, factionId) : [];
  const sector = c.sectors.find((s) => s.id === sectorId);
  // A sector nobody of yours has seen keeps its name to itself: only how far out it is.
  const sight = useMemo(() => sightMap(c, factionId), [c, factionId]);
  const home = c.sectors.find((s) => s.type === 'home' && s.owner === factionId);
  const placeName = (s: Sector) => (sight(s) !== 'hidden' ? `${s.name} · sees ${reconArea(c, s).length} sectors`
    : `Uncharted space${home && isPlaced(home) && isPlaced(s) ? `, ${hexDistance(home, s)} hexes from your home` : ''}`);
  const on = job === 'project' && sector ? activeProject(sector) : undefined;
  // One project per world: a world with one under way takes more work on it.
  const pid = on ? on.id : projectId;

  const pickJob = (j: Job) => {
    setJob(j);
    setSectorId('');
    setPicks((p) => p.slice(0, SEATS[j]));
  };
  const toggle = (id: string) =>
    setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : seats === 1 ? [id] : [...p.filter((x) => picked.some((u) => u.id === x)), id]));

  /** Why this unit can't be ticked for this job now. */
  const why = (id: string): string | undefined => {
    if (units.find((x) => x.id === id)?.status === 'comatose') return 'Comatose: sits out the next battle.';
    const busy = busyReason(force, c, id);
    if (busy) return busy;
    if (seats === 1 || picks.includes(id)) return undefined;
    if (picked.length >= seats) return job === 'mentor' ? 'A mentor and one pupil are already picked.' : `The squad is full (${seats} units).`;
    const other = job === 'mentor' ? picked[0] : undefined;
    if (!other) return undefined;
    const u = units.find((x) => x.id === id)!;
    if (u.category !== other.category) return `A mentor teaches its own category (${other.category}).`;
    return levelForXp(u.xp) === levelForXp(other.xp) ? `Same level as ${unitName(other)}.` : undefined;
  };

  // Why the job can't start yet, or null when it can.
  const problem =
    job === 'expedition'
      ? force.nexus?.run ? 'An Expedition is already under way. Resume it from the force page.'
      : !left ? downtimeBlocks(force, c, state.forces).expedition ?? 'Your faction has no Expeditions left this round.'
        : site && !picked.length ? 'Pick at least one unit.' : null
      : !unit ? 'Choose a unit.'
      : (job === 'project' || job === 'garrison') && !worlds.length ? 'Your faction holds no worlds yet, so there is none to work on or guard.'
      : job === 'recon' && !targets.length ? 'Nothing is in range to scout yet.'
      : job === 'mentor' ? mentorProblem(teacher, pupil)
      : job === 'project' ? projectProblem(sector, pid, factionId)
      : !sector ? 'Choose a sector.'
      : null;

  const busyNames = job === 'expedition' ? '' : picked.slice(0, seats).map(unitName).join(' and ');
  const warning = busyNames && `${busyNames} can't take another job for the rest of round ${currentRound(c)}, and fight${picked.length > 1 ? '' : 's'} Battle-Worn (-1 Quality and -1 Defense) in a table or quick battle.`;

  const start = () => {
    if (problem) return;
    if (job === 'expedition') {
      if (!site) {
        updateForce(force.id, (d) => { if (d.nexus) d.nexus.expeditionScan ??= scanSite(); });
        return;
      }
      const squad = picked.map((u) => u.id);
      const run = startExpedition(site.id, squad, Math.random, expeditionNames(force, c, squad));
      updateForce(force.id, (d) => setOut(d, c, run));
      play('march');
      return;
    }
    // The "Busy all round" warning is on screen next to the button, so there's no second confirm.
    const summary = setTask(force.id, (f, cc, date) => (job === 'mentor' ? mentor(f, cc, teacher.id, pupil.id, date, uid)
      : job === 'project' ? workProject(cc, f, unit.id, sectorId, pid, date, uid)
      : job === 'recon' ? scout(cc, f, unit.id, sectorId, date, uid)
      : garrison(cc, f, unit.id, sectorId, date, uid)));
    if (summary === undefined) return;
    setDone(summary);
    toast(`${TASK_NAMES[job]} set.`);
  };

  if (done) {
    return (
      <Modal title="Send units out" onClose={onClose} footer={<button className="primary" onClick={onClose}>Done</button>}>
        <p className="small panel"><b>Recorded on {force.name}:</b> {done}</p>
        <p className="muted small">The unit{job === 'mentor' ? 's are' : ' is'} busy until the round ends, and Battle-Worn (-1 Quality and -1 Defense) in a table or quick battle.</p>
      </Modal>
    );
  }

  const def = projectById(pid);
  const g = job === 'garrison' && sector ? garrisonNow(c, sector) : undefined;

  return (
    <Modal
      title="Send units out"
      onClose={onClose}
      wide
      footer={
        <StartBar label={job !== 'expedition' ? 'Set task' : site ? 'Set out' : 'Scan'} onStart={start} disabled={!!problem} why={problem ?? undefined}>
          <button onClick={onClose}>Cancel</button>
        </StartBar>
      }
    >
      <div className="fields">
        <div className="span-all row send-jobs" role="radiogroup" aria-label="Job">
          {(Object.keys(JOB_NAMES) as Job[]).map((j) => (
            <button key={j} role="radio" aria-checked={job === j} className={job === j ? 'on tap' : 'tap'} onClick={() => pickJob(j)}>{JOB_NAMES[j]}</button>
          ))}
        </div>
        <p className="span-all muted small" style={{ margin: 0 }}>{job === 'recon' && hasWork(c, force.nexus?.factionId, 'deepArray') ? `Scout any sector on the map, with your Deep Array. It and its neighbors stay in sight for ${RECON.rounds} rounds.` : JOB_DESC[job]}</p>

        {job === 'expedition' && (
          <>
            <div className="span-all row small">
              <span className="grow muted">{left} of {expeditionsAllowed(force, c)} Expeditions left for your faction this round.</span>
              <GameRules game="expedition" />
            </div>
            {site ? (
              <p className="span-all small" style={{ margin: 0 }}>
                <span className="muted">The scan found:</span> <b>{site.name}</b> <span className="tag" data-tip="Locked in until an Expedition there comes home.">Locked in</span>
                {' '}{site.desc} <span className="muted">Make it all the way: {rewardText(site.finish.reward)} for a full squad.</span>
              </p>
            ) : (
              <p className="span-all muted small" style={{ margin: 0 }}>
                Scan the Nexus to find where to go: one of {EXPEDITION_SITES.length} sites, at random. The site stays locked in until an Expedition there comes home, so you can't scan again to pick another.
              </p>
            )}
            <p className="span-all muted small" style={{ margin: 0 }}>
              Deeper pays more, but each failed roll raises the ambush danger. Each unit that comes home unhurt carries back 1/{EXPEDITION.squadMax} of what the squad finds, so a smaller squad, or one with hurt units, leaves the rest behind (XP goes to every unit in full).
              {' '}Checks roll 1–4 dice. Every roll gets +1 per unit after the first and +1 per {EXPEDITION.levelsPerBonus} squad levels (max +{EXPEDITION.bonusCap}).
            </p>
            {/* Same test as depositNearest: Materials only bank where there's room, so with none they're lost. */}
            {(!force.nexus || bankRoom(c, factionId) <= 0) && <p className="span-all small warn-text" style={{ margin: 0 }}>No bank: any Materials found are lost.</p>}
          </>
        )}

        {(job === 'project' || job === 'garrison') && (
          <label className="field span-all">
            World
            <select value={sectorId} onChange={(e) => setSectorId(e.target.value)}>
              <option value="">{worlds.length ? '— choose —' : 'Your faction holds no worlds'}</option>
              {worlds.map((s) => {
                const p = activeProject(s);
                const gg = garrisonNow(c, s);
                const note = job === 'project' ? (p ? ` · ${projectById(p.id)?.name} ${p.progress}/${projectById(p.id)?.goal}` : '')
                  : gg ? ` · ${garrisonPoints(gg)} pts on guard` : '';
                return <option key={s.id} value={s.id}>{s.name}{note}</option>;
              })}
            </select>
          </label>
        )}

        {job === 'project' && (
          <>
            <label className="field span-all">
              Project
              <select value={pid} disabled={!!on} onChange={(e) => setProjectId(e.target.value)}>
                {PROJECTS.map((p) => <option key={p.id} value={p.id}>{p.name} · goal {p.goal} · {projectRewardText(p)}</option>)}
              </select>
            </label>
            {on
              ? <p className="span-all small" style={{ margin: 0 }}>Under way on {sector!.name}: <b>{on.progress}/{projectById(on.id)?.goal}</b>. 1 project per world, so this unit works on it.{on.log.length > 0 && <span className="muted"> {on.log.join(' · ')}</span>}</p>
              : def && <p className="span-all muted small" style={{ margin: 0 }}>{def.desc}</p>}
          </>
        )}

        {job === 'recon' && (
          <label className="field span-all">
            Sector to scout
            <select value={sectorId} onChange={(e) => setSectorId(e.target.value)}>
              <option value="">{targets.length ? '— choose —' : 'Nothing in range: place sectors on the map'}</option>
              {targets.map((s) => <option key={s.id} value={s.id}>{placeName(s)}</option>)}
            </select>
          </label>
        )}

        <div className="span-all small">
          <div className="muted">
            {job === 'mentor' ? 'Pick the mentor and the pupil' : job === 'expedition' ? `Squad (${picked.length}/${seats})` : 'Pick a unit'}
            {job === 'expedition' && picked.length > 0 && <> · <b>+{bonus}</b> to every roll</>}
          </div>
          {job === 'expedition' && site && picked.length > 0 && <CarryNote carrying={picked.length} why={picked.length < seats ? `only ${picked.length} unit${picked.length > 1 ? 's' : ''} picked` : ''} example={`making it all the way brings home ${rewardText(shareOf(picked.length, site.finish.reward))}`} />}
          {!units.length && <p className="empty">No active units.</p>}
          <div className="mission-pick">
            {units.map((u) => {
              const no = why(u.id);
              const ticked = picked.some((x) => x.id === u.id);
              return (
                <label key={u.id} className={`shop-item${ticked ? ' selected' : ''}${no ? ' disabled' : ''}`}>
                  <input type={seats === 1 ? 'radio' : 'checkbox'} name="send-unit" checked={ticked} disabled={!!no} onChange={() => toggle(u.id)} />
                  <div className="grow">
                    <b>{unitName(u)}</b> <span className="muted small">{u.category} · level {levelForXp(u.xp)}{job === 'mentor' ? ` · ${xpShown(u.xp)} XP` : ''} · {u.points} pts</span>
                    {no && <span className="send-why">{no}</span>}
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {job === 'mentor' && picked.length === 2 && !problem && <p className="span-all small" style={{ margin: 0 }}>{unitName(teacher)} teaches: {unitName(pupil)} gains <b>+{mentorXp(teacher)} XP</b>.</p>}
        {job === 'garrison' && sector && (
          <p className="span-all small" style={{ margin: 0 }}>
            {g ? `${garrisonPoints(g)} pts already on guard (${g.units.map((x) => x.name).join(', ')}).` : 'No garrison there yet.'}
            {unit && <> With {unitName(unit)}: <b>{(g ? garrisonPoints(g) : 0) + unit.points} pts</b>, throws back a band of up to {Math.floor(((g ? garrisonPoints(g) : 0) + unit.points) / GARRISON.holdShare)} Supply.</>}
          </p>
        )}
        {warning && (
          <p className="span-all small panel" style={{ margin: 0, borderColor: 'var(--warn)' }}>
            <b className="warn-text">Busy all round.</b> {warning}
          </p>
        )}
      </div>
    </Modal>
  );
}
