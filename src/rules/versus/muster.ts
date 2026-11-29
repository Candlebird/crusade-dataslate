import type { SkUnit } from '../skirmish/army';
import { other, type Side } from '../skirmish/data';
import { mix, rng } from '../skirmish/math';
import { addAgent, newFight, stepFight, type Agent, type Fight } from './fight';
import { made, weapon, type ModeRules, type RoundRun, type VMatch } from './game';

// Muster: a building war. Each player has a castle at one end of the field and a yard of build plots in front of it.
// Between rounds they spend gold on buildings: a muster post for one of their list's units sends out a copy of it
// every so often, a treasury adds income, and an Immobile unit goes up as a tower that fights where it stands. What
// comes out marches on the enemy castle on its own, fighting all it meets, and the war carries on from round to round.
// The first castle to fall loses.

export const MUSTER = {
  /** The field in inches; the castles sit at either end, half way across. */
  w: 64,
  h: 24,
  castle: { x: 3, hp: 1600, r: 2.6 },
  /** Each side's build yard: `cols` × `rows` plots of `cell` inches, starting `from` inches in from its edge. */
  cell: 2,
  cols: 5,
  rows: 10,
  from: 7,
  gold: 350,
  /** Gold each round: base plus each treasury's share (and gold for kills). */
  income: 120,
  treasury: { cost: 120, income: 35, hp: 220 },
  /** Seconds a round plays out; seconds between a post's musters. */
  roundTime: 36,
  every: 18,
  /** Most units a side has out at once (more wait at their post). */
  cap: 45,
  /** A post's toughness: base plus this many for each gold it cost; a tower's, its unit's wounds times `tower`. */
  post: { hp: 120, perGold: 1.2 },
  tower: 3,
  /** Gold for kills: this share of a unit's (or building's) price. */
  bounty: { unit: 0.06, building: 0.12 },
  refund: 0.5,
  /** After this many rounds, the castle with more of its walls left wins. */
  rounds: 24,
  /** From this round on, every hit is worth `per` more each round, so a war of attrition ends. */
  fury: { from: 10, per: 0.12 },
  /** A post's upgrades: how many, what each costs (of its price), and how much harder and tougher its units get. */
  upgrade: { max: 3, cost: 0.6, gain: 0.3 },
  /** Where an Ambusher comes in (inches from its own edge), and how far ahead of its post a Scout does. */
  ambush: [28, 38] as [number, number],
  scout: 8,
};

export type BuildKind = number | 'treasury';

export interface Building {
  side: Side;
  c: number;
  r: number;
  kind: BuildKind;
  spent: number;
  /** Upgrades bought (posts only). */
  lvl: number;
  /** Its agent on the field. */
  id: number;
  /** When it next musters (fight seconds). */
  next: number;
}

export interface MState {
  round: number;
  fight: Fight;
  gold: Record<Side, number>;
  buildings: Building[];
  castles: Record<Side, number>;
  /** What the last round did. */
  last?: { earned: Record<Side, number>; lost: Record<Side, number> };
}

export interface MOrder {
  /** New buildings: [list unit index, or -1 for a treasury; column; row]. */
  b?: [number, number, number][];
  /** Sold, by plot (done first). */
  sell?: [number, number][];
  /** Posts upgraded, by plot. */
  up?: [number, number][];
}

export type MMatch = VMatch<MOrder>;

const armyOf = (m: MMatch, side: Side) => (side === 'a' ? m.a : m.b!);
export const postCost = (u: Pick<SkUnit, 'points'>) => Math.max(40, Math.round(u.points));
export const kindCost = (m: MMatch, side: Side, k: BuildKind) => (k === 'treasury' ? MUSTER.treasury.cost : postCost(armyOf(m, side).units[k]));
/** What the next upgrade of a post costs. */
export const upCostOf = (m: MMatch, b: Pick<Building, 'side' | 'kind'>) => (b.kind === 'treasury' ? 0 : Math.round(postCost(armyOf(m, b.side).units[b.kind]) * MUSTER.upgrade.cost));
export const incomeOf = (s: MState, side: Side) => MUSTER.income + MUSTER.treasury.income * s.buildings.filter((b) => b.side === side && b.kind === 'treasury').length;

