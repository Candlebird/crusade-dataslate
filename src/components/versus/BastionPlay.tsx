import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { other, type Side } from '../../rules/skirmish/data';
import type { SkUnit } from '../../rules/skirmish/army';
import {
  BASTION, BASTION_RULES, SENDS, cellAt, defCost, goodCells, incomeOf, isPriced, isSent, kindOf, placeCost, planned, sendCost, sendIncome, stakeOf, trial, upCost, wavePreview,
  type BMatch, type BOrder, type BState, type Def,
} from '../../rules/versus/bastion';
import { levelCap } from '../../rules/versus/growth';
import { closesIn } from '../../rules/versus/muster';
import { addAgent, newFight, type Agent } from '../../rules/versus/fight';
import { refusal, toOrder } from '../../rules/versus/game';
import { play } from '../../sound/sound';
import { EmblemBadge } from '../Emblem';
import { RulesButton } from '../GameRules';
import { Icon } from '../Icon';
import { toast } from '../ui';
import { RoleBadge } from '../warpath/RoleBadge';
import { drawAgent, drawGround, drawShots, fieldRect, fitView, type View } from './drawFight';
import { ModeIntro } from './ModeIntro';
import { CardPick, PerkLine, stars } from './VsGrowth';
import { VersusShell, type Cam, type Frame } from './VersusShell';

// Bastion on screen: both lanes at once, yours lit (on a wide screen they lie on their side, one above the other). A strip
// along the top shows the tug of war over ground. Between waves the camera sits over your grid: read the coming wave, pick
// a unit from the tiles and tap a glowing cell (or let it be placed for you), tap a defender to level or sell it, send
// raiders at the other lane, then lock in.

const GAP = 3;
const LONG = BASTION.h + 2;
const WIDE = BASTION.w * 2 + GAP;
const CREEP_COLOR = '#c9a0ff';
type Box = Pick<Frame<unknown>, 'w' | 'h' | 'top' | 'bottom'>;
type Cell = [number, number];

interface Props {
  match: BMatch;
  mine: Side[];
  bot?: Side;
  names: Record<Side, string>;
  onOrder: (o: BOrder) => Promise<void>;
  onResign?: () => void;
  claim?: ReactNode;
  ended?: string;
  endedAs?: Side | 'draw';
  onClose: () => void;
}

const laneView = (v: View, ox: number): View => ({
  s: v.s,
  to: (x, y) => v.to(x + ox, y + 1),
  from: (px, py) => {
    const [fx, fy] = v.from(px, py);
    return [fx - ox, fy - 1];
  },
});

const clearH = (f: Box) => Math.max(80, f.h - f.top - f.bottom);
/** Both lanes with nothing zoomed, laid on their side where that shows them larger. */
const layout = (f: Box) => fitView(WIDE, LONG, 4, f.top, f.w - 8, clearH(f), f.w - 8 > clearH(f));

/** A view seen through the camera. */
const through = (v: View, c: Cam): View => ({
  s: v.s * c.k,
  to: (x, y) => {
    const [px, py] = v.to(x, y);
    return [px * c.k + c.x, py * c.k + c.y];
  },
  from: (px, py) => v.from((px - c.x) / c.k, (py - c.y) / c.k),
});

/** A cell this many pixels across is easy to hit. */
const EASY = 40;
/** The camera over your own grid, as large as fits. Where that leaves cells too small to hit (a phone), closer: every column
 *  still shows, and the rows nearest the creeps, seldom built on, take a drag to reach. */
function overGrid(f: Box): Cam {
  const v = layout(f);
  const lane = laneView(v, 0);
  const end = BASTION.top + BASTION.rows * BASTION.cell + 0.5;
  const [ax, ay] = lane.to(-0.3, BASTION.top - 1);
  const [bx, by] = lane.to(BASTION.w + 0.3, end);
  const [bw, bh] = [f.w - 8, clearH(f)];
  const turned = bw > bh;
  const across = turned ? bh / Math.abs(by - ay) : bw / Math.abs(bx - ax);
  const along = turned ? bw / Math.abs(bx - ax) : bh / Math.abs(by - ay);
  const k = Math.min(5, Math.max(1, Math.min(across, Math.max(along, EASY / (v.s * BASTION.cell)))));
  // The grid in the middle; or, where it is too long to fit, its far end at the edge of the clear part.
  const x = turned && k > along ? f.w - 4 - Math.max(ax, bx) * k : f.w / 2 - ((ax + bx) / 2) * k;
  const y = !turned && k > along ? f.top + bh - Math.max(ay, by) * k : f.top + bh / 2 - ((ay + by) / 2) * k;
  return { k, x, y };
}

