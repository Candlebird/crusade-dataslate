import { useEffect, useRef, useState, type ReactNode } from 'react';
import { other, type Side } from '../../rules/skirmish/data';
import type { SkUnit } from '../../rules/skirmish/army';
import { toOrder } from '../../rules/versus/game';
import {
  MUSTER, MUSTER_RULES, capOf, castleOf, closesIn, frontOf, kindCost, plannedGold, plannedIncome, plotAt, repairCost, towerOfPlot, towersOf, treasuryCost, upCostOf,
  type BuildKind, type MMatch, type MOrder, type MState,
} from '../../rules/versus/muster';
import type { Agent } from '../../rules/versus/fight';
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

// Castle War on screen: one long lane with your castle on the left (or, on a tall phone, at the bottom). A strip along the
// top shows both sides' castles and towers. Between rounds the camera sits over your yard: pick what to build from the
// tiles, tap a glowing plot (or let it be placed for you), tap a building to level or sell it, tap a tower to see it,
// then lock in. While a round plays, the camera follows the battle line.

type Box = Pick<Frame<unknown>, 'w' | 'h' | 'top' | 'bottom'>;
type Plot = [number, number];

interface Props {
  match: MMatch;
  mine: Side[];
  bot?: Side;
  names: Record<Side, string>;
  onOrder: (o: MOrder) => Promise<void>;
  onResign?: () => void;
  claim?: ReactNode;
  ended?: string;
  endedAs?: Side | 'draw';
  onClose: () => void;
}

const isTall = (f: Pick<Box, 'w' | 'h'>) => f.h > f.w * 1.1;

/** The view with nothing zoomed, the field mirrored when `flip` so the viewer's castle is on their end. */
function layout(f: Box, flip: boolean): View {
  const v = fitView(MUSTER.w, MUSTER.h, 4, f.top, f.w - 8, Math.max(80, f.h - f.top - f.bottom), isTall(f));
  if (!flip) return v;
  return {
    s: v.s,
    to: (x, y) => v.to(MUSTER.w - x, MUSTER.h - y),
    from: (px, py) => {
      const [x, y] = v.from(px, py);
      return [MUSTER.w - x, MUSTER.h - y];
    },
  };
}

/** A view seen through the camera. */
const through = (v: View, c: Cam): View => ({
  s: v.s * c.k,
  to: (x, y) => {
    const [px, py] = v.to(x, y);
    return [px * c.k + c.x, py * c.k + c.y];
  },
  from: (px, py) => v.from((px - c.x) / c.k, (py - c.y) / c.k),
});

/** The camera that shows the lane from `x0` to `x1` (inches from the viewer's own edge), as large as fits. */
function aim(f: Box, x0: number, x1: number): Cam {
  const v = layout(f, false);
  const tall = isTall(f);
  const bandH = Math.max(80, f.h - f.top - f.bottom);
  const along = tall ? bandH : f.w - 8;
  const across = tall ? f.w - 8 : bandH;
  const k = Math.min(5, Math.max(1, Math.min(along / ((x1 - x0) * v.s), across / (MUSTER.h * v.s))));
  const half = Math.min(MUSTER.w, along / (v.s * k)) / 2;
  const mid = Math.min(MUSTER.w - half, Math.max(half, (x0 + x1) / 2));
  const [px, py] = v.to(mid, MUSTER.h / 2);
  return { k, x: f.w / 2 - px * k, y: f.top + bandH / 2 - py * k };
}

const yardTop = (MUSTER.h - MUSTER.rows * MUSTER.cell) / 2;
const NO_FACE = { face: [] as SkUnit['face'], size: 1, tough: 1 } as unknown as SkUnit;
const TIER = ['I', 'II', 'III'];
const same = (a: Plot | null | undefined, c: number, r: number) => !!a && a[0] === c && a[1] === r;

/** Every plot a unit (or treasury) could go on, in the order they fill: the front of the yard first, its middle rows
 *  first; an Immobile unit beside the front tower first, a treasury at the back. */
