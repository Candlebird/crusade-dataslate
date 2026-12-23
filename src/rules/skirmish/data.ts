// Skirmish: a turn-based artillery duel between two players' 1000-point lists, played asynchronously. Every number the
// sim plays by is here. Distances are in pixels of the field (SKIRMISH.inch to the inch), time in ticks (60 a second).

export const SKIRMISH = {
  /** Points each side may bring. */
  points: 1000,
  /** The field. Water lies under it; anything that falls in is lost. */
  w: 1600,
  h: 700,
  water: 650,
  inch: 20,
  gravity: 0.18,
  /** Most sideways push the wind gives a shot each tick (Indirect weapons are guided and ignore it). */
  wind: 0.012,
  /** Inches a unit moves on its turn (Advance), by its rules; on the field it goes `moveMul` times that. */
  move: { slow: 4, normal: 6, fast: 9, flying: 12 },
  moveMul: 2,
  /**
   * A leap (any unit that doesn't fly): launched like a shot, angle and power, no wind. At full power it carries
   * `mul` times the unit's Move on the flat at 45°. It stops on the ground or on an enemy; the leap itself is never a fall.
   */
  leap: { mul: 3 },
  /** A unit ending its move within this many pixels of an enemy's edge strikes it with its melee weapons. */
  contact: 8,
  /** Walking pixels a tick; a ledge up to `climb` is stepped up, one up to `hop` scrambled over. */
  walk: 1.2,
  climb: 4,
  hop: 20,
  /** Rock too high for that is dug through, at this many times the cost in movement. */
  dig: 3,
  /** Body radius by Tough. */
  body: { small: 7, big: 10, huge: 14 },
  /** A shot's power at full draw: the flat distance it carries at 45°, in weapon ranges. */
  reach: 1.25,
  /** Aim wobble in degrees: `base` plus `perQuality` for each point of Quality worse than 2+, never under `min`. */
  spread: { base: 0.2, perQuality: 0.47, min: 0.1 },
  /**
   * Ticks between shots of a volley, the most shots one weapon's volley flies (more are folded into these, each
   * heavier), and the ticks between one weapon's volley and the next.
   */
  shotGap: 4,
  maxShots: 6,
  gunGap: 30,
  /** Craters: a plain shot chips the ground; a Blast(X) shot leaves base + perBlast·X and hurts all in it. */
  crater: { shot: 3, blast: 9, perBlast: 3.5 },
  /** Knockback speed: a Blast(3) at its heart, and a melee strike (Impact adds a sixth for each point). */
  knock: { blast: 3.4, melee: 3.6 },
  /**
   * A fall of more than `safe` pixels deals a wound for each `per` beyond it, never more than `cap` of the unit's
   * wounds (fliers never take it).
   */
  fall: { safe: 150, per: 50, cap: 0.25 },
  /** Damage multiplier on every wound dealt, so a match runs a sensible number of turns. */
  dmg: 1.1,
  /** And again on a melee weapon's: getting there takes turns a gun spends firing. */
  strike: 1.2,
  /** A turn gives up and ends after this many ticks, whatever is still flying. */
  turnTicks: 2400,
  /** Sudden death: from this round on, the water rises after every turn. */
  sudden: { round: 5, rise: 14 },
};

export type Side = 'a' | 'b';
export const DEPLOY = {
  /** Each side's deployment zone: this share of the field from its edge. */
  zone: 0.36,
  /** Ambushers and Immobile units go anywhere outside the enemy's zone, at least this many inches from any enemy. */
  gap: 9,
  /** How far a Scout may move before the game starts, in inches. */
  scout: 12,
  /** A Scout ends its move at least this far from any enemy, in inches. */
  near: 3,
};

export const other = (s: Side): Side => (s === 'a' ? 'b' : 'a');

/** Days a player may leave a duel without moving before the waiting one may claim the win or call a draw. */
export const DUEL_CLAIM_DAYS = 7;
