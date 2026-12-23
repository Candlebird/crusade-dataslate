import type { SkUnit } from '../skirmish/army';
import { other, type Side } from '../skirmish/data';
import { mix, rng } from '../skirmish/math';
import { addAgent, newFight, punch, stepFight, type Agent, type Fight } from './fight';
import { made, weapon, type ModeRules, type RoundRun, type VMatch } from './game';
import { botPick, copyCost, drawOffer, GROWTH, levelCap, levelPower, perked, type Perk } from './growth';

// Muster (Castle War on screen): a building war down one long lane. Each player has a castle at one end of the field, a
// yard of build plots in front of it, and three towers between the yard and the middle: Outer, Middle, Inner, each
// stronger than the last. Between rounds they spend gold on buildings: a muster post for one of their list's units sends
// out copies of it every round, a treasury adds income, and an Immobile unit goes up as a gun that fights where it
// stands, in the yard or beside a standing tower. What comes out marches on the enemy on its own, fighting all it meets.
// Towers fall in order and stay down; each pays gold to whoever destroys it and opens the ground behind it. The castle
// has no guns, and can't be hit until its towers are down. The first castle to fall loses.

export const MUSTER = {
  /** The field in inches; the castles sit at either end, half way across. */
  w: 96,
  h: 24,
  /** The castles: where they stand, and their walls. */
  castle: { x: 3, hp: 1000, r: 2.6 },
  /** Each side's towers, in the order they must fall: inches from their own edge, walls, how hard their guns hit (next
   *  to the Outer tower's), and the gold for destroying one. */
  towers: [
    { name: 'Outer', at: 36, hp: 250, power: 1, gold: 100 },
    { name: 'Middle', at: 28.5, hp: 550, power: 1.5, gold: 175 },
    { name: 'Inner', at: 21, hp: 900, power: 2.25, gold: 275 },
  ],
  /** What the towers share: their guns' range and attacks, their Defense, their size, and how much harder they hit each round (so they
   *  keep pace with the armies they face). */
  gun: { range: 11, attacks: 4, ap: 1, defense: 4, r: 1.6, grow: 0.25 },
  /** Two gun plots flank each tower, this far to either side, for Immobile units only, while the tower stands. */
  flank: 4.5,
  /** Repairs: once a round, `heal` of the front tower's walls, for `cost` gold (`step` more each time). */
  repair: { heal: 0.3, cost: 200, step: 100 },
  /** The militia: with every wave, each side gets `n` squads free (one more every `more` rounds). They give a small
   *  army someone to stand beside, and a tower something else to shoot. Their hits and wounds grow by `grow` a round. */
  levy: { n: 3, more: 6, size: 5, quality: 5, defense: 5, range: 12, grow: 0.12, gold: 4 },
  /** What all of a unit's levels cost together, in times its price: the same for a cheap unit with few levels as for a
   *  dear one with many, since both ladders end at the same strength. */
  ladder: 1.7,
  /** Each side's build yard: `cols` × `rows` plots of `cell` inches, starting `from` inches in from its edge. */
  cell: 2,
  cols: 5,
  rows: 10,
  from: 7,
  gold: 500,
  /** Gold each round: base, plus each treasury's share, plus `perPost` of all the gold spent on every post and tower,
   *  its levels too (Castle Fight's rule: building is investing, so a war chest of treasuries alone falls behind), and
   *  gold for kills. */
  income: 120,
  perPost: 0.1,
  /** A treasury: its price (each one more you have costs `step` more), income and toughness. */
  treasury: { cost: 120, step: 60, income: 35, hp: 220 },
  /** Seconds a round plays out; seconds between a post's musters. */
  roundTime: 36,
  every: 12,
  /** A post's toughness: base plus this many for each gold it cost; an Immobile unit's, its own wounds times `dugIn`. */
  post: { hp: 120, perGold: 1.2 },
  dugIn: 3,
  /** Gold for kills: this share of a unit's (or building's) price. */
  bounty: { unit: 0.06, building: 0.12 },
  refund: 0.5,
  /** A melee class's unit (Charger, Reaver, Phantom, Bulwark) has this many times its wounds here: it has to cross the field
   *  and fight what it touches while every gun not in the fight fires on it (Castle Fight's melee are its tough ones). */
  melee: 1.3,
  /** Who closes in: every melee class, and any unit with guns of at most `range` inches whose melee is worth at least
   *  `share` of them. It fires on the way in, then fights. The rest (long guns, Artillery) hold at range. */
  close: { share: 0.45, range: 18 },
  /** After this many rounds, whoever has more towers standing wins (then more walls, then more kills). */
  rounds: 24,
  /** From this round on, every hit is worth `per` more each round, so a war of attrition ends. */
  fury: { from: 8, per: 0.15 },
  /** A post's levels (what its units get), copies and cards: growth.ts. Each player picks a card every `cardsEvery` rounds. */
  cardsEvery: 3,
  /** The battle line starts half way. After a round it moves up to `step` inches towards the side that came out of
   *  the clash with less (the whole step when one side has nothing left). It stops `short` inches before a standing
   *  tower, and with no tower left, `stop` inches from the edge, at the yard. Home ground: an army hits `home` harder, and has as many more wounds, for every inch of
   *  ground it has lost, so the push slows the further it goes and the side pushed back can win it back. */
  line: { step: 5, short: 6, stop: 20, home: 0.03 },
  /** Forming up at the line: the front rank stands `gap` inches back from it, each yard column behind `rank` further. */
  form: { gap: 2, rank: 1.6 },
  /** How far behind the enemy's side of the line an Ambusher comes in, and how far ahead of its rank a Scout starts. */
  ambush: [5, 9] as [number, number],
  scout: 2,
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
  /** An Immobile unit: a gun that fights where it stands. */
  gun?: boolean;
}

