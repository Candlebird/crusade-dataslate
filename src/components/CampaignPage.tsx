import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { nowIso, uid } from '../model/factory';
import { exportCampaign } from '../model/io';
import type { Campaign, CampaignEvent, Force, Sector, SectorType } from '../model/types';
import { BENEFITS, ECHOES, currentRound, SECTOR_TYPES, SECTOR_TYPE_KEYS, benefitOf, factionColor, factionName, ownedSectors, recordSectorGame, removeSectorGame, sectorEffect, sidesOf } from '../rules/nexus';
import { href } from '../route';
import { useCloud } from '../cloud/CloudSync';
import { logFor, type ChronicleEntry } from '../rules/chronicle';
import { reportFor } from '../rules/report';
import { lateOrdersFor } from '../rules/lateOrders';
import OrdersPanel, { YourBattles } from './NexusOrders';
import FactionPanel from './FactionPanel';
import RoundPanel, { CampaignSettingsPanel } from './RoundPanel';
import { RoundChecklist } from './RoundTodo';
import NextStep from './NextStep';
import RoundRecap from './RoundRecap';
import TechTreePanel from './TechTree';
import WarlordsPanel from './Warlords';
import DuelsPanel from './Duels';
import JournalPanel from './Journal';
import ChroniclePanel from './Chronicle';
import GameNightPanel from './GameNight';
import WarRoomPanel from './WarRoom';
import type { Focus } from './HexMap';
import type { RoundTodo } from '../rules/roundStatus';
import { useMyOrders } from './sealedOrders';
import { useImporter } from './importer';
import { isTheirs } from './editMode';
import { gmFixing } from '../model/gmFix';
import { undoBlocked } from '../rules/undoBattle';
import UndoReport from './UndoReport';
import { UndoRoundRow } from './FixMistake';
import { Dropzone, Empty, Loading, Panel, Stepper, TextField, confirmAction, toast } from './ui';
import { NEXUS_ROUNDS } from '../rules/nexusData';
import { localDate } from '../model/date';
import { Glyph, Icon } from './Icon';
import { lazyPage } from './lazyPage';

// The map is the page's heaviest part; it loads with the Map tab.
const HexMapPanel = lazyPage(() => import('./HexMap'));

const COLORS = ['#c0392b', '#2e86c1', '#27ae60', '#d4ac0d', '#8e44ad', '#d35400', '#17a589', '#7f8c8d'];

export function newCampaign(): Campaign {
  return { id: uid(), name: 'Nexus Wars', updatedAt: nowIso(), factions: [], sectors: [], log: [] };
}

/**
 * The campaign page. Players (and the GM, by default) see the war through their faction's eyes: the fogged map, the
 * round, their turn report and the games they know of. The GM's page (gm, #/campaign/gm) has the whole map and every
 * editor and control.
 */
