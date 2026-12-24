import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WornTag } from './Tags';
import { aiTurn } from '../rules/zone/ai';
import { xy, zoneOf } from '../rules/zone/board';
import { castable, act, attackNow, actions, hasGuns, arriveSquares, autoDeploy, autoJoin, chargeTargets, meleeTargets, deploy, deployHint, deploySquares, endNow, isHeroUnit, isLarge, joinHero, joinTargets, moves, onActivation, boardable, choiceOf, ready, speed, startDeploy, toDeploy, vpOf, type Action, type Order } from '../rules/zone/engine';
import { shootable, woundsLeft } from '../rules/zone/combat';
import { explain } from '../rules/zone/explain';
import { previewAttack, type AttackKind, type ZPreview } from '../rules/zone/preview';
import { forecastSims, type ZForecast } from '../rules/zone/forecast';
import { alive, maxWoundsOf } from '../rules/zone/profile';
import { playOut } from '../rules/zone/sim';
import { capacity, cargoOf, rideOf, ridesFor, spaces, spacesLeft } from '../rules/zone/transport';
import { ZONE_REWARDS, notCounted, type ZoneMode } from '../rules/zone/setup';
import { handOver, onTable, playerSide, unitById, type LogLine, type SideIx, type ZBattle, type ZUnit } from '../rules/zone/state';
import { confirmAction } from './ui';
import { GameFrame } from './GameFrame';
import { GameRules } from './GameRules';
import { ResultPage } from './ResultPage';
import { useDialog } from './useDialog';
import { ObjectiveRing, TerrainPicture, ZoneKey, ZoneMission, terrainClass, terrainTip } from './ZoneTerrain';
import { EmblemBadge, Portrait } from './Emblem';
import { Icon } from './Icon';
import { ZoneFx } from './ZoneFx';
import { LastAction, TargetList } from './ZoneTargets';
import { useStore } from '../model/store';
import { echoPortrait } from '../model/emblem';
import type { Unit } from '../model/types';
import { endingFor, useCaptures, useEnding } from '../sound/games';

// The zone battle on screen: the board in 6" squares (zones of 2×2 drawn bold), each side's units on it, and the
// orders for whoever is up. The AI's moves play one at a time with a short pause; every step is saved as it goes.
// On the player's turn a tap on one of their units opens its orders beside it (Hold, Advance, Rush, Charge, or Cancel),
// with what's in reach lit on the board behind them: cyan to Advance, gold to Rush, a red ring to charge. A tap on a lit
// square moves there at once; a charge first lists the enemies in reach with the likely result. A tap on any other unit
// only shows it. A unit that moves and then shoots does it in two steps: the move, then (with the board as it now
// stands) a second pop-up to pick who to shoot, or end the activation.

/** The pause after each action, in ms (the same as the Sortie's). */
export const ACTION_PAUSE = 600;
/** How long the board stays up after the last blow, before the result covers it. */
const END_PAUSE = 1200;
const NO_PREVIEWS: Map<string, ZPreview> = new Map();

const ACTION_TIP: Record<Action, string> = {
  hold: 'Stay put, then shoot',
  advance: 'Move, then shoot, or fight an enemy beside it',
  rush: 'A longer move, no shooting',
  charge: 'Move beside an enemy and fight in melee',
  board: 'Move to the transport and ride in it; that ends its activation',
  idle: 'Shaken: spend the activation recovering',
  arrive: 'Come on from Ambush, over 9" from every enemy; it then activates this round as usual',
  wait: 'Stay in Ambush and come on in a later round',
};

const ORDER_NAME: Record<Action, string> = { hold: 'Hold', advance: 'Advance', rush: 'Rush', charge: 'Charge', board: 'Get in', idle: 'Recover', arrive: 'Arrive', wait: 'Keep waiting' };

const squares = (n: number) => `${n} square${n === 1 ? '' : 's'}`;
const enemies = (n: number) => (n ? `${n} enem${n === 1 ? 'y' : 'ies'} in reach` : 'no enemy in reach');

const isPhone = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 700px)').matches;

/**
 * Plays a battle on screen. `onSave` gets every step; `onDone` the ended battle, once the player takes the result.
 * `after` says what taking the result does, on the result screen. `earns`: XP and rewards ride on it (not in practice,
 * nor when only the outcome counts), so the window says what each way of playing pays.
 */
