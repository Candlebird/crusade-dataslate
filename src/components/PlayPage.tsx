import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { href, type PlayMode } from '../route';
import { downtimeBlocks } from '../model/downtime';
import { EXPEDITION, OFF_TABLE_XP, SOLO_PATROL, SORTIE, TRAINING } from '../rules/downtimeData';
import { finalWon } from '../rules/training';
import { jumpBack, lastPlayed, rememberPlayed, savedRun } from './playLast';
import { JumpBackLink } from './JumpBack';
import { expeditionsAllowed, offTableKey, offTableLeft } from '../rules/downtime';
import { localDate } from '../model/date';
import { SKIRMISH as SKIRMISH_RULES } from '../rules/skirmish/data';
import { BASTION } from '../rules/versus/bastion';
import { practiceWaiting } from './duelPractice';
import { useCloud } from '../cloud/CloudSync';
import { isTheirs } from './editMode';
import ExpeditionModal from './ExpeditionModal';
import PatrolModal from './PatrolModal';
import TrainingModal from './TrainingModal';
import SortieModal from './SortieModal';
import WarpathModal from './warpath/WarpathModal';
import SkirmishModal from './skirmish/SkirmishModal';
import VersusModal from './versus/VersusModal';
import { useSkirmishes, waitingOn } from './skirmish/useSkirmishes';
import { useWaiting } from './useWaiting';
import { GAME_NAMES } from './gameNames';
import { Icon, type IconName } from './Icon';

// Every way to play, in one place: at the table, on your own, and against another player. Each card says what it is in a
// line, what it earns, and what waits on you. The games here are played with one force, picked at the top.

const FORCE_KEY = 'opr-play-force';
const lastForce = () => { try { return localStorage.getItem(FORCE_KEY) ?? undefined; } catch { return undefined; } };
const keepForce = (id: string) => { try { localStorage.setItem(FORCE_KEY, id); } catch { /* just not remembered */ } };

/** One way to play: its name, how long it asks for, what it is in a line, what it earns, how it stands, and the one button. */
function Card({ mode, icon, name, time, what, earns, status, due = 0, blocked, action, small }: {
  mode: PlayMode | 'battle' | 'missions'; icon: IconName; name: string; time?: string; what: ReactNode; earns?: ReactNode; status?: ReactNode; due?: number; blocked?: string; action: ReactNode; small?: boolean;
}) {
  return (
    <section className={`play-card mode-${mode}${small ? ' small-card' : ''}${due ? ' due' : ''}`}>
      <span className="play-icon"><Icon name={icon} /></span>
      <h3>{name}{time && <span className="play-time">{time}</span>}</h3>
      <p className="play-what">{what}</p>
      {earns && <p className="play-earns"><span className="muted">Earns</span> {earns}</p>}
      {blocked ? <p className="play-status warn">{blocked}</p> : (due > 0 || status) && (
        <p className="play-status">{due > 0 ? <b>{due} waiting on you</b> : <span className="muted">{status}</span>}</p>
      )}
      <div className="play-act">{action}</div>
    </section>
  );
}

