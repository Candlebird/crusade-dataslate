/** What to call the people in the campaign. Their email addresses are never shown to anyone else. */
import type { Force } from '../model/types';

export interface Names {
  /** The signed-in account. */
  me: string | null;
  myName: string | null;
  members: { email: string; name: string }[];
  /** Null until it is known which of them is the GM. */
  gm: string | null;
  forces: Pick<Force, 'owner' | 'player' | 'name'>[];
}

/** A name someone typed, unless it is (or holds) an address. */
const clean = (name: string | null | undefined) => (name && !name.includes('@') ? name.trim() : '');

/** The same at the start of a sentence. */
export const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

export function personName(email: string | null | undefined, n: Names): string {
  if (!email) return 'Nobody';
  if (email === n.me && clean(n.myName)) return clean(n.myName);
  const member = clean(n.members.find((m) => m.email === email)?.name);
  if (member) return member;
  if (email === n.gm) return 'the GM';
  const theirs = n.forces.filter((f) => f.owner === email);
  const player = theirs.map((f) => clean(f.player)).find(Boolean);
  if (player) return player;
  const force = theirs.map((f) => clean(f.name)).find(Boolean);
  return force ? `the player of ${force}` : 'another player';
}
