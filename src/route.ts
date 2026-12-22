import { useEffect, useState } from 'react';

/** Hash routes: #/ (Home) , #/forces , #/play[/:forceId[/:mode]] , #/more , #/force/:id , #/force/:id/unit/:uid , #/force/:id/battle[/:battleId/:sideId] , #/force/:id/list/:lid , #/force/:id/ledger , #/force/:id/games (old link, opens Play) , #/battle[/sector/:sectorId[/:attacker[/:forceId[+:forceId…][/raid]]]] , #/battle/crisis , #/battle/night , #/battle/past , #/battle/sheet/:sideId , #/missions , #/campaign[/gm] , #/campaign/:tab[/:at] , #/books , #/settings , #/rules[/nexus|traits|relics] , #/guide , #/review/games[/:forceId] , #/review/sandbox[/:forceId] , #/playtest[/:forceId] */
export type Route =
  /** What needs you now, the war at a glance and your forces. */
  | { page: 'home' }
  /** Everyone's forces, backups and imports. */
  | { page: 'forces' }
  /** Every game mode in one place, for one of your forces; with a mode, that game open. */
  | { page: 'play'; forceId?: string; mode?: PlayMode }
  /** Books, settings, rules and the guide. */
  | { page: 'more' }
  | { page: 'force'; forceId: string }
  | { page: 'unit'; forceId: string; unitId: string }
  | { page: 'battle'; forceId: string; battleId?: string; sideId?: string }
  | { page: 'list'; forceId: string; listId: string }
  | { page: 'ledger'; forceId: string }
  | { page: 'tracker'; sectorId?: string; attacker?: string; forceId?: string; raid?: boolean; crisis?: boolean; night?: boolean; past?: boolean }
  | { page: 'sideSheet'; sideId: string }
  | { page: 'missions' }
  | { page: 'campaign'; gm?: boolean; tab?: string; at?: string }
  | { page: 'books' }
  | { page: 'settings' }
  | { page: 'rules'; sub?: RulesSub }
  | { page: 'guide' }
  /** The GM's review of finished games, and the sandbox (play any force, nothing saved). */
  | { page: 'review'; tab?: 'games' | 'sandbox'; forceId?: string }
  /** Anyone's Playtest: play any force in the sandbox, to help check the balance (logged for the GM as a playtest). */
  | { page: 'playtest'; forceId?: string };

/** The Rules page's tabs besides the Crusade rules. */
export type RulesSub = 'traits' | 'relics' | 'nexus';
const RULES_SUBS: RulesSub[] = ['traits', 'relics', 'nexus'];

/** The game modes a Play link can open straight away. */
export const PLAY_MODES = ['training', 'sortie', 'warpath', 'patrol', 'expedition', 'skirmish', 'bastion', 'muster'] as const;
export type PlayMode = (typeof PLAY_MODES)[number];

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'force' && parts[1]) {
    if (parts[2] === 'unit' && parts[3]) return { page: 'unit', forceId: parts[1], unitId: parts[3] };
    if (parts[2] === 'list' && parts[3]) return { page: 'list', forceId: parts[1], listId: parts[3] };
    if (parts[2] === 'ledger') return { page: 'ledger', forceId: parts[1] };
    if (parts[2] === 'games') return { page: 'play', forceId: parts[1] };
    if (parts[2] === 'battle') return { page: 'battle', forceId: parts[1], battleId: parts[3], sideId: parts[4] };
    return { page: 'force', forceId: parts[1] };
  }
  if (parts[0] === 'forces') return { page: 'forces' };
  if (parts[0] === 'play') return { page: 'play', forceId: parts[1], mode: PLAY_MODES.find((x) => x === parts[2]) };
  if (parts[0] === 'more') return { page: 'more' };
  if (parts[0] === 'battle' && parts[1] === 'sheet' && parts[2]) return { page: 'sideSheet', sideId: parts[2] };
  if (parts[0] === 'battle' && parts[1] === 'crisis') return { page: 'tracker', crisis: true };
  if (parts[0] === 'battle' && parts[1] === 'night') return { page: 'tracker', night: true };
  if (parts[0] === 'battle' && parts[1] === 'past') return { page: 'tracker', past: true };
  if (parts[0] === 'battle') return parts[1] === 'sector' ? { page: 'tracker', sectorId: parts[2], attacker: parts[3], forceId: parts[4], ...(parts[5] === 'raid' ? { raid: true } : {}) } : { page: 'tracker' };
  if (parts[0] === 'missions') return { page: 'missions' };
  if (parts[0] === 'campaign') return parts[1] === 'gm' ? { page: 'campaign', gm: true } : { page: 'campaign', tab: parts[1], at: parts[2] };
  if (parts[0] === 'books') return { page: 'books' };
  if (parts[0] === 'settings') return { page: 'settings' };
  if (parts[0] === 'rules') return { page: 'rules', sub: RULES_SUBS.find((x) => x === parts[1]) };
  if (parts[0] === 'guide') return { page: 'guide' };
  if (parts[0] === 'playtest') return { page: 'playtest', forceId: parts[1] };
  if (parts[0] === 'review') return { page: 'review', tab: parts[1] === 'sandbox' ? 'sandbox' : 'games', forceId: parts[2] };
  return { page: 'home' };
}

