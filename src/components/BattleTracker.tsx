import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { nowIso, uid } from '../model/factory';
import { localDate } from '../model/date';
import type { CampaignEvent, Force } from '../model/types';
import { go, href } from '../route';
import { useCloud } from '../cloud/CloudSync';
import { ZONE_SAVE_PREFIX } from '../rules/zone/save';
import { useWaiting } from './useWaiting';
import { SECTOR_TYPES, activeCrisis, crisisUntil, factionName, lordById, recordSectorGame, sectorEffect } from '../rules/nexus';
import { DEPLOYMENT_STYLES, SEIZE_RULE, rollDeployment, type MissionDef } from '../rules/missions';
import {
  TEAMS, addExtras, addSide, claims, crisisGame, cycleHolder, finishBattle, held, leaders, membersOf, nexusNotes, nextRound, prevRound, resultFor, resultTitle,
  rollObjectives, roundRules, score, sectorDefences, sectorGame, setHolder, setObjectives, settleAssets, sidePoints, startProblem, teamFaction, teamName, teamsOf, undoFewerMarkers, undoNextRound,
  type FinishedBattle, type Holder, type SectorGame, type TeamKey, type TrackedBattle, type TrackerSide,
} from '../rules/tracker';
import { ECHOES, GUARDIAN_LOOT, NEXUS_CRISIS, NEXUS_ROUNDS } from '../rules/nexusData';
import { SOLO_PATROL } from '../rules/downtimeData';
import { deploymentMap, suggestTable } from '../rules/tableMap';
import { applyZoneBattle } from '../rules/zone/setup';
import { zoneBattleBlock } from '../rules/zone/eligible';
import { overrunBlock } from '../rules/overrun';
import BattleSetup from './BattleSetup';
import { SidePlay, SideSettings, type SetBattle } from './TrackerSide';
import TableMap from './TableMap';
import PatrolModal from './PatrolModal';
import AutoBattleModal from './AutoBattleModal';
import ZoneFight, { useZoneBattles, useZoneSave } from './ZoneFight';
import { GameFrame } from './GameFrame';
import { GameRules } from './GameRules';
import { ResultPage } from './ResultPage';
import { Modal, Panel, Stepper, TextArea, confirmAction, dropToast, toast, toastUndo, umbraShards } from './ui';
import { Icon } from './Icon';
import { WarWord } from './WarWord';

