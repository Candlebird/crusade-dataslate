import { useEffect, useRef, type ReactNode } from 'react';
import { EmblemBadge } from '../Emblem';
import { RoleBadge } from '../warpath/RoleBadge';
import type { Side } from '../../rules/skirmish/data';
import { gunNames, modelsLeft, unitOf, volley, type Body, type World } from '../../rules/skirmish/sim';
import type { SkGun, SkUnit } from '../../rules/skirmish/army';

// The pieces of Barrage's dock: a tile for each unit and each weapon, and buttons that keep going while they're held.

/** One ranged weapon's aim this turn; a held weapon doesn't fire. */
export interface GunAim { ang: number; pow: number; hold: boolean }

/** An angle kept inside what a turn may send (see turnProblem), whichever way round it was turned. */
export const wrapAngle = (a: number) => (((Math.round(a) + 900) % 3600) + 3600) % 3600 - 900;

/** An angle as a player reads it: degrees up from the ground, on the side it faces. */
export function angleText(ang: number): string {
  const a = wrapAngle(ang) / 10;
  const left = a > 90;
  const up = left ? 180 - a : a;
  return `${left ? '◀ ' : ''}${up.toFixed(1)}°${left ? '' : ' ▶'}`;
}

/** A tile for each unit: its badge, its strength, and whether it can be picked. */
export function UnitTiles({ w, side, units, chosen, why, mark, onPick }: {
  w: World;
  side: Side;
  units: number[];
  chosen?: number | null;
  /** Why a unit can't be picked, if it can't. */
  why?: (i: number) => string | undefined;
  /** A line under the name instead of its strength. */
  mark?: (i: number, u: SkUnit) => ReactNode;
  onPick: (i: number) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // Keep the chosen tile in sight when it was picked on the field.
  useEffect(() => {
    const r = row.current;
    const t = r?.querySelector<HTMLElement>('.on');
    if (r && t && (t.offsetLeft < r.scrollLeft || t.offsetLeft + t.offsetWidth > r.scrollLeft + r.clientWidth)) r.scrollLeft = t.offsetLeft - 40;
  }, [chosen]);
  return (
    <div className="bg-tiles" ref={row}>
      {units.map((i, n) => {
        const u = w.armies[side].units[i];
        const b = w.bodies.find((x) => x.side === side && x.i === i);
        const no = why?.(i);
        return (
          <button key={i} className={`bg-tile${i === chosen ? ' on' : ''}`} aria-pressed={i === chosen} disabled={!!no} data-tip={no} onClick={() => onPick(i)}>
            <span className="bg-face"><EmblemBadge emblem={u.face} size={30} title={u.name} />{u.role && <RoleBadge role={u.role} bare />}</span>
            <span className="bg-tile-text">
              <span className="bg-tile-name">{u.name}</span>
              <span className="bg-tile-sub">{mark?.(i, u) ?? (b && strengthText(w, b))}</span>
              {b && <span className="bg-hp"><i style={{ width: `${(100 * b.hp) / b.max}%`, background: w.armies[side].color }} /></span>}
            </span>
            {n < 9 && <kbd>{n + 1}</kbd>}
          </button>
        );
      })}
    </div>
  );
}

const strengthText = (w: World, b: Body) => {
  const u = unitOf(w, b);
  return u.size > 1 ? `${modelsLeft(w, b)} of ${u.size}` : `${Math.ceil(b.hp)} of ${b.max} wounds`;
};

const gunRules = (g: SkGun) => [`${g.range}"`, g.ap && `AP${g.ap}`, g.blast > 1 && `Blast ${g.blast}`, g.deadly > 1 && `Deadly ${g.deadly}`, g.indirect && 'no wind'].filter(Boolean).join(' · ');

/** A tile for each ranged weapon, with its aim, and one for the melee weapons. */
export function GunTiles({ w, body, ranged, chosen, aimOf, far, strikes, onPick }: {
  w: World;
  body: Body;
  ranged: number[];
  chosen: number;
  aimOf: (i: number) => GunAim;
  /** Weapons that can't reach any enemy from where the unit will stand. */
  far: Set<number>;
  /** What the melee weapons will do. */
  strikes: string | undefined;
  onPick: (i: number) => void;
}) {
  const u = unitOf(w, body);
  const blades = u.guns.filter((g) => g.melee);
  return (
    <div className="bg-guns">
      {ranged.map((i) => {
        const g = u.guns[i];
        const at = aimOf(i);
        return (
          <button key={i} className={`bg-gun${i === chosen ? ' on' : ''}${at.hold ? ' held' : ''}`} aria-pressed={i === chosen} onClick={() => onPick(i)}>
            <b>{g.name}{volley(w, body, g).n > 1 && ` ×${volley(w, body, g).n}`}</b>
            <span className="muted">{gunRules(g)}</span>
            <span className="bg-gun-aim">{at.hold ? (far.has(i) ? 'Out of reach' : 'Holds fire') : `${angleText(at.ang)} at ${at.pow}%`}</span>
          </button>
        );
      })}
      {blades.length > 0 && (
        <div className={`bg-gun melee${strikes ? ' ready' : ''}`}>
          <b>{gunNames(blades)}</b>
          <span className="muted">Melee</span>
          <span className="bg-gun-aim">{strikes ?? 'Strikes on contact'}</span>
        </div>
      )}
    </div>
  );
}

/** A button that goes on repeating, faster and faster, while it's held down. */
export function HoldButton({ label, onStep, children }: { label: string; onStep: () => void; children: ReactNode }) {
  const step = useRef(onStep);
  step.current = onStep;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const held = useRef(false);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const start = () => {
    held.current = false;
    let wait = 110;
    const again = () => {
      held.current = true;
      step.current();
      wait = Math.max(28, wait * 0.93);
      timer.current = setTimeout(again, wait);
    };
    stop();
    timer.current = setTimeout(again, 380);
  };
  return (
    <button className="bg-step" aria-label={label} title={label} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      // A click is one step, unless the press already took some.
      onClick={() => { if (!held.current) step.current(); held.current = false; }}>{children}</button>
  );
}
