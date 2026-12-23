import type { SkUnit } from '../skirmish/army';
import { other, type Side } from '../skirmish/data';
import { mix, rng } from '../skirmish/math';
import { addAgent, newFight, stepFight, type Agent, type Fight } from './fight';
import { made, weapon, type ModeRules, type RoundRun, type VMatch } from './game';
import { GROWTH, copyCost, drawOffer, levelCap, levelPower, perked, type Perk } from './growth';
import { closesIn } from './muster';

// Bastion: lane defense. Each player holds a lane; between waves they spend gold putting their list's units on its
// grid (as many of each as they can pay for), upgrading them, and sending raiders into the other player's next wave,
// which raises their own income. Every wave comes down both lanes alike, and the two lanes are a tug of war over
// ground: the lane that deals with its wave sooner takes some, and what gets past the defenders gives it up.
// Defenders stand back up after each wave. Out of ground, or behind after the last wave, loses.
// What a unit costs is settled by a trial in a lane of its own (`trial`), not by its points alone: a lane asks other
// things of a unit than the tabletop does, and points left some units a bargain and others dead weight.

export const BASTION = {
  /** The lane, in inches: creeps come in at the top and leave at the bottom. */
  w: 16,
  h: 42,
  /** The build grid: `cols` × `rows` cells of `cell` inches, from `top` down. */
  cell: 2,
  cols: 8,
  rows: 12,
  top: 8,
  /** A tug of war over ground: each player starts with `ground`, and what one loses the other takes. */
  ground: 100,
  /** What rides on a wave: `wave` ground (`boss` with a warbeast in it), and `grow` more of that for each wave before
   *  it, so the war comes to a head.
   *  - The race: the lane that finishes its wave sooner takes `race` of the stake, times how much sooner (the gap
   *    between the two times over their sum).
   *  - Leaks: a wave that gets through whole gives up the whole stake, shared among its creeps by their weight (a
   *    swarm of forty is worth what ten grunts are); a sent creep costs `sent` times its weight on top. Rounded to
   *    whole ground, and never to none. */
  stake: { wave: 30, boss: 45, sent: 2.5, grow: 0.07, race: 0.6 },
  /** Rallying: after each wave the player behind gets this much gold for each point of ground they are behind by. */
  rally: 0.3,
  /** How hard the waves press.
   *  - From wave `from` on, an ordinary wave brings `crowd` times as many.
   *  - Every creep but a warbeast is `base` plus `per` a wave times as strong as `strength` makes it, and `kind` times
   *    that again, growing in over the first `ramp` waves: light creeps fell to any lane at all, so only the brutes and
   *    warbeasts ever decided anything.
   *  - A warbeast is `boss[k]` times `strength` at the k-th boss wave: the first is a test, the last a wall. */
  creeps: {
    from: 4, crowd: 1.5, base: 1.15, per: 0.012, boss: [0.65, 0.7, 0.75, 0.85], ramp: 8,
    kind: { grunt: 2.2, runner: 3, swarm: 2.8, flyer: 2.5, spitter: 1.9, brute: 0.85 } as Record<string, number>,
  },
  gold: 420,
  /** Gold after each wave (and before the first): base plus `per` a wave fought, plus what sends have added. */
  income: { base: 100, per: 12 },
  /** A defender: how far from its post it goes after creeps. Its levels, copies and cards: growth.ts. */
  leash: 7,
  /** What all of a unit's levels cost together, in times its price: the same for a cheap unit with few levels as for a
   *  dear one with many, since both ladders end at the same strength. */
  ladder: 1.7,
  /** Each copy of a unit costs more than the last (GROWTH.copy), in full from this price on; a cheaper unit's step is
   *  smaller in proportion, as it takes many of it to be worth what one dear unit is. */
  copyFull: 200,
  /** Each player picks a card after every this many waves (the boss waves). */
  cardsEvery: 5,
  /** A volley's spare hits go on to other creeps within this many inches of its target (fight.ts `spill`). */
  spill: 3,
  /** Selling gives back this share of all that was spent on it. */
  refund: 0.5,
  /** A wave gives up after this many seconds: whatever is still in the lane gets through. */
  waveTime: 80,
  /** After this many waves, the one holding more ground wins. */
  waves: 20,
  /** What a unit costs. Its points up to `from` and `past` of a gold piece for each point beyond, times how it did in the
   *  trial: `par` there costs just that, and a unit that did better or worse costs more or less by `worth` of the
   *  difference, within `least` and `most`. A unit that goes in to fight by hand costs `melee` of that, or `bare` if it
   *  has no gun at all, as it meets fewer of the creeps than a gun covering the lane does. Never above `top`, so every
   *  unit can be the first one bought. */
  price: { from: 150, past: 0.8, worth: 0.85, par: 0.5, least: 0.3, most: 2, top: 420, melee: 0.92, bare: 0.8 },
  /** The trial: `gold` worth of a unit (by its points) alone in a lane, against each of these waves in turn (how many of
   *  the kind come, and how strong). Fought with each amount of gold, and the average taken, so one lucky fight sets no
   *  price. */
  trial: { gold: [300, 450, 650], waves: { grunt: [14, 5], swarm: [30, 6], brute: [5, 2.3], flyer: [11, 5.5], boss: [1, 1.8] } as Record<string, [number, number]> },
  /** Most sends one player may order in a wave. */
  maxSends: 8,
  /** Sends: the share of a send's price added to the sender's income for good, and the share of a creep's usual bounty
   *  the other player gets for killing a sent one. */
  send: { income: 0.12, bounty: 0.5 },
};

