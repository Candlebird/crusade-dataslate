import type { SkUnit } from '../skirmish/army';
import { other, type Side } from '../skirmish/data';
import { mix, rng } from '../skirmish/math';
import { addAgent, newFight, stepFight, type Agent, type Fight } from './fight';
import { made, weapon, type ModeRules, type RoundRun, type VMatch } from './game';

// Bastion: lane defense. Each player holds a lane; between waves they spend gold putting their list's units on its
// grid (as many of each as they can pay for), upgrading them, and sending raiders into the other player's next wave,
// which raises their own income. Every wave comes down both lanes alike; what gets past the defenders costs lives.
// Defenders stand back up after each wave. The last player with lives left wins.

export const BASTION = {
  /** The lane, in inches: creeps come in at the top and leave at the bottom. */
  w: 16,
  h: 42,
  /** The build grid: `cols` × `rows` cells of `cell` inches, from `top` down. */
  cell: 2,
  cols: 8,
  rows: 12,
  top: 8,
  lives: 20,
  gold: 300,
  /** Gold after each wave (and before the first): base plus `per` a wave fought, plus what sends have added. */
  income: { base: 100, per: 12 },
  /** A defender: how far from its post it goes after creeps. Upgrades: how many, what each costs (of the unit's
   *  price), and how much harder and tougher each makes it. */
  leash: 7,
  upgrade: { max: 2, cost: 0.6, gain: 0.35 },
  /** Selling gives back this share of all that was spent on it. */
  refund: 0.5,
  /** A wave gives up after this many seconds: whatever is still in the lane gets through. */
  waveTime: 80,
  /** After this many waves, the one with more lives left wins. */
  waves: 30,
  /** Most sends one player may order in a wave. */
  maxSends: 8,
};

/** A kind of creep, at wave 1 strength: its stats, lives it costs if it gets through, and gold for killing it. */
interface Creep { u: SkUnit; leak: number; bounty: number }

const CREEPS: Record<string, Creep> = {
  grunt: { u: made('Grunt', { quality: 5, defense: 5, tough: 2, move: 6, guns: [weapon('Claws', 0, 2)] }), leak: 1, bounty: 3 },
  runner: { u: made('Runner', { quality: 5, defense: 6, tough: 1, move: 11, guns: [weapon('Fangs', 0, 2)] }), leak: 1, bounty: 3 },
  spitter: { u: made('Spitter', { quality: 5, defense: 5, tough: 2, move: 6, guns: [weapon('Spines', 12, 2), weapon('Claws', 0, 1)] }), leak: 1, bounty: 4 },
  brute: { u: made('Brute', { quality: 4, defense: 4, tough: 6, move: 5, guns: [weapon('Maul', 0, 3, { ap: 1 })] }), leak: 2, bounty: 9 },
  flyer: { u: made('Flyer', { quality: 5, defense: 5, tough: 2, move: 9, flying: true, guns: [weapon('Talons', 0, 2)] }), leak: 1, bounty: 4 },
  boss: { u: made('Warbeast', { quality: 3, defense: 3, tough: 36, move: 5, guns: [weapon('Crush', 0, 6, { ap: 2, deadly: 2 })] }), leak: 6, bounty: 45 },
  // Sent by players only.
  ogre: { u: made('Ogre', { quality: 4, defense: 4, tough: 9, move: 6, guns: [weapon('Club', 0, 4, { ap: 1 })] }), leak: 3, bounty: 10 },
  wyrm: { u: made('Wyrm', { quality: 4, defense: 4, tough: 14, move: 8, flying: true, guns: [weapon('Fire', 12, 3, { blast: 3 }), weapon('Jaws', 0, 3, { ap: 1 })] }), leak: 4, bounty: 16 },
};

/** What a player can send into the other's next wave: the price, the income it adds for good, and what comes. */
export const SENDS: { name: string; cost: number; income: number; kind: keyof typeof CREEPS; n: number }[] = [
  { name: 'Raiders', cost: 25, income: 2, kind: 'grunt', n: 3 },
  { name: 'Hounds', cost: 40, income: 3, kind: 'runner', n: 4 },
  { name: 'Spitters', cost: 50, income: 4, kind: 'spitter', n: 3 },
  { name: 'Ogre', cost: 80, income: 6, kind: 'ogre', n: 1 },
  { name: 'Wyrm', cost: 150, income: 11, kind: 'wyrm', n: 1 },
];

/** How much stronger creeps are at wave w (from 1), in wounds and in hitting power. */
export const strength = (w: number) => 1 + 0.17 * (w - 1) + 0.012 * (w - 1) * (w - 1);