export interface MState {
  round: number;
  fight: Fight;
  gold: Record<Side, number>;
  buildings: Building[];
  castles: Record<Side, number>;
  /** The battle line: where the armies form up each round (inches from side a's edge). */
  line: number;
  /** What the last round did: gold for kills (towers too), walls lost, the towers each side lost (by number), and how
   *  far the line moved (towards b is positive). */
  last?: { earned: Record<Side, number>; lost: Record<Side, number>; fell: Record<Side, number[]>; moved: number };
  /** Repairs each side has bought. */
  repairs: Record<Side, number>;
  /** Cards taken, and the three on offer (picked with the next orders). */
  perks: Record<Side, Perk[]>;
  offer: Partial<Record<Side, Perk[]>>;
}

export interface MOrder {
  /** New buildings: [list unit index, or -1 for a treasury; column; row]. Columns from `cols` on are the gun plots
   *  beside the towers (plotAt). */
  b?: [number, number, number][];
  /** Sold, by plot (done first). */
  sell?: [number, number][];
  /** The card picked from those on offer. */
  card?: number;
  /** Posts upgraded, by plot. */
  up?: [number, number][];
  /** Repair the front tower. */
  fix?: boolean;
}

export type MMatch = VMatch<MOrder>;

const armyOf = (m: MMatch, side: Side) => (side === 'a' ? m.a : m.b!);
export const postCost = (u: Pick<SkUnit, 'points'>) => Math.max(40, Math.round(u.points));
/** What the next treasury costs with `owned` already standing (or planned). */
export const treasuryCost = (owned: number) => MUSTER.treasury.cost + MUSTER.treasury.step * owned;
export const treasuriesOf = (s: MState, side: Side) => s.buildings.filter((b) => b.side === side && b.kind === 'treasury').length;
/** What one more post (or tower) of list unit k costs with `have` of them already up. */
export const kindCost = (m: MMatch, side: Side, k: number, have = 0) => copyCost(postCost(armyOf(m, side).units[k]), have);
/** What the next upgrade of a post costs. */
export function upCostOf(m: MMatch, b: Pick<Building, 'side' | 'kind' | 'lvl'>, extra = 0): number {
  if (b.kind === 'treasury') return 0;
  const u = armyOf(m, b.side).units[b.kind];
  let all = 0;
  let step = 1;
  for (let i = 0; i < levelCap(u); i++) {
    all += step;
    step *= GROWTH.levels.growth;
  }
  return Math.round((postCost(u) * MUSTER.ladder * GROWTH.levels.growth ** (b.lvl + extra)) / all);
}
/** The most levels a post can have. */
export const capOf = (m: MMatch, b: Pick<Building, 'side' | 'kind'>) => (b.kind === 'treasury' ? 0 : levelCap(armyOf(m, b.side).units[b.kind]));
export const incomeOf = (s: MState, side: Side) => MUSTER.income + s.buildings.reduce((n, b) => n + (b.side !== side ? 0
  : b.kind === 'treasury' ? MUSTER.treasury.income : postIncome(b)), 0);
/** What a post or tower adds to its side's income each round: a share of all the gold spent on it, levels too. */
export const postIncome = (b: Pick<Building, 'spent'>) => Math.round(b.spent * MUSTER.perPost);