/** Centre of a build plot; column 0 is nearest the castle. */
export function plotAt(side: Side, c: number, r: number) {
  const x = MUSTER.from + c * MUSTER.cell + MUSTER.cell / 2;
  return { x: side === 'a' ? x : MUSTER.w - x, y: (MUSTER.h - MUSTER.rows * MUSTER.cell) / 2 + r * MUSTER.cell + MUSTER.cell / 2 };
}
const inYard = (c: number, r: number) => Number.isInteger(c) && Number.isInteger(r) && c >= 0 && r >= 0 && c < MUSTER.cols && r < MUSTER.rows;
export const castleAt = (side: Side) => ({ x: side === 'a' ? MUSTER.castle.x : MUSTER.w - MUSTER.castle.x, y: MUSTER.h / 2 });

const CASTLE = made('Castle', { quality: 4, defense: 2, tough: MUSTER.castle.hp, move: 0, guns: [weapon('Wall guns', 12, 6, { ap: 1 })] });
const TREASURY = made('Treasury', { quality: 6, defense: 4, tough: MUSTER.treasury.hp, move: 0 });
const postUnit = (u: SkUnit, hp: number) => made(`${u.name} post`, { quality: 6, defense: 4, tough: hp, move: 0, face: u.face });

/** The castle agent of a side. */
export const castleOf = (s: MState, side: Side) => s.fight.agents.find((a) => a.struct && a.side === side && a.tag === -1)!;

function tryOrder(s: MState, m: MMatch, side: Side, o: MOrder): string | { gold: number; sold: Building[]; built: [BuildKind, number, number][]; ups: Building[] } {
  let gold = s.gold[side];
  const mine = s.buildings.filter((b) => b.side === side);
  const sold: Building[] = [];
  for (const [c, r] of o.sell ?? []) {
    const b = mine.find((x) => x.c === c && x.r === r && !sold.includes(x));
    if (!b) return 'Nothing there to sell.';
    sold.push(b);
    gold += Math.floor(b.spent * MUSTER.refund);
  }
  const ups: Building[] = [];
  for (const [c, r] of o.up ?? []) {
    const b = mine.find((x) => x.c === c && x.r === r && !sold.includes(x));
    if (!b || b.kind === 'treasury' || armyOf(m, side).units[b.kind].immobile) return 'No post there to upgrade.';
    if (b.lvl + ups.filter((x) => x === b).length >= MUSTER.upgrade.max) return 'That post is fully upgraded.';
    const cost = upCostOf(m, b);
    if (cost > gold) return 'Not enough gold.';
    gold -= cost;
    ups.push(b);
  }
  const built: [BuildKind, number, number][] = [];
  for (const [k, c, r] of o.b ?? []) {
    const kind: BuildKind = k === -1 ? 'treasury' : k;
    if (kind !== 'treasury' && !armyOf(m, side).units[kind]) return "That unit isn't in your list.";
    if (!inYard(c, r)) return 'Off your yard.';
    if (mine.some((x) => x.c === c && x.r === r && !sold.includes(x)) || built.some(([, bc, br]) => bc === c && br === r)) return 'That plot is taken.';
    const cost = kindCost(m, side, kind);
    if (cost > gold) return 'Not enough gold.';
    gold -= cost;
    built.push([kind, c, r]);
  }
  return { gold, sold, built, ups };
}

/** The gold left after these orders, or why they don't go. */
export function plannedGold(s: MState, m: MMatch, side: Side, o: MOrder): string | number {
  const r = tryOrder(s, m, side, o);
  return typeof r === 'string' ? r : r.gold;
}

function spawn(s: MState, m: MMatch, b: Building) {
  if (b.kind === 'treasury') return;
  const u = armyOf(m, b.side).units[b.kind];
  if (u.immobile) return; // A tower: it fights where it stands.
  const out = s.fight.agents.filter((a) => a.side === b.side && !a.out && !a.struct).length;
  if (out >= MUSTER.cap) return;
  const p = plotAt(b.side, b.c, b.r);
  const dir = b.side === 'a' ? 1 : -1;
  const foe = castleAt(other(b.side));
  let x = p.x + dir * 1.5;
  let y = p.y;
  const r = rng(mix(m.seed, b.id * 131 + Math.round(s.fight.t * 10)));
  if (u.ambush) {
    const [lo, hi] = MUSTER.ambush;
    const d = lo + r() * (hi - lo);
    x = b.side === 'a' ? d : MUSTER.w - d;
    y = 2 + r() * (MUSTER.h - 4);
  } else if (u.scout) x += dir * MUSTER.scout;
  const k = 1 + MUSTER.upgrade.gain * b.lvl;
  addAgent(s.fight, {
    side: b.side, u, x, y, goal: { x: foe.x, y: foe.y }, sight: 9, bounty: Math.round(postCost(u) * MUSTER.bounty.unit),
    power: k, max: u.size * u.tough * k,
  });
}