/** A kind of creep, at wave 1 strength: its stats, its weight in the ground its wave costs (BASTION.stake), gold for killing it, seconds
 *  between its arrivals (a swarm comes packed), and what beats it (shown with the wave, as Legion TD shows its next
 *  wave: knowing what comes is what makes building for it a choice). */
interface Creep { u: SkUnit; leak: number; bounty: number; gap?: number; counter?: string }

const CREEPS: Record<string, Creep> = {
  grunt: { u: made('Grunt', { quality: 5, defense: 5, tough: 2, move: 6, guns: [weapon('Claws', 0, 2)] }), leak: 1, bounty: 3 },
  runner: { u: made('Runner', { quality: 5, defense: 6, tough: 1, move: 11, guns: [weapon('Fangs', 0, 2)] }), leak: 1, bounty: 3 },
  spitter: { u: made('Spitter', { quality: 5, defense: 5, tough: 2, move: 6, guns: [weapon('Spines', 12, 2), weapon('Claws', 0, 1)] }), leak: 1, bounty: 4 },
  brute: { u: made('Armoured brute', { quality: 4, defense: 2, tough: 5, move: 5, guns: [weapon('Maul', 0, 3, { ap: 1 })] }), leak: 2, bounty: 10, counter: 'Defense 2+: bring AP' },
  swarm: { u: made('Swarmling', { quality: 6, defense: 6, tough: 1, move: 7, guns: [weapon('Bite', 0, 1)] }), leak: 1, bounty: 1, gap: 0.18, counter: 'packed bodies: bring Blast' },
  flyer: { u: made('Flyer', { quality: 5, defense: 5, tough: 2, move: 9, flying: true, guns: [weapon('Talons', 0, 2)] }), leak: 1, bounty: 4, counter: 'flies over blockers: bring guns' },
  boss: { u: made('Warbeast', { quality: 3, defense: 3, tough: 36, move: 5, guns: [weapon('Crush', 0, 6, { ap: 2, deadly: 2 })] }), leak: 6, bounty: 45, counter: 'Tough 36: bring Deadly' },
  // Sent by players only.
  ogre: { u: made('Ogre', { quality: 4, defense: 4, tough: 9, move: 6, guns: [weapon('Club', 0, 4, { ap: 1 })] }), leak: 3, bounty: 10 },
  wyrm: { u: made('Wyrm', { quality: 4, defense: 4, tough: 14, move: 8, flying: true, guns: [weapon('Fire', 12, 3, { blast: 3 }), weapon('Jaws', 0, 3, { ap: 1 })] }), leak: 4, bounty: 16 },
};

