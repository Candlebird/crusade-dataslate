import { GameIntro } from '../GameIntro';
import { GAME_NAMES } from '../gameNames';
import { useCallback, useMemo, useState } from 'react';
import type { Campaign, Force, Unit } from '../../model/types';
import { uid } from '../../model/factory';
import { useStore } from '../../model/store';
import { useCloud } from '../../cloud/CloudSync';
import { unitName } from '../../rules/battle';
import { armyOf, fieldable, listPoints, listProblem } from '../../rules/skirmish/army';
import { acceptDoc, challengeDoc, declineDoc, matchOf, canClaim, resignDoc, setupDoc, sideOf, turnDoc, type SkirmishDoc } from '../../rules/skirmish/cloud';
import { DEPLOY, DUEL_CLAIM_DAYS, SKIRMISH, other, type Side } from '../../rules/skirmish/data';
import { newMatch, type Match } from '../../rules/skirmish/game';
import type { Placement, TurnInput } from '../../rules/skirmish/sim';
import { Empty, toast } from '../ui';
import { Portrait } from '../Emblem';
import { RoleBadge } from '../warpath/RoleBadge';
import { roleOfUnit } from '../../rules/archetype/filing';
import { SkirmishPlay } from './SkirmishPlay';
import { firebase, useSkirmishes } from './useSkirmishes';
import { GameFrame, StartBar } from '../GameFrame';
import { practiceKey, practiceOver, readPractice, type Practice } from '../duelPractice';
import { ClaimButtons } from './ClaimButtons';
import { UnusedNote } from './UnusedNote';

// Skirmish, from a force's page: challenge any player in the campaign to a 1000-point artillery duel, answer
// challenges, and take your turn in any number of games at once. Or practise on this device against the bot, or
// passing the phone between two players.

const COLORS: Record<Side, string> = { a: '#8fc7ff', b: '#ff8a6a' };
const HIDDEN_KEY = 'skirmish-hidden';

function readHidden(): string[] {
  try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]; } catch { return []; }
}
function savePractice(forceId: string, p: Practice<Match> | null) {
  try {
    if (p) localStorage.setItem(practiceKey(undefined, forceId), JSON.stringify(p));
    else localStorage.removeItem(practiceKey(undefined, forceId));
  } catch { /* kept for this visit only */ }
}

/** Ticks for the units to bring, with the running total against the limit. */
function UnitPicker({ force, picked, onChange }: { force: Force; picked: string[]; onChange: (ids: string[]) => void }) {
  const units = fieldable(force);
  const pts = listPoints(units.filter((u) => picked.includes(u.id)));
  return (
    <div className="sk-pick">
      <div className="small"><b className={pts > SKIRMISH.points ? 'bad' : ''}>{pts}</b> / {SKIRMISH.points} pts</div>
      {units.map((u) => (
        <div key={u.id}>
          <label className="list-item small">
            <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => onChange(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} />
            <Portrait unit={u} size={22} />
            <RoleBadge role={roleOfUnit(u)} bare />
            <span className="grow">{unitName(u)} <span className="muted">{u.size > 1 ? `${u.size} models, ` : ''}Q{u.quality}+ D{u.defense}+{u.tough > 1 ? ` Tough(${u.tough})` : ''}</span></span>
            <span>{u.points} pts</span>
          </label>
          <UnusedNote unit={u} force={force} />
        </div>
      ))}
      {!units.length && <p className="muted small">This force has no units to bring.</p>}
    </div>
  );
}

/** As many of a force's units as fit under the limit, in order. */
function autoPick(f: Force): string[] {
  let n = 0;
  return fieldable(f).filter((u) => (n + u.points <= SKIRMISH.points ? ((n += u.points), true) : false)).map((u) => u.id);
}

type View =
  | { k: 'lobby' }
  | { k: 'challenge' }
  | { k: 'accept'; id: string }
  | { k: 'practice' }
  | { k: 'play'; id: string }
  | { k: 'practicePlay' };

