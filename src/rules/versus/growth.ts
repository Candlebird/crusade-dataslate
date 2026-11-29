import type { RelicTier } from '../data';
import { TRAINING } from '../downtimeData';
import type { SkGun, SkUnit } from '../skirmish/army';
import { mix, rng } from '../skirmish/math';

// How a list unit grows in the wave modes, the same for each of them, after the Training sim's ladder and cards:
// - Levels: a unit levels up to its cap (TRAINING.levels.caps: the dearer the unit, the more levels), each level dearer
//   than the last; a level of a unit with a low cap counts for more (Training's even ladders), so a cheap unit's few
//   levels add up to a dear one's many, and cheaply.
// - Copies: each more of a unit than the player already has out costs `copy` more of its price, so filling the field
//   with the best unit gets dear fast.
// - Cards: now and then (the mode says when) a player picks one of three cards. Each names one of the units they have
//   out and makes every copy of it better, at one of three strengths (Common, Rare, Legendary, by TRAINING.cards.odds).

export const GROWTH = {
  /** A level's price: `cost` of the unit's price, `growth` times more each level; what a level of a top-cap unit adds. */
  levels: { cost: 0.35, growth: 1.2, gain: 0.14 },
  /** Each copy of a unit past the first costs this much more of its price. */
  copy: 0.25,
  /** Cards on offer at once. */
  offer: 3,
};

const CAPS = TRAINING.levels.caps;
const TOP = Math.max(...CAPS.map((c) => c.cap));

/** The most levels a unit may have: Training's cap for its points. */
export const levelCap = (u: Pick<SkUnit, 'points'>) => (CAPS.find((c) => u.points <= c.upTo) ?? CAPS[CAPS.length - 1]).cap;
/** What a unit's levels multiply its toughness and blows by. */
export const levelPower = (u: Pick<SkUnit, 'points'>, lvl: number) => 1 + (GROWTH.levels.gain * lvl * TOP) / levelCap(u);
/** What level `lvl + 1` costs a unit of this price. */
export const levelCost = (price: number, lvl: number) => Math.round(price * GROWTH.levels.cost * GROWTH.levels.growth ** lvl);
/** What a copy costs with `have` of the unit already out (or planned). */
export const copyCost = (price: number, have: number) => Math.round(price * (1 + GROWTH.copy * have));

/** A card a player has taken: which card, at what strength, for which of their list's units. */
export interface Perk {
  id: string;
  u: number;
  n: number;
  tier: RelicTier;
}

interface Card {
  id: string;
  name: string;
  tiers: Partial<Record<RelicTier, number>>;
  text: (n: number) => string;
  fits: (u: SkUnit) => boolean;
  /** What it does to the unit's stat line, and to its toughness (a multiplier). */
  gun?: (g: SkGun, n: number) => SkGun;
  move?: (n: number) => number;
  hp?: (n: number) => number;
}

const shoots = (u: SkUnit) => u.guns.some((g) => !g.melee);
const strikes = (u: SkUnit) => u.guns.some((g) => g.melee);
const pct = (n: number) => `${Math.round(n * 100)}%`;