function freePlots(s: MState, side: Side, plan: MOrder, kind: BuildKind, u?: SkUnit): Plot[] {
  const taken = (c: number, r: number) => (plan.b ?? []).some(([, x, y]) => x === c && y === r)
    || s.buildings.some((b) => b.side === side && b.c === c && b.r === r && !(plan.sell ?? []).some(([x, y]) => x === c && y === r));
  const out: Plot[] = [];
  if (u?.immobile) for (let t = frontOf(s, side); t < MUSTER.towers.length; t++) out.push([MUSTER.cols + t, 0], [MUSTER.cols + t, 1]);
  const rows = Array.from({ length: MUSTER.rows }, (_, r) => r).sort((a, b) => Math.abs(a - (MUSTER.rows - 1) / 2) - Math.abs(b - (MUSTER.rows - 1) / 2));
  for (let i = 0; i < MUSTER.cols; i++) for (const r of rows) out.push([kind === 'treasury' ? i : MUSTER.cols - 1 - i, r]);
  return out.filter(([c, r]) => !taken(c, r));
}

/** A castle or tower: battlements in its side's colour, its number, and its walls. Dim behind a standing tower. */
function drawFort(ctx: CanvasRenderingContext2D, v: View, a: Agent, color: string, tier: string, sel: boolean) {
  const [x, y] = v.to(a.x, a.y);
  const r = Math.max(6, a.r * v.s);
  if (a.out) {
    // Rubble.
    ctx.fillStyle = 'rgba(150, 140, 125, 0.35)';
    for (const [dx, dy, k] of [[-0.5, 0.2, 0.4], [0.3, -0.3, 0.32], [0.45, 0.45, 0.26], [-0.25, -0.5, 0.22]]) ctx.fillRect(x + dx * r - (k * r) / 2, y + dy * r - (k * r) / 2, k * r, k * r);
    return;
  }
  if (sel) {
    ctx.fillStyle = 'rgba(255, 235, 140, 0.3)';
    ctx.beginPath();
    ctx.arc(x, y, r + 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = a.safe ? 0.65 : 1;
  ctx.fillStyle = color;
  const n = tier ? 8 : 12;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const m = r * 0.32;
    ctx.fillRect(x + Math.cos(t) * r - m / 2, y + Math.sin(t) * r - m / 2, m, m);
  }
  ctx.beginPath();
  ctx.arc(x, y, r * 0.92, 0, Math.PI * 2);
  ctx.fillStyle = '#1a1b21';
  ctx.fill();
  ctx.fillStyle = `${color}40`;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(9, Math.min(22, r * 0.8))}px system-ui, sans-serif`;
  ctx.fillText(tier || '♜', x, y);
  ctx.textBaseline = 'alphabetic';
  const bw = Math.max(22, r * 2.2);
  ctx.fillStyle = 'rgba(0,0,0,0.7)';
  ctx.fillRect(x - bw / 2, y - r - 10, bw, 5);
  ctx.fillStyle = a.hp < a.max * 0.35 ? '#ff7a6b' : color;
  ctx.fillRect(x - bw / 2, y - r - 10, (bw * a.hp) / a.max, 5);
  ctx.globalAlpha = 1;
}

/** Both sides' castles and towers in one strip, the viewer's on the left: walls left, and which can be hit now. */
function LaneStrip({ s, me, names, colors, up }: { s: MState; me: Side; names: Record<Side, string>; colors: Record<Side, string>; up?: Side }) {
  const half = (side: Side) => {
    const forts = [castleOf(s, side), ...towersOf(s, side).slice().reverse()];
    const labels = ['Castle', ...MUSTER.towers.map((t) => t.name).reverse()];
    const cells = forts.map((a, i) => {
      const hp = a.out ? 0 : Math.max(1, Math.ceil(a.hp));
      const says = `${names[side]}: ${labels[i]}${i ? ' tower' : ''}, ${a.out ? 'down' : `${hp} of ${a.max}${a.safe ? ', safe behind a standing tower' : ', can be attacked'}`}`;
      return (
        <span key={i} className={`cw-fort${i ? '' : ' castle'}${a.out ? ' down' : a.safe ? ' safe' : ' open'}`}
          title={says}>
          <i style={{ width: `${(100 * hp) / a.max}%`, background: colors[side] }} />
          <b aria-hidden="true">{a.out ? '✕' : hp}</b>
          <span className="hidden-text">{says}</span>
        </span>
      );
    });
    return <div className={`cw-half${side === me ? '' : ' foe'}`}>{side === me ? cells : cells.reverse()}</div>;
  };
  const name = (side: Side) => <span className={`sk-name${up === side ? ' vs-up' : ''}`} style={{ color: colors[side] }}>{names[side]}</span>;
  return (
    <div className="cw-strip">
      <div className="cw-names">{name(me)}<span className="sk-turn">Round {Math.min(MUSTER.rounds, s.round + 1)}/{MUSTER.rounds}</span>{name(other(me))}</div>
      <div className="cw-lane">{half(me)}{half(other(me))}</div>
    </div>
  );
}

export function MusterPlay(props: Props) {
  const { match, mine } = props;
  const [plan, setPlanNow] = useState<MOrder>({});
  const [past, setPast] = useState<MOrder[]>([]);
  const [pick, setPick] = useState<BuildKind | null>(null);
  const [plot, setPlot] = useState<Plot | null>(null);
  const [fort, setFort] = useState<{ side: Side; i: number } | null>(null);
  const hover = useRef<Plot | null>(null);
  const setPlan = (o: MOrder) => {
    setPast((h) => [...h, plan]);
    setPlanNow(o);
  };
  const now = useRef({ plan, plot, pick, fort });
  // Orders are in: a clean sheet, set before anything draws, as the next to plan may be the other player with a shorter list.
  const [planned, setPlanned] = useState(match.orders.length);
  if (planned !== match.orders.length) {
    setPlanned(match.orders.length);
    setPlanNow({});
    setPast([]);
    setPick(null);
    setPlot(null);
    setFort(null);
  }
  now.current = { plan, plot, pick, fort };
  const planner = toOrder(match);
  const me: Side = mine.length === 1 ? mine[0] : planner;
  const army = (s: Side) => (s === 'a' ? match.a : match.b ?? match.a);
  const colors = { a: army('a').color, b: army('b').color };
  const canPlan = !!match.b && mine.includes(planner) && props.bot !== planner;

  const draw = (ctx: CanvasRenderingContext2D, f: Frame<MState>) => {
    const { plan: P, plot: at, pick: kind, fort: seen } = now.current;
    const v = through(layout(f, me === 'b'), f.cam);
    drawGround(ctx, v, MUSTER.w, MUSTER.h, '#26231c', 4);
    // The lane, worn down the middle.
    fieldRect(ctx, v, MUSTER.castle.x, MUSTER.h / 2 - 2.2, MUSTER.w - MUSTER.castle.x * 2, 4.4, 'rgba(214, 190, 140, 0.07)');
    const planning = !f.run && !MUSTER_RULES.outcome(f.s) && canPlan;
    const u = typeof kind === 'number' ? army(planner).units[kind] : undefined;
    for (const side of ['a', 'b'] as Side[]) {
      const x0 = side === 'a' ? MUSTER.from : MUSTER.w - MUSTER.from - MUSTER.cols * MUSTER.cell;
      fieldRect(ctx, v, x0, yardTop, MUSTER.cols * MUSTER.cell, MUSTER.rows * MUSTER.cell, `${colors[side]}14`);
    }
    // Your side of the line is lit, and the line itself.
    const [from, to] = me === 'a' ? [0, f.s.line] : [f.s.line, MUSTER.w];
    fieldRect(ctx, v, from, 0, to - from, MUSTER.h, 'rgba(255, 244, 214, 0.06)');
    fieldRect(ctx, v, f.s.line - 0.12, 0, 0.24, MUSTER.h, 'rgba(255, 224, 138, 0.55)');
    if (planning) {
      for (let c = 0; c < MUSTER.cols; c++) {
        for (let r = 0; r < MUSTER.rows; r++) {
          const p = plotAt(planner, c, r);
          fieldRect(ctx, v, p.x - MUSTER.cell / 2, p.y - MUSTER.cell / 2, MUSTER.cell, MUSTER.cell, same(at, c, r) ? 'rgba(255, 224, 138, 0.25)' : undefined, 'rgba(255,255,255,0.1)');
        }
      }
      if (kind !== null) {
        for (const [c, r] of freePlots(f.s, planner, P, kind, u)) {
          const p = plotAt(planner, c, r);
          const d = MUSTER.cell * 0.44;
          fieldRect(ctx, v, p.x - d, p.y - d, d * 2, d * 2, same(hover.current, c, r) ? 'rgba(255, 224, 138, 0.4)' : 'rgba(150, 220, 150, 0.14)', 'rgba(150, 220, 150, 0.5)');
        }
      }
    }
    const fight = f.s.fight;
    const lines = planning ? P : {};
    const mineAt = (c: number, r: number) => f.s.buildings.find((b) => b.side === planner && b.c === c && b.r === r);
    const sold = new Set((lines.sell ?? []).map(([c, r]) => mineAt(c, r)?.id));
    const sel = planning && at ? mineAt(at[0], at[1])?.id : undefined;
    // How far a tower (or a gun) you've tapped can reach.
    const ring = seen && !f.run ? towersOf(f.s, seen.side)[seen.i] : sel ? fight.agents.find((a) => a.id === sel && a.u.guns.length) : undefined;
    if (ring && !ring.out) {
      const [x, y] = v.to(ring.x, ring.y);
      ctx.strokeStyle = 'rgba(255, 224, 138, 0.6)';
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, (Math.max(0, ...ring.u.guns.map((g) => g.range)) + ring.r) * v.s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const marks: [Agent, string][] = [];
    for (const a of fight.agents) {
      const tag = a.tag ?? 0;
      if (tag < 0) {
        drawFort(ctx, v, a, colors[a.side], tag === -1 ? '' : TIER[-2 - tag], !!seen && seen.side === a.side && seen.i === -2 - tag);
        continue;
      }
      if (a.out) continue;
      const b = a.struct ? f.s.buildings.find((x) => x.id === a.id) : undefined;
      const lvl = b && b.kind !== 'treasury' ? b.lvl + (lines.up ?? []).filter(([c, r]) => b.side === planner && b.c === c && b.r === r).length : 0;
      drawAgent(ctx, v, a, colors[a.side], { ghost: sold.has(a.id), sel: a.id === sel, label: b?.kind === 'treasury' ? '$' : b ? '' : undefined });
      if (!a.struct && !a.u.face.length && a.r * v.s >= 6) {
        // Militia have no emblem: a chevron in their side's colour.
        const [x, y] = v.to(a.x, a.y);
        const d = a.r * v.s * 0.45;
        ctx.strokeStyle = colors[a.side];
        ctx.lineWidth = 2;
        for (const dy of [-0.35, 0.45]) {
          ctx.beginPath();
          ctx.moveTo(x - d, y + d * (dy + 0.5));
          ctx.lineTo(x, y + d * (dy - 0.4));
          ctx.lineTo(x + d, y + d * (dy + 0.5));
          ctx.stroke();
        }
      }
      if (lvl && v.s >= 7) marks.push([a, '★'.repeat(lvl)]);
    }
    // Levels go on last, along the foot of each building, or the one below would cover them.
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.max(8, Math.min(13, v.s * 0.75))}px system-ui, sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillStyle = '#ffe08a';
    for (const [a, text] of marks) {
      const [x, y] = v.to(a.x, a.y);
      ctx.strokeText(text, x, y + a.r * v.s);
      ctx.fillText(text, x, y + a.r * v.s);
    }
    if (f.run) drawShots(ctx, v, fight, colors);
    // Planned buildings, faint.
    if (planning) {
      for (const [k, c, r] of P.b ?? []) {
        const p = plotAt(planner, c, r);
        drawAgent(ctx, v, { id: 0, side: planner, u: k === -1 ? NO_FACE : army(planner).units[k], x: p.x, y: p.y, r: 0.95, hp: 1, max: 1, cd: [], struct: true, sight: 0, fly: false, brawler: false, bounty: 0, power: 1 },
          colors[planner], { ghost: true, sel: same(at, c, r), label: k === -1 ? '$' : '' });
      }
    }
  };

  const camera = (f: Omit<Frame<MState>, 'cam' | 'frame'>): Cam => {
    if (f.run) {
      // The fight: from behind your front tower to behind theirs, wherever the line has got to.
      if (!isTall(f) && layout(f, false).s >= 8) return { k: 1, x: 0, y: 0 };
      const line = me === 'a' ? f.s.line : MUSTER.w - f.s.line;
      return aim(f, line - 28, line + 28);
    }
    if (!canPlan || MUSTER_RULES.outcome(f.s)) return { k: 1, x: 0, y: 0 };
    // Planning: only as close as it takes for a plot to be easy to hit.
    const cell = layout(f, false).s * MUSTER.cell;
    if (cell >= 26) return { k: 1, x: 0, y: 0 };
    const { pick: kind, plot: at } = now.current;
    const nests = (typeof kind === 'number' && army(planner).units[kind].immobile) || (at && towerOfPlot(at[0]) !== undefined);
    return aim(f, 0, nests ? MUSTER.towers[0].at + 3 : MUSTER.from + MUSTER.cols * MUSTER.cell + 1);
  };

  const plotUnder = (px: number, py: number, box: Box): { x: number; y: number; at: Plot | null } => {
    const [x, y] = layout(box, me === 'b').from(px, py);
    for (let t = 0; t < MUSTER.towers.length; t++) {
      for (const r of [0, 1]) {
        const p = plotAt(planner, MUSTER.cols + t, r);
        if (Math.abs(p.x - x) <= 1.5 && Math.abs(p.y - y) <= 1.5) return { x, y, at: [MUSTER.cols + t, r] };
      }
    }
    const c = Math.floor(((planner === 'a' ? x : MUSTER.w - x) - MUSTER.from) / MUSTER.cell);
    const r = Math.floor((y - yardTop) / MUSTER.cell);
    return { x, y, at: c >= 0 && r >= 0 && c < MUSTER.cols && r < MUSTER.rows ? [c, r] : null };
  };

  const place = (s: MState, kind: BuildKind, [c, r]: Plot) => {
    const next: MOrder = { ...plan, b: [...(plan.b ?? []), [kind === 'treasury' ? -1 : kind, c, r]] };
    // (A card still to pick doesn't stop you planning; the orders can't go until it is.)
    const why = plannedGold(s, match, planner, s.offer[planner]?.length ? { ...next, card: next.card ?? 0 } : next);
    if (typeof why === 'string') toast(why, 'error');
    else {
      setPlan(next);
      setPlot(null);
      setFort(null);
      play('build');
    }
  };

  const onTap = (px: number, py: number, s: MState, box: Box) => {
    if (me !== planner) return;
    const { x, y, at } = plotUnder(px, py, box);
    for (const side of ['a', 'b'] as Side[]) {
      const i = towersOf(s, side).findIndex((t) => !t.out && (t.x - x) ** 2 + (t.y - y) ** 2 <= (t.r + 1) ** 2);
      if (i >= 0) {
        setFort({ side, i });
        setPlot(null);
        return;
      }
    }
    setFort(null);
    if (!at) {
      setPlot(null);
      return;
    }
    const [c, r] = at;
    const going = pick !== null && (plan.sell ?? []).some(([x, y]) => x === c && y === r);
    const built = (!going && s.buildings.some((b) => b.side === planner && b.c === c && b.r === r)) || (plan.b ?? []).some(([, bc, br]) => bc === c && br === r);
    if (built) setPlot(at);
    else if (pick === null) setPlot(null);
    else place(s, pick, at);
  };

  return (
    <VersusShell<MOrder, MState>
      rules={MUSTER_RULES} match={match} mine={mine} bot={props.bot} names={props.names} onOrder={props.onOrder} onResign={props.onResign} claim={props.claim} ended={props.ended} endedAs={props.endedAs} onClose={props.onClose}
      top={() => <><RulesButton name="Castle War" className="ghost sk-icon tap"><ModeIntro mode="muster" open /></RulesButton><span className="grow" /></>}
      hud={(s, up) => <LaneStrip s={s} me={me} names={props.names} colors={colors} up={up} />}
      camera={camera} draw={draw} onTap={onTap} plan={() => now.current.plan}
      onHover={(at, _s, box) => { hover.current = at && plotUnder(at[0], at[1], box).at; }}
      summary={(s) => {
        if (!s.last) return undefined;
        const one = mine.length === 1;
        const who = (side: Side) => (one && side === me ? 'You' : props.names[side]);
        const push = me === 'a' ? s.last.moved : -s.last.moved;
        const parts: string[] = [];
        for (const side of [other(me), me]) {
          for (const i of s.last.fell[side]) parts.push(`${who(other(side))} destroyed ${one && side === me ? 'your' : `${props.names[side]}'s`} ${MUSTER.towers[i].name} tower (+${MUSTER.towers[i].gold} gold).`);
        }
        parts.push(Math.abs(push) < 0.05 ? 'The line held.' : `${push > 0 ? who(me) : who(other(me))} pushed the line ${Math.abs(push).toFixed(0)}".`);
        parts.push(`Walls lost: ${who(me)} ${Math.round(s.last.lost[me])}, ${who(other(me))} ${Math.round(s.last.lost[other(me)])}.`);
        return parts.join(' ');
      }}
      planner={(s, side, send, sending) => (
        <Planner s={s} match={match} side={side} plan={plan} setPlan={setPlan} undo={past.length ? () => { setPlanNow(past[past.length - 1]); setPast(past.slice(0, -1)); setPlot(null); } : undefined}
          pick={pick} setPick={(k) => { setPick(k); setPlot(null); setFort(null); }} plot={plot} setPlot={setPlot} fort={fort} place={(k, at) => place(s, k, at)} send={send} sending={sending} />
      )}
    />
  );
}

