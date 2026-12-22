import { useState } from 'react';
import { WornTag } from './Tags';
import { useStore } from '../model/store';
import { nowIso, uid } from '../model/factory';
import type { Force, Unit } from '../model/types';
import { go, href } from '../route';
import { unitName } from '../rules/battle';
import { battlePoints } from '../rules/engine';
import { currentRound, markUnitsUsed, unitsUsed } from '../rules/nexus';
import { rollAdvancedMission, type MissionDef } from '../rules/missions';
import { patrolBattle } from '../rules/tracker';
import { echoesBook, randomEchoes } from '../rules/echoForce';
import { ECHOES } from '../rules/nexusData';
import { SOLO_PATROL } from '../rules/downtimeData';
import { declinePatrol, rollPatrolEnemy } from '../rules/downtime';
import { GameFrame, StartBar } from './GameFrame';
import { ResultPage } from './ResultPage';
import { Empty, confirmAction, toast } from './ui';
import { localDate } from '../model/date';

/** What the patrol ran into: fight it on the battle tracker, or turn back for a little XP. */
interface Sighting {
  points: number;
  mission: MissionDef;
  echoes?: Unit[];
}

/** Send up to 500 pts of one force out on a Solo patrol. It meets a 400–700 pts enemy, and the player fights it or turns back. */
export default function PatrolModal({ force, mission, onClose }: { force: Force; mission?: MissionDef; onClose: () => void }) {
  const { state, update, updateForce } = useStore();
  const c = state.campaign;
  const linked = !!(c && force.nexus && c.factions.some((x) => x.id === force.nexus!.factionId));
  const used = linked ? unitsUsed(force, c) : [];
  const done = linked && force.nexus!.patrolRound === currentRound(c!);
  const active = force.units.filter((u) => u.status === 'active');
  const [picked, setPicked] = useState<string[]>([]);
  const [found, setFound] = useState<Sighting | null>(null);
  /** Who turned back, and from what, once that is saved. */
  const [back, setBack] = useState<{ names: string[]; from: Sighting } | null>(null);
  const points = active.filter((u) => picked.includes(u.id)).reduce((n, u) => n + u.points, 0);
  const book = echoesBook(state.books);

  const setOut = () => {
    const enemy = rollPatrolEnemy();
    setFound({ points: enemy, mission: mission ?? rollAdvancedMission(), echoes: book ? randomEchoes(book, enemy) : undefined });
  };

  const fight = () => {
    if (!found) return;
    if (done && !confirmAction(`${force.name} already recorded a patrol this round. Fight another anyway?`)) return;
    if (state.battle && !confirmAction('A battle is already in progress. Replace it with this patrol?')) return;
    update((s) => void (s.battle = patrolBattle(found.mission, uid(), nowIso(), force, picked, s.settings, found.echoes, linked ? s.campaign : undefined)));
    onClose();
    go(href.tracker());
  };

  const names = active.filter((u) => picked.includes(u.id)).map(unitName);

  /** Turning back saves the XP straight away; returns the line written in the ledger. */
  const decline = () => {
    if (!found) return '';
    let summary = '';
    updateForce(force.id, (d) => {
      summary = declinePatrol(d, picked, found.points, localDate(), uid);
      if (linked) markUnitsUsed(d, c!, picked);
    });
    return summary;
  };

  const turnBack = () => {
    if (!found) return;
    decline();
    setBack({ names, from: found });
  };

  // Leaving once the enemy is in sight is turning back: no rerolling the enemy.
  const leave = () => {
    if (found && !back) toast(decline());
    onClose();
  };

  const theirs = (s: Sighting) => s.echoes && (
    <ul>
      {s.echoes.map((u) => <li key={u.id}>{unitName(u)} <span className="muted">{u.points} pts</span></li>)}
    </ul>
  );

  const start = !found && (
    <>
      <p>
        Take up to {SOLO_PATROL.points} pts out to find a {SOLO_PATROL.enemyMin}–{SOLO_PATROL.enemyMax} pts force of the {ECHOES.name}.
        Fight it against the AI for half the usual participation and kill XP (no RP or reward rolls), or turn back for +{SOLO_PATROL.declineXp} XP per unit.
        {linked ? ' Either way, the units have gone out for this round.' : ''}
      </p>
      {done && <p className="warn-text">{force.name} already recorded a patrol this round.</p>}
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
      <button type="button" onClick={turnBack}>Turn back (+{SOLO_PATROL.declineXp} XP each)</button>
      <button type="button" className="primary start-main" onClick={fight}>Fight</button>
    </>
  ) : (
    <StartBar label="Send patrol" onStart={setOut} disabled={!picked.length} why="Pick at least one unit" note={`${points} / ${SOLO_PATROL.points} pts`} />
  );

  const result = back && (
    <ResultPage
      title="Turned back"
      outcome={`Your patrol left a ${back.from.points} pts force of the ${ECHOES.name} alone.${linked ? ' These units have gone out for this round.' : ''}`}
      rewards={back.names.map((who) => ({ who, what: `+${SOLO_PATROL.declineXp} XP` }))}
      details={[{ title: 'What you met', body: <><p>Mission: {back.from.mission.name}</p>{theirs(back.from)}</> }]}
      actions={<button type="button" className="primary start-main" onClick={onClose}>Done</button>}
    />
  );

  return (
    <GameFrame title="Solo patrol" onBack={leave} backTip={found && !back ? 'Turns back, and saves the XP' : 'Leave'} start={start} bar={bar} result={result}>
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
            {' '}Turn back: each unit gets +{SOLO_PATROL.declineXp} XP{linked ? ' and sits out the rest of this round' : ''}.
            {' '}Leaving with Back also turns back.
          </p>
        </>
      )}
    </GameFrame>
  );
}
