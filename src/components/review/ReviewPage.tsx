import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCloud } from '../../cloud/CloudSync';
import { useStore } from '../../model/store';
import type { Force } from '../../model/types';
import { href } from '../../route';
import { checkLines, checkUnitStats, CHECK_SHORT, diagnose, diffOf, forceStats, median, type BotStats, type FieldBot, type ForceStats, type RunLog, type RunLogCheck, type RunLogMode } from '../../rules/runLog';
import { checkWaves, hasChecks } from '../../rules/training/siege';
import { thisWeek } from '../training/useSiegeSettle';
import type { RunMode } from '../../rules/training/types';
import { Icon } from '../Icon';
import { unitName } from '../../rules/battle';
import { confirmAction, Panel, toast } from '../ui';
import { RunDetail } from './RunDetail';
import { SandboxPanel } from './SandboxPanel';
import { atLevel, BENCH_RUNS, benchKey, botStats, LEVEL_FINAL, useBench } from './useBench';
import { finaleOpen } from '../../rules/training/veterancy';
import { needsPar, parKey } from '../../rules/training/siegePar';
import { startPar } from '../training/siegePar';

// The GM's review: every player's finished games (rules/runLog.ts, written from 2026-11-26 on), each force's numbers
// next to the bot playing the same units, a plain-words read on whether a force trails from its play or its power, and
// the sandbox to play any force in every mode.

type View = 'training' | 'siege' | 'sortie' | 'warpath';
const VIEWS: { id: View; label: string }[] = [
  { id: 'training', label: 'Training' }, { id: 'siege', label: 'Weekly Siege' }, { id: 'sortie', label: 'Sortie' }, { id: 'warpath', label: 'Warpath' },
];
const DIFFS: { id: string; mode?: RunMode }[] = [{ id: 'Normal' }, { id: 'Hard', mode: 'hard' }, { id: 'Insane', mode: 'insane' }];

const fmt = (n: number | undefined, d = 1) => (n === undefined ? '' : (Math.round(n * 10 ** d) / 10 ** d).toString());
const day = (iso: string) => iso.slice(0, 10);

/** What the force's own record says, from before runs were logged (it syncs with the force). */
function pastRecord(f: Force, view: View): string {
  if (view === 'training') {
    const d = f.drill;
    return [f.trainingBest ? `best ${f.trainingBest}` : '', d?.runs ? `${d.runs} runs` : '', d?.crafted ? `most crafted ${d.crafted}` : ''].filter(Boolean).join(' · ');
  }
  if (view === 'siege') return f.drill?.sieges ? `${f.drill.sieges} weeks entered${f.drill.siege ? ` · ${f.drill.siege.week} best wave ${f.drill.siege.best}` : ''}` : '';
  if (view === 'sortie') {
    const s = f.sortie?.stats;
    return [f.sortieBest ? `furthest ${f.sortieBest}` : '', s ? `${s.wins}/${s.runs} won` : '', f.sortie?.tier ? `tier ${f.sortie.tier}` : ''].filter(Boolean).join(' · ');
  }
  const w = f.warpath;
  return [w?.best?.normal ? `best ${w.best.normal.bosses} bosses` : '', w?.runs ? `${w.runs} runs` : '', w?.hard ? 'Hard open' : ''].filter(Boolean).join(' · ');
}