export default function CampaignPage({ gm = false, tab: openTab, at, visit }: { gm?: boolean; tab?: string; at?: string;
  /** New on every navigation, so following the same link again works again. */
  visit?: object }) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const importFiles = useImporter();
  const c = state.campaign;
  const [recordAt, setRecordAt] = useState<{ sectorId: string; n: number }>({ sectorId: '', n: 0 });
  const [pickedView, setViewAs] = useState<string>();
  const [tab, setTab] = useCampaignTab(gm);
  const [logSeen, setLogSeen] = useState(tab === 'chronicle');
  if (tab === 'chronicle' && !logSeen) setLogSeen(true);
  const [focus, setFocus] = useState<Focus>();
  // The turn report picked, by round; unset shows the newest.
  const [reportPick, setReportPick] = useState<number>();
  const showSector = (sectorId: string) => {
    setTab('map');
    setFocus((p) => ({ sectorId, n: (p?.n ?? 0) + 1 }));
  };
  const showGame = (id: string) => {
    setTab('chronicle');
    setTimeout(() => {
      const el = document.getElementById(`log-${id}`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }, 50);
  };
  // A panel a link points at (the turn report, your faction): opened and flashed.
  // A panel further down a tab that has just opened draws a moment later (Later), so it is looked for a few times.
  const showPanel = (id: string, tries = 12) => setTimeout(() => {
    const el = document.getElementById(id);
    if (!el) return void (tries > 0 && showPanel(id, tries - 1));
    if (el.classList.contains('collapsed')) el.querySelector<HTMLButtonElement>('.fold')?.click();
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }, 50);
  /** The next step's own links: what is on this page already is shown, not opened again. False: follow the link. */
  const goTo = (t: RoundTodo): boolean => {
    const kind = t.key.split(':')[0];
    if (kind === 'orders') {
      setTab('map');
      setFocus((p) => ({ sectorId: '', orders: true, n: (p?.n ?? 0) + 1 }));
    } else if (kind === 'attack' || kind === 'meeting' || kind === 'assets') {
      setTab('map');
      showPanel(kind === 'assets' ? 'war-round' : 'your-battles');
    } else {
      const at = c?.sectors.find((s) => t.href === href.campaign('map', s.id))?.id;
      if (!at) return false;
      showSector(at);
    }
    return true;
  };
  const jump = (e: ChronicleEntry) => (e.eventId ? showGame(e.eventId) : e.sectorId && showSector(e.sectorId));
  // A link to a tab (#/campaign/:tab[/:at]): a game to show on the log, a sector on the map.
  useEffect(() => {
    const t = tabOf(openTab, TABS);
    if (!t) return;
    if (openTab === 'log' && at) showGame(at);
    else if (t === 'map' && (at === 'faction' || at?.startsWith('report'))) {
      // These two moved off the Map tab: the report is war news, your faction is on Our side.
      // #/campaign/map/report-3 asks for round 3's report.
      const news = at !== 'faction';
      if (news) {
        const n = Number(at.slice('report-'.length));
        setReportPick(n && n !== state.campaign?.reports?.[state.campaign.reports.length - 1]?.round ? n : undefined);
      }
      setTab(news ? 'chronicle' : 'warlord');
      showPanel(news ? 'turn-report' : 'war-faction');
    } else if (t === 'warlord' && at === 'research') {
      setTab(t);
      showPanel('war-research');
    } else if (t === 'map' && at) showSector(at);
    else setTab(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit, openTab, at, !!state.campaign]);
  // Signed out, this browser is the GM's own copy.
  const canGm = cloud.isGm || !cloud.email;
  // The factions this player has a force in: usually one.
  const mine = new Set(state.forces.filter((f) => !f.owner || f.owner === cloud.email).map((f) => f.nexus?.factionId));
  const first = state.forces.find((f) => f.nexus?.factionId && (!f.owner || f.owner === cloud.email))?.nexus?.factionId;
  const myFactions = c?.factions.filter((f) => mine.has(f.id)) ?? [];
  const myFaction = myFactions.find((f) => f.id === first)?.id ?? myFactions[0]?.id;
  // The player page's eyes: one of your factions', or (for the GM only) any faction's or everything (''). '-' sees nothing.
  const viewAs = canGm ? pickedView ?? myFaction ?? '' : myFactions.some((f) => f.id === pickedView) ? pickedView! : myFaction ?? '-';
  const views = canGm ? c?.factions ?? [] : myFactions;

  const importer = (
    <Dropzone accept=".json,application/json" onFiles={importFiles}>
      Drop the GM's <b>campaign.json</b> here, or click to choose it.
    </Dropzone>
  );

  if (!c) {
    return (
      <>
        <div className="page-head"><div><h1>Nexus Wars</h1></div></div>
        <div className="panel">
          <div className="panel-title"><h2>Join your group&apos;s campaign</h2></div>
          {cloud.email
            ? <p>You&apos;re signed in, and your group&apos;s campaign hasn&apos;t reached this browser yet. It arrives by itself once the GM has started it and let you in.</p>
            : <>
              <p>Sign in to join your group&apos;s campaign. The map, your orders and your battles all come with it.</p>
              <button className="primary" onClick={cloud.signIn}>Sign in with Google</button>
            </>}
          <Panel id="campaign.import" title="Playing without signing in?" collapsed h={3} className="plain">
            <p className="muted small">Take the campaign file from your GM, then link your force to its faction on the force page.</p>
            {importer}
          </Panel>
        </div>
        <Panel id="campaign.new" title="Running a new group?" collapsed>
          <p className="muted">Start a campaign, add factions and sectors, and record games as players report them. It syncs to your group while you&apos;re signed in; <b>Save a backup</b> keeps a copy.</p>
          <button onClick={() => update((d) => void (d.campaign = newCampaign()))}>New campaign</button>
        </Panel>
      </>
    );
  }

  const setC = (fn: (c: Campaign) => void) =>
    update((d) => {
      if (!d.campaign) return;
      fn(d.campaign);
      d.campaign.updatedAt = nowIso();
    });

  // Rarely needed: folded at the foot of every tab.
  const footer = (
    <Panel id="campaign.file" title="Campaign file" collapsed>
      <div className="cols-2">
        <div>
          <h3>Update from the GM</h3>
          {importer}
        </div>
        <div>
          <h3>Remove from this browser</h3>
          <p className="muted small">Takes the campaign off this browser and unlinks your forces from it. The forces themselves stay.</p>
          <button
            className="danger"
            onClick={() => {
              if (!confirmAction(`Remove "${c.name}" from this browser? GM: export it first.`)) return;
              update((d) => {
                d.campaign = undefined;
                for (const f of d.forces) f.nexus = undefined;
              });
              toast('Campaign removed.');
            }}
          >
            Remove campaign
          </button>
        </div>
      </div>
    </Panel>
  );

  if (gm && !canGm) {
    return (
      <>
        <div className="page-head"><div><h1>{c.name}</h1></div></div>
        <div className="panel">
          <p>Only the GM can open this page.</p>
          <a className="btn" href={href.campaign()}><Icon name="l:arrow-left" /> Back to the campaign</a>
        </div>
      </>
    );
  }

  if (!gm) {
    const fog = viewAs || undefined;
    const side = viewAs !== '-' ? viewAs || undefined : undefined;
    return (
      <>
        <div className="page-head">
          <div>
            <h1>{c.name}</h1>
            <p className="muted small page-sub">
              {viewAs === '-'
                ? <>Link a force to a faction on its force page to see the war through its eyes.</>
                : <>Round {currentRound(c)}, as {viewAs ? <b>{factionName(c, viewAs)}</b> : 'the GM'} sees it.</>}
              {' '}<a href={href.rules('nexus')}>Rules</a>
            </p>
          </div>
          <div className="row">
            {(canGm || views.length > 1) && (
              <label className="row small" style={{ gap: '0.35rem' }} data-tip="Whose fog of war the page shows">
                <span className="muted">Viewing as</span>
                <select value={viewAs} onChange={(e) => setViewAs(e.target.value)}>
                  {canGm && <option value="">Everything</option>}
                  {views.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </label>
            )}
            {canGm && <a className="btn" href={href.campaignGm()}>GM controls <Icon name="l:arrow-right" /></a>}
          </div>
        </div>
        {viewAs && <NextStep key={tab === 'map' ? 'map' : 'other'} c={c} me={side} onGo={goTo} slim={tab !== 'map'} />}
        {viewAs && viewAs !== '-' && tab === 'map' && <RoundRecap key={viewAs} c={c} me={viewAs} onJump={(e) => void (e.sectorId ? showSector(e.sectorId) : jump(e))} />}
        {/* Leaving the map forgets what a link pointed at, so coming back doesn't jump there again. */}
        <CampaignTabs groups={GROUPS} tab={tab} setTab={(t) => { if (t !== 'map') setFocus(undefined); setTab(t); }} />
        {tab === 'map' && (
          <>
            <PlayerMap c={c} setC={setC} viewAs={viewAs} focus={focus} />
            <Later>
              <div className="war-below">
                <RoundPanel c={c} gm={false} viewer={fog} />
                <OrdersPanel c={c} onMap={!!c.map} />
              </div>
            </Later>
          </>
        )}
        {tab === 'warlord' && (viewAs !== '-'
          ? <>
            {side && <FactionPanel key={side} c={c} me={side} />}
            <WarlordsPanel c={c} setC={setC} faction={side} gm={canGm} />
            <Later><TechTreePanel c={c} setC={setC} faction={side} /></Later>
          </>
          : <Empty>Link a force to a faction on its force page to see your side of the war.</Empty>)}
        {tab === 'duels' && (
          <>
            <DuelsPanel c={c} setC={setC} me={side} gm={canGm} />
            <JournalPanel c={c} setC={setC} me={side} gm={canGm} />
          </>
        )}
        {tab === 'chronicle' && (
          <>
            <ReportPanel c={c} viewer={fog} pick={reportPick} setPick={setReportPick} />
            <Later>
              <ChroniclePanel c={c} viewer={fog} onJump={jump} />
              <LogPanel c={c} setC={setC} viewer={fog} />
            </Later>
          </>
        )}
        {tab === 'night' && <GameNightPanel c={c} setC={setC} me={side} gm={canGm} />}
        {tab === 'stats' && <WarRoomPanel c={c} />}
        {footer}
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">Nexus Wars · GM · updated {localDate(c.updatedAt)}</div>
          <h1>{c.name}</h1>
        </div>
        <div className="row">
          <a className="btn" href={href.campaign()}><Icon name="l:arrow-left" /> Player view</a>
          <button onClick={() => exportCampaign(c)} data-tip="Saves the whole campaign to a file: your backup, and the way to hand it to someone who isn't signed in">Save a backup</button>
        </div>
      </div>
      <CampaignTabs groups={GM_GROUPS} tab={tab} setTab={setTab} />
      {tab === 'round' && (
        <>
          <RoundPanel c={c} />
          <RoundChecklist c={c} />
          <OrdersPanel c={c} />
          <ReportPanel c={c} pick={reportPick} setPick={setReportPick} />
        </>
      )}
      {tab === 'map' && (
        <>
          <Suspense fallback={<Loading />}><HexMapPanel c={c} setC={setC} focus={focus} onRecord={(sectorId) => {
            setRecordAt((p) => ({ sectorId, n: p.n + 1 }));
            setTab('chronicle');
            setTimeout(() => document.getElementById('record-game')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
          }} /></Suspense>
          <Later>
            <SectorsPanel c={c} setC={setC} />
            <TechTreePanel c={c} setC={setC} />
          </Later>
        </>
      )}
      {tab === 'warlord' && <WarlordsPanel c={c} setC={setC} gm />}
      {tab === 'duels' && (
        <>
          <DuelsPanel c={c} setC={setC} gm />
          <JournalPanel c={c} setC={setC} gm />
        </>
      )}
      {tab === 'night' && <GameNightPanel c={c} setC={setC} gm />}
      {tab === 'stats' && <WarRoomPanel c={c} />}
      {/* Kept mounted once opened, so a half-filled record survives a look at another tab. */}
      {logSeen && (
        <div className="cols-2" style={tab === 'chronicle' ? undefined : { display: 'none' }}>
          <RecordPanel c={c} setC={setC} preset={recordAt} />
          <LogPanel c={c} setC={setC} />
        </div>
      )}
      {tab === 'chronicle' && <ChroniclePanel c={c} onJump={jump} />}
      {tab === 'setup' && (
        <>
          <Panel id="campaign.name" title="Campaign name" fold={false}>
            <TextField value={c.name} onCommit={(v) => setC((d) => void (d.name = v || 'Nexus Wars'))} />
          </Panel>
          <FactionsPanel c={c} setC={setC} />
          <CampaignSettingsPanel c={c} />
          {footer}
        </>
      )}
    </>
  );
}

type CampaignTab = 'round' | 'setup' | 'map' | 'warlord' | 'duels' | 'stats' | 'night' | 'chronicle';
/** Every page of the war, by the id that links and older saves use. */
const PAGES: Record<CampaignTab, string> = {
  round: 'This round', map: 'Map', warlord: 'Our side', chronicle: 'News and log', duels: 'Duels and Journal', night: 'Game night', stats: 'War Room', setup: 'Setup',
};
/** The tabs along the top. One that holds several pages shows them in a second, smaller row. */
interface Group { label: string; pages: CampaignTab[] }
const THE_WAR: Group = { label: 'The war', pages: ['chronicle', 'duels', 'night', 'stats'] };
const GROUPS: Group[] = [{ label: 'Map', pages: ['map'] }, { label: 'Our side', pages: ['warlord'] }, THE_WAR];
/** The GM's page adds the round's controls in front and the rarely touched settings at the end. */
const GM_GROUPS: Group[] = [
  { label: 'This round', pages: ['round'] }, { label: 'Map', pages: ['map'] }, { label: 'Warlords', pages: ['warlord'] }, THE_WAR, { label: 'Setup', pages: ['setup'] },
];
const TABS = GROUPS.flatMap((g) => g.pages);
const GM_TABS = GM_GROUPS.flatMap((g) => g.pages);
/** A tab id from a link or an older save: the Log tab is part of the Chronicle's now. */
const tabOf = (t: string | null | undefined, tabs: CampaignTab[]): CampaignTab | undefined =>
  t === 'log' ? 'chronicle' : tabs.find((x) => x === t);
const TAB_KEY = 'opr-campaign-tab';
const GM_TAB_KEY = 'opr-campaign-gm-tab';

/** The campaign page's open tab, remembered per device. */
function useCampaignTab(gm: boolean): [CampaignTab, (t: CampaignTab) => void] {
  const key = gm ? GM_TAB_KEY : TAB_KEY;
  const [tab, setTab] = useState<CampaignTab>(() => {
    const first = gm ? 'round' : 'map';
    try {
      return tabOf(localStorage.getItem(key), gm ? GM_TABS : TABS) ?? first;
    } catch {
      return first;
    }
  });
  return [tab, (t) => {
    setTab(t);
    // A link's tab (#/campaign/:tab) would come back on a reload; the page's own tab wins from here.
    if (/^#\/campaign\/(?!gm)/.test(location.hash)) history.replaceState(null, '', href.campaign());
    try {
      localStorage.setItem(key, t);
    } catch {
      // Blocked storage: the tab still opens, it just isn't remembered.
    }
  }];
}

function CampaignTabs({ groups, tab, setTab }: { groups: Group[]; tab: CampaignTab; setTab: (t: CampaignTab) => void }) {
  const open = groups.find((g) => g.pages.includes(tab));
  return (
    <>
      <div className="tabs" role="tablist" aria-label="War">
        {groups.map((g) => (
          <button key={g.label} role="tab" aria-selected={g === open} className={g === open ? 'on' : ''} onClick={() => g !== open && setTab(g.pages[0])}>{g.label}</button>
        ))}
      </div>
      {open && open.pages.length > 1 && (
        <div className="seg war-pages" role="group" aria-label={open.label}>
          {open.pages.map((p) => <button key={p} aria-pressed={p === tab} className={p === tab ? 'on' : ''} onClick={() => setTab(p)}>{PAGES[p]}</button>)}
        </div>
      )}
    </>
  );
}

/** Panels under the first thing on a page: they wait until that is on screen, so a slow phone shows it sooner. */
function Later({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let t = 0;
    const frame = requestAnimationFrame(() => { t = window.setTimeout(() => setOn(true)); });
    return () => { cancelAnimationFrame(frame); clearTimeout(t); };
  }, []);
  return on ? <>{children}</> : null;
}

/** Orders that were used although nobody locked them in: your own faction's, or everyone's for the GM. */
function LateOrders({ c, viewer, round }: { c: Campaign; viewer?: string; round?: number }) {
  const notes = viewer === '-' ? [] : lateOrdersFor(c, viewer).filter((n) => round === undefined || n.round === round);
  if (!notes.length) return null;
  return (
    <div className="late-orders small">
      <b>Picks nobody locked in</b>
      {notes.slice(0, 12).map((n, i) => <div key={i} className="muted">{round === undefined && `R${n.round} · `}{n.text}</div>)}
    </div>
  );
}

/** The turn reports: what happened each round, the lines the viewer may read (all of them, with no viewer). */
function ReportPanel({ c, viewer, pick, setPick }: { c: Campaign; viewer?: string; pick: number | undefined; setPick: (round: number | undefined) => void }) {
  const reports = c.reports ?? [];
  const report = reports.find((r) => r.round === pick) ?? reports[reports.length - 1];
  if (!report) return null;
  const lines = viewer === '-' ? [] : reportFor(report, viewer);
  const sectorName = (id?: string) => (id ? c.sectors.find((s) => s.id === id)?.name : undefined);
  return (
    <Panel id="campaign.report" domId="turn-report" title={`Turn report: round ${report.round}`} extra={reports.length > 1 && (
      <select value={report.round} onChange={(e) => {
        const n = Number(e.target.value);
        setPick(n === reports[reports.length - 1].round ? undefined : n);
      }} aria-label="Round">
        {[...reports].reverse().map((r) => <option key={r.round} value={r.round}>Round {r.round}</option>)}
      </select>
    )}>
      <div className="muted small">Dispatches from the front, {report.date}{viewer ? ': what your faction saw and did.' : '.'}</div>
      {lines.length === 0 ? <p className="muted small">No news reached you this round.</p> : (
        <ul className="report">
          {lines.map((l, i) => (
            <li key={i} data-tip={sectorName(l.sectorId)}>
              <span className="report-icon" aria-hidden><Glyph g={l.icon} /></span>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      )}
      <LateOrders c={c} viewer={viewer} round={report.round} />
    </Panel>
  );
}

type SetC = (fn: (c: Campaign) => void) => void;

function FactionsPanel({ c, setC }: { c: Campaign; setC: SetC }) {
  const { state } = useStore();
  const add = () =>
    setC((d) => {
      const id = uid();
      const name = `Faction ${d.factions.length + 1}`;
      d.factions.push({ id, name, player: '', color: COLORS[d.factions.length % COLORS.length] });
      d.sectors.push({ id: uid(), name: `${name} Home`, type: 'home', owner: id, notes: '' });
    });
  return (
    // Set up once, then rarely touched: folded with a one-line summary once there are factions.
    <Panel id="campaign.factions" title="Factions" extra={<button onClick={add}>+ Add faction</button>} collapsed={c.factions.length > 0}
      lead={c.factions.length > 0 && <p className="muted small" style={{ margin: 0 }}>{c.factions.length} faction{c.factions.length === 1 ? '' : 's'}: {c.factions.map((f) => f.name).join(', ')}. Open to rename, recolour, set players or remove one.</p>}>
      {c.factions.length === 0 ? <p className="muted small">No factions yet. Each one gets a home sector.</p> : (
        <div className="table-wrap">
          <table className="compact stack">
            <thead><tr><th /><th>Faction</th><th>Player</th><th data-tip="A handicap: the Echoes mark this many more of the faction's own sectors each round.">Notoriety</th><th>Sectors</th><th>Linked forces here</th><th /></tr></thead>
            <tbody>
              {c.factions.map((fa) => {
                const owned = ownedSectors(c, fa.id);
                const linked = state.forces.filter((f) => f.nexus?.factionId === fa.id);
                return (
                  <tr key={fa.id}>
                    <td className="s-end" data-label="Colour"><input type="color" value={fa.color} onChange={(e) => setC((d) => { const x = d.factions.find((y) => y.id === fa.id); if (x) x.color = e.target.value; })} /></td>
                    <td className="s-2" data-label="Faction"><TextField value={fa.name} onCommit={(v) => setC((d) => {
                      const x = d.factions.find((y) => y.id === fa.id);
                      if (!x || !v) return;
                      // A home still called by the old name follows the faction's new one.
                      for (const s of d.sectors) if (s.type === 'home' && s.owner === x.id && s.name === `${x.name} Home`) s.name = `${v} Home`;
                      x.name = v;
                    })} /></td>
                    <td className="s-full" data-label="Player"><TextField value={fa.player} placeholder="Player" onCommit={(v) => setC((d) => { const x = d.factions.find((y) => y.id === fa.id); if (x) x.player = v; })} /></td>
                    <td className="s-end" data-label="Notoriety" data-tip="A handicap: the Echoes mark this many more of the faction's own sectors each round (after the opening rounds).">
                      <Stepper value={fa.notoriety ?? 0} min={0} onChange={(n) => setC((d) => { const x = d.factions.find((y) => y.id === fa.id); if (x) x.notoriety = Math.min(n, NEXUS_ROUNDS.notorietyMax) || undefined; })} />
                    </td>
                    <td className="small s-full" data-label="Sectors">
                      {owned.map((s) => <span key={s.id} className={`tag${s.type === 'home' ? ' gold' : ''}`} data-tip={benefitOf(s)?.desc ?? SECTOR_TYPES[s.type].desc}>{s.name}</span>)}
                    </td>
                    <td className="small s-full" data-label="Linked forces here">{linked.map((f) => <a key={f.id} href={href.force(f.id)}>{f.name} </a>)}</td>
                    <td className="s-tail">
                      <button className="ghost icon danger" aria-label={`Remove ${fa.name}`} data-tip="Remove faction (asks first)" onClick={() => {
                        if (!confirmAction(`Remove ${fa.name}? Its sectors go unclaimed and its home is deleted. This can't be undone.`)) return;
                        setC((d) => {
                          d.factions = d.factions.filter((x) => x.id !== fa.id);
                          d.sectors = d.sectors.filter((s) => !(s.type === 'home' && s.owner === fa.id));
                          for (const s of d.sectors) if (s.owner === fa.id) s.owner = undefined;
                        });
                      }}><Icon name="l:x" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function SectorsPanel({ c, setC }: { c: Campaign; setC: SetC }) {
  const setS = (id: string, fn: (s: Sector) => void) => setC((d) => {
    const s = d.sectors.find((x) => x.id === id);
    if (s) fn(s);
  });
  const add = () => setC((d) => void d.sectors.push({ id: uid(), name: `Sector ${d.sectors.length + 1}`, type: 'planet', notes: '' }));
  return (
    // Most sector edits happen on the map (pick a sector, then Edit): this full list is for the rest, folded by default.
    <Panel id="campaign.sectors" title="Sectors" extra={<button onClick={add}>+ Add sector</button>} collapsed={c.sectors.length > 0}
      lead={c.sectors.length > 0 && <p className="muted small" style={{ margin: 0 }}>
        {c.sectors.length} sector{c.sectors.length === 1 ? '' : 's'}{c.map ? ` (${c.sectors.filter((s) => s.q == null).length} off the map)` : ''}. Edit one from the map by picking it; open this for the full list.
      </p>}>
      {c.sectors.length === 0 ? <p className="muted small">No sectors yet. Generate a map above, paint sectors on it, or add them here.</p> : (
        <div className="table-wrap">
          <table className="compact stack">
            <thead><tr><th>Name</th><th>Type</th><th>Benefit</th><th>Controlled by</th><th>Flags</th><th>Lore</th><th /></tr></thead>
            <tbody>
              {c.sectors.map((s) => {
                const benefits = BENEFITS.filter((b) => b.type === s.type);
                return (
                  <tr key={s.id}>
                    <td className="s-2" data-label="Name">
                      <TextField value={s.name} onCommit={(v) => setS(s.id, (d) => void (d.name = v))} />
                      {c.map && s.q == null && <span className="muted small" data-tip="Place it from the map"> · off map</span>}
                    </td>
                    <td data-label="Type">
                      <select value={s.type} data-tip={SECTOR_TYPES[s.type].desc} onChange={(e) => setS(s.id, (d) => {
                        d.type = e.target.value as SectorType;
                        if (!BENEFITS.some((b) => b.type === d.type && b.id === d.benefit)) d.benefit = undefined;
                        if (d.type === 'voidspawn') d.owner = ECHOES.id;
                      })}>
                        {SECTOR_TYPE_KEYS.map((t) => <option key={t} value={t}>{SECTOR_TYPES[t].label}</option>)}
                      </select>
                    </td>
                    <td className="s-2" data-label="Benefit">
                      {benefits.length > 0 ? (
                        <select value={s.benefit ?? ''} data-tip={benefitOf(s)?.desc} onChange={(e) => setS(s.id, (d) => void (d.benefit = e.target.value || undefined))}>
                          <option value="">Choose one</option>
                          {benefits.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                      ) : <span className="muted small">{SECTOR_TYPES[s.type].desc}</span>}
                    </td>
                    <td className="s-2" data-label="Controlled by">
                      <span className="row" style={{ flexWrap: 'nowrap' }}>
                        <span style={{ flex: 'none', width: 10, height: 10, borderRadius: 2, background: factionColor(c, s.owner) ?? 'transparent', border: '1px solid currentColor' }} />
                        <select value={s.owner ?? ''} disabled={s.type === 'voidspawn'} onChange={(e) => setS(s.id, (d) => void (d.owner = e.target.value || undefined))}>
                          <option value="">Unclaimed</option>
                          {sidesOf(c).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </select>
                      </span>
                    </td>
                    <td className="small" data-label="Flags">
                      <label className="row" data-tip="Reinforce Sector: +200 supply when defending"><input type="checkbox" checked={!!s.reinforced} onChange={(e) => setS(s.id, (d) => void (d.reinforced = e.target.checked || undefined))} /> Reinforced</label>
                      {s.type === 'void' && <label className="row" data-tip="One-off reward already taken"><input type="checkbox" checked={!!s.rewardClaimed} onChange={(e) => setS(s.id, (d) => void (d.rewardClaimed = e.target.checked || undefined))} /> Claimed</label>}
                    </td>
                    <td className="s-full" data-label="Lore"><TextField value={s.notes} placeholder="Lore, terrain…" onCommit={(v) => setS(s.id, (d) => void (d.notes = v))} /></td>
                    <td className="s-end"><button className="ghost icon danger" aria-label={`Delete ${s.name}`} data-tip="Delete sector (asks first)" onClick={() => {
                      if (!confirmAction(`Delete ${s.name}? Its log entries will show "Deleted sector". This can't be undone.`)) return;
                      setC((d) => void (d.sectors = d.sectors.filter((x) => x.id !== s.id)));
                    }}><Icon name="l:x" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function RecordPanel({ c, setC, preset }: { c: Campaign; setC: SetC; preset: { sectorId: string; n: number } }) {
  const blank = () => ({ date: localDate(), sectorId: '', attacker: '', defender: 'ai', winner: '', notes: '' });
  const [ev, setEv] = useState(blank);
  useEffect(() => {
    if (preset.n) setEv((e) => ({ ...e, sectorId: preset.sectorId, defender: c.sectors.find((s) => s.id === preset.sectorId)?.owner ?? 'ai', winner: '' }));
  }, [preset.n]);
  const sector = c.sectors.find((s) => s.id === ev.sectorId);
  const sides = sidesOf(c);
  const set = (p: Partial<typeof ev>) => setEv({ ...ev, ...p });
  const ready = sector && ev.attacker && ev.defender !== ev.attacker;

  const effect = sectorEffect(c, ev);

  return (
    <Panel id="campaign.record" domId="record-game" title="Record a sector game" fold={false}>
      <div className="fields">
        <label className="field">Date<input type="date" value={ev.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <label className="field">
          Sector
          <select value={ev.sectorId} onChange={(e) => {
            const s = c.sectors.find((x) => x.id === e.target.value);
            set({ sectorId: e.target.value, defender: s?.owner ?? 'ai', winner: '' });
          }}>
            <option value="">Choose one</option>
            {c.sectors.map((s) => <option key={s.id} value={s.id}>{s.name} ({factionName(c, s.owner)})</option>)}
          </select>
        </label>
        <label className="field">
          Attacker
          <select value={ev.attacker} onChange={(e) => set({ attacker: e.target.value, winner: '' })}>
            <option value="">Choose one</option>
            {c.factions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label className="field">
          Defender
          <select value={ev.defender} onChange={(e) => set({ defender: e.target.value, winner: '' })}>
            {sides.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="field span-all">
          Winner
          <select value={ev.winner} onChange={(e) => set({ winner: e.target.value })} disabled={!ready}>
            <option value="">Draw / no change</option>
            {ready && [ev.attacker, ev.defender].map((id) => <option key={id} value={id}>{factionName(c, id)}</option>)}
          </select>
        </label>
        <label className="field span-all">Notes<input value={ev.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
      {effect && <p className="small">{effect}</p>}
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <span className="spacer" />
        <button className="primary" disabled={!ready} onClick={() => {
          // recordSectorGame writes what was looted onto the entry itself, so keep hold of it to name it.
          const game: CampaignEvent = { id: uid(), ...ev };
          setC((d) => recordSectorGame(d, game));
          const { loot } = game;
          toast(loot ? `Game recorded. ${factionName(c, loot.factionId)} looted ${loot.name}${loot.amount ? ` (+${loot.amount}${loot.id === 'research' ? ' Research' : ' Materials'})` : ''}.` : 'Game recorded.');
          setEv(blank());
        }}>Record</button>
      </div>
    </Panel>
  );
}

/** The games played. A player's log (viewer) only has the games their faction fought, or that it could see; '-' sees none. */
function LogPanel({ c, setC, viewer }: { c: Campaign; setC: SetC; viewer?: string }) {
  const sectorName = (id: string) => c.sectors.find((s) => s.id === id)?.name ?? 'Deleted sector';
  const log = useMemo(() => logFor(c, viewer), [c, viewer]);
  const { state } = useStore();
  const cloud = useCloud();
  // Battle reports this person can still take back, as on the force's page: a force's latest only, their own (or one
  // they are fixing as GM).
  const undoable = state.forces.flatMap((f: Force) => {
    const rec = f.battleLog?.[f.battleLog.length - 1];
    if (!rec?.undo || (isTheirs(f, cloud.email) && !gmFixing(f.id)) || undoBlocked(f, state.campaign, state.settings, rec.id)) return [];
    return [{ f, rec }];
  });
  const reportsOf = (e: CampaignEvent) => undoable.filter(({ rec }) => (e.skirmish ? rec.undo!.skirmishId === e.id : !!e.battleId && rec.battleId === e.battleId));
  return (
    <Panel id="campaign.log" title="Campaign log" extra={<span className="muted small">{log.length} game{log.length === 1 ? '' : 's'}</span>}>
      <LateOrders c={c} viewer={viewer} />
      {!viewer && <UndoRoundRow c={c} />}
      {log.length === 0 ? <p className="muted small">No games {viewer ? 'you know of ' : ''}yet.</p> : [...log].reverse().map((e) => (
        <div key={e.id} id={`log-${e.id}`} className="list-item small">
          <span className="muted" data-tip={`Round ${e.round ?? 1}`}>R{e.round ?? 1} · {e.date}</span>
          <span className="grow">
            {e.skirmish ? <><Icon name="g:crossed-swords" /> Skirmish: <b>{factionName(c, e.winner)} wins</b>{e.defender === ECHOES.id ? <> a patrol against the {ECHOES.name}</> : ''}</>
              : e.crisis ? <><Icon name="g:crowned-skull" /> Nexus Crisis at <b>{sectorName(e.sectorId)}</b>: {e.winner === ECHOES.id ? <b>the Echo Lord prevails</b> : <b>the factions defeat the Echo Lord</b>}</>
              : e.marauder ? <><Icon name="g:hood" /> <b>{sectorName(e.sectorId)}</b>: {factionName(c, e.attacker)} vs <b>{e.marauder.name}</b> ({e.marauder.strength} Supply): {e.winner === e.attacker ? <b>the band is broken</b> : <b>the Marauders hold</b>}</>
              : e.spread ? <><Icon name="g:biohazard" /> <b>{factionName(c, e.winner)}</b> spread to <b>{sectorName(e.sectorId)}</b>{e.defender && <> from {factionName(c, e.defender)}</>}</> : <>
              <b>{sectorName(e.sectorId)}</b>: {factionName(c, e.attacker)} vs {factionName(c, e.defender)}:{' '}
              {e.winner ? <b>{factionName(c, e.winner)} wins</b> : 'draw'}
            </>}
            {e.loot && <span data-tip={`Guardian loot (rolled ${e.loot.roll})`}> · <Icon name="g:open-treasure-chest" /> {factionName(c, e.loot.factionId)} looted {e.loot.name}{e.loot.amount ? ` (+${e.loot.amount}${e.loot.id === 'research' ? ' Research' : ' Materials'})` : ''}</span>}
            {e.notes && <span className="muted"> · {e.notes}</span>}
            {e.stories?.map((x) => <div key={x} className="muted small"><Icon name="g:quill-ink" /> {x}</div>)}
            {reportsOf(e).map(({ f, rec }) => (
              <div key={f.id} className="log-undo"><span className="muted">{f.name}'s battle report:</span> <UndoReport force={f} recordId={rec.id} /></div>
            ))}
          </span>
          {!viewer && <button className="ghost icon" aria-label="Delete log entry"
            data-tip={e.undo ? 'Delete and restore the sector, unless a later game changed it' : 'Delete the entry'}
            onClick={() => confirmAction(`Delete this ${e.crisis ? 'Nexus Crisis battle' : e.skirmish ? 'skirmish' : `${sectorName(e.sectorId)} ${e.spread ? 'spread' : 'game'}`} from the log?${e.undo ? ` The sector goes back to how the ${e.spread ? 'spread' : 'game'} found it.` : ''}`) && setC((d) => removeSectorGame(d, e.id))}><Icon name="l:x" /></button>}
        </div>
      ))}
    </Panel>
  );
}

/** The player's map, taking your sealed orders, and the orders panel that follows them. */
function PlayerMap({ c, setC, viewAs, focus }: { c: Campaign; setC: (fn: (c: Campaign) => void) => void; viewAs: string; focus?: Focus }) {
  const orders = useMyOrders(c);
  return (
    <>
      <YourBattles c={c} />
      <Suspense fallback={<Loading />}><HexMapPanel c={c} setC={setC} gm={false} fog={viewAs} focus={focus} orders={orders} /></Suspense>
    </>
  );
}