/** Wave w (from 1): what comes, the same down both lanes. */
export function waveOf(seed: number, w: number): { kind: keyof typeof CREEPS; n: number }[] {
  if (w % 5 === 0) return [{ kind: 'boss', n: w >= 20 ? 2 : 1 }, { kind: 'grunt', n: 4 + (w >> 2) }];
  const themes: { kind: keyof typeof CREEPS; n: number }[][] = [
    [{ kind: 'grunt', n: 10 + (w >> 1) }],
    [{ kind: 'runner', n: 12 + (w >> 1) }],
    [{ kind: 'spitter', n: 7 + (w >> 2) }, { kind: 'grunt', n: 4 }],
    [{ kind: 'brute', n: 3 + (w >> 2) }, { kind: 'grunt', n: 4 }],
    [{ kind: 'flyer', n: 8 + (w >> 2) }],
    [{ kind: 'grunt', n: 5 }, { kind: 'spitter', n: 3 }, { kind: 'brute', n: 1 + (w >> 3) }, { kind: 'runner', n: 4 }],
  ];
  // The first waves ease in; then the seed picks.
  if (w <= 2) return themes[0];
  if (w === 3) return themes[1];
  return themes[Math.floor(rng(mix(seed, 101 + w))() * themes.length)];
}

export interface Def {
  /** Which of the player's list units. */
  u: number;
  c: number;
  r: number;
  lvl: number;
  /** Gold spent on it, for selling. */
  spent: number;
}

export interface BSide {
  lives: number;
  gold: number;
  /** Income added by sends, for good. */
  bonus: number;
  defs: Def[];
  /** Sends coming at this player in the next wave (SENDS indices), and those ordered against it this round. */
  incoming: number[];
  ordered: number[];
}

export interface BState {
  /** Waves fought. */
  wave: number;
  sides: Record<Side, BSide>;
  /** What the last wave did: lives lost and gold won, each side. */
  last?: { leaked: Record<Side, number>; earned: Record<Side, number> };
}

export interface BOrder {
  /** New defenders: [list unit, column, row]. */
  p?: [number, number, number][];
  /** Upgrades, by cell. */
  up?: [number, number][];
  /** Sold, by cell (done first). */
  sell?: [number, number][];
  /** Sends, by SENDS index. */
  send?: number[];
}

export type BMatch = VMatch<BOrder>;

/** What a list unit costs to put down. */
export const defCost = (u: Pick<SkUnit, 'points'>) => Math.max(20, Math.round(u.points));
export const upCost = (u: Pick<SkUnit, 'points'>) => Math.round(defCost(u) * BASTION.upgrade.cost);
export const incomeOf = (s: BState, side: Side) => BASTION.income.base + BASTION.income.per * s.wave + s.sides[side].bonus;

/** Centre of a build cell. */
export const cellAt = (c: number, r: number) => ({ x: c * BASTION.cell + BASTION.cell / 2, y: BASTION.top + r * BASTION.cell + BASTION.cell / 2 });
const inGrid = (c: number, r: number) => Number.isInteger(c) && Number.isInteger(r) && c >= 0 && r >= 0 && c < BASTION.cols && r < BASTION.rows;

const armyOf = (m: BMatch, side: Side) => (side === 'a' ? m.a : m.b!);

/** Work through an order on a copy of the side: the reason it fails, or the side after it. */
function tryOrder(side: BSide, units: SkUnit[], o: BOrder): string | BSide {
  const s: BSide = { ...side, defs: side.defs.map((d) => ({ ...d })), ordered: [...side.ordered], incoming: [...side.incoming] };
  const at = (c: number, r: number) => s.defs.findIndex((d) => d.c === c && d.r === r);
  for (const [c, r] of o.sell ?? []) {
    const i = at(c, r);
    if (i < 0) return 'Nothing there to sell.';
    s.gold += Math.floor(s.defs[i].spent * BASTION.refund);
    s.defs.splice(i, 1);
  }
  for (const [c, r] of o.up ?? []) {
    const d = s.defs[at(c, r)];
    if (!d) return 'Nothing there to upgrade.';
    if (d.lvl >= BASTION.upgrade.max) return 'That defender is fully upgraded.';
    const cost = upCost(units[d.u]);
    if (cost > s.gold) return 'Not enough gold.';
    s.gold -= cost;
    d.spent += cost;
    d.lvl++;
  }
  for (const [u, c, r] of o.p ?? []) {
    if (!units[u]) return "That unit isn't in your list.";
    if (!inGrid(c, r)) return 'Off the grid.';
    if (at(c, r) >= 0) return 'Something already stands there.';
    const cost = defCost(units[u]);
    if (cost > s.gold) return 'Not enough gold.';
    s.gold -= cost;
    s.defs.push({ u, c, r, lvl: 0, spent: cost });
  }
  const sends = o.send ?? [];
  if (sends.length > BASTION.maxSends) return `At most ${BASTION.maxSends} sends a wave.`;
  for (const k of sends) {
    const x = SENDS[k];
    if (!x) return 'No such send.';
    if (x.cost > s.gold) return 'Not enough gold.';
    s.gold -= x.cost;
    s.bonus += x.income;
  }
  return s;
}