/** Each kind of creep's mark, as points around its middle: the same in the lane, on the wave card and on the sends. */
const MARKS: Record<string, [number, number][]> = {
  grunt: [[-0.55, -0.4], [0.55, -0.4], [0, 0.6]],
  runner: [[0, -0.7], [0.4, 0.55], [0, 0.25], [-0.4, 0.55]],
  spitter: [[0, -0.6], [0.45, 0], [0, 0.6], [-0.45, 0]],
  brute: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]],
  swarm: [[-0.18, -0.55], [0.18, -0.55], [0.18, -0.18], [0.55, -0.18], [0.55, 0.18], [0.18, 0.18], [0.18, 0.55], [-0.18, 0.55], [-0.18, 0.18], [-0.55, 0.18], [-0.55, -0.18], [-0.18, -0.18]],
  flyer: [[0, -0.1], [0.75, -0.5], [0.35, 0.4], [0, 0.15], [-0.35, 0.4], [-0.75, -0.5]],
  boss: [[-0.7, -0.65], [-0.3, -0.2], [0.3, -0.2], [0.7, -0.65], [0.55, 0.45], [0, 0.7], [-0.55, 0.45]],
  ogre: [[-0.3, -0.6], [0.3, -0.6], [0.65, 0], [0.3, 0.6], [-0.3, 0.6], [-0.65, 0]],
  wyrm: [[0, -0.7], [0.2, -0.1], [0.8, -0.4], [0.4, 0.4], [0, 0.75], [-0.4, 0.4], [-0.8, -0.4], [-0.2, -0.1]],
};

function CreepMark({ kind, color, size = 20 }: { kind: string; color: string; size?: number }) {
  return (
    <svg className="bn-mark" width={size} height={size} viewBox="-1 -1 2 2" aria-hidden="true">
      <circle r="0.92" fill="#15161b" stroke={color} strokeWidth="0.12" />
      <polygon points={(MARKS[kind] ?? MARKS.grunt).map((p) => p.join(',')).join(' ')} fill={color} transform="scale(0.9)" />
    </svg>
  );
}

function drawCreep(ctx: CanvasRenderingContext2D, v: View, a: Agent, color: string) {
  drawAgent(ctx, v, a, color, { label: '' });
  const [x, y] = v.to(a.x, a.y);
  const r = Math.max(3, a.r * v.s) * 0.9;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [mx, my] of MARKS[kindOf(a) ?? 'grunt'] ?? MARKS.grunt) ctx.lineTo(x + mx * r, y + my * r);
  ctx.closePath();
  ctx.fill();
}

const many = (n: number, name: string) => `${n} ${name}${n === 1 || name.endsWith('s') ? '' : 's'}`;
const same = (a: Cell | null | undefined, c: number, r: number) => !!a && a[0] === c && a[1] === r;
const inCells = (list: Cell[] | undefined, c: number, r: number) => (list ?? []).some(([x, y]) => x === c && y === r);

/** A side as its plan would leave it. A card still to pick doesn't stop the planning (the first stands in for it); the
 *  orders just can't go until it is picked. */
const trying = (s: BState, m: BMatch, side: Side, o: BOrder) => planned(s, m, side, s.sides[side].offer?.length ? { ...o, card: o.card ?? 0 } : o);