/** Which tower a column's plots stand beside (0 the Outer), or undefined for the yard's own columns. */
export const towerOfPlot = (c: number) => (c >= MUSTER.cols && c < MUSTER.cols + MUSTER.towers.length ? c - MUSTER.cols : undefined);

/** Centre of a build plot; column 0 is nearest the castle. The columns past the yard's are the gun plots beside each
 *  tower, the Outer's first, two to a tower. */
export function plotAt(side: Side, c: number, r: number) {
  const t = towerOfPlot(c);
  if (t !== undefined) {
    const at = MUSTER.towers[t].at;
    return { x: side === 'a' ? at : MUSTER.w - at, y: MUSTER.h / 2 + (r ? MUSTER.flank : -MUSTER.flank) };
  }
  const x = MUSTER.from + c * MUSTER.cell + MUSTER.cell / 2;
  return { x: side === 'a' ? x : MUSTER.w - x, y: (MUSTER.h - MUSTER.rows * MUSTER.cell) / 2 + r * MUSTER.cell + MUSTER.cell / 2 };
}
const inYard = (c: number, r: number) => Number.isInteger(c) && Number.isInteger(r) && c >= 0 && r >= 0 && c < MUSTER.cols && r < MUSTER.rows;
export const castleAt = (side: Side) => ({ x: side === 'a' ? MUSTER.castle.x : MUSTER.w - MUSTER.castle.x, y: MUSTER.h / 2 });

const CASTLE = made('Castle', { quality: 3, defense: 2, tough: MUSTER.castle.hp, move: 0 });
const towerUnit = (t: (typeof MUSTER.towers)[number]) => made(`${t.name} tower`, {
  quality: 3, defense: MUSTER.gun.defense, tough: t.hp, move: 0, guns: [weapon('Tower guns', MUSTER.gun.range, MUSTER.gun.attacks, { ap: MUSTER.gun.ap })],
});
const TREASURY = made('Treasury', { quality: 6, defense: 4, tough: MUSTER.treasury.hp, move: 0 });
const postUnit = (u: SkUnit, hp: number) => made(`${u.name} post`, { quality: 6, defense: 4, tough: hp, move: 0, face: u.face });

/** The castle agent of a side. */
export const castleOf = (s: MState, side: Side) => s.fight.agents.find((a) => a.struct && a.side === side && a.tag === -1)!;
/** A side's towers, Outer first, fallen ones too (they stay in the fight, out). */
export const towersOf = (s: MState, side: Side): Agent[] => MUSTER.towers.map((_, i) => s.fight.agents.find((a) => a.side === side && a.tag === -2 - i)!);
const firstUp = (towers: Agent[]) => {
  const i = towers.findIndex((t) => !t.out);
  return i < 0 ? towers.length : i;
};
/** The number of a side's front tower, the one that can be attacked (as many as there are towers, once all are down). */
export const frontOf = (s: MState, side: Side) => firstUp(towersOf(s, side));
/** How far forward the battle line may go for each side: `a` pushes it up to `max`, `b` down to `min`. */
export function lineLimits(s: MState): { min: number; max: number } {
  const stop = (side: Side) => {
    const t = MUSTER.towers[frontOf(s, side)];
    return t ? t.at + MUSTER.line.short : MUSTER.line.stop;
  };
  return { min: stop('a'), max: MUSTER.w - stop('b') };
}
/** All the walls a side has left: its towers' and its castle's. */
export const wallsOf = (s: MState, side: Side) => towersOf(s, side).reduce((n, t) => n + t.hp, castleOf(s, side).hp);
/** What repairing the front tower costs now. */
export const repairCost = (s: MState, side: Side) => MUSTER.repair.cost + MUSTER.repair.step * s.repairs[side];

/** Nothing behind a side's front tower can be hit, and the enemy's march is on whatever is in front. */
function openGround(s: MState, side: Side, front: number) {
  const towers = towersOf(s, side);
  towers.forEach((t, i) => { t.safe = i > front; });
  const castle = castleOf(s, side);
  castle.safe = front < towers.length;
  for (const b of s.buildings) {
    if (b.side !== side || !b.gun) continue;
    const a = s.fight.agents.find((x) => x.id === b.id);
    if (a) a.safe = (towerOfPlot(b.c) ?? towers.length) > front;
  }
  const to = towers[front] ?? castle;
  for (const a of s.fight.agents) if (a.side !== side && a.goal) a.goal = { x: to.x, y: to.y };
}

