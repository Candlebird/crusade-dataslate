import { useEffect, useRef, useState } from 'react';
import type { SortieFx } from '../../rules/sortie';
import { playBlows } from '../../sound/games';
import { Icon } from '../Icon';

/** How long a blow's number stays up, and the gap between blows that land together (ms). */
const BLOW_MS = 950;
const BLOW_GAP = 120;
/** How long a shot takes to cross the field: the number, the flash and the shake wait for it (ms). */
const FLY_MS = 130;
/** How long a "Destroyed" or "Routed!" stamp stays over a squad that is gone (ms). */
const STAMP_MS = 1300;

interface Point { x: number; y: number }
interface Blow extends SortieFx { a: Point; b: Point; delay: number; stack: number }

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The striker's card lunges (or kicks back from its guns), and the struck one jolts and flashes. */
function jolt(el: HTMLElement, f: Blow) {
  if (still() || f.sure || f.mended) return;
  const card = (key: string) => [...el.querySelectorAll<HTMLElement>('[data-sq]')].find((x) => x.dataset.sq === key);
  const dir = Math.sign(f.b.x - f.a.x) || 1;
  const by = f.melee ? 9 * dir : -3 * dir;
  card(f.from)?.animate([{ transform: 'none' }, { transform: `translateX(${by}px)`, offset: 0.35 }, { transform: 'none' }], { duration: 220, delay: f.delay, easing: 'ease-out' });
  if (!f.dmg) return;
  const hard = Math.min(7, 2 + f.dmg / 3);
  card(f.to)?.animate(
    [
      { transform: 'none', filter: 'none' }, { transform: `translateX(${hard * dir}px)`, filter: 'brightness(1.9)', offset: 0.15 },
      { transform: `translateX(${-hard * 0.6 * dir}px)`, filter: 'brightness(1.25)', offset: 0.45 }, { transform: 'none', filter: 'none' },
    ],
    { duration: 260, delay: f.delay + FLY_MS, easing: 'ease-out' },
  );
}

/** Each new blow in the fight: the shot or the slash, the wounds over the target, and a stamp over a squad it finished. */
export function Blows({ fx, field }: { fx?: SortieFx[]; field: React.RefObject<HTMLDivElement | null> }) {
  const seen = useRef(fx?.[fx.length - 1]?.n ?? 0);
  const [shown, setShown] = useState<Blow[]>([]);
  const timers = useRef<number[]>([]);
  // Where each card stood last time: a squad that fled is already gone from the field.
  const last = useRef(new Map<string, Point>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const now = new Map<string, Point>();
    el.querySelectorAll<HTMLElement>('[data-sq]').forEach((x) => {
      const r = x.getBoundingClientRect();
      now.set(x.dataset.sq!, { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 });
    });
    const before = last.current;
    last.current = now;
    const mid = (key: string) => now.get(key) ?? before.get(key);
    // A new fight counts its blows from the start again.
    if ((fx?.[fx.length - 1]?.n ?? 0) < seen.current) seen.current = 0;
    const fresh = (fx ?? []).filter((f) => f.n > seen.current);
    if (!fresh.length) return;
    seen.current = fresh[fresh.length - 1].n;
    playBlows(fresh, BLOW_GAP);
    const add: Blow[] = [];
    // Numbers landing on the same squad stack up rather than overlap.
    const onto = new Map<string, number>();
    fresh.forEach((f, i) => {
      const a = mid(f.from);
      const b = mid(f.to);
      const stack = onto.get(f.to) ?? 0;
      onto.set(f.to, stack + 1);
      if (a && b) add.push({ ...f, a, b, delay: i * BLOW_GAP, stack });
    });
    if (!add.length) return;
    add.forEach((f) => jolt(el, f));
    setShown((xs) => [...xs, ...add]);
    const done = new Set(add.map((x) => x.n));
    const ms = FLY_MS + (add.some((x) => x.routed || x.gone) ? STAMP_MS : BLOW_MS);
    timers.current.push(window.setTimeout(() => setShown((xs) => xs.filter((x) => !done.has(x.n))), ms + add[add.length - 1].delay));
  });
  if (!shown.length) return null;
  return (
    <>
      <svg className="sortie-fx" aria-hidden="true">
        {shown.filter((f) => !f.sure && !f.mended).map((f) => {
          const cls = `${f.mine ? 'mine' : 'foe'}${f.dmg ? '' : ' miss'}`;
          const at = { animationDelay: `${f.delay}ms` };
          const hit = { animationDelay: `${f.delay + FLY_MS}ms` };
          return (
            <g key={f.n}>
              {f.melee
                // Two cuts across the target.
                ? [-1, 1].map((k) => <path key={k} pathLength={1} className={`sortie-slash ${cls}`} style={hit} d={`M${f.b.x - 26} ${f.b.y - 15 * k} Q${f.b.x} ${f.b.y - 4 * k} ${f.b.x + 26} ${f.b.y + 15 * k}`} />)
                : <line pathLength={1} className={`sortie-shot ${cls}`} style={at} x1={f.a.x} y1={f.a.y} x2={f.b.x} y2={f.b.y} />}
              {!!f.dmg && <circle className={`sortie-burst ${cls}`} style={hit} cx={f.b.x} cy={f.b.y} r={18 + Math.min(16, f.dmg)} />}
            </g>
          );
        })}
      </svg>
      {shown.map((f) => (
        <span
          key={f.n}
          className={`sortie-dmg${f.mended ? ' heal' : f.mine ? ' mine' : ' foe'}${f.dmg || f.mended ? '' : ' miss'}${f.dmg >= 10 ? ' big' : ''}`}
          style={{ left: f.b.x, top: f.b.y - f.stack * 24 - (f.gone || f.routed ? 26 : 0), animationDelay: `${f.delay + FLY_MS}ms` }}
          aria-hidden="true"
        >
          {f.mended ? `+${f.mended}` : f.dmg ? `-${f.dmg}` : f.hits ? 'saved' : 'miss'}
        </span>
      ))}
      {/* A squad that is gone: a stamp over where it stood, after its wounds land. */}
      {shown.filter((f) => f.routed || f.gone).map((f) => (
        <span
          key={`r${f.n}`}
          className={`sortie-rout${f.mine ? ' mine' : ' foe'}`}
          style={{ left: f.b.x, top: f.b.y, animationDelay: `${f.delay + FLY_MS + 160}ms` }}
          aria-hidden="true"
        >
          {f.gone ? <><Icon name="g:death-skull" /> Destroyed</> : 'Routed!'}
        </span>
      ))}
    </>
  );
}
