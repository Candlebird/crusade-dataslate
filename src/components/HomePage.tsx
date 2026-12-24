import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign, Force } from '../model/types';
import { firstSteps } from '../model/firstSteps';
import { timeLeft } from '../model/date';
import { autoRounds, claimableRounds, roundEndsAt, sectorCounts, threatOf } from '../rules/rounds';
import { currentRound, factionColor, factionName } from '../rules/nexus';
import { gmTodos, type RoundTodo } from '../rules/roundStatus';
import { href, type PlayMode } from '../route';
import { FirstStepsPanel, ForceCard, useCreateForce } from './ForceList';
import SinceLastLooked from './SinceLastLooked';
import { myDetachments } from '../rules/orders';
import { TodoList, useRoundItems } from './RoundTodo';
import { GAME_NAMES } from './gameNames';
import { useSkirmishes, waitingOn } from './skirmish/useSkirmishes';
import { useWaiting } from './useWaiting';
import { Icon } from './Icon';
import { lockedIn, useSealedOrders } from './sealedOrders';
import { Panel } from './ui';
import { comingTonight } from '../rules/gameNight';
import { levelJobs, weekTicks } from './homeDone';
import { jumpBack, lastPlayed } from './playLast';
import { JumpBackLink } from './JumpBack';

// The first page: this week's jobs and a way back into your game, how the war stands, last round, your forces, and
// what can wait.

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
      <JoinSteps c={c} mine={mine} />
      {steps.next && <FirstStepsPanel steps={steps} create={create} />}
      <div className={c?.factions.length ? 'home-top' : undefined}>
        {c && me ? <WarNext c={c} me={me} mine={mine} /> : <ThisWeek items={[]} mine={mine} c={c} />}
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
      <Whenever c={c} me={me} mine={mine} />
    </div>
  );
}