/** What a player can send into the other's next wave: the price, the income it adds for good, and what comes. */
export const SENDS: { name: string; cost: number; kind: keyof typeof CREEPS; n: number }[] = [
  { name: 'Raiders', cost: 25, kind: 'grunt', n: 3 },
  { name: 'Hounds', cost: 40, kind: 'runner', n: 4 },
  { name: 'Spitters', cost: 50, kind: 'spitter', n: 3 },
  { name: 'Ogre', cost: 80, kind: 'ogre', n: 1 },
  { name: 'Wyrm', cost: 150, kind: 'wyrm', n: 1 },
];
/** Sent creeps' stat lines: the wave's own, under the send's name, so they can be told apart in the lane. */
const SENT: SkUnit[] = SENDS.map((x) => ({ ...CREEPS[x.kind].u, name: x.name }));
/** Whether a creep was sent by the other player. */
export const isSent = (a: Pick<Agent, 'u'>) => SENT.includes(a.u);
/** Which kind of creep an agent is; undefined for a defender. */
export const kindOf = (a: Pick<Agent, 'u'>): string | undefined => {
  const k = SENT.indexOf(a.u);
  return k >= 0 ? SENDS[k].kind : Object.keys(CREEPS).find((x) => CREEPS[x].u === a.u);
};

/** How much stronger creeps are at wave w (from 1), in wounds and in hitting power. */
export const strength = (w: number) => 1 + 0.17 * (w - 1) + 0.012 * (w - 1) * (w - 1);
/** How strong a creep of this kind is at wave w: `strength`, and BASTION.creeps on top. */
const creepStrength = (kind: string, w: number) => strength(w) * (kind === 'boss'
  ? BASTION.creeps.boss[Math.min(BASTION.creeps.boss.length, Math.max(1, Math.floor(w / BASTION.cardsEvery))) - 1]
  : (BASTION.creeps.base + BASTION.creeps.per * w) * (1 + ((BASTION.creeps.kind[kind] ?? 1) - 1) * Math.min(1, w / BASTION.creeps.ramp)));

/** What send k costs to join wave w: its price grows with the waves' strength, as what it sends does. */
export const sendCost = (k: number, w: number) => Math.round((SENDS[k].cost * strength(w)) / 5) * 5;

/** What send k adds to its sender's income for good, ordered for wave w. */
export const sendIncome = (k: number, w: number) => Math.max(1, Math.round(sendCost(k, w) * BASTION.send.income));

/** Wave w (from 1): what comes, the same down both lanes. */
export function waveOf(seed: number, w: number): { kind: keyof typeof CREEPS; n: number }[] {
  if (w % BASTION.cardsEvery === 0) return [{ kind: 'boss', n: 1 }, { kind: 'grunt', n: 4 + (w >> 2) }];
  const themes: { kind: keyof typeof CREEPS; n: number }[][] = [
    [{ kind: 'grunt', n: 10 + (w >> 1) }],
    [{ kind: 'runner', n: 12 + (w >> 1) }],
    [{ kind: 'spitter', n: 7 + (w >> 2) }, { kind: 'grunt', n: 4 }],
    [{ kind: 'brute', n: 3 + (w >> 2) }, { kind: 'grunt', n: 4 }],
    [{ kind: 'flyer', n: 8 + (w >> 2) }],
    [{ kind: 'swarm', n: 22 + w }],
    [{ kind: 'grunt', n: 5 }, { kind: 'spitter', n: 3 }, { kind: 'brute', n: 1 + (w >> 3) }, { kind: 'runner', n: 4 }],
  ];
  // The first waves ease in; then the seed picks.
  if (w <= 2) return themes[0];
  if (w === 3) return themes[1];
  if (w >= BASTION.creeps.from) for (const t of themes) for (const g of t) g.n = Math.round(g.n * BASTION.creeps.crowd);
  return themes[Math.floor(rng(mix(seed, 101 + w))() * themes.length)];
}

/** One kind of creep in a wave to come. */
export interface Coming { kind: string; name: string; n: number; counter?: string; sent?: boolean }

/** What wave w brings, for showing: each kind's name, how many, and what beats it. */
export function wavePreview(seed: number, w: number, sends: number[] = []): Coming[] {
  const out: Coming[] = waveOf(seed, w).map((g) => ({ kind: g.kind, name: CREEPS[g.kind].u.name, n: g.n, counter: CREEPS[g.kind].counter }));
  for (const k of sends) {
    const x = SENDS[k];
    const have = out.find((o) => o.sent && o.name === x.name);
    if (have) have.n += x.n;
    else out.push({ kind: x.kind, name: x.name, n: x.n, counter: CREEPS[x.kind].counter, sent: true });
  }
  return out;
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
  /** Ground held (the two always add up to twice BASTION.ground). */
  ground: number;
  gold: number;
  /** Income added by sends, for good. */
  bonus: number;
  defs: Def[];
  /** Sends coming at this player in the next wave (SENDS indices), and those ordered against it this round. */
  incoming: number[];
  ordered: number[];
  /** Cards taken, and the three on offer (picked with the next orders). */
  perks: Perk[];
  offer?: Perk[];
}

