import type { Campaign, Force } from '../model/types';
import { href } from '../route';
import { BUILDINGS, GREAT_WORKS } from './nexusData';
import { bankCap, buildBlock, freeSlots, isStation, produces } from './production';
import { beginBlock, stageBlock } from './greatWorkDeeds';
import { worksOf } from './greatWorks';
import { freeUnits } from './tasks';
import { researchBlock } from './tech';
import type { RoundTodo } from './roundStatus';

// The campaign page's one next step: everything waiting on a player (roundTodos, their sealed orders and roundIdeas),
// in the order it's best done, each with the word its button carries.

/** The kinds of line (a todo's key up to its colon), first things first, with their button. */
const STEPS: [kind: string, go: string][] = [
  ['meeting', 'Fight or pass'],
  ['orders', 'Give orders'],
  ['attack', 'Go to the battle'],
  ['breaks', 'Break a mark'],
  ['mark', 'See the sector'],
  ['band', 'Answer them'],
  ['crisis', 'See the Crisis'],
  ['assets', 'Spend it'],
  ['income', 'Claim it'],
  ['offers', 'Meet them'],
  ['duel', 'Open Duels'],
  ['warlord', 'Name a Warlord'],
  ['journal', 'Open the Journal'],
  ['night', 'Answer'],
  ['build', 'Build there'],
  ['research', 'Choose one'],
  ['work', 'See Great Works'],
  ['full', 'Spend it there'],
  ['send', 'Send them out'],
];
const kindOf = (t: RoundTodo) => t.key.split(':')[0];
const rank = (t: RoundTodo) => { const i = STEPS.findIndex(([k]) => k === kindOf(t)); return i < 0 ? STEPS.length : i; };

/** The word on a line's button. */
export const stepWord = (t: RoundTodo) => STEPS.find(([k]) => k === kindOf(t))?.[1] ?? 'Open';

/** The list in the order it's best done: the first is the next step. */
export const inStepOrder = (items: RoundTodo[]) => [...items].sort((a, b) => rank(a) - rank(b));

/**
 * What faction `me` could put to use now, though nothing is lost by waiting: a building it can pay for, Research, a full
 * bank, units with nothing to do. `own`: the forces this player runs, as they pay and send units.
 */
export function roundIdeas(c: Campaign, own: Force[], me: string): RoundTodo[] {
  const f = c.factions.find((x) => x.id === me);
  if (!f || !own.length) return [];
  const out: RoundTodo[] = [];
  const held = c.sectors.filter((s) => s.owner === me);
  const richest = [...own].sort((a, b) => b.umbraShards - a.umbraShards)[0];
  const room = held.filter((s) => (produces(s) || isStation(s)) && !s.construction && freeSlots(s, c) > 0);
  const sites = room.filter((s) => BUILDINGS.some((b) => !buildBlock(s, b.id, richest, c)))
    .sort((a, b) => (b.bank ?? 0) - (a.bank ?? 0));
  if (sites.length) {
    const s = sites[0];
    out.push({ key: `build:${s.id}`, icon: '⚒', href: href.campaign('map', s.id),
      text: `You can pay for a building at ${s.name}${sites.length > 1 ? `, and at ${sites.length - 1} more of your sectors` : ''}.` });
  }
  if (BUILDINGS.some((b) => !researchBlock(f, b.id)))
    out.push({ key: 'research', icon: '🔬', href: href.campaign('warlord', 'research'), text: `You have ${f.research} Research: enough to learn a new building.` });
  const raising = worksOf(c, me).find((w) => !stageBlock(c, me, w.def.id, richest));
  if (raising)
    out.push({ key: `work:${raising.def.id}`, icon: raising.def.icon, href: href.campaign('map', raising.site!.id), text: `You can pay the next stage of your ${raising.def.name}, at ${raising.site!.name}.` });
  else if (GREAT_WORKS.some((d) => !beginBlock(c, me, d.id, richest)))
    out.push({ key: 'work', icon: '⚒', href: href.campaign('map', 'faction'), text: 'Your faction can afford to begin a Great Work.' });
  const full = held.find((s) => produces(s) && (s.bank ?? 0) >= bankCap(s, c));
  if (full && full.id !== sites[0]?.id)
    out.push({ key: `full:${full.id}`, icon: '⛁', href: href.campaign('map', full.id), text: `${full.name}'s bank is full: what it makes next is lost.` });
  const ready = own.map((x) => ({ x, n: freeUnits(x, c).length })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n)[0];
  if (ready)
    out.push({ key: 'send', icon: '👁', href: href.force(ready.x.id),
      text: `${ready.n} unit${ready.n === 1 ? '' : 's'} of ${ready.x.name} ha${ready.n === 1 ? 's' : 've'} nothing to do: scout, guard, build or train this round.` });
  return out;
}
