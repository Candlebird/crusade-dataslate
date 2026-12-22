import type { Campaign, Force } from '../model/types';
import { href } from '../route';
import { gameLine, logFor } from './chronicle';
import { featInfo } from './feats';
import { comingTonight } from './gameNight';
import { journalStatus } from './journalStatus';
import { activeCrisis, crisisUntil, currentRound, eventById, factionName } from './nexus';
import { reportFor } from './report';
import { fieldCap } from './fieldCap';
import { FIELD_CAP, RAID, RATING_BANDS, UNDERDOG_XP } from './nexusData';

// Since You Last Looked (the home page): what changed in the war and on your forces. Each item has a key that stays
// the same while it's news, so the page can remember which ones you've seen.

export interface DigestItem {
  key: string;
  icon: string;
  text: string;
  href: string;
}

/** Your faction's news (`me`: its id, none if you aren't in the campaign) and your forces' feats, newest first. */
export function digest(c: Campaign | undefined, myForces: Force[], me?: string): DigestItem[] {
  const out: DigestItem[] = [];
  for (const f of myForces)
    for (const id of Object.keys(f.feats ?? {}))
      out.push({ key: `feat:${f.id}:${id}`, icon: '★', text: `${f.name} earned the feat ${featInfo(id)?.name ?? id}.`, href: href.force(f.id) });
  if (!c || !me) return out;

  const round = currentRound(c);
  if (c.event?.round === round) {
    const e = eventById(c.event.id);
    out.push({ key: `event:${c.event.id}:${round}`, icon: '✺', text: `Galactic event this round: ${e?.name ?? c.event.id}.`, href: href.campaign() });
  }
  const crisis = activeCrisis(c);
  if (crisis && !crisis.result)
    out.push({ key: `crisis:${crisis.round}:${round}`, icon: '☄', text: `Nexus Crisis: all factions against an Echo Lord, until the end of round ${crisisUntil(crisis)}.`, href: href.campaign('map', crisis.sectorId) });

  // The field cap: a note once, when it comes in, and the faction bank whenever it holds Supply.
  const home = myForces.find((f) => f.nexus?.factionId === me);
  const toFaction = href.campaign('map', 'faction');
  // What's new with the field cap, one item each, so a player can tick them off.
  const rules = href.rules('nexus');
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  out.push(
    { key: 'fieldcap:intro', icon: '⚖', href: home ? href.force(home.id) : toFaction,
      text: `New: the Supply limit. One detachment holds at most ${fieldCap(c)} Supply this round, growing ${FIELD_CAP.perRound} a round up to ${FIELD_CAP.max}. Your force page shows your Supply limit. A detachment already over it keeps what it has but grows no more until the limit catches up.` },
    { key: 'fieldcap:bank', icon: '🏦', href: toFaction,
      text: `New: the faction bank. Supply earned past the limit goes there, not lost. Anyone in the faction can give it to a detachment with room, or found a new detachment with ${FIELD_CAP.foundMin}+ (your faction's panel on the War page).` },
    { key: 'fieldcap:send', icon: '⇄', href: toFaction,
      text: `New: send a unit between your detachments: free in the same sector, else ${FIELD_CAP.transferUs} Umbra Shards. It arrives Battle-Worn.` },
    { key: 'fieldcap:ratings', icon: '◎', href: rules,
      text: `Changed: sector garrisons now follow the Supply limit, not your faction's total Supply, so growing no longer makes every fight harder. Near home ${RATING_BANDS.near}× the limit, far out ${RATING_BANDS.far}×, set pieces ${RATING_BANDS.setPiece}×. Attack a garrison bigger than you and win: +1 XP a unit per ${pct(UNDERDOG_XP.gap)} it was bigger (up to +${UNDERDOG_XP.max}).` },
    { key: 'fieldcap:raid', icon: '⚔', href: rules,
      text: `New: raids. Facing a garrison over ${RAID.prompt}× your Supply, you can raid instead: it meets you at your own size. Win for Umbra Shards, a look around, and a cut of up to ${pct(RAID.cut)} to the garrison that stacks round to round (it grows back ${pct(RAID.regrow)} a round left alone).` },
    { key: 'fieldcap:muster', icon: '⚑', href: rules,
      text: `New: musters. Your faction's detachments that attack the same sector fight as one army (tick "Fight apart" to opt out), and all move in on a win. Big musters get a bigger zone board. Lean detachments (${FIELD_CAP.lean} pts or less fielded) move ${FIELD_CAP.leanMove} more hex${FIELD_CAP.leanMove === 1 ? '' : 'es'}.` },
  );
  const bank = c.factions.find((x) => x.id === me)?.bank ?? 0;
  if (bank > 0) out.push({ key: `bank:${round}:${bank}`, icon: '🏦', href: toFaction,
    text: `Your faction bank holds ${bank} Supply: give it to a detachment with room, or found a new one.` });
  if (bank < 0) out.push({ key: `bank:${round}:${bank}`, icon: '🏦', href: toFaction,
    text: `Your faction bank owes ${-bank} Supply: it was spent twice at once. Supply earned past the Supply limit pays it back.` });

  // Every kept report, newest first; freshItems leaves out the ones from before your last visit.
  for (const report of [...(c.reports ?? [])].reverse()) {
    const mine = reportFor(report, me);
    const news = mine.length ? `: ${mine.length} dispatch${mine.length === 1 ? '' : 'es'} for your faction` : ': no news reached your faction';
    out.push({ key: `report:${report.round}`, icon: '📰', text: `Round ${report.round}'s turn report is in${news}.`, href: href.campaign('map', `report-${report.round}`) });
    for (const l of mine) {
      const s = c.sectors.find((x) => x.id === l.sectorId);
      if (l.icon === '🏴' && s?.owner === me) out.push({ key: `raid:${report.round}:${s.id}`, icon: '🏴', text: l.text, href: href.campaign('map', s.id) });
    }
  }

  if (c.gameNight?.round === round && !comingTonight(c).includes(me))
    out.push({ key: `night:${round}`, icon: '🎲', text: 'Game night is being planned. Say if you are coming.', href: href.campaign('night') });

  for (const j of c.journals ?? []) {
    if (j.factionId !== me) continue;
    const status = journalStatus(j);
    if (status !== 'done') out.push({ key: `journal:${j.id}:${status}`, icon: '📜', href: href.campaign('duels'),
      text: status === 'offer' ? `${j.warlord}'s Crossroads Journal: pick an ending.` : `${j.warlord} has a new Crossroads Journal to play.` });
  }
  for (const d of c.duels ?? []) {
    if (d.status !== 'open' || d.challenged.factionId !== me || d.challenged.agreed) continue;
    out.push({ key: `duel:${d.id}`, icon: '⚔', text: `${factionName(c, d.challenger.factionId)} challenged you to a Nexus Duel.`, href: href.campaign('duels') });
  }

  for (const e of [...logFor(c, me)].reverse().slice(0, 20)) {
    const { icon, text } = gameLine(c, e);
    out.push({ key: `log:${e.id}`, icon, text: `Round ${e.round ?? 1}: ${text}`, href: href.campaign('log', e.id) });
  }
  return out;
}

const SEEN_KEY = 'opr-digest-seen';

const reportRound = (key: string) => Number(/^(?:report|raid):(\d+)/.exec(key)?.[1] ?? NaN);

/** What you haven't seen. A round's report older than the newest you've marked seen isn't news again. */
export function freshItems(items: DigestItem[], seen: ReadonlySet<string>): DigestItem[] {
  const last = Math.max(0, ...[...seen].filter((k) => k.startsWith('report:')).map(reportRound));
  return items.filter((i) => !seen.has(i.key) && !(reportRound(i.key) <= last));
}

/** The keys you've seen, or null on a first visit (or with storage blocked). */
export function loadSeen(): Set<string> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

/** Remembers these keys as seen (only these: news that's gone needn't be remembered). */
export function saveSeen(keys: string[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(keys));
  } catch {
    // Blocked storage: the digest just shows everything again next time.
  }
}