function tryOrder(s: MState, m: MMatch, side: Side, o: MOrder): string | { gold: number; fix: boolean; sold: Building[]; built: [BuildKind, number, number, number][]; ups: [Building, number][]; perk?: Perk } {
  let gold = s.gold[side];
  let perk: Perk | undefined;
  const offer = s.offer[side];
  if (offer?.length) {
    if (o.card === undefined) return 'Pick a card first.';
    perk = offer[o.card];
    if (!perk) return 'No such card.';
  } else if (o.card !== undefined) return 'There is no card to pick.';
  const mine = s.buildings.filter((b) => b.side === side);
  const sold: Building[] = [];
  for (const [c, r] of o.sell ?? []) {
    const b = mine.find((x) => x.c === c && x.r === r && !sold.includes(x));
    if (!b) return 'Nothing there to sell.';
    sold.push(b);
    gold += Math.floor(b.spent * MUSTER.refund);
  }
  if (o.fix) {
    const t = towersOf(s, side)[frontOf(s, side)];
    if (!t) return 'You have no tower left to repair.';
    if (t.hp >= t.max - 1e-6) return 'Your front tower is not damaged.';
    if (repairCost(s, side) > gold) return 'Not enough gold.';
    gold -= repairCost(s, side);
  }
  const ups: [Building, number][] = [];
  for (const [c, r] of o.up ?? []) {
    const b = mine.find((x) => x.c === c && x.r === r && !sold.includes(x));
    if (!b || b.kind === 'treasury') return 'No post or gun there to upgrade.';
    const extra = ups.filter(([x]) => x === b).length;
    if (b.lvl + extra >= capOf(m, b)) return 'That post is at its top level.';
    const cost = upCostOf(m, b, extra);
    if (cost > gold) return 'Not enough gold.';
    gold -= cost;
    ups.push([b, cost]);
  }
  const built: [BuildKind, number, number, number][] = [];
  let owned = mine.filter((b) => b.kind === 'treasury' && !sold.includes(b)).length;
  for (const [k, c, r] of o.b ?? []) {
    const kind: BuildKind = k === -1 ? 'treasury' : k;
    if (kind !== 'treasury' && !armyOf(m, side).units[kind]) return "That unit isn't in your list.";
    const t = towerOfPlot(c);
    if (t !== undefined && (r === 0 || r === 1)) {
      if (kind === 'treasury' || !armyOf(m, side).units[kind].immobile) return 'Only Immobile units can go beside a tower.';
      if (frontOf(s, side) > t) return 'That tower has fallen.';
    } else if (!inYard(c, r)) return 'Off your yard.';
    if (mine.some((x) => x.c === c && x.r === r && !sold.includes(x)) || built.some(([, bc, br]) => bc === c && br === r)) return 'That plot is taken.';
    const have = kind === 'treasury' ? 0 : mine.filter((x) => x.kind === kind && !sold.includes(x)).length + built.filter(([k2]) => k2 === kind).length;
    const cost = kind === 'treasury' ? treasuryCost(owned++) : kindCost(m, side, kind, have);
    if (cost > gold) return 'Not enough gold.';
    gold -= cost;
    built.push([kind, c, r, cost]);
  }
  return { gold, fix: !!o.fix, sold, built, ups, perk };
}

/** The income a side will have each round once these orders go (if they do). */
export function plannedIncome(s: MState, m: MMatch, side: Side, o: MOrder): number {
  const r = tryOrder(s, m, side, o);
  if (typeof r === 'string') return incomeOf(s, side);
  const of = (kind: BuildKind, spent: number) => (kind === 'treasury' ? MUSTER.treasury.income : postIncome({ spent }));
  let n = MUSTER.income;
  for (const b of s.buildings) {
    if (b.side !== side || r.sold.includes(b)) continue;
    n += of(b.kind, b.spent + r.ups.reduce((t, [x, cost]) => t + (x === b ? cost : 0), 0));
  }
  for (const [kind, , , cost] of r.built) n += of(kind, cost);
  return n;
}

/** The gold left after these orders, or why they don't go. */
export function plannedGold(s: MState, m: MMatch, side: Side, o: MOrder): string | number {
  const r = tryOrder(s, m, side, o);
  return typeof r === 'string' ? r : r.gold;
}

