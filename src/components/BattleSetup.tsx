import { useRef, useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { nowIso, uid } from '../model/factory';
import type { AppState, Force } from '../model/types';
import { go, href } from '../route';
import { useCloud } from '../cloud/CloudSync';
import { SECTOR_TYPES, activeCrisis, currentRound, factionName, homeChallengeBlock, lordById, unitsUsed } from '../rules/nexus';
import { allMissions, rollAdvancedMission, type MissionDef } from '../rules/missions';
import {
  FORMATS, addExtras, atCrisis, atSector, atTable, echoArmy, enemyPoints, loadForce, newBattle, reformat, sectorDefences, sidePoints, startProblem, suggestUnits,
  type TrackedBattle, type TrackerSide,
} from '../rules/tracker';
import { unitName } from '../rules/battle';
import { DEFAULT_POINTS } from '../rules/data';
import { echoesBook } from '../rules/echoForce';
import { clearSide, keepChoices, type SetupChoices } from '../rules/setupChoices';
import { ECHOES, NEXUS_CRISIS, NEXUS_REINFORCE_BONUS, NEXUS_ROUNDS, RAID } from '../rules/nexusData';
import { supplyLimit } from '../rules/detachments';
import { aiDefended, ratingFor } from '../rules/difficulty';
import { isReinforced } from '../rules/production';
import { MAX_PLAYERS, randomForces, randomFormat, type Format } from '../rules/randomBattle';
import SectorDanger from './SectorDanger';
import { isTheirs } from './editMode';
import { lastUnits, pickedTable, rememberUnits } from './nightTable';
import { StartBar } from './GameFrame';
import { WornTag } from './Tags';
import { Panel, Stepper } from './ui';
import { Icon } from './Icon';

const format = (label: string) => FORMATS.find((f) => f.label === label)!;
const labelOf = (b: TrackedBattle) => {
  const teams = [...new Set(b.sides.map((s) => s.team))].map((t) => b.sides.filter((s) => s.team === t).map((s) => (s.ai ? 'ai' : 'player')).join());
  return FORMATS.find((f) => f.teams.length === teams.length && f.teams.every((t, i) => t.join() === teams[i]))?.label;
};

/** Put a force on a side with the units it is likely to bring already ticked. */
function bring(side: TrackerSide, f: Force, points: number, s: AppState, listId?: string) {
  const list = f.lists?.find((l) => l.id === listId);
  loadForce(side, f, list, s.settings, s.campaign, list ? undefined : suggestUnits(f, points, lastUnits(f.id)));
}

/** Tick the likely units on every side that came with a force. A muster brings all its detachments' units. */
function tickAll(b: TrackedBattle, s: AppState) {
  for (const side of b.sides) {
    const f = s.forces.find((x) => x.id === side.forceId);
    if (f) bring(side, f, b.points ?? 0, s);
  }
}

interface From { sectorId?: string; preset?: string; presetForce?: string; raid?: boolean; crisis?: boolean; night?: boolean }

/**
 * Setting a battle up, all on one screen: who plays, what it's over, the units each side brought, the mission and the
 * points. Nothing is saved until Start. A game night table (`night`) and a sector's own link fill most of it in.
 */
export default function BattleSetup({ from, notice, after }: { from: From; notice?: ReactNode; after?: (mission: MissionDef) => ReactNode }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const c = state.campaign;
  const crisis = from.crisis && c ? activeCrisis(c) : undefined;
  const picked = from.night ? pickedTable() : undefined;
  const table = picked && c && picked.campaignId === c.id && picked.round === currentRound(c) ? picked : undefined;
  const missions = allMissions(state.customMissions);
  const mine = state.forces.filter((f) => !isTheirs(f, cloud.email));
  const ready = state.forces.filter((f) => f.units.some((u) => u.status === 'active'));
  const [picking, setPicking] = useState(false);
  const [players, setPlayers] = useState(2);
  const [withAi, setWithAi] = useState(false);
  const [randomArmies, setRandomArmies] = useState(true);
  const [randomMission, setRandomMission] = useState(true);

  /** A fresh set-up over a sector, or over nothing. */
  const fresh = (mission: MissionDef, sectorId?: string, attacker?: string, points?: number): TrackedBattle => {
    const s = c?.sectors.find((x) => x.id === sectorId);
    const b = newBattle(mission, uid(), nowIso(), Math.random, format(s && (aiDefended(s) || s.type === 'void') ? '1 v AI' : '1 v 1'));
    if (c && s && attacker) {
      atSector(b, c, state.forces, state.settings, s.id, attacker, attacker === from.preset && s.id === from.sectorId ? from.presetForce?.split('+') : undefined);
      if (from.raid && s.id === from.sectorId && aiDefended(s)) b.raid = true;
    } else {
      const own = mine.filter((f) => ready.includes(f));
      if (own.length === 1) loadForce(b.sides[0], own[0], undefined, state.settings, c);
    }
    const lead = state.forces.find((f) => f.id === b.sides[0].forceId);
    b.points = points ?? (lead && supplyLimit(lead) ? supplyLimit(lead) : DEFAULT_POINTS);
    tickAll(b, state);
    return b;
  };
  // Attack for my own force's faction if I have one, else for anyone but the sector's owner.
  const attackerFor = (sectorId?: string) => {
    const owner = c?.sectors.find((s) => s.id === sectorId)?.owner;
    return (from.preset && from.preset !== owner && c?.factions.some((f) => f.id === from.preset) ? from.preset : undefined)
      ?? mine.find((f) => f.nexus?.factionId && f.nexus.factionId !== owner)?.nexus?.factionId
      ?? c?.factions.find((f) => f.id !== owner)?.id;
  };
  const [attacker, setAttacker] = useState(() => (table ? table.table.factions[0] : attackerFor(from.sectorId)));
  const [b, setB] = useState<TrackedBattle>(() => {
    if (c && table) {
      const t = atTable(table.table, uid(), nowIso(), c, state.forces, state.settings, Math.random, mine.map((f) => f.id));
      tickAll(t, state);
      return t;
    }
    if (c && crisis) {
      const t = newBattle(missions[0], uid(), nowIso(), Math.random, randomFormat(Math.max(1, c.factions.length), true));
      atCrisis(t, c, state.forces, state.settings);
      t.points = DEFAULT_POINTS;
      tickAll(t, state);
      return t;
    }
    return fresh(missions[0], from.sectorId, attackerFor(from.sectorId));
  });
  // What was chosen by hand: it survives picking another sector or attacker, which builds the battle afresh.
  const chose = useRef<SetupChoices>({ forces: new Set() });
  const set = (fn: (d: TrackedBattle) => void) => setB((old) => {
    const d = structuredClone(old);
    fn(d);
    return d;
  });

  const sector = c?.sectors.find((s) => s.id === b.sectorId);
  const rebuild = (sectorId: string | undefined, a: string | undefined) => {
    setAttacker(a);
    const next = fresh(b.mission, sectorId, a, chose.current.points);
    keepChoices(next, b, chose.current, a, c, state.forces);
    setB(next);
  };
  const pickSector = (id: string) => {
    const owner = c?.sectors.find((s) => s.id === id)?.owner;
    // The faction chosen to attack, or that of the force picked to, unless it holds the sector.
    const own = b.sides.filter((x) => x.team === 'A' && x.forceId && chose.current.forces.has(x.forceId))
      .map((x) => state.forces.find((f) => f.id === x.forceId)?.nexus?.factionId);
    const a = [chose.current.attacker, ...own].find((x) => x && x !== owner && c?.factions.some((f) => f.id === x));
    rebuild(id || undefined, a ?? attackerFor(id));
  };
  const pickAttacker = (id: string) => {
    chose.current.attacker = id;
    rebuild(b.sectorId, id);
  };
  const setMission = (m: MissionDef) => set((d) => {
    const n = newBattle(m, d.id, d.startedAt);
    Object.assign(d, { mission: n.mission, objectives: n.objectives, control: n.control });
  });
  const setFormat = (f: Format) => {
    chose.current.format = f;
    set((d) => reformat(d, f));
  };
  const randomize = () => {
    const rolled = randomFormat(players, withAi);
    chose.current.format = rolled;
    set((d) => {
      reformat(d, rolled);
      if (randomArmies) {
        // Over a sector the attacker and owner keep their forces; the rest of the sides are filled.
        const open = d.sides.filter((x) => !x.ai && (!(d.sectorId || d.crisis) || !x.forceId));
        const taken = d.sides.filter((x) => !open.includes(x)).map((x) => x.forceId);
        const roll = randomForces(state.forces.filter((f) => !taken.includes(f.id)), open.length);
        open.forEach((side, i) => roll[i] && bring(side, roll[i], d.points ?? 0, state));
        for (const f of roll) chose.current.forces.add(f.id);
      }
    });
    if (randomMission) setMission(rollAdvancedMission());
  };

  const book = echoesBook(state.books);
  const label = labelOf(b);
  const problem = startProblem(b, c, state.forces);
  const start = (practice?: boolean) => {
    const d = structuredClone(b);
    d.startedAt = nowIso();
    if (practice) {
      // A practice game counts for nothing, so it isn't fought over anything either.
      d.practice = true;
      for (const k of ['sectorId', 'attacker', 'raid', 'crisis'] as const) delete d[k];
    }
    if (book) for (const side of d.sides) if (side.ai && !side.units.length) echoArmy(d, side, c, book, enemyPoints(d, side, c, state.forces));
    addExtras(d, c, state.forces);
    for (const side of d.sides) if (side.forceId) rememberUnits(side.forceId, side.units.map((u) => u.unitId!));
    update((s) => void (s.battle = d));
    go(href.tracker());
  };

  const groups: [string, MissionDef[]][] = [];
  for (const x of missions) {
    const g = x.source === 'OPR' && x.group ? `OPR · ${x.group}` : x.source;
    const hit = groups.find(([k]) => k === g);
    if (hit) hit[1].push(x);
    else groups.push([g, [x]]);
  }
  const defences = sectorDefences(c, b.sectorId);
  const rating = sector && aiDefended(sector) ? ratingFor(sector, attacker, c) : undefined;
  const first = b.sides.find((s) => !s.ai);
  const brought = b.sides.filter((s) => !s.ai).map(sidePoints);
  const foe = b.sides.find((s) => s.ai);
  const note = first?.units.length
    ? `${brought.join(' v ')} / ${b.points ?? 0} pts`
    : `${b.mission.name} · ${label ?? 'your own sides'}`;

  return (
    <div>
      {from.night && <div className="crumbs"><a href={href.campaign('night')}>Game night</a> ›</div>}
      <div className="page-head">
        <div><h1>{table ? `Table ${table.no}: ${b.mission.name}` : 'Battle'}</h1></div>
        {!table && <div className="row"><a className="btn" href={href.missions()}>Mission library</a></div>}
      </div>
      {from.night && !table && <p className="warn-text">That table is from another round. <a href={href.campaign('night')}>Pick one from tonight's tables</a>, or set the battle up here.</p>}
      {from.sectorId && !c?.sectors.some((s) => s.id === from.sectorId) && <p className="warn-text">That sector was not found, so this is an ordinary battle.</p>}
      {from.crisis && !crisis && <p className="warn-text">There is no Nexus Crisis this round, so this is an ordinary battle.</p>}
      {notice}
      <div className="setup">
        <Panel id="battle.start" title={crisis ? 'Nexus Crisis' : sector ? `Battle for ${sector.name}` : 'Set up'} fold={false}>
          {table && b.brief?.map((x) => <p key={x} className="small">{x}</p>)}
          {!table && !crisis && c && c.sectors.length > 0 && (
            <div className="setup-over">
              <label className="field">
                <span>Fought over</span>
                <select value={b.sectorId ?? ''} onChange={(e) => pickSector(e.target.value)}>
                  <option value="">No sector: an ordinary battle</option>
                  {c.sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              {sector && (
                <label className="field">
                  <span>Attacking faction</span>
                  <select value={attacker} onChange={(e) => pickAttacker(e.target.value)}>
                    {c.factions.map((f) => <option key={f.id} value={f.id} disabled={f.id === sector.owner}>{f.name}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
          {c && crisis && (
            <>
              <p className="small">
                <b>{lordById(crisis.lord)?.name ?? 'An Echo Lord'}</b> rises at <b>{c.sectors.find((x) => x.id === crisis.sectorId)?.name ?? 'the Voidspawn'}</b>.{' '}
                {lordById(crisis.lord)?.desc} Every faction fights together against the {ECHOES.name}, whose most expensive unit is the Lord (+{NEXUS_CRISIS.lordVp} VP to destroy it).
              </p>
              <p className="small">
                <b>Win:</b> {NEXUS_CRISIS.winUs} Umbra Shards each, threat drops by {NEXUS_CRISIS.threatDrop}, and the force whose units earned the most XP takes a {NEXUS_CRISIS.mvpTier} relic.{' '}
                <b>Lose or leave it:</b> when the Crisis runs out, the {ECHOES.name} take a sector from every faction and threat goes to {NEXUS_ROUNDS.threatMax}.
              </p>
              {crisis.battleId && <p className="small"><span className="tag warn">Already beaten</span> The Lord fell in an earlier battle. Delete its log entry to fight it again.</p>}
            </>
          )}
          {c && sector && (
            <>
              <p className="small">
                {b.raid && <><span className="tag">Raid</span> </>}<b>{factionName(c, attacker)}</b> attacks <b>{sector.name}</b> ({SECTOR_TYPES[sector.type].label}), {sector.owner ? <>held by <b>{factionName(c, sector.owner)}</b></> : 'which nobody holds'}.
                The result goes on the war map.
              </p>
              {(ratingFor(sector, attacker, c) !== undefined || cloud.isGm) && <SectorDanger s={sector} factionId={attacker} c={c} />}
              {b.raid ? (
                <p className="small">The {ECHOES.name}' garrison meets you at your own Supply limit. Win and it's cut by up to {Math.round(RAID.cut * 100)}% (less for a raid under the war's full Supply limit), with up to {RAID.us} Umbra Shards each and a look at what's around it. It grows back {Math.round(RAID.regrow * 100)}% at the end of every round nobody attacks it. The sector isn't taken.</p>
              ) : from.raid && sector.id === from.sectorId ? (
                <p className="small warn-text">This is no longer a raid: {factionName(c, sector.owner)} holds the sector now, so a win takes it.</p>
              ) : rating !== undefined && <p className="muted small">The {ECHOES.name} hold it with a {rating}-point garrison. Modifiers favour the defender.</p>}
              {defences.length > 0 && (
                <div className="setup-defences">
                  <b>Defences here</b>
                  {defences.map((d) => <p key={d.id + d.from} className="small"><b>{d.name}</b>{d.from && ` (in ${d.from})`}: {d.desc}</p>)}
                </div>
              )}
              {(from.presetForce?.split('+').length ?? 0) > 1 && attacker === from.preset && <p className="small"><span className="tag">Muster</span> {from.presetForce!.split('+').length} detachments fight together, each on its own side. On a win they all move in.</p>}
              {homeChallengeBlock(c, sector) && <p className="small"><span className="tag red">{homeChallengeBlock(c, sector)}</span> Check with the GM before playing this one.</p>}
              {sector.owner && sector.owner !== ECHOES.id && !table && (label === '1 v 1' ? (
                <p className="small">
                  <b>{factionName(c, sector.owner)} can't make it?</b> The {ECHOES.name} stand in{isReinforced(sector) ? ` with ${NEXUS_REINFORCE_BONUS} extra points (Reinforced)` : ''}. If they win, {factionName(c, sector.owner)} keeps the sector.{' '}
                  <button className="small" onClick={() => setFormat(format('1 v AI'))}>Use a stand-in</button>
                </p>
              ) : foe && <p className="small">The {ECHOES.name} stand in for {factionName(c, sector.owner)}. If they win, {factionName(c, sector.owner)} keeps the sector.</p>)}
            </>
          )}
          {!table && (
            <>
              <h3>Players</h3>
              <div className="row setup-formats">
                {FORMATS.map((f) => <button key={f.label} className={f.label === label ? 'on' : ''} aria-pressed={f.label === label} onClick={() => setFormat(f)}>{f.label}</button>)}
                {!label && <span className="tag">Your own mix</span>}
              </div>
              <details className="start-random">
                <summary className="small">Roll a random battle…</summary>
                <div className="row randomizer">
                  <span className="row"><span>Players</span><Stepper value={players} min={withAi ? 1 : 2} onChange={(n) => setPlayers(Math.min(MAX_PLAYERS, n))} /></span>
                  <label className="row"><input type="checkbox" checked={withAi} onChange={(e) => { setWithAi(e.target.checked); if (!e.target.checked) setPlayers((n) => Math.max(2, n)); }} />Include AI</label>
                  <label className="row"><input type="checkbox" checked={randomArmies} onChange={(e) => setRandomArmies(e.target.checked)} />Random forces</label>
                  <label className="row"><input type="checkbox" checked={randomMission} onChange={(e) => setRandomMission(e.target.checked)} />Random mission</label>
                  <button onClick={randomize}><Icon name="g:perspective-dice-six-faces-six" /> Randomize</button>
                </div>
              </details>
            </>
          )}
          <div className="row setup-points">
            <span>Points a side</span>
            <Stepper value={b.points ?? 0} step={50} min={0} onChange={(n) => { chose.current.points = n; set((d) => void (d.points = n)); }} />
          </div>
        </Panel>

        <div className="setup-sides">
          {b.sides.map((side) => (
            <SetupSide key={side.id} b={b} side={side} state={state} ready={ready} mine={mine} enemy={side.ai ? enemyPoints(b, side, c, state.forces) : 0} hasBook={!!book} check={!!table}
              setSide={(fn) => set((d) => {
                const x = d.sides.find((y) => y.id === side.id)!;
                fn(x);
                if (x.forceId) chose.current.forces.add(x.forceId);
              })} />
          ))}
        </div>

        <Panel id="battle.mission" title="Mission" fold={false}>
          <p><b>{b.mission.name}</b>{b.mission.roles && <> <span className="tag">Attacker / Defender</span></>} <span className="muted small">· {b.objectives} marker{b.objectives === 1 ? '' : 's'} · {b.mission.rounds} rounds</span></p>
          <p className="muted small">{b.mission.summary}</p>
          <div className="row">
            <button aria-expanded={picking} onClick={() => setPicking(!picking)}>{picking ? 'Done choosing' : 'Change mission'}</button>
            <button onClick={() => { setMission(rollAdvancedMission()); setPicking(false); }}><Icon name="g:perspective-dice-six-faces-six" /> Random OPR mission</button>
          </div>
          {picking && groups.map(([group, list]) => (
            <div key={group}>
              <h4 className="start-group">{group}</h4>
              <div className="mission-pick">
                {list.map((x) => (
                  <label key={x.id} className={`shop-item${x.id === b.mission.id ? ' selected' : ''}`}>
                    <input type="radio" name="mission" checked={x.id === b.mission.id} onChange={() => setMission(x)} onClick={() => x.id === b.mission.id && setPicking(false)} />
                    <div className="grow">
                      <b>{x.name}</b>{x.roles && <> <span className="tag">Attacker / Defender</span></>}
                      <div className="muted small">{x.summary}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </Panel>

        <div className="game-bar">
          <StartBar label="Start battle" onStart={() => start()} disabled={!!problem} why={problem} note={note}>
            {problem && <button onClick={() => start(true)}>Practice game</button>}
          </StartBar>
          {problem && <span className="muted small setup-practice">A practice game needs no force. It earns nothing and changes nothing.</span>}
        </div>
      </div>
      {after?.(b.mission)}
    </div>
  );
}

function SetupSide({ b, side, state, ready, mine, enemy, hasBook, check, setSide }: {
  b: TrackedBattle; side: TrackerSide; state: AppState; ready: Force[]; mine: Force[]; enemy: number; hasBook: boolean; check: boolean;
  setSide: (fn: (d: TrackerSide) => void) => void;
}) {
  const f = state.forces.find((x) => x.id === side.forceId);
  const list = f?.lists?.find((l) => l.id === side.listId);
  const pts = sidePoints(side);
  const over = !!b.points && pts > b.points;
  const role = b.attacker ? (side.team === b.attacker ? 'Attacker' : 'Defender') : `Team ${side.team}`;
  const on = new Set(side.units.map((u) => u.unitId));
  const active = f?.units.filter((u) => u.status === 'active') ?? [];
  const worn = new Set(f ? unitsUsed(f, state.campaign) : []);
  const pick = (id: string) => setSide((d) => {
    const next = state.forces.find((x) => x.id === id);
    if (next) bring(d, next, b.points ?? 0, state);
    else clearSide(d);
  });
  const tick = (id: string) => setSide((d) => {
    const ids = active.filter((u) => (u.id === id ? !on.has(id) : on.has(u.id))).map((u) => u.id);
    loadForce(d, f!, undefined, state.settings, state.campaign, ids);
  });
  const group = (title: string, list: Force[]) => list.length > 0 && (
    <optgroup label={title}>
      {list.map((x) => <option key={x.id} value={x.id} disabled={b.sides.some((o) => o.id !== side.id && o.forceId === x.id)}>{x.name}</option>)}
    </optgroup>
  );
  return (
    <section className={`panel setup-side team-${side.team}`}>
      <div className="row">
        <h3 className="grow">{f ? (mine.some((x) => x.id === f.id) ? 'Units you brought' : 'Units they brought') : side.ai ? 'The enemy' : 'Pick a force'}</h3>
        <span className="tag">{role}{side.ai ? ' · AI' : ''}</span>
      </div>
      <select aria-label={`Force for ${role}`} value={side.forceId ?? ''} onChange={(e) => pick(e.target.value)}>
        <option value="">{side.ai ? `${/^AI/.test(side.name) ? ECHOES.name : side.name}: army made to match` : 'Pick a force…'}</option>
        {group('Your forces', ready.filter((x) => mine.includes(x)))}
        {group('Other forces', ready.filter((x) => !mine.includes(x)))}
      </select>
      {check && f && state.campaign && !side.ai && ready.filter((x) => x.nexus?.factionId === f.nexus?.factionId).length > 1 && (
        <p className="muted small">{factionName(state.campaign, f.nexus?.factionId)} has more than one force. Change it here if another one came.</p>
      )}
      {!ready.length && !side.ai && <p className="muted small">No force has an active unit yet. <a href={href.forces()}>Build a force</a> first.</p>}
      {side.ai && !f && (hasBook
        ? <p className="muted small">The app makes an Echo army of about {enemy} points when you start. You can see it, or make another, on the next screen.</p>
        : <p className="warn-text small">There is no Echoes book to make an army from. <a href={href.books()}>Get it on Army Books</a>, or add units by hand on the next screen.</p>)}
      {f && (
        <>
          <div className="row setup-total">
            <span className="grow">
              {(f.lists?.length ?? 0) > 0 ? (
                <select aria-label="Army list" value={side.listId ?? ''} onChange={(e) => {
                  const l = f.lists!.find((x) => x.id === e.target.value);
                  setSide((d) => loadForce(d, f, l, state.settings, state.campaign, l || e.target.value === 'all' ? undefined : [...on].filter((x): x is string => !!x)));
                }}>
                  <option value="">Units ticked below</option>
                  <option value="all">Tick every unit</option>
                  {f.lists!.map((l) => <option key={l.id} value={l.id}>List: {l.name}</option>)}
                </select>
              ) : <span className="muted small">Tick what you brought.</span>}
            </span>
            <b className={over ? 'warn-text' : undefined}>{pts} / {b.points ?? 0} pts</b>
          </div>
          {over && <p className="warn-text small">{pts - (b.points ?? 0)} points over. Fine if everyone agrees.</p>}
          <div className="setup-units">
            {active.map((u) => (
              <label key={u.id} className={on.has(u.id) ? 'on' : undefined}>
                <input type="checkbox" checked={on.has(u.id)} onChange={() => tick(u.id)} />
                <span className="grow">{unitName(u)}{worn.has(u.id) && <> <WornTag /></>}</span>
                <span className="muted">{u.points}</span>
              </label>
            ))}
          </div>
          {!!side.away?.length && <p className="muted small">Staying home, comatose: {side.away.join(', ')}.</p>}
          {list && <p className="muted small">From the list {list.name}. Ticking a unit makes your own pick.</p>}
        </>
      )}
    </section>
  );
}