/** Signed out, or in but with no army in the war yet: the steps to get there. */
function JoinSteps({ c, mine }: { c: Campaign | undefined; mine: Force[] }) {
  const cloud = useCloud();
  // Signed out, the forces on screen may be other people's: only your own count.
  const own = mine.filter((f) => (cloud.email ? f.owner === cloud.email : !f.owner));
  const inWar = own.some((f) => f.nexus && c?.factions.some((x) => x.id === f.nexus!.factionId));
  const member = cloud.status === 'synced' || cloud.status === 'syncing';
  if (!(cloud.status === 'signed-out' || cloud.status === 'not-member' || (member && !cloud.isGm && c?.factions.length && !inWar))) return null;
  const army = own.find((f) => f.units.length);
  const steps: { done: boolean; text: ReactNode; action?: ReactNode }[] = [
    { done: !!cloud.email, text: 'Sign in with Google.', action: <button className="small tap" onClick={cloud.signIn}>Sign in</button> },
    { done: member, text: cloud.requested ? 'Your request is with the GM.' : 'Ask the GM to let you in.',
      action: cloud.status === 'not-member' && !cloud.requested ? <button className="small tap" onClick={() => void cloud.requestJoin()}>Request to join</button> : undefined },
    { done: !!army, text: 'Get your army: make a force, or drop in your Army Forge list.', action: <a className="btn small tap" href={href.forces()}>Forces</a> },
    { done: inWar, text: 'Pick a faction on your force\'s page.', action: army && member ? <a className="btn small tap" href={href.force(army.id)}>Open {army.name}</a> : undefined },
    { done: false, text: 'Place your first detachment on the war map and lock in its orders.' },
  ];
  const next = steps.findIndex((s) => !s.done);
  return (
    <Panel id="home.join" title="Join the campaign" fold={false}>
      <ol className="join-steps">
        {steps.map((s, i) => (
          <li key={i} className={s.done ? 'done' : undefined}>
            <span className="grow">{s.done && <Icon name="l:check" />} {s.text}</span>
            {i === next && s.action}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function WarNext({ c, me, mine }: { c: Campaign; me: string; mine: Force[] }) {
  const { state } = useStore();
  const cloud = useCloud();
  const items = useRoundItems(c, me);
  const { current, revealed, declared } = useSealedOrders(c);
  const done: string[] = [];
  if (current && !revealed) {
    const dets = myDetachments(c, state.forces, cloud.email).filter((f) => f.nexus!.factionId === me);
    if (dets.length && dets.every(lockedIn(c, state.forces, declared, current.round).isDeclared)) done.push('Your orders are locked in.');
  }
  if (c.gameNight?.round === currentRound(c) && comingTonight(c).includes(me)) done.push('You have said you are coming to game night.');
  done.push(...weekTicks(c, state.forces, me, cloud.email));
  return <ThisWeek items={items} done={done} mine={mine} c={c} />;
}

/** Things that keep until you feel like them: they don't hold up the week. */
const canWait = (key: string) => /^(level:|local$|warlord$|journal)/.test(key);

function Whenever({ c, me, mine }: { c: Campaign | undefined; me: string | undefined; mine: Force[] }) {
  return c && me ? <WarWhenever c={c} me={me} mine={mine} /> : <WheneverPanel items={[]} mine={mine} />;
}

function WarWhenever({ c, me, mine }: { c: Campaign; me: string; mine: Force[] }) {
  return <WheneverPanel items={useRoundItems(c, me).filter((i) => canWait(i.key) && !i.urgent)} mine={mine} />;
}

function WheneverPanel({ items, mine }: { items: RoundTodo[]; mine: Force[] }) {
  const cloud = useCloud();
  // Signed out, someone else's force is only there to look at.
  const all = [...items, ...levelJobs(cloud.status === 'signed-out' ? mine.filter((f) => !f.owner) : mine)];
  const local = cloud.email ? mine.filter((f) => !f.owner) : [];
  if (local.length) all.push({ key: 'local', icon: '⚠', href: href.forces(), text: local.length === 1 ? `${local[0].name} is only on this device: upload it.` : `${local.length} forces are only on this device: upload them.` });
  if (!all.length) return null;
  return (
    <Panel id="home.whenever" title="Whenever you like" fold={false}>
      <TodoList items={all} />
    </Panel>
  );
}

/** This week: what needs doing before the round ends, each line a link to where it's done, and a tick for what is done. */
function ThisWeek({ items, done, mine, c }: { items: RoundTodo[]; done?: string[]; mine: Force[]; c: Campaign | undefined }) {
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
    if (c && cloud.isGm && gmTodos(c).length) last.push({ key: 'gm', icon: '⚒', href: href.campaignGm(), text: `GM: ${gmTodos(c).length} step${gmTodos(c).length === 1 ? '' : 's'} open this round.` });
    const week = items.filter((x) => x.urgent || !canWait(x.key));
    return [...week.filter((x) => x.urgent), ...first, ...week.filter((x) => !x.urgent), ...last];
  }, [items, mine, c, state.battle, state.forces, waiting, games, cloud.email, cloud.isGm]);
  const playable = mine.filter((f) => f.units.length);
  // Nothing to do and nothing to play yet: the first steps above say what comes first.
  if (!all.length && !done?.length && !playable.length) return null;
  const jump = jumpBack(playable, c, state.forces, lastPlayed(), !!cloud.email);
  return (
    <section className="panel next">
      <div className="panel-title"><h2>This week</h2>{all.length > 0 && <span className="muted small">{all.length} to do</span>}</div>
      {all.length > 0 ? <TodoList items={all} /> : done?.length
        ? <p className="week-done"><Icon name="l:check" /> Done for this week.</p>
        : <p className="muted">Nothing is waiting on you.</p>}
      {done && done.length > 0 && (
        <ul className="week-ticks muted small">
          {done.map((t) => <li key={t}><Icon name="l:check" /> {t}</li>)}
        </ul>
      )}
      {playable.length > 0 && (
        <div className="next-play">
          {jump && <JumpBackLink jump={jump} primary />}
          <a className={`btn${jump ? '' : ' primary'}`} href={href.play()}><Icon name="g:crossed-swords" /> {jump ? 'All games' : 'Find a game to play'}</a>
        </div>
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
