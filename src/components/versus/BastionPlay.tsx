import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { other, type Side } from '../../rules/skirmish/data';
import {
  BASTION, BASTION_RULES, SENDS, cellAt, incomeOf, placeCost, planned, sendCost, upCost, wavePreview, type BMatch, type BOrder, type BState,
} from '../../rules/versus/bastion';
import { levelCap } from '../../rules/versus/growth';
import { CardPick, PerkLine, stars } from './VsGrowth';
import { addAgent, newFight } from '../../rules/versus/fight';
import { toOrder } from '../../rules/versus/game';
import { toast } from '../ui';
import { RoleBadge } from '../warpath/RoleBadge';
import { drawAgent, drawGround, drawShots, fieldRect, fitView, type View } from './drawFight';
import { VersusShell, type Frame } from './VersusShell';
import { RulesButton } from '../GameRules';
import { ModeIntro } from './ModeIntro';
import { play } from '../../sound/sound';

// Bastion on screen: both lanes side by side (yours on the left), creeps coming down from the top. Between waves:
// pick one of your list's units and tap a cell of your grid to put it there; tap a defender to upgrade or sell it;
// send raiders at the other player's next wave; then lock in orders.

const GAP = 3;
const CREEP_COLOR = '#c9a0ff';
type Box = Pick<Frame<unknown>, 'w' | 'h' | 'top' | 'bottom'>;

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

const layout = (f: Box) => fitView(BASTION.w * 2 + GAP, BASTION.h + 2, 4, f.top, f.w - 8, Math.max(80, f.h - f.top - f.bottom));