function build(s: MState, m: MMatch, side: Side, kind: BuildKind, c: number, r: number, spent: number) {
  const p = plotAt(side, c, r);
  let agent: Agent;
  if (kind === 'treasury') agent = addAgent(s.fight, { side, u: TREASURY, x: p.x, y: p.y, still: true, struct: true, r: 0.95, bounty: Math.round(spent * MUSTER.bounty.building) });
  else {
    const u = armyOf(m, side).units[kind];
    agent = u.immobile
      ? addAgent(s.fight, { side, u, x: p.x, y: p.y, still: true, struct: true, max: u.size * u.tough * MUSTER.tower, bounty: Math.round(spent * MUSTER.bounty.building) })
      : addAgent(s.fight, { side, u: postUnit(u, Math.round(MUSTER.post.hp + spent * MUSTER.post.perGold)), x: p.x, y: p.y, still: true, struct: true, r: 0.95, bounty: Math.round(spent * MUSTER.bounty.building) });
  }
  // A new post musters soon after the round begins.
  s.buildings.push({ side, c, r, kind, spent, lvl: 0, id: agent.id, next: s.fight.t + 2 });
}

export const MUSTER_RULES: ModeRules<MOrder, MState> = {
  start: () => {
    const fight = newFight();
    for (const side of ['a', 'b'] as Side[]) {
      const p = castleAt(side);
      addAgent(fight, { side, u: CASTLE, x: p.x, y: p.y, still: true, struct: true, r: MUSTER.castle.r, tag: -1, brawler: false });
    }
    return { round: 0, fight, gold: { a: MUSTER.gold, b: MUSTER.gold }, buildings: [], castles: { a: MUSTER.castle.hp, b: MUSTER.castle.hp } };
  },
  problem(s, m, side, o) {
    const r = tryOrder(s, m, side, o);
    return typeof r === 'string' ? r : undefined;
  },
  apply(s, m, side, o) {
    const r = tryOrder(s, m, side, o);
    if (typeof r === 'string') return;
    for (const b of r.sold) {
      const a = s.fight.agents.find((x) => x.id === b.id);
      if (a) a.out = true;
      s.buildings.splice(s.buildings.indexOf(b), 1);
    }
    s.gold[side] = r.gold;
    for (const b of r.ups) {
      b.lvl++;
      b.spent += upCostOf(m, b);
    }
    for (const [kind, c, row] of r.built) build(s, m, side, kind, c, row, kindCost(m, side, kind));
  },
  run(s, m): RoundRun {
    const f = s.fight;
    const end = f.t + MUSTER.roundTime;
    const earned0 = { ...f.earned };
    const walls0 = { a: castleOf(s, 'a').hp, b: castleOf(s, 'b').hp };
    const bounds = { w: MUSTER.w, h: MUSTER.h };
    let done = false;
    const over = () => castleOf(s, 'a').out || castleOf(s, 'b').out;
    f.fury = 1 + Math.max(0, s.round + 1 - MUSTER.fury.from) * MUSTER.fury.per;
    const tick = () => {
      if (f.t >= end - 1e-9 || over()) return false;
      for (const b of s.buildings) {
        if (f.t < b.next) continue;
        b.next += MUSTER.every;
        spawn(s, m, b);
      }
      stepFight(f, { ...bounds });
      // Buildings that fell are gone for good.
      for (let i = s.buildings.length - 1; i >= 0; i--) {
        const a = f.agents.find((x) => x.id === s.buildings[i].id);
        if (!a || a.out) s.buildings.splice(i, 1);
      }
      // The dead are dropped now and then, so long wars stay quick.
      if (f.agents.length > 120) f.agents = f.agents.filter((a) => !a.out || a.tag === -1);
      return true;
    };
    const settle = () => {
      if (done) return;
      done = true;
      s.round++;
      const earned = { a: f.earned.a - earned0.a, b: f.earned.b - earned0.b };
      for (const side of ['a', 'b'] as Side[]) {
        s.gold[side] += earned[side] + incomeOf(s, side);
        s.castles[side] = castleOf(s, side).hp;
      }
      s.last = { earned, lost: { a: walls0.a - s.castles.a, b: walls0.b - s.castles.b } };
      f.agents = f.agents.filter((a) => !a.out || a.tag === -1);
      f.dead = [];
    };
    return {
      fights: { both: f },
      step: () => {
        if (done) return false;
        if (tick()) return true;
        settle();
        return false;
      },
      finish: () => {
        while (!done && tick());
        settle();
      },
    };
  },
  outcome(s) {
    const a = castleOf(s, 'a');
    const b = castleOf(s, 'b');
    if (a.out && b.out) return 'draw';
    if (a.out) return 'b';
    if (b.out) return 'a';
    if (s.round >= MUSTER.rounds) return a.hp === b.hp ? 'draw' : a.hp > b.hp ? 'a' : 'b';
    return undefined;
  },
  rounds: (s) => s.round,
  bot: (s, m, side) => musterBot(s, m, side),
};

