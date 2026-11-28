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
  /** Inches a unit moves on its turn (Advance), by its rules. */
  move: { slow: 4, normal: 6, fast: 9, flying: 12 },
  /** Walking pixels a tick; a ledge up to `climb` is stepped up, one up to `hop` scrambled over. */
  walk: 1.2,
  climb: 4,
  hop: 20,
  /** Body radius by Tough. */
  body: { small: 7, big: 10, huge: 14 },
  /** A shot's power at full draw: the flat distance it carries at 45°, in weapon ranges. */
  reach: 1.25,
  /** Aim wobble in degrees: `base` plus `perQuality` for each point of Quality worse than 2+, never under `min`. */
  spread: { base: 0.6, perQuality: 1.4, min: 0.3 },
  /** Ticks between shots of a volley, and the most shots a volley flies (more are folded into these). */
  shotGap: 4,
  maxShots: 24,
  /** Craters: a plain shot chips the ground; a Blast(X) shot leaves base + perBlast·X and hurts all in it. */
  crater: { shot: 3, blast: 9, perBlast: 3.5 },
  /** Knockback speed: a Blast(3) at its heart, and a melee blow (Impact adds a sixth for each point). */
  knock: { blast: 3.4, melee: 3.6 },
  /** Melee: reach beyond the body, in pixels. */
  reachMelee: 24,
  /** A fall of more than `safe` pixels deals a wound for each `per` beyond it (fliers never take it). */
  fall: { safe: 70, per: 22 },
  /** Damage multiplier on every wound dealt, so a match runs a sensible number of turns. */
  dmg: 2.5,
  /** A turn gives up and ends after this many ticks, whatever is still flying. */
  turnTicks: 2400,
  /** Sudden death: from this turn on, the water rises each turn. */
  sudden: { turn: 24, rise: 14 },
  /** A unit may not act two of its player's turns running unless it is that player's last. */
  rest: true,
};

export type Side = 'a' | 'b';
export const other = (s: Side): Side => (s === 'a' ? 'b' : 'a');