export interface BState {
  /** Waves fought. */
  wave: number;
  sides: Record<Side, BSide>;
  /** What the last wave did: ground given up to leaks and gold won, each side; seconds each lane took; ground a took
   *  from b in all (negative: gave up), and how much of that by finishing sooner; the rallying gold paid; and how many
   *  creeps of each name got through each lane. */
  last?: { race: number; through: Record<Side, Record<string, number>>; leaked: Record<Side, number>; earned: Record<Side, number>; time: Record<Side, number>; moved: number; rally: Record<Side, number> };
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
  /** The card picked from those on offer. */
  card?: number;
}

export type BMatch = VMatch<BOrder>;

/** What a list unit costs to put down. */
export function defCost(u: SkUnit): number {
  const P = BASTION.price;
  const t = trial(u, [], 0);
  const kinds = Object.keys(t);
  const v = kinds.reduce((n, k) => n + t[k], 0) / kinds.length;
  const by = Math.min(P.most, Math.max(P.least, 1 + P.worth * (v / P.par - 1))) * (!closesIn(u) ? 1 : u.guns.some((g) => !g.melee) ? P.melee : P.bare);
  return Math.min(P.top, Math.max(20, Math.round((byPoints(u) * by) / 5) * 5));
}
/** What it would cost by its points alone. */
const byPoints = (u: Pick<SkUnit, 'points'>) => Math.min(u.points, BASTION.price.from) + BASTION.price.past * Math.max(0, u.points - BASTION.price.from);
/** What a defender's next level costs. */
export function upCost(u: SkUnit, lvl: number): number {
  let all = 0;
  for (let i = 0; i < levelCap(u); i++) all += GROWTH.levels.growth ** i;
  return Math.round((defCost(u) * BASTION.ladder * GROWTH.levels.growth ** lvl) / all);
}
/** What one more of a unit costs with `have` already in the lane. */
export const placeCost = (u: SkUnit, have: number) => copyCost(defCost(u), have * Math.min(1, defCost(u) / BASTION.copyFull));
export const incomeOf = (s: BState, side: Side) => BASTION.income.base + BASTION.income.per * s.wave + s.sides[side].bonus;

/** Centre of a build cell. */
export const cellAt = (c: number, r: number) => ({ x: c * BASTION.cell + BASTION.cell / 2, y: BASTION.top + r * BASTION.cell + BASTION.cell / 2 });
const inGrid = (c: number, r: number) => Number.isInteger(c) && Number.isInteger(r) && c >= 0 && r >= 0 && c < BASTION.cols && r < BASTION.rows;

const armyOf = (m: BMatch, side: Side) => (side === 'a' ? m.a : m.b!);

/** Work through an order on a copy of the side: the reason it fails, or the side after it. */
function tryOrder(side: BSide, units: SkUnit[], o: BOrder, w: number): string | BSide {
  const s: BSide = { ...side, defs: side.defs.map((d) => ({ ...d })), ordered: [...side.ordered], incoming: [...side.incoming], perks: [...side.perks] };
  if (side.offer?.length) {
    if (o.card === undefined) return 'Pick a card first.';
    const p = side.offer[o.card];
    if (!p) return 'No such card.';
    s.perks.push(p);
    s.offer = undefined;
  } else if (o.card !== undefined) return 'There is no card to pick.';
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
    if (d.lvl >= levelCap(units[d.u])) return 'That defender is at its top level.';
    const cost = upCost(units[d.u], d.lvl);
    if (cost > s.gold) return 'Not enough gold.';
    s.gold -= cost;
    d.spent += cost;
    d.lvl++;
  }
  for (const [u, c, r] of o.p ?? []) {
    if (!units[u]) return "That unit isn't in your list.";
    if (!inGrid(c, r)) return 'Off the grid.';
    if (at(c, r) >= 0) return 'Something already stands there.';
    const cost = placeCost(units[u], s.defs.filter((d) => d.u === u).length);
    if (cost > s.gold) return 'Not enough gold.';
    s.gold -= cost;
    s.defs.push({ u, c, r, lvl: 0, spent: cost });
  }
  const sends = o.send ?? [];
  if (sends.length > BASTION.maxSends) return `At most ${BASTION.maxSends} sends a wave.`;
  // They come with the wave after this one, and there is none.
  if (sends.length && w >= BASTION.waves) return 'Too late to send: this is the last wave.';
  for (const k of sends) {
    const x = SENDS[k];
    if (!x) return 'No such send.';
    const cost = sendCost(k, w);
    if (cost > s.gold) return 'Not enough gold.';
    s.gold -= cost;
    s.bonus += sendIncome(k, w);
  }
  return s;
}