function value(u: SkUnit): number {
  let n = 0;
  for (const g of u.guns) n += g.attacks * (1 + g.ap * 0.25) * Math.max(1, g.blast * 0.6) * (g.melee ? 1 : 1.2);
  return (n * (7 - u.quality) * (u.size * u.tough) ** 0.5 * (u.move >= 9 ? 1.15 : 1)) / postCost(u);
}

/** The bot's orders: a treasury or two early, then posts of its best-value units, front plots first. */
export function musterBot(s: MState, m: MMatch, side: Side): MOrder {
  const units = armyOf(m, side).units;
  const r = rng(mix(m.seed, 700 + s.round * 17 + (side === 'a' ? 0 : 1)));
  let gold = s.gold[side];
  const o: MOrder = { b: [] };
  const taken = new Set(s.buildings.filter((b) => b.side === side).map((b) => b.c * 100 + b.r));
  const plots: [number, number][] = [];
  for (let c = MUSTER.cols - 1; c >= 0; c--) for (let row = 0; row < MUSTER.rows; row++) plots.push([c, row]);
  const mid = (row: number) => Math.abs(row - (MUSTER.rows - 1) / 2);
  const front = plots.sort((x, y) => y[0] - x[0] || mid(x[1]) - mid(y[1]));
  const back = [...front].reverse();
  const free = (list: [number, number][]) => list.find(([c, row]) => !taken.has(c * 100 + row));
  const treasuries = s.buildings.filter((b) => b.side === side && b.kind === 'treasury').length;
  const wantT = Math.min(4, 1 + (s.round >> 2));
  const ranked = units.map((u, i) => ({ u, i, v: value(u) * (0.75 + r() * 0.5) })).sort((x, y) => y.v - x.v);
  let t = treasuries;
  for (let guard = 0; guard < 30; guard++) {
    if (t < wantT && gold >= MUSTER.treasury.cost && (s.round > 0 || t === 0)) {
      const p = free(back);
      if (!p) break;
      taken.add(p[0] * 100 + p[1]);
      o.b!.push([-1, p[0], p[1]]);
      gold -= MUSTER.treasury.cost;
      t++;
      continue;
    }
    const p = free(front);
    // A full yard (or now and then, a strong post): upgrade instead.
    if (!p || (s.round >= 4 && r() < 0.35)) {
      const up = s.buildings.find((b) => b.side === side && b.kind !== 'treasury' && !units[b.kind].immobile
        && b.lvl + (o.up ?? []).filter(([c, row]) => c === b.c && row === b.r).length < MUSTER.upgrade.max && upCostOf(m, b) <= gold);
      if (up) {
        (o.up ??= []).push([up.c, up.r]);
        gold -= upCostOf(m, up);
        continue;
      }
      if (!p) break;
    }
    const buy = ranked.find((x) => postCost(x.u) <= gold);
    if (!buy) break;
    taken.add(p[0] * 100 + p[1]);
    o.b!.push([buy.i, p[0], p[1]]);
    gold -= postCost(buy.u);
  }
  return o;
}