export function BastionPlay(props: Props) {
  const { match, mine } = props;
  const [plan, setPlan] = useState<BOrder>({});
  const [pick, setPick] = useState<number | null>(null);
  const [cell, setCell] = useState<[number, number] | null>(null);
  const planRef = useRef(plan);
  planRef.current = plan;
  const selRef = useRef(cell);
  selRef.current = cell;
  // A new round: start a fresh plan.
  useEffect(() => {
    setPlan({});
    setCell(null);
  }, [match.orders.length]);
  const planner = toOrder(match);
  // The lane shown on the left: yours (or, passing the phone, the side giving orders).
  const left: Side = mine.length === 1 ? mine[0] : planner;
  const army = (s: Side) => (s === 'a' ? match.a : match.b ?? match.a);

  const drawLane = (ctx: CanvasRenderingContext2D, v: View, s: BState, side: Side, f: Frame<BState>, planning: boolean) => {
    // Your lane is lit, the other one dim.
    drawGround(ctx, v, BASTION.w, BASTION.h, side === left ? '#2a3b2c' : '#172019', 4);
    // Where creeps come in, and where they get through.
    fieldRect(ctx, v, 0, -1, BASTION.w, 1, 'rgba(201, 160, 255, 0.25)');
    fieldRect(ctx, v, 0, BASTION.h - 1, BASTION.w, 1, 'rgba(255, 110, 90, 0.35)');
    const run = f.run?.fights[side];
    const [nx, ny] = v.to(BASTION.w / 2, -0.5);
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = army(side).color;
    ctx.fillText(mine.length === 1 && side === left ? 'Your lane' : `${props.names[side]}'s lane`, nx, ny, BASTION.w * v.s);
    ctx.textBaseline = 'alphabetic';
    const sel = selRef.current;
    if (planning) {
      for (let c = 0; c < BASTION.cols; c++) {
        for (let r = 0; r < BASTION.rows; r++) {
          const on = !!sel && sel[0] === c && sel[1] === r;
          fieldRect(ctx, v, c * BASTION.cell, BASTION.top + r * BASTION.cell, BASTION.cell, BASTION.cell, on ? 'rgba(255, 224, 138, 0.25)' : undefined, 'rgba(255,255,255,0.08)');
        }
      }
    }
    if (run) {
      for (const a of run.agents) if (!a.out && !(a.wait! > 0)) drawAgent(ctx, v, a, a.side === side ? army(side).color : CREEP_COLOR);
      drawShots(ctx, v, run, { a: side === 'a' ? army('a').color : CREEP_COLOR, b: side === 'b' ? army('b').color : CREEP_COLOR });
      return;
    }
    // Between waves: the defenders at their posts (the plan, on your own lane while you make it).
    const st = planning ? planned(s, match, side, planRef.current) : s.sides[side];
    const defs = typeof st === 'string' ? s.sides[side].defs : st.defs;
    const fake = newFight();
    const units = army(side).units;
    for (const d of defs) {
      const p = cellAt(d.c, d.r);
      const a = addAgent(fake, { side, u: units[d.u], x: p.x, y: p.y });
      const fresh = planning && !s.sides[side].defs.some((x) => x.c === d.c && x.r === d.r);
      const on = planning && !!sel && sel[0] === d.c && sel[1] === d.r;
      drawAgent(ctx, v, a, army(side).color, { ghost: fresh, sel: on, label: d.lvl ? '★'.repeat(d.lvl) : undefined });
    }
  };

  const draw = (ctx: CanvasRenderingContext2D, f: Frame<BState>) => {
    const v = layout(f);
    const planning = !f.run && !BASTION_RULES.outcome(f.s) && !!match.b && mine.includes(planner) && props.bot !== planner;
    drawLane(ctx, laneView(v, 0), f.s, left, f, planning && left === planner);
    drawLane(ctx, laneView(v, BASTION.w + GAP), f.s, other(left), f, false);
  };

  const onTap = (px: number, py: number, s: BState, box: Box) => {
    if (left !== planner) return;
    const [x, y] = laneView(layout(box), 0).from(px, py);
    const c = Math.floor(x / BASTION.cell);
    const r = Math.floor((y - BASTION.top) / BASTION.cell);
    if (c < 0 || r < 0 || c >= BASTION.cols || r >= BASTION.rows) {
      setCell(null);
      return;
    }
    const now = planned(s, match, planner, plan);
    const there = typeof now !== 'string' && now.defs.find((d) => d.c === c && d.r === r);
    if (there || pick === null) {
      setCell(there ? [c, r] : null);
      return;
    }
    const next: BOrder = { ...plan, p: [...(plan.p ?? []), [pick, c, r]] };
    const why = planned(s, match, planner, next);
    if (typeof why === 'string') toast(why, 'error');
    else {
      setPlan(next);
      setCell(null);
      play('build');
    }
  };

  return (
    <VersusShell<BOrder, BState>
      onRoundEnd={(s) => { if (s.last && s.last.leaked.a + s.last.leaked.b > 0) play('leak'); }}
      rules={BASTION_RULES} match={match} mine={mine} bot={props.bot} names={props.names} onOrder={props.onOrder} onResign={props.onResign} claim={props.claim} ended={props.ended} endedAs={props.endedAs} onClose={props.onClose}
      top={(s) => (
        <>
          <RulesButton name="Bastion" className="ghost sk-icon tap"><ModeIntro mode="bastion" open /></RulesButton>
          <span className="sk-turn">Wave {Math.min(BASTION.waves, s.wave + 1)}/{BASTION.waves}</span>
          <span className="sk-turn">Ground: {props.names[left]} {Math.max(0, s.sides[left].ground)} · {props.names[other(left)]} {Math.max(0, s.sides[other(left)].ground)}</span>
          <span className="vs-tug" style={{ background: army(other(left)).color }}><i style={{ width: `${Math.min(100, Math.max(0, (s.sides[left].ground / (2 * BASTION.ground)) * 100))}%`, background: army(left).color }} /></span>
        </>
      )}
      draw={draw} onTap={onTap} plan={() => planRef.current}
      summary={(s) => {
        if (!s.last) return undefined;
        const l = s.last;
        const mineIs = mine.length === 1 ? 'You' : props.names[left];
        const got = left === 'a' ? l.moved : -l.moved;
        const rally = l.rally[left] ? ` ${mineIs} got ${l.rally[left]} gold to rally with.` : l.rally[other(left)] ? ` ${props.names[other(left)]} got ${l.rally[other(left)]} gold to rally with.` : '';
        return `Last wave: ${mineIs} cleared in ${Math.round(l.time[left])}s and let ${l.leaked[left]} through; ${props.names[other(left)]} in ${Math.round(l.time[other(left)])}s and ${l.leaked[other(left)]}. ${got === 0 ? 'No ground changed hands.' : `${got > 0 ? mineIs : props.names[other(left)]} took ${Math.abs(got)} ground.`}${rally}`;
      }}
      planner={(s, side, send, sending) => (
        <BastionPlanner s={s} match={match} side={side} plan={plan} setPlan={setPlan} pick={pick} setPick={setPick} cell={cell} setCell={setCell} send={send} sending={sending} />
      )}
    />
  );
}