export default function PlayPage({ forceId, mode }: { forceId?: string; mode?: PlayMode }) {
  const { state } = useStore();
  const cloud = useCloud();
  const { games } = useSkirmishes();
  const { waiting } = useWaiting();
  const mine = state.forces.filter((f) => !isTheirs(f, cloud.email));
  const linked = mine.find((f) => f.id === forceId);
  // A link's force wins, then the one last played with, then the first with units.
  const [picked, setPicked] = useState(lastForce);
  const f = linked ?? mine.find((x) => x.id === picked) ?? mine.find((x) => x.units.length) ?? mine[0];
  const c = state.campaign;
  const nexus = f?.nexus && c?.factions.some((x) => x.id === f.nexus!.factionId) ? c : undefined;
  const blocks = f ? downtimeBlocks(f, nexus, state.forces) : {};
  // The round's limits are checked only on the way in: finishing an Expedition uses it up, and its results still have to show.
  const [open, setOpen] = useState<PlayMode | null>(() =>
    (mode === 'patrol' && blocks.patrol) || (mode === 'expedition' && blocks.expedition) ? null : mode ?? null);
  useEffect(() => { if (linked) keepForce(linked.id); }, [linked]);
  // What Home and this page offer to jump back into.
  useEffect(() => { if (open && f?.units.length) rememberPlayed(f.id, open); }, [open, f?.id, f?.units.length]);

  const pick = (id: string) => {
    keepForce(id);
    setPicked(id);
    // The link names a force, so it has to follow the choice.
    if (forceId) window.location.hash = href.play(id);
  };
  const close = () => {
    setOpen(null);
    // Closed, a reload shouldn't open the game again.
    if (mode && forceId) window.history.replaceState(null, '', href.play(forceId));
  };

  const none = !f ? 'You need a force first.' : f.units.length ? undefined : `${f.name} has no units yet.`;
  const due = (m?: 'bastion' | 'muster') => waitingOn(games.filter((g) => g.mode === m), cloud.email);
  const start = (m: PlayMode, blocked?: string, label = 'Play', primary = false) => (
    <button className={primary ? 'primary' : undefined} disabled={!!blocked} onClick={() => setOpen(m)} aria-label={`${label} ${GAME_NAMES[m]}`}>{label}</button>
  );
  // A saved Expedition (kept on the force): closing it only pauses it.
  const away = !!(f && savedRun(f, 'expedition'));
  // Runs left half way, saved on this device.
  const saved = {
    training: f && savedRun(f, 'training'),
    sortie: f && savedRun(f, 'sortie'),
    warpath: f && savedRun(f, 'warpath'),
  };
  const jump = open ? undefined : jumpBack(mine.filter((x) => x.units.length), c, state.forces, lastPlayed(), !!cloud.email);
  const own = (m: 'training' | 'sortie' | 'warpath', blocked?: string) => start(m, blocked, saved[m] ? 'Resume' : 'Play', !!saved[m] && !blocked);
  const practice = (m?: 'bastion' | 'muster') => (f && practiceWaiting(m, f.id) ? 'Practice game saved' : undefined);
  // A patrol that has set out waits until it fights or turns back.
  const sighted = !!f?.patrolSighting;
  const week = f ? offTableKey(c, localDate()) : '';
  // Comatose units can't play, so their XP isn't on offer.
  const units = f?.units.filter((u) => u.status === 'active') ?? [];
  const earning = units.filter((u) => offTableLeft(u, week) > 0);
  const training = f && [
    f.trainingBest && `Best ${f.trainingBest} waves`,
    f.finale && Object.keys(f.finale.wins).length && `Victory at ${finalWon(f)}`,
    f.finale?.endless && `Endless +${f.finale.endless}`,
  ].filter(Boolean).join(', ');

  return (
    <div className="play">
      <div className="page-head">
        <h1>Play</h1>
        {f && (
          <label className="play-force">
            <span className="muted">Playing as</span>
            {mine.length > 1
              ? <select value={f.id} onChange={(e) => pick(e.target.value)}>{mine.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              : <b>{f.name}</b>}
          </label>
        )}
      </div>
      {!f && (cloud.status === 'signed-out' ? (
        <div className="panel empty">
          <p>Sign in to join your group's campaign.</p>
          <button className="primary" onClick={cloud.signIn}>Sign in with Google</button>
          <p>Or <a href={href.forces()}>make or import a force</a> on this device.</p>
        </div>
      ) : <p className="panel empty">Games are played with a force. <a href={href.forces()}>Make or import one</a>.</p>)}

      {jump && (
        <div className="play-jump">
          <span className="muted">Jump back in</span>
          {/* Another force's game: follow the link, so the page starts over with that force. */}
          <JumpBackLink jump={jump} primary onOpen={jump.forceId === f?.id ? () => setOpen(jump.mode) : undefined} />
        </div>
      )}

      <h2>At the table</h2>
      <div className="play-grid">
        <Card mode="battle" icon="g:crossed-swords" name="Battle" time="Your table" what="Set up a game with your models, keep score as you play, then collect the rewards."
          earns="XP, Requisition (RP) and sectors: the most of any way to play" status={state.battle && `In progress: ${state.battle.mission.name}`} due={waiting.length}
          action={<a className={`btn${state.battle || waiting.length ? ' primary' : ''}`} href={waiting.length && !state.battle ? href.pastBattles() : href.tracker()}>{state.battle ? 'Continue' : waiting.length ? 'Claim rewards' : 'Set up'}</a>} />
        <Card mode="patrol" icon="g:radar-dish" name={GAME_NAMES.patrol} time="About 45 min" what={`Send up to ${SOLO_PATROL.points} pts against a random enemy, played on your own table. Turn back if it looks too strong.`}
          earns={`XP and ${SOLO_PATROL.rp} RP for a fight${nexus ? ', and a Strategic Asset on a win' : ''}`} status={sighted ? 'Enemy sighted: fight or turn back' : undefined}
          blocked={none ?? blocks.patrol} action={start('patrol', none ?? blocks.patrol, sighted ? 'Resume' : 'Send out', sighted && !(none ?? blocks.patrol))} />
        <Card mode="missions" icon="g:scroll-unfurled" name="Missions" what="Browse every mission and its map before game night."
          action={<a className="btn" href={href.missions()}>Browse</a>} />
      </div>

      <h2>On your own</h2>
      {f && !none && (
        <div className="play-xp">
          {earning.length ? (
            <details>
              <summary><b>{earning.length} of {units.length}</b> {units.length === 1 ? 'unit' : 'units'} can still earn XP this week</summary>
              <ul>{earning.map((u) => <li key={u.id}>{u.name || u.unitType}: <b>{offTableLeft(u, week)} XP</b></li>)}</ul>
            </details>
          ) : <p><b>No XP left this week</b> for these units.</p>}
          <p className="muted small">Training, free Sorties and Warpath pay at most {OFF_TABLE_XP.perWeek} XP per unit a week.</p>
        </div>
      )}
      <div className="play-grid small-grid">
        <Card mode="training" small icon="g:archery-target" name={GAME_NAMES.training} time="Stop any time" what="Build a maze and hold out against the waves."
          earns={`${TRAINING.xpPerWave} XP every ${TRAINING.xpEvery} waves for each crafted unit, up to ${TRAINING.xpCap}`} status={saved.training ?? training}
          blocked={none ?? blocks.training} action={own('training', none ?? blocks.training)} />
        <Card mode="sortie" small icon="g:broadsword" name={GAME_NAMES.sortie} time="Short or long run" what="Three units, Echo fights, an Echo Lord at the end."
          earns={`up to ${SORTIE.caps.free.long} XP free, or up to ${SORTIE.caps.shard.long} XP and supplies for ${SORTIE.cost} Umbra Shards`}
          status={saved.sortie ?? (f?.sortieBest && `Furthest ${f.sortieBest} nodes`)} blocked={none ?? blocks.sortie} action={own('sortie', none ?? blocks.sortie)} />
        <Card mode="warpath" small icon="g:sprint" name={GAME_NAMES.warpath} time="Endless run" what="Your hero walks an endless field, units fighting beside them."
          earns="XP for the hero with each boss slain" status={saved.warpath ?? (f?.warpath?.best?.normal && `Best ${f.warpath.best.normal.bosses} bosses`)}
          blocked={none} action={own('warpath', none)} />
        {nexus && (
          <Card mode="expedition" small icon="g:telescope" name={GAME_NAMES.expedition} what={`Send up to 3 units away for the round. Your faction has ${f ? expeditionsAllowed(f, nexus) : EXPEDITION.perFaction} a round.`}
            earns="XP and supplies for the war" status={away ? 'Saved run' : undefined} blocked={none ?? blocks.expedition}
            action={start('expedition', none ?? blocks.expedition, away ? 'Resume' : 'Send out', away && !(none ?? blocks.expedition))} />
        )}
      </div>

      <h2>Against another player</h2>
      <p className="muted small play-note">Take your turn whenever suits you, or practise against the bot. These are for fun and earn no XP.</p>
      <div className="play-grid small-grid">
        <Card mode="muster" small icon="g:castle" name={GAME_NAMES.muster} what="Send your units to storm the enemy castle."
          status={practice('muster')} due={due('muster')} blocked={none} action={start('muster', none)} />
        <Card mode="bastion" small icon="g:watchtower" name={GAME_NAMES.bastion} what={`Outlast the other player's lane over ${BASTION.waves} waves.`}
          status={practice('bastion')} due={due('bastion')} blocked={none} action={start('bastion', none)} />
        <Card mode="skirmish" small icon="g:cannon" name={GAME_NAMES.skirmish} what={`Turn-based artillery duel, ${SKIRMISH_RULES.points} pts a side.`}
          status={practice()} due={due()} blocked={none} action={start('skirmish', none)} />
      </div>

      {f && !none && (
        <>
          {open === 'patrol' && <PatrolModal force={f} onClose={close} />}
          {open === 'expedition' && nexus && <ExpeditionModal force={f} c={nexus} onClose={close} />}
          {open === 'training' && <TrainingModal force={f} c={c} onClose={close} />}
          {open === 'sortie' && <SortieModal force={f} c={c} onClose={close} />}
          {open === 'warpath' && <WarpathModal force={f} c={c} onClose={close} />}
          {open === 'skirmish' && <SkirmishModal force={f} c={c} onClose={close} />}
          {(open === 'bastion' || open === 'muster') && <VersusModal key={open} mode={open} force={f} c={c} onClose={close} />}
        </>
      )}
    </div>
  );
}
