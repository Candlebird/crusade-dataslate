import { GameIntro } from '../GameIntro';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Campaign, Force } from '../../model/types';
import { localDate } from '../../model/date';
import { nowIso, uid } from '../../model/factory';
import { useStore } from '../../model/store';
import { useRunLog } from '../review/useRunLog';
import { warpathLog } from '../../rules/runLog';
import { useCloud } from '../../cloud/CloudSync';
import { dropOnceSaved, newerRun, payWaiting, runPaid } from '../../model/runPay';
import { bankOffTableXp, offTableKey } from '../../rules/downtime';
import { awardFeats, featFaction } from '../../rules/feats';
import { weekKey } from '../../rules/sortie';
import { unitName } from '../../rules/battle';
import { unitPortrait } from '../../model/emblem';
import {
  bankRecords, bossesOf, clearWarpath, clock, DOCTRINES, STRATAGEM_LEVEL, STRATAGEMS, freshenRun, hardOpen, heroesOf, loadWarpath, newerWarpath, newRun, saveWarpath, warpathFeats, warpathRepeats,
  warpathXp, weekBoard, weekTheme, WARPATH, type WarpathMode, type WarpathRun,
  BRANCHES, BRANCH_IDS, TREE, NODE_IDS, RENOWN, PRESTIGE, HONOURS, metaOf, nodeCost, nodeState, cantTake, takeNode, resetTree, resetValue, bankRenown, laurelsFor,
  prestige, renownLine, HERO_POWERS, heroPowerOf, ROLES, roleOf, roleOfUnit, rosterOf, squadOf, type NodeId, type BranchId, type PowerId, type SquadRole,
} from '../../rules/warpath';
import { FeatList } from '../Feats';
import { Icon } from '../Icon';
import { GameFrame, StartBar } from '../GameFrame';
import { GameRules } from '../GameRules';
import { ResultPage } from '../ResultPage';
import { Modal, toast } from '../ui';
import { RoleBadge } from './RoleBadge';
import { WarpathPlay } from './WarpathPlay';
import { useWarpathCloud } from './useWarpathCloud';

// Warpath, from the force page: pick a hero and a mode, play, and see the run's summary. What the run earns banks once
// at its end (XP under the off-table limit, feats, records); a run the bot played (Auto) banks nothing.

/** What the end of a run banked, for its result page. */
interface News { xp: string[]; feats: string[]; records: string[] }
const NOTHING: News = { xp: [], feats: [], records: [] };
const TABS = [['play', 'Play'], ['council', 'War Council'], ['records', 'Records']] as const;
type Tab = (typeof TABS)[number][0];
/** The log line of a run its player ended. */
const GIVEN_UP = 'The run is given up.';

