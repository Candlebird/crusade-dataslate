import { useState } from 'react';
import { WornTag } from './Tags';
import { useStore } from '../model/store';
import { nowIso, uid } from '../model/factory';
import type { Force } from '../model/types';
import { go, href } from '../route';
import { unitName } from '../rules/battle';
import { battlePoints } from '../rules/engine';
import { currentRound, unitsUsed } from '../rules/nexus';
import { beforePatrol, patrolPays, startPatrol, turnBackPatrol, type PatrolSighting } from '../rules/patrol';
import { rollAdvancedMission, type MissionDef } from '../rules/missions';
import { patrolBattle } from '../rules/tracker';
import { echoesBook, randomEchoes } from '../rules/echoForce';
import { ECHOES } from '../rules/nexusData';
import { SOLO_PATROL } from '../rules/downtimeData';
import { rollPatrolEnemy } from '../rules/downtime';
import { GameFrame, StartBar } from './GameFrame';
import { GameRules } from './GameRules';
import { ResultPage } from './ResultPage';
import { Empty, confirmAction, toast } from './ui';
import { localDate } from '../model/date';

/**
 * Send up to 500 pts of one force out on a Solo patrol. It meets a 400–700 pts enemy, and the player fights it or turns
 * back. The patrol is used up, and what it met saved, the moment it leaves: reopening shows the same enemy.
 */
