import { useEffect, useMemo, useRef, useState } from 'react';
import type { Campaign, Force } from '../../model/types';
import { unitPortrait } from '../../model/emblem';
import {
  ackStale, bankVictory, continueEndless, finalBoss, clearSave, gradeName, keep as keepShard, keepOptions, loadRun, runWon, slotOf, pickCard, rerollCards, pieceAt, pieceById, placeDraft, quitRun, ambushSwap, towerSwap, scoutMove, scoutMoveProblem, saveRun, staleSave, startWave,
  type KeepOption, type Phase, type RunMode, type SavedRun, type SaveSlot, type Tile, type TrainingRun,
} from '../../rules/training';
import { SHARD_TYPES, TRAINING } from '../../rules/downtimeData';
import { ROLES } from '../../rules/warpath/data';
import type { SquadRole } from '../../rules/warpath/types';
import { botCard } from '../../rules/training/bot';
import { confirmAction, toast } from '../ui';
import { GameFrame, StartBar } from '../GameFrame';
import { GameRules } from '../GameRules';
import { ResultPage } from '../ResultPage';
import { dropOnceSaved, newerRun, payWaiting, runPaid } from '../../model/runPay';
import { act } from './act';
import { CardOffer } from './CardOffer';
import { DamageMeter, WaveMeter } from './DamageMeter';
import { TrainingBuild } from './TrainingBuild';
import { FoeInfo } from './FoeInfo';
import { HudBar, type Speed } from './HudBar';
import { MapView } from './MapView';
import type { MoveRule } from './PieceActions';
import { PieceInfo } from './PieceInfo';
import { CombineHere, type Crafting } from './CombineList';
import { endReason, RunSummary } from './RunSummary';
import { SidePanel, wideSide, type Tab } from './SidePanel';
import { StartScreen } from './StartScreen';
import { WaveLine } from './WaveLine';
import { useBank, type BankNews } from './useBank';
import { useRunLoop } from './useRunLoop';
import { useAuto } from './useAuto';
import { freshRun } from './freshRun';
import { thisWeek, useSiegeSettle } from './useSiegeSettle';
import { useStore } from '../../model/store';
import { useCloud } from '../../cloud/CloudSync';
import { myBlueprints, newerSave } from '../../rules/training';
import { useBlueprintHidden, useBlueprintPick } from './blueprintPick';
import { useCloudRun } from './useCloudRun';
import { boardKey, combine, combineNow, rewind, type Combine } from '../../rules/training/combine';
import { goalOf, helpers, settleGoal } from '../../rules/training/goal';
import { nextSpot, nextStep, tooSoon } from '../../rules/training/nextStep';
import { play } from '../../sound/sound';

/** Do most of these pieces stand on the map's lower half? (The banner over the map then keeps to its top.) */
const mostlyLow = (run: TrainingRun, ids: number[]) =>
  ids.filter((id) => (pieceById(run, id)?.y ?? 0) > TRAINING.mapSize / 2).length > ids.length / 2;

/**
 * The Training sim: draft Shards into a maze, craft units from them and hold the base against endless waves. The run
 * saves at every build-phase change; XP banks as it lands. The engine is rules/training; this only wires it up.
 */