/** A side after these orders (for showing a plan as it's made), or why they don't go. */
export function planned(s: BState, m: BMatch, side: Side, o: BOrder): string | BSide {
  return tryOrder(s.sides[side], armyOf(m, side).units, o);
}

/** A side's lane as the wave starts: its defenders at their posts and the creeps lined up above. */
export function laneFight(s: BState, m: BMatch, side: Side): Fight {
  const f = newFight();
  const units = armyOf(m, side).units;
  for (const d of s.sides[side].defs) {
    const u = units[d.u];
    const p = cellAt(d.c, d.r);
    const k = 1 + BASTION.upgrade.gain * d.lvl;
    addAgent(f, {
      side, u, x: p.x, y: p.y, max: u.size * u.tough * k, power: k, tag: d.c * 100 + d.r,
      ...(u.immobile ? { still: true } : { home: { x: p.x, y: p.y, leash: BASTION.leash } }),
    });
  }
  const w = s.wave + 1;
  const str = strength(w);
  const foe = other(side);
  const list = [...waveOf(m.seed, w), ...s.sides[side].incoming.map((k) => ({ kind: SENDS[k].kind, n: SENDS[k].n }))];
  const r = rng(mix(m.seed, 5000 + w * 7 + (side === 'a' ? 1 : 2)));
  let n = 0;
  for (const g of list) {
    const c = CREEPS[g.kind];
    for (let i = 0; i < g.n; i++) {
      const x = 1.5 + r() * (BASTION.w - 3);
      addAgent(f, {
        side: foe, u: c.u, x, y: -1.5, max: c.u.size * c.u.tough * str, power: str, goal: { x, y: BASTION.h + 3 },
        bounty: c.bounty, tag: c.leak, wait: n * 0.55, sight: 5,
      });
      n++;
    }
  }
  return f;
}

/** Whether a lane's wave is over: every creep dead or through, or out of time. */
const laneDone = (f: Fight, foe: Side) => f.t >= BASTION.waveTime || !f.agents.some((a) => a.side === foe && !a.out);

/** Creeps past the bottom get through: out, and their lives counted. */
function leaks(f: Fight, foe: Side): number {
  let n = 0;
  for (const a of f.agents) {
    if (a.side !== foe || a.out) continue;
    if (a.y >= BASTION.h) {
      a.out = true;
      n += a.tag ?? 1;
    }
  }
  return n;
}

