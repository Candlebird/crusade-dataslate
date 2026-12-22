import { useMemo, useState } from 'react';
import { useStore } from '../model/store';
import type { Force } from '../model/types';
import { AUTO_BATTLE, STANCES, applyAutoBattle, autoBattle, autoBattleBlock, autoOdds, autoSetup, warStories, type AutoOdds, type AutoResult, type Fighter, type Move, type Stance } from '../rules/autoBattle';
import { loadForce, loadUnits, sidePoints, teamName, teamsOf, type TeamKey, type TrackedBattle, type TrackerSide } from '../rules/tracker';
import { echoesBook, randomEchoes } from '../rules/echoForce';
import { ECHOES } from '../rules/nexusData';
import { Empty, Stepper, confirmAction, toast } from './ui';
import { GameFrame, StartBar } from './GameFrame';
import { ResultPage } from './ResultPage';
import { Icon } from './Icon';

type Set = (fn: (d: TrackedBattle) => void) => void;

/**
 * No time to play it out: pick each side's force, see how the units stack up, and let them fight it out for 4 rounds.
 * With `onApply`, the result goes there instead of onto the battle (a fight that isn't on the tracker, like a Marauder
 * band's), and the AI side keeps the army it was given.
 */
export default function AutoBattleModal({ b, set, onClose, onApply, applyNote }: {
  b: TrackedBattle; set: Set; onClose: () => void; onApply?: (r: AutoResult, stories: string[]) => void; applyNote?: string;
}) {
  const { state } = useStore();
  const [result, setResult] = useState<AutoResult | null>(null);
  // How many moves have been played back so far.
  const [shown, setShown] = useState(0);
  // Back from a run shows the setup again; the run is kept until the next one.
  const [away, setAway] = useState(false);
  const setup = useMemo(() => autoSetup(b, state.forces, state.campaign), [b, state.forces, state.campaign]);
  const { fighters } = setup;
  const teams = teamsOf(b);
  const block = autoBattleBlock(b);
  // The crusade forces' sides. Their units make death rolls, unless the result goes elsewhere and losses don't carry over.
  const crusade = b.sides.filter((s) => s.forceId && !s.ai);
  const crusadeTeams = [...new Set(crusade.map((s) => s.team))];
  // How each crusade team fights; the AI always commits.
  const [stances, setStances] = useState<Partial<Record<TeamKey, Stance>>>({});
  const opts = { ...setup, stances };
  // The forecast for every stance a team could take (the others as picked), so the player can weigh them up.
  const odds = useMemo(() => {
    if (block || !crusade.length) return null;
    const rolls = new Set(onApply ? [] : crusade.map((s) => s.id));
    const per = (t: TeamKey) => Object.fromEntries(STANCES.map((st) => [st, autoOdds(fighters, { ...setup, stances: { ...stances, [t]: st } }, rolls)[t]!]));
    return Object.fromEntries(crusadeTeams.map((t) => [t, per(t)])) as Partial<Record<TeamKey, Record<Stance, AutoOdds>>>;
  }, [setup, block, stances]);
  const stories = useMemo(() => (result ? warStories(fighters, result, (t) => teamName(b, t)) : []), [result]);
  const done = !!result && shown >= result.moves.length;

  /** The run on screen, played back move by move. */
  const playing = result && !away ? result : null;
  const close = () => (playing ? setAway(true) : onClose());
  const fight = () => {
    setResult(autoBattle(fighters, Math.random, AUTO_BATTLE.rounds, opts));
    setShown(0);
    setAway(false);
  };
  const apply = () => {
    if (!result) return;
    if (onApply) {
      onApply(result, stories);
      return onClose();
    }
    set((d) => applyAutoBattle(d, result, stories, setup.manips));
    toast(result.winner === 'draw' ? 'Quick battle: a draw.' : `Quick battle: ${teamName(b, result.winner)} wins.`);
    onClose();
  };

  const title = <><Icon name="g:power-lightning" /> Quick battle</>;
  if (!playing) {
    const body = (
      <>
        <p className="small">
          {crusade.length ? 'Pick how your side fights, check the forecast, then press Fight.' : 'Pick each side\'s force below, then press Fight.'}{' '}
          <span className="muted">Units start as they are on the tracker.</span>
        </p>
        <details className="small">
          <summary className="muted">How it works</summary>
        <p className="muted small">
          Each unit gets an <b>Attack</b> (expected wounds a round vs a 5-model Defense 4+ unit, shooting / melee) and a <b>Defense</b> (plain hits to lose a wound).
          Both come from its Quality, Defense, weapons, traits, upgrades, relics, scars and level. Hover a unit to see why.
          Teams take turns for {AUTO_BATTLE.rounds} rounds, each unit attacking once a round. A unit at half strength, or beaten in melee,
          takes a Morale (Quality) test. If it fails, it's <b>Shaken</b>: it can't strike back and spends its next turn rallying.
        </p>
        </details>
        {setup.effects.length > 0 && (
          <div className="small">
            <b>In play</b>
            <ul style={{ margin: '0.25rem 0', paddingLeft: '1.2rem' }}>{setup.effects.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        {odds && (
          <div className="small">
            <b>Stance and forecast</b> <span className="muted">({AUTO_BATTLE.forecastRuns} simulated runs per stance. Pick how your side fights.)</span>
            {crusadeTeams.map((t) => (
              <StancePicker key={t} name={crusadeTeams.length > 1 ? teamName(b, t) : undefined} odds={odds[t]!} scars={!onApply}
                value={stances[t] ?? 'committed'} onChange={(st) => setStances({ ...stances, [t]: st })} />
            ))}
          </div>
        )}
        <div className="auto-teams">
          {teams.map((t) => (
            <div key={t} className={`auto-team team-${t}`}>
              <h3>{teamName(b, t)}</h3>
              {b.sides.filter((s) => s.team === t).map((s) => <SideSetup key={s.id} b={b} side={s} set={set} fixedAi={!!onApply} />)}
              <FighterTable fighters={fighters.filter((f) => f.team === t)} />
            </div>
          ))}
        </div>
      </>
    );
    return (
      <GameFrame title={title} onBack={close} backTip="Nothing changes until you apply a result" start={body}
        bar={<StartBar label={<><Icon name="g:crossed-swords" /> Fight</>} onStart={fight} disabled={!!block} why={block ?? undefined}>
          {result && <button type="button" onClick={() => setAway(false)}>Back to the last fight</button>}
        </StartBar>} />
    );
  }
  const moves = playing.moves.slice(0, shown);
  const hp = hpAfter(fighters, moves);
  const pulled = new Set(moves.flatMap((m) => m.withdrew ?? []));
  const round = moves.length ? moves[moves.length - 1].round : 1;
  const byKey = new Map(fighters.map((f) => [f.key, f]));
  const nextRoundAt = playing.moves.findIndex((m, i) => i >= shown && m.round > (playing.moves[shown]?.round ?? 0));
  const armies = (
      <div className="auto-teams">
        {teams.map((t) => (
          <div key={t} className={`auto-team team-${t}`}>
            <h3>{teamName(b, t)}</h3>
            {fighters.filter((f) => f.team === t).map((f) => <HpBar key={f.key} f={f} hp={hp.get(f.key)!} withdrawn={pulled.has(f.key)} />)}
          </div>
        ))}
      </div>
  );
  const log = (
      <ol className="auto-log small" reversed>
        {[...moves].reverse().map((m, i) => <li key={moves.length - i}><MoveText m={m} byKey={byKey} b={b} /></li>)}
      </ol>
  );
  if (done) {
    const ours = playing.winner === 'draw' || crusadeTeams.length !== 1 ? undefined : playing.winner === crusadeTeams[0];
    return (
      <GameFrame title={title} onBack={close} backTip="Back to the setup; this fight is kept" result={
        <ResultPage
          title={playing.winner === 'draw' ? 'A draw' : ours === undefined ? `${teamName(b, playing.winner)} wins` : ours ? 'Victory' : 'Defeat'}
          tone={playing.winner === 'draw' ? 'draw' : ours === undefined ? 'plain' : ours ? 'win' : 'loss'}
          outcome={`The side that lost the smaller share of its army wins. Within ${AUTO_BATTLE.drawMargin * 100}% of each other, it is a draw.${pulled.size > 0 ? ` A unit that pulled back counts ${AUTO_BATTLE.withdrawCost * 100}% of what it had left as lost.` : ''}`}
          facts={teams.map((t) => ({ label: `${teamName(b, t)}: army lost`, value: `${Math.round((playing.lost[t] ?? 0) * 100)}%` }))}
          details={[
            ...(stories.length ? [{ title: 'War stories', body: <ul>{stories.map((x) => <li key={x}>{x}</li>)}</ul> }] : []),
            { title: 'Units at the end', body: armies },
            { title: 'Battle log', body: log },
          ]}
          actions={<>
            <button onClick={fight} data-tip="Discard this run and fight again"><Icon name="g:perspective-dice-six-faces-six" /> Fight again</button>
            <button className="primary" onClick={apply}><Icon name="l:check" /> Apply result</button>
          </>}
        >
          <p>{applyNote ?? 'Applying ends the battle with these losses and kill XP. Record it for each force as usual.'}</p>
        </ResultPage>
      } />
    );
  }
  return (
    <GameFrame title={title} onBack={close} backTip="Back to the setup; this fight is kept" bar={
      <>
        <button onClick={() => setShown(shown + 1)}>Next move</button>
        <button onClick={() => setShown(nextRoundAt < 0 ? playing.moves.length : nextRoundAt)}>Finish round</button>
        <button className="primary" onClick={() => setShown(playing.moves.length)}>Skip to end</button>
      </>
    }>
      {armies}
      <h3>Round {round} of {AUTO_BATTLE.rounds} <span className="muted small">· move {shown} of {playing.moves.length}</span></h3>
      {log}
    </GameFrame>
  );
}

const pct = (n: number) => (n > 0 && n < 0.01 ? '<1%' : `${Math.round(n * 100)}%`);

/** A team's stances side by side: wins, units lost and, when losses carry over, the chance of a scar or of Comatose. */
function StancePicker({ name, odds, scars, value, onChange }: {
  name?: string; odds: Record<Stance, AutoOdds>; scars: boolean; value: Stance; onChange: (s: Stance) => void;
}) {
  return (
    <div className="table-wrap">
      {name && <div><b>{name}</b></div>}
      <table className="compact">
        <thead>
          <tr><th>Stance</th><th>Wins</th><th>Units lost</th>{scars && <><th>Scar</th><th>Comatose</th></>}</tr>
        </thead>
        <tbody>
          {STANCES.map((st) => {
            const o = odds[st];
            const s = AUTO_BATTLE.stances[st];
            return (
              <tr key={st} onClick={() => onChange(st)} style={{ cursor: 'pointer', fontWeight: st === value ? 'bold' : undefined }}>
                <td>
                  <label className="row" style={{ gap: 4 }}>
                    <input type="radio" checked={st === value} onChange={() => onChange(st)} /> {s.label} <span className="muted small" style={{ fontWeight: 'normal' }}>{s.text}</span>
                  </label>
                </td>
                <td>{pct(o.win)}{o.draw >= 0.01 && <span className="muted"> (draw {pct(o.draw)})</span>}</td>
                <td>~{Math.round(o.unitsLost * 10) / 10}</td>
                {scars && <><td>{pct(o.scar)}</td><td>{pct(o.comatose)}</td></>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Wounds left on every unit after the moves so far. */
function hpAfter(fighters: Fighter[], moves: Move[]) {
  const hp = new Map(fighters.map((f) => [f.key, f.hp]));
  for (const m of moves) {
    hp.set(m.attacker, m.attackerHp);
    if (m.target) hp.set(m.target, m.targetHp);
  }
  return hp;
}

function SideSetup({ b, side, set, fixedAi }: { b: TrackedBattle; side: TrackerSide; set: Set; fixedAi?: boolean }) {
  const { state } = useStore();
  const forces: Force[] = state.forces;
  const force = forces.find((f) => f.id === side.forceId);
  const taken = new Set(b.sides.filter((x) => x.id !== side.id).map((x) => x.forceId));
  const setSide = (fn: (s: TrackerSide) => void) => set((d) => { const s = d.sides.find((x) => x.id === side.id); if (s) fn(s); });
  const book = echoesBook(state.books);
  const enemies = b.sides.filter((x) => x.team !== side.team).reduce((n, x) => n + sidePoints(x), 0);
  const [target, setTarget] = useState(enemies || 1000);
  const pick = (forceId: string, listId: string) => {
    const f = forces.find((x) => x.id === forceId);
    if (!f) return setSide((s) => Object.assign(s, { forceId: undefined, listId: undefined, units: [], roster: undefined, bp: 0, manipulations: [] }));
    setSide((s) => loadForce(s, f, f.lists?.find((l) => l.id === listId), state.settings, state.campaign));
  };
  const generate = () => {
    if (!book) return;
    if (side.units.length && !confirmAction(`Replace ${side.name}'s ${side.units.length} units with a random ${ECHOES.name} army?`)) return;
    const units = randomEchoes(book, target);
    setSide((s) => loadUnits(s, ECHOES.name, units));
  };
  return (
    <div className="auto-side">
      <div className="small"><b>{side.name}</b>{side.ai ? ' (AI)' : ''} <span className="muted">· {sidePoints(side)} pts</span></div>
      {side.ai ? (
        fixedAi ? null : book ? (
          <div className="row small">
            <Stepper value={target} step={50} min={50} onChange={setTarget} /> pts
            <button onClick={generate} data-tip={`A random ${ECHOES.name} army up to the target points`}><Icon name="g:perspective-dice-six-faces-six" /> Generate</button>
          </div>
        ) : !side.units.length && <div className="muted small">Import the {ECHOES.name} book to generate an army, or set one up on the tracker.</div>
      ) : (
        <div className="row small">
          <select value={side.forceId ?? ''} onChange={(e) => pick(e.target.value, '')} aria-label={`${side.name}'s force`}>
            <option value="">Pick a force…</option>
            {forces.map((f) => <option key={f.id} value={f.id} disabled={taken.has(f.id)}>{f.name}</option>)}
          </select>
          {force && (force.lists ?? []).length > 0 && (
            <select value={side.listId ?? ''} onChange={(e) => pick(force.id, e.target.value)} aria-label={`${side.name}'s army list`}>
              <option value="">Every active unit</option>
              {force.lists!.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
        </div>
      )}
    </div>
  );
}

function FighterTable({ fighters }: { fighters: Fighter[] }) {
  if (!fighters.length) return <Empty>No units yet.</Empty>;
  const total = (k: 'attack' | 'def') => Math.round(fighters.reduce((n, f) => n + f[k], 0) * 10) / 10;
  return (
    <div className="table-wrap">
      <table className="compact">
        <thead>
          <tr><th>Unit</th><th data-tip="Expected wounds a round: shooting / melee">Attack</th><th data-tip="Plain hits to lose one wound">Defense</th><th>Wounds</th></tr>
        </thead>
        <tbody>
          {fighters.map((f) => (
            <tr key={f.key} data-tip={f.notes.join('\n')}>
              <td>
                <details>
                  <summary>{f.name}</summary>
                  <ul className="muted small" style={{ margin: 0, paddingLeft: '1rem' }}>{f.notes.filter((n) => !n.startsWith('Not counted here')).map((n) => <li key={n}>{n}</li>)}</ul>
                </details>
                {!!f.skipped?.length && <span className="warn-text small">Not counted here: {f.skipped.join(', ')}</span>}
              </td>
              <td><b>{f.attack}</b> <span className="muted small">{f.shoot} / {f.melee}</span></td>
              <td><b>{f.def}</b></td>
              <td>{f.hp}/{f.maxHp}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><th>Total</th><th>{total('attack')}</th><th className="muted small">avg {Math.round((total('def') / fighters.length) * 10) / 10}</th><th>{fighters.reduce((n, f) => n + f.hp, 0)}</th></tr>
        </tfoot>
      </table>
    </div>
  );
}

function HpBar({ f, hp, withdrawn }: { f: Fighter; hp: number; withdrawn?: boolean }) {
  const pct = (hp / f.maxHp) * 100;
  const out = withdrawn && hp > 0;
  return (
    <div className={`auto-hp${hp <= 0 || out ? ' dead' : ''}`} data-tip={`${hp}/${f.maxHp} wounds${out ? ', pulled back' : ''}`}>
      <div className="row small">
        <span className="grow">{hp <= 0 ? <><Icon name="g:death-skull" /> </> : out ? <><Icon name="g:exit-door" /> </> : null}{f.name}{out && <span className="muted"> (pulled back)</span>}</span>
        <span className="muted">{hp}/{f.maxHp}</span>
      </div>
      <div className="auto-hp-track"><div style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function MoveText({ m, byKey, b }: { m: Move; byKey: Map<string, Fighter>; b: TrackedBattle }) {
  const a = byKey.get(m.attacker)!;
  const t = m.target ? byKey.get(m.target) : undefined;
  const who = (f: Fighter) => <span className={`team-${f.team}`} style={{ color: 'var(--team)' }}>{f.name}</span>;
  const side = (team: TeamKey) => b.sides.length > 2 ? <span className="muted"> ({teamName(b, team)})</span> : null;
  // What its abilities did along the way.
  const notes = m.notes?.length ? <span className="muted"> ({m.notes.join('; ')})</span> : null;
  if (m.kind === 'rally') return <>R{m.round}: {who(a)}{side(a.team)} is Shaken, and spends its turn rallying.{notes}</>;
  if (m.kind === 'stunned') return <>R{m.round}: {who(a)}{side(a.team)} is <b>stunned</b>, and loses its turn.{notes}</>;
  if (m.kind === 'return') return <>R{m.round}: {who(a)}{side(a.team)} <b>returns at full strength</b> (Endless Tide)!</>;
  if (m.kind === 'heal' && t) return <>R{m.round}: {who(a)}{side(a.team)} heals {who(t)} for <b>{m.dmg}</b>.{notes}</>;
  if (m.kind === 'bombard' && t) return <>R{m.round}: the <b>Bombardment</b> hits {who(t)}{side(t.team)}: {m.dmg ? <b>{m.dmg} wound{m.dmg === 1 ? '' : 's'}</b> : 'no damage'}{m.targetHp <= 0 && <>, <b>destroyed!</b></>}{m.shaken?.length ? <>. <b>It is Shaken.</b></> : null}</>;
  if (m.kind === 'advance' || !t) return <>R{m.round}: {who(a)}{side(a.team)} {a.immobile ? 'holds its ground' : 'advances'}{t && m.targetHp <= 0 ? <>; {who(t)} <b>destroyed!</b></> : null}.{notes}</>;
  const shaken = (m.shaken ?? []).map((k) => byKey.get(k)?.name).filter(Boolean);
  const pulled = (m.withdrew ?? []).map((k) => byKey.get(k)?.name).filter(Boolean);
  return (
    <>
      R{m.round}: {who(a)}{side(a.team)} {m.kind === 'charge' ? 'charges' : 'shoots'} {who(t)}{side(t.team)}:{' '}
      {m.hazard ? <>loses <b>{m.hazard}</b> to the minefield on the way in; </> : null}
      {m.dmg ? <b>{m.dmg} wound{m.dmg === 1 ? '' : 's'}</b> : 'no damage'}
      {m.targetHp <= 0 && <>, <b>destroyed!</b></>}
      {m.kind === 'charge' && m.targetHp > 0 && (m.cowed ? '; too Shaken to strike back'
        : <>; strikes back for {m.back ? <b>{m.back}</b> : 'nothing'}{m.attackerHp <= 0 && <>, and <b>{a.name} destroyed!</b></>}</>)}
      {shaken.length > 0 && <>. <b>{shaken.join(' and ')} {shaken.length > 1 ? 'are' : 'is'} Shaken.</b></>}
      {pulled.length > 0 && <>{shaken.length ? ' ' : '. '}<b>{pulled.join(' and ')} pull{pulled.length > 1 ? '' : 's'} back</b> from the fight</>}
      {notes}
    </>
  );
}
