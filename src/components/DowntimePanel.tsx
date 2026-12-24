import { useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { uid, nowIso } from '../model/factory';
import { localDate } from '../model/date';
import type { Force } from '../model/types';
import { downtimeBlocks } from '../model/downtime';
import { expeditionsAllowed } from '../rules/downtime';
import { GARRISON } from '../rules/downtimeData';
import { TASK_NAMES, claimGarrisons, garrisonClaims, tasksOf } from '../rules/tasks';
import { unitName } from '../rules/battle';
import { href } from '../route';
import ExpeditionModal from './ExpeditionModal';
import SendOutModal from './SendOutModal';
import { useSkirmishes, waitingOn } from './skirmish/useSkirmishes';
import { useCloud } from '../cloud/CloudSync';
import { Icon, type IconName } from './Icon';
import { Panel, toast } from './ui';

/** One between-games mode: what it is, how it's going, and its button (with why it's greyed out, if it is). */
function Mode({ icon, name, status, blocked, button, onOpen, more, children }: {
  icon: IconName;
  name: string;
  status?: ReactNode;
  blocked?: string;
  button: string;
  onOpen: () => void;
  /** A second button, with its own reason for being greyed out. */
  more?: { button: string; blocked?: string; onOpen: () => void };
  children: ReactNode;
}) {
  return (
    <div className="list-item downtime-mode">
      <span className="downtime-icon"><Icon name={icon} /></span>
      <span className="grow small">
        <b>{name}</b>{status && <> <span className="muted">· {status}</span></>}
        <span className="downtime-what">{children}</span>
        {blocked && <span className="downtime-why">{blocked}</span>}
      </span>
      <span className="downtime-buttons">
        <button disabled={!!blocked} onClick={onOpen} data-tip={blocked}>{button}</button>
        {more && <button disabled={!!more.blocked} onClick={more.onOpen} data-tip={more.blocked}>{more.button}</button>}
      </span>
    </div>
  );
}

/**
 * What a force can do between table games: sending units out on an Expedition or a task (Nexus Wars only; still listed,
 * greyed out, outside it), and the way to the Play page, where the games are. Each says what it costs the force, how it's going, and why it can't start.
 */
export default function DowntimePanel({ f }: { f: Force }) {
  const { state, update } = useStore();
  const c = state.campaign;
  const faction = c && f.nexus && c.factions.find((x) => x.id === f.nexus!.factionId);
  const nexus = faction ? c : undefined;
  // 'jobs' is the job window opened while an Expedition is under way.
  const [open, setOpen] = useState<'expedition' | 'project' | 'jobs' | null>(null);
  const duels = useSkirmishes();
  const due = waitingOn(duels.games, useCloud().email);
  const blocks = downtimeBlocks(f, nexus, state.forces);
  const tasks = nexus ? tasksOf(f, nexus) : {};
  const busy = Object.entries(tasks).flatMap(([id, t]) => {
    const u = f.units.find((x) => x.id === id);
    return u ? [`${unitName(u)} (${TASK_NAMES[t]})`] : [];
  });
  const claims = nexus ? garrisonClaims(nexus, f) : [];
  const claim = () => {
    let summary = '';
    update((s) => {
      const d = s.forces.find((x) => x.id === f.id);
      if (!d || !s.campaign) return;
      summary = claimGarrisons(s.campaign, d, localDate(), uid);
      d.updatedAt = nowIso();
    });
    if (summary) toast(summary);
  };
  const close = () => setOpen(null);
  const running = !!(nexus && f.nexus?.run);
  // Greyed out only when no job at all can start; outside Nexus Wars there are none.
  const blocked = !nexus ? blocks.task : running || !blocks.task ? undefined : blocks.expedition;

  return (
    <Panel id="force.downtime" title="Between games" h={3} className="downtime" fold={false}>
      {/* Always listed, so a player outside Nexus Wars sees it exists and what it needs. */}
      <Mode icon="g:telescope" name="Send units out" button={running ? 'Resume' : 'Send out…'} blocked={blocked}
        onOpen={() => setOpen(running || !blocks.expedition ? 'expedition' : 'project')}
        status={running ? 'Expedition under way' : busy.length > 0 && `${busy.length} busy`}
        more={running ? { button: 'Send out…', blocked: blocks.task, onOpen: () => setOpen('jobs') } : undefined}>
        Expedition, Mentoring, Project, Recon or Garrison. Each unit takes one job a round; your faction runs {expeditionsAllowed(f, state.campaign)} Expeditions a round.
        Units on a task still fight, Battle-Worn (-1 Quality and -1 Defense) in a table or quick battle.
        {busy.length > 0 && <span className="downtime-what muted">Busy this round: {busy.join(', ')}</span>}
      </Mode>
      {nexus && (
        <>
          {claims.length > 0 && (
            <div className="list-item">
              <span className="downtime-icon"><Icon name="g:white-tower" /></span>
              <span className="grow small"><b>Garrison XP:</b> Marauders raided {claims.map((x) => x.sector.name).join(', ')}. +{GARRISON.raidXp} XP to each unit on guard.</span>
              <button className="primary" onClick={claim}>Claim garrison XP</button>
            </div>
          )}
        </>
      )}
      <div className="list-item downtime-mode">
        <span className="downtime-icon"><Icon name="g:perspective-dice-six-faces-six" /></span>
        <span className="grow small">
          <b>Games</b>{due > 0 && <> <span className="muted">· <b>{due} waiting on you</b></span></>}
          <span className="downtime-what">Solo patrol, Training, Sortie, Warpath, and games against other players.</span>
        </span>
        <a className="btn" href={href.play(f.id)}>Play</a>
      </div>

      {open && nexus && (open === 'jobs'
        ? <SendOutModal force={f} c={nexus} job="project" onClose={close} />
        : <ExpeditionModal force={f} c={nexus} job={open} onClose={close} />)}
    </Panel>
  );
}
