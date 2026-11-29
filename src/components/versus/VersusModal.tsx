import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { Campaign, Force, Unit } from '../../model/types';
import { uid } from '../../model/factory';
import { useStore } from '../../model/store';
import { useCloud } from '../../cloud/CloudSync';
import { unitName } from '../../rules/battle';
import { armyOf, fieldable } from '../../rules/skirmish/army';
import { declineDoc, resignDoc, sideOf, type SkirmishDoc } from '../../rules/skirmish/cloud';
import { other, type Side } from '../../rules/skirmish/data';
import { BASTION, SENDS, type BMatch } from '../../rules/versus/bastion';
import { vAcceptDoc, vChallengeDoc, vMatchOf, vOrderDoc } from '../../rules/versus/cloud';
import { newVMatch, VERSUS_V, type VMatch, type VersusMode } from '../../rules/versus/game';
import { MODE_NAMES } from '../../rules/versus/modes';
import { MUSTER, type MMatch } from '../../rules/versus/muster';
import { Modal, toast } from '../ui';
import { Portrait } from '../Emblem';
import { RoleBadge } from '../warpath/RoleBadge';
import { roleOfUnit } from '../../rules/archetype/filing';
import { firebase, useSkirmishes } from '../skirmish/useSkirmishes';
import { BastionPlay } from './BastionPlay';
import { MusterPlay } from './MusterPlay';

// A wave mode's lobby, from a force's Custom games: challenge another player, answer challenges, and give your orders
// in any number of games at once. Or practise on this device against the bot, or passing the phone.

const COLORS: Record<Side, string> = { a: '#8fc7ff', b: '#ff8a6a' };
/** Most units a list brings: each is something to build, not a model on the table, so points don't matter. */
export const ROSTER = 8;
const HIDDEN_KEY = 'versus-hidden';
const practiceKey = (mode: VersusMode, forceId: string) => `versus-practice:${mode}:${forceId}`;

interface Practice { match: VMatch; bot: boolean }

function readHidden(): string[] {
  try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]; } catch { return []; }
}
function readPractice(mode: VersusMode, forceId: string): Practice | null {
  try {
    const p = JSON.parse(localStorage.getItem(practiceKey(mode, forceId)) ?? 'null') as Practice | null;
    // A practice game made under older rules can't go on: it's dropped (there's no one to tell).
    return p?.match?.v === VERSUS_V && p.match.mode === mode && p.match.b ? p : null;
  } catch {
    return null;
  }
}
function savePractice(mode: VersusMode, forceId: string, p: Practice | null) {
  try {
    if (p) localStorage.setItem(practiceKey(mode, forceId), JSON.stringify(p));
    else localStorage.removeItem(practiceKey(mode, forceId));
  } catch { /* kept for this visit only */ }
}

const rosterProblem = (units: Unit[]) => (!units.length ? 'Pick at least one unit.' : units.length > ROSTER ? `Bring at most ${ROSTER} units.` : undefined);

/** The first units of a force, up to the roster's size. */
const autoPick = (f: Force) => fieldable(f).slice(0, ROSTER).map((u) => u.id);

function RosterPicker({ force, picked, onChange }: { force: Force; picked: string[]; onChange: (ids: string[]) => void }) {
  const units = fieldable(force);
  return (
    <div className="sk-pick">
      <div className="small"><b className={picked.length > ROSTER ? 'bad' : ''}>{picked.length}</b> / {ROSTER} units</div>
      {units.map((u) => (
        <label key={u.id} className="list-item small">
          <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => onChange(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} />
          <Portrait unit={u} size={22} />
          <RoleBadge role={roleOfUnit(u)} bare />
          <span className="grow">{unitName(u)} <span className="muted">{u.size > 1 ? `${u.size} models, ` : ''}Q{u.quality}+ D{u.defense}+{u.tough > 1 ? ` Tough(${u.tough})` : ''}</span></span>
          <span>{u.points} pts</span>
        </label>
      ))}
      {!units.length && <p className="muted small">This force has no units to bring.</p>}
    </div>
  );
}