function Verdict({ d }: { d: ReturnType<typeof diagnose> }) {
  const tone = d.verdict === 'play' ? 'warn' : d.verdict === 'power' ? 'bad' : d.verdict === 'both' ? 'bad' : d.verdict === 'fine' ? 'good' : '';
  return (
    <div className={`review-verdict ${tone}`}>
      <b>{d.headline}</b>
      {d.lines.length > 0 && <ul className="small">{d.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </div>
  );
}

/** Each run's damage by unit name (units sharing a name, two squads of Warriors, together), one value a run. */
function byName(runs: { name: string; dealt?: number; at?: number }[][]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const units of runs) {
    const run = new Map<string, number>();
    for (const u of units) if (u.at !== undefined) run.set(u.name, (run.get(u.name) ?? 0) + (u.dealt ?? 0));
    for (const [k, v] of run) out.set(k, [...(out.get(k) ?? []), v]);
  }
  return out;
}

/** The force's units in Training: their own records (kept since the start), and their damage in the logged runs and the bot's. */
function UnitTable({ f, logs, bench }: { f: Force; logs: RunLog[]; bench?: ReturnType<typeof botStats> & { names: Record<string, number> } }) {
  const dealt = byName(logs.map((l) => l.units));
  const rows = f.units.filter((u) => u.status === 'active');
  return (
    <div className="table-wrap">
      <table className="small">
        <thead><tr>
          <th>Unit</th><th className="num">Pts</th><th className="num" data-tip="Training runs it stood in (its own record)">Runs</th><th className="num">Best</th>
          <th className="num">Kills</th><th className="num" data-tip="Runs it led the defence in">MVP</th>
          <th className="num" data-tip="Median damage in the player's logged runs it was crafted in">Player dmg</th>
          <th className="num" data-tip="Median damage in the bot's runs it was crafted in">Bot dmg</th>
        </tr></thead>
        <tbody>
          {rows.map((u) => {
            const r = u.trainingRecord;
            const name = unitName(u);
            const mine = dealt.get(name);
            return (
              <tr key={u.id}>
                <td>{name}</td><td className="num">{u.points}</td>
                <td className="num">{r?.runs ?? ''}</td><td className="num">{r?.best ?? ''}</td><td className="num">{r?.kills ?? ''}</td><td className="num">{r?.mvps ?? ''}</td>
                <td className="num">{mine ? Math.round(median(mine)).toLocaleString() : ''}</td>
                <td className="num">{bench?.names[name] !== undefined ? Math.round(bench.names[name]).toLocaleString() : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A Weekly Siege force: each damage check's damage to the colossus, the player's next to the bot's, and by unit. */
function CheckTables({ s, logs, bench, waves }: { s?: ForceStats; logs: RunLog[]; bench?: BotStats & { by: RunLogCheck['by'][][] }; waves: number[] }) {
  const player = checkUnitStats(logs.filter((l) => !l.auto).map((l) => l.checks ?? []));
  const bot = bench ? checkUnitStats(bench.by.map((r) => r.map((by, i) => ({ wave: waves[i], dmg: 0, by })))) : undefined;
  const names = [...new Set([...player.keys(), ...(bot?.keys() ?? [])])].sort((a, b) => (player.get(b)?.[0] ?? 0) - (player.get(a)?.[0] ?? 0));
  const n = Math.max(waves.length, s?.checks?.length ?? 0);
  const k0 = (x: number | undefined) => (x === undefined ? '' : Math.round(x).toLocaleString());
  const lines = checkLines(s?.checks, s?.runs ?? 0, bench?.checks, bench?.runs ?? 0, waves);
  const cols = Array.from({ length: n }, (_, i) => i);
  return (
    <>
      <h3>Damage checks</h3>
      {lines.length
        ? <ul className="small">{lines.map((x, i) => <li key={i}>{x}</li>)}</ul>
        : <p className="muted small">No damage checks met in the logged runs yet{bench ? '' : '; bench the force to see what the bot deals'}.</p>}
      {names.length > 0 && (
        <div className="table-wrap">
          <table className="small">
            <thead>
              <tr><th rowSpan={2}>Damage to the colossus by</th>{cols.map((i) => <th key={i} colSpan={2} className="num">Check {i + 1}{waves[i] ? ` · wave ${waves[i]}` : ''}</th>)}</tr>
              <tr>{cols.flatMap((i) => [
                <th key={`p${i}`} className="num" data-tip="Median over the player's logged runs that met this check">Player</th>,
                <th key={`b${i}`} className="num" data-tip="Median over the bot's runs that met this check">Bot</th>,
              ])}</tr>
            </thead>
            <tbody>
              {names.map((name) => (
                <tr key={name}>
                  <td>{name}</td>
                  {cols.flatMap((i) => {
                    // A check met with nothing from this unit is a 0; a check never met stays blank.
                    const p = player.get(name)?.[i] ?? (s?.checks?.[i]?.reached ? 0 : undefined);
                    const b = bot?.get(name)?.[i] ?? (bench?.checks?.[i]?.reached ? 0 : undefined);
                    const short = p !== undefined && b !== undefined && b > 0 && p < b * CHECK_SHORT;
                    return [
                      <td key={`p${i}`} className={`num${short ? ' review-gap' : ''}`}>{k0(p)}</td>,
                      <td key={`b${i}`} className="num muted">{k0(b)}</td>,
                    ];
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        The bot plays this week&apos;s siege with the force&apos;s current units on the standard maze. A unit far behind the bot&apos;s damage on
        the colossus isn&apos;t standing where the colossus walks, or isn&apos;t built up for one big target.
      </p>
    </>
  );
}

function Games({ forceId }: { forceId?: string }) {
  const cloud = useCloud();
  const { state, update } = useStore();
  const [logs, setLogs] = useState<RunLog[] | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('training');
  const [diff, setDiff] = useState('Normal');
  const [open, setOpen] = useState<string | null>(null);
  const [tests, setTests] = useState(false);
  const { benches, bench } = useBench();
  const ready = cloud.status === 'synced' || cloud.status === 'syncing';

  const load = useCallback(() => {
    setError('');
    cloud.fetchRunLogs().then(setLogs, (e: Error) => setError(e.message));
  }, [cloud.fetchRunLogs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) load(); }, [ready, load]);

  const mode = DIFFS.find((d) => d.id === diff)?.mode;
  const siege = view === 'siege';
  const week = thisWeek();
  // The siege bench plays this week's siege (with its damage checks); before the checks began, there is none.
  const siegeWeek = siege && hasChecks(week) ? week : undefined;
  const waves = siegeWeek ? checkWaves(siegeWeek) : [];
  const graded = view === 'training' || siege;
  const inView = (l: RunLog) => l.mode === (view as RunLogMode) && (!graded || diffOf(l) === diff);
  // Playtests (games played in a sandbox, by anyone, on a copy of a force) never count toward a force's numbers: they
  // are listed apart, with their own medians by who played them.
  const shown = (logs ?? []).filter((l) => !l.playtest && inView(l));
  const tested = (logs ?? []).filter((l) => l.playtest && inView(l));
  const stats = useMemo(() => forceStats(shown), [shown]);
  const statsOf = (id: string): ForceStats | undefined => stats.find((s) => s.forceId === id);
  const name = (email?: string) => (email ? cloud.members.find((m) => m.email === email)?.name || email.split('@')[0] : '');

  // Forces with logged runs here, then the rest, weakest median first so the one in trouble is near the top.
  const forces = [...state.forces].sort((a, b) => {
    const sa = statsOf(a.id);
    const sb = statsOf(b.id);
    if (!!sa !== !!sb) return sa ? -1 : 1;
    return (sa?.median ?? 0) - (sb?.median ?? 0) || a.name.localeCompare(b.name);
  });
  const sel = forceId ? state.forces.find((f) => f.id === forceId) : undefined;
  const keyOf = (f: Force) => benchKey(f.id, mode, siegeWeek);
  const benchable = view === 'training' || !!siegeWeek;
  // Army against army, every force meets the same Final (LEVEL_FINAL): a force that has unlocked a later one would
  // otherwise get more waves out of the bot for its progress, not its units. Its own Final is benched too (the player's
  // runs meet that one), unless the two are the same.
  const levelKeyOf = (f: Force) => (siegeWeek || atLevel(f) ? keyOf(f) : benchKey(f.id, mode, undefined, LEVEL_FINAL));
  const runBench = (f: Force) => {
    bench(f, mode, siegeWeek);
    if (!siegeWeek && !atLevel(f)) bench(f, mode, undefined, undefined, LEVEL_FINAL);
  };
  const bot = (f: Force) => botStats(benches[keyOf(f)]);
  const levelBot = (f: Force) => botStats(benches[levelKeyOf(f)]);
  const fieldBot = (f: Force): FieldBot | undefined => {
    const me = levelBot(f);
    if (!me) return undefined;
    const o = state.forces.filter((x) => x.id !== f.id).map(levelBot).filter((b): b is NonNullable<typeof b> => !!b);
    return { me: me.median, final: LEVEL_FINAL, ...(o.length ? { others: median(o.map((b) => b.median)) } : {}), ...(atLevel(f) ? {} : { own: finaleOpen(f) }) };
  };
  const othersBenched = (f: Force) => state.forces.some((x) => x.id !== f.id && levelBot(x));
  const training = view === 'training';
  const list = sel ? shown.filter((l) => l.forceId === sel.id) : shown;
  const testList = sel ? tested.filter((l) => l.forceId === sel.id) : tested;
  const runs = tests ? testList : list;
  // A playtest median for each force and player, to set next to the owner's.
  const testStats = useMemo(() => forceStats(tested.map((l) => ({ ...l, forceId: `${l.forceId}|${l.owner}` }))), [tested]);

  const del = (l: RunLog) => {
    if (!confirmAction(`Delete this ${l.mode} log of ${l.forceName} (${day(l.at)})? It can't be brought back.`)) return;
    cloud.deleteRunLog(l.id).then(() => setLogs((xs) => (xs ?? []).filter((x) => x.id !== l.id)), (e: Error) => toast(e.message, 'error'));
  };

  return (
    <>
      <Panel id="review.forces" title={<><Icon name="g:eyeball" /> Forces</>} extra={<button className="small" onClick={load} disabled={!ready}><Icon name="l:refresh-cw" /> Refresh</button>}>
        <div className="row">
          <div className="seg" role="tablist">
            {VIEWS.map((v) => <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? 'on' : ''} onClick={() => setView(v.id)}>{v.label}</button>)}
          </div>
          {graded && (
            <div className="seg" role="tablist" aria-label="Difficulty">
              {DIFFS.map((d) => <button key={d.id} role="tab" aria-selected={diff === d.id} className={diff === d.id ? 'on' : ''} onClick={() => setDiff(d.id)}>{d.id}</button>)}
            </div>
          )}
        </div>
        {error && <p className="small" style={{ color: 'var(--red)' }}>Couldn't load the logs: {error}. (Are the Firestore rules published with runlogs?)</p>}
        {!ready && <p className="muted small">Sign in as the GM to load the players' games.</p>}
        <div className="table-wrap">
          <table className="small review-forces">
            <thead><tr>
              <th>Force</th><th>Player</th><th className="num">Logged</th><th className="num">Median</th><th className="num">Best</th><th>Last 5</th>
              {training && <><th className="num" data-tip="Mean base HP lost on waves 1-10">Early HP</th><th className="num" data-tip="Mean waves cleared when the second unit came out">Unit 2</th><th className="num" data-tip="Bot's median waves cleared with these units, meeting the Final this force has unlocked (as the player does)">Bot</th>
                <th className="num" data-tip={`Bot's median waves with every force meeting the Final at wave ${LEVEL_FINAL}: compares the armies, not what each has unlocked`}>Even Final</th></>}
              {siege && waves.map((w, i) => <th key={i} className="num" data-tip={`Median damage to the colossus at damage check ${i + 1}, wave ${w} (the bot's below)`}>Chk {i + 1}</th>)}
              <th>Record</th><th />
            </tr></thead>
            <tbody>
              {forces.map((f) => {
                const s = statsOf(f.id);
                const b = benchable ? benches[keyOf(f)] : undefined;
                const bs = botStats(b);
                const gap = s && bs ? bs.median - s.median : undefined;
                return (
                  <tr key={f.id} className={sel?.id === f.id ? 'on' : ''}>
                    <td><a href={href.review('games', f.id)}><b>{f.name}</b></a><div className="muted">{f.faction}</div></td>
                    <td className="who">{name(f.owner) || f.player}</td>
                    <td className="num" data-label="Logged">{s?.runs ?? 0}</td>
                    <td className="num" data-label="Median">{s ? fmt(s.median) : ''}</td>
                    <td className="num" data-label="Best">{s?.best ?? ''}</td>
                    <td data-label="Last 5">{s?.recent.join(', ')}</td>
                    {training && <>
                      <td className="num" data-label="Early HP">{fmt(s?.earlyLost, 0)}</td>
                      <td className="num" data-label="Unit 2">{fmt(s?.secondUnit)}</td>
                      <td className="num" data-label="Bot">
                        {bs ? <span className={gap !== undefined && gap >= 4 ? 'review-gap' : ''} data-tip={gap !== undefined ? `${fmt(Math.abs(gap))} ${gap >= 0 ? 'above' : 'below'} the player` : undefined}>{fmt(bs.median)}</span> : ''}
                        {b && !b.done && <span className="muted"> {b.runs.length}/{b.n}…</span>}
                        {b?.error && <span style={{ color: 'var(--red)' }} data-tip={b.error}> !</span>}
                        {bs && !atLevel(f) && <div className="muted">Final {finaleOpen(f)}</div>}
                      </td>
                      <td className="num" data-label="Even Final">{(() => {
                        const lb = benches[levelKeyOf(f)];
                        const l = botStats(lb);
                        return <>{l ? fmt(l.median) : ''}{lb && !lb.done && <span className="muted"> {lb.runs.length}/{lb.n}…</span>}</>;
                      })()}</td>
                    </>}
                    {siege && waves.map((_, i) => {
                      const p = s?.checks?.[i];
                      const q = bs?.checks?.[i];
                      const short = !!p?.reached && !!q?.reached && q.median > 0 && p.median < q.median * CHECK_SHORT;
                      return (
                        <td key={i} className="num" data-label={`Chk ${i + 1}`}>
                          <span className={short ? 'review-gap' : ''}>{p?.reached ? Math.round(p.median).toLocaleString() : ''}</span>
                          {q?.reached ? <div className="muted">bot {Math.round(q.median).toLocaleString()}</div> : null}
                          {i === 0 && b && !b.done && <div className="muted">{b.runs.length}/{b.n}…</div>}
                          {i === 0 && b?.error && <span style={{ color: 'var(--red)' }} data-tip={b.error}> !</span>}
                        </td>
                      );
                    })}
                    <td className="muted" data-label="Record">{pastRecord(f, view)}</td>
                    <td className="acts">
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        {benchable && <button className="small" disabled={(!!b && !b.done) || (training && !!benches[levelKeyOf(f)] && !benches[levelKeyOf(f)].done)} onClick={() => runBench(f)} data-tip={siege ? 'The bot plays this week\'s siege with this force\'s units' : 'The bot plays this force\'s units'}>Bench</button>}
                        <a className="btn small" href={href.review('sandbox', f.id)} data-tip="Play this force in the sandbox">Play</a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <details className="review-how small">
          <summary>How these numbers are worked out</summary>
          <p className="muted small">
            Logged runs start from this update; the record column is what each force kept before. Auto runs are left out of the numbers.
            {training && ` The bot plays ${BENCH_RUNS} runs of the force's current units at this difficulty on a standard maze, without campaign effects: "Bot" meets the Final the force has unlocked (as its player does), "Even Final" the one at wave ${LEVEL_FINAL} for every force, which is what the armies are compared on.`}
            {siege && (siegeWeek
              ? ` Damage at each check is the median over the runs that met it. The bot plays ${BENCH_RUNS} runs of this week's siege (${week}) at this difficulty with the force's current units.`
              : ' This week has no damage checks to bench.')}
          </p>
        </details>
        {benchable && <button className="small" onClick={() => state.forces.forEach((f) => { if (f.units.length) runBench(f); })}>Bench every force</button>}
        {siegeWeek && state.campaign && (() => {
          // The "vs par" board: forces on this week's board whose par (for their units now) isn't worked out yet.
          const posted = new Set((state.campaign.siegeBoard ?? []).filter((e) => e.week === siegeWeek).map((e) => e.forceId));
          const missing = state.forces.filter((f) => posted.has(f.id) && needsPar(state.campaign, siegeWeek, f.id, parKey(f.units)));
          return (
            <p className="small">
              {missing.length
                ? <><button className="small" onClick={() => { const n = missing.filter((f) => startPar(state, f, siegeWeek, update)).length; toast(n ? `Working out ${n} par${n === 1 ? '' : 's'} in the background.` : 'Already under way.'); }}>Work out pars</button>{' '}
                  <span className="muted">{missing.length} force{missing.length === 1 ? '' : 's'} on this week&apos;s board without a par for {missing.length === 1 ? 'its' : 'their'} units yet: {missing.map((f) => f.name).join(', ')}.</span></>
                : <span className="muted">Every force on this week&apos;s board has its par (the &quot;vs par&quot; board).</span>}
            </p>
          );
        })()}
      </Panel>

      {sel && (
        <Panel id="review.force" title={<>{sel.name} <span className="muted">· {sel.faction}</span></>}
          extra={<a className="btn small" href={href.review('games')}>All forces</a>}>
          {training ? (
            <>
              <Verdict d={diagnose(statsOf(sel.id), bot(sel), fieldBot(sel))} />
              {!benches[keyOf(sel)] && <button className="primary" onClick={() => runBench(sel)}>Bench {sel.name}</button>}
              {!othersBenched(sel) && <button onClick={() => state.forces.forEach((f) => { if (f.units.length) runBench(f); })}>Bench every force, to compare the armies</button>}
              <h3>Units</h3>
              <UnitTable f={sel} logs={list} bench={(() => {
                const b = benches[benchKey(sel.id, mode)];
                const bs = botStats(b);
                if (!b || !bs) return undefined;
                const per = byName(b.runs.map((r) => r.units));
                return { ...bs, names: Object.fromEntries([...per].map(([k, v]) => [k, median(v)])) };
              })()} />
              <p className="muted small">A unit the bot gets far more from than the player has a recipe the player isn't reaching, or stands somewhere its weapons can't reach the route.</p>
            </>
          ) : siege ? (
            <>
              {siegeWeek && !benches[keyOf(sel)] && <button className="primary" onClick={() => runBench(sel)}>Bench {sel.name} on this week&apos;s siege</button>}
              <CheckTables s={statsOf(sel.id)} logs={list} waves={waves.length ? waves : checkWaves(list.find((l) => l.checks?.length)?.variant.split(' · ')[1])} bench={(() => {
                const b = benches[keyOf(sel)];
                const bs = botStats(b);
                return b && bs ? { ...bs, by: b.runs.map((r) => r.checkBy ?? []) } : undefined;
              })()} />
              <p className="small muted">{pastRecord(sel, view)}</p>
            </>
          ) : (
            <p className="small">{pastRecord(sel, view) || 'No record yet.'}</p>
          )}
          {view === 'sortie' && !!sel.sortie?.recaps?.length && (
            <>
              <h3>Recent Sorties (the force's own record)</h3>
              {sel.sortie.recaps.map((r) => (
                <details key={r.id} className="review-log">
                  <summary className="small">{r.date} · {r.region} vs {r.lord} · {r.over} · {r.depth} nodes · {r.party.join(', ')}</summary>
                  <p className="small muted">{r.gained}</p>
                  <ol className="small">{r.lines.map((x, i) => <li key={i}>{x}</li>)}</ol>
                </details>
              ))}
            </>
          )}
        </Panel>
      )}

      <Panel id="review.runs" title={<><Icon name="g:scroll-unfurled" /> {tests ? 'Playtests' : 'Games'}{sel ? ` of ${sel.name}` : ''} <span className="muted">({runs.length})</span></>}
        extra={(
          <div className="seg" role="tablist" aria-label="Whose games">
            <button role="tab" aria-selected={!tests} className={!tests ? 'on' : ''} onClick={() => setTests(false)}>Owners&apos; games</button>
            <button role="tab" aria-selected={tests} className={tests ? 'on' : ''} onClick={() => setTests(true)} data-tip="Games played in the sandbox or a player's Playtest, on a copy of the force: kept out of the numbers above">Playtests ({testList.length})</button>
          </div>
        )}>
        {logs === null && ready && !error && <p className="muted small">Loading…</p>}
        {logs && !runs.length && <p className="muted small">{tests ? "No playtests here yet. Players start one with Playtest on a force's page." : 'No logged games here yet. Each finished run is logged from now on.'}</p>}
        {tests && !!testList.length && (() => {
          const rows = testStats.filter((s) => !sel || s.forceId.startsWith(`${sel.id}|`));
          return (
            <div className="table-wrap">
              <table className="small">
                <thead><tr><th>Force</th><th>Played by</th><th className="num">Games</th><th className="num">Median</th><th className="num">Best</th><th className="num" data-tip="The owner's own median here, for comparison">Owner&apos;s median</th></tr></thead>
                <tbody>
                  {rows.map((s) => {
                    const [fid, who] = s.forceId.split('|');
                    const own = statsOf(fid);
                    return (
                      <tr key={s.forceId}>
                        <td>{s.forceName}</td><td>{name(who)}{state.forces.find((f) => f.id === fid)?.owner === who ? ' (owner)' : ''}</td>
                        <td className="num">{s.runs}</td><td className="num">{fmt(s.median)}</td><td className="num">{s.best}</td><td className="num">{own ? fmt(own.median) : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })()}
        <div className="review-runs">
          {runs.slice(0, 200).map((l) => (
            <div key={l.id} className={`review-run${open === l.id ? ' open' : ''}`}>
              <button className="review-run-head ghost" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>
                <span className="review-score">{l.score}<span className="muted small"> {l.unit}</span></span>
                <span className="grow small">
                  <b>{l.forceName}</b> <span className="muted">· {name(l.owner)} · {l.variant} · {l.points} pts · {day(l.at)}</span>
                  {l.won && <span className="tag"> won</span>}{l.auto && <span className="tag">Auto</span>}{l.playtest && <span className="tag">Playtest</span>}
                  <span className="muted review-run-result">{l.result}</span>
                </span>
                <Icon name={open === l.id ? 'l:chevron-down' : 'l:chevron-right'} />
              </button>
              {open === l.id && <RunDetail l={l} onDelete={() => del(l)} />}
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

export default function ReviewPage({ tab, forceId }: { tab: 'games' | 'sandbox'; forceId?: string }) {
  const cloud = useCloud();
  if (!cloud.isGm) {
    return (
      <Panel id="review.gm" title="GM review">
        <p className="small">This page is for the GM: sign in with the GM's account.</p>
      </Panel>
    );
  }
  return (
    <div className="review">
      <div className="page-head">
        <h1>Balance review</h1>
      </div>
      <div className="tabs" role="tablist">
        <a role="tab" aria-selected={tab === 'games'} className={tab === 'games' ? 'on' : ''} href={href.review('games', forceId)}>Players' games</a>
        <a role="tab" aria-selected={tab === 'sandbox'} className={tab === 'sandbox' ? 'on' : ''} href={href.review('sandbox', forceId)}>Sandbox</a>
      </div>
      {tab === 'games' ? <Games forceId={forceId} /> : <SandboxPanel forceId={forceId} gm />}
    </div>
  );
}
