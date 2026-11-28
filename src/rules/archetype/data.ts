import type { SquadRole } from '../warpath/types';

// The archetype core's numbers, shared by every mode (filing.ts, extras.ts, control.ts). Each mode's kits and their
// numbers live in that mode's own data (Training: TRAINING.kits); only what every mode means the same way is here.

export const ARCHETYPE = {
  filing: {
    /** Melee share of weapon value at or above `melee`: the melee family; at or below `shooting`: shooting; between, a hybrid. */
    share: { melee: 0.6, shooting: 0.4 },
    /** A gun's worth: attacks × (1 + ap × AP) × Deadly^deadly × Blast^blast, a shooting gun's × (1 + range × its
     *  inches / 12) for the ground it covers; Impact(X) adds X × impact melee worth. */
    weight: { ap: 0.35, deadly: 0.6, blast: 0.6, impact: 0.5, range: 0.25 },
    /** Every class's starting score: a plain melee unit is a Charger, a plain shooter a Gunline. */
    base: {
      charger: 0.5, reaver: 0.3, phantom: 0, bulwark: 0, ambusher: 0, mystic: 0,
      gunline: 0.5, artillery: 0, hunter: 0, skirmisher: 0, support: 0, fortress: 0, flyer: 0,
    } as Record<SquadRole, number>,
    /** Rules that point at a class, and how strongly. A unit's own rule counts toward its class; a Support rule counts
     *  as itself or as an Aura, since either helps others. */
    rules: {
      charger: [['Heavy Impact', 1], ['Mighty Horns', 1.5], ['Thrust', 1.5], ['Lance', 1.5], ['Melee Slayer', 1.5], ['Furious', 0.4], ['Ancient Wrath', 0.4], ['Fast', 0.3], ['Very Fast', 0.5]],
      reaver: [['Reaping', 1], ['Surge', 0.8], ['Rapid Volley', 0.6], ['Shred', 0.6], ['Hollow Point', 0.4], ['Bane', 0.8], ['Rending', 0.6], ['Regeneration', 0.3]],
      phantom: [['Teleport', 2], ['Ethereal', 2], ['Stealth', 1.5], ['Shadowborn', 2], ['Shadowborn Boost', 2], ['Evasive', 1.5], ['Melee Evasion', 1.5]],
      bulwark: [['Fortified', 1.5], ['Sturdy', 1.5], ['Ballistic Vest', 1], ['Counter', 1], ['Entrenched', 1.5], ['Trench Warfare', 1.5], ['Brace for Impact', 1.5], ['Guard Stance', 0.8]],
      ambusher: [['Ambush', 2.5], ['Infiltrate', 2], ['Surprise Attack', 2.5]],
      mystic: [['Caster', 3.2]],
      gunline: [['Suppressing Fire', 0.6], ['Reliable', 0.5]],
      artillery: [['Indirect', 3], ['Grenade Launcher', 0.8]],
      hunter: [['Sniper', 2.5], ['Takedown', 2], ['Duelist', 1.5], ['Precise', 1]],
      skirmisher: [['Scout', 2], ['Quick Shot', 2], ['Hit & Run', 2], ['Hit & Run Shooter', 2], ['Strider', 0.8], ['Spread Shot', 1]],
      support: [['Mend', 2], ['Heal', 2], ['Healing', 2], ['Transport', 1.5], ['Field Medic', 2], ['Defense Buff', 2], ['Regeneration Buff', 2], ['Furious Buff', 2],
        ['Precision Fighter Buff', 2], ['Precision Shooter Buff', 2], ['Speed Buff', 2], ['Increased Shooting Range Buff', 2], ['Evasive Buff', 2]],
      fortress: [],
      flyer: [['Flying', 2]],
    } as Record<SquadRole, [string, number][]>,
    /** Support score for each Aura that isn't a Support rule already (No Retreat Aura, Stealth Aura): it helps others. */
    aura: 0.8,
    /** Charger score per point of Impact(X). */
    impactPer: 0.5,
    /** Artillery score for a Blast gun; Hunter score for an AP 2+ or Deadly gun. */
    blast: 1.2,
    punch: 1,
    /** Bulwark score for a big body: Tough this high, or a Vehicle/Monster. */
    big: 1,
    bigTough: 6,
  },
  /** One control meter per enemy (control.ts): slows, dazes, stuns and knock-backs add their seconds; at `full` the
   *  enemy shrugs control off for `immune` seconds and the meter empties. It drains `drain` a second. Bosses, elites
   *  and the colossus fill it `bigMul` times as fast. */
  control: { full: 4, immune: 3, drain: 0.4, bigMul: 2 },
} as const;
