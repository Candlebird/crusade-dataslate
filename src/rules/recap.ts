import type { Campaign, Force } from '../model/types';
import { chronicle, type ChronicleEntry } from './chronicle';
import { digest, loadSeen, saveSeen } from './digest';
import { currentRound } from './nexus';

// The round recap: what changed on the campaign since you last looked, in a few lines, your own news first. It tells
// nothing the Chronicle wouldn't (the same fog-filtered entries), and shares what you've seen with Home's Last round
// (rules/digest.ts), so marking one read counts for the other.

export interface RecapLine {
  key: string;
  /** It happened to you: your fight, your sector, your band. */
  own: boolean;
  entry: ChronicleEntry;
}

/** The lines worth telling first, by what they are; anything else comes after. */
const FIRST: ChronicleEntry['icon'][] = ['☠', '⚔', '🛡', '⚖', '🏴', '☄', '⚠', '🏗', '★', '✺'];
/** Said every round whatever happens: last of all. */
const ROUTINE = new Set(['⚒', '🔬', '☆']);
const rank = (e: ChronicleEntry) => (ROUTINE.has(e.icon) ? 99 : FIRST.includes(e.icon) ? FIRST.indexOf(e.icon) : 50);

/** A line's key: a game's is the digest's own, so the two pages agree on what you've seen. */
const keyOf = (e: ChronicleEntry) => (e.eventId ? `log:${e.eventId}` : `news:${e.round}:${e.icon}:${e.text}`);

/** The newest round whose turn report you've marked read: everything in it and before is old. */
const readTo = (seen: ReadonlySet<string>) => Math.max(0, ...[...seen].map((k) => Number(/^report:(\d+)$/.exec(k)?.[1] ?? 0)));

/** What a faction hasn't seen yet, its own news first. On a first visit (`seen` null): the last round to end, and this one. */
export function recap(c: Campaign, me: string, seen: ReadonlySet<string> | null): RecapLine[] {
  const from = seen ? readTo(seen) : currentRound(c) - 2;
  const mine = (e: ChronicleEntry) =>
    e.kind === 'game' || e.kind === 'warlord' || e.kind === 'journal'
      ? e.factions.includes(me)
      // A report's line names everyone who saw it; it is yours when it was written for you, or it is your sector.
      : (e.factions.length === 1 && e.factions[0] === me) || (!!e.sectorId && c.sectors.find((s) => s.id === e.sectorId)?.owner === me);
  return chronicle(c, me)
    .filter((r) => r.round > from)
    .flatMap((r) => r.entries)
    .map((entry) => ({ key: keyOf(entry), own: mine(entry), entry }))
    .filter((l) => !seen?.has(l.key))
    // Yours first, what matters most first, the newest first (chronicle's rounds are newest first already, and sort keeps that).
    .sort((a, b) => Number(b.own) - Number(a.own) || Number(rank(a.entry) === 99) - Number(rank(b.entry) === 99) || b.entry.round - a.entry.round || rank(a.entry) - rank(b.entry));
}

/** Marks these lines read, here and on Home, with the last round's report. Returns what is now seen. */
export function markRecapSeen(c: Campaign, me: string, myForces: Force[], lines: RecapLine[]): Set<string> {
  // A first visit counts everything Home would show as seen, as Home itself does.
  const before = loadSeen() ?? digest(c, myForces, me).map((i) => i.key);
  const reports = (c.reports ?? []).map((r) => `report:${r.round}`);
  const now = new Set([...before, ...reports, ...lines.map((l) => l.key)]);
  saveSeen([...now]);
  return now;
}
