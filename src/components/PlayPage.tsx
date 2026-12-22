import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { href, type PlayMode } from '../route';
import { downtimeBlocks } from '../model/downtime';
import { EXPEDITION, OFF_TABLE_XP, SOLO_PATROL, SORTIE, TRAINING } from '../rules/downtimeData';
import { finalWon } from '../rules/training';
import { SKIRMISH as SKIRMISH_RULES } from '../rules/skirmish/data';
import { BASTION } from '../rules/versus/bastion';
import { MUSTER } from '../rules/versus/muster';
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

/** One way to play: its name, a line on what it is, what it earns, how it stands, and the one button. */
function Card({ icon, name, what, earns, status, due = 0, blocked, action }: {
  icon: IconName; name: string; what: ReactNode; earns?: ReactNode; status?: ReactNode; due?: number; blocked?: string; action: ReactNode;
}) {
  return (
    <section className={`play-card${due ? ' due' : ''}`}>
      <span className="play-icon"><Icon name={icon} /></span>
      <h3>{name}</h3>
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
  const start = (m: PlayMode, blocked?: string, label = 'Play') => (
    <button disabled={!!blocked} onClick={() => setOpen(m)} aria-label={`${label} ${GAME_NAMES[m]}`}>{label}</button>
  );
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
      {!f && <p className="panel empty">Games are played with a force. <a href={href.forces()}>Make or import one</a>.</p>}

      <h2>At the table</h2>
      <div className="play-grid">
        <Card icon="g:crossed-swords" name="Battle" what="Set up a game with your models, keep score as you play, then collect the rewards."
          earns="XP, RP and sectors: the most of any way to play" status={state.battle && `In progress: ${state.battle.mission.name}`} due={waiting.length}
          action={<a className={`btn${state.battle || waiting.length ? ' primary' : ''}`} href={waiting.length && !state.battle ? href.pastBattles() : href.tracker()}>{state.battle ? 'Continue' : waiting.length ? 'Claim rewards' : 'Set up'}</a>} />
        <Card icon="g:radar-dish" name={GAME_NAMES.patrol} what={`Send up to ${SOLO_PATROL.points} pts against a random enemy, played on your own table. Turn back if it looks too strong.`}
          earns="XP and RP, less than a full battle" blocked={none ?? blocks.patrol} action={start('patrol', none ?? blocks.patrol, 'Send out')} />
        <Card icon="g:scroll-unfurled" name="Missions" what="Browse every mission and its map before game night."
          action={<a className="btn" href={href.missions()}>Browse</a>} />
      </div>

      <h2>On your own</h2>
      <div className="play-grid">
        <Card icon="g:archery-target" name={GAME_NAMES.training} what="Draft shards into a maze, craft your units from them and hold out against the waves."
          earns={`${TRAINING.xpPerWave} XP every ${TRAINING.xpEvery} waves for each crafted unit, up to ${TRAINING.xpCap}`} status={training}
          blocked={none ?? blocks.training} action={start('training', none ?? blocks.training)} />
        <Card icon="g:broadsword" name={GAME_NAMES.sortie} what="Lead three units through Echo fights, camps and shrines to an Echo Lord."
          earns={`up to ${SORTIE.caps.free.long} XP free, or up to ${SORTIE.caps.shard.long} XP and supplies for ${SORTIE.cost} Umbra Shards`}
          status={f?.sortieBest && `Furthest ${f.sortieBest} nodes`} blocked={none ?? blocks.sortie} action={start('sortie', none ?? blocks.sortie)} />
        <Card icon="g:sprint" name={GAME_NAMES.warpath} what="Walk an endless field as your hero while the units you call in fight beside you."
          earns="XP for the hero with each boss slain" status={f?.warpath?.best?.normal && `Best ${f.warpath.best.normal.bosses} bosses`}
          blocked={none} action={start('warpath', none)} />
        {nexus && (
          <Card icon="g:telescope" name={GAME_NAMES.expedition} what={`Send up to 3 units away for the round. Your faction has ${EXPEDITION.perFaction} a round.`}
            earns="XP and supplies for the war" blocked={none ?? blocks.expedition} action={start('expedition', none ?? blocks.expedition, 'Send out')} />
        )}
      </div>
      <p className="muted small">Training, free Sorties and Warpath together earn at most {OFF_TABLE_XP.perWeek} XP per unit a week.</p>

      <h2>Against another player</h2>
      <p className="muted small play-note">Take your turn whenever suits you, or practise against the bot. These are for fun and earn no XP.</p>
      <div className="play-grid">
        <Card icon="g:castle" name={GAME_NAMES.muster} what={`Build posts that send out your units to march on the enemy castle. Give orders, then watch ${MUSTER.roundTime}s of the war.`}
          due={due('muster')} blocked={none} action={start('muster', none)} />
        <Card icon="g:watchtower" name={GAME_NAMES.bastion} what={`Hold your lane through ${BASTION.waves} waves. Clear them faster than the other player to take ground.`}
          due={due('bastion')} blocked={none} action={start('bastion', none)} />
        <Card icon="g:cannon" name={GAME_NAMES.skirmish} what={`A turn-based artillery duel, ${SKIRMISH_RULES.points} pts a side, on ground you can blow apart.`}
          due={due()} blocked={none} action={start('skirmish', none)} />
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