export const BASTION_RULES: ModeRules<BOrder, BState> = {
  start: () => {
    const side = (): BSide => ({ lives: BASTION.lives, gold: BASTION.gold, bonus: 0, defs: [], incoming: [], ordered: [] });
    return { wave: 0, sides: { a: side(), b: side() } };
  },
  problem(s, m, side, o) {
    const r = tryOrder(s.sides[side], armyOf(m, side).units, o);
    return typeof r === 'string' ? r : undefined;
  },
  apply(s, m, side, o) {
    const r = tryOrder(s.sides[side], armyOf(m, side).units, o);
    if (typeof r === 'string') return; // Never sent (the cloud checks): skip it, so a replay can't break.
    s.sides[side] = r;
    s.sides[other(side)].ordered.push(...(o.send ?? []));
  },
  run(s, m): RoundRun {
    const fights = { a: laneFight(s, m, 'a'), b: laneFight(s, m, 'b') };
    const leaked = { a: 0, b: 0 };
    const bounds = { w: BASTION.w, h: BASTION.h + 6 };
    let done = false;
    const tick = () => {
      let going = false;
      for (const side of ['a', 'b'] as Side[]) {
        const f = fights[side];
        const foe = other(side);
        if (laneDone(f, foe)) continue;
        stepFight(f, bounds);
        leaked[side] += leaks(f, foe);
        if (laneDone(f, foe)) {
          // Out of time: whatever is still in the lane gets through.
          for (const a of f.agents) if (a.side === foe && !a.out) { a.out = true; leaked[side] += a.tag ?? 1; }
        } else going = true;
      }
      return going;
    };
    const settle = () => {
      if (done) return;
      done = true;
      s.wave++;
      for (const side of ['a', 'b'] as Side[]) {
        const p = s.sides[side];
        // Lives can go below 0: if both fall on the same wave, the one that fell less far wins.
        p.lives -= leaked[side];
        p.gold += fights[side].earned[side] + incomeOf(s, side);
        p.incoming = p.ordered;
        p.ordered = [];
      }
      s.last = { leaked: { ...leaked }, earned: { a: fights.a.earned.a, b: fights.b.earned.b } };
    };
    return {
      fights,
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
    const { a, b } = s.sides;
    if (a.lives <= 0 || b.lives <= 0 || s.wave >= BASTION.waves) {
      if (a.lives === b.lives) return 'draw';
      return a.lives > b.lives ? 'a' : 'b';
    }
    return undefined;
  },
  rounds: (s) => s.wave,
  bot: (s, m, side) => bastionBot(s, m, side),
};

/** How much a unit hurts per gold, roughly: what the bot buys. */
function value(u: SkUnit): number {
  let n = 0;
  for (const g of u.guns) n += g.attacks * (1 + g.ap * 0.25) * Math.max(1, g.blast * 0.6) * (g.melee ? 1 : 1.2);
  return (n * (7 - u.quality) * (u.size * u.tough) ** 0.5) / defCost(u);
}

/** The bot's orders: keep the lane filled front to back, then upgrade; once it's holding, send. */
export function bastionBot(s: BState, m: BMatch, side: Side): BOrder {
  const units = armyOf(m, side).units;
  const me = s.sides[side];
  const r = rng(mix(m.seed, 900 + s.wave * 13 + (side === 'a' ? 0 : 1)));
  let gold = me.gold;
  const o: BOrder = { p: [], up: [], send: [] };
  const taken = new Set(me.defs.map((d) => d.c * 100 + d.r));
  const ranked = units.map((u, i) => ({ u, i, v: value(u) * (0.8 + r() * 0.4) })).sort((x, y) => y.v - x.v);
  // Brawlers up front in the middle, shooters behind.
  const cells: [number, number][] = [];
  for (let row = 0; row < BASTION.rows; row++) for (let c = 0; c < BASTION.cols; c++) cells.push([c, row]);
  const midOut = (c: number) => Math.abs(c - (BASTION.cols - 1) / 2);
  const front = [...cells].sort((x, y) => x[1] - y[1] || midOut(x[0]) - midOut(y[0]));
  const back = [...cells].filter(([, row]) => row >= 3).sort((x, y) => x[1] - y[1] || midOut(x[0]) - midOut(y[0]));
  // Spend on sends once the lane is holding: at most a third of the gold.
  const lostLast = s.last?.leaked[side] ?? 0;
  const holding = s.wave >= 2 && lostLast === 0 && me.defs.length >= 4;
  let sendBudget = holding ? Math.floor(gold * (0.25 + r() * 0.15)) : 0;
  while (sendBudget > 0 && o.send!.length < BASTION.maxSends) {
    const options = SENDS.map((x, k) => ({ x, k })).filter(({ x }) => x.cost <= sendBudget);
    if (!options.length) break;
    const pick = options[Math.floor(r() * options.length)];
    o.send!.push(pick.k);
    sendBudget -= pick.x.cost;
    gold -= pick.x.cost;
  }
  for (let guard = 0; guard < 40; guard++) {
    const wantUp = me.defs.length + o.p!.length >= 10 && r() < 0.5;
    if (wantUp) {
      const d = me.defs.find((x) => x.lvl + o.up!.filter(([c, rr]) => c === x.c && rr === x.r).length < BASTION.upgrade.max && upCost(units[x.u]) <= gold);
      if (d) {
        o.up!.push([d.c, d.r]);
        gold -= upCost(units[d.u]);
        continue;
      }
    }
    const buy = ranked.find((x) => defCost(x.u) <= gold);
    if (!buy) break;
    const list = buy.u.guns.some((g) => !g.melee && g.range >= 12) && !(buy.u.guns.some((g) => g.melee) && value(buy.u) > 0 && buy.u.tough >= 3) ? back : front;
    const cell = list.find(([c, row]) => !taken.has(c * 100 + row)) ?? cells.find(([c, row]) => !taken.has(c * 100 + row));
    if (!cell) break;
    taken.add(cell[0] * 100 + cell[1]);
    o.p!.push([buy.i, cell[0], cell[1]]);
    gold -= defCost(buy.u);
  }
  return o;
}

/** Ids for drawing: whether an agent is one of a lane's defenders. */
export const isDefender = (a: Agent, side: Side) => a.side === side;