function spawn(s: MState, m: MMatch, b: Building, atLine: boolean): number {
  if (b.kind === 'treasury') return 0;
  const u = armyOf(m, b.side).units[b.kind];
  if (u.immobile) return 0; // A gun: it fights where it stands.
  const p = plotAt(b.side, b.c, b.r);
  const dir = b.side === 'a' ? 1 : -1;
  const front = frontOf(s, other(b.side));
  const foe = towersOf(s, other(b.side))[front] ?? castleOf(s, other(b.side));
  const mine = MUSTER.towers[frontOf(s, b.side)];
  // The round's first muster forms up at the line, as the yard is laid out (front plots in front); the second marches
  // up from its side's front tower (from its post, with none left). An Ambusher comes in behind their front, short of
  // their front tower; a Scout starts ahead of its own.
  let x = atLine ? s.line - dir * (MUSTER.form.gap + (MUSTER.cols - 1 - b.c) * MUSTER.form.rank) : mine ? (b.side === 'a' ? mine.at : MUSTER.w - mine.at) : p.x + dir * 1.5;
  let y = p.y;
  const r = rng(mix(m.seed, b.id * 131 + Math.round(s.fight.t * 10)));
  if (u.ambush) {
    x = s.line + dir * (MUSTER.ambush[0] + r() * (MUSTER.ambush[1] - MUSTER.ambush[0]));
    y = 2 + r() * (MUSTER.h - 4);
    if (front < MUSTER.towers.length) x = dir > 0 ? Math.min(x, foe.x - 3) : Math.max(x, foe.x + 3);
  } else if (u.scout) x += dir * MUSTER.scout;
  x = Math.min(MUSTER.w - 5, Math.max(5, x));
  const k = levelPower(u, b.lvl);
  const pk = fielded(u, s.perks[b.side], b.kind);
  const bounty = Math.round(postCost(u) * MUSTER.bounty.unit);
  // Home ground: an army fights harder for every inch of ground it has lost.
  const home = 1 + MUSTER.line.home * Math.max(0, b.side === 'a' ? MUSTER.w / 2 - s.line : s.line - MUSTER.w / 2);
  addAgent(s.fight, { side: b.side, u: pk.u, x, y, goal: { x: foe.x, y: foe.y }, sight: 9, bounty, brawler: closesIn(pk.u), power: k * home, max: u.size * u.tough * k * pk.hp * home });
  return bounty;
}

/** A side's militia, formed up ahead of its line (or at its front tower, for the round's later waves). */
function levy(s: MState, side: Side, atLine: boolean) {
  const L = MUSTER.levy;
  const u = made('Militia', { quality: L.quality, defense: L.defense, tough: 1, size: L.size, move: 6, guns: [weapon('Rifles', L.range, L.size), weapon('Blades', 0, L.size)] });
  const n = L.n + Math.floor(s.round / L.more);
  const dir = side === 'a' ? 1 : -1;
  const own = MUSTER.towers[frontOf(s, side)]?.at ?? MUSTER.from + MUSTER.cols * MUSTER.cell;
  const foe = towersOf(s, other(side))[frontOf(s, other(side))] ?? castleOf(s, other(side));
  const k = 1 + L.grow * s.round;
  for (let i = 0; i < n; i++) {
    addAgent(s.fight, {
      side, u, x: atLine ? s.line - dir * 1 : side === 'a' ? own + 2 : MUSTER.w - own - 2, y: (MUSTER.h * (i + 1)) / (n + 1), goal: { x: foe.x, y: foe.y }, sight: 9,
      bounty: L.gold, power: k, max: L.size * k, brawler: false,
    });
  }
}

/** The classes (archetype/filing.ts) that only fight in melee: Chargers, Reavers, Phantoms and Bulwarks. */
const MELEE_CLASSES = new Set<string>(['charger', 'reaver', 'phantom', 'bulwark']);

/** Whether a unit goes in to fight rather than stopping to shoot (it still fires on the way). */
export function closesIn(u: SkUnit): boolean {
  const melee = punch(u, true);
  if (melee <= 0) return false;
  if (u.role && MELEE_CLASSES.has(u.role)) return true;
  const guns = punch(u, false);
  if (melee >= guns) return true;
  const reach = u.guns.reduce((n, g) => (g.melee ? n : Math.max(n, g.range)), 0);
  return u.role !== 'artillery' && reach <= MUSTER.close.range && melee >= guns * MUSTER.close.share;
}

/** A unit as it takes this field: its cards, and a melee unit's extra wounds. */
function fielded(u: SkUnit, perks: Perk[], kind: number): { u: SkUnit; hp: number } {
  const pk = perked(u, perks, kind);
  const tough = u.role && MELEE_CLASSES.has(u.role) ? MUSTER.melee : 1;
  return { u: pk.u, hp: pk.hp * tough };
}