/** A side after these orders (for showing a plan as it's made), or why they don't go. */
export function planned(s: BState, m: BMatch, side: Side, o: BOrder): string | BSide {
  return tryOrder(s.sides[side], armyOf(m, side).units, o, s.wave + 1);
}

/** A defender at its post: `k` times its strength, and `hp` times its wounds on top. */
function post(f: Fight, side: Side, u: SkUnit, hp: number, k: number, p: { x: number; y: number }) {
  addAgent(f, {
    side, u, x: p.x, y: p.y, max: u.size * u.tough * k * hp, power: k, brawler: closesIn(u),
    ...(u.immobile ? { still: true } : { home: { x: p.x, y: p.y, leash: BASTION.leash } }),
  });
}

/** A side's lane as the wave starts: its defenders at their posts and the creeps lined up above. */
export function laneFight(s: BState, m: BMatch, side: Side): Fight {
  const f: Fight = { ...newFight(), spill: BASTION.spill };
  const units = armyOf(m, side).units;
  for (const d of s.sides[side].defs) {
    const { u, hp } = perked(units[d.u], s.sides[side].perks, d.u);
    post(f, side, u, hp, levelPower(u, d.lvl), cellAt(d.c, d.r));
  }
  const w = s.wave + 1;
  const foe = other(side);
  const wave = waveOf(m.seed, w);
  // Each wave creep's share of the ground riding on the wave (before `grow`); a sent creep's own.
  const share = (wave.some((g) => g.kind === 'boss') ? BASTION.stake.boss : BASTION.stake.wave) / wave.reduce((t, g) => t + CREEPS[g.kind].leak * g.n, 0);
  const list = [
    ...wave.map((g) => ({ ...g, u: CREEPS[g.kind].u, per: share, pays: 1 })),
    ...s.sides[side].incoming.map((k) => ({ kind: SENDS[k].kind, n: SENDS[k].n, u: SENT[k], per: BASTION.stake.sent, pays: BASTION.send.bounty })),
  ];
  // The same places for both lanes, so neither gets the easier wave.
  const r = rng(mix(m.seed, 5000 + w * 7));
  let at = 0;
  for (const g of list) {
    const c = CREEPS[g.kind];
    for (let i = 0; i < g.n; i++) {
      const x = 1.5 + r() * (BASTION.w - 3);
      addAgent(f, {
        side: foe, u: g.u, x, y: -1.5, max: c.u.size * c.u.tough * creepStrength(g.kind, w), power: creepStrength(g.kind, w), goal: { x, y: BASTION.h + 3 },
        bounty: Math.round(c.bounty * g.pays), tag: c.leak * g.per, wait: at, sight: 5,
      });
      at += c.gap ?? 0.55;
    }
  }
  return f;
}

/** Whether a lane's wave is over: every creep dead or through, or out of time. */
const laneDone = (f: Fight, foe: Side) => f.t >= BASTION.waveTime || !f.agents.some((a) => a.side === foe && !a.out);

/** A creep gets through: out and counted. What it takes of the stake: its share, for as much of it as is left standing,
 *  so wounding a warbeast is worth something even when it isn't brought down. */
function pass(a: Agent, through: Record<string, number>): number {
  a.out = true;
  through[a.u.name] = (through[a.u.name] ?? 0) + 1;
  return ((a.tag ?? 1) * a.hp) / a.max;
}

/** Creeps past the bottom get through: out, and their share of the stake counted. */
function leaks(f: Fight, foe: Side, through: Record<string, number>): number {
  let n = 0;
  for (const a of f.agents) if (a.side === foe && !a.out && a.y >= BASTION.h) n += pass(a, through);
  return n;
}

