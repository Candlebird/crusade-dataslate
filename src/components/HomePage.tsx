import { useMemo, type CSSProperties } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign, Force } from '../model/types';
import { firstSteps } from '../model/firstSteps';
import { timeLeft } from '../model/date';
import { autoRounds, claimableRounds, roundEndsAt, sectorCounts, threatOf } from '../rules/rounds';
import { currentRound, factionColor, factionName } from '../rules/nexus';
import { pendingLevels } from '../rules/engine';
import { gmTodos, type RoundTodo } from '../rules/roundStatus';
import { href, type PlayMode } from '../route';
import { FirstStepsPanel, ForceCard, useCreateForce } from './ForceList';
import SinceLastLooked from './SinceLastLooked';
import { TodoList, useRoundItems } from './RoundTodo';
import { GAME_NAMES } from './gameNames';
import { useSkirmishes, waitingOn } from './skirmish/useSkirmishes';
import { useWaiting } from './useWaiting';
import { Icon } from './Icon';

// The first page: what needs you now, how the war stands, and your forces.

export default function HomePage() {
  const { state } = useStore();
  const cloud = useCloud();
  const c = state.campaign;
  const mine = state.forces.filter((f) => !f.owner || !cloud.email || f.owner === cloud.email);
  // The faction whose war this is: from a force that's really this player's.
  const me = mine.filter((f) => (cloud.email ? f.owner === cloud.email : !f.owner)).map((f) => f.nexus?.factionId)
    .find((id) => id && c?.factions.some((x) => x.id === id));
  const steps = firstSteps(state.books.length, mine);
  const create = useCreateForce();
  return (
    <div className="home">
      <h1>Home</h1>
      {steps.next && <FirstStepsPanel steps={steps} create={create} />}
      <div className={c?.factions.length ? 'home-top' : undefined}>
        {c && me ? <WarNext c={c} me={me} mine={mine} /> : <Next items={[]} mine={mine} c={c} />}
        {c && c.factions.length > 0 && <WarGlance c={c} me={me} />}
      </div>
      <SinceLastLooked />
      {mine.length > 0 && (
        <>
          <div className="section-head">
            <h2>Your forces</h2>
            <a href={href.forces()}>All forces</a>
          </div>
          <div className="grid grid-cards">{mine.map((f) => <ForceCard key={f.id} f={f} />)}</div>
        </>
      )}
    </div>
  );
}

function WarNext({ c, me, mine }: { c: Campaign; me: string; mine: Force[] }) {
  return <Next items={useRoundItems(c, me)} mine={mine} c={c} />;
}

/** Everything waiting on this player, in the order it matters, each line a link to where it's done. */
function Next({ items, mine, c }: { items: RoundTodo[]; mine: Force[]; c: Campaign | undefined }) {
  const { state } = useStore();
  const cloud = useCloud();
  const { waiting } = useWaiting();
  const { games } = useSkirmishes();
  const all = useMemo(() => {
    const first: RoundTodo[] = [];
    const last: RoundTodo[] = [];
    if (state.battle) first.push({ key: 'battle', icon: '⚔', href: href.tracker(), text: `Carry on the battle: ${state.battle.mission.name}, round ${state.battle.round}.` });
    if (waiting.length)
      first.push({ key: 'claims', icon: '🎁', href: href.pastBattles(), text: waiting.length === 1 ? `Claim your rewards from ${waiting[0].mission.name}.` : `Claim your rewards from ${waiting.length} battles.` });
    const player = mine.find((f) => f.units.length);
    if (player)
      for (const mode of [undefined, 'bastion', 'muster'] as const) {
        const n = waitingOn(games.filter((g) => g.mode === mode), cloud.email);
        const play: PlayMode = mode ?? 'skirmish';
        if (n) first.push({ key: `game:${play}`, icon: '🎯', href: href.play(player.id, play), text: n === 1 ? `A ${GAME_NAMES[play]} game is waiting on you.` : `${n} ${GAME_NAMES[play]} games are waiting on you.` });
      }
    // Someone in the war already has their income in the round's own items.
    if (c && !items.some((i) => i.key === 'income')) {
      const f = mine.find((x) => x.nexus && claimableRounds(c, x.nexus, state.forces).length);
      if (f) last.push({ key: 'income', icon: '⛁', href: href.campaign('map', 'faction'), text: 'Claim your round income.' });
    }
    for (const f of mine) {
      const up = f.units.filter((u) => pendingLevels(u) > 0);
      if (up.length) last.push({ key: `level:${f.id}`, icon: '⬆', href: up.length === 1 ? href.unit(f.id, up[0].id) : href.force(f.id),
        text: up.length === 1 ? `Level up ${up[0].name || up[0].unitType}.` : `Level up ${up.length} units in ${f.name}.` });
    }
    const local = cloud.email ? mine.filter((f) => !f.owner) : [];
    if (local.length) last.push({ key: 'local', icon: '⚠', href: href.forces(), text: local.length === 1 ? `${local[0].name} is only on this device: upload it.` : `${local.length} forces are only on this device: upload them.` });
    if (c && cloud.isGm && gmTodos(c).length) last.push({ key: 'gm', icon: '⚒', href: href.campaignGm(), text: `GM: ${gmTodos(c).length} step${gmTodos(c).length === 1 ? '' : 's'} open this round.` });
    const urgent = items.filter((i) => i.urgent);
    return [...urgent, ...first, ...items.filter((i) => !i.urgent), ...last];
  }, [items, mine, c, state.battle, state.forces, waiting, games, cloud.email, cloud.isGm]);
  return (
    <section className="panel next">
      <div className="panel-title"><h2>To do</h2>{all.length > 0 && <span className="muted small">{all.length}</span>}</div>
      {all.length ? <TodoList items={all} /> : (
        <>
          <p className="muted">Nothing is waiting on you.</p>
          {mine.some((f) => f.units.length) && <a className="btn" href={href.play()}>Find a game to play</a>}
        </>
      )}
    </section>
  );
}

/** The war in a few lines: the round, how long is left, and what each faction holds. */
function WarGlance({ c, me }: { c: Campaign; me: string | undefined }) {
  const counts = sectorCounts(c);
  const rows = [...c.factions].sort((a, b) => counts[b.id] - counts[a.id]);
  const top = Math.max(1, ...Object.values(counts));
  const ends = autoRounds(c) ? roundEndsAt(c) : undefined;
  const left = ends ? ends.getTime() - Date.now() : 0;
  return (
    <section className="panel war-glance">
      <div className="panel-title">
        <h2>The war</h2>
        <span className="muted small">Round {currentRound(c)}{left > 0 && <>, {timeLeft(left)} left</>}</span>
      </div>
      <ul className="war-bars">
        {rows.map((f) => (
          <li key={f.id} className={f.id === me ? 'mine' : undefined} style={{ '--fc': factionColor(c, f.id) } as CSSProperties}>
            <span className="war-name">{factionName(c, f.id)}{f.id === me && <span className="muted"> (you)</span>}</span>
            <span className="war-n">{counts[f.id]}</span>
            <span className="war-bar" aria-hidden><i style={{ width: `${(counts[f.id] / top) * 100}%` }} /></span>
          </li>
        ))}
      </ul>
      <p className="muted small">Sectors held, home not counted. Echo threat {threatOf(c)}.</p>
      <a className="btn" href={href.campaign('map')}><Icon name="g:ringed-planet" /> Open the war map</a>
    </section>
  );
}
