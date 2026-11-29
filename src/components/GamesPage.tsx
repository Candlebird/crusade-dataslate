import { useState } from 'react';
import { useStore } from '../model/store';
import { href } from '../route';
import { downtimeBlocks } from '../model/downtime';
import { OFF_TABLE_XP, SORTIE, TRAINING } from '../rules/downtimeData';
import { finalWon } from '../rules/training';
import { SKIRMISH as SKIRMISH_RULES } from '../rules/skirmish/data';
import type { VersusMode } from '../rules/versus/game';
import { BASTION } from '../rules/versus/bastion';
import { MUSTER } from '../rules/versus/muster';
import { useCloud } from '../cloud/CloudSync';
import TrainingModal from './TrainingModal';
import SortieModal from './SortieModal';
import WarpathModal from './warpath/WarpathModal';
import SkirmishModal from './skirmish/SkirmishModal';
import VersusModal from './versus/VersusModal';
import { useSkirmishes, waitingOn } from './skirmish/useSkirmishes';
import { Mode } from './DowntimePanel';
import { Icon } from './Icon';
import { Panel } from './ui';

// A force's custom games, all on one page: the solo ones (Training sim, Sortie, Warpath) and the ones against
// another player (Skirmish, Bastion, Muster), each with how it's going and what waits on you.

type Open = 'training' | 'sortie' | 'warpath' | 'skirmish' | VersusMode;

export default function GamesPage({ forceId }: { forceId: string }) {
  const { state } = useStore();
  const cloud = useCloud();
  const f = state.forces.find((x) => x.id === forceId);
  const [open, setOpen] = useState<Open | null>(null);
  const { games } = useSkirmishes();
  if (!f) return <div className="panel empty">Force not found. <a href={href.forces()}>Back to forces</a></div>;
  const c = state.campaign;
  const faction = c && f.nexus && c.factions.find((x) => x.id === f.nexus!.factionId);
  const blocks = downtimeBlocks(f, faction ? c : undefined, state.forces);
  const due = (mode?: VersusMode) => waitingOn(games.filter((g) => g.mode === mode), cloud.email);
  const waiting = (n: number) => (n ? <b>{n} waiting on you</b> : undefined);
  const training = [
    f.trainingBest && `best ${f.trainingBest} waves`,
    f.finale && Object.keys(f.finale.wins).length && `Victory at ${finalWon(f)}`,
    f.finale?.endless && `Endless +${f.finale.endless}`,
  ].filter(Boolean).join(', ');
  const close = () => setOpen(null);
  const noUnits = f.units.length ? undefined : 'This force has no units yet.';

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><a href={href.forces()}>Forces</a> / <a href={href.force(f.id)}>{f.name}</a> / Custom games</div>
          <h1>Custom games</h1>
        </div>
      </div>

      <Panel id="games.solo" title="On your own" h={3} className="downtime">
        <Mode icon="g:archery-target" name="Training sim" button="Train…" blocked={noUnits ?? blocks.training} onOpen={() => setOpen('training')} status={training || undefined}>
          Draft Shards into a maze, craft your units from them and hold the base against endless waves. Each crafted unit earns {TRAINING.xpPerWave} XP
          every {TRAINING.xpEvery} waves (up to {TRAINING.xpCap}). Any time, as often as you like; units don't become busy.
        </Mode>
        <Mode icon="g:broadsword" name="Sortie" button="Sortie…" blocked={noUnits ?? blocks.sortie} onOpen={() => setOpen('sortie')}
          status={f.sortieBest ? `furthest ${f.sortieBest} nodes` : undefined}>
          A party of 3 pushes through Echo fights, camps and shrines to an Echo lord. A free run earns up to {SORTIE.caps.free.short}–{SORTIE.caps.free.long} XP.
          A Shard run costs {SORTIE.cost} Umbra Shards, earns up to {SORTIE.caps.shard.long} XP and brings home Supply, RP and up to {SORTIE.haul.maxUs} shards.
        </Mode>
        <Mode icon="g:sprint" name="Warpath" button="Warpath…" blocked={noUnits} onOpen={() => setOpen('warpath')}
          status={f.warpath?.best?.normal ? `best ${f.warpath.best.normal.bosses} bosses` : undefined}>
          Lead the force as its hero across an endless field: walk, and every unit you call in fights on its own. A captain every 3 minutes,
          an Echo Lord every 15. Each boss slain is XP for the hero.
        </Mode>
        <p className="muted small" style={{ margin: '0.5rem 0 0' }}>
          <Icon name="g:upgrade" /> Training, free Sorties and Warpath together bank at most {OFF_TABLE_XP.perWeek} XP per unit a week.
        </p>
      </Panel>

      <Panel id="games.versus" title="Against another player" h={3} className="downtime">
        <p className="muted small" style={{ marginTop: 0 }}>
          Play whenever suits you, as many games at once as you like, or practise against the bot. These earn no XP.
        </p>
        <Mode icon="g:castle" name="Muster" button="Muster…" blocked={noUnits} onOpen={() => setOpen('muster')} status={waiting(due('muster'))}>
          A building war. Build posts in your yard and each one sends out one of your units every {MUSTER.every}s to march on the
          enemy castle by itself. Raise treasuries for gold, and towers to hold. Both sides give orders, then {MUSTER.roundTime}s of the war plays out.
        </Mode>
        <Mode icon="g:watchtower" name="Bastion" button="Bastion…" blocked={noUnits} onOpen={() => setOpen('bastion')} status={waiting(due('bastion'))}>
          Lane defense as a tug of war. Put your units on a grid to hold your lane against {BASTION.waves} waves: clear each
          wave sooner than the other player to take ground, and send raiders down their lane to slow them. What gets
          through gives ground up. Run out of ground and you lose.
        </Mode>
        <Mode icon="g:cannon" name="Skirmish" button="Skirmish…" blocked={noUnits} onOpen={() => setOpen('skirmish')} status={waiting(due(undefined))}>
          A turn-based artillery duel: {SKIRMISH_RULES.points} pts a side on a field you can blow apart, a turn whenever you like.
        </Mode>
      </Panel>

      {open === 'training' && <TrainingModal force={f} c={c} onClose={close} />}
      {open === 'sortie' && <SortieModal force={f} c={c} onClose={close} />}
      {open === 'warpath' && <WarpathModal force={f} c={c} onClose={close} />}
      {open === 'skirmish' && <SkirmishModal force={f} c={c} onClose={close} />}
      {(open === 'bastion' || open === 'muster') && <VersusModal key={open} mode={open} force={f} c={c} onClose={close} />}
    </>
  );
}