/** With a sector (from the War page), a new battle is set up to be fought over it. */
export default function BattleTracker(p: { sectorId?: string; attacker?: string; forceId?: string; raid?: boolean; crisis?: boolean; night?: boolean; past?: boolean }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const b = state.battle;
  // A battle just saved, whose guardian's loot is still to be shown. `to`: where its player goes next.
  const [saved, setSaved] = useState<{ battle: TrackedBattle; to: string }>();
  const entry = saved && b?.id !== saved.battle.id ? state.campaign?.log.find((e) => e.battleId === saved.battle.id) : undefined;
  const leave = !!saved && b?.id !== saved.battle.id && !entry?.loot;
  useEffect(() => {
    if (!leave) return;
    setSaved(undefined);
    go(saved!.to);
  }, [leave, saved]);
  // Opened as "Back to past battles": go straight to the list, past any battle in progress.
  useEffect(() => {
    if (!p.past) return;
    const t = window.setTimeout(() => document.getElementById('battle-past')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    return () => window.clearTimeout(t);
  }, [p.past]);

  if (saved && entry?.loot) return <LootPage b={saved.battle} entry={entry} onDone={(to) => { setSaved(undefined); go(to); }} to={saved.to} />;
  if (leave) return null;
  if (b) return <Running key={b.id} b={b} from={p} onSaved={(battle, to) => setSaved({ battle, to })} />;

  const zones = (state.zoneSaves ?? []).filter((z) => z.ctx.kind === 'tracker' && (!z.owner || z.owner === cloud.email || cloud.isGm));
  return (
    <BattleSetup from={{ sectorId: p.sectorId, preset: p.attacker, presetForce: p.forceId, raid: p.raid, crisis: p.crisis, night: p.night }}
      notice={
        <>
          <WaitingNotice />
          {zones.length > 0 && (
            <Panel id="battle.zones" title="Zone battles in progress" fold={false}>
              {zones.map((z) => (
                <div key={z.id} className="list-item small">
                  <span className="grow"><Icon name="g:crossed-swords" /> <b>{z.title}</b> · round {Math.max(1, z.battle.round)} · saved {localDate(z.updatedAt)}</span>
                  <button onClick={() => update((s) => void (s.battle = structuredClone(z.ctx.kind === 'tracker' ? z.tracked : undefined)))}>Back to it</button>
                  {(!z.owner || cloud.mayDelete(`${ZONE_SAVE_PREFIX}${z.id}`)) && <button className="danger quiet" onClick={() => confirmAction(`Throw away ${z.title}?`) && update((s) => void (s.zoneSaves = s.zoneSaves?.filter((x) => x.id !== z.id)))}>Discard</button>}
                </div>
              ))}
            </Panel>
          )}
        </>
      }
      after={(mission) => (
        <>
          {!p.sectorId && !p.crisis && !p.night && <SoloPatrol mission={mission} />}
          <div id="battle-past"><PastBattles /></div>
        </>
      )} />
  );
}

/** The last word on a guardian fight: what its loot was and who has it. */
function LootPage({ b, entry, to, onDone }: { b: TrackedBattle; entry: CampaignEvent; to: string; onDone: (to: string) => void }) {
  const { state } = useStore();
  const c = state.campaign!;
  const loot = entry.loot!;
  const where = c.sectors.find((s) => s.id === loot.sectorId)?.name;
  const claiming = to !== href.pastBattles();
  const banked = lootAmount(loot);
  // Only a short amount fits beside the name on a phone, so what other loot does goes under its name.
  const forWho = `for ${factionName(c, loot.factionId)}${where ? `, banked at ${where}` : ''}`;
  return (
    <GameFrame title="Battle result" onBack={() => onDone(to)} backTip="The result is saved"
      result={
        <ResultPage title="Guardian defeated" tone="win" outcome={sectorEffect(c, entry)}
          rewards={[{ icon: 'g:open-treasure-chest', ...(banked
            ? { who: `${loot.name}, ${forWho}`, what: banked }
            : { what: <>{loot.name}, {forWho}<br /><small>{GUARDIAN_LOOT.table.find((x) => x.name === loot.name)?.desc}</small></> }) }]}
          facts={[{ label: 'Loot roll', value: loot.roll }, { label: 'Score', value: scoreText(b) }]}
          actions={<button className="primary" onClick={() => onDone(to)}>{claiming ? 'Claim your rewards' : 'Done'}</button>} />
      } />
  );
}

const scoreText = (b: TrackedBattle) => { const sc = score(b); return teamsOf(b).map((t) => sc[t]!.total).join(' – '); };
const LOOT_WORD: Record<string, string> = { materials: 'Materials', research: 'Research' };
/** What was really banked, which full banks may have cut. Nothing for loot that isn't an amount. */
const lootAmount = (l: NonNullable<CampaignEvent['loot']>) =>
  l.amount !== undefined && LOOT_WORD[l.id] ? `+${l.amount} ${LOOT_WORD[l.id]}` : undefined;

type Tab = 'mine' | 'enemy' | 'score';

/** Change the running battle and offer it back: `back` takes out what `fn` did, given the battle as it was before. */
type Undoable = (text: string, fn: (d: TrackedBattle) => void, back: (d: TrackedBattle, before: TrackedBattle) => void) => void;

/** The battle being played: the score on top, one tab at a time under it, and the round fixed along the bottom. */
function Running({ b, from, onSaved }: { b: TrackedBattle; from: { sectorId?: string; attacker?: string; crisis?: boolean; night?: boolean; past?: boolean }; onSaved: (b: TrackedBattle, to: string) => void }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const { mine } = useWaiting();
  const zoneOn = useZoneBattles();
  const zoneSave = useZoneSave(b.id);
  const [auto, setAuto] = useState(false);
  const [zone, setZone] = useState(false);
  const [more, setMore] = useState<'more' | 'setup'>();
  const teams = teamsOf(b);
  const ours = teams.filter((t) => membersOf(b, t).some((x) => mine.some((f) => f.id === x.forceId)));
  // Someone keeping score for both sides sees their first team as their own.
  const own = ours[0] ?? teams.find((t) => membersOf(b, t).some((x) => !x.ai)) ?? teams[0];
  const [tab, setTab] = useState<Tab>('mine');
  const c = state.campaign;
  const set: SetBattle = (fn) => update((s) => void (s.battle?.id === b.id && fn(s.battle)));
  /** Do something to the battle that a slip of the thumb could cost a lot by, and offer it back. */
  // Its Undo messages go when the battle ends or is left, so they don't cover the result or the report.
  const undos = useRef<number[]>([]);
  const dropUndos = () => undos.current.splice(0).forEach(dropToast);
  useEffect(() => dropUndos, []);
  const undoable: Undoable = (text, fn, back) => {
    const before = structuredClone(b);
    set(fn);
    // Only what this did goes back: whatever has been marked since stays.
    undos.current.push(toastUndo(text, () => set((d) => back(d, before))));
  };
  const advance = () => undoable(`Round ${b.round + 1}. Every unit can activate again.`, nextRound, undoNextRound);
  const sc = score(b);
  const top = leaders(b);
  const last = b.round >= b.mission.rounds;
  const game = sectorGame(b, c, state.forces);
  const cg = crisisGame(b, c, state.forces);
  // Over a Nexus sector, a player may only auto-battle an overrun; anything else is for the table, or the GM's fallback.
  const fought = c?.sectors.find((s) => s.id === b.sectorId);
  const autoBlock = fought && b.attacker && cloud.email && !cloud.isGm
    ? overrunBlock(fought, state.forces.find((f) => membersOf(b, b.attacker!).some((x) => x.forceId === f.id)), c)
    : '';
  const zoneWhy = zoneBattleBlock(b, c);
  const empty = b.sides.filter((x) => !x.units.length);
  const brief = `${b.mission.name}, round ${b.round}, ${scoreText(b)}`;
  const role = (t: TeamKey) => (b.attacker && (b.mission.roles || b.sectorId) ? (b.attacker === t ? 'Attacker' : 'Defender') : '');

  const discard = () => { if (confirmAction(`Throw away ${brief}? Nothing from it is saved.`)) update((s) => void (s.battle?.id === b.id && delete s.battle)); };
  const end = () => {
    if (!last && !confirmAction(`Only round ${b.round} of ${b.mission.rounds} played. End the battle anyway?`)) return;
    setMore(undefined);
    dropUndos();
    set((d) => void (d.ended = true));
  };
  const finish = () => {
    if (b.practice) {
      update((s) => void (s.battle?.id === b.id && delete s.battle));
      go(href.home());
      return;
    }
    // Straight on to this player's rewards, filled in from the battle; everyone else claims theirs from their own Home page.
    const claim = b.sides.find((s) => !s.ai && !b.recorded.includes(s.id) && mine.some((f) => f.id === s.forceId));
    const to = claim ? href.battle(claim.forceId!, b.id, claim.id) : href.pastBattles();
    onSaved(b, to);
    update((s) => {
      // Already finished (a second click, or on another device): don't put it in the history twice.
      if (s.battle?.id !== b.id) return;
      if (s.campaign) settleAssets(s.battle, s.campaign);
      s.battleHistory = [finishBattle(s.battle, nowIso(), s.campaign, s.forces), ...(s.battleHistory ?? [])];
      delete s.battle;
      // The Nexus map follows the result; a battle is only ever logged once.
      if (game && 'event' in game && s.campaign && !s.campaign.log.some((e) => e.battleId === b.id)) {
        recordSectorGame(s.campaign, { id: uid(), date: localDate(), ...game.event });
        s.campaign.updatedAt = nowIso();
      }
      // The Crisis isn't fought over a sector: it only settles whether the Lord was stopped, and who was MVP. The first win
      // settles it; a loss leaves it standing to be fought again while its rounds last.
      if (cg && s.campaign && activeCrisis(s.campaign) && !s.campaign.crisis!.battleId && !s.campaign.log.some((e) => e.battleId === b.id)) {
        if (cg.result === 'won') Object.assign(s.campaign.crisis!, { result: cg.result, mvp: cg.mvp, battleId: b.id });
        s.campaign.log.push({ id: uid(), date: localDate(), ...cg.event });
        s.campaign.updatedAt = nowIso();
      }
    });
    if (game && 'event' in game) toast(`Result added to the war log.${c ? ` ${sectorEffect(c, game.event)}` : ''}`);
  };

  // Set up from a link while another battle runs: say so instead of quietly showing the old one.
  const other = fought?.id !== from.sectorId && c?.sectors.find((s) => s.id === from.sectorId);
  const wanted = other ? other.name : from.crisis && !b.crisis ? 'the Nexus Crisis' : from.night ? "tonight's table" : '';
  if (wanted)
    return (
      <div>
        <h1>A battle is still running</h1>
        <div className="panel">
          <p><b>{brief}.</b> Finish it or throw it away before you set up {wanted}.</p>
          <div className="row">
            <a className="btn primary" href={href.tracker()}>Carry on with it</a>
            {other && <button onClick={() => {
              set((d) => {
                d.sectorId = other.id;
                d.attacker = (from.attacker && c ? teamsOf(d).find((t) => teamFaction(d, t, c, state.forces) === from.attacker) : undefined) ?? d.attacker;
              });
              go(href.tracker());
            }}>Fight it over {other.name}</button>}
            <button className="danger quiet" onClick={discard}>Discard it</button>
          </div>
        </div>
      </div>
    );

  const zoneFight = zone && !b.ended && (
    <ZoneFight id={b.id} title={`${b.mission.name}: zone battle`} tracked={b} ctx={{ kind: 'tracker' }} onClose={() => setZone(false)}
      onApply={(z, mode, tracked) => update((s) => {
        if (s.battle?.id !== tracked.id) s.battle = structuredClone(tracked);
        applyZoneBattle(s.battle!, z, 1, [z.result!.why]);
        s.battle!.zoneMode = mode;
      })} />
  );
  if (b.ended) return <><Result b={b} set={set} onFinish={finish} game={game} crisis={cg} />{from.past && <div id="battle-past"><PastBattles /></div>}</>;

  const pane = (key: Tab, body: ReactNode) => <div key={key} className={`track-pane pane-${key}${tab === key ? ' on' : ''}`}>{body}</div>;
  const setup = () => setMore('setup');
  return (
    <div className="track">
      <div className="track-top">
        <div className="track-score">
          {teams.map((t) => (
            <div key={t} className={`team-${t}${top.length === 1 && top[0] === t ? ' leading' : ''}`}>
              <span className="track-name">{teamName(b, t)}</span>
              <b>{sc[t]!.total}</b>
              {role(t) && <span className="small muted">{role(t)}</span>}
            </div>
          ))}
        </div>
        <div className="track-now">
          <h1>{b.mission.name}</h1>
          <span className="small muted">Round {b.round} of {b.mission.rounds}{fought ? ` · ${fought.name}` : ''}</span>
          <GameRules game="tracker" />
          {(b.practice || b.patrol || b.raid) && <span className="tag">{b.practice ? 'Practice game' : b.patrol ? 'Solo patrol' : 'Raid'}</span>}
        </div>
        <div className="tabs" role="group" aria-label="Show">
          {([['mine', ours.length ? 'Mine' : teamName(b, own)], ['enemy', 'Enemy'], ['score', 'Score']] as [Tab, string][]).map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
      </div>

      {empty.length > 0 && (
        <p className="battle-hint small">
          {empty.map((x) => x.name).join(', ')} {empty.length === 1 ? 'has' : 'have'} no units yet, so damage and XP can't be tracked for {empty.length === 1 ? 'it' : 'them'}.{' '}
          <button className="small" onClick={setup}>Sides and setup</button>
        </p>
      )}

      {/* Left half way (closed, or the page loaded again), it is one tap away, not under More. */}
      {zoneOn && zoneSave && (
        <p className="battle-hint small">
          This battle is being fought as a zone battle.{' '}
          <button className="small primary tap" onClick={() => setZone(true)}>Resume the zone battle</button>
        </p>
      )}

      <Defences b={b} />
      <div className="track-panes">
        {pane('score', <ScorePane b={b} set={set} role={role} />)}
        {pane('mine', membersOf(b, own).map((x) => <SidePlay key={x.id} id={x.id} b={b} set={set} />))}
        {pane('enemy', b.sides.filter((x) => x.team !== own).map((x) => <SidePlay key={x.id} id={x.id} b={b} set={set} />))}
      </div>

      <div className="game-bar track-bar">
        <button onClick={() => setMore('more')}>More</button>
        <span className="grow track-bar-note"><b>Round {b.round} of {b.mission.rounds}</b> <span className="muted track-wide">{teams.map((t) => `${teamName(b, t)} ${sc[t]!.total}`).join(' · ')}</span></span>
        {last
          ? <button className="primary" onClick={end}>End battle</button>
          : <button className="primary" onClick={advance}>Next round <Icon name="l:chevron-right" /></button>}
      </div>

      {more === 'more' && (
        <Modal title="More" onClose={() => setMore(undefined)}>
          <div className="track-menu">
            <button onClick={setup}><b>Sides and setup</b><span className="small muted">Forces, lists, players, markers, sector and notes</span></button>
            {b.round > 1 && <button onClick={() => { set(prevRound); setMore(undefined); }}><b>Back to round {b.round - 1}</b><span className="small muted">To correct the markers of an earlier round</span></button>}
            {last && <button onClick={() => { advance(); setMore(undefined); }}><b>Play an extra round</b><span className="small muted">Past the mission's {b.mission.rounds}</span></button>}
            {zoneOn
              ? <button disabled={!zoneSave && !!zoneWhy} onClick={() => { setMore(undefined); setZone(true); }}><b>{zoneSave ? 'Resume the zone battle' : 'Zone battle'}</b>
                <span className="small muted">{!zoneSave && zoneWhy ? `${zoneWhy}.` : 'Fight it out here on a board of zones instead of at the table. Combat Manipulations that work here are played for you, and the rest are kept.'}</span></button>
              : <button disabled={!!autoBlock} onClick={() => { setMore(undefined); setAuto(true); }}><b>Quick battle</b>
                <span className="small muted">{autoBlock ? `Play this one at the table: ${autoBlock}. The GM can still settle it here.` : 'Let the units fight it out on their stats. Combat Manipulations that work here are played for you, and the rest are kept.'}</span></button>}
            {!last && <button onClick={end}><b>End battle now</b><span className="small muted">Round {b.round} of {b.mission.rounds}. Goes on to the result, and you can still come back.</span></button>}
            <button className="danger quiet" onClick={discard}><b>Discard</b><span className="small muted">Throw it away without a result</span></button>
          </div>
        </Modal>
      )}
      {more === 'setup' && <SetupModal b={b} set={set} undoable={undoable} onClose={() => setMore(undefined)} />}
      {auto && <AutoBattleModal b={b} set={set} onClose={() => setAuto(false)} />}
      {zoneFight}
      {from.past && <div id="battle-past"><PastBattles /></div>}
    </div>
  );
}

/** The defences the sector's buildings give, above the tabs so a phone shows them on whichever one is open. */
function Defences({ b }: { b: TrackedBattle }) {
  const { state } = useStore();
  const defences = sectorDefences(state.campaign, b.sectorId);
  if (!defences.length) return null;
  const defenders = b.attacker ? teamsOf(b).filter((t) => t !== b.attacker).map((t) => teamName(b, t)).join(' & ') : 'the defender';
  return (
    <section className="panel track-defences">
      <details className="track-more" style={{ border: 0, margin: 0, padding: 0 }} open>
        <summary>Defences here, for {defenders}</summary>
        {defences.map((d) => <p key={d.id + d.from} className="small"><b>{d.name}</b>{d.from && ` (in ${d.from})`}: {d.desc}</p>)}
      </details>
    </section>
  );
}

/** Everything that scores: markers, tallies and extra VP, then the mission and what the sector adds to it. */
function ScorePane({ b, set, role }: { b: TrackedBattle; set: SetBattle; role: (t: TeamKey) => string }) {
  const { state } = useStore();
  const teams = teamsOf(b);
  const sc = score(b);
  const c = state.campaign;
  const notes = nexusNotes(b, c, state.forces);
  const holderName = (h: Holder) => (h === '' ? 'Nobody' : h === 'x' ? 'Contested' : teamName(b, h));
  const lord = b.crisis && c?.crisis?.round === b.crisis ? lordById(c.crisis.lord) : undefined;
  const adjust = (id: string, n: number) => set((d) => { const x = d.sides.find((y) => y.id === id); if (x) x.vpAdjust = n; });
  return (
    <>
      <section className="panel">
        <h2>Objectives</h2>
        {b.objectives > 0
          ? <p className="muted small">Tap a marker to set who holds it at the end of round {b.round}. {objectiveScoring(b.mission)}</p>
          : <p className="muted small">This mission has no markers.</p>}
        <div className="markers">
          {(b.control[b.round - 1] ?? []).map((h, i) => (
            <button key={i} className={`marker ${h === '' ? 'holder-none' : h === 'x' ? 'holder-x' : `team-${h}`}`} onClick={() => set((d) => setHolder(d, i, cycleHolder(d, h)))}>
              <span className="marker-n">{i + 1}</span>
              <span className="small">{holderName(h)}</span>
            </button>
          ))}
        </div>
        {(b.mission.counters ?? []).map((k) => (
          <div key={k.id} className="track-tally">
            <b>{k.label}</b> <span className="muted small">{k.vp} VP each{k.max ? `, max ${k.max}` : ''}</span>
            {teams.map((t) => (
              <div key={t} className="track-line">
                <span className="grow">{teamName(b, t)}</span>
                <Stepper value={b.counters[t]?.[k.id] ?? 0} min={0} onChange={(n) => set((d) => void ((d.counters[t] ??= {})[k.id] = k.max ? Math.min(k.max, n) : n))} />
              </div>
            ))}
          </div>
        ))}
        <div className="track-tally">
          <b>Extra VP</b> <span className="muted small">For anything the tracker doesn't count</span>
          {b.sides.map((x) => (
            <div key={x.id} className="track-line">
              <span className="grow">{x.name}</span>
              {lord && !x.ai && <button onClick={() => { const was = x.vpAdjust; adjust(x.id, was + NEXUS_CRISIS.lordVp); toastUndo(`+${NEXUS_CRISIS.lordVp} VP to ${x.name}.`, () => adjust(x.id, was)); }}>Destroyed {lord.name}: +{NEXUS_CRISIS.lordVp}</button>}
              <Stepper value={x.vpAdjust} onChange={(n) => adjust(x.id, n)} />
            </div>
          ))}
        </div>
        <details className="track-more">
          <summary>How the score adds up</summary>
          {teams.map((t) => {
            const extra = membersOf(b, t).reduce((n, x) => n + x.vpAdjust, 0);
            return <p key={t} className="small">{teamName(b, t)}{role(t) && ` (${role(t)})`}: {sc[t]!.objectives} from markers, {sc[t]!.counters} from tallies, {extra} extra. <b>{sc[t]!.total} VP</b></p>;
          })}
          {b.round > 1 && b.objectives > 0 && (
            <div className="table-wrap">
              <table className="compact">
                <thead><tr><th>Markers held, round</th>{teams.map((t) => <th key={t} className="num">{teamName(b, t)}</th>)}</tr></thead>
                <tbody>{b.control.slice(0, b.round).map((row, r) => <tr key={r}><td>{r + 1}</td>{teams.map((t) => <td key={t} className="num">{held(row, t)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          )}
        </details>
      </section>
      <section className="panel track-mission">
        <h2>Mission and rules</h2>
        {b.brief && <p className="small">{b.brief}</p>}
        <p className="small">{b.mission.summary} <a href={href.missions()}>Mission library</a></p>
        {b.deploymentStyle && <p className="small"><b>Deployment style.</b> {b.deploymentStyle} <span className="muted">(map in the OPR Advanced Rules)</span></p>}
        {b.mission.deployment && <p className="small"><b>Deployment.</b> {b.mission.deployment}</p>}
        <TableSetup b={b} />
        {roundRules(b).map((r, i) => <p key={i} className="small"><b>{r.title}{r.round ? ` (round ${r.round})` : ''}.</b> {r.text}</p>)}
        {b.objectives > 0 && !(b.mission.rules ?? []).some((r) => r.text === SEIZE_RULE) && <p className="small muted"><b>Seizing.</b> {SEIZE_RULE}</p>}
        {notes.map((n) => <p key={n} className="small">{n}</p>)}
        {b.notes && <p className="small"><b>Notes.</b> {b.notes}</p>}
      </section>
    </>
  );
}

/** Everything set before a battle that may still need a correction during it. */
function SetupModal({ b, set, undoable, onClose }: { b: TrackedBattle; set: SetBattle; undoable: Undoable; onClose: () => void }) {
  const { state } = useStore();
  const c = state.campaign;
  const teams = teamsOf(b);
  const free = TEAMS.find((t) => !teams.includes(t)) ?? 'A';
  const markers = (n: number) => (n < b.objectives ? undoable(`${n} marker${n === 1 ? '' : 's'}. Who held the others is gone.`, (d) => setObjectives(d, n), (d, before) => undoFewerMarkers(d, before, n)) : set((d) => setObjectives(d, n)));
  const roll = b.mission.objectives;
  const countable = b.practice && !startProblem({ ...b, practice: undefined }, c, state.forces);
  return (
    <Modal title="Sides and setup" wide onClose={onClose} footer={<button onClick={onClose}>Done</button>}>
      {b.practice && (
        <p className="small">This is a practice game: it earns nothing and changes nothing.{' '}
          {countable ? <button className="small" onClick={() => set((d) => { delete d.practice; addExtras(d, c, state.forces); })}>Make it count</button> : 'Give the players their forces to make it count.'}
        </p>
      )}
      {b.sides.map((x) => <SideSettings key={x.id} id={x.id} b={b} set={set} />)}
      <div className="row">
        <button onClick={() => set((d) => void addSide(d, free))}>+ Add player</button>
        <button onClick={() => set((d) => void addSide(d, free, true))}>+ Add AI</button>
        <span className="muted small">Teammates share markers and VP.</span>
      </div>
      <h3 className="track-battle">Battle</h3>
      <div className="fields track-fields">
        <div className="field">
          <span>Markers</span>
          <span className="row">
            <Stepper value={b.objectives} min={0} onChange={markers} />
            {typeof roll === 'string' && <button className="ghost small" onClick={() => markers(rollObjectives(roll as 'D3+2' | 'D3'))}><Icon name="g:perspective-dice-six-faces-six" /> Roll {roll}</button>}
          </span>
        </div>
        <div className="field">
          <span>Deployment style</span>
          <span className="row">
            <select aria-label="Deployment style" value={b.deploymentStyle ?? ''} onChange={(e) => set((d) => void (d.deploymentStyle = e.target.value || undefined))}>
              <option value="">Mission default</option>
              {DEPLOYMENT_STYLES.map((t) => <optgroup key={t.group} label={t.group}>{t.styles.map((x) => <option key={x}>{x}</option>)}</optgroup>)}
            </select>
            {DEPLOYMENT_STYLES.map((t) => (
              <button key={t.group} className="ghost small" data-tip={t.desc} onClick={() => set((d) => void (d.deploymentStyle = rollDeployment(t.group)))}><Icon name="g:perspective-dice-six-faces-six" /> {t.group}</button>
            ))}
          </span>
        </div>
        {c && (
          <label className="field">
            <span>Sector fought over</span>
            <select value={b.sectorId ?? ''} onChange={(e) => set((d) => void (d.sectorId = e.target.value || undefined))}>
              <option value="">None</option>
              {c.sectors.map((s) => <option key={s.id} value={s.id}>{s.name} ({SECTOR_TYPES[s.type].label})</option>)}
            </select>
          </label>
        )}
        {(c || b.mission.roles) && (
          <label className="field">
            <span>Attacker</span>
            <select value={b.attacker ?? ''} onChange={(e) => set((d) => void (d.attacker = (e.target.value || undefined) as TeamKey | undefined))}>
              <option value="">None</option>
              {teams.map((t) => <option key={t} value={t}>{teamName(b, t)}</option>)}
            </select>
          </label>
        )}
        <label className="field span-all">
          <span>Notes</span>
          <TextArea value={b.notes} onCommit={(v) => set((d) => void (d.notes = v))} placeholder="Twists, house rules, memorable moments…" />
        </label>
      </div>
    </Modal>
  );
}

function objectiveScoring(m: MissionDef): string {
  const { objectiveVp, when, mostBonus } = m.scoring;
  if (!objectiveVp && !mostBonus) return 'Markers score no VP here: use the tallies.';
  const base = when === 'every' ? `Scored every round, ${objectiveVp} VP each` : `Scored at the end of the game${objectiveVp !== 1 ? `, ${objectiveVp} VP each` : ''}`;
  const bonus = mostBonus ? `, plus ${mostBonus.vp} VP for holding more markers ${mostBonus.when === 'every' ? 'each round' : 'at the end'}` : '';
  return `${base}${bonus}.`;
}

/** Downtime: a quick game against the AI with a small part of one force, for reduced rewards. */
function SoloPatrol({ mission }: { mission?: MissionDef }) {
  const { state } = useStore();
  const own = state.forces.filter((f) => f.units.some((u) => u.status === 'active'));
  const [forceId, setForceId] = useState('');
  const [open, setOpen] = useState(false);
  const f = own.find((x) => x.id === forceId);
  if (!own.length) return null;
  return (
    <Panel id="battle.patrol" title="Solo patrol" extra={<span className="tag cyan">Downtime</span>}>
      <p className="muted small">
        No group tonight? Send up to {SOLO_PATROL.points} pts of one force on patrol ({mission?.name ?? 'the mission picked above'}). It meets {SOLO_PATROL.enemyMin}–{SOLO_PATROL.enemyMax} pts
        of the {ECHOES.name}: fight them vs the AI, or turn back for +{SOLO_PATROL.declineXp} XP each. Units earn the usual participation and kill XP and the force earns RP as in any battle, but there are no reward rolls and nobody is Marked for Greatness.
        In a campaign, a win counts as a patrol against the {ECHOES.name} and earns a Strategic Asset. Each force can record 1 patrol per campaign round.
        You can also send one from the Play page.
      </p>
      <div className="row">
        <select value={forceId} onChange={(e) => setForceId(e.target.value)}>
          <option value="">Choose a force…</option>
          {own.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <button disabled={!f || !mission} onClick={() => setOpen(true)}>Send out a patrol…</button>
      </div>
      {open && f && <PatrolModal force={f} mission={mission} onClose={() => setOpen(false)} />}
    </Panel>
  );
}

/** Top-of-page nudge: rewards from a finished battle (maybe finished on another device) are waiting to be claimed. */
function WaitingNotice() {
  const { state } = useStore();
  const { waiting, mine } = useWaiting();
  if (!waiting.length) return null;
  const names = [...new Set(waiting.flatMap((x) => {
    const done = claims(x, state.forces);
    return x.sides.filter((s) => !(s.id in done) && mine.some((f) => f.id === s.forceId)).map((s) => s.name);
  }))];
  return (
    <p className="battle-hint small">
      <b>{waiting.length} past battle{waiting.length === 1 ? ' is' : 's are'} waiting for you</b> to claim the rewards ({names.join(', ')}).{' '}
      <button className="primary small" onClick={() => document.getElementById('battle-past')?.scrollIntoView({ behavior: 'smooth' })}>Show {waiting.length === 1 ? 'it' : 'them'}</button>
    </p>
  );
}

function PastBattles() {
  const { state, update } = useStore();
  const cloud = useCloud();
  const [onlyMine, setOnlyMine] = useState(false);
  const { all, mine, waiting } = useWaiting();
  const past = onlyMine ? waiting : all;
  const remove = (x: FinishedBattle) =>
    confirmAction(`Delete ${x.mission.name} (${localDate(x.finishedAt)}) for the whole group? Claimed rewards stay in each force's log.`) &&
    update((s) => void (s.battleHistory = s.battleHistory?.filter((y) => y.id !== x.id)));
  return (
    <Panel
      id="battle.past"
      title="Past battles"
      extra={
        <span className="muted small">
          {all.length} finished{waiting.length ? ` · ${waiting.length} waiting on you` : ''}
          {all.length > 0 && (
            <label className="row" style={{ display: 'inline-flex', marginLeft: '0.75rem' }}>
              <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
              Only waiting on me
            </label>
          )}
        </span>
      }
    >
      {!all.length && <p className="muted">No finished battles yet. End a battle, then press <b>Save result</b>, and it shows here for everyone who played.</p>}
      {all.length > 0 && !past.length && <p className="muted">Nothing waiting on you. All your forces' battles are claimed.</p>}
      {past.map((x) => {
        const sc = score(x);
        const done = claims(x, state.forces);
        return (
          <div key={x.id} className={`list-item past-battle${waiting.includes(x) ? ' waiting' : ''}`}>
            <div className="grow">
              <div>
                <b>{x.mission.name}</b>{' '}
                <span className="muted small">
                  · {localDate(x.finishedAt)} · {x.round} round{x.round === 1 ? '' : 's'}
                  {x.sectorId ? ` · ${state.campaign?.sectors.find((s) => s.id === x.sectorId)?.name ?? 'Nexus sector'}` : ''}
                </span>
              </div>
              <div className="small"><b>{resultTitle(x)}</b> · {teamsOf(x).map((t) => sc[t]!.total).join('–')} VP</div>
              <div className="past-sides">
                {x.sides.map((side) => (
                  <div key={side.id} className="row small">
                    <span className={`tag team-${side.team}`}>{side.name}</span>
                    <span className="muted">{resultFor(x, side.id)}</span>
                    <span className="spacer" />
                    <Claim battle={x} side={side} claimed={side.id in done} by={done[side.id]} mine={mine} />
                  </div>
                ))}
              </div>
              {x.notes && <div className="muted small">{x.notes}</div>}
            </div>
            {cloud.mayDelete(`battles/${x.id}`) && <button className="ghost icon" aria-label="Delete this battle" onClick={() => remove(x)}><Icon name="l:x" /></button>}
          </div>
        );
      })}
    </Panel>
  );
}

/** Claim one side's rewards: open the record wizard for one of my forces, filled in from the battle. */
function Claim({ battle, side, claimed, by, mine }: { battle: FinishedBattle; side: TrackerSide; claimed: boolean; by?: Force; mine: Force[] }) {
  if (claimed) return <span className="tag green"><Icon name="l:check" /> claimed{by ? ` by ${by.name}` : ''}</span>;
  if (side.ai) return null;
  const own = mine.find((f) => f.id === side.forceId);
  if (own) return <a className="btn primary small" href={href.battle(own.id, battle.id, side.id)}>Claim rewards</a>;
  if (side.forceId) return <span className="muted">waiting for its player</span>;
  if (!mine.length) return null;
  return (
    <select value="" onChange={(e) => e.target.value && go(href.battle(e.target.value, battle.id, side.id))} aria-label={`Claim ${side.name}'s rewards as`}>
      <option value="">Claim as…</option>
      {mine.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
    </select>
  );
}

/** The end of a battle, before it is saved: who won, what it changes, and one button on. */
function Result({ b, set, onFinish, game, crisis }: { b: TrackedBattle; set: SetBattle; onFinish: () => void; game?: SectorGame; crisis?: ReturnType<typeof crisisGame> }) {
  const { state } = useStore();
  const c = state.campaign;
  const sc = score(b);
  const teams = teamsOf(b);
  const { mine } = useWaiting();
  const isMine = (s: TrackerSide) => !s.ai && mine.some((f) => f.id === s.forceId);
  const own = b.sides.find(isMine);
  const outcome = own && resultFor(b, own.id);
  const mineToClaim = !b.practice && b.sides.some((s) => isMine(s) && !b.recorded.includes(s.id));
  const others = b.practice ? [] : b.sides.filter((s) => !s.ai && s.forceId && !isMine(s) && !b.recorded.includes(s.id) && state.forces.some((f) => f.id === s.forceId));
  const fought = c?.sectors.find((s) => s.id === b.sectorId);
  const settled = !!c?.crisis?.battleId;
  return (
    <GameFrame title="Battle result" onBack={() => go(href.home())} backTip="Leave it here and save it later" result={
      <ResultPage title={resultTitle(b)} tone={outcome ?? 'plain'}
        outcome={`${b.mission.name}${fought ? ` at ${fought.name}` : ''}, ${b.round} round${b.round === 1 ? '' : 's'}${b.auto ? `, ${b.zoneMode ? 'zone battle' : 'quick battle'}` : ''}.`}
        facts={teams.map((t) => ({ label: teamName(b, t), value: b.auto ? `${b.auto.dealt[t] ?? 0} pts destroyed` : `${sc[t]!.total} VP` }))}
        actions={
          <>
            <button onClick={() => (!b.auto || confirmAction('Go back to the tracker? This drops the result, but the losses and kill XP stay on the units.')) && set((d) => { d.ended = false; delete d.auto; delete d.zoneMode; })}>Back to the battle</button>
            <button className="primary" onClick={onFinish}>{b.practice ? 'Finish' : mineToClaim ? 'Save and claim rewards' : 'Save result'}</button>
          </>
        }>
        {b.practice && <p>This was a practice game, so there is nothing to record.</p>}
        {c && game && ('problem' in game
          ? <p className="warn-text">{game.problem} Until then, saving won't touch the war map. The GM can still record it by hand in the GM controls on the <WarWord say="War page, war map">War page</WarWord>.</p>
          : <p><b>War map.</b> {factionName(c, game.event.attacker)} attacked {factionName(c, game.event.defender)}: {game.event.winner ? `${factionName(c, game.event.winner)} wins` : 'a draw'}. {sectorEffect(c, game.event) || "The sector doesn't change hands."}</p>)}
        {c && crisis && (
          <p><b>Nexus Crisis.</b>{' '}
            {settled ? "An earlier battle already settled the Crisis. This one won't change it."
              : crisis.result === 'won'
                ? <>The Echo Lord is defeated: every force earns {umbraShards(NEXUS_CRISIS.winUs)}. {crisis.mvp
                  ? <>MVP, for the most XP: <b>{state.forces.find((f) => f.id === crisis.mvp)?.name ?? 'a force not on this device'}</b>, who takes a {NEXUS_CRISIS.mvpTier} relic.</>
                  : 'No unit earned XP, so there is no MVP.'}</>
                : `The Echo Lord stands. You can fight it again until the end of round ${crisisUntil(c.crisis!)}. If it still stands then, the ${ECHOES.name} take a sector from each faction and the threat goes to ${NEXUS_ROUNDS.threatMax}.`}
          </p>
        )}
        {!b.practice && <p className="muted small">
          {mineToClaim ? 'Your rewards come next, already filled in from this battle. ' : ''}
          {others.length > 0 && `${others.map((s) => s.name).join(' and ')} can claim theirs from their own Home page.`}
        </p>}
      </ResultPage>
    } />
  );
}

/** The suggested table for the biggest team's points, and the mission's deployment map unless a rolled style replaces it. */
function TableSetup({ b }: { b: TrackedBattle }) {
  const points = Math.max(0, ...teamsOf(b).map((t) => b.sides.filter((x) => x.team === t).reduce((n, x) => n + sidePoints(x), 0)));
  const table = suggestTable(points);
  // Frontline is the core-rules deployment, which is what the mission map already draws.
  const map = !b.deploymentStyle || b.deploymentStyle === 'Frontline' ? deploymentMap(b.mission, points) : undefined;
  return (
    <>
      <p className="small"><b>Table.</b> {table.label}, {table.why}{points ? ` (biggest side: ${points} pts)` : ''}.</p>
      {map && <TableMap map={map} />}
    </>
  );
}