export const BASTION_RULES: ModeRules<BOrder, BState> = {
  start: () => {
    const side = (): BSide => ({ ground: BASTION.ground, gold: BASTION.gold, bonus: 0, defs: [], incoming: [], ordered: [], perks: [] });
    return { wave: 0, sides: { a: side(), b: side() } };
  },
  problem(s, m, side, o) {
    const r = tryOrder(s.sides[side], armyOf(m, side).units, o, s.wave + 1);
    return typeof r === 'string' ? r : undefined;
  },
  apply(s, m, side, o) {
    const r = tryOrder(s.sides[side], armyOf(m, side).units, o, s.wave + 1);
    if (typeof r === 'string') return; // Never sent (the cloud checks): skip it, so a replay can't break.
    s.sides[side] = r;
    s.sides[other(side)].ordered.push(...(o.send ?? []));
  },
  run(s, m): RoundRun {
    const fights = { a: laneFight(s, m, 'a'), b: laneFight(s, m, 'b') };
    const leaked = { a: 0, b: 0 };
    const through: Record<Side, Record<string, number>> = { a: {}, b: {} };
    const bounds = { w: BASTION.w, h: BASTION.h + 6 };
    let done = false;
    const tick = () => {
      let going = false;
      for (const side of ['a', 'b'] as Side[]) {
        const f = fights[side];
        const foe = other(side);
        if (laneDone(f, foe)) continue;
        stepFight(f, bounds);
        leaked[side] += leaks(f, foe, through[side]);
        if (laneDone(f, foe)) {
          // Out of time: whatever is still in the lane gets through.
          for (const a of f.agents) if (a.side === foe && !a.out) leaked[side] += pass(a, through[side]);
        } else going = true;
      }
      return going;
    };
    const settle = () => {
      if (done) return;
      done = true;
      s.wave++;
      const grow = 1 + BASTION.stake.grow * (s.wave - 1);
      const stake = (s.wave % BASTION.cardsEvery === 0 ? BASTION.stake.boss : BASTION.stake.wave) * grow;
      for (const side of ['a', 'b'] as Side[]) {
        const p = s.sides[side];
        leaked[side] = leaked[side] > 1e-9 ? Math.max(1, Math.round(leaked[side] * grow)) : 0;
        p.gold += fights[side].earned[side] + incomeOf(s, side);
        p.incoming = p.ordered;
        p.ordered = [];
        if (s.wave % BASTION.cardsEvery === 0 && s.wave < BASTION.waves) {
          p.offer = drawOffer(m.seed, 7000 + s.wave * 3 + (side === 'a' ? 1 : 2), armyOf(m, side).units, p.defs.map((d) => d.u));
        }
      }
      // The tug: the sooner lane takes its share of the stake, and each gives up what it let through.
      const time = { a: fights.a.t, b: fights.b.t };
      const race = Math.round(stake * BASTION.stake.race * ((time.b - time.a) / (time.a + time.b)));
      const moved = race + leaked.b - leaked.a;
      s.sides.a.ground += moved;
      s.sides.b.ground -= moved;
      // Rallying: gold for the one behind.
      const rally = { a: 0, b: 0 };
      const behind: Side = s.sides.a.ground < s.sides.b.ground ? 'a' : 'b';
      rally[behind] = Math.round((Math.abs(s.sides.a.ground - s.sides.b.ground) / 2) * BASTION.rally);
      s.sides[behind].gold += rally[behind];
      s.last = { leaked: { ...leaked }, earned: { a: fights.a.earned.a, b: fights.b.earned.b }, time, moved, race, through, rally };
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
    if (a.ground <= 0 || b.ground <= 0 || s.wave >= BASTION.waves) {
      if (a.ground === b.ground) return 'draw';
      return a.ground > b.ground ? 'a' : 'b';
    }
    return undefined;
  },
  rounds: (s) => s.wave,
  bot: (s, m, side) => bastionBot(s, m, side),
  // Every trial the bot will look at: its units with their cards, and each card on offer.
  warm: (s, m, side) => {
    const units = armyOf(m, side).units;
    const { perks, offer } = s.sides[side];
    const all: [number, Perk[]][] = units.map((_, i) => [i, perks]);
    for (const p of offer ?? []) all.push([p.u, [...perks, p]]);
    const next = all.find(([i, with_]) => !tried.has(trialKey(units[i], with_, i)));
    if (next) trial(units[next[0]], next[1], next[0]);
    return !!next;
  },
};

/** Trials already run, by what the unit is and its cards. By content, as a match read again from the cloud brings new
 *  copies of the same units; each copy's text is kept, since prices are asked for all the time. */
const tried = new Map<string, Record<string, number>>();
const texts = new WeakMap<SkUnit, string>();
function textOf(u: SkUnit): string {
  let t = texts.get(u);
  if (!t) texts.set(u, (t = JSON.stringify(u)));
  return t;
}

const trialKey = (u: SkUnit, perks: Perk[], index: number) => textOf(u) + JSON.stringify(perks.filter((p) => p.u === index));

/** Whether a unit's price is known already. Working one out takes a moment on a phone. */
export const isPriced = (u: SkUnit) => tried.has(trialKey(u, [], 0));

/** How a unit does against each kind of creep, for its price: the share of a wave that so much gold of it (`trial.gold`) brings
 *  down by itself, fought out in a lane of its own. Better than any sum over its weapons: reach, class and speed all count. */
export function trial(base: SkUnit, perks: Perk[], index: number): Record<string, number> {
  const key = trialKey(base, perks, index);
  const was = tried.get(key);
  if (was) return was;
  const { u, hp } = perked(base, perks.filter((p) => p.u === index), index);
  const price = Math.max(20, byPoints(u));
  const row = closesIn(u) ? 2 : 5;
  const out: Record<string, number> = {};
  for (const kind of Object.keys(BASTION.trial.waves)) {
    out[kind] = 0;
    const [count, k] = BASTION.trial.waves[kind];
    // The swarm is fought once: thirty bodies already even the luck out, and they are the slowest of all to work through.
    const golds = count >= 30 ? [BASTION.trial.gold[1]] : BASTION.trial.gold;
    golds.forEach((gold, go) => {
      const n = Math.min(12, Math.max(1, Math.round(gold / price)));
      // Rounded to whole copies: each is made as strong as it takes to be worth the same gold as any other unit's.
      const even = gold / (n * price);
      const f: Fight = { ...newFight(), spill: BASTION.spill };
      for (let i = 0; i < n; i++) post(f, 'a', u, hp, even, cellAt(MID_OUT[i % 6], row + 2 * Math.floor(i / 6)));
      const c = CREEPS[kind];
      for (let i = 0; i < count; i++) {
        const x = 2 + ((i * 5 + go * 3) % 13);
        addAgent(f, { side: 'b', u: c.u, x, y: -1.5, max: c.u.size * c.u.tough * k, power: k, goal: { x, y: BASTION.h + 3 }, wait: i * (c.gap ?? 0.55), sight: 5 });
      }
      while (!laneDone(f, 'b')) {
        stepFight(f, { w: BASTION.w, h: BASTION.h + 6 });
        leaks(f, 'b', {});
      }
      const creeps = f.agents.filter((a) => a.side === 'b');
      const beaten = creeps.reduce((t, a) => t + 1 - Math.max(0, a.hp) / a.max, 0) / creeps.length;
      // A whole wave beaten is worth more the sooner it was: that is what takes ground.
      out[kind] += (beaten * (1 + 10 / f.t)) / golds.length;
    });
  }
  tried.set(key, out);
  return out;
}
/** Columns from the middle of the lane out. */
const MID_OUT = Array.from({ length: BASTION.cols }, (_, c) => c).sort((a, b) => Math.abs(a - (BASTION.cols - 1) / 2) - Math.abs(b - (BASTION.cols - 1) / 2));

/** Every cell of the grid, the best for this unit first: the middle columns, brawlers a row ahead of guns, a few rows down
 *  the lane, where the guns beside and behind them can reach what they hold up. The bot places by it, and "Place it for me". */
export function goodCells(u: SkUnit): [number, number][] {
  const row = closesIn(u) ? 6 : 7;
  const midOut = (c: number) => Math.abs(c - (BASTION.cols - 1) / 2);
  const down = (r: number) => (r < row ? 100 - r : r);
  const cells: [number, number][] = [];
  for (let r = 0; r < BASTION.rows; r++) for (let c = 0; c < BASTION.cols; c++) cells.push([c, r]);
  return cells.sort((x, y) => down(x[1]) - down(y[1]) || midOut(x[0]) - midOut(y[0]));
}

/** What a wave has riding on it, in ground. */
export const stakeOf = (w: number) => Math.round((w % BASTION.cardsEvery === 0 ? BASTION.stake.boss : BASTION.stake.wave) * (1 + BASTION.stake.grow * (w - 1)));

/** The bot's orders: whatever adds most to its lane for the gold (another defender or a level), brawlers ahead of guns, and
 *  raiders with part of its gold while its lane holds. */
export function bastionBot(s: BState, m: BMatch, side: Side): BOrder {
  const units = armyOf(m, side).units;
  const me = s.sides[side];
  const w = s.wave + 1;
  const r = rng(mix(m.seed, 900 + s.wave * 13 + (side === 'a' ? 0 : 1)));
  let gold = me.gold;
  const o: BOrder = { p: [], up: [], send: [] };
  // Built for every wave to come, and for the next one above all.
  const next = waveOf(m.seed, w)[0].kind;
  const rate = (i: number, perks: Perk[]) => {
    const t = trial(units[i], perks, i);
    const kinds = Object.keys(t);
    return byPoints(units[i]) * (kinds.reduce((n, k) => n + t[k], 0) / kinds.length + 0.5 * (t[next] ?? t.grunt));
  };
  let perks = me.perks;
  if (me.offer?.length) {
    // The card that adds most, over all the copies and levels it would make better.
    const out = (i: number) => me.defs.filter((d) => d.u === i).reduce((n, d) => n + levelPower(units[i], d.lvl), 0.5);
    let best = -1;
    me.offer.forEach((p, k) => {
      const adds = (rate(p.u, [...perks, p]) - rate(p.u, perks)) * out(p.u);
      if (adds > best) { best = adds; o.card = k; }
    });
    o.card ??= 0;
    perks = [...perks, me.offer[o.card]];
  }
  const ranked = units.map((u, i) => ({ u, i, v: rate(i, perks) * (0.9 + r() * 0.2) }));
  const have = (u: number) => me.defs.filter((d) => d.u === u).length + o.p!.filter(([x]) => x === u).length;
  const taken = new Set(me.defs.map((d) => d.c * 100 + d.r));
  // Raiders with about a fifth of its gold: they pay for themselves if sent early, and hurt whenever they get through.
  // Never with the last orders (they would come too late), nor right after a wave broke through.
  const lost = s.last?.leaked[side] ?? 0;
  const share = w >= BASTION.waves || lost > BASTION.stake.wave ? 0 : 0.15 + r() * 0.1;
  let budget = Math.floor(gold * share);
  while (budget > 0 && o.send!.length < BASTION.maxSends) {
    const options = SENDS.map((_, k) => ({ k, cost: sendCost(k, w) })).filter(({ cost }) => cost <= budget);
    if (!options.length) break;
    const pick = options[Math.floor(r() * options.length)];
    o.send!.push(pick.k);
    budget -= pick.cost;
    gold -= pick.cost;
  }
  const lv = (x: Def) => x.lvl + o.up!.filter(([c, rr]) => c === x.c && rr === x.r).length;
  for (let guard = 0; guard < 60; guard++) {
    const buy = ranked.map((x) => ({ ...x, cost: placeCost(x.u, have(x.i)) })).filter((x) => x.cost <= gold)
      .sort((x, y) => y.v / y.cost - x.v / x.cost)[0];
    const up = me.defs.filter((x) => lv(x) < levelCap(units[x.u])).map((x) => {
      const l = lv(x);
      const cost = upCost(units[x.u], l);
      return { x, cost, per: (ranked[x.u].v * (levelPower(units[x.u], l + 1) - levelPower(units[x.u], l))) / cost };
    }).filter((x) => x.cost <= gold).sort((x, y) => y.per - x.per)[0];
    const cell = buy && goodCells(buy.u).find(([c, row]) => !taken.has(c * 100 + row));
    if (up && (!buy || !cell || up.per > buy.v / buy.cost)) {
      gold -= up.cost;
      o.up!.push([up.x.c, up.x.r]);
      continue;
    }
    if (!buy || !cell) break;
    // While the lane holds, wait for a clearly better unit rather than fill it with what is left to afford.
    if (lost === 0 && s.wave > 0 && Math.max(...ranked.map((x) => x.v / placeCost(x.u, have(x.i)))) > (buy.v / buy.cost) * 1.25) break;
    taken.add(cell[0] * 100 + cell[1]);
    o.p!.push([buy.i, cell[0], cell[1]]);
    gold -= buy.cost;
  }
  return o;
}

/** Ids for drawing: whether an agent is one of a lane's defenders. */
export const isDefender = (a: Agent, side: Side) => a.side === side;