export default function ZoneBattleModal({ battle, mode: mode0, effects = [], title, canQuick = true, after, earns = true, onSave, onDone, onClose }: {
  battle: ZBattle; mode: ZoneMode; effects?: string[]; title: string; canQuick?: boolean;
  after?: string; earns?: boolean; onSave: (z: ZBattle, mode: ZoneMode) => void; onDone: (z: ZBattle, mode: ZoneMode) => void; onClose: () => void;
}) {
  const [z, setZ] = useState<ZBattle>(() => structuredClone(battle));
  const [mode, setMode] = useState<ZoneMode>(mode0);
  const [sel, setSel] = useState<string>();
  // In the shooting step: fight an enemy beside it in melee instead (after an Advance).
  const [brawl, setBrawl] = useState(false);
  // Charge: the enemy tapped, waiting for the square to strike from.
  const [chargeAt, setChargeAt] = useState<string>();
  // The picked unit's orders are open over the board.
  const [menu, setMenu] = useState(false);
  // The order picked in them that waits for a square (a move, Arrive) or an enemy (Charge).
  const [order, setOrder] = useState<'advance' | 'rush' | 'charge' | 'arrive'>();
  // The spell to cast with the next order, as 'name|target id'.
  const [cast, setCast] = useState('');
  // Who its abilities on activation go to (Mend's friend, a hex's enemy); '' leaves it to the best pick.
  const [aid, setAid] = useState('');
  // The pick of its either-or rule for this activation (Wreck-Core Reactor).
  const [choice, setChoice] = useState<'' | 'a' | 'b'>('');
  // How long the log was before the last step: what came after is what just happened.
  const [seen, setSeen] = useState(Math.max(0, battle.log.length - 3));
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [odds, setOdds] = useState<ZForecast | 'busy' | null>(null);
  const [showEnd, setShowEnd] = useState(battle.phase === 'ended');
  const worker = useRef<Worker | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const { state } = useStore();
  // Each unit's portrait: its force's unit when it has one (the tracker's unit id is the force's), else one from its name.
  const forceUnits = useMemo(() => new Map(state.forces.flatMap((f) => f.units.map((u) => [u.id, u] as const))), [state.forces]);

  const mine = (s: SideIx) => z.members.some((m) => m.side === s && !m.ai);
  const anyMine = mine(0) || mine(1);
  // Whose battle it is doesn't change when the AI takes over: colors, names and the result stay the player's.
  const ours = (s: SideIx) => playerSide(z, s);
  const anyOurs = ours(0) || ours(1);
  useCaptures(z.control);
  useEnding(z.phase === 'ended' ? endingFor(z.result?.winner ?? 'draw', ([0, 1] as SideIx[]).filter(ours)) : 'playing');
  const sideName = (s: SideIx) => z.members.filter((m) => m.side === s).map((m) => m.name).join(' & ') || `Side ${s + 1}`;
  const tone = (s: SideIx) => (anyOurs ? (ours(s) ? 'mine' : 'foe') : s === 0 ? 'mine' : 'foe');

  /** Plays a step on a copy, shows it and saves it. */
  const step = (fn: (b: ZBattle) => void) => {
    const next = structuredClone(z);
    fn(next);
    if (next.log.length > z.log.length) setSeen(z.log.length);
    setZ(next);
    onSave(next, mode);
    return next;
  };
  const clearPick = () => { setBrawl(false); setChargeAt(undefined); setMenu(false); setOrder(undefined); setCast(''); setAid(''); setChoice(''); };

  // The AI's turns (and the join step when nobody needs to pick), one at a time with a pause between.
  const aiDue = z.phase === 'join' ? !anyMine : (z.phase === 'deploy' || z.phase === 'battle') && !mine(z.turn);
  useEffect(() => {
    if (!aiDue) return;
    const t = window.setTimeout(() => step((b) => {
      if (b.phase === 'join') { autoJoin(b, 0); autoJoin(b, 1); startDeploy(b); return; }
      if (b.phase === 'deploy') { autoDeploy(b, b.turn); return; }
      if (b.pending) { attackNow(b); return; }
      const o = aiTurn(b, b.turn);
      if (o) act(b, o, true);
      else endNow(b);
    }), ACTION_PAUSE);
    return () => window.clearTimeout(t);
  }, [z, aiDue]);

  useEffect(() => () => worker.current?.terminate(), []);
  const runForecast = () => {
    worker.current?.terminate();
    const w = new Worker(new URL('../rules/zone/forecast.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    setOdds('busy');
    w.onmessage = (e: MessageEvent<{ result: ZForecast }>) => { setOdds(e.data.result); w.terminate(); worker.current = null; };
    w.postMessage({ id: 1, battle: z, n: forecastSims(isPhone()) });
  };

  const unit = sel ? unitById(z, sel) : undefined;
  const myTurn = (z.phase === 'deploy' || z.phase === 'battle') && mine(z.turn);
  // The second step of a move-then-shoot: the unit that moved, to shoot now.
  const pend = z.phase === 'battle' && z.pending ? unitById(z, z.pending.unit) : undefined;
  const attacking = !!pend && myTurn;
  const canAct = !!unit && z.phase === 'battle' && myTurn && !pend && unit.side === z.turn && ready(z, unit.side).some((u) => u.id === unit.id);
  const canDeploy = !!unit && z.phase === 'deploy' && myTurn && unit.side === z.turn && toDeploy(z, unit.side).some((u) => u.id === unit.id);
  const acts = canAct ? actions(z, unit!) : [];
  const mineReady = z.phase === 'battle' && myTurn ? ready(z, z.turn) : [];
  // The squares an Advance and a Rush reach, and the ones it could shoot from after an Advance.
  const near = useMemo(() => {
    const to = (a: 'advance' | 'rush') => new Set(canAct && (unit!.sq >= 0 || unit!.aboard) && acts.includes(a) ? [...moves(z, unit!, a).keys()].filter((sq) => sq !== unit!.sq) : []);
    const advance = to('advance');
    return { advance, rush: to('rush'), firing: new Set([...advance].filter((sq) => shootable({ b: z }, unit!, sq).length)) };
  }, [z, sel, canAct]);
  const charges = useMemo(() => (canAct && acts.includes('charge') ? chargeTargets(z, unit!) : []), [z, sel, canAct]);
  // On a phone the board may be scrolled off: bring it back when a pop-up comes up on it.
  useEffect(() => { if (attacking || menu) field.current?.scrollIntoView?.({ block: isPhone() ? 'start' : 'nearest', behavior: 'smooth' }); }, [attacking, menu]);
  const shots = useMemo(() => (attacking ? shootable({ b: z }, pend!) : []), [z, attacking]);
  const brawls = useMemo(() => (attacking && z.pending?.melee ? meleeTargets(z, pend!) : []), [z, attacking]);
  // What the attack step is about: shooting, or the fight beside it when that was picked or is all there is.
  const kind: AttackKind = canAct ? 'charge' : brawls.length && (brawl || !shots.length) ? 'melee' : 'shoot';
  // The squares the picked charge can strike from.
  const chargeFroms = charges.find((c) => c.target.id === chargeAt)?.froms ?? [];
  const spells = useMemo(() => (canAct ? castable(z, unit!) : []), [z, sel, canAct]);
  const usable = useMemo(() => (canAct ? onActivation(z, unit!) : []), [z, sel, canAct]);
  // Transports the picked unit can get into: with its move, or as it deploys.
  const rides = useMemo(() => (canAct ? boardable(z, unit!) : canDeploy ? ridesFor(z, unit!) : []), [z, sel, canAct, canDeploy]);
  // The one it is in, on its turn to get out.
  const ride = canAct ? rideOf(z, unit!) : undefined;
  const either = canAct ? choiceOf(unit!) : undefined;
  const lit = useMemo(() => {
    if (canDeploy) return new Set(deploySquares(z, unit!));
    if (canAct && order === 'arrive') return new Set(arriveSquares(z, unit!));
    if (canAct && order === 'charge') return new Set(chargeFroms);
    if (canAct && (order === 'advance' || order === 'rush')) return near[order];
    return canAct && menu ? new Set([...near.advance, ...near.rush]) : new Set<number>();
  }, [z, sel, canDeploy, near, order, chargeAt, menu]);
  // The enemies ringed in red: the ones the picked unit can charge, or shoot (or fight) in the shooting step.
  const targets = attacking ? (kind === 'melee' ? brawls : shots) : canAct && (menu || order === 'charge') ? charges.map((c) => c.target) : [];
  const targetable = new Set(targets.map((t) => t.id));
  // What each attack would likely do, once the player is choosing between them.
  const choosing = attacking || (canAct && order === 'charge');
  // One enemy at a time after the list is on screen: on a phone a long list takes a second or two to work out.
  const [previews, setPreviews] = useState<Map<string, ZPreview>>(NO_PREVIEWS);
  useEffect(() => {
    setPreviews(NO_PREVIEWS);
    if (!choosing) return;
    const left = [...targets];
    const done = new Map<string, ZPreview>();
    const next = () => {
      const t = left.shift();
      if (!t) return;
      done.set(t.id, previewAttack(z, (pend ?? unit)!, t, kind));
      setPreviews(new Map(done));
      timer = window.setTimeout(next);
    };
    let timer = window.setTimeout(next);
    return () => window.clearTimeout(timer);
  }, [z, sel, choosing, kind]);

  // Picks the unit to deploy when it's the player's turn and nothing is picked, and the unit that's to shoot. In the
  // battle the player picks the unit to activate (a tap on it once picked holds it, so it isn't picked for them).
  useEffect(() => {
    if (!myTurn) return;
    if (pend) { if (sel !== pend.id) setSel(pend.id); return; }
    if (z.phase !== 'deploy') return;
    const pool = toDeploy(z, z.turn);
    if (!pool.some((u) => u.id === sel)) { setSel(pool[0]?.id); clearPick(); }
  }, [z, myTurn]);
  // Each of the player's turns in the battle starts with nothing picked.
  useEffect(() => { if (myTurn && z.phase === 'battle' && !z.pending) { setSel(undefined); clearPick(); } }, [myTurn, z.phase]);
  // At the start of a round the player's units in Ambush aren't on the board to tap: open the first one's orders for them.
  // Keyed on the battle, so Cancel leaves it shut until something changes (the next one placed or kept waiting).
  useEffect(() => {
    if (!myTurn || z.phase !== 'battle' || !z.placing || z.pending) return;
    const first = ready(z, z.turn)[0];
    if (!first) return;
    setSel(first.id);
    clearPick();
    setMenu(true);
  }, [z, myTurn]);

  const go = (action: Action, o: Partial<Order> = {}) => {
    if (!canAct) return;
    const k = cast.lastIndexOf('|');
    const order: Order = { unit: unit!.id, action, ...(cast ? { spell: { name: cast.slice(0, k), targets: [cast.slice(k + 1)] } } : {}), ...(aid ? { aid } : {}), ...(choice ? { choice } : {}), ...o };
    step((b) => act(b, order, 'always'));
    clearPick();
  };
  const attackGo = (target?: string, melee = false) => {
    step((b) => attackNow(b, target, !target, melee));
    clearPick();
  };
  // Charge an enemy: straight away when there's only one square to strike from, else light them up to pick one.
  const chargeGo = (id: string) => {
    const froms = charges.find((c) => c.target.id === id)?.froms ?? [];
    if (froms.length === 1) go('charge', { target: id, to: froms[0] });
    else setChargeAt(id);
  };
  // Picks a unit: one of the player's still to act opens its orders, any other only shows.
  const pick = (u: ZUnit) => {
    setSel(u.id);
    clearPick();
    if (mineReady.includes(u)) setMenu(true);
  };
  // An order from the pop-up: Hold and Recover go at once, the rest wait for a square or an enemy.
  const choose = (a: Action) => {
    setMenu(false);
    if (a === 'hold' || a === 'idle' || a === 'wait') go(a);
    else if (a !== 'board') setOrder(a);
  };
  // Back from a square or enemy to the orders.
  const back = () => { setOrder(undefined); setMenu(true); };
  const cancel = () => { setSel(undefined); clearPick(); };

  const clickSquare = (sq: number) => {
    if (canDeploy && lit.has(sq)) { step((b) => deploy(b, unit!.id, sq)); return; }
    // A square with one unit in it: the whole square stands for the unit, which is small on a phone.
    const [only, ...more] = here.get(sq) ?? [];
    if (only && !more.length && (attacking || !lit.has(sq))) { clickUnit(only); return; }
    if (attacking) return;
    if (canAct && order === 'charge') { if (chargeAt && lit.has(sq)) go('charge', { target: chargeAt, to: sq }); return; }
    if (canAct && order) { if (lit.has(sq)) go(order, { to: sq }); return; }
    // Straight from the orders: a lit square is a move there.
    if (canAct && menu && lit.has(sq)) { go(near.advance.has(sq) ? 'advance' : 'rush', { to: sq }); return; }
    if (z.phase === 'battle') cancel();
  };
  const clickUnit = (u: ZUnit) => {
    if (attacking) { if (targetable.has(u.id)) attackGo(u.id, kind === 'melee'); return; }
    if (canAct && order) {
      if (order === 'charge' && targetable.has(u.id) && !lit.has(u.sq)) chargeGo(u.id);
      // A unit already on a square the move reaches: the tap is for the square.
      else if (lit.has(u.sq)) clickSquare(u.sq);
      return;
    }
    if (canAct && menu) {
      if (u === unit) return;
      if (targetable.has(u.id)) { choose('charge'); return; }
    }
    if (z.phase === 'battle') pick(u);
    else { setSel(u.id); clearPick(); }
  };

  const toQuick = () => {
    if (!confirmAction(`Let the AI finish the battle for both sides?${earns ? ` Rewards drop to Quick: ${rewardText('quick')}.` : ''}`)) return;
    setMode('quick');
    const next = structuredClone(z);
    handOver(next);
    setZ(next);
    onSave(next, 'quick');
  };
  const skip = () => step((b) => { handOver(b); playOut(b); });

  // ---- The pop-ups over the board: a unit's orders, who a charge goes to, and the shooting step ----
  const face = (u: ZUnit) => { const fu = forceUnits.get(u.id.slice(u.id.indexOf('|') + 1)); return fu ? <Portrait unit={fu} title="" /> : <EmblemBadge emblem={echoPortrait(u.name)} title="" />; };
  /** What an order comes to for this unit, here. */
  const tip = (a: Action) => {
    const s = speed(z, unit!);
    const guns = hasGuns(unit!);
    if (ride && a === 'hold') return `Ride on in ${ride.name}`;
    if (ride && a === 'advance') return `Get out within a square of ${ride.name}${guns ? `, then shoot${near.firing.size ? ' (from a dotted square)' : ': no enemy in reach'}` : ''}`;
    if (ride && a === 'charge') return `Get out straight into melee: ${enemies(charges.length)}`;
    if (a === 'hold') return guns ? `Stay put, then shoot: ${enemies(shootable({ b: z }, unit!).length)}` : 'Stay put';
    if (a === 'advance') return `Move up to ${squares(s.advance)}${guns ? `, then shoot${near.firing.size ? ' (from a dotted square)' : ': no enemy in reach'}` : ', or fight an enemy beside it'}`;
    if (a === 'rush') return `Move up to ${squares(s.rush)}, no shooting`;
    if (a === 'charge') return `Move and fight in melee: ${enemies(charges.length)}`;
    return ACTION_TIP[a];
  };
  // Beside the unit, not over it: on the half of the board it isn't on.
  const upAt = (attacking ? pend : ride ?? unit)?.sq ?? -1;
  const side = upAt >= 0 && xy(z.board, upAt)[0] >= z.board.w / 2 ? 'left' : 'right';
  let pop = null;
  if (canAct && menu) {
    pop = (
      <BoardPop key="orders" side={side} label={`Orders for ${unit!.name}`} onClose={cancel}>
          <h3>{unit!.name}</h3>
          {acts.includes('idle') ? <p className="small muted">Shaken: it can only spend the activation recovering.</p>
            : acts.includes('wait') && <p className="small muted">Waiting in Ambush.{acts.includes('arrive') ? '' : ' No square is over 9" from every enemy this round.'}</p>}
          <div className="zb-pop-acts">
            {acts.filter((a) => a !== 'board').map((a) => (
              <button key={a} className={`act-${a}`} onClick={() => choose(a)}>
                <b>{ride && a !== 'charge' ? (a === 'advance' ? 'Get out' : a === 'hold' ? 'Stay aboard' : ORDER_NAME[a]) : ORDER_NAME[a]}</b><span className="small muted">{tip(a)}</span>
              </button>
            ))}
            {rides.map((t) => (
              <button key={t.id} className="act-board" onClick={() => go('board', { target: t.id })}>
                <b>Get into {t.name}</b><span className="small muted">Takes {spaces(unit!)} of {spacesLeft(z, t)} free spaces, and ends its activation</span>
              </button>
            ))}
          </div>
          {(usable.length > 0 || either) && !acts.includes('idle') && (
            <div className="zb-pop-abil small">
              <b>As it activates</b>
              {either && (
                <label className="field small">Pick one
                  <select value={choice} onChange={(e) => setChoice(e.target.value as typeof choice)}>
                    <option value="">Neither</option>
                    <option value="a">{either.a}</option>
                    <option value="b">{either.b}</option>
                  </select>
                </label>
              )}
              {usable.map((a, i) => a.auto ? <div key={i} className="muted">{a.label}</div>
                : a.targets.length ? (
                  <label key={i} className="field small">{a.label}
                    <select value={aid} onChange={(e) => setAid(e.target.value)}>
                      <option value="">The best pick</option>
                      {a.targets.map((t) => <option key={t.id} value={t.id}>{t === unit ? 'Itself' : t.name} ({woundsLeft(t)}/{maxWoundsOf(t.p)} wounds)</option>)}
                    </select>
                  </label>
                ) : <div key={i} className="muted">{a.label}: {a.label.startsWith('Heals') ? 'nobody hurt in reach' : 'nobody in reach'}</div>)}
            </div>
          )}
          {spells.length > 0 && !acts.includes('idle') && (
            <label className="field small">Cast with this order ({unit!.tokens} token{unit!.tokens === 1 ? '' : 's'})
              <select value={cast} onChange={(e) => setCast(e.target.value)}>
                <option value="">No spell</option>
                {spells.flatMap((s) => s.targets.map((t) => <option key={`${s.spell.name}|${t.id}`} value={`${s.spell.name}|${t.id}`}>{s.spell.name} ({s.spell.threshold}) on {t.name}</option>))}
              </select>
            </label>
          )}
          <button className="ghost" onClick={cancel}>Cancel</button>
      </BoardPop>
    );
  } else if (canAct && order === 'charge' && !chargeAt) {
    pop = (
      <BoardPop key="charge" side={side} label={`${unit!.name} charges`} onClose={back}>
          <h3>{unit!.name}: charge who?</h3>
          <TargetList targets={targets} kind="charge" previews={previews} face={face} onPick={(t) => chargeGo(t.id)} />
          <button className="ghost" onClick={back}>Back</button>
      </BoardPop>
    );
  } else if (attacking) {
    pop = (
      <BoardPop key="attack" side={side} label={`${pend!.name} attacks`}>
          <h3>{pend!.name}: {targets.length ? (kind === 'melee' ? 'fight who?' : 'shoot who?') : 'nobody in reach'}</h3>
          {shots.length > 0 && brawls.length > 0 && (
            <div className="zb-pop-kind">
              <button className={`small${kind === 'shoot' ? ' on' : ''}`} aria-pressed={kind === 'shoot'} onClick={() => setBrawl(false)}>Shoot</button>
              <button className={`small${kind === 'melee' ? ' on' : ''}`} aria-pressed={kind === 'melee'} onClick={() => setBrawl(true)}>Fight in melee</button>
            </div>
          )}
          {kind === 'melee' && <p className="small muted">Not a charge: no Impact or charge bonuses.</p>}
          <TargetList targets={targets} kind={kind} previews={previews} face={face} onPick={(t) => attackGo(t.id, kind === 'melee')} />
          <button className={targets.length ? 'ghost' : 'primary'} onClick={() => attackGo()}>{targets.length ? (kind === 'melee' ? 'Don\'t attack' : 'Hold fire') : 'End activation'}</button>
      </BoardPop>
    );
  }
  // Above the board for the whole battle, saying what a tap does now; it keeps its place and height either way, so the
  // board doesn't jump when an order starts waiting for a square or an enemy.
  const waiting = canAct && !!order && !pop;
  const toPlace = z.phase === 'deploy' && myTurn ? toDeploy(z, z.turn).length : 0;
  const hint = (z.phase === 'battle' || z.phase === 'deploy') && (
    <div className={`zb-pop-hint small${myTurn ? '' : ' idle'}`} role="status">
      <span className="grow">{!myTurn ? `${sideName(z.turn)} is ${z.phase === 'deploy' ? 'deploying' : 'acting'}…`
        : z.phase === 'deploy' ? <><b>Deploy {unit?.name ?? 'a unit'}:</b> tap a lit square. {toPlace > 1 ? `${toPlace} units left to place.` : 'The last one to place.'}</>
        : attacking ? (targets.length ? <><b>{pend!.name}:</b> pick an enemy from the list, or tap one ringed in red.</> : <><b>{pend!.name}</b> has nobody in reach.</>)
        : canAct && order === 'charge' && chargeAt ? <><b>{unit!.name}:</b> tap a lit square beside {unitById(z, chargeAt)?.name ?? 'the enemy'} to strike from there.</>
        : canAct && order === 'charge' ? <><b>{unit!.name}:</b> pick who to charge.</>
        : canAct && order === 'arrive' ? <><b>{unit!.name}:</b> tap a lit square to come on from Ambush.</>
        : canAct && order ? <><b>{unit!.name}:</b> tap a lit square to {ride ? 'get out' : order === 'rush' ? 'Rush' : 'Advance'} there.{order === 'advance' && near.firing.size ? ' It can shoot from a dotted one.' : ''}</>
        : ride && menu && !acts.includes('idle') ? <><b>{unit!.name}</b> is aboard {ride.name}: get out on a lit square, or stay aboard.</>
        : canAct && menu && unit!.sq >= 0 && !acts.includes('idle') ? <><b>{unit!.name}:</b> pick an order, or tap a square: cyan to Advance, gold to Rush.</>
        : z.placing ? <><b>Start of the round.</b> Your units in Ambush wait above the board. Tap one to bring it on or keep it waiting.</>
        : <><b>Your turn.</b> Tap a unit marked in gold ({mineReady.length} left to act).</>}</span>
      {waiting && <button className="small" onClick={() => (chargeAt ? setChargeAt(undefined) : back())}>Back</button>}
    </div>
  );
  const last = z.phase !== 'join' && z.phase !== 'deploy' && <LastAction lines={z.log.slice(seen)} tone={(l) => (l.side === undefined ? '' : tone(l.side))} />;

  // ---- The board ----
  const W = z.board.w;
  const cells = Array.from({ length: W * z.board.h }, (_, i) => i);
  const here = new Map<number, ZUnit[]>();
  for (const u of onTable(z)) here.set(u.sq, [...(here.get(u.sq) ?? []), u]);
  const marker = new Map(z.board.objectives.map((o, i) => [o.sq, i]));
  const deployOf = new Map<number, SideIx>();
  if (z.phase === 'deploy' || z.phase === 'join') z.board.deploy.forEach((sqs, s) => sqs.forEach((sq) => deployOf.set(sq, s as SideIx)));
  // Until one is picked, a chevron over each unit that can still act shows what to tap.
  const cueReady = !order && !attacking;
  const lastPath = [...z.log].reverse().find((l) => l.path)?.path;

  const board = (
    <div className="zb-field" ref={field}>
    <div className="zb-board" style={{
      gridTemplateColumns: `repeat(${W}, minmax(0, 1fr))`,
      // Short of the screen's height, so the whole board shows without scrolling (on a phone the width rules).
      maxWidth: `max(300px, calc((100vh - 234px) *${W / z.board.h}))`,
    }}>
      {cells.map((i) => {
        const [x, y] = xy(z.board, i);
        const t = z.board.terrain[i];
        const m = marker.get(i);
        const holder = m !== undefined ? z.control[m] : undefined;
        const cls = [
          'zb-sq',
          (x + 1) % 2 === 0 && x < W - 1 ? 'zr' : '', (y + 1) % 2 === 0 && y < z.board.h - 1 ? 'zb' : '',
          t ? terrainClass(t) : '',
          deployOf.has(i) ? `dep${tone(deployOf.get(i)!)}` : '',
          lit.has(i) ? 'lit' : '', lit.has(i) && (order === 'rush' || (menu && !near.advance.has(i))) ? 'far' : '', lit.has(i) && canAct && order !== 'rush' && order !== 'charge' && near.firing.has(i) ? 'fires' : '', canAct && (menu || order) && (ride ?? unit!).sq === i ? 'here' : '',
          lastPath && (lastPath[0] === i || lastPath[1] === i) ? 'last' : '',
        ].filter(Boolean).join(' ');
        const tip = [t ? terrainTip(t) : '', m !== undefined ? `Objective ${m + 1}${holder === '' || holder === undefined ? '' : holder === 'x' ? ' (contested)' : ` (held by ${sideName(holder)})`}${z.gone[m] ? ' (gone)' : ''}` : ''].filter(Boolean).join(' · ');
        return (
          <div key={i} className={cls} onClick={() => clickSquare(i)} data-tip={tip || undefined} data-zone={zoneOf(z.board, i)}>
            {t && <TerrainPicture t={t} />}
            {m !== undefined && !z.gone[m] && <ObjectiveRing held={holder === 0 || holder === 1 ? tone(holder) : holder === 'x' ? 'x' : ''} />}
            {(here.get(i) ?? []).map((u) => <Token key={u.id} u={u} fu={forceUnits.get(u.id.slice(u.id.indexOf('|') + 1))} tone={tone(u.side)} sel={u.id === sel} can={targetable.has(u.id)} est={previews.get(u.id)} cue={cueReady && mineReady.includes(u) && u.id !== sel} riders={cargoOf(z, u).length} done={u.activated && z.phase === 'battle'} onClick={(e) => { e.stopPropagation(); clickUnit(u); }} />)}
          </div>
        );
      })}
    </div>
    <ZoneFx z={z} field={field} mine={(s) => tone(s) === 'mine'} />
    {pop}
    </div>
  );

  // At the start of a round the player's units in Ambush sit off the board: show them right above it, marked in gold.
  // Units riding in the player's transports aren't on the board either: they sit in a strip of their own.
  const riding = (z.phase === 'battle' || z.phase === 'deploy') ? z.units.filter((u) => u.aboard && mine(u.side) && rideOf(z, u) && !u.destroyed && !u.routed) : [];
  const rideStrip = riding.length > 0 && !attacking && !z.placing && (
    <div className="zb-ambush riding small">
      <span><b>Aboard.</b> <span className="muted">{z.phase === 'battle' && myTurn ? 'Tap one marked in gold to get it out.' : 'They get out when they activate.'}</span></span>
      <div className="zb-ambush-row">
        {riding.map((u) => (
          <span key={u.id} className="zb-ambush-unit">
            <Token u={u} fu={forceUnits.get(u.id.slice(u.id.indexOf('|') + 1))} tone={tone(u.side)} sel={u.id === sel} can={false} cue={cueReady && mineReady.includes(u) && u.id !== sel} done={u.activated && z.phase === 'battle'} onClick={() => { if (z.phase === 'battle' && !(attacking || order)) pick(u); }} />
            <span className="small">{u.name}<br /><span className="muted">in {rideOf(z, u)!.name}</span></span>
          </span>
        ))}
      </div>
    </div>
  );

  const ambushers = z.phase === 'battle' && z.placing && myTurn && !attacking ? mineReady.filter((u) => u.sq < 0) : [];
  const ambushStrip = ambushers.length > 0 && (
    <div className="zb-ambush small">
      <span><b>Waiting in Ambush.</b> <span className="muted">Tap one to bring it on or keep it waiting.</span></span>
      <div className="zb-ambush-row">
        {ambushers.map((u) => (
          <span key={u.id} className="zb-ambush-unit">
            <Token u={u} fu={forceUnits.get(u.id.slice(u.id.indexOf('|') + 1))} tone={tone(u.side)} sel={u.id === sel} can={false} cue={cueReady} done={false} onClick={() => pick(u)} />
            <span className="small">{u.name}</span>
          </span>
        ))}
      </div>
    </div>
  );

  // ---- The panels ----
  const vp = vpOf(z);
  const head = (
    <div className="zb-head small">
      <span className={`zb-score ${tone(0)}`}>{sideName(0)} <b>{vp[0]}</b></span>
      <span className="muted">victory points</span>
      <span className={`zb-score ${tone(1)}`}>{sideName(1)} <b>{vp[1]}</b></span>
      <span className="grow" />
      {z.phase === 'battle' && <span>Round {z.round}/{z.rounds} · {sideName(z.turn)} to act</span>}
      {z.phase === 'deploy' && <span>Deployment · {sideName(z.turn)}</span>}
      <span className="tag" data-tip={earns ? `${rewardText(mode)}, no match bonus or Strategic Asset` : undefined}>{z.practice ? 'Practice' : mode === 'command' ? 'Command' : 'Quick'}</span>
    </div>
  );

  let orders;
  if (z.phase === 'join') {
    const heroes = z.units.filter((u) => mine(u.side) && isHeroUnit(u) && !u.joinedTo && joinTargets(z, u).length);
    orders = (
      <div className="zb-panel">
        <h3>Heroes join units</h3>
        <p className="small muted">A hero can join one of your units and fight as part of it, or fight on its own. Then start deployment.</p>
        {heroes.length ? heroes.map((h) => (
          <label key={h.id} className="field small">{h.name}
            <select value="" onChange={(e) => e.target.value && step((b) => joinHero(b, h.id, e.target.value))}>
              <option value="">Fights on its own</option>
              {joinTargets(z, h).map((t) => <option key={t.id} value={t.id}>Joins {t.name}</option>)}
            </select>
          </label>
        )) : <p className="muted small">No heroes left to join a unit.</p>}
        {z.units.filter((u) => mine(u.side) && u.joinedTo).map((h) => <div key={h.id} className="small muted">{h.name} joined {unitById(z, h.joinedTo!)?.name}.</div>)}
        <button className="primary" onClick={() => step((b) => { for (const s of [0, 1] as SideIx[]) if (!mine(s)) autoJoin(b, s); startDeploy(b); })}>Start deployment</button>
      </div>
    );
  } else if (z.phase === 'deploy') {
    const left = myTurn ? toDeploy(z, z.turn) : [];
    orders = (
      <div className="zb-panel">
        <h3>Deployment</h3>
        {myTurn ? (
          <>
            <p className="small muted">{deployHint(z, z.turn)}</p>
            <div className="zb-list">
              {left.map((u) => <button key={u.id} className={`ghost small${u.id === sel ? ' on' : ''}`} onClick={() => setSel(u.id)}>{u.name}{u.scout ? ' (Scout)' : ''}{u.ambush ? ' (Ambush)' : ''}</button>)}
            </div>
            {canDeploy && rides.map((t) => <button key={t.id} className="small" onClick={() => step((b) => deploy(b, unit!.id, { into: t.id }))}>Aboard {t.name} (takes {spaces(unit!)} of {spacesLeft(z, t)} spaces)</button>)}
            {unit?.ambush && canDeploy && <button className="small" onClick={() => step((b) => deploy(b, unit.id, 'ambush'))}>Hold in Ambush</button>}
            {canDeploy && !lit.size && !unit!.ambush && <button className="small" onClick={() => step((b) => autoDeploy(b, b.turn))}>No room: keep it in reserve</button>}
            <button onClick={() => step((b) => autoDeploy(b, b.turn, true))} data-tip="Deploys every unit left, both sides">Auto-deploy</button>
          </>
        ) : <p className="small muted">{sideName(z.turn)} is deploying…</p>}
      </div>
    );
  } else if (z.phase === 'battle') {
    orders = (
      <div className="zb-panel">
        <h3>{z.placing ? (myTurn ? 'Ambush' : `${sideName(z.turn)} is placing Ambushers…`) : myTurn ? 'Your activation' : `${sideName(z.turn)} is acting…`}</h3>
        {myTurn && (() => {
          const reserve = mineReady.filter((u) => u.sq < 0 && !u.aboard);
          return (
            <>
              {/* The bar over the board says what a tap does; here, just how much of the round is left and how to look at a unit. */}
              {!attacking && (z.placing
                ? <p className="small muted">Before anyone activates, the sides take turns placing units from Ambush. Each comes on over 9" from every enemy and then activates this round as usual.{z.round >= z.rounds ? ' This is the last round: a unit placed now can\'t seize or contest markers.' : ''}</p>
                : <p className="small muted">{mineReady.length} unit{mineReady.length === 1 ? '' : 's'} left to act this round. A tap on any other unit shows its profile here.</p>)}
              {!attacking && reserve.length > 0 && (
                <div className="zb-list">
                  <span className="small muted">In Ambush:</span>
                  {reserve.map((u) => <button key={u.id} className={`ghost small${u.id === sel ? ' on' : ''}`} onClick={() => pick(u)}>{u.name}</button>)}
                </div>
              )}
            </>
          );
        })()}
      </div>
    );
  } else {
    orders = <div className="zb-panel"><h3>The battle is over</h3></div>;
  }

  // The last blow plays out on the board, then the result takes the window (the board is folded away under it).
  useEffect(() => {
    if (z.phase !== 'ended') return;
    setSel(undefined);
    const t = window.setTimeout(() => setShowEnd(true), END_PAUSE);
    return () => window.clearTimeout(t);
  }, [z.phase]);
  const card = unit && <UnitCard z={z} u={unit} />;
  const log = <BattleLog lines={z.log} open={open} setOpen={setOpen} />;
  const tools = (
    <div className="row wrap small">
      {z.phase !== 'ended' && mode === 'command' && canQuick && anyMine && <button className="small" onClick={toQuick} data-tip={`The AI plays the rest for both sides.${earns ? ` Rewards drop to Quick: ${rewardText('quick')}` : ''}`}>Let the AI finish</button>}
      {z.phase !== 'ended' && !anyMine && <button className="small" onClick={skip} data-tip="The AI plays out the rest at once">Skip to the end</button>}
      {z.phase !== 'ended' && <button className="small" onClick={runForecast} disabled={odds === 'busy'} data-tip="The AI plays it out from here many times over">Forecast</button>}
      {odds && odds !== 'busy' && <span className="muted">{sideName(0)} {Math.round((odds.wins[0] / odds.n) * 100)}% · {sideName(1)} {Math.round((odds.wins[1] / odds.n) * 100)}% · draw {Math.round((odds.draws / odds.n) * 100)}% ({odds.n} tries)</span>}
      {odds === 'busy' && <span className="muted">Forecasting…</span>}
    </div>
  );

  const [gold, red] = tone(0) === 'mine' ? [sideName(0), sideName(1)] : [sideName(1), sideName(0)];
  const key = <ZoneKey z={z} names={anyOurs ? ['you', 'the enemy'] : [gold, red]} />;

  let result;
  if (z.phase === 'ended' && showEnd) {
    const r = z.result!;
    // Victory or defeat only when players hold one side; with players on both, or none, it names who won.
    const won = r.winner !== 'draw' && ours(0) !== ours(1) ? ours(r.winner) : undefined;
    result = (
      <ResultPage
        title={r.winner === 'draw' ? 'A draw' : won === undefined ? `${sideName(r.winner)} wins` : won ? 'Victory' : 'Defeat'}
        tone={r.winner === 'draw' ? 'draw' : won === undefined ? 'plain' : won ? 'win' : 'loss'}
        outcome={`${r.why.charAt(0).toUpperCase()}${r.why.slice(1)}.`}
        facts={([0, 1] as SideIx[]).flatMap((s) => [
          { label: `${sideName(s)}: victory points`, value: vp[s] },
          { label: `${sideName(s)}: army lost`, value: `${r.lost[s]} pts` },
        ])}
        details={[
          { title: 'The board at the end', body: <>{board}{key}{card}</> },
          { title: 'Battle log', body: log },
        ]}
        actions={<button className="primary" onClick={() => onDone(z, mode)}>{z.practice ? 'Close' : 'Take the result'}</button>}
      >
        <p>{z.practice ? 'Practice: nothing is recorded.' : `Nothing is recorded until you take the result.${after ? ` ${after}` : ''}`}</p>
      </ResultPage>
    );
  }

  const skipped = notCounted(z.units);
  return (
    <GameFrame title={title} onBack={onClose} fill result={result} tools={<GameRules game="zone" />}
      end={z.phase === 'battle' ? {
        label: 'End now',
        banks: `The battle stops here and is scored as it stands: ${sideName(0)} ${vp[0]}, ${sideName(1)} ${vp[1]}.${z.practice ? '' : ' Losses so far count.'}`,
        onEnd: () => step((b) => endNow(b)),
      } : undefined}>
      <div className="zb">
        <div className="zb-main">
          {head}
          {hint}
          {last}
          {ambushStrip}
          {rideStrip}
          {board}
          <div className="zb-info">
            {key}
            <ZoneMission z={z} />
            {effects.length > 0 && <div className="small"><b>In play</b><ul className="zb-effects muted">{effects.map((e) => <li key={e}>{e}</li>)}</ul></div>}
            {skipped.length > 0 && <details className="small"><summary>Not counted here, or only in part ({skipped.length})</summary><ul className="zb-effects muted">{skipped.map((x) => <li key={x}>{x}</li>)}</ul></details>}
          </div>
        </div>
        <div className="zb-side">
          {orders}
          {card}
          {tools}
          {log}
        </div>
      </div>
    </GameFrame>
  );
}

const rewardText = (m: ZoneMode) => `${Math.round(ZONE_REWARDS[m].xp * 100)}% XP${ZONE_REWARDS[m].rolls ? ' and reward rolls' : ', no reward rolls'}`;

/** A pop-up over one side of the board, which stays live behind it. Without `onClose` it has to be answered: Escape does nothing. */
function BoardPop({ label, side, onClose, children }: { label: string; side: 'left' | 'right'; onClose?: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose ?? (() => {}));
  return (
    <div className={`zb-pop-back ${side}`}>
      <div ref={box} className="zb-pop" role="dialog" aria-label={label} tabIndex={-1}>{children}</div>
    </div>
  );
}

function Token({ u, fu, tone, sel, can, est, cue, riders = 0, done, onClick }: { u: ZUnit; fu?: Unit; tone: string; sel: boolean; can: boolean; est?: ZPreview; cue: boolean; riders?: number; done: boolean; onClick: (e: React.MouseEvent) => void }) {
  const left = woundsLeft(u);
  const max = maxWoundsOf(u.p);
  const models = alive(u.p).length;
  // The ring round the portrait is its wounds left, in its side's colour. A target (to charge or shoot) gets a bright ring and a red chevron bobbing over it, a unit of yours that can act a gold
  // one; the token clips its portrait, so the chevron sits on a wrapper around it.
  return (
    <span className={`zb-tok${isLarge(u) ? ' large' : ''}`}>
      <button data-zu={u.id} className={`zb-unit ${tone}${sel ? ' sel' : ''}${can ? ' can' : ''}${cue ? ' cue' : ''}${done ? ' done' : ''}${u.shaken ? ' shaken' : ''}`} onClick={onClick} style={{ ['--hp' as string]: `${Math.round((left / Math.max(1, max)) * 100)}%` }}
        data-tip={`${u.name}: ${alive(u.p).length} model${alive(u.p).length === 1 ? '' : 's'}, ${left}/${max} wounds${u.shaken ? ', Shaken' : ''}${u.worn ? ', Battle-Worn (-1 Quality, -1 Defense)' : ''}${done ? ', has acted' : ''}${riders ? `, ${riders} unit${riders === 1 ? '' : 's'} aboard` : ''}`}>
        {fu ? <Portrait unit={fu} title={u.name} /> : <EmblemBadge emblem={echoPortrait(u.name)} title={u.name} />}
      </button>
      {can && est && <span className="zb-est" aria-hidden="true">{est.kill >= 0.5 ? <Icon name="g:death-skull" /> : `~${Math.round(est.wounds)}`}</span>}
      {models > 1 && <span className="zb-n" aria-hidden="true">{models}</span>}
      {u.shaken && <span className="zb-shook" aria-hidden="true"><Icon name="g:knocked-out-stars" /></span>}
      {riders > 0 && <span className="zb-riders" aria-label={`${riders} aboard`}><Icon name="g:truck" />{riders}</span>}
      {u.worn && <span className="zb-worn" aria-label="Battle-Worn">−1</span>}
      {(can || cue) && <svg className={`zb-aim${can ? '' : ' cue'}`} viewBox="0 0 12 8" aria-hidden="true"><path d="M1.5 1.5 6 6l4.5-4.5" /></svg>}
    </span>
  );
}

function UnitCard({ z, u }: { z: ZBattle; u: ZUnit }) {
  const kits = u.p.kits;
  return (
    <div className="zb-panel small">
      <b>{u.name}</b> <span className="muted">{u.points} pts · {alive(u.p).length} model{alive(u.p).length === 1 ? '' : 's'} · {woundsLeft(u)}/{maxWoundsOf(u.p)} wounds{u.shaken ? ' · Shaken' : ''}{u.tokens ? ` · ${u.tokens} spell tokens` : ''}</span>
      {u.worn && <div><WornTag /></div>}
      {kits.map((k) => <div key={k.src + k.name} className="muted">{k.name}: Quality {k.quality}+, Defense {k.defense}+{k.tough > 1 ? `, Tough(${k.tough})` : ''}</div>)}
      <div className="muted">{[...new Set(u.p.guns.map((g) => g.label ? `${g.name} (${g.label})` : g.name))].join(' · ')}</div>
      {u.p.notes.length > 0 && <details className="muted"><summary>Not played in full: {u.p.notes.length} rule{u.p.notes.length === 1 ? '' : 's'}</summary><ul className="zb-effects">{u.p.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
      {u.effects.length > 0 && <div>{u.effects.map((e, i) => <span key={i} className="tag">{e.from}</span>)}</div>}
      {capacity(u) > 0 && <div>Transport: {capacity(u) - spacesLeft(z, u)} of {capacity(u)} spaces taken{cargoOf(z, u).length ? ` (${cargoOf(z, u).map((x) => x.name).join(', ')})` : ''}</div>}
      {u.aboard && <div>Aboard {rideOf(z, u)?.name}.</div>}
      {z.phase === 'deploy' && u.sq < 0 && !u.aboard && <div className="muted">Not deployed yet.</div>}
    </div>
  );
}

/** The log, newest first: one line each, the dice behind it on a tap. */
function BattleLog({ lines, open, setOpen }: { lines: LogLine[]; open: Set<number>; setOpen: (s: Set<number>) => void }) {
  const shown = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.kind !== 'deploy').reverse().slice(0, 80);
  const toggle = (i: number) => { const n = new Set(open); if (n.has(i)) n.delete(i); else n.add(i); setOpen(n); };
  return (
    <div className="zb-log small">
      {shown.map(({ l, i }) => (
        <div key={i} className={`zb-line ${l.kind}${l.side === undefined ? '' : ` s${l.side}`}`}>
          {l.dice?.length ? <button className="ghost small tap zb-dice-btn" onClick={() => toggle(i)} aria-expanded={open.has(i)} aria-label="Dice">{open.has(i) ? '▾' : '▸'}</button> : <span className="zb-dice-btn" />}
          <span>{l.text}{explain(l) && <span className="zb-why"> {explain(l)}.</span>}</span>
          {open.has(i) && l.dice && (
            <div className="zb-dice">
              {l.dice.map((d, k) => <div key={k}>{d.label}{d.need ? ` (${d.need}+)` : ''}: {d.rolls.length ? d.rolls.map((r, j) => <span key={j} className={d.need ? (r >= d.need ? 'ok' : 'no') : ''}>{r}</span>) : 'none'} → {d.ok}</div>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
