import type { SkUnit } from '../../rules/skirmish/army';
import { cardOf, perkText, type Perk } from '../../rules/versus/growth';

// What both wave modes show of a unit's growth: the cards on offer (one must be picked before locking in), the cards taken,
// and a unit's levels as stars out of its cap.

const TIER_CLASS = { Common: '', Rare: ' vs-rare', Legendary: ' vs-legend' } as const;

/** The three cards on offer: tap one to take it with these orders. */
export function CardPick({ offer, units, picked, onPick }: { offer: Perk[]; units: SkUnit[]; picked: number | undefined; onPick: (i: number | undefined) => void }) {
  return (
    <>
      <div className="sk-row small"><b className="grow">Pick a card{picked === undefined ? ' (needed before you lock in)' : ''}</b></div>
      <div className="sk-chips vs-cards">
        {offer.map((p, i) => (
          <button key={i} className={`sk-chip vs-card${TIER_CLASS[p.tier as keyof typeof TIER_CLASS] ?? ''}${picked === i ? ' on' : ''}`} onClick={() => onPick(picked === i ? undefined : i)}>
            <b>{cardOf(p.id).name}</b> <span className="muted">{p.tier}</span>
            <span className="vs-card-text">{perkText(p, units)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/** The cards a player has taken, in a line. */
export function PerkLine({ perks, units }: { perks: Perk[]; units: SkUnit[] }) {
  if (!perks.length) return null;
  return <div className="sk-row small muted">Cards: {perks.map((p) => perkText(p, units)).join(' · ')}</div>;
}

/** Levels as stars out of the cap: ★★☆. */
export const stars = (lvl: number, cap: number) => '★'.repeat(Math.min(lvl, cap)) + '☆'.repeat(Math.max(0, cap - lvl));