/** How a mode is played, for its lobby. */
export function ModeRulesText({ mode }: { mode: VersusMode }): ReactNode {
  if (mode === 'bastion') {
    return (
      <>
        Two lanes, one each, the same waves of creeps down both, and a tug of war over ground: you each start with
        {' '}{BASTION.ground}, and what one loses the other takes. Each wave is a race: the lane that finishes its wave sooner
        takes ground, more the bigger the gap. Whatever gets through your lane gives ground up: a whole wave is worth
        {' '}{BASTION.stake.wave} ({BASTION.stake.boss} with a warbeast), and every wave is worth more than the last. Whoever
        is behind gets extra gold to rally with. You see each wave before it comes, and what beats it: armoured brutes
        want AP, swarms want Blast, the warbeast every {BASTION.cardsEvery}th wave wants Deadly. Between waves you spend gold
        putting your list's units on your grid; each copy of a unit costs more than the last, so level up what you have
        and build a mix. Defenders are back at their posts for the next wave. After every warbeast wave you pick one of
        three cards that makes one of your units better. Send raiders ({SENDS.map((s) => s.name).join(', ')}) into the
        other lane's next wave to slow it and break through: they cost gold (more as the waves grow) but raise your
        income for good. Run out of ground and you lose; after wave {BASTION.waves}, whoever holds more wins.
      </>
    );
  }
  return (
    <>
      A castle each, at either end of a field, a yard of plots in front of it, and a battle line between. Between rounds
      you spend gold on buildings. A post musters one of your list's units twice a round: first at the line, formed up
      as your yard is laid out (front plots in front), then again from the post as reserves. Immobile units go up as
      towers instead. The armies fight, and the line moves up to {MUSTER.line.step}" towards whoever came out of the
      clash with less; what is left of the winner goes on to raid the castle. Then both armies stand down. The further
      the line is pushed into your half, the harder your army fights ({Math.round(MUSTER.line.home * 100)}% an inch) and the
      nearer your castle's guns are, so ground lost can be won back. Every post and tower adds
      {' '}{Math.round(MUSTER.perPost * 100)}% of what you've spent on it (levels too) to your income each round, and kills
      pay too; a treasury adds more, but each one costs more than the last. Each copy of a unit costs more too, so level
      up and build a mix that answers what you see in their yard. Every {MUSTER.cardsEvery} rounds you pick one of three
      cards that makes one of your units better. Only towers and the castle can be attacked; the castle's guns hit
      harder every round, melee classes (Charger, Reaver, Phantom, Bulwark) have {Math.round((MUSTER.melee - 1) * 100)}% more
      wounds, and Artillery hits towers and castles twice as hard. From round {MUSTER.fury.from}, every hit lands harder.
      Bring their castle down. After round {MUSTER.rounds}, the castle with more of its walls left wins; if they're
      level, whoever has won more in kills.
    </>
  );
}

/** A match on screen, in whichever mode it is. */
function Play(p: { match: VMatch; mine: Side[]; bot?: Side; names: Record<Side, string>; onOrder: (o: unknown) => Promise<void>; onResign?: () => void; onClose: () => void }) {
  return p.match.mode === 'bastion'
    ? <BastionPlay {...p} match={p.match as BMatch} />
    : <MusterPlay {...p} match={p.match as MMatch} />;
}

type View = { k: 'lobby' } | { k: 'challenge' } | { k: 'accept'; id: string } | { k: 'practice' } | { k: 'play'; id: string } | { k: 'practicePlay' };

