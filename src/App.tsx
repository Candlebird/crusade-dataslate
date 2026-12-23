import { Suspense, useEffect } from 'react';
import { href, useRoute, type Route } from './route';
import HomePage from './components/HomePage';
import ForceList from './components/ForceList';
import DiceRoller from './components/DiceRoller';
import { Loading, Toaster } from './components/ui';
import VersionLine from './components/VersionLine';
import AccountButton from './cloud/AccountButton';
import { JoinPanel } from './cloud/Players';
import SyncLine from './cloud/SyncLine';
import SaveBanner from './components/SaveBanner';
import { Icon, type IconName } from './components/Icon';
import { PageBoundary, lazyPage } from './components/lazyPage';
import { useCloud } from './cloud/CloudSync';

// The pages beyond Home and the list of forces load on first visit, so the first screen doesn't wait for them.
const ForceView = lazyPage(() => import('./components/ForceView'));
const UnitSheet = lazyPage(() => import('./components/UnitSheet'));
const BattleWizard = lazyPage(() => import('./components/BattleWizard'));
const BooksPage = lazyPage(() => import('./components/BooksPage'));
const CampaignPage = lazyPage(() => import('./components/CampaignPage'));
// Nexus Wars running itself (orders opening, locked-in moves, the weekly round end): loaded once signed in.
const NexusAuto = lazyPage(() => import('./components/NexusAuto'));
const ListPage = lazyPage(() => import('./components/ListPage'));
const LedgerPage = lazyPage(() => import('./components/Ledger'));
const PlayPage = lazyPage(() => import('./components/PlayPage'));
const MorePage = lazyPage(() => import('./components/MorePage'));
const SettingsPage = lazyPage(() => import('./components/SettingsPage'));
const BattleTracker = lazyPage(() => import('./components/BattleTracker'));
const SideSheet = lazyPage(() => import('./components/SideSheet'));
const MissionLibrary = lazyPage(() => import('./components/MissionLibrary'));
const GuidePage = lazyPage(() => import('./components/GuidePage'));
const RulesPage = lazyPage(() => import('./components/RulesPage'));
const ReviewPage = lazyPage(() => import('./components/review/ReviewPage'));
const PlaytestPage = lazyPage(() => import('./components/review/PlaytestPage'));

/** The five places: the same links in the top bar on a computer and along the bottom on a phone. Each lights up for its pages. */
const PLACES: { name: string; icon: IconName; href: string; pages: Route['page'][] }[] = [
  { name: 'Home', icon: 'l:house', href: href.home(), pages: ['home'] },
  { name: 'War', icon: 'g:ringed-planet', href: href.campaign(), pages: ['campaign'] },
  { name: 'Play', icon: 'g:crossed-swords', href: href.play(), pages: ['play', 'tracker', 'sideSheet', 'missions', 'playtest'] },
  { name: 'Forces', icon: 'g:spartan-helmet', href: href.forces(), pages: ['forces', 'force', 'unit', 'battle', 'list', 'ledger'] },
  { name: 'More', icon: 'l:menu', href: href.more(), pages: ['more', 'books', 'settings', 'rules', 'guide', 'review'] },
];

export default function App() {
  const route = useRoute();
  const cloud = useCloud();
  // The force pages are fetched once the first screen is up: they open at once, and without a connection too.
  useEffect(() => {
    const t = setTimeout(() => [ForceView, UnitSheet].forEach((p) => p.preload()), 1500);
    return () => clearTimeout(t);
  }, []);
  const signedIn = !!cloud.email && (cloud.status === 'synced' || cloud.status === 'syncing');
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href={href.home()}>
          <span className="brand-sigil"><Icon name="g:holy-symbol" /></span>
          <span className="brand-name">
            Crusade <em>Dataslate</em>
          </span>
        </a>
        <nav className="places" aria-label="Main">
          {PLACES.map((p) => {
            const here = p.pages.includes(route.page);
            return (
              <a key={p.name} className={here ? 'active' : undefined} aria-current={here ? 'page' : undefined} href={p.href}>
                <Icon name={p.icon} />{p.name}
              </a>
            );
          })}
        </nav>
        <div className="nav-tools">
          <DiceRoller />
          <AccountButton />
        </div>
      </header>
      <SaveBanner />
      <SyncLine />
      <main className="content">
        <JoinPanel />
        {signedIn && <PageBoundary><Suspense fallback={null}><NexusAuto /></Suspense></PageBoundary>}
        <PageBoundary key={route.page}>
        <Suspense fallback={<Loading />}>
          {route.page === 'home' && <HomePage />}
          {route.page === 'forces' && <ForceList />}
          {route.page === 'play' && <PlayPage key={`${route.forceId}/${route.mode}`} forceId={route.forceId} mode={route.mode} />}
          {route.page === 'more' && <MorePage />}
          {route.page === 'force' && <ForceView forceId={route.forceId} />}
          {route.page === 'unit' && <UnitSheet forceId={route.forceId} unitId={route.unitId} />}
          {route.page === 'battle' && <BattleWizard key={`${route.forceId}/${route.battleId}/${route.sideId}`} forceId={route.forceId} battleId={route.battleId} sideId={route.sideId} />}
          {route.page === 'list' && <ListPage forceId={route.forceId} listId={route.listId} />}
          {route.page === 'ledger' && <LedgerPage forceId={route.forceId} />}
          {route.page === 'tracker' && <BattleTracker key={`${route.sectorId}/${route.attacker}/${route.forceId}/${route.raid}/${route.crisis}/${route.night}/${route.past}`} crisis={route.crisis} night={route.night} past={route.past} sectorId={route.sectorId} attacker={route.attacker} forceId={route.forceId} raid={route.raid} />}
          {route.page === 'sideSheet' && <SideSheet sideId={route.sideId} />}
          {route.page === 'missions' && <MissionLibrary />}
          {route.page === 'campaign' && <CampaignPage key={route.gm ? 'gm' : 'war'} gm={!!route.gm} tab={route.tab} at={route.at} visit={route} />}
          {route.page === 'books' && <BooksPage />}
          {route.page === 'settings' && <SettingsPage />}
          {route.page === 'rules' && <RulesPage sub={route.sub} />}
          {route.page === 'guide' && <GuidePage />}
          {route.page === 'playtest' && <PlaytestPage forceId={route.forceId} />}
          {route.page === 'review' && <ReviewPage key={route.tab} tab={route.tab ?? 'games'} forceId={route.forceId} />}
        </Suspense>
        </PageBoundary>
        {['home', 'more', 'settings'].includes(route.page) && <VersionLine />}
      </main>
      <Toaster />
    </div>
  );
}