/** How a unit fights here, in a few words. */
function style(u: SkUnit): string {
  if (u.immobile) return 'Stays where it is built. Goes in your yard or beside a standing tower.';
  const reach = u.guns.reduce((n, g) => (g.melee ? n : Math.max(n, g.range)), 0);
  const fights = closesIn(u) ? (reach ? `Shoots on the way in (${reach}"), then fights in melee.` : 'Charges in to fight in melee.') : `Holds back and shoots (${reach}").`;
  return `${fights}${u.ambush ? ' Comes in behind their line.' : u.scout ? ' Starts ahead of your line.' : ''}`;
}

function Planner({ s, match, side, plan, setPlan, undo, pick, setPick, plot, setPlot, fort, place, send, sending }: {
  s: MState; match: MMatch; side: Side; plan: MOrder; setPlan: (o: MOrder) => void; undo?: () => void; pick: BuildKind | null; setPick: (k: BuildKind | null) => void;
  plot: Plot | null; setPlot: (p: Plot | null) => void; fort: { side: Side; i: number } | null; place: (k: BuildKind, at: Plot) => void; send: () => Promise<void>; sending: boolean;
}) {
  const units = (side === 'a' ? match.a : match.b!).units;
  const left = plannedGold(s, match, side, plan);
  // (With a card still to pick the orders don't go yet; what they cost is still counted, as if the first were taken.)
  const costed = typeof left === 'string' ? plannedGold(s, match, side, { ...plan, card: s.offer[side]?.length ? plan.card ?? 0 : undefined }) : left;
  const gold = typeof costed === 'string' ? s.gold[side] : costed;
  const offer = s.offer[side];
  const tryPlan = (next: MOrder) => {
    const r = plannedGold(s, match, side, offer?.length ? { ...next, card: next.card ?? 0 } : next);
    if (typeof r === 'string') toast(r, 'error');
    else {
      setPlan(next);
      play('coin');
    }
  };
  const b = plot && s.buildings.find((x) => x.side === side && x.c === plot[0] && x.r === plot[1]);
  const fresh = plot && (plan.b ?? []).find(([, c, r]) => c === plot[0] && r === plot[1]);
  const kindName = (k: BuildKind) => (k === 'treasury' ? 'Treasury' : `${units[k].name}${units[k].immobile ? '' : ' post'}`);
  const ups = (c: number, r: number) => (plan.up ?? []).filter(([x, y]) => x === c && y === r).length;
  const sold = (c: number, r: number) => (plan.sell ?? []).some(([x, y]) => x === c && y === r);
  // What stands once these orders go: for prices (each copy dearer, each treasury dearer) and the income they make.
  const standing = s.buildings.filter((x) => x.side === side && !sold(x.c, x.r)).map((x) => x.kind)
    .concat((plan.b ?? []).map(([k]) => (k === -1 ? 'treasury' : k) as BuildKind));
  const have = (k: BuildKind) => standing.filter((x) => x === k).length;
  const priceOf = (k: BuildKind) => (k === 'treasury' ? treasuryCost(have(k)) : kindCost(match, side, k, have(k)));
  const income = plannedIncome(s, match, side, offer?.length ? { ...plan, card: plan.card ?? 0 } : plan);
  const front = towersOf(s, side)[frontOf(s, side)];
  const needCard = !!offer?.length && plan.card === undefined;

  const tiles: BuildKind[] = ['treasury', ...units.map((_, i) => i)];
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [role=dialog]')) return;
    const n = e.key === '0' ? 9 : Number(e.key) - 1;
    if (Number.isInteger(n) && n >= 0 && n < tiles.length) setPick(pick === tiles[n] ? null : tiles[n]);
    else if (e.key === 'u' && undo) undo();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const spot = pick !== null ? freePlots(s, side, plan, pick, pick === 'treasury' ? undefined : units[pick])[0] : undefined;
  let info: ReactNode;
  if (fort) {
    const t = towersOf(s, fort.side)[fort.i];
    const T = MUSTER.towers[fort.i];
    const own = fort.side === side;
    info = (
      <>
        <b>{own ? 'Your' : 'Their'} {T.name} tower</b>
        <span className="muted">{t.out ? 'Destroyed.' : `${Math.ceil(t.hp)} of ${t.max} walls. Guns reach ${MUSTER.gun.range}", ${T.power}× strength. ${own ? `They get ${T.gold} gold for destroying it.` : `${T.gold} gold for destroying it.`}${t.safe ? ` Safe until the ${MUSTER.towers[fort.i - 1].name} tower falls.` : ''}`}</span>
      </>
    );
  } else if (fresh) {
    info = (
      <>
        <b>{kindName(fresh[0] === -1 ? 'treasury' : fresh[0])} <span className="muted">(planned)</span></b>
        <span className="cw-acts"><button onClick={() => { setPlan({ ...plan, b: (plan.b ?? []).filter((x) => x !== fresh) }); setPlot(null); }}>Remove</button></span>
      </>
    );
  } else if (b) {
    const lvl = b.lvl + ups(b.c, b.r);
    const gone = sold(b.c, b.r);
    info = (
      <>
        <b>{kindName(b.kind)}{b.kind !== 'treasury' && <span className="vs-stars"> {stars(lvl, capOf(match, b))}</span>}{gone && <span className="muted"> (to sell)</span>}</b>
        {!gone && (
          <span className="cw-acts">
            {b.kind !== 'treasury' && lvl < capOf(match, b) && (
              <button className="primary" disabled={upCostOf(match, b, lvl - b.lvl) > gold} onClick={() => tryPlan({ ...plan, up: [...(plan.up ?? []), [b.c, b.r]] })}>Level up {upCostOf(match, b, lvl - b.lvl)}g</button>
            )}
            <button onClick={() => { tryPlan({ ...plan, sell: [...(plan.sell ?? []), [b.c, b.r]], up: (plan.up ?? []).filter(([c, r]) => c !== b.c || r !== b.r) }); setPlot(null); }}>Sell +{Math.floor(b.spent * MUSTER.refund)}g</button>
          </span>
        )}
      </>
    );
  } else if (pick !== null) {
    info = (
      <>
        <b>{kindName(pick)}</b>
        <span className="muted">{pick === 'treasury' ? `+${MUSTER.treasury.income} gold every round.` : style(units[pick])} Tap a green plot, or</span>
        <span className="cw-acts"><button disabled={!spot || priceOf(pick) > gold} onClick={() => spot && place(pick, spot)}>Place it for me</button></span>
      </>
    );
  } else {
    info = <span className="muted">Pick what to build, then tap a green plot. Tap a building to level it up or sell it, or a tower to see its strength.</span>;
  }

  return (
    <div className="cw-dock">
      <div className="cw-build">
        {offer?.length ? <CardPick offer={offer} units={units} picked={plan.card} onPick={(card) => setPlan({ ...plan, card })} /> : null}
        <div className="cw-tiles">
          {tiles.map((k, n) => {
            const u = k === 'treasury' ? undefined : units[k];
            const cost = priceOf(k);
            return (
              <button key={n} className={`cw-tile${pick === k ? ' on' : ''}${cost > gold ? ' dear' : ''}`} aria-pressed={pick === k} onClick={() => setPick(pick === k ? null : k)}>
                <span className="cw-face">{u ? <EmblemBadge emblem={u.face} size={34} title={u.name} /> : <span className="cw-coin">$</span>}{u?.role && <RoleBadge role={u.role} bare />}{have(k) > 0 && <i>×{have(k)}</i>}</span>
                <span className="cw-name">{u ? u.name : 'Treasury'}</span>
                <span className="cw-cost">{cost}g</span>
                {n < 10 && <kbd>{(n + 1) % 10}</kbd>}
              </button>
            );
          })}
        </div>
        <PerkLine perks={s.perks[side]} units={units} />
      </div>
      <div className="cw-orders">
        <div className="cw-gold"><b>{gold}</b> gold <span className="muted">+{income} next round</span></div>
        <div className="cw-info">{info}</div>
        {front && front.hp < front.max - 1e-6 && (
          <button className={`cw-fix${plan.fix ? ' on' : ''}`} aria-pressed={!!plan.fix} disabled={!plan.fix && repairCost(s, side) > gold} onClick={() => tryPlan({ ...plan, fix: plan.fix ? undefined : true })}>
            {plan.fix ? `Repairing your ${MUSTER.towers[frontOf(s, side)].name} tower` : `Repair your ${MUSTER.towers[frontOf(s, side)].name} tower`} <span className="muted">+{Math.round(Math.min(front.max - front.hp, front.max * MUSTER.repair.heal))} walls, {repairCost(s, side)}g</span>
          </button>
        )}
        <div className="cw-go vs-go">
          <button className="ghost" disabled={!undo} onClick={undo} aria-label="Undo"><Icon name="l:rotate-ccw" /> Undo</button>
          <button className="primary grow" disabled={sending || needCard} onClick={send}>{needCard ? 'Pick a card first' : 'Lock in orders'}</button>
        </div>
      </div>
    </div>
  );
}