export default function TrainingModal({ force, c, onClose }: { force: Force; c?: Campaign; onClose: () => void }) {
  const portraits = useMemo(() => Object.fromEntries(force.units.map((u) => [u.id, unitPortrait(u, force)])), [force]);
  // The maze blueprint picked on the start screen shows as a ghost on the map (hidden at a press).
  const { state, save: saveNow } = useStore();
  const cloud = useCloud();
  const [bpId] = useBlueprintPick();
  const [bpHidden, setBpHidden] = useBlueprintHidden();
  const blueprint = myBlueprints(state.blueprints, cloud.email ?? undefined).find((b) => b.id === bpId);
  // What the run's end banked into the force, for its summary (the toast fades); null until then.
  const [news, setNews] = useState<BankNews | null>(null);
  const bank = useBank(force, c, setNews);
  // An older version's save is dropped first (and the start screen says so, once).
  const [cleared] = useState(() => staleSave(force.id));
  useEffect(() => ackStale(force.id), [force.id]);
  // Your own run and the Weekly Siege each have a save of their own, on this device and in the cloud.
  const readSaves = () => ({ own: loadRun(force.id, 'own'), siege: loadRun(force.id, 'siege') });
  const [local, setLocal] = useState<Record<SaveSlot, SavedRun | null>>(readSaves);
  // The run in progress is kept in the cloud too, so it can be picked up on another device: resume the newer save.
  const clouds = { own: useCloudRun(force.id, 'own'), siege: useCloudRun(force.id, 'siege') };
  // A run already paid out is not offered again, though its copies stay until the pay is saved.
  const payKey = (r: TrainingRun) => `training:${force.id}:${slotOf(r)}:${r.seed}`;
  const savedIn = (s: SaveSlot) => {
    const x = newerSave(local[s], clouds[s].saved);
    return x && !runPaid(payKey(x.run)) ? x : null;
  };
  // The next run is this week's Weekly Siege (picked at first if that is the run last saved); finished weeks are settled on opening.
  const [siege, setSiege] = useState(() => !!loadRun(force.id)?.run.siege);
  const saved = savedIn(siege ? 'siege' : 'own');
  const other = savedIn(siege ? 'own' : 'siege');
  // Normal (none), Hard or Insane, for the next run.
  const [mode, setMode] = useState<RunMode | undefined>(undefined);
  useSiegeSettle(c);
  const [run, setRun] = useState<TrainingRun | null>(null);
  const cloudRun = clouds[run ? slotOf(run) : siege ? 'siege' : 'own'];
  const [, setTick] = useState(0);
  const [speed, setSpeed] = useState<Speed>(1);
  const [paused, setPaused] = useState(false);
  /** The build panel (B): open, it holds a wave still. */
  const [showBuild, setShowBuild] = useState(false);
  /** The per-wave damage meter, remembered on this device. */
  const [meter, setMeter] = useState(() => { try { return localStorage.getItem('training.meter') === '1'; } catch { return false; } });
  const toggleMeter = () => setMeter((m) => { try { localStorage.setItem('training.meter', m ? '0' : '1'); } catch { /* no storage */ } return !m; });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'b' && e.key !== 'B') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      setShowBuild((v) => !v);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  // Hide the card offer for a look at the field.
  const [peek, setPeek] = useState(false);
  // The hand Shard the next tap places; a combine waiting for its spot; pieces a hovered row lights (`at`: where it would stand); the piece picked.
  const [pick, setPick] = useState<number | null>(0);
  const [crafting, setCrafting] = useState<Crafting | null>(null);
  const [focus, setFocus] = useState<{ ids: number[]; at?: number } | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  // An enemy tapped during a wave (its id), for its short card.
  const [foe, setFoe] = useState<number | null>(null);
  // The map and the panels: the main button brings the one it means into view, and lights it for a moment.
  const board = useRef<HTMLDivElement>(null);
  const [nudge, setNudge] = useState<{ on: 'map' | 'side'; n: number } | null>(null);
  // The last keep or combine, until anything else is done: it can be taken back (no dice are rolled in between).
  const undo = useRef<{ text: string; id: number; back: () => void } | null>(null);
  // A second tap of a double tap does nothing: the button (or the row that moved up) under the finger is another by then.
  const lastTap = useRef(-Infinity);
  const shownStep = useRef({ kind: '', at: 0 });
  // A Scout move or Ambush swap waiting for its spot or piece on the map.
  const [moving, setMoving] = useState<{ id: number; rule: MoveRule } | null>(null);
  const best = useRef(force.trainingBest ?? 0);
  // Base HP lost on each wave played this sitting (by wave), for the log: display only, never saved.
  const hpLost = useRef<Record<number, number>>({});
  const hpStart = useRef<number | null>(null);
  // Auto (debug): the bot plays (useAuto); and the side panel's tab on a phone (CSS shows them all on a wide screen).
  const [auto, setAuto] = useState(false);
  const [tab, setTab] = useState<Tab>('draft');

  /** Save the run between waves, here and (a moment later) in the cloud; not once it has moved on elsewhere. */
  const keep = (r: TrainingRun, soon = false) => {
    if (r.phase !== 'build' || cloudRun.movedOn) return;
    saveRun(r);
    if (soon) cloudRun.pushSoon(r);
    else cloudRun.push(r);
  };
  /** Something was done: re-render the panels, saving the run while it is between waves. */
  const refresh = () => {
    undo.current = null;
    if (run) settleGoal(run, force.units);
    if (run) keep(run, true);
    setTick((n) => n + 1);
  };

  const begin = (r: TrainingRun) => {
    bank.reset();
    undo.current = null;
    settleGoal(r, force.units);
    setNews(null);
    best.current = force.trainingBest ?? 0;
    hpLost.current = {};
    hpStart.current = null;
    setPick(0);
    setSel(null);
    setFoe(null);
    setCrafting(null);
    setMoving(null);
    setFocus(null);
    setPeek(false);
    setPaused(false);
    setAuto(false);
    setTab('draft');
    saveRun(r);
    clouds[slotOf(r)].adopt(r);
    setSiege(!!r.siege);
    setRun(r);
  };

  /** Drop the save of a run just paid out, once the pay itself is written. */
  const forget = (r: TrainingRun) => {
    const slot = slotOf(r), ended = new Date().toISOString();
    dropOnceSaved(payKey(r), saveNow, () => {
      if (!newerRun(loadRun(r.forceId, slot), r.seed, ended)) clearSave(r.forceId, slot);
      clouds[slot].drop((s) => newerRun(s, r.seed, ended));
      setLocal(readSaves());
    });
    setLocal(readSaves());
  };

  /** End a run for good: pay it out and drop its save. `shown` if the result page lists what it banked. */
  const end = (r: TrainingRun, shown: boolean) => {
    quitRun(r);
    bank.finish(r, shown);
    forget(r);
  };

  /** A new run of the kind picked: only the saved run of that kind ends. */
  const newRun = () => {
    if (saved) {
      const n = saved.run.cleared;
      if (!confirmAction(`Start a new ${siege ? 'siege' : 'run'}? The saved one (${n} wave${n === 1 ? '' : 's'} cleared) ends here and banks what it earned.`)) return;
      bank.reset();
      end(saved.run, false);
    }
    // The new run takes the old one's place, so it waits until what that one earned is saved.
    if (payWaiting(`training:${force.id}:${siege ? 'siege' : 'own'}:`) && !saveNow()) {
      return toast("Not started: the last run's rewards could not be saved yet. Try again once saving works.", 'error');
    }
    begin(freshRun(force, c, siege, mode));
  };

  const onPhase = (r: TrainingRun, _was: Phase) => {
    setFoe(null);
    if (r.phase !== 'wave' && hpStart.current !== null) {
      hpLost.current[r.wave] = Math.max(0, hpStart.current - r.baseHp);
      hpStart.current = null;
    }
    if (r.phase === 'build') {
      bank.bankXp(r);
      keep(r);
      setPick(0);
      setPeek(false);
      setTab('draft');
    } else if (r.phase === 'over') {
      bank.finish(r, true);
      forget(r);
      setCrafting(null);
      setSel(null);
      setFocus(null);
      setAuto(false);
    }
  };
  useRunLoop(run, { speed, paused: paused || showBuild, onTick: () => setTick((n) => n + 1), onPhase });
  /** Bring the map or the panels into view (an upright phone scrolls between them); `light`: and light it up. */
  const show = (on: 'map' | 'side', light = false) => {
    const el = on === 'map' ? board.current : board.current?.closest('.training-game')?.querySelector('.training-side');
    el?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (light) setNudge({ on, n: (nudge?.n ?? 0) + 1 });
  };
  const start = () => {
    if (!run) return;
    undo.current = null;
    setCrafting(null);
    setMoving(null);
    setFocus(null);
    setPaused(false);
    hpStart.current = run.baseHp;
    keep(run);
    act(() => startWave(run), () => setTick((n) => n + 1));
    if (!wideSide()) { setTab('wave'); show('map'); }
  };
  useAuto(run, {
    on: auto, speed, paused: paused || showBuild, units: force.units,
    onMove: () => refresh(),
    onStart: () => start(),
    onStuck: (why) => {
      setAuto(false);
      toast(`Auto stopped: ${why}`, 'error');
    },
  });

  // Leaving keeps the run: between waves it is saved as it stands, mid-wave the save made as the wave began stays.
  const close = () => {
    if (run) keep(run);
    onClose();
  };

  // Picked up on another device since: this one stops (unsaved) and offers the newer save.
  useEffect(() => {
    if (!run || !cloudRun.movedOn) return;
    toast('This run carried on on another device; resume it here to pick up from there.', 'error');
    setLocal(readSaves());
    setRun(null);
  }, [run, cloudRun.movedOn]);

  // What can be combined now and the blueprint's next open spot: both walk the maze, so only when the board changes.
  const key = run ? boardKey(run) : '';
  const combos = useMemo(() => (run ? combineNow(run, force.units) : []), [run, key, force.units]);
  // The next Shard's spot on the blueprint in use, which the main button fills.
  const spot = useMemo(
    () => (run?.phase === 'build' && run.draft.step === 'place' && blueprint && !bpHidden ? nextSpot(run, blueprint.spots) : undefined),
    [run, key, blueprint, bpHidden],
  );

  const title = (week?: string) => (week ? `Weekly Siege, week ${week.split('W')[1]}` : 'Training');

  if (!run) {
    return (
      <GameFrame
        title={title(siege ? thisWeek() : undefined)} onBack={onClose} tools={<GameRules game={siege ? 'siege' : 'training'} />}
        start={<StartScreen force={force} c={c} saved={saved} other={other} cleared={cleared} siege={siege} onSiege={setSiege} mode={mode} onMode={setMode} week={thisWeek()} />}
        bar={
          <StartBar
            label={saved ? 'Resume' : siege ? 'Start the siege' : 'New run'} onStart={saved ? () => begin(saved.run) : newRun}
            disabled={!saved && !force.units.length} why="This force has no active units to craft."
          >
            {saved && <button type="button" disabled={!force.units.length} data-tip="Starts over: the saved run ends here and banks what it earned" onClick={newRun}>{siege ? 'New siege' : 'New run'}</button>}
          </StartBar>
        }
      />
    );
  }

  const build = run.phase === 'build';
  // A combine whose Shards have gone (kept over, crumbled, the wave began) is none any more.
  const craftCombo = crafting && build ? combos.find((c) => c.key === crafting.c.key) : undefined;
  const craftNow = crafting && craftCombo ? { ...crafting, c: craftCombo } : null;
  const hand = run.draft.hand;
  // A hand Shard is unknown until it is down: the ghost is a bare footprint.
  // A move whose unit has gone, or whose build phase ended, is no move any more.
  const moverKind = moving ? pieceById(run, moving.id)?.kind : undefined;
  const moveNow = moving && build && !craftNow && (moverKind === 'unit' || (moving.rule === 'swap' && moverKind === 'default')) ? moving : null;
  const scouting = moveNow?.rule === 'scout' ? moveNow : null;
  const placing = scouting || (build && !craftNow && run.draft.step === 'place' && pick !== null && hand[pick]) ? true : undefined;
  const glow = craftNow ? new Set(craftNow.c.spots) : focus ? new Set(focus.ids) : build ? new Set(combos.flatMap((c) => c.spots)) : undefined;
  const wanted = build ? helpers(run, goalOf(run)) : undefined;
  const selPiece = sel !== null ? pieceById(run, sel) : undefined;
  const selKeep = selPiece?.kind === 'shard' && selPiece.draft ? keepOptions(run).find((o) => o.pieceId === selPiece.id && !o.with.length && !o.down) : undefined;
  const selFoe = foe !== null && !selPiece ? run.enemies.find((e) => e.id === foe && e.hp > 0) : undefined;
  const next = nextStep(run, { spot: !!spot, paused });
  if (shownStep.current.kind !== next.kind) shownStep.current = { kind: next.kind, at: performance.now() };

  const onCell = (cell: Tile, place: Tile) => {
    if (run.phase === 'over') return;
    const p = pieceAt(run, cell.x, cell.y);
    if (moveNow) {
      const done = () => { setMoving(null); setSel(moveNow.id); refresh(); };
      if (moveNow.rule === 'scout') act(() => scoutMove(run, moveNow.id, place.x, place.y), done);
      else if (!p || p.id === moveNow.id) toast('Tap another piece to swap with (or Cancel).', 'error');
      else act(() => (moveNow.rule === 'swap' ? towerSwap : ambushSwap)(run, moveNow.id, p.id), done);
      return;
    }
    if (craftNow) {
      if (p && craftNow.c.spots.includes(p.id)) {
        // A hybrid still has its class to choose: that Shard's card has a button for each.
        if (craftNow.c.roles) { setCrafting(null); setSel(p.id); }
        else onCombine(craftNow.c, undefined, p.id);
      }
      else toast('Tap one of the glowing Shards (or Cancel).', 'error');
      return;
    }
    if (p) {
      setSel(sel === p.id ? null : p.id);
      setFoe(null);
      return;
    }
    if (placing && pick !== null) {
      setDown(pick, place);
      return;
    }
    setSel(null);
    if (run.phase !== 'wave') return;
    // The enemy tapped (a finger is wide), or none.
    const near = run.enemies.map((e) => ({ id: e.id, d: Math.hypot(e.x - cell.x - 0.5, e.y - cell.y - 0.5) })).sort((a, b) => a.d - b.d)[0];
    setFoe(near && near.d <= 1.8 ? near.id : null);
  };
  /** Set hand Shard `i` down at a spot. */
  const setDown = (i: number, at: Tile) => {
    if (!act(() => placeDraft(run, i, at.x, at.y), refresh)) return;
    play('build');
    setPick(run.draft.hand.length ? Math.min(i, run.draft.hand.length - 1) : null);
  };
  /** Keep or combine something, so that it can be taken back until anything else is done. False: it wasn't done. */
  const undoable = (text: string, id: number, fn: () => void): boolean => {
    if (tooSoon(lastTap.current, performance.now())) return false;
    const back = rewind(run);
    if (!act(fn, refresh)) return false;
    lastTap.current = performance.now();
    undo.current = { text, id, back };
    play('merge');
    setCrafting(null);
    setFocus(null);
    return true;
  };
  const onKeep = (o: KeepOption) => {
    const p = pieceById(run, o.pieceId);
    if (p?.kind === 'shard') undoable(`Kept: ${gradeName(o.grade)} ${SHARD_TYPES[p.type].name}.`, p.id, () => keepShard(run, o));
  };
  /** Combine `c` on `at` (its preselected Shard unless another is given), and show what came of it on the map. */
  const onCombine = (c: Combine, role?: SquadRole, at = c.at) => {
    const done = undoable(`${c.name}${c.kind === 'unit' ? ' joins the defence.' : c.kind === 'defence' ? ' built.' : ' made.'}`, at, () => combine(run, force.units, c, at, role));
    if (done) setSel(at);
  };
  const onUndo = () => {
    const u = undo.current;
    if (!u || tooSoon(lastTap.current, performance.now())) return;
    lastTap.current = performance.now();
    u.back();
    refresh();
  };
  /** The main button: do the next step, or show where it is done. */
  const onNext = () => {
    // It has only just become this step (a double tap, or the wave ended under the finger): not what was meant.
    if (tooSoon(shownStep.current.at, performance.now())) return;
    setMoving(null);
    if (next.kind === 'pause') setPaused(!paused);
    else if (next.kind === 'start') start();
    else if (next.kind === 'card') setPeek(false);
    else if (next.kind === 'victory') show('map');
    else if (next.kind === 'keep') { setTab('draft'); show('side', true); }
    else if (next.kind === 'place') {
      setCrafting(null);
      if (spot) setDown(pick ?? 0, spot);
      else { setPick(pick ?? 0); setSel(null); show('map', true); }
    }
  };

  /** Auto on marks the run for good (it banks nothing from then on); off hands it back between moves. */
  const toggleAuto = () => {
    if (!auto && !run.auto) {
      if (!confirmAction('Auto (debug): the bot plays this run for you. A run that used Auto banks nothing from here on: no XP, records, titles, quirks, honours, bestiary or siege score. Turn it on?')) return;
      run.auto = true;
      refresh();
    }
    setCrafting(null);
    setAuto(!auto);
  };
  const quit = () => {
    end(run, true);
    setCrafting(null);
    setSel(null);
    refresh();
  };
  const take = (i: number) => {
    if (act(() => pickCard(run, i), refresh)) play('pick');
    setPeek(false);
  };
  const again = () => begin(freshRun(force, c, !!run.siege, run.mode));
  /** Start (or cancel) a craft; the floating piece card makes way for the craft banner. */
  const craftMode = (cr: Crafting | null) => {
    setCrafting(cr);
    if (cr) { setSel(null); setMoving(null); }
  };
  const over = run.phase === 'over';
  // The Final boss fell: bank the Victory (the run ends, the loop banks it) or go on into Endless.
  const victory = build && run.finale?.victory === 'pending';
  const onVictory = (go: boolean) => act(() => (go ? continueEndless(run) : bankVictory(run)), refresh);
  const mover = moveNow ? pieceById(run, moveNow.id) : undefined;
  const moverName = mover?.kind === 'unit' || mover?.kind === 'default' ? mover.name : 'The tower';
  const scoutWhy = scouting ? (x: number, y: number) => scoutMoveProblem(run, scouting.id, x, y) : undefined;

  // The map (with the HUD over it) is the stage; the panels sit beside it, or under it on a phone. Back saves and
  // leaves; End run is offered between waves or while paused; the result page takes over when the run is done.
  const rewards = [
    ...(news?.xp ?? []).filter((g) => g.got > 0).map((g) => ({ who: g.name, what: `+${g.got} XP` })),
    ...[...(news?.finale ?? []), ...(news?.feats ?? []), ...(news?.notes ?? [])].map((what) => ({ what })),
  ];
  const result = over ? (
    <ResultPage
      title={runWon(run) ? 'Victory' : run.baseHp <= 0 ? 'Base fallen' : 'Run ended'} tone={runWon(run) ? 'win' : run.baseHp <= 0 ? 'loss' : 'plain'}
      outcome={endReason(run) ?? undefined}
      facts={[
        { label: 'Waves cleared', value: run.cleared },
        { label: 'Base', value: `${Math.max(0, run.baseHp)}/${TRAINING.baseHp}` },
        { label: 'Best', value: Math.max(best.current, run.auto ? 0 : run.cleared) },
      ]}
      rewards={rewards} noRewards={run.auto ? 'Auto was used: nothing banked.' : undefined}
      details={[{ title: 'How the run went', body: <RunSummary run={run} best={best.current} force={force} news={news ?? undefined} /> }]}
      actions={<>
        <button onClick={again}>{run.siege ? 'Siege again' : 'Train again'}</button>
        <button className="primary" onClick={onClose}>Done</button>
      </>}
    >
      {run.baseHp <= 0 && <WaveLine run={run} />}
      {news?.late && <p className="training-late">{news.late}</p>}
    </ResultPage>
  ) : undefined;
  return (
    <GameFrame
      title={title(run.siege)} onBack={close} backTip={run.phase === 'wave' ? 'Your run is saved; this wave starts again' : 'Your run is saved'}
      tools={<GameRules game={run.siege ? 'siege' : 'training'} />} fill result={result}
      end={build || paused ? { banks: `The run ends here, ${run.cleared} wave${run.cleared === 1 ? '' : 's'} cleared. ${run.auto ? 'Auto was used, so nothing is banked.' : 'You keep the XP already earned, and records, feats and any siege score are banked for the waves cleared.'}`, onEnd: quit } : undefined}
    >
      <div className="training-game">
        <div className="training-stage">
          <HudBar
            run={run} best={best.current} speed={speed} onSpeed={setSpeed} next={next} onNext={onNext} paused={paused}
            auto={TRAINING.debugAuto && (cloud.isGm || import.meta.env.DEV) ? auto : undefined} onAuto={toggleAuto}
            onStats={() => setShowBuild(true)} meter={meter} onMeter={toggleMeter}
          />
          <div ref={board} className="training-board">
            {nudge?.on === 'map' && <span key={nudge.n} className="training-nudge" aria-hidden />}
            <MapView run={run} portraits={portraits} glow={glow} wanted={wanted} selected={craftNow?.c.at ?? focus?.at ?? sel ?? undefined} placing={placing} placeWhy={scoutWhy} paused={paused} onCell={onCell}
              blueprint={blueprint && !bpHidden && run.phase === 'build' ? { spots: blueprint.spots } : undefined} />
            <DamageMeter run={run} />
            {meter && !over && <WaveMeter run={run} />}
            {blueprint && run.phase === 'build' && (
              <button type="button" className={`training-bp-toggle small${bpHidden ? '' : ' on'}`} aria-pressed={!bpHidden}
                data-tip={`${bpHidden ? 'Show' : 'Hide'} your blueprint, ${blueprint.name} (pick another on the start screen's Blueprints tab)`}
                onClick={() => setBpHidden(!bpHidden)}>
                Blueprint {bpHidden ? 'off' : 'on'}
              </button>
            )}
            {selPiece && !over && !moveNow && <PieceInfo run={run} piece={selPiece} record={selPiece.kind === 'unit' ? force.units.find((u) => u.id === selPiece.unitId) : undefined} onClose={() => setSel(null)} onChange={refresh} onMove={(rule) => setMoving({ id: selPiece.id, rule })}>
              <div className="training-here">
                {selKeep && <button onClick={() => onKeep(selKeep)}>Keep this one</button>}
                {build && <CombineHere run={run} id={selPiece.id} combos={combos} onCombine={onCombine} />}
                {build && undo.current?.id === selPiece.id && <button onClick={onUndo}>Undo</button>}
              </div>
            </PieceInfo>}
            {selFoe && !over && <FoeInfo foe={selFoe} onClose={() => setFoe(null)} />}
            {craftNow && (
              <div className={`training-map-banner small${mostlyLow(run, craftNow.c.spots) ? ' high' : ''}`} role="status">
                <span className="grow"><b>{craftNow.c.name}</b>: tap the glowing Shard it should stand on.</span>
                {(craftNow.c.roles ?? [undefined]).map((role) => (
                  <button key={role ?? 'go'} className="primary" onClick={() => onCombine(craftNow.c, role)}>Marked one{role ? `, as ${ROLES[role].name}` : ''}</button>
                ))}
                <button onClick={() => setCrafting(null)}>Cancel</button>
              </div>
            )}
            {moveNow && (
              <div className="training-map-banner small" role="status">
                <span className="grow">{moveNow.rule === 'scout' ? `Tap an open spot: ${moverName} moves there (the route must stay open).` : `Tap a defence, Shard or rubble: ${moverName} swaps places with it.`}</span>
                <button onClick={() => setMoving(null)}>Cancel</button>
              </div>
            )}
            {victory && !auto && (
              <div className="training-over" role="dialog" aria-label="Victory">
                <div className="training-over-card small">
                  <div style={{ marginBottom: 4, color: 'var(--gold)' }}><b>Victory!</b> {finalBoss(run)} falls on the Final wave {run.finale!.final}, the base standing at {run.baseHp}/{TRAINING.baseHp}.</div>
                  <div className="muted">The Victory stands either way.</div>
                  <ul className="training-victory-choice">
                    <li><b>Bank and end:</b> the run ends here and banks what it earned.</li>
                    <li>
                      <b>Continue into Endless:</b> waves with no Final ahead, each climbing steeper, at {Math.round(TRAINING.finale.endlessCredits * 100)}% credits.
                      {' '}You keep {TRAINING.finale.endlessCarry} credits{run.credits > TRAINING.finale.endlessCarry ? <> and leave <b>{Math.floor(run.credits - TRAINING.finale.endlessCarry)}</b> behind (spend them first)</> : ''}.
                      {' '}Units go on earning XP up to the run's cap, and the force keeps its deepest Endless wave as a record.
                    </li>
                  </ul>
                  <div className="training-over-actions">
                    <button onClick={() => onVictory(false)}>Bank and end</button>
                    <button className="primary" onClick={() => onVictory(true)}>Continue into Endless</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        <SidePanel
          run={run} units={force.units} portraits={portraits} tab={tab} onTab={setTab} pick={pick} onPick={setPick} sel={sel} onFocus={(ids, at) => setFocus(ids && { ids, at })}
          combos={combos} crafting={craftNow} onCombine={onCombine} onSpot={(cr) => { craftMode(cr); if (cr && !wideSide()) show('map'); }}
          onKeep={onKeep} undo={undo.current ? { text: undo.current.text, onUndo } : undefined} peek={peek} onUnpeek={() => setPeek(false)} onChange={refresh}
          hpLost={hpLost.current} nudge={nudge?.on === 'side' ? nudge.n : 0}
        />
      </div>
      {showBuild && run.phase !== 'over' && <TrainingBuild run={run} portraits={portraits} onClose={() => setShowBuild(false)} onChange={refresh} />}
      {build && !victory && run.offer && !peek && <CardOffer run={run} offer={run.offer} portraits={portraits} auto={auto} autoPick={botCard(run)} onPick={take} onPeek={() => setPeek(true)} onReroll={() => act(() => rerollCards(run), refresh)} />}
    </GameFrame>
  );
}
