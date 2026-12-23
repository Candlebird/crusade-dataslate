import { useEffect, useRef, useState, type ReactNode } from 'react';
import { other, type Side } from '../../rules/skirmish/data';
import { toOrder } from '../../rules/versus/game';
import {
  MUSTER, MUSTER_RULES, capOf, castleOf, kindCost, plannedGold, plotAt, plannedIncome, treasuryCost, upCostOf, type BuildKind, type MMatch, type MOrder, type MState,
} from '../../rules/versus/muster';
import { CardPick, PerkLine, stars } from './VsGrowth';
import { made } from '../../rules/versus/game';
import { toast } from '../ui';
import { RoleBadge } from '../warpath/RoleBadge';
import { drawAgent, drawGround, drawShots, fieldRect, fitView, type View } from './drawFight';
import { VersusShell, type Frame } from './VersusShell';
import { RulesButton } from '../GameRules';
import { ModeIntro } from './ModeIntro';
import { play } from '../../sound/sound';

// Muster on screen: the field with your castle on the left (or, on a tall phone, at the bottom). Between rounds: pick
// what to build (a treasury, or a post for one of your list's units) and tap a plot of your yard; tap a building to
// upgrade or sell it; then lock in orders. The war carries on where it left off.

type Box = Pick<Frame<unknown>, 'w' | 'h' | 'top' | 'bottom'>;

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