/** Both players' names and the ground each holds, as one bar they push to and fro, with what the last wave moved. */
function TugStrip({ s, me, names, colors, up }: { s: BState; me: Side; names: Record<Side, string>; colors: Record<Side, string>; up?: Side }) {
  const foe = other(me);
  const all = 2 * BASTION.ground;
  const mine = Math.min(all, Math.max(0, s.sides[me].ground));
  const got = s.last ? (me === 'a' ? s.last.moved : -s.last.moved) : 0;
  const name = (side: Side) => <span className={`sk-name${up === side ? ' vs-up' : ''}`} style={{ color: colors[side] }}>{names[side]}</span>;
  return (
    <div className="cw-strip">
      <div className="cw-names">{name(me)}<span className="sk-turn">Wave {Math.min(BASTION.waves, s.wave + 1)}/{BASTION.waves}</span>{name(foe)}</div>
      <div className="bn-tug" role="img" aria-label={`Ground: ${names[me]} ${mine}, ${names[foe]} ${all - mine}`} style={{ background: `${colors[foe]}99` }}>
        <i style={{ width: `${(100 * mine) / all}%`, background: colors[me] }} />
        <b>{mine}{got > 0 && <em>+{got}</em>}</b>
        <span>ground</span>
        <b>{got < 0 && <em>+{-got}</em>}{all - mine}</b>
      </div>
    </div>
  );
}

/** Every unit's price is fought out before the screen opens, one unit at a time, so a phone shows that it is busy instead
 *  of standing still. Once known they are kept, so this is seen once for a list. A match that is refused needs none, nor
 *  one that ended before anything was built. */
export function BastionPlay(props: Props) {
  const units = [...props.match.a.units, ...(props.match.b?.units ?? [])];
  const none = !!refusal(props.match) || (!!props.ended && props.match.orders.length < 2);
  const next = none ? undefined : units.find((u) => !isPriced(u));
  const [, again] = useState(0);
  useEffect(() => {
    if (!next) return;
    const t = setTimeout(() => {
      defCost(next);
      again((n) => n + 1);
    }, 0);
    return () => clearTimeout(t);
  });
  if (!next) return <Lanes {...props} />;
  return (
    <div className="warpath-screen sk-screen vs-screen bn-wait">
      <p role="status">Trying out each unit to set its price: {units.filter(isPriced).length} of {units.length}</p>
      <button className="ghost" onClick={props.onClose}>Back</button>
    </div>
  );
}