function build(s: MState, m: MMatch, side: Side, kind: BuildKind, c: number, r: number, spent: number) {
  const p = plotAt(side, c, r);
  let agent: Agent;
  let gun = false;
  if (kind === 'treasury') agent = addAgent(s.fight, { side, u: TREASURY, x: p.x, y: p.y, still: true, struct: true, r: 0.95, bounty: Math.round(spent * MUSTER.bounty.building) });
  else {
    const u = armyOf(m, side).units[kind];
    const pk = fielded(u, s.perks[side], kind);
    gun = !!u.immobile;
    agent = gun
      ? addAgent(s.fight, { side, u: pk.u, x: p.x, y: p.y, still: true, struct: true, guard: true, max: u.size * u.tough * MUSTER.dugIn * pk.hp, bounty: Math.round(spent * MUSTER.bounty.building) })
      : addAgent(s.fight, { side, u: postUnit(u, Math.round(MUSTER.post.hp + spent * MUSTER.post.perGold)), x: p.x, y: p.y, still: true, struct: true, r: 0.95, bounty: Math.round(spent * MUSTER.bounty.building) });
  }
  // Posts and treasuries stand behind the walls and can't be attacked; a gun can, once no standing tower covers it.
  // No building is in anyone's way, or a row of posts would wall off the castle from all who must touch it to hit it.
  agent.open = true;
  agent.safe = !gun || (towerOfPlot(c) ?? MUSTER.towers.length) > frontOf(s, side);
  // A new post musters soon after the round begins.
  s.buildings.push({ side, c, r, kind, spent, lvl: 0, id: agent.id, next: s.fight.t + 2, ...(gun ? { gun } : {}) });
}