function BastionPlanner({ s, match, side, plan, setPlan, pick, setPick, cell, setCell, send, sending }: {
  s: BState; match: BMatch; side: Side; plan: BOrder; setPlan: (o: BOrder) => void; pick: number | null; setPick: (n: number | null) => void;
  cell: [number, number] | null; setCell: (c: [number, number] | null) => void; send: () => Promise<void>; sending: boolean;
}) {
  const units = (side === 'a' ? match.a : match.b!).units;
  const me = s.sides[side];
  const now = planned(s, match, side, plan);
  const after = typeof now === 'string' ? me : now;
  const tryPlan = (next: BOrder) => {
    const r = planned(s, match, side, next);
    if (typeof r === 'string') toast(r, 'error');
    else {
      setPlan(next);
      play('coin');
    }
  };
  const def = cell && after.defs.find((d) => d.c === cell[0] && d.r === cell[1]);
  const was = def && me.defs.find((d) => d.c === def.c && d.r === def.r);
  const sends = plan.send ?? [];
  const next = s.wave + 1;
  const coming = useMemo(() => wavePreview(match.seed, next, me.incoming), [match.seed, next, me.incoming]);
  const have = (u: number) => after.defs.filter((d) => d.u === u).length;
  const anything = !!(plan.p?.length || plan.up?.length || plan.sell?.length || sends.length || plan.card !== undefined);
  return (
    <>
      {me.offer?.length ? <CardPick offer={me.offer} units={units} picked={plan.card} onPick={(card) => setPlan({ ...plan, card })} /> : null}
      <div className="sk-row small">
        <span className="grow"><b>{after.gold}</b> gold · +{incomeOf(s, side) + (after.bonus - me.bonus)} a wave</span>
      </div>
      <div className="sk-row small vs-wave">
        <span className="grow">
          <b>Wave {next}</b> <span className="muted">({Math.round((next % BASTION.cardsEvery === 0 ? BASTION.stake.boss : BASTION.stake.wave) * (1 + BASTION.stake.grow * (next - 1)))} ground rides on it)</span><b>:</b>{' '}
          {coming.map((g, i) => (
            <span key={i} className={g.sent ? 'sk-strike' : undefined}>
              {i ? ', ' : ''}{g.n} {g.name}{g.sent ? ' (sent at you)' : ''}{g.counter ? <span className="muted"> — {g.counter}</span> : null}
            </span>
          ))}
        </span>
      </div>
      <div className="sk-chips two">
        {units.map((u, i) => (
          <button key={i} className={`sk-chip${pick === i ? ' on' : ''}`} onClick={() => { setPick(pick === i ? null : i); setCell(null); }}>
            {u.role && <RoleBadge role={u.role} bare />} {u.name} <span className="muted">{placeCost(u, have(i))}g{have(i) ? ` · ${have(i)} out` : ''}{u.immobile ? ' · Immobile' : ''}</span>
          </button>
        ))}
      </div>
      {def ? (
        <div className="sk-row small">
          <span className="grow">{units[def.u].name} <span className="vs-stars">{stars(def.lvl, levelCap(units[def.u]))}</span></span>
          {!was ? (
            <button onClick={() => { setPlan({ ...plan, p: (plan.p ?? []).filter(([, c, r]) => c !== def.c || r !== def.r), up: (plan.up ?? []).filter(([c, r]) => c !== def.c || r !== def.r) }); setCell(null); }}>Remove</button>
          ) : (
            <button onClick={() => { tryPlan({ ...plan, sell: [...(plan.sell ?? []), [def.c, def.r]], up: (plan.up ?? []).filter(([c, r]) => c !== def.c || r !== def.r) }); setCell(null); }}>
              Sell +{Math.floor(was.spent * BASTION.refund)}g
            </button>
          )}
          {def.lvl < levelCap(units[def.u]) && <button className="primary" onClick={() => tryPlan({ ...plan, up: [...(plan.up ?? []), [def.c, def.r]] })}>Level up {upCost(units[def.u], def.lvl)}g</button>}
        </div>
      ) : (pick !== null || s.wave === 0) && (
        <div className="sk-row small muted">{pick !== null ? `Tap a cell of your grid to put ${units[pick].name} there (${placeCost(units[pick], have(pick))}g).` : 'Pick a unit, then tap your grid to place it. Each copy of a unit costs more; levels are the cheap way to grow. Tap a defender to level it up or sell it.'}</div>
      )}
      <PerkLine perks={me.perks} units={units} />
      <div className="sk-chips">
        {SENDS.map((x, k) => {
          const n = sends.filter((y) => y === k).length;
          return (
            <button key={k} className={`sk-chip${n ? ' on' : ''}`} onClick={() => tryPlan({ ...plan, send: [...sends, k] })}>
              Send {x.name} <span className="muted">{sendCost(k, next)}g, +{x.income}/wave{n ? ` ×${n}` : ''}</span>
            </button>
          );
        })}
        {sends.length > 0 && <button className="sk-chip ghost" onClick={() => setPlan({ ...plan, send: [] })}>Clear sends</button>}
      </div>
      <div className="sk-row vs-go">
        <span className="grow small muted">{s.wave === 0 && "Sends join the other lane's next wave and raise your income for good; they cost more as the waves grow."}</span>
        {anything && <button className="ghost" onClick={() => { setPlan({}); setCell(null); }}>Reset</button>}
        <button className="primary" disabled={sending || (!!me.offer?.length && plan.card === undefined)} onClick={send}>Lock in orders</button>
      </div>
    </>
  );
}