function Lanes(props: Props) {
  const { match, mine } = props;
  const [plan, setPlanNow] = useState<BOrder>({});
  const [past, setPast] = useState<BOrder[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const [cell, setCell] = useState<Cell | null>(null);
  const hover = useRef<Cell | null>(null);
  const setPlan = (o: BOrder) => {
    setPast((h) => [...h, plan]);
    setPlanNow(o);
  };
  // Orders are in: a clean sheet, set before anything draws, as the next to plan may be the other player with a shorter list.
  const [sheet, setSheet] = useState(match.orders.length);
  if (sheet !== match.orders.length) {
    setSheet(match.orders.length);
    setPlanNow({});
    setPast([]);
    setPick(null);
    setCell(null);
  }
  const now = useRef({ plan, pick, cell });
  now.current = { plan, pick, cell };
  const planner = toOrder(match);
  // The lane that is lit: yours (or, passing the phone, the side giving orders).
  const me: Side = mine.length === 1 ? mine[0] : planner;
  const army = (s: Side) => (s === 'a' ? match.a : match.b ?? match.a);
  const colors = { a: army('a').color, b: army('b').color };
  const canPlan = !!match.b && mine.includes(planner) && props.bot !== planner;

  const drawLane = (ctx: CanvasRenderingContext2D, v: View, s: BState, side: Side, f: Frame<BState>, planning: boolean) => {
    const { plan: P, pick: kind, cell: sel } = now.current;
    const foe = other(side);
    drawGround(ctx, v, BASTION.w, BASTION.h, side === me ? '#2a3b2c' : '#172019', 4);
    // Where creeps come in, and where they get through.
    fieldRect(ctx, v, 0, -1, BASTION.w, 1, 'rgba(201, 160, 255, 0.25)');
    fieldRect(ctx, v, 0, BASTION.h - 1, BASTION.w, 1, 'rgba(255, 110, 90, 0.35)');
    const run = f.run?.fights[side];
    // Whose lane it is, over the open ground above the grid, and while a wave plays how it is going.
    const label = () => {
      const lines = [mine.length === 1 && side === me ? 'Your lane' : `${props.names[side]}'s lane`];
      if (run) {
        const creeps = run.agents.filter((a) => a.side === foe);
        const past = creeps.filter((a) => a.out && a.hp > 0).length;
        lines.push(`${creeps.filter((a) => !a.out).length} left${past ? `, ${past} through` : ''}`);
      }
      const [x, y] = v.to(BASTION.w / 2, 3.5);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 13px system-ui, sans-serif';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.fillStyle = colors[side];
      lines.forEach((text, i) => {
        const at = y + i * 16 - (lines.length - 1) * 8;
        ctx.strokeText(text, x, at, BASTION.w * v.s);
        ctx.fillText(text, x, at, BASTION.w * v.s);
      });
      ctx.textBaseline = 'alphabetic';
    };
    if (run) {
      for (const a of run.agents) {
        if (a.out || a.wait! > 0) continue;
        if (a.side === side) drawAgent(ctx, v, a, colors[side]);
        else drawCreep(ctx, v, a, isSent(a) ? colors[foe] : CREEP_COLOR);
      }
      drawShots(ctx, v, run, { [side]: colors[side], [foe]: CREEP_COLOR } as Record<Side, string>);
      label();
      return;
    }
    label();
    // Between waves: the defenders at their posts (the plan, on your own lane while you make it).
    const st = planning ? trying(s, match, side, P) : s.sides[side];
    const defs = typeof st === 'string' ? s.sides[side].defs : st.defs;
    if (planning) {
      for (let c = 0; c < BASTION.cols; c++) {
        for (let r = 0; r < BASTION.rows; r++) {
          const open = kind !== null && !defs.some((d) => d.c === c && d.r === r);
          const fill = same(sel, c, r) || (open && same(hover.current, c, r)) ? 'rgba(255, 224, 138, 0.3)' : open ? 'rgba(150, 220, 150, 0.12)' : undefined;
          fieldRect(ctx, v, c * BASTION.cell, BASTION.top + r * BASTION.cell, BASTION.cell, BASTION.cell, fill, open ? 'rgba(150, 220, 150, 0.35)' : 'rgba(255,255,255,0.08)');
        }
      }
    }
    const fake = newFight();
    const units = army(side).units;
    const at = planning && (sel ?? (kind !== null ? hover.current : null));
    const shown = at && (units[defs.find((d) => same(at, d.c, d.r))?.u ?? kind ?? -1]);
    if (at && shown) {
      // How far it can fight from there.
      const p = cellAt(at[0], at[1]);
      const [x, y] = v.to(p.x, p.y);
      ctx.strokeStyle = 'rgba(255, 224, 138, 0.6)';
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, reachOf(shown) * v.s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const d of defs) {
      const p = cellAt(d.c, d.r);
      const a = addAgent(fake, { side, u: units[d.u], x: p.x, y: p.y });
      drawAgent(ctx, v, a, colors[side], { ghost: planning && inCells(P.p?.map(([, c, r]) => [c, r]), d.c, d.r), sel: planning && same(sel, d.c, d.r), label: '' });
    }
    // Levels go on last, along the foot of each defender, or the one below would cover them.
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.max(8, Math.min(13, v.s * 0.75))}px system-ui, sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillStyle = '#ffe08a';
    for (const d of defs) {
      if (!d.lvl) continue;
      const p = cellAt(d.c, d.r);
      const [x, y] = v.to(p.x, p.y);
      const text = v.s >= 9 ? '★'.repeat(d.lvl) : `${d.lvl}`;
      ctx.strokeText(text, x, y + v.s);
      ctx.fillText(text, x, y + v.s);
    }
  };

  const draw = (ctx: CanvasRenderingContext2D, f: Frame<BState>) => {
    const v = through(layout(f), f.cam);
    const planning = !f.run && !BASTION_RULES.outcome(f.s) && canPlan;
    drawLane(ctx, laneView(v, BASTION.w + GAP), f.s, other(me), f, false);
    drawLane(ctx, laneView(v, 0), f.s, me, f, planning && me === planner);
  };

  const camera = (f: Omit<Frame<BState>, 'cam' | 'frame'>): Cam => {
    // Both lanes while a wave plays; over your grid while planning, unless its cells are large enough as they are.
    if (f.run || !canPlan || BASTION_RULES.outcome(f.s) || layout(f).s * BASTION.cell >= EASY * 0.8) return { k: 1, x: 0, y: 0 };
    return overGrid(f);
  };

  const cellUnder = (px: number, py: number, box: Box): Cell | null => {
    const [x, y] = laneView(layout(box), 0).from(px, py);
    const c = Math.floor(x / BASTION.cell);
    const r = Math.floor((y - BASTION.top) / BASTION.cell);
    return c < 0 || r < 0 || c >= BASTION.cols || r >= BASTION.rows ? null : [c, r];
  };

  const place = (s: BState, u: number, [c, r]: Cell) => {
    const next: BOrder = { ...plan, p: [...(plan.p ?? []), [u, c, r]] };
    const why = trying(s, match, planner, next);
    if (typeof why === 'string') toast(why, 'error');
    else {
      setPlan(next);
      setCell(null);
      play('build');
    }
  };

  const onTap = (px: number, py: number, s: BState, box: Box) => {
    if (me !== planner) return;
    const at = cellUnder(px, py, box);
    if (!at) {
      setCell(null);
      return;
    }
    const st = trying(s, match, planner, plan);
    const there = typeof st !== 'string' && st.defs.some((d) => same(at, d.c, d.r));
    if (there) setCell(same(cell, at[0], at[1]) ? null : at);
    else if (pick === null) setCell(null);
    else place(s, pick, at);
  };

  const summary = (s: BState) => {
    const l = s.last;
    if (!l) return undefined;
    const foe = other(me);
    const one = mine.length === 1;
    const who = (side: Side) => (one && side === me ? 'You' : props.names[side]);
    const got = me === 'a' ? l.moved : -l.moved;
    const race = me === 'a' ? l.race : -l.race;
    const head = `Wave ${s.wave}: ${got === 0 ? 'no ground changed hands' : `${got > 0 ? (one ? 'you' : who(me)) : who(foe)} took ${Math.abs(got)} ground`}`;
    // Why, from the viewer's side: each part with the ground it was worth.
    const why: string[] = [];
    if (race) why.push(`${signed(race)} for finishing ${race > 0 ? 'sooner' : 'later'} (${Math.round(l.time[me])}s to ${Math.round(l.time[foe])}s)`);
    const what = (side: Side) => Object.entries(l.through[side]).map(([name, n]) => many(n, name)).join(', ');
    if (l.leaked[foe]) why.push(`+${l.leaked[foe]} through ${one ? 'their' : `${who(foe)}'s`} lane (${what(foe)})`);
    if (l.leaked[me]) why.push(`−${l.leaked[me]} through ${one ? 'your' : `${who(me)}'s`} lane (${what(me)})`);
    const help = [me, foe].filter((side) => l.rally[side]).map((side) => ` ${who(side)} got ${l.rally[side]} gold for being behind.`);
    return `${head}${why.length ? `: ${why.join(', ')}` : ''}.${help.join('')}`;
  };

  return (
    <VersusShell<BOrder, BState>
      rules={BASTION_RULES} match={match} mine={mine} bot={props.bot} names={props.names} onOrder={props.onOrder} onResign={props.onResign} claim={props.claim} ended={props.ended} endedAs={props.endedAs} onClose={props.onClose}
      words={{ round: 'wave', home: 'My lane' }}
      leaked={(s) => !!s.last && s.last.leaked.a + s.last.leaked.b > 0}
      top={() => <><RulesButton name="Bastion" className="ghost sk-icon tap"><ModeIntro mode="bastion" open /></RulesButton><span className="grow" /></>}
      hud={(s, up) => <TugStrip s={s} me={me} names={props.names} colors={colors} up={up} />}
      camera={camera} draw={draw} onTap={onTap} plan={() => now.current.plan}
      onHover={(at, _s, box) => { hover.current = at && cellUnder(at[0], at[1], box); }}
      summary={summary}
      planner={(s, side, send, sending) => (
        <Planner key={side} s={s} match={match} side={side} foe={mine.length === 1 ? 'them' : props.names[other(side)]} foeColor={colors[other(side)]} plan={plan} setPlan={setPlan}
          undo={past.length ? () => { setPlanNow(past[past.length - 1]); setPast(past.slice(0, -1)); setCell(null); } : undefined}
          pick={pick} setPick={(k) => { setPick(k); setCell(null); }} cell={cell} setCell={setCell} place={(u, at) => place(s, u, at)} send={send} sending={sending} />
      )}
    />
  );
}

const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
/** The longest gun a unit has, in inches (0: none). */
const gunOf = (u: SkUnit) => u.guns.reduce((n, g) => (g.melee ? n : Math.max(n, g.range)), 0);
/** How far from its post a unit fights: its guns, or how far it goes in after creeps. */
const reachOf = (u: SkUnit) => (closesIn(u) && !u.immobile ? BASTION.leash : gunOf(u));

/** The classes that back away from brawlers (fight.ts `kite`, `shy`). */
const FALLS_BACK = new Set<string>(['skirmisher', 'artillery']);
/** A shooter whose guns don't cover the ground it guards steps up until they do, and so does one made to brawl. */
const shoots = (u: SkUnit, reach: number) => (closesIn(u) || reach * (u.role === 'gunline' || u.role === 'artillery' ? 1 : 0.9) < BASTION.leash ? `Steps forward to shoot (${reach}")` : `Shoots from its post (${reach}")`);

const KINDS: Record<string, string> = { grunt: 'plain waves', swarm: 'swarms', brute: 'armoured brutes', flyer: 'flyers', boss: 'warbeasts' };
/** What a unit is for in a lane: how it fights, and what it did well and badly against in its trial, set beside the rest of
 *  the list for the same gold. */
export function styleOf(units: SkUnit[], i: number): string {
  const u = units[i];
  const reach = gunOf(u);
  const fallsBack = !!reach && FALLS_BACK.has(u.role ?? '');
  const how = u.immobile ? `Never leaves its post${reach ? ` (${reach}")` : ''}.` : closesIn(u) && !fallsBack ? `Goes in to fight by hand, up to ${BASTION.leash}" from its post${reach ? ', shooting on the way' : ''}.` : `${shoots(u, reach)}${fallsBack ? ', and falls back from what closes in' : ''}.`;
  const all = units.map((x) => trial(x, [], 0));
  const kinds = Object.keys(KINDS);
  const worth = (n: number, k: string) => all[n][k] / kinds.reduce((t, x) => t + all[n][x], 1e-9);
  const rank = kinds.map((k) => ({ k, by: worth(i, k) / (units.reduce((t, _, n) => t + worth(n, k), 1e-9) / units.length) })).sort((a, b) => b.by - a.by);
  const best = rank[0].by > 1.12 ? ` Best against ${KINDS[rank[0].k]}` : '';
  const last = rank[rank.length - 1];
  const worst = last.by < 0.88 ? `${best ? ', weak' : ' Weak'} against ${KINDS[last.k]}` : '';
  return `${how}${best}${worst}${best || worst ? '.' : ''}`;
}

function Planner({ s, match, side, foe, foeColor, plan, setPlan, undo, pick, setPick, cell, setCell, place, send, sending }: {
  s: BState; match: BMatch; side: Side; foe: string; foeColor: string; plan: BOrder; setPlan: (o: BOrder) => void; undo?: () => void; pick: number | null; setPick: (n: number | null) => void;
  cell: Cell | null; setCell: (c: Cell | null) => void; place: (u: number, at: Cell) => void; send: () => Promise<void>; sending: boolean;
}) {
  const units = (side === 'a' ? match.a : match.b!).units;
  const me = s.sides[side];
  const w = s.wave + 1;
  const st = trying(s, match, side, plan);
  const after = typeof st === 'string' ? me : st;
  const gold = after.gold;
  // On a phone the units and the raiders share one row.
  const [tray, setTray] = useState<'build' | 'send'>('build');
  const tryPlan = (next: BOrder) => {
    const r = trying(s, match, side, next);
    if (typeof r === 'string') toast(r, 'error');
    else {
      setPlan(next);
      play('coin');
    }
  };
  const have = (u: number) => after.defs.filter((d) => d.u === u).length;
  const priceOf = (u: number) => placeCost(units[u], have(u));
  const sends = plan.send ?? [];
  const canSend = w < BASTION.waves;
  const needCard = !!me.offer?.length && plan.card === undefined;
  const coming = useMemo(() => wavePreview(match.seed, w, me.incoming), [match.seed, w, me.incoming]);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [role=dialog]')) return;
    const n = e.key === '0' ? 9 : Number(e.key) - 1;
    if (Number.isInteger(n) && n >= 0 && n < units.length) setPick(pick === n ? null : n);
    else if (e.key === 'u' && undo) undo();
    else if (e.key === 'd' && after.defs.length) {
      // The next defender along: the keyboard's way to level or sell one.
      const d = after.defs[(after.defs.findIndex((x) => same(cell, x.c, x.r)) + 1) % after.defs.length];
      setCell([d.c, d.r]);
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const def: Def | undefined = cell ? after.defs.find((d) => same(cell, d.c, d.r)) : undefined;
  // (A cell sold and built on again in one go holds a planned defender, not the old one.)
  const fresh = !!def && inCells(plan.p?.map(([, c, r]) => [c, r]), def.c, def.r);
  const spot = pick !== null ? goodCells(units[pick]).find(([c, r]) => !after.defs.some((d) => d.c === c && d.r === r)) : undefined;
  const sent = SENDS.map((x, k) => ({ x, k, n: sends.filter((y) => y === k).length })).filter((x) => x.n);
  let info: ReactNode;
  if (def && fresh) {
    info = (
      <>
        <b>{units[def.u].name} <span className="muted">(planned)</span></b>
        <span className="cw-acts"><button onClick={() => { setPlan({ ...plan, p: (plan.p ?? []).filter(([, c, r]) => c !== def.c || r !== def.r) }); setCell(null); }}>Remove</button></span>
      </>
    );
  } else if (def) {
    const cap = levelCap(units[def.u]);
    const was = me.defs.find((d) => d.c === def.c && d.r === def.r)!;
    info = (
      <>
        <b>{units[def.u].name}<span className="vs-stars"> {stars(def.lvl, cap)}</span></b>
        <span className="cw-acts">
          {def.lvl < cap && <button className="primary" disabled={upCost(units[def.u], def.lvl) > gold} onClick={() => tryPlan({ ...plan, up: [...(plan.up ?? []), [def.c, def.r]] })}>Level up {upCost(units[def.u], def.lvl)}g</button>}
          <button onClick={() => { tryPlan({ ...plan, sell: [...(plan.sell ?? []), [def.c, def.r]], up: (plan.up ?? []).filter(([c, r]) => c !== def.c || r !== def.r) }); setCell(null); }}>Sell +{Math.floor(was.spent * BASTION.refund)}g</button>
        </span>
      </>
    );
  } else if (pick !== null) {
    info = (
      <>
        <b className="bn-who">{units[pick].name}</b>
        <span className="cw-acts"><button disabled={!spot || priceOf(pick) > gold} onClick={() => spot && place(pick, spot)}>Place it for me</button></span>
        <span className="muted">{priceOf(pick) > gold ? 'Not enough gold.' : 'Tap a green cell.'} {styleOf(units, pick)}</span>
      </>
    );
  } else if (sent.length) {
    info = (
      <>
        <b>Going at {foe} next wave</b>
        <span className="cw-acts">
          {sent.map(({ x, k, n }) => (
            <button key={k} aria-label={`Take back one ${x.name}`} onClick={() => { const i = sends.lastIndexOf(k); setPlan({ ...plan, send: sends.filter((_, j) => j !== i) }); }}>{x.name}{n > 1 ? ` ×${n}` : ''} ✕</button>
          ))}
        </span>
      </>
    );
  } else {
    info = <span className="muted">Pick a unit, then tap a green cell. Tap a defender to level it up or sell it.<span className="bn-keys"> Keys: 1 to 9 pick a unit, D steps through your defenders, U undoes.</span></span>;
  }

  return (
    // A button clicked with the mouse gives up the focus, or Enter, meant for the orders, would buy the same again.
    <div className={`cw-dock bn-dock${tray === 'send' ? ' sends' : ''}`} onClick={(e) => {
      const at = document.activeElement;
      if (e.detail > 0 && at instanceof HTMLElement && e.currentTarget.contains(at)) at.blur();
    }}>
      <div className="cw-build">
        {me.offer?.length ? <CardPick offer={me.offer} units={units} picked={plan.card} onPick={(card) => setPlan({ ...plan, card })} /> : null}
        <div className="bn-wave">
          <span className="bn-wave-head"><b>Wave {w}</b> <span className="muted">{stakeOf(w)} ground at stake</span></span>
          {coming.map((g, i) => (
            <span key={i} className={`bn-coming${g.sent ? ' sent' : ''}`} style={g.sent ? { borderColor: foeColor } : undefined}>
              <CreepMark kind={g.kind} color={g.sent ? foeColor : CREEP_COLOR} />
              <span><b>{many(g.n, g.name)}</b>{g.sent && <em> sent at you</em>}{g.counter && <small>{g.counter}</small>}</span>
            </span>
          ))}
        </div>
        <div className="cw-tiles bn-units">
          {units.map((u, i) => {
            const cost = priceOf(i);
            return (
              <button key={i} className={`cw-tile${pick === i ? ' on' : ''}${cost > gold ? ' dear' : ''}`} aria-pressed={pick === i} onClick={() => setPick(pick === i ? null : i)}>
                <span className="cw-face"><EmblemBadge emblem={u.face} size={34} title={u.name} />{u.role && <RoleBadge role={u.role} bare />}{have(i) > 0 && <i>×{have(i)}</i>}</span>
                <span className="cw-name">{u.name}</span>
                <span className="cw-cost">{cost}g</span>
                {i < 10 && <kbd>{(i + 1) % 10}</kbd>}
              </button>
            );
          })}
        </div>
        <div className="cw-tiles bn-sends">
          <span className="bn-sends-head"><b>Send raiders</b> <span className="muted">{canSend ? `into ${foe === 'them' ? 'their' : `${foe}'s`} next wave; income for good` : 'the last wave: too late to send'}</span></span>
          {SENDS.map((x, k) => {
            const cost = sendCost(k, w);
            const n = sends.filter((y) => y === k).length;
            return (
              <button key={k} className={`cw-tile${n ? ' on' : ''}${cost > gold ? ' dear' : ''}`} disabled={!canSend} onClick={() => { setPick(null); tryPlan({ ...plan, send: [...sends, k] }); }}>
                <span className="cw-face"><CreepMark kind={x.kind} color={(side === 'a' ? match.a : match.b!).color} size={30} />{n > 0 && <i>×{n}</i>}</span>
                <span className="cw-name">{many(x.n, x.name)}</span>
                <span className="cw-cost">{cost}g <span className="bn-inc">+{sendIncome(k, w)}<span className="bn-sr"> income a wave</span></span></span>
              </button>
            );
          })}
        </div>
        <PerkLine perks={me.perks} units={units} />
      </div>
      <div className="cw-orders">
        <div className="cw-gold bn-gold">
          <span className="grow"><b>{gold}</b> gold <span className="muted">+{incomeOf(s, side) + BASTION.income.per + (after.bonus - me.bonus)} after this wave</span></span>
          <span className="sk-seg bn-tray">
            <button className={tray === 'build' ? 'on' : ''} aria-pressed={tray === 'build'} onClick={() => setTray('build')}>Build</button>
            <button className={tray === 'send' ? 'on' : ''} aria-pressed={tray === 'send'} onClick={() => { setTray('send'); setPick(null); }}>Raiders{sends.length ? ` ×${sends.length}` : ''}</button>
          </span>
        </div>
        <div className="cw-info" aria-live="polite">{info}</div>
        <div className="cw-go vs-go">
          <button className="ghost" disabled={!undo} onClick={undo} aria-label="Undo"><Icon name="l:rotate-ccw" /> Undo</button>
          <button className="primary grow" disabled={sending || needCard} onClick={send}>{needCard ? 'Pick a card first' : 'Lock in orders'}</button>
        </div>
      </div>
    </div>
  );
}
