// The zone battle's own numbers (everything else is OPR's, in oprRules.ts, or the sector's, in nexusData.ts).

export const ZONE = {
  /** Most a side can crowd into one 12" zone, in slots: a squad takes 1, Tough 6+ 2, Tough 12+ 3, Tough 18+ 4. */
  zoneCap: 4,
  /** Units a side can stack on one 6" square. */
  squareCap: 2,
  /** From this Tough on, a unit (a big vehicle, monster or titan) fills its square alone. */
  largeTough: 12,
};