export const MUSTER_RULES: ModeRules<MOrder, MState> = {
  start: () => {
    const fight = newFight();
    for (const side of ['a', 'b'] as Side[]) {
      const p = castleAt(side);
      addAgent(fight, { side, u: CASTLE, x: p.x, y: p.y, still: true, struct: true, r: MUSTER.castle.r, tag: -1, brawler: false, safe: true });
      MUSTER.towers.forEach((t, i) => addAgent(fight, {
        side, u: towerUnit(t), x: side === 'a' ? t.at : MUSTER.w - t.at, y: MUSTER.h / 2, still: true, struct: true, guard: true, r: MUSTER.gun.r, tag: -2 - i,
        brawler: false, safe: i > 0, power: t.power, bounty: t.gold,
      }));
    }
    return { round: 0, fight, repairs: { a: 0, b: 0 }, gold: { a: MUSTER.gold, b: MUSTER.gold }, buildings: [], castles: { a: MUSTER.castle.hp, b: MUSTER.castle.hp }, line: MUSTER.w / 2, perks: { a: [], b: [] }, offer: {} };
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
    if (r.fix) {
      const t = towersOf(s, side)[frontOf(s, side)];
      t.hp = Math.min(t.max, t.hp + t.max * MUSTER.repair.heal);
      s.repairs[side]++;
    }
    for (const [b, cost] of r.ups) {
      b.lvl++;
      b.spent += cost;
      // A gun levels where it stands: harder hits and more wounds, as a post's units get as they come out.
      const u = armyOf(m, side).units[b.kind as number];
      const a = u?.immobile ? s.fight.agents.find((x) => x.id === b.id) : undefined;
      if (a && !a.out) {
        const k = levelPower(u, b.lvl) / levelPower(u, b.lvl - 1);
        a.power = levelPower(u, b.lvl);
        a.max *= k;
        a.hp *= k;
      }
    }
    if (r.perk) {
      s.perks[side] = [...s.perks[side], r.perk];
      delete s.offer[side];
      // Guns already up take the card now (posts' units take it as they come out).
      const u = armyOf(m, side).units[r.perk.u];
      if (u?.immobile) {
        const before = fielded(u, s.perks[side].slice(0, -1), r.perk.u);
        const after = fielded(u, s.perks[side], r.perk.u);
        for (const b of s.buildings) {
          if (b.side !== side || b.kind !== r.perk.u) continue;
          const a = s.fight.agents.find((x) => x.id === b.id);
          if (!a || a.out) continue;
          a.u = after.u;
          a.max = (a.max / before.hp) * after.hp;
          a.hp = (a.hp / before.hp) * after.hp;
        }
      }
    }
    for (const [kind, c, row, cost] of r.built) build(s, m, side, kind, c, row, cost);
  },
  run(s, m): RoundRun {
    const f = s.fight;
    const end = f.t + MUSTER.roundTime;
    const earned0 = { ...f.earned };
    const forts = { a: towersOf(s, 'a'), b: towersOf(s, 'b') };
    const front0 = { a: firstUp(forts.a), b: firstUp(forts.b) };
    const front = { ...front0 };
    const walls0 = { a: wallsOf(s, 'a'), b: wallsOf(s, 'b') };
    const bounds = { w: MUSTER.w, h: MUSTER.h };
    let done = false;
    const over = () => castleOf(s, 'a').out || castleOf(s, 'b').out;
    f.fury = 1 + Math.max(0, s.round + 1 - MUSTER.fury.from) * MUSTER.fury.per;
    const start = f.t;
    const mustered = { a: 0, b: 0 };
    let waves = 0;
    // The towers' guns keep pace with the armies they face.
    for (const side of ['a', 'b'] as Side[]) forts[side].forEach((t, i) => { t.power = MUSTER.towers[i].power * (1 + MUSTER.gun.grow * s.round); });
    // How much of what a side mustered is still standing (by its worth).
    const left = (side: Side) => (mustered[side] ? f.agents.reduce((n, x) => n + (x.side === side && !x.out && !x.struct ? (x.bounty * x.hp) / x.max : 0), 0) / mustered[side] : 0);
    let clash: Record<Side, number> | undefined;
    const fielded0 = (side: Side) => f.agents.some((x) => x.side === side && !x.out && !x.struct);
    const tick = () => {
      if (f.t >= end - 1e-9 || over()) return false;
      // The clash at the line is judged when one side has nothing left on the field, or else as the reserves muster:
      // what each side still has standing then (so a winner that goes on to die at the walls still took the ground).
      if (!clash && f.t - start >= 3 && (f.t - start >= MUSTER.every - 1e-9 || !fielded0('a') || !fielded0('b'))) clash = { a: left('a'), b: left('b') };
      if (f.t - start >= 2 + waves * MUSTER.every - 1e-9) {
        for (const side of ['a', 'b'] as Side[]) {
          levy(s, side, waves === 0);
          mustered[side] += MUSTER.levy.gold * (MUSTER.levy.n + Math.floor(s.round / MUSTER.levy.more));
        }
        waves++;
      }
      for (const b of s.buildings) {
        if (f.t < b.next) continue;
        b.next += MUSTER.every;
        mustered[b.side] += spawn(s, m, b, f.t - start < MUSTER.every / 2);
      }
      stepFight(f, { ...bounds });
      // A tower down opens the ground behind it at once.
      for (const side of ['a', 'b'] as Side[]) {
        const now = firstUp(forts[side]);
        if (now === front[side]) continue;
        front[side] = now;
        openGround(s, side, now);
      }
      // Guns that fell are gone for good.
      for (let i = s.buildings.length - 1; i >= 0; i--) {
        const a = f.agents.find((x) => x.id === s.buildings[i].id);
        if (!a || a.out) s.buildings.splice(i, 1);
      }
      // The dead are dropped now and then, so long wars stay quick.
      if (f.agents.length > 120) f.agents = f.agents.filter((a) => !a.out || a.tag! < 0);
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
      // The line moves towards the side that had less of its army left standing after the clash, by up to `step` inches.
      clash ??= { a: left('a'), b: left('b') };
      const line0 = s.line;
      const fell = (side: Side) => MUSTER.towers.map((_, i) => i).filter((i) => i >= front0[side] && i < front[side]);
      const lim = lineLimits(s);
      s.line = Math.min(lim.max, Math.max(lim.min, s.line + MUSTER.line.step * (clash.a + clash.b > 0 ? (clash.a - clash.b) / (clash.a + clash.b) : 0)));
      s.last = { earned, lost: { a: walls0.a - wallsOf(s, 'a'), b: walls0.b - wallsOf(s, 'b') }, fell: { a: fell('a'), b: fell('b') }, moved: s.line - line0 };
      if (s.round % MUSTER.cardsEvery === 0 && !over()) {
        for (const side of ['a', 'b'] as Side[]) {
          const kinds = s.buildings.filter((b) => b.side === side && b.kind !== 'treasury').map((b) => b.kind as number);
          s.offer[side] = drawOffer(m.seed, 8000 + s.round * 3 + (side === 'a' ? 1 : 2), armyOf(m, side).units, kinds);
        }
      }
      // The armies stand down: each round is fought by what is mustered for it.
      for (const x of f.agents) if (!x.struct) x.out = true;
      f.agents = f.agents.filter((a) => !a.out || a.tag! < 0);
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
    if (s.round >= MUSTER.rounds) {
      // More towers standing; level, more walls left (towers and castle together); level again, more won in kills (by
      // their gold worth).
      const fa = frontOf(s, 'a');
      const fb = frontOf(s, 'b');
      if (fa !== fb) return fa < fb ? 'a' : 'b';
      const wa = wallsOf(s, 'a');
      const wb = wallsOf(s, 'b');
      if (wa !== wb) return wa > wb ? 'a' : 'b';
      const ka = s.fight.earned.a;
      const kb = s.fight.earned.b;
      return ka === kb ? 'draw' : ka > kb ? 'a' : 'b';
    }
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

/** The bot's orders: repairs to a tower about to go, a treasury or two early, then posts of its best-value units, front
 *  plots first, and guns beside its towers. */
export function musterBot(s: MState, m: MMatch, side: Side): MOrder {
  const units = armyOf(m, side).units;
  const r = rng(mix(m.seed, 700 + s.round * 17 + (side === 'a' ? 0 : 1)));
  let gold = s.gold[side];
  const o: MOrder = { b: [] };
  const posts = s.buildings.filter((b) => b.side === side && b.kind !== 'treasury').map((b) => b.kind as number);
  if (s.offer[side]?.length) o.card = botPick(s.offer[side]!, posts);
  const have = (k: number) => posts.filter((x) => x === k).length + o.b!.filter(([x]) => x === k).length;
  const taken = new Set(s.buildings.filter((b) => b.side === side).map((b) => b.c * 100 + b.r));
  const plots: [number, number][] = [];
  for (let c = MUSTER.cols - 1; c >= 0; c--) for (let row = 0; row < MUSTER.rows; row++) plots.push([c, row]);
  const mid = (row: number) => Math.abs(row - (MUSTER.rows - 1) / 2);
  // Guns go beside the front tower first, then the ones behind it.
  const nests: [number, number][] = [];
  for (let t = frontOf(s, side); t < MUSTER.towers.length; t++) nests.push([MUSTER.cols + t, 0], [MUSTER.cols + t, 1]);
  const fort = towersOf(s, side)[frontOf(s, side)];
  if (fort && fort.hp < fort.max * 0.5 && gold >= repairCost(s, side) * 2) {
    o.fix = true;
    gold -= repairCost(s, side);
  }
  const front = plots.sort((x, y) => y[0] - x[0] || mid(x[1]) - mid(y[1]));
  const back = [...front].reverse();
  const free = (list: [number, number][]) => list.find(([c, row]) => !taken.has(c * 100 + row));
  const treasuries = s.buildings.filter((b) => b.side === side && b.kind === 'treasury').length;
  const wantT = Math.min(4, 1 + (s.round >> 2));
  const ranked = units.map((u, i) => ({ u, i, v: value(u) * (0.75 + r() * 0.5) })).sort((x, y) => y.v - x.v);
  let t = treasuries;
  for (let guard = 0; guard < 30; guard++) {
    if (t < wantT && gold >= treasuryCost(t) && (s.round > 0 || t === 0)) {
      const p = free(back);
      if (!p) break;
      taken.add(p[0] * 100 + p[1]);
      o.b!.push([-1, p[0], p[1]]);
      gold -= treasuryCost(t);
      t++;
      continue;
    }
    const p = free(front);
    const extra = (b: Building) => (o.up ?? []).filter(([c, row]) => c === b.c && row === b.r).length;
    // What adds most for its gold: a new post (copies dearer each; it also adds income and a building to get through),
    // or the next level of one already up (its hits and its wounds both grow, so its worth grows by the square).
    const buy = !p ? undefined : ranked.map((x) => ({ ...x, cost: kindCost(m, side, x.i, have(x.i)) })).filter((x) => x.cost <= gold)
      .sort((x, y) => (y.v * postCost(y.u)) / y.cost - (x.v * postCost(x.u)) / x.cost)[0];
    {
      const worth = (b: Building, l: number) => levelPower(units[b.kind as number], l) ** 2;
      const up = s.buildings.filter((b) => b.side === side && b.kind !== 'treasury' && b.lvl + extra(b) < capOf(m, b) && upCostOf(m, b, extra(b)) <= gold)
        .map((b) => { const l = b.lvl + extra(b); const x = ranked.find((y) => y.i === b.kind)!; return { b, cost: upCostOf(m, b, extra(b)), per: (x.v * postCost(x.u) * (worth(b, l + 1) - worth(b, l))) / upCostOf(m, b, extra(b)) }; })
        .sort((x, y) => y.per - x.per)[0];
      if (up && (!buy || up.per > ((buy.v * postCost(buy.u)) / buy.cost) * 1.3)) {
        gold -= up.cost;
        (o.up ??= []).push([up.b.c, up.b.r]);
        continue;
      }
    }
    if (!buy || !p) break;
    const at = (buy.u.immobile && free(nests)) || p;
    taken.add(at[0] * 100 + at[1]);
    o.b!.push([buy.i, at[0], at[1]]);
    gold -= buy.cost;
  }
  return o;
}
