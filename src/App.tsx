import { Suspense, useEffect, useRef, useState } from 'react';
import { href, useRoute } from './route';
import ForceList from './components/ForceList';
import ForceView from './components/ForceView';
import UnitSheet from './components/UnitSheet';
import DiceRoller from './components/DiceRoller';
import { Loading, Toaster } from './components/ui';
import AccountButton from './cloud/AccountButton';
import { JoinPanel } from './cloud/Players';
import { Icon } from './components/Icon';
import { PageBoundary, lazyPage } from './components/lazyPage';
import { useCloud } from './cloud/CloudSync';

// The pages beyond the forces load on first visit, so the first screen doesn't wait for the map, the tracker and the rules.
const BattleWizard = lazyPage(() => import('./components/BattleWizard'));
const BooksPage = lazyPage(() => import('./components/BooksPage'));
const CampaignPage = lazyPage(() => import('./components/CampaignPage'));
// Nexus Wars running itself (orders opening, locked-in moves, the weekly round end): loaded once signed in.
const NexusAuto = lazyPage(() => import('./components/NexusAuto'));
const ListPage = lazyPage(() => import('./components/ListPage'));
const LedgerPage = lazyPage(() => import('./components/Ledger'));
const GamesPage = lazyPage(() => import('./components/GamesPage'));
const SettingsPage = lazyPage(() => import('./components/SettingsPage'));
const BattleTracker = lazyPage(() => import('./components/BattleTracker'));
const SideSheet = lazyPage(() => import('./components/SideSheet'));
const MissionLibrary = lazyPage(() => import('./components/MissionLibrary'));
const GuidePage = lazyPage(() => import('./components/GuidePage'));
const RulesPage = lazyPage(() => import('./components/RulesPage'));
const ReviewPage = lazyPage(() => import('./components/review/ReviewPage'));
const PlaytestPage = lazyPage(() => import('./components/review/PlaytestPage'));

const FORCE_PAGES = ['forces', 'force', 'unit', 'battle', 'list', 'ledger', 'games'];
const BATTLE_PAGES = ['tracker', 'sideSheet', 'missions'];
// On a phone these three fold into one "More" menu so the top bar stays on one line of links.
const MORE = [
  { page: 'settings', label: 'Settings', href: () => href.settings() },
  { page: 'rules', label: 'Rules', href: () => href.rules() },
  { page: 'guide', label: 'Guide', href: () => href.guide() },
];

function MoreMenu({ page, gm }: { page: string; gm: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [page]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  // The GM's review link folds in here too on a phone: one more link on that row would overflow it.
  const items = gm ? [...MORE, { page: 'review', label: 'GM review', href: () => href.review() }] : MORE;
  const here = items.find((m) => m.page === page);
  return (
    <div className="nav-more" ref={ref}>
      <a href="#" className={here || open ? 'active' : ''} aria-expanded={open} onClick={(e) => { e.preventDefault(); setOpen(!open); }}>
        {here ? here.label : 'More'} ▾
      </a>
      {open && (
        <div className="nav-more-menu">
          {items.map((m) => (
            <a key={m.page} className={m.page === page ? 'active' : ''} href={m.href()} onClick={() => setOpen(false)}>
              {m.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const on = (pages: string[]) => pages.includes(route.page);
  const cloud = useCloud();
  const gm = cloud.isGm;
  const signedIn = !!cloud.email && (cloud.status === 'synced' || cloud.status === 'syncing');
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href={href.forces()}>
          <span className="brand-sigil"><Icon name="g:holy-symbol" /></span>
          <span className="brand-name">
            Crusade <em>Dataslate</em>
          </span>
        </a>
        <nav>
          <a className={on(FORCE_PAGES) ? 'active' : ''} href={href.forces()}>
            Forces
          </a>
          <a className={on(BATTLE_PAGES) ? 'active' : ''} href={href.tracker()}>
            Battle
          </a>
          <a className={on(['campaign']) ? 'active' : ''} href={href.campaign()}>
            Nexus Wars
          </a>
          <a className={on(['books']) ? 'active' : ''} href={href.books()}>
            <span className="nav-long">Army </span>Books
          </a>
          {MORE.map((m) => (
            <a key={m.page} className={`nav-wide ${on([m.page]) ? 'active' : ''}`} href={m.href()}>
              {m.label}
            </a>
          ))}
          {gm && <a className={`nav-wide ${on(['review']) ? 'active' : ''}`} href={href.review()} data-tip="GM: review players' games, or play any army in the sandbox">GM review</a>}
          <MoreMenu page={route.page} gm={gm} />
        </nav>
        <nav className="nav-tools">
          <DiceRoller />
          <AccountButton />
        </nav>
      </header>
      <main className="content">
        <JoinPanel />
        {signedIn && <PageBoundary><Suspense fallback={null}><NexusAuto /></Suspense></PageBoundary>}
        <PageBoundary key={route.page}>
        <Suspense fallback={<Loading />}>
          {route.page === 'forces' && <ForceList />}
          {route.page === 'force' && <ForceView forceId={route.forceId} />}
          {route.page === 'unit' && <UnitSheet forceId={route.forceId} unitId={route.unitId} />}
          {route.page === 'battle' && <BattleWizard key={`${route.forceId}/${route.battleId}/${route.sideId}`} forceId={route.forceId} battleId={route.battleId} sideId={route.sideId} />}
          {route.page === 'list' && <ListPage forceId={route.forceId} listId={route.listId} />}
          {route.page === 'ledger' && <LedgerPage forceId={route.forceId} />}
          {route.page === 'games' && <GamesPage forceId={route.forceId} />}
          {route.page === 'tracker' && <BattleTracker key={`${route.sectorId}/${route.attacker}/${route.forceId}/${route.raid}/${route.crisis}/${route.past}`} crisis={route.crisis} past={route.past} sectorId={route.sectorId} attacker={route.attacker} forceId={route.forceId} raid={route.raid} />}
          {route.page === 'sideSheet' && <SideSheet sideId={route.sideId} />}
          {route.page === 'missions' && <MissionLibrary />}
          {route.page === 'campaign' && <CampaignPage gm={!!route.gm} tab={route.tab} at={route.at} />}
          {route.page === 'books' && <BooksPage />}
          {route.page === 'settings' && <SettingsPage />}
          {route.page === 'rules' && <RulesPage sub={route.sub} />}
          {route.page === 'guide' && <GuidePage />}
          {route.page === 'playtest' && <PlaytestPage forceId={route.forceId} />}
          {route.page === 'review' && <ReviewPage key={route.tab} tab={route.tab ?? 'games'} forceId={route.forceId} />}
        </Suspense>
        </PageBoundary>
      </main>
      <Toaster />
      <footer className="footer">++ Data lives in this browser and syncs with the group while you're signed in. ++</footer>
    </div>
  );
}
