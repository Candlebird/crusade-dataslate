import type { Campaign, CrossroadsJournal } from '../model/types';
import { currentRound } from './nexus';

// How far a faction's Crossroads Journal is, apart from the journals' own tables (journal.ts): the first screen asks.

export type JournalStatus = 'play' | 'offer' | 'done';

export const journalStatus = (j: CrossroadsJournal): JournalStatus => (j.picked != null ? 'done' : j.options ? 'offer' : 'play');

/** The faction's journal for a round (this one by default), or one from an earlier round it hasn't finished yet. */
export const journalOf = (c: Campaign, factionId: string, round = currentRound(c)) => {
  const own = (c.journals ?? []).filter((j) => j.factionId === factionId);
  return own.find((j) => j.round === round) ?? own.filter((j) => j.round < round && j.picked == null).pop();
};

/** Why a journal can't be dealt to the faction now, if it can't. */
export function journalBlock(c: Campaign, factionId: string): string | undefined {
  const f = c.factions.find((x) => x.id === factionId);
  if (!f) return 'Unknown faction';
  if (!f.warlord) return 'It has no Warlord';
  const j = journalOf(c, factionId);
  if (j) return j.round === currentRound(c) ? 'Its Warlord already has a journal this round' : 'Its Warlord has a journal to finish first';
  return undefined;
}