export default function WarpathModal({ force, c, onClose }: { force: Force; c?: Campaign; onClose: () => void }) {
  const { state, update, save: saveNow } = useStore();
  const cloud = useCloud();
  const postLog = useRunLog();
  const date = localDate();
  const week = weekKey(date);
  const theme = useMemo(() => weekTheme(state.books, week), [state.books, week]);
  const heroes = heroesOf(force);
  const [heroId, setHeroId] = useState(() => heroes[0]?.id ?? '');
  const [mode, setMode] = useState<WarpathMode>('normal');
  const cloudRun = useWarpathCloud(force.id);
  const [local, setLocal] = useState(() => loadWarpath(force.id));
  // A run already paid out is not offered again, though its copies stay until the pay is saved.
  const payKey = (r: WarpathRun) => `warpath:${force.id}:${r.seed}`;
  const newest = newerWarpath(local, cloudRun.saved);
  const saved = newest && !runPaid(payKey(newest.run)) ? newest : null;
  const [run, setRun] = useState<WarpathRun | null>(null);
  const [over, setOver] = useState<WarpathRun | null>(null);
  const [news, setNews] = useState<News | null>(null);
  const [auto, setAuto] = useState(false);
  const [asking, setAsking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [tab, setTab] = useState<Tab>('play');
  /** Runs (by seed) already paid out here, so one is never paid twice. */
  const paid = useRef(new Set<number>());
  const faction = c && force.nexus && c.factions.find((x) => x.id === force.nexus!.factionId);
  // Each unit is drawn with the emblem its player made for it (as on Training's board).
  const faces = useMemo(() => Object.fromEntries(force.units.map((u) => [u.id, unitPortrait(u, force)])), [force]);
  const palette = useMemo(() => ({ own: faction?.color ?? '#8fc7ff', foe: theme.name.toLowerCase().includes('echo') ? '#b78cff' : '#ff8a6a', faces }), [faction?.color, theme.name, faces]);

  const save = (r: WarpathRun) => {
    const s = saveWarpath(r);
    if (s) setLocal(s);
    cloudRun.push(r);
  };

  const start = () => {
    // The new run takes the old one's place, so it waits until what that one earned is saved.
    if (payWaiting(`warpath:${force.id}:`) && !saveNow()) {
      return toast("Not started: the last run's rewards could not be saved yet. Try again once saving works.", 'error');
    }
    const r = newRun({ force, heroId, books: state.books, campaign: c, mode, date });
    setNews(null);
    setAuto(false);
    setPaused(false);
    setRun(r);
    save(r);
    cloudRun.adopt(r);
  };
  const resume = () => {
    if (!saved) return;
    if (cloudRun.movedOn) toast('This run moved on on another device; picking up its newest save.');
    const r = freshenRun(saved.run, force, state.books);
    setPaused(false);
    setAuto(!!r.auto);
    setRun(r);
    cloudRun.adopt(r);
  };

  /** Pay the run out to the force, once. */
  const bank = (r: WarpathRun): { news: News; stored: boolean } => {
    if (r.banked || paid.current.has(r.seed)) return { news: NOTHING, stored: true };
    paid.current.add(r.seed);
    r.banked = true;
    // The saved run goes only once what it earned is saved: a full browser must not lose both.
    const ended = new Date().toISOString();
    const clear = () => {
      if (!newerRun(loadWarpath(force.id), r.seed, ended)) {
        clearWarpath(force.id);
        setLocal(null);
      }
      cloudRun.drop((s) => newerRun(s, r.seed, ended));
    };
    postLog((b) => warpathLog(r, force, b));
    if (r.auto) {
      clear();
      return { news: NOTHING, stored: true };
    }
    const out: News = { xp: [], feats: [], records: [] };
    update((d) => {
      const f = d.forces.find((x) => x.id === force.id);
      if (!f) return;
      const key = offTableKey(c, date);
      const xp = warpathXp(r);
      for (const [id, n] of Object.entries(xp)) {
        const u = f.units.find((x) => x.id === id);
        if (!u) continue;
        const got = bankOffTableXp(u, n, key);
        out.xp.push(`${unitName(u)} +${got} XP${got < n ? ' (off-table limit)' : ''}`);
      }
      out.records = bankRecords(f, r, date);
      const renown = bankRenown(f, r);
      if (renown > 0) out.records.push(renownLine(renown, f.warpath?.meta?.laurels ?? 0));
      const fac = featFaction(f, d.forces, c ?? false);
      const ids = r.squads.map((s) => s.unitId);
      out.feats = [
        ...awardFeats(f, warpathFeats(r, f.warpath?.kills?.[r.mode] ?? 0), ids, date, uid, fac),
        ...awardFeats(f, warpathRepeats(r), ids, date, uid, fac, key),
      ];
      f.updatedAt = nowIso();
    });
    const stored = dropOnceSaved(payKey(r), saveNow, clear);
    return { news: out, stored };
  };

  const finish = (r: WarpathRun) => {
    setNews(bank(r).news);
    setOver(r);
    setRun(null);
  };
  /** End a run for good: it banks as if the hero had fallen. */
  const giveUp = (r: WarpathRun) => {
    r.phase = 'over';
    r.log.push(`${clock(r.t)} ${GIVEN_UP}`);
  };
  const bankAndStart = () => {
    setAsking(false);
    if (saved) {
      const old = freshenRun(saved.run, force, state.books);
      giveUp(old);
      const { news: got, stored } = bank(old);
      // The new run takes the old one's place, so it waits until what the old one earned is saved.
      if (!stored) return toast("Not started: the old run's rewards could not be saved yet. Try again once saving works.", 'error');
      const lines = [...got.xp, ...got.feats, ...got.records];
      toast(lines.length ? `Old run banked: ${lines.join(' · ')}` : 'Old run banked. It had earned nothing yet.');
    }
    start();
  };

  const w = force.warpath;
  const board = weekBoard(state.forces, week).slice(0, 8);
  const canHard = hardOpen(force);
  const leave = () => {
    if (run) save(run);
    onClose();
  };

  const startPage = (
    <>
      <div className="tabs" role="tablist" aria-label="Warpath">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'play' && (
        <>
          <GameIntro
            what="Walk an endless field as your hero while the units you call in fight beside you. The run lasts until the hero falls."
            how={[
              <>Every third level-up calls a unit in (up to {WARPATH.cap.toLocaleString()} pts on the field, the hero counted). Drill them or take doctrines.</>,
              <>A captain comes every 3 minutes and an Echo Lord every 15.</>,
              <>Hordes close in without much warning, and gold-rimmed elites hit harder.</>,
              <>Shrines, caches, aid stations and champions turn up out in the field.</>,
            ]}
          />
          <div className="warpath-start">
            <section>
              <h3>Hero</h3>
              {heroes.length === 0 && <p className="muted">No unit can lead: every unit is out of action.</p>}
              <div className="warpath-heroes">
                {heroes.map((u) => (
                  <label key={u.id} className={`warpath-hero${u.id === heroId ? ' on' : ''}`}>
                    <input type="radio" name="warpath-hero" checked={u.id === heroId} onChange={() => setHeroId(u.id)} />
                    <span className="warpath-hero-head"><b>{unitName(u)}</b><RoleBadge role={roleOfUnit(u)} /></span>
                    <span className="muted small">Q{u.quality}+ D{u.defense}+{u.tough > 1 ? ` · Tough(${u.tough})` : ''} · {u.weapons.map((x) => x.name).join(', ')}</span>
                    {u.id === heroId && <HeroPower power={heroPowerOf(squadOf(u, true, state.books))} />}
                  </label>
                ))}
              </div>
              <h3>Mode</h3>
              <div className="row">
                <button className={mode === 'normal' ? 'on' : ''} onClick={() => setMode('normal')}>Normal</button>
                <button className={mode === 'hard' ? 'on' : ''} disabled={!canHard} onClick={() => setMode('hard')}
                  title={canHard ? 'Enemies take and deal 50% more, and come faster' : 'Slay an Echo Lord on Normal to open Hard'}>
                  Hard {!canHard && <Icon name="l:lock" />}
                </button>
              </div>
              {!canHard && <p className="muted small">Hard opens once this force slays an Echo Lord on Normal.</p>}
              <p className="small"><b>This week's enemy:</b> {theme.name}</p>
            </section>
            <Roster force={force} heroId={heroId} />
          </div>
        </>
      )}
      {tab === 'council' && <Armoury force={force} />}
      {tab === 'records' && (
        <section className="warpath-records">
          <h3>Records</h3>
          {(['normal', 'hard'] as const).map((m) => {
            const b = w?.best?.[m];
            return b ? (
              <p key={m} className="small">
                <b>{m === 'hard' ? 'Hard' : 'Normal'}:</b> {b.bosses} boss{b.bosses === 1 ? '' : 'es'}, {clock(b.t)}, {b.kills.toLocaleString()} kills, level {b.level} ({b.hero}, {b.date})
              </p>
            ) : null;
          })}
          {!w?.best && <p className="muted small">No runs yet.</p>}
          {w?.kills && <p className="muted small">Lifetime kills: {(w.kills.normal ?? 0).toLocaleString()}{w.kills.hard ? ` (Hard ${w.kills.hard.toLocaleString()})` : ''}</p>}
          <h3>This week: {theme.name}</h3>
          {board.length === 0 ? <p className="muted small">No runs this week yet.</p> : (
            <ol className="small warpath-board">
              {board.map((b) => (
                <li key={b.force.id} className={b.force.id === force.id ? 'me' : ''}>
                  <b>{b.force.name}</b> · {b.bosses} boss{b.bosses === 1 ? '' : 'es'}, {clock(b.t)}{b.mode === 'hard' ? ' (Hard)' : ''}
                </li>
              ))}
            </ol>
          )}
          <FeatList force={force} where="warpath" c={c} />
          <details className="small">
            <summary>Doctrines</summary>
            <ul>
              {Object.values(DOCTRINES).map((d) => <li key={d.name}><b>{d.name}</b>: {d.text}</li>)}
              {Object.values(STRATAGEMS).map((p) => <li key={p.name}><b>{p.name}</b> (stratagem: {p.needs.map((d) => DOCTRINES[d].name).join(' and ')} at level {STRATAGEM_LEVEL}): {p.text}</li>)}
            </ul>
          </details>
        </section>
      )}
    </>
  );

  return (
    <>
      <GameFrame
        title="Warpath" onBack={run ? leave : onClose}
        tools={(!run || paused) && !over ? <GameRules game="warpath" /> : undefined}
        fill={!!run}
        // Offered while paused, so nothing happens in the run while the question is up.
        end={run && paused ? { banks: endBanks(run), onEnd: () => { giveUp(run); finish(run); } } : undefined}
        result={over ? <Result run={over} news={news ?? NOTHING} onAgain={() => setOver(null)} onClose={onClose} /> : undefined}
        start={!run && !over ? startPage : undefined}
        bar={run || over ? undefined : (
          <StartBar
            label={saved ? `Resume (${clock(saved.run.t)}, level ${saved.run.level})` : 'Start run'} onStart={saved ? resume : start}
            disabled={!saved && !heroId} why="No unit can lead: every unit is out of action."
          >
            {saved && <button type="button" disabled={!heroId} onClick={() => setAsking(true)}>New run</button>}
          </StartBar>
        )}
      >
        {run && (
          <WarpathPlay
            run={run}
            palette={palette}
            auto={auto}
            onAuto={cloud.isGm || import.meta.env.DEV ? () => { run.auto = true; setAuto(!auto); } : undefined}
            onSave={save}
            onOver={finish}
            onLeave={(r) => { save(r); setRun(null); onClose(); }}
            onPaused={setPaused}
          />
        )}
      </GameFrame>
      {asking && saved && (
        <div className="game-ask">
          <Modal title="Start a new run?" onClose={() => setAsking(false)} footer={<>
            <button type="button" onClick={() => setAsking(false)}>Keep the saved run</button>
            <button type="button" className="primary" onClick={bankAndStart}>Bank it and start new</button>
          </>}>
            <p>The saved run ({clock(saved.run.t)}, level {saved.run.level}) ends first, and banks what it earned as if your hero fell there.</p>
          </Modal>
        </div>
      )}
    </>
  );
}