/** The view, with the field mirrored when `flip` so the viewer's castle is on their end. */
function layout(f: Box, flip: boolean): View {
  const bh = Math.max(80, f.h - f.top - f.bottom);
  const turn = f.h > f.w * 1.1;
  const v = fitView(MUSTER.w, MUSTER.h, 4, f.top, f.w - 8, bh, turn);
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

const yardTop = (MUSTER.h - MUSTER.rows * MUSTER.cell) / 2;
const TREASURY_FACE = made('Treasury', { quality: 6, defense: 4, tough: 1 });

export function MusterPlay(props: Props) {
  const { match, mine } = props;
  const [plan, setPlan] = useState<MOrder>({});
  const [pick, setPick] = useState<BuildKind | null>(null);
  const [plot, setPlot] = useState<[number, number] | null>(null);
  const planRef = useRef(plan);
  planRef.current = plan;
  const plotRef = useRef(plot);
  plotRef.current = plot;
  useEffect(() => {
    setPlan({});
    setPlot(null);
  }, [match.orders.length]);
  const planner = toOrder(match);
  const me: Side = mine.length === 1 ? mine[0] : planner;
  const army = (s: Side) => (s === 'a' ? match.a : match.b ?? match.a);
  const colors = { a: army('a').color, b: army('b').color };

  const draw = (ctx: CanvasRenderingContext2D, f: Frame<MState>) => {
    const v = layout(f, me === 'b');
    drawGround(ctx, v, MUSTER.w, MUSTER.h, '#26231c', 4);
    const planning = !f.run && !MUSTER_RULES.outcome(f.s) && !!match.b && mine.includes(planner) && props.bot !== planner;
    for (const side of ['a', 'b'] as Side[]) {
      const x0 = side === 'a' ? MUSTER.from : MUSTER.w - MUSTER.from - MUSTER.cols * MUSTER.cell;
      fieldRect(ctx, v, x0, yardTop, MUSTER.cols * MUSTER.cell, MUSTER.rows * MUSTER.cell, `${colors[side]}14`);
      if (planning && side === planner) {
        for (let c = 0; c < MUSTER.cols; c++) {
          for (let r = 0; r < MUSTER.rows; r++) {
            const p = plotAt(side, c, r);
            const on = plotRef.current?.[0] === c && plotRef.current?.[1] === r;
            fieldRect(ctx, v, p.x - MUSTER.cell / 2, p.y - MUSTER.cell / 2, MUSTER.cell, MUSTER.cell, on ? 'rgba(255, 224, 138, 0.25)' : undefined, 'rgba(255,255,255,0.08)');
          }
        }
      }
    }
    // Your side of the line is lit.
    const [from, to] = me === 'a' ? [0, f.s.line] : [f.s.line, MUSTER.w];
    fieldRect(ctx, v, from, 0, to - from, MUSTER.h, 'rgba(255, 244, 214, 0.08)');
    // The battle line.
    fieldRect(ctx, v, f.s.line - 0.12, 0, 0.24, MUSTER.h, 'rgba(255, 224, 138, 0.55)');
    const fight = f.s.fight;
    const sold = new Set((planning ? planRef.current.sell ?? [] : []).map(([c, r]) => {
      const b = f.s.buildings.find((x) => x.side === planner && x.c === c && x.r === r);
      return b?.id;
    }));
    const sel = planning && plotRef.current ? f.s.buildings.find((b) => b.side === planner && b.c === plotRef.current![0] && b.r === plotRef.current![1])?.id : undefined;
    for (const a of fight.agents) {
      if (a.out) continue;
      const b = a.struct ? f.s.buildings.find((x) => x.id === a.id) : undefined;
      const label = b && b.kind !== 'treasury' && b.lvl ? '★'.repeat(b.lvl) : b?.kind === 'treasury' ? '$' : undefined;
      drawAgent(ctx, v, a, colors[a.side], { ghost: sold.has(a.id), sel: a.id === sel, label, noBar: false });
    }
    if (f.run) drawShots(ctx, v, fight, colors);
    // Each castle's name, beside it on the field's side of the screen.
    const fieldTop = Math.min(v.to(0, 0)[1], v.to(MUSTER.w, MUSTER.h)[1]);
    for (const side of ['a', 'b'] as Side[]) {
      const c = castleOf(f.s, side);
      const [x, y] = v.to(c.x, c.y);
      const r = c.r * v.s;
      const text = mine.length === 1 && side === me ? 'Your castle' : `${props.names[side]}'s castle`;
      ctx.font = '600 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = colors[side];
      const half = ctx.measureText(text).width / 2 + 4;
      ctx.fillText(text, Math.min(Math.max(x, half), f.w - half), y - r - 22 > fieldTop ? y - r - 9 : y + r + 16);
    }
    // Planned buildings, faint.
    if (planning) {
      for (const [k, c, r] of planRef.current.b ?? []) {
        const p = plotAt(planner, c, r);
        const u = k === -1 ? TREASURY_FACE : army(planner).units[k];
        drawAgent(ctx, v, { id: 0, side: planner, u, x: p.x, y: p.y, r: 0.95, hp: 1, max: 1, cd: [], struct: true, sight: 0, fly: false, brawler: false, bounty: 0, power: 1 },
          colors[planner], { ghost: true, sel: plotRef.current?.[0] === c && plotRef.current?.[1] === r, label: k === -1 ? '$' : '' });
      }
    }
  };

  const onTap = (px: number, py: number, s: MState, box: Box) => {
    if (me !== planner) return;
    const [x, y] = layout(box, me === 'b').from(px, py);
    const fx = planner === 'a' ? x : MUSTER.w - x;
    const c = Math.floor((fx - MUSTER.from) / MUSTER.cell);
    const r = Math.floor((y - yardTop) / MUSTER.cell);
    if (c < 0 || r < 0 || c >= MUSTER.cols || r >= MUSTER.rows) {
      setPlot(null);
      return;
    }
    const built = s.buildings.some((b) => b.side === planner && b.c === c && b.r === r) || (plan.b ?? []).some(([, bc, br]) => bc === c && br === r);
    if (built || pick === null) {
      setPlot(built ? [c, r] : null);
      return;
    }
    const next: MOrder = { ...plan, b: [...(plan.b ?? []), [pick === 'treasury' ? -1 : pick, c, r]] };
    const why = plannedGold(s, match, planner, next);
    if (typeof why === 'string') toast(why, 'error');
    else {
      setPlan(next);
      setPlot(null);
      play('build');
    }
  };

  return (
    <VersusShell<MOrder, MState>
      rules={MUSTER_RULES} match={match} mine={mine} bot={props.bot} names={props.names} onOrder={props.onOrder} onResign={props.onResign} claim={props.claim} ended={props.ended} endedAs={props.endedAs} onClose={props.onClose}
      top={(s) => (
        <>
          <RulesButton name="Castle War" className="ghost sk-icon tap"><ModeIntro mode="muster" open /></RulesButton>
          <span className="sk-turn">Round {Math.min(MUSTER.rounds, s.round + 1)}/{MUSTER.rounds}</span>
          {(['a', 'b'] as Side[]).map((side) => {
            const c = castleOf(s, side);
            return <span key={side} className="sk-turn" style={{ color: colors[side] }}>▣ {Math.max(0, Math.ceil(c.out ? 0 : c.hp))}</span>;
          })}
        </>
      )}
      draw={draw} onTap={onTap} plan={() => planRef.current}
      summary={(s) => {
        if (!s.last) return undefined;
        const who = (side: Side) => (mine.length === 1 && side === me ? 'you' : props.names[side]);
        const push = me === 'a' ? s.last.moved : -s.last.moved;
        const held = me === 'a' ? s.line - MUSTER.w / 2 : MUSTER.w / 2 - s.line;
        const line = Math.abs(push) < 0.05 ? 'The line held.' : `${push > 0 ? who(me) : who(other(me))} pushed the line ${Math.abs(push).toFixed(1)}".`;
        const where = Math.abs(held) < 0.5 ? '' : ` It is ${Math.abs(held).toFixed(0)}" into ${held > 0 ? `${props.names[other(me)]}'s` : mine.length === 1 ? 'your' : `${props.names[me]}'s`} half (that army fights ${Math.round(Math.abs(held) * MUSTER.line.home * 100)}% harder for it).`;
        return `Last round: ${line}${where} Walls lost: ${who(me)} ${Math.round(s.last.lost[me])}, ${who(other(me))} ${Math.round(s.last.lost[other(me)])}.`;
      }}
      planner={(s, side, send, sending) => (
        <MusterPlanner s={s} match={match} side={side} plan={plan} setPlan={setPlan} pick={pick} setPick={setPick} plot={plot} setPlot={setPlot} send={send} sending={sending} />
      )}
    />
  );
}

function MusterPlanner({ s, match, side, plan, setPlan, pick, setPick, plot, setPlot, send, sending }: {
  s: MState; match: MMatch; side: Side; plan: MOrder; setPlan: (o: MOrder) => void; pick: BuildKind | null; setPick: (k: BuildKind | null) => void;
  plot: [number, number] | null; setPlot: (p: [number, number] | null) => void; send: () => Promise<void>; sending: boolean;
}) {
  const units = (side === 'a' ? match.a : match.b!).units;
  const left = plannedGold(s, match, side, plan);
  const gold = typeof left === 'string' ? s.gold[side] : left;
  const tryPlan = (next: MOrder) => {
    const r = plannedGold(s, match, side, next);
    if (typeof r === 'string') toast(r, 'error');
    else {
      setPlan(next);
      play('coin');
    }
  };
  const at = (c: number, r: number) => s.buildings.find((b) => b.side === side && b.c === c && b.r === r);
  const b = plot && at(plot[0], plot[1]);
  const fresh = plot && (plan.b ?? []).find(([, c, r]) => c === plot[0] && r === plot[1]);
  const kindName = (k: BuildKind) => (k === 'treasury' ? 'Treasury' : `${units[k].name} ${units[k].immobile ? 'tower' : 'post'}`);
  const ups = (c: number, r: number) => (plan.up ?? []).filter(([x, y]) => x === c && y === r).length;
  const sold = (c: number, r: number) => (plan.sell ?? []).some(([x, y]) => x === c && y === r);
  // What stands once these orders go: for prices (each copy dearer, each treasury dearer) and the income they make.
  const standing = s.buildings.filter((x) => x.side === side && !sold(x.c, x.r)).map((x) => x.kind)
    .concat((plan.b ?? []).map(([k]) => (k === -1 ? 'treasury' : k) as BuildKind));
  const have = (k: number) => standing.filter((x) => x === k).length;
  const treasuries = standing.filter((x) => x === 'treasury').length;
  const income = plannedIncome(s, match, side, plan);
  const offer = s.offer[side];
  const anything = !!(plan.b?.length || plan.up?.length || plan.sell?.length || plan.card !== undefined);
  return (
    <>
      {offer?.length ? <CardPick offer={offer} units={units} picked={plan.card} onPick={(card) => setPlan({ ...plan, card })} /> : null}
      <div className="sk-row small">
        <span className="grow"><b>{gold}</b> gold · +{income} a round (every building adds to it), and gold for kills</span>
      </div>
      <div className="sk-chips two">
        <button className={`sk-chip${pick === 'treasury' ? ' on' : ''}`} onClick={() => { setPick(pick === 'treasury' ? null : 'treasury'); setPlot(null); }}>
          Treasury <span className="muted">{treasuryCost(treasuries)}g, +{MUSTER.treasury.income}/round</span>
        </button>
        {units.map((u, i) => (
          <button key={i} className={`sk-chip${pick === i ? ' on' : ''}`} onClick={() => { setPick(pick === i ? null : i); setPlot(null); }}>
            {u.role && <RoleBadge role={u.role} bare />} {u.name} <span className="muted">{kindCost(match, side, i, have(i))}g{have(i) ? ` · ${have(i)} up` : ''}{u.immobile ? ' · tower' : u.ambush ? ' · ambush' : u.scout ? ' · scout' : ''}</span>
          </button>
        ))}
      </div>
      {fresh ? (
        <div className="sk-row small">
          <span className="grow">{kindName(fresh[0] === -1 ? 'treasury' : fresh[0])} (planned)</span>
          <button onClick={() => { setPlan({ ...plan, b: (plan.b ?? []).filter((x) => x !== fresh) }); setPlot(null); }}>Remove</button>
        </div>
      ) : b ? (
        <div className="sk-row small">
          <span className="grow">{kindName(b.kind)}{b.kind !== 'treasury' ? <span className="vs-stars"> {stars(b.lvl + ups(b.c, b.r), capOf(match, b))}</span> : null}{sold(b.c, b.r) ? ' (to sell)' : ''}</span>
          {!sold(b.c, b.r) && (
            <button onClick={() => { tryPlan({ ...plan, sell: [...(plan.sell ?? []), [b.c, b.r]], up: (plan.up ?? []).filter(([c, r]) => c !== b.c || r !== b.r) }); setPlot(null); }}>
              Sell +{Math.floor(b.spent * MUSTER.refund)}g
            </button>
          )}
          {b.kind !== 'treasury' && b.lvl + ups(b.c, b.r) < capOf(match, b) && !sold(b.c, b.r) && (
            <button className="primary" onClick={() => tryPlan({ ...plan, up: [...(plan.up ?? []), [b.c, b.r]] })}>Level up {upCostOf(match, b, ups(b.c, b.r))}g</button>
          )}
        </div>
      ) : (pick !== null || s.round === 0) && (
        <div className="sk-row small muted">
          {pick !== null ? `Tap a plot of your yard to build ${pick === 'treasury' ? 'a Treasury' : `a ${units[pick].name} ${units[pick].immobile ? 'tower' : 'post'}`} there.`
            : `Pick what to build, then tap your yard. A post musters its unit at the line each round (front plots stand in front), then once more as reserves; Immobile units go up as towers. Each copy costs more; levels are the cheap way to grow. Tap a building to level it up or sell it.`}
        </div>
      )}
      <PerkLine perks={s.perks[side]} units={units} />
      <div className="sk-row vs-go">
        <span className="grow" />
        {anything && <button className="ghost" onClick={() => { setPlan({}); setPlot(null); }}>Reset</button>}
        <button className="primary" disabled={sending || (!!offer?.length && plan.card === undefined)} onClick={send}>Lock in orders</button>
      </div>
    </>
  );
}
