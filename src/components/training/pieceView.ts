import type { Unit } from '../../model/types';
import { describe } from '../../rules/abilities';
import { habitBadges, hereText, recordBadges, relicText, type Piece } from '../../rules/training';
import type { HeldCard } from '../../rules/training/buildView';

// The tower card's abilities (pure), each once: traits and scars from the unit's record, its other rules (Fearless and
// the like), Sortie quirks, relics and the cards it holds. A weapon's own rules go with that weapon. Every text says
// what the thing does in Training (hereText), not on the tabletop.

export type ChipTone = 'rule' | 'trait' | 'scar' | 'good' | 'bad' | 'relic' | 'Common' | 'Rare' | 'Legendary' | 'Trophy';

export interface Chip {
  name: string;
  text: string;
  tone: ChipTone;
  /** What kind of thing it is, for the explained list ("Trait", "Scar", "Card (Rare)"…). */
  kind: string;
}

export interface PieceChips {
  /** By weapon name: its own rules and traits. */
  byGun: Record<string, Chip[]>;
  /** Everything else. */
  rest: Chip[];
}

const key = (name: string, gun?: string) => `${name.toLowerCase()}|${(gun ?? '').toLowerCase()}`;

/** The abilities on a piece's card, each once, a weapon's under it. */
export function pieceChips(piece: Piece, record: Unit | undefined, cards: HeldCard[]): PieceChips {
  const byGun: Record<string, Chip[]> = {};
  const rest: Chip[] = [];
  const seen = new Set<string>();
  const add = (c: Chip, gun?: string) => {
    const k = key(c.name, gun);
    if (seen.has(k)) return;
    seen.add(k);
    if (gun) (byGun[gun] ??= []).push(c);
    else rest.push(c);
  };
  if (piece.kind !== 'unit') {
    for (const c of cards) add({ name: c.name, text: c.text, tone: c.rarity as ChipTone, kind: `Card (${c.rarity})` });
    return { byGun, rest };
  }
  const relics = new Set((piece.relics ?? []).map((r) => r.name.toLowerCase()));
  for (const b of record ? recordBadges(record) : []) {
    add({ name: b.rule, text: b.text, tone: b.kind, kind: b.kind === 'scar' ? 'Scar' : 'Trait' }, b.weapon);
  }
  // Its other rules: one chip per rule (and weapon), its effects' texts joined.
  const texts = new Map<string, { name: string; gun?: string; parts: string[] }>();
  for (const s of piece.skills) {
    if (relics.has(s.source.toLowerCase())) continue;
    const k = key(s.source, s.gun);
    if (seen.has(k)) continue;
    const t = hereText(s.effect) || describe(s.effect);
    const e = texts.get(k) ?? { name: s.source, gun: s.gun, parts: [] };
    if (t && !e.parts.includes(t)) e.parts.push(t);
    texts.set(k, e);
  }
  for (const e of texts.values()) add({ name: e.name, text: e.parts.join('; '), tone: 'rule', kind: 'Special rule' }, e.gun);
  for (const h of habitBadges(piece)) add({ name: h.name, text: h.text, tone: h.good ? 'good' : 'bad', kind: 'Sortie quirk' });
  // A weapon relic goes under its weapon (often the relic itself: its gun fires only then).
  for (const r of piece.relics ?? []) {
    const gun = r.gun && piece.guns.some((g) => g.name === r.gun) ? r.gun : undefined;
    add({ name: gun === r.name ? 'Relic' : r.name, text: `${relicText(r)}, every ${r.every}s`, tone: 'relic', kind: `${r.tier} relic` }, gun);
  }
  for (const c of cards) add({ name: c.name, text: c.text, tone: c.rarity as ChipTone, kind: `Card (${c.rarity})` });
  return { byGun, rest };
}
