// The zone battle's own numbers (everything else is OPR's, in oprRules.ts, or the sector's, in nexusData.ts).

export const ZONE = {
  /** Most a side can crowd into one 12" zone, in slots: a squad takes 1, Tough 6+ 2, Tough 12+ 3, Tough 18+ 4. */
  zoneCap: 4,
  /** Units a side can stack on one 6" square. */
  squareCap: 2,
  /** From this Tough on, a unit (a big vehicle, monster or titan) fills its square alone. */
  largeTough: 12,
  /** Transport(X): a model takes 1 space, a hero up to `heroTough` too, any other up to `bigTough` takes
   *  `bigSpaces`. The AI starts units aboard that have no gun reaching past `farGun` inches. */
  transport: { heroTough: 6, bigTough: 3, bigSpaces: 3, farGun: 18 },
  /**
   * How much of its points an AI garrison comes to a zone battle without (models missing from its squads), so battles
   * stay near even against an AI that plays well. Every 1% moves the odds by about 2 points.
   */
  garrisonShort: 0.1,
};

/** How the AI weighs things, in points of army. */
export const ZONE_AI = {
  /** Holding a marker that scores, as a share of the army's points. */
  marker: 0.12,
  /** The same while it doesn't score yet, by rounds still to go (1, 2, 3 or more). */
  early: [0.7, 0.45, 0.35],
  /** Each further activation it takes to get to a marker leaves this much of its worth. */
  far: 0.6,
  /** Getting what it carries to the table edge (The Rescue, Smash & Grab), as so many markers. */
  escape: 3,
  /** What the tree's own order is worth over another: it only strays for something clearly better. */
  tree: 0.02,
  /** Wounds short of killing it (as a share of what it has left) before a target may well fall. */
  fall: 0.35,
  shaky: 0.12,
  /** How much a charge minds what comes back. */
  fear: 0.6,
  /** How much a unit that would rather shoot minds ending where an enemy can charge it. */
  wary: 0.1,
};