export default function SkirmishModal({ force, c, onClose }: { force: Force; c?: Campaign; onClose: () => void }) {
  const { state } = useStore();
  const cloud = useCloud();
  const all = useSkirmishes();
  // The wave modes keep their games in the same place; they have their own lobbies.
  const games = useMemo(() => all.games.filter((g) => !g.mode), [all.games]);
  const { ready, error, online } = all;
  const me = cloud.email;
  const myName = cloud.name || (me ? me.split('@')[0] : 'You');
  const faction = c && force.nexus && c.factions.find((x) => x.id === force.nexus!.factionId);
  const [view, setView] = useState<View>({ k: 'lobby' });
  const [picked, setPicked] = useState<string[]>(() => autoPick(force));
  const [opp, setOpp] = useState('');
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(readHidden);
  const [practice, setPractice] = useState(() => readPractice(undefined, force.id));
  const [foeForce, setFoeForce] = useState(force.id);
  const [foePicked, setFoePicked] = useState<string[]>(() => autoPick(force));
  const [bot, setBot] = useState(true);

  const pickedUnits = fieldable(force).filter((u) => picked.includes(u.id));
  const problem = listProblem(pickedUnits);
  const nameOf = (e: string) => cloud.members.find((m) => m.email === e)?.name || e.split('@')[0];
  const opponents = cloud.players.filter((e) => e !== me);
  const myArmy = (units: Unit[], side: Side) => armyOf(force, units, me ?? 'local', myName, faction?.color ?? COLORS[side]);

  const act = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const send = () => act(async () => {
    if (!me || !opp) throw new Error('Pick who to challenge.');
    if (problem) throw new Error(problem);
    const m = newMatch(myArmy(pickedUnits, 'a'));
    const fb = await firebase();
    await fb.createSkirmish(challengeDoc(uid(), m, opp, nameOf(opp)));
    setView({ k: 'lobby' });
  }, `Challenge sent to ${nameOf(opp)}.`);

  const accept = (d: SkirmishDoc) => act(async () => {
    if (problem) throw new Error(problem);
    const fb = await firebase();
    // The challenger is shown in blue, so the answering list takes the other colour unless its faction has one.
    const army = armyOf(force, pickedUnits, me!, myName, faction?.color && faction.color !== matchOf(d)?.a.color ? faction.color : COLORS.b);
    await fb.updateSkirmish(d.id, d.turns, (cur) => acceptDoc(cur, army));
    setView({ k: 'play', id: d.id });
  });

  const decline = (d: SkirmishDoc) => act(async () => {
    const fb = await firebase();
    await fb.updateSkirmish(d.id, d.turns, (cur) => declineDoc(cur));
  });
  const remove = (d: SkirmishDoc) => act(async () => { await (await firebase()).deleteSkirmish(d.id); });
  const hide = (d: SkirmishDoc) => {
    const next = [...hidden, d.id];
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next.slice(-200))); } catch { /* not kept */ }
  };

  // A finished practice game has nothing to resume.
  const live = useMemo(() => !!practice && !practiceOver(practice.match), [practice]);

  // ---- Playing ----
  const playing = view.k === 'play' ? games.find((g) => g.id === view.id) : undefined;
  const playMatch = useMemo(() => (playing ? matchOf(playing) : null), [playing]);
  const onCloudTurn = useCallback(async (t: TurnInput) => {
    if (!playing) return;
    const fb = await firebase();
    await fb.updateSkirmish(playing.id, playing.turns, (cur) => turnDoc(cur, t));
  }, [playing]);
  const onCloudSetup = useCallback(async (list: Placement[]) => {
    if (!playing) return;
    const fb = await firebase();
    await fb.updateSkirmish(playing.id, playing.turns, (cur) => setupDoc(cur, list));
  }, [playing]);
  const onPracticeSetup = useCallback(async (list: Placement[]) => {
    setPractice((p) => {
      if (!p) return p;
      const next = { ...p, match: { ...p.match, deploy: [...(p.match.deploy ?? []), list] } };
      savePractice(force.id, next);
      return next;
    });
  }, [force.id]);
  const onPracticeTurn = useCallback(async (t: TurnInput) => {
    setPractice((p) => {
      if (!p) return p;
      const next = { ...p, match: { ...p.match, turns: [...p.match.turns, t] } };
      savePractice(force.id, next);
      return next;
    });
  }, [force.id]);

  const claimOf = (g: SkirmishDoc) => (me && canClaim(g, me) ? <ClaimButtons game={g} me={me} /> : undefined);
  if (view.k === 'play' && playing && playMatch?.b && me) {
    const mySide = sideOf(playing, me)!;
    return (
      <SkirmishPlay match={playMatch} mine={[mySide]} names={{ a: playing.names.a, b: playing.names.b }} onTurn={onCloudTurn} onSetup={onCloudSetup}
        onResign={playing.status === 'active' ? () => act(async () => {
          const fb = await firebase();
          await fb.updateSkirmish(playing.id, playing.turns, (cur) => resignDoc(cur, me));
        }, 'You resigned.') : undefined}
        claim={claimOf(playing)}
        ended={playing.status !== 'done' ? undefined : playing.winner === 'draw' ? 'The game ended as a draw.' : playing.winner === me ? 'The game is over: you won.' : 'The game is over: you lost.'}
        onClose={() => setView({ k: 'lobby' })} />
    );
  }
  if (view.k === 'practicePlay' && practice?.match.b) {
    const m = practice.match;
    return (
      <SkirmishPlay match={m} mine={practice.bot ? ['a'] : ['a', 'b']} bot={practice.bot ? 'b' : undefined}
        names={{ a: m.a.player, b: practice.bot ? 'Bot' : m.b!.player }} onTurn={onPracticeTurn} onSetup={onPracticeSetup}
        onClose={() => setView({ k: 'lobby' })} />
    );
  }

  const startPractice = () => {
    const f2 = state.forces.find((f) => f.id === foeForce) ?? force;
    const foes = fieldable(f2).filter((u) => foePicked.includes(u.id));
    const why = problem ?? listProblem(foes);
    if (why) return toast(why, 'error');
    const m = newMatch(armyOf(force, pickedUnits, 'local', myName, faction?.color ?? COLORS.a));
    m.b = armyOf(f2, foes, 'local-b', bot ? 'Bot' : f2.name, COLORS.b);
    const p = { match: m, bot };
    savePractice(force.id, p);
    setPractice(p);
    setView({ k: 'practicePlay' });
  };

  // ---- Lobby ----
  const accepting = view.k === 'accept' ? games.find((g) => g.id === view.id) : undefined;
  const shown = games.filter((g) => !hidden.includes(g.id));
  const order = (g: SkirmishDoc) => (g.next === me ? 0 : g.status === 'active' ? 1 : g.status === 'invited' ? 2 : 3);
  const listed = [...shown].sort((x, y) => order(x) - order(y) || y.updatedAt.localeCompare(x.updatedAt));

  const row = (g: SkirmishDoc) => {
    const s = me ? sideOf(g, me) : null;
    if (!s) return null;
    const them = g.names[other(s)];
    let text: string;
    let buttons: JSX.Element;
    if (!matchOf(g)) {
      // Started before a change to the rules: it can't be replayed under the new ones.
      text = `A game with ${them} under older rules: it can't go on.`;
      buttons = g.status === 'invited' || g.status === 'declined'
        ? <button disabled={busy} onClick={() => remove(g)}>Clear</button>
        : <button className="ghost" onClick={() => hide(g)}>Hide</button>;
    } else if (g.status === 'invited' && g.b === me) {
      text = `${them} challenges you (${matchOf(g)?.a.force ?? 'a force'}).`;
      buttons = <><button className="primary" disabled={busy} onClick={() => { setPicked(autoPick(force)); setView({ k: 'accept', id: g.id }); }}>Accept…</button><button disabled={busy} onClick={() => decline(g)}>Decline</button></>;
    } else if (g.status === 'invited') {
      text = `Waiting for ${them} to accept.`;
      buttons = <button disabled={busy} onClick={() => remove(g)}>Withdraw</button>;
    } else if (g.status === 'declined') {
      text = `${them} declined.`;
      buttons = <button disabled={busy} onClick={() => remove(g)}>Clear</button>;
    } else if (g.status === 'active') {
      text = g.next === me ? `Your turn against ${them} (turn ${g.turns + 1}).` : `${them}'s turn (turn ${g.turns + 1}).`;
      buttons = <button className={g.next === me ? 'primary' : ''} onClick={() => setView({ k: 'play', id: g.id })}>{g.next === me ? 'Play' : 'Watch'}</button>;
    } else {
      text = g.winner === 'draw' ? `Drew with ${them}.` : g.winner === me ? `Beat ${them}.` : `Lost to ${them}.`;
      buttons = <><button onClick={() => setView({ k: 'play', id: g.id })}>View</button><button className="ghost" onClick={() => hide(g)}>Hide</button></>;
    }
    return (
      <div key={g.id} className={`list-item small${g.next === me ? ' sk-due' : ''}`}>
        <span className="grow">{text}</span>
        {g.status === 'active' && !!matchOf(g) && claimOf(g)}
        {buttons}
      </div>
    );
  };

  const back = () => setView({ k: 'lobby' });
  const bar = view.k === 'challenge' ? (
    <StartBar label="Send challenge" onStart={send} disabled={busy || !!problem || !opp} why={problem ?? (opp ? undefined : 'Pick who to challenge.')} />
  ) : view.k === 'accept' && accepting ? (
    <StartBar label="Accept with this list" onStart={() => accept(accepting)} disabled={busy || !!problem} why={problem} />
  ) : view.k === 'practice' ? (
    <StartBar label="Start" onStart={startPractice} disabled={!!problem} why={problem} />
  ) : view.k === 'lobby' ? (
    <>
      <span className="grow" />
      {live && <button onClick={() => setView({ k: 'practicePlay' })}>Resume practice</button>}
      <button className={online ? '' : 'primary'} onClick={() => setView({ k: 'practice' })}>{live ? 'New practice…' : 'Practise'}</button>
      {online && <button className="primary" disabled={!opponents.length} onClick={() => { setPicked(autoPick(force)); setView({ k: 'challenge' }); }}>Challenge…</button>}
    </>
  ) : undefined;

  return (
    <GameFrame title={GAME_NAMES.skirmish} onBack={view.k === 'lobby' ? onClose : back} backTip={view.k === 'lobby' ? 'Leave' : 'Back to your games'} bar={bar} start={<>
      {view.k === 'lobby' && (
        <>
          <GameIntro
            what={<>A turn-based artillery duel, {SKIRMISH.points} pts a side, on ground you can blow apart. The last side with a unit standing wins.</>}
            how={[
              <><b>Deploying.</b> First both sides deploy in their own zone. Ambushers then go anywhere outside the enemy zone, at least {DEPLOY.gap}" from every enemy, and Scouts move up to {DEPLOY.scout}". Immobile units deploy like Ambushers but never move.</>,
              <><b>Rounds.</b> The sides take turns, and each unit acts once a round. A side with no unit left to act waits until the other side has used all of its units.</>,
              <><b>A turn.</b> One of your units walks, flies, or leaps (aimed like a shot), then every ranged weapon fires on its own aim. Melee weapons strike whatever enemy it lands on or walks into.</>,
              <><b>Losses.</b> All its models fight, and it loses models as it takes wounds.</>,
              <><b>The field.</b> Wind pushes every shot except Indirect ones. Long falls hurt, the water drowns, and from turn {SKIRMISH.sudden.turn} the water rises.</>,
              <><b>Waiting.</b> After {DUEL_CLAIM_DAYS} days without a move from the other player, you may claim the win or call a draw.</>,
            ]}
          />
          {!online && <p className="small">Sign in to the campaign to challenge other players. You can still practise here.</p>}
          {error && <p className="small bad">{error}</p>}
          {online && (
            <>
              <div className="row">
                <h3 className="grow" style={{ margin: 0 }}>Your games</h3>
              </div>
              {!ready && <p className="muted small">Loading…</p>}
              {ready && !listed.length && <Empty>No games yet.</Empty>}
              {listed.map(row)}
            </>
          )}
        </>
      )}

      {view.k === 'challenge' && (
        <>
          <label className="small">Challenge{' '}
            <select value={opp} onChange={(e) => setOpp(e.target.value)}>
              <option value="">Pick a player…</option>
              {opponents.map((e) => <option key={e} value={e}>{nameOf(e)}</option>)}
            </select>
          </label>
          <p className="small muted">Bring up to {SKIRMISH.points} pts from {force.name}. They see your list when they answer.</p>
          <UnitPicker force={force} picked={picked} onChange={setPicked} />
          {problem && <p className="small bad">{problem}</p>}
        </>
      )}

      {view.k === 'accept' && accepting && (
        <>
          <p className="small">{accepting.names.a} brings {matchOf(accepting)?.a.force}: {matchOf(accepting)?.a.units.map((u) => u.name).join(', ')} ({listPoints(matchOf(accepting)?.a.units ?? [])} pts).</p>
          <p className="small muted">Answer with up to {SKIRMISH.points} pts from {force.name}.</p>
          <UnitPicker force={force} picked={picked} onChange={setPicked} />
          {problem && <p className="small bad">{problem}</p>}
        </>
      )}

      {view.k === 'practice' && (
        <>
          <div className="row small">
            <label><input type="radio" checked={bot} onChange={() => setBot(true)} /> Against the bot</label>
            <label><input type="radio" checked={!bot} onChange={() => setBot(false)} /> Pass the phone</label>
          </div>
          <h4>Your list: {force.name}</h4>
          <UnitPicker force={force} picked={picked} onChange={setPicked} />
          <h4>
            The other side:{' '}
            <select value={foeForce} onChange={(e) => {
              setFoeForce(e.target.value);
              const f2 = state.forces.find((f) => f.id === e.target.value);
              if (f2) setFoePicked(autoPick(f2));
            }}>
              {state.forces.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </h4>
          <UnitPicker force={state.forces.find((f) => f.id === foeForce) ?? force} picked={foePicked} onChange={setFoePicked} />
          {live && <p className="small muted">Starting a new practice replaces the one in progress.</p>}
        </>
      )}
    </>} />
  );
}