export default function VersusModal({ mode, force, c, onClose }: { mode: VersusMode; force: Force; c?: Campaign; onClose: () => void }) {
  const { state } = useStore();
  const cloud = useCloud();
  const all = useSkirmishes();
  const games = useMemo(() => all.games.filter((g) => g.mode === mode), [all.games, mode]);
  const { ready, error, online } = all;
  const me = cloud.email;
  const myName = cloud.name || (me ? me.split('@')[0] : 'You');
  const faction = c && force.nexus && c.factions.find((x) => x.id === force.nexus!.factionId);
  const [view, setView] = useState<View>({ k: 'lobby' });
  const [picked, setPicked] = useState<string[]>(() => autoPick(force));
  const [opp, setOpp] = useState('');
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(readHidden);
  const [practice, setPractice] = useState<Practice | null>(() => readPractice(mode, force.id));
  const [foeForce, setFoeForce] = useState(force.id);
  const [foePicked, setFoePicked] = useState<string[]>(() => autoPick(force));
  const [bot, setBot] = useState(true);
  const name = MODE_NAMES[mode];

  const pickedUnits = fieldable(force).filter((u) => picked.includes(u.id));
  const problem = rosterProblem(pickedUnits);
  const nameOf = (e: string) => cloud.members.find((m) => m.email === e)?.name || e.split('@')[0];
  const opponents = cloud.players.filter((e) => e !== me);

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
    const m = newVMatch(mode, armyOf(force, pickedUnits, me, myName, faction?.color ?? COLORS.a));
    const fb = await firebase();
    await fb.createSkirmish(vChallengeDoc(uid(), m, opp, nameOf(opp)));
    setView({ k: 'lobby' });
  }, `Challenge sent to ${nameOf(opp)}.`);

  const accept = (d: SkirmishDoc) => act(async () => {
    if (problem) throw new Error(problem);
    const fb = await firebase();
    const theirs = vMatchOf(d)?.a.color;
    const army = armyOf(force, pickedUnits, me!, myName, faction?.color && faction.color !== theirs ? faction.color : COLORS.b);
    await fb.updateSkirmish(d.id, d.turns, (cur) => vAcceptDoc(cur, army));
    setView({ k: 'play', id: d.id });
  });
  const decline = (d: SkirmishDoc) => act(async () => { await (await firebase()).updateSkirmish(d.id, d.turns, (cur) => declineDoc(cur)); });
  const remove = (d: SkirmishDoc) => act(async () => { await (await firebase()).deleteSkirmish(d.id); });
  const hide = (d: SkirmishDoc) => {
    const next = [...hidden, d.id];
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next.slice(-200))); } catch { /* not kept */ }
  };

  // ---- Playing ----
  const playing = view.k === 'play' ? games.find((g) => g.id === view.id) : undefined;
  const playMatch = useMemo(() => (playing ? vMatchOf(playing) : null), [playing]);
  const onCloudOrder = useCallback(async (o: unknown) => {
    if (!playing) return;
    const fb = await firebase();
    await fb.updateSkirmish(playing.id, playing.turns, (cur) => vOrderDoc(cur, o));
  }, [playing]);
  const onPracticeOrder = useCallback(async (o: unknown) => {
    setPractice((p) => {
      if (!p) return p;
      const next = { ...p, match: { ...p.match, orders: [...p.match.orders, o] } };
      savePractice(mode, force.id, next);
      return next;
    });
  }, [mode, force.id]);

  if (view.k === 'play' && playing && playMatch?.b && me) {
    const mySide = sideOf(playing, me)!;
    return (
      <Play match={playMatch} mine={[mySide]} names={{ a: playing.names.a, b: playing.names.b }} onOrder={onCloudOrder}
        onResign={playing.status === 'active' ? () => act(async () => {
          const fb = await firebase();
          await fb.updateSkirmish(playing.id, playing.turns, (cur) => resignDoc(cur, me));
        }, 'You resigned.') : undefined}
        onClose={() => setView({ k: 'lobby' })} />
    );
  }
  if (view.k === 'practicePlay' && practice?.match.b) {
    const m = practice.match;
    return (
      <Play match={m} mine={practice.bot ? ['a'] : ['a', 'b']} bot={practice.bot ? 'b' : undefined}
        names={{ a: m.a.player, b: practice.bot ? 'Bot' : m.b!.player }} onOrder={onPracticeOrder} onClose={() => setView({ k: 'lobby' })} />
    );
  }

  const startPractice = () => {
    const f2 = state.forces.find((f) => f.id === foeForce) ?? force;
    const foes = fieldable(f2).filter((u) => foePicked.includes(u.id));
    const why = problem ?? rosterProblem(foes);
    if (why) return toast(why, 'error');
    const m = newVMatch(mode, armyOf(force, pickedUnits, 'local', myName, faction?.color ?? COLORS.a));
    m.b = armyOf(f2, foes, 'local-b', bot ? 'Bot' : f2.name, COLORS.b);
    const p = { match: m, bot };
    savePractice(mode, force.id, p);
    setPractice(p);
    setView({ k: 'practicePlay' });
  };

  // ---- Lobby ----
  const accepting = view.k === 'accept' ? games.find((g) => g.id === view.id) : undefined;
  const shown = games.filter((g) => !hidden.includes(g.id));
  const order = (g: SkirmishDoc) => (g.next === me ? 0 : g.status === 'active' ? 1 : g.status === 'invited' ? 2 : 3);
  const listed = [...shown].sort((x, y) => order(x) - order(y) || y.updatedAt.localeCompare(x.updatedAt));
  const roundOf = (g: SkirmishDoc) => (vMatchOf(g)?.orders.length ?? 0) >> 1;

  const row = (g: SkirmishDoc) => {
    const s = me ? sideOf(g, me) : null;
    if (!s) return null;
    const them = g.names[other(s)];
    const m = vMatchOf(g);
    let text: string;
    let buttons: JSX.Element;
    if (!m) {
      text = `A game with ${them} under older rules: it can't go on.`;
      buttons = g.status === 'invited' || g.status === 'declined'
        ? <button disabled={busy} onClick={() => remove(g)}>Clear</button>
        : <button className="ghost" onClick={() => hide(g)}>Hide</button>;
    } else if (g.status === 'invited' && g.b === me) {
      text = `${them} challenges you (${m.a.force}).`;
      buttons = <><button className="primary" disabled={busy} onClick={() => { setPicked(autoPick(force)); setView({ k: 'accept', id: g.id }); }}>Accept…</button><button disabled={busy} onClick={() => decline(g)}>Decline</button></>;
    } else if (g.status === 'invited') {
      text = `Waiting for ${them} to accept.`;
      buttons = <button disabled={busy} onClick={() => remove(g)}>Withdraw</button>;
    } else if (g.status === 'declined') {
      text = `${them} declined.`;
      buttons = <button disabled={busy} onClick={() => remove(g)}>Clear</button>;
    } else if (g.status === 'active') {
      text = g.next === me ? `Your orders against ${them} (round ${roundOf(g) + 1}).` : `Waiting on ${them}'s orders (round ${roundOf(g) + 1}).`;
      buttons = <button className={g.next === me ? 'primary' : ''} onClick={() => setView({ k: 'play', id: g.id })}>{g.next === me ? 'Play' : 'Watch'}</button>;
    } else {
      text = g.winner === 'draw' ? `Drew with ${them}.` : g.winner === me ? `Beat ${them}.` : `Lost to ${them}.`;
      buttons = <><button onClick={() => setView({ k: 'play', id: g.id })}>View</button><button className="ghost" onClick={() => hide(g)}>Hide</button></>;
    }
    return (
      <div key={g.id} className={`list-item small${g.next === me ? ' sk-due' : ''}`}>
        <span className="grow">{text}</span>
        {buttons}
      </div>
    );
  };

  const footer = view.k === 'challenge' ? (
    <><button onClick={() => setView({ k: 'lobby' })}>Back</button><button className="primary" disabled={busy || !!problem || !opp} onClick={send}>Send challenge</button></>
  ) : view.k === 'accept' && accepting ? (
    <><button onClick={() => setView({ k: 'lobby' })}>Back</button><button className="primary" disabled={busy || !!problem} onClick={() => accept(accepting)}>Accept with this list</button></>
  ) : view.k === 'practice' ? (
    <><button onClick={() => setView({ k: 'lobby' })}>Back</button><button className="primary" onClick={startPractice}>Start</button></>
  ) : undefined;

  return (
    <Modal title={name} onClose={onClose} footer={footer}>
      {view.k === 'lobby' && (
        <>
          <p className="small muted"><ModeRulesText mode={mode} /></p>
          <p className="small muted">
            Each round both players give orders, whenever suits them. Once both are in, the round plays out by itself and you
            can watch it. Bring up to {ROSTER} of your units; points don't matter here, each unit's price is what it costs to build. Every unit fights as its class, the same classes as in Warpath and the Training sim.
          </p>
          {!online && <p className="small">Sign in to the campaign to challenge other players. You can still practise here.</p>}
          {error && <p className="small bad">{error}</p>}
          {online && (
            <>
              <div className="row">
                <h3 className="grow" style={{ margin: 0 }}>Your games</h3>
                <button className="primary" disabled={!opponents.length} onClick={() => { setPicked(autoPick(force)); setView({ k: 'challenge' }); }}>New challenge…</button>
              </div>
              {!ready && <p className="muted small">Loading…</p>}
              {ready && !listed.length && <p className="muted small">No games yet.</p>}
              {listed.map(row)}
            </>
          )}
          <div className="row" style={{ marginTop: '0.75rem' }}>
            <h3 className="grow" style={{ margin: 0 }}>Practice</h3>
            {practice && <button onClick={() => setView({ k: 'practicePlay' })}>Resume</button>}
            <button onClick={() => setView({ k: 'practice' })}>New practice…</button>
          </div>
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
          <p className="small muted">Bring up to {ROSTER} units from {force.name}. They see your list when they answer.</p>
          <RosterPicker force={force} picked={picked} onChange={setPicked} />
          {problem && <p className="small bad">{problem}</p>}
        </>
      )}

      {view.k === 'accept' && accepting && (
        <>
          <p className="small">{accepting.names.a} brings {vMatchOf(accepting)?.a.force}: {vMatchOf(accepting)?.a.units.map((u) => u.name).join(', ')}.</p>
          <p className="small muted">Answer with up to {ROSTER} units from {force.name}.</p>
          <RosterPicker force={force} picked={picked} onChange={setPicked} />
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
          <RosterPicker force={force} picked={picked} onChange={setPicked} />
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
          <RosterPicker force={state.forces.find((f) => f.id === foeForce) ?? force} picked={foePicked} onChange={setFoePicked} />
          {practice && <p className="small muted">Starting a new practice replaces the one in progress.</p>}
        </>
      )}
    </Modal>
  );
}
