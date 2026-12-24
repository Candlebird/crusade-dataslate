import { useEffect, useRef, useState } from 'react';
import type { SortieFx } from '../../rules/sortie';
import { playBlows } from '../../sound/games';

/** How long a blow's trail and number stay up, and the gap between blows that land together (ms). */
const BLOW_MS = 950;
const BLOW_GAP = 120;
/** How long a "Routed!" stamp stays over a squad that broke (ms). */
const ROUT_MS = 1800;

interface Blow extends SortieFx { x1: number; y1: number; x2: number; y2: number; delay: number; stack: number }

/** Trails from striker to struck, with the wounds dealt floating over the target, for each new blow in the fight. */
export function Blows({ fx, field }: { fx?: SortieFx[]; field: React.RefObject<HTMLDivElement | null> }) {
  const seen = useRef(fx?.[fx.length - 1]?.n ?? 0);
  const [shown, setShown] = useState<Blow[]>([]);
  const timers = useRef<number[]>([]);
  // Where each card stood last time: a squad the blow destroyed is already gone from the field.
  const last = useRef(new Map<string, { x: number; y: number }>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const now = new Map<string, { x: number; y: number }>();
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
      if (a && b) add.push({ ...f, x1: a.x, y1: a.y, x2: b.x, y2: b.y, delay: i * BLOW_GAP, stack });
    });
    if (!add.length) return;
    setShown((xs) => [...xs, ...add]);
    const done = new Set(add.map((x) => x.n));
    const ms = add.some((x) => x.routed) ? ROUT_MS + BLOW_MS / 3 : BLOW_MS;
    timers.current.push(window.setTimeout(() => setShown((xs) => xs.filter((x) => !done.has(x.n))), ms + add[add.length - 1].delay));
  });
  if (!shown.length) return null;
  return (
    <>
      <svg className="sortie-fx" aria-hidden="true">
        {shown.map((f) => (
          <line
            key={f.n}
            x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2}
            className={`sortie-trail${f.mine ? ' mine' : ' foe'}${f.melee ? ' melee' : ''}${f.dmg ? '' : ' miss'}`}
            style={{ animationDelay: `${f.delay}ms` }}
          />
        ))}
      </svg>
      {shown.map((f) => (
        <span
          key={f.n}
          className={`sortie-dmg${f.mine ? ' mine' : ' foe'}${f.dmg ? '' : ' miss'}`}
          style={{ left: f.x2, top: f.y2 - f.stack * 22, animationDelay: `${f.delay}ms` }}
          aria-hidden="true"
        >
          {f.dmg ? `-${f.dmg}` : f.hits ? 'saved' : 'miss'}
        </span>
      ))}
      {/* A squad that broke: a stamp over where it stood, after its wounds land. */}
      {shown.filter((f) => f.routed).map((f) => (
        <span
          key={`r${f.n}`}
          className={`sortie-rout${f.mine ? ' mine' : ' foe'}`}
          style={{ left: f.x2, top: f.y2, animationDelay: `${f.delay + BLOW_MS / 3}ms` }}
          aria-hidden="true"
        >
          Routed!
        </span>
      ))}
    </>
  );
}