export const href = {
  home: () => '#/',
  forces: () => '#/forces',
  /** The Play page, for a force and with a game open when given. */
  play: (forceId?: string, mode?: PlayMode) => `#/play${forceId ? `/${forceId}${mode ? `/${mode}` : ''}` : ''}`,
  more: () => '#/more',
  force: (id: string) => `#/force/${id}`,
  unit: (forceId: string, unitId: string) => `#/force/${forceId}/unit/${unitId}`,
  /** The record wizard; with a past battle and side, filled in from it to claim that side's rewards. */
  battle: (forceId: string, battleId?: string, sideId?: string) => `#/force/${forceId}/battle${battleId && sideId ? `/${battleId}/${sideId}` : ''}`,
  list: (forceId: string, listId: string) => `#/force/${forceId}/list/${listId}`,
  /** The force's whole Requisition ledger. */
  ledger: (forceId: string) => `#/force/${forceId}/ledger`,
  /** The battle tracker; with a sector, a new battle is set up to be fought over it (by this attacking faction and
   *  detachment, or a muster of several joined by '+'; as a raid when `raid`). */
  tracker: (sectorId?: string, attacker?: string, forceId?: string | string[], raid?: boolean) => {
    const ids = Array.isArray(forceId) ? forceId.join('+') : forceId;
    return sectorId ? `#/battle/sector/${sectorId}${attacker ? `/${attacker}${ids ? `/${ids}${raid ? '/raid' : ''}` : ''}` : ''}` : '#/battle';
  },
  /** The Battle page scrolled to its Past battles list. */
  pastBattles: () => '#/battle/past',
  /** The battle tracker, setting a new battle up as this round's Nexus Crisis. */
  crisis: () => '#/battle/crisis',
  /** The battle tracker, setting up the game night table picked last (components/nightTable.ts). */
  night: () => '#/battle/night',
  /** The printable army sheet of a generated side in the current battle. */
  sideSheet: (sideId: string) => `#/battle/sheet/${sideId}`,
  missions: () => '#/missions',
  /** The player's campaign page; with a tab open (and a game, on the log, or a sector, on the map, to show). */
  campaign: (tab?: string, at?: string) => (tab ? `#/campaign/${tab}${at ? `/${at}` : ''}` : '#/campaign'),
  /** The GM's side of the campaign: the whole map, the editors and the round controls. */
  campaignGm: () => '#/campaign/gm',
  books: () => '#/books',
  settings: () => '#/settings',
  /** The campaign rules; a sub-page for traits & weapon upgrades, relics, or Nexus Wars. */
  rules: (sub?: RulesSub) => (sub ? `#/rules/${sub}` : '#/rules'),
  guide: () => '#/guide',
  /** GM only: finished games (a force picked), or the sandbox (with a force loaded). */
  review: (tab: 'games' | 'sandbox' = 'games', forceId?: string) => `#/review/${tab}${forceId ? `/${forceId}` : ''}`,
  /** Anyone: play any force on a copy, to help check the balance (a force picked, or the list). */
  playtest: (forceId?: string) => `#/playtest${forceId ? `/${forceId}` : ''}`,
};

export function go(h: string) {
  window.location.hash = h;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