export const CARDS: Card[] = [
  {
    id: 'drill', name: 'Drilled', tiers: { Common: 0.15, Rare: 0.25, Legendary: 0.4 }, fits: () => true,
    text: (n) => `fires and strikes ${pct(n)} more often`, gun: (g, n) => ({ ...g, attacks: g.attacks * (1 + n) }),
  },
  {
    id: 'plate', name: 'Plated', tiers: { Common: 0.25, Rare: 0.4, Legendary: 0.6 }, fits: () => true,
    text: (n) => `has ${pct(n)} more wounds`, hp: (n) => 1 + n,
  },
  {
    id: 'barrels', name: 'Long barrels', tiers: { Common: 4, Rare: 6, Legendary: 9 }, fits: shoots,
    text: (n) => `shoots ${n}" further`, gun: (g, n) => (g.melee ? g : { ...g, range: g.range + n }),
  },
  {
    id: 'blades', name: 'Bladework', tiers: { Common: 0.3, Rare: 0.45, Legendary: 0.7 }, fits: strikes,
    text: (n) => `strikes ${pct(n)} harder in melee`, gun: (g, n) => (g.melee ? { ...g, attacks: g.attacks * (1 + n) } : g),
  },
  {
    id: 'ap', name: 'Armour-piercing', tiers: { Rare: 1, Legendary: 2 }, fits: () => true,
    text: (n) => `gets AP +${n} on every weapon`, gun: (g, n) => ({ ...g, ap: g.ap + n }),
  },
  {
    id: 'shrapnel', name: 'Shrapnel', tiers: { Common: 1, Rare: 2, Legendary: 3 }, fits: shoots,
    text: (n) => `shoots with Blast +${n}`, gun: (g, n) => (g.melee ? g : { ...g, blast: g.blast + n }),
  },
  {
    id: 'march', name: 'Forced march', tiers: { Common: 0.25, Rare: 0.4, Legendary: 0.6 }, fits: (u) => !u.immobile,
    text: (n) => `moves ${pct(n)} faster`, move: (n) => 1 + n,
  },
];

export const cardOf = (id: string) => CARDS.find((c) => c.id === id)!;
/** A card's words for a unit: "Rifles fire and strike 25% more often". */
export const perkText = (p: Perk, units: SkUnit[]) => `${units[p.u]?.name ?? 'A unit'} ${cardOf(p.id).text(p.n)}`;

/** A unit with its perks: its stat line, and what its toughness is multiplied by. */
export function perked(u: SkUnit, perks: Perk[], index: number): { u: SkUnit; hp: number } {
  let out = u;
  let hp = 1;
  for (const p of perks) {
    if (p.u !== index) continue;
    const c = cardOf(p.id);
    if (c.gun) out = { ...out, guns: out.guns.map((g) => c.gun!(g, p.n)) };
    if (c.move) out = { ...out, move: out.move * c.move(p.n) };
    if (c.hp) hp *= c.hp(p.n);
  }
  return { u: out, hp };
}

/** Three cards for a player, from the seed: each for one of the units they have out (any of their list's, with none). */
export function drawOffer(seed: number, salt: number, units: SkUnit[], fielded: number[]): Perk[] {
  const r = rng(mix(seed, salt));
  const pool = [...new Set(fielded)].filter((i) => units[i]);
  const kinds = pool.length ? pool : units.map((_, i) => i);
  const out: Perk[] = [];
  const odds = TRAINING.cards.odds as Partial<Record<RelicTier, number>>;
  for (let tries = 0; out.length < GROWTH.offer && tries < 40; tries++) {
    const ui = kinds[Math.floor(r() * kinds.length)];
    const fit = CARDS.filter((c) => c.fits(units[ui]) && !out.some((p) => p.id === c.id && p.u === ui));
    if (!fit.length) continue;
    const c = fit[Math.floor(r() * fit.length)];
    const roll = r();
    let tier: RelicTier = roll < (odds.Legendary ?? 0) ? 'Legendary' : roll < (odds.Legendary ?? 0) + (odds.Rare ?? 0) ? 'Rare' : 'Common';
    if (c.tiers[tier] === undefined) tier = c.tiers.Rare !== undefined ? 'Rare' : 'Legendary';
    out.push({ id: c.id, u: ui, n: c.tiers[tier]!, tier });
  }
  return out;
}

/** The bot's pick: the card for the unit it has most of out (the first offered on a tie). */
export function botPick(offer: Perk[], fielded: number[]): number {
  let best = 0;
  let most = -1;
  offer.forEach((p, i) => {
    const n = fielded.filter((u) => u === p.u).length;
    if (n > most) { most = n; best = i; }
  });
  return best;
}