/** What ending a run now keeps. */
function endBanks(run: WarpathRun): string {
  if (run.auto) return 'The run ends here. Auto was used, so nothing is banked.';
  const n = bossesOf(run);
  return `The run ends here as if your hero fell. Its records, feats and Renown are banked, and XP for the ${n} boss${n === 1 ? '' : 'es'} slain so far (within the weekly off-table limit).`;
}

/** The picked hero's order, set by its archetype. */
function HeroPower({ power }: { power: PowerId }) {
  return <span className="small">Order (Space): <b>{HERO_POWERS[power].name}.</b> {HERO_POWERS[power].text}</span>;
}

/** What each unit will do in a run: the force by archetype. */
function Roster({ force, heroId }: { force: Force; heroId: string }) {
  const units = rosterOf(force).map((u) => ({ u, role: roleOfUnit(u) }));
  const roles = (Object.keys(ROLES) as SquadRole[]).filter((r) => units.some((x) => x.role === r));
  return (
    <section className="warpath-roster">
      <h3>Your roster</h3>
      <p className="muted small">A unit's rules set how it fights in a run. Its other rules still work as written.</p>
      <div className="warpath-roster-grid">
        {roles.map((r) => (
          <div key={r} className="warpath-roster-group">
            <RoleBadge role={r} />
            <p className="muted small">{ROLES[r].text}</p>
            <ul>
              {units.filter((x) => x.role === r).map(({ u }) => (
                <li key={u.id} className={u.id === heroId ? 'me' : ''}>{unitName(u)}{u.id === heroId ? ' (hero)' : ''}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The run's end: what banked first, then each squad's damage and the log, folded. */
function Result({ run, news, onAgain, onClose }: { run: WarpathRun; news: News; onAgain: () => void; onClose: () => void }) {
  const total = Math.max(1, run.squads.reduce((n, s) => n + s.dealt, 0));
  const rows = [...run.squads].sort((a, b) => b.dealt - a.dealt);
  const gaveUp = !!run.log[run.log.length - 1]?.endsWith(GIVEN_UP);
  return (
    <ResultPage
      title="Run over"
      tone={run.lordKills > 0 ? 'win' : 'plain'}
      outcome={`${gaveUp ? 'You ended the run' : 'Your hero fell'} after ${clock(run.t)}${run.mode === 'hard' ? ' on Hard' : ''}.`}
      facts={[
        { label: 'Time', value: clock(run.t) },
        { label: `Bosses (${run.lordKills} lord${run.lordKills === 1 ? '' : 's'})`, value: bossesOf(run) },
        { label: 'Kills', value: run.kills.toLocaleString() },
        { label: 'Level', value: run.level },
      ]}
      rewards={[...news.xp, ...news.feats, ...news.records].map((what) => ({ what }))}
      noRewards={run.auto ? 'Auto was used: nothing banked.' : 'Nothing earned this time.'}
      details={[
        {
          title: 'Damage',
          body: (
            <div className="warpath-meter">
              {rows.map((s) => (
                <div key={s.unitId} className="warpath-meter-row">
                  <span className="warpath-meter-name"><RoleBadge role={roleOf(s)} bare /> {s.name}{s.kind === 'hero' ? ' (hero)' : ''}<span className="muted small">lvl {s.level} · {s.kills.toLocaleString()} kills</span></span>
                  <div className="warpath-meter-bar"><div style={{ width: `${(s.dealt / total) * 100}%` }} /></div>
                  <span className="warpath-meter-n">{Math.round(s.dealt).toLocaleString()} ({Math.round((s.dealt / total) * 100)}%)</span>
                </div>
              ))}
              <p className="muted small">{run.points.toLocaleString()} / {WARPATH.cap.toLocaleString()} pts on the field</p>
            </div>
          ),
        },
        { title: 'Run log', body: <ul className="warpath-log small">{run.log.map((l, i) => <li key={i}>{l}</li>)}</ul> },
      ]}
      actions={<><button type="button" onClick={onClose}>Close</button><button type="button" className="primary" onClick={onAgain}>Another run</button></>}
    >
      {!run.auto && !news.xp.length && <p className="muted small">No XP: XP comes from slaying bosses (the hero 1 a boss; a unit 1 if it did {Math.round(WARPATH.xpShare * 100)}% of the damage).</p>}
    </ResultPage>
  );
}

/** The tier captions down a branch. */
const TIER_CAPTION = ['', 'Ranked', 'Ranked', 'Choose one', 'Keystone · choose one', 'Capstone · choose one', 'Legend'];

/** The War Council: Renown buys nodes in a four-branch skill tree for this force's Warpath runs; prestige trades the
 *  tree for Laurels and opens its deep tiers. */
function Armoury({ force }: { force: Force }) {
  const { update } = useStore();
  const m = metaOf(force);
  const [pick, setPick] = useState<NodeId>('edge');
  const [sure, setSure] = useState<'' | 'prestige' | 'reset'>('');
  const gain = laurelsFor(m.cycle);
  const back = resetValue(m);
  const edit = (f: (x: Force) => void) => update((d) => {
    const x = d.forces.find((y) => y.id === force.id);
    if (!x) return;
    f(x);
    x.updatedAt = nowIso();
  });
  const take = (id: NodeId) => edit((x) => { takeNode(x, id); });
  const doPrestige = () => {
    setSure('');
    edit((x) => {
      const n = prestige(x);
      if (n) toast(`Prestige ${metaOf(x).prestige}: +${n} Laurel${n === 1 ? '' : 's'}. The War Council starts over.`);
    });
  };
  const doReset = () => {
    setSure('');
    edit((x) => { const n = resetTree(x); toast(`The tree is cleared: ${n.toLocaleString()} Renown back.`); });
  };
  const ranksIn = (b: BranchId) => NODE_IDS.filter((id) => TREE[id].branch === b).reduce((n, id) => n + (m.nodes[id] ?? 0), 0);
  const tint = (b: BranchId) => ({ '--branch': BRANCHES[b].color }) as CSSProperties;
  const node = (id: NodeId) => {
    const t = TREE[id];
    const st = nodeState(m, id);
    const n = m.nodes[id] ?? 0;
    return (
      <button
        type="button"
        className={`wt-node st-${st}${t.key ? ' key' : ''}${pick === id ? ' picked' : ''}`}
        onClick={() => setPick(id)}
        title={`${t.name}: ${t.text(Math.max(1, n))}`}
      >
        <span className="wt-icon"><Icon name={st === 'sealed' ? 'l:lock' : t.icon} /></span>
        <span className="wt-name">{t.name}</span>
        {t.ranks > 1 && <span className="wt-pips">{Array.from({ length: t.ranks }, (_, i) => <i key={i} className={i < n ? 'on' : ''} />)}</span>}
      </button>
    );
  };
  const p = TREE[pick];
  const pn = m.nodes[pick] ?? 0;
  const why = cantTake(m, pick);
  return (
    <section className="warpath-armoury">
      <h3><Icon name="g:knight-banner" /> War Council</h3>
      <p className="small">
        <b>{m.renown.toLocaleString()} Renown</b>
        {m.prestige > 0 && <> · Prestige {m.prestige} · {m.laurels} Laurel{m.laurels === 1 ? '' : 's'} (+{Math.round(RENOWN.laurel * m.laurels * 100)}% Renown) · Honours +{Math.round(HONOURS.dmg * Math.min(HONOURS.max, m.prestige) * 100)}% damage and hero HP</>}
        <span className="muted"> · Runs earn Renown by minutes, kills and bosses ({RENOWN.hard}× on Hard). The tree only touches this force's Warpath runs.</span>
      </p>
      <div className="wt-tree">
        {BRANCH_IDS.map((b) => (
          <div key={b} className="wt-branch" style={tint(b)}>
            <div className="wt-branch-head">
              <Icon name={BRANCHES[b].icon} /> <b>{BRANCHES[b].name}</b>{ranksIn(b) > 0 && <span className="small"> · {ranksIn(b)}</span>}
              <div className="muted small">{BRANCHES[b].text}</div>
            </div>
            {[1, 2, 3, 4, 5, 6].map((tier) => {
              const ids = NODE_IDS.filter((id) => TREE[id].branch === b && TREE[id].tier === tier);
              const lit = NODE_IDS.some((id) => TREE[id].branch === b && TREE[id].tier === tier - 1 && (m.nodes[id] ?? 0) > 0);
              return (
                <div key={tier} className={`wt-tier${tier > 1 ? ' linked' : ''}${lit ? ' lit' : ''}`}>
                  {tier >= 3 && <span className="wt-caption">{TIER_CAPTION[tier]}</span>}
                  <div className="wt-row">
                    {ids.map((id, i) => <span key={id} className="wt-slot">{i > 0 && <span className="wt-or">or</span>}{node(id)}</span>)}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="wt-detail" style={tint(p.branch)}>
        <div className="wt-detail-head">
          <Icon name={p.icon} /> <b>{p.name}</b>
          <span className="muted small"> · {BRANCHES[p.branch].name}, {TIER_CAPTION[p.tier].toLowerCase()}{p.ranks > 1 ? ` · rank ${pn}/${p.ranks}` : ''}</span>
        </div>
        <div>
          {pn > 0 ? <>Now: <b>{p.text(pn)}</b>{pn < p.ranks && <>. Next rank: {p.text(pn + 1)}</>}.</> : <>{p.text(1)}{p.ranks > 1 ? ' (first rank)' : ''}.</>}
        </div>
        {p.rival && <div className="small muted">A choice: taking it shuts {TREE[p.rival].name} until the tree is reset.</div>}
        <div className="row">
          <button className="primary" disabled={!!why} onClick={() => take(pick)}>
            {pn >= p.ranks ? 'Taken' : `Take for ${nodeCost(pick, pn).toLocaleString()} Renown`}
          </button>
          {why && pn < p.ranks && <span className="small muted">{why}</span>}
        </div>
      </div>
      <p className="small">
        <b>Reset the tree</b> to choose again: {Math.round(PRESTIGE.refund * 100)}% of the Renown spent comes back{back > 0 ? ` (${back.toLocaleString()})` : ''}.
        {' '}<b>Prestige:</b> wipe the tree and the Renown in hand for Laurels. Each Laurel adds {Math.round(RENOWN.laurel * 100)}% to every run's Renown for good; each prestige also gives Honours, +{Math.round(HONOURS.dmg * 100)}% damage and hero HP for good (to prestige {HONOURS.max}). Prestige 1 opens the keystones, prestige 2 the capstones.
        {' '}This cycle: {m.cycle.toLocaleString()} Renown earned{gain > 0 ? `, worth ${gain} Laurel${gain === 1 ? '' : 's'}` : ` (needs ${PRESTIGE.min.toLocaleString()})`}.
      </p>
      <div className="row">
        {sure === 'reset'
          ? <><button className="danger" onClick={doReset}>Clear the tree for {back.toLocaleString()} Renown</button><button onClick={() => setSure('')}>Cancel</button></>
          : sure === 'prestige'
            ? <><button className="danger" onClick={doPrestige}>Prestige: lose the tree and Renown for {gain} Laurel{gain === 1 ? '' : 's'}</button><button onClick={() => setSure('')}>Cancel</button></>
            : <>
              <button disabled={back <= 0} onClick={() => setSure('reset')}>Reset tree</button>
              {gain > 0 && <button onClick={() => setSure('prestige')}><Icon name="g:crown" /> Prestige</button>}
            </>}
      </div>
    </section>
  );
}