export default function PatrolModal({ force, mission, onClose }: { force: Force; mission?: MissionDef; onClose: () => void }) {
  const { state, current, update, updateForce } = useStore();
  const c = state.campaign;
  const linked = !!(c && force.nexus && c.factions.some((x) => x.id === force.nexus!.factionId));
  // A patrol already out, waiting to be fought or turned down.
  const found = force.patrolSighting;
  // Its own units aren't Battle-Worn for this fight.
  const used = linked ? unitsUsed(beforePatrol(force, c), c) : [];
  const done = linked && force.nexus!.patrolRound === currentRound(c!);
  // Whether turning back from the patrol that is out (or the next one sent) pays its XP.
  const pays = found ? !found.unpaid : patrolPays(force, linked ? c : undefined, localDate());
  const when = linked ? 'this round' : 'today';
  const active = force.units.filter((u) => u.status === 'active');
  const [chosen, setPicked] = useState<string[]>([]);
  const picked = found ? found.unitIds : chosen;
  /** Who turned back, and from what, once that is saved. */
  const [back, setBack] = useState<{ names: string[]; from: PatrolSighting } | null>(null);
  const points = active.filter((u) => picked.includes(u.id)).reduce((n, u) => n + u.points, 0);
  const book = echoesBook(state.books);

  const setOut = () => {
    if (done && !confirmAction(`${force.name} already recorded a patrol this round. Send another anyway? Turning back from it pays no XP.`)) return;
    const enemy = rollPatrolEnemy();
    const met = { points: enemy, mission: mission ?? rollAdvancedMission(), echoes: book ? randomEchoes(book, enemy) : undefined, unitIds: picked, date: localDate() };
    updateForce(force.id, (d) => startPatrol(d, linked ? c : undefined, met));
  };

  const fight = () => {
    if (!found) return;
    if (state.battle && !confirmAction('A battle is already in progress. Replace it with this patrol?')) return;
    update((s) => void (s.battle = patrolBattle(found.mission, uid(), nowIso(), beforePatrol(force, s.campaign), picked, s.settings, found.echoes, linked ? s.campaign : undefined)));
    updateForce(force.id, (d) => void delete d.patrolSighting);
    onClose();
    go(href.tracker());
  };

  const names = active.filter((u) => picked.includes(u.id)).map(unitName);

  /** Turning back saves what it pays straight away, once; returns the line to show. */
  const turnBack = () => {
    const met = current().forces.find((x) => x.id === force.id)?.patrolSighting;
    if (!met) return;
    let summary = '';
    updateForce(force.id, (d) => void (summary = turnBackPatrol(d, localDate(), uid)));
    setBack({ names, from: met });
    return summary;
  };

  // Leaving once the enemy is in sight is turning back.
  const leave = () => {
    if (found) toast(turnBack() ?? '');
    onClose();
  };

  const theirs = (s: PatrolSighting) => s.echoes && (
    <ul>
      {s.echoes.map((u) => <li key={u.id}>{unitName(u)} <span className="muted">{u.points} pts</span></li>)}
    </ul>
  );

  const start = !found && !back && (
    <>
      <p>
        Take up to {SOLO_PATROL.points} pts out to find a {SOLO_PATROL.enemyMin}–{SOLO_PATROL.enemyMax} pts force of the {ECHOES.name}.
        Fight it against the AI for the usual participation and kill XP and {SOLO_PATROL.rp} RP (no reward rolls), or turn back for +{SOLO_PATROL.declineXp} XP per unit.
        {linked ? " The patrol counts as this round's as soon as it leaves." : ''}
      </p>
      {done && <p className="warn-text">{force.name} already sent a patrol this round.</p>}
      {!pays && <p className="warn-text">Turning back pays no more XP {when}.</p>}
      {used.length > 0 && <p className="muted small">Units that already fought this round can go again, Battle-Worn: -1 Quality and -1 Defense.</p>}
      {active.length === 0 && <Empty>No active units.</Empty>}
      <div className="mission-pick">
        {active.map((u) => {
          const on = picked.includes(u.id);
          const spent = used.includes(u.id);
          const over = !on && points + u.points > SOLO_PATROL.points;
          const bp = battlePoints(u, state.settings);
          return (
            <label key={u.id} className={`shop-item${on ? ' selected' : ''}${over ? ' disabled' : ''}`}
              data-tip={over ? `Too big: the patrol would go over ${SOLO_PATROL.points} pts` : undefined}>
              <input type="checkbox" checked={on} disabled={over} onChange={() => setPicked(on ? picked.filter((x) => x !== u.id) : [...picked, u.id])} />
              <div className="grow">
                <b>{unitName(u)}</b> <span className="muted small">{u.points} pts{bp ? ` · ${bp} BP` : ''}</span>
                {spent && <> <WornTag /></>}
              </div>
            </label>
          );
        })}
      </div>
      {!book && <p className="muted small">Load the {ECHOES.name} army book to generate their army, or fill in the AI side by hand.</p>}
    </>
  );

  const bar = found ? (
    <>
      <button type="button" onClick={() => void turnBack()}>Turn back ({pays ? `+${SOLO_PATROL.declineXp} XP each` : 'no XP'})</button>
      <button type="button" className="primary start-main" onClick={fight}>Fight</button>
    </>
  ) : (
    <StartBar label="Send patrol" onStart={setOut} disabled={!picked.length} why="Pick at least one unit" note={`${points} / ${SOLO_PATROL.points} pts`} />
  );

  const result = back && (
    <ResultPage
      title="Turned back"
      outcome={`Your patrol left a ${back.from.points} pts force of the ${ECHOES.name} alone.${linked ? ' These units have gone out for this round.' : ''}`}
      rewards={back.from.unpaid ? [] : back.names.map((who) => ({ who, what: `+${SOLO_PATROL.declineXp} XP` }))}
      noRewards={`No XP: the patrol was already used ${when}.`}
      details={[{ title: 'What you met', body: <><p>Mission: {back.from.mission.name}</p>{theirs(back.from)}</> }]}
      actions={<button type="button" className="primary start-main" onClick={onClose}>Done</button>}
    />
  );

  return (
    <GameFrame title="Solo patrol" tools={<GameRules game="patrol" />} onBack={leave} backTip={!found ? 'Leave' : pays ? 'Turns back, and saves the XP' : 'Turns back'} start={start} bar={bar} result={result}>
      {found && (
        <>
          <p>
            Your patrol has found a force of the {ECHOES.name}: <b>{points} pts</b> of yours against <b>{found.points} pts</b> of theirs.
          </p>
          <p><span className="muted">Your patrol:</span> {names.join(', ')}</p>
          <p><span className="muted">Mission:</span> <b>{found.mission.name}</b></p>
          {theirs(found)}
          <p className="muted small">
            Fight: the battle opens on its own page, under Play. Record it when it's over.
            {' '}Turn back: {pays ? `each unit gets +${SOLO_PATROL.declineXp} XP` : `no XP, as the patrol was already used ${when}`}{linked ? (pays ? ' and sits out the rest of this round' : '; they sit out the rest of this round') : ''}.
            {' '}Leaving with Back also turns back.
          </p>
        </>
      )}
    </GameFrame>
  );
}
