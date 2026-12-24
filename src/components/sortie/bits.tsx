import { IconText } from '../Icon';
import { SORTIE } from '../../rules/downtimeData';
import type { SortieModel, SortieSquad } from '../../rules/sortie';

// Small pieces the Sortie screens share.

/** One model's wounds: pips when there are few, a bar when there are many. */
export function Hp({ hp, max }: { hp: number; max: number }) {
  const left = Math.max(0, hp);
  if (max > 12) {
    return (
      <span className="sortie-bar" data-tip={`${left}/${max} wounds`}>
        <span style={{ width: `${(left / max) * 100}%` }} />
      </span>
    );
  }
  return (
    <span className="sortie-pips" data-tip={`${left}/${max} wounds`}>
      {Array.from({ length: max }, (_, i) => <i key={i} className={i < left ? 'on' : ''} />)}
    </span>
  );
}

/** A model on the field: its face, its wounds and what's on it. */
export function Token({ face, m, current }: { face: React.ReactNode; m: { hp: number; max: number } & Partial<SortieModel>; current?: boolean }) {
  const down = m.hp <= 0;
  const marks = [m.shaken ? '≈' : '', m.routed ? 'fled' : ''].filter(Boolean).join(' ');
  return (
    <span className={`sortie-token${down ? ' down' : ''}${m.routed ? ' routed' : ''}${current ? ' current' : ''}`} data-tip={down ? 'Fallen' : m.routed ? 'Routed' : m.shaken ? 'Shaken' : undefined}>
      {face}
      <Hp hp={m.hp} max={m.max} />
      {marks && <span className="sortie-mark"><IconText text={marks} /></span>}
    </span>
  );
}

/** A party unit's stress: when the bar fills, it cracks for a round. */
export function Stress({ v }: { v?: number }) {
  const n = Math.min(SORTIE.stress.max, v ?? 0);
  return (
    <span className={`sortie-stress${n >= SORTIE.stress.max * 0.7 ? ' high' : ''}`} data-tip={`Stress ${+n.toFixed(1)}/${SORTIE.stress.max}: when full, the unit cracks for a round`}>
      <span style={{ width: `${(n / SORTIE.stress.max) * 100}%` }} />
    </span>
  );
}

/** The statuses on a squad this round. */
export const statusesOf = (s: SortieSquad, round: number) => Object.entries(s.status).filter(([, r]) => (r ?? -1) >= round).map(([k]) => k);

/** Wounds each party unit dealt and took, as bars. */
export function Meter({ rows, title }: { rows: { name: string; dealt: number; taken: number }[]; title: string }) {
  const top = Math.max(1, ...rows.map((r) => Math.max(r.dealt, r.taken)));
  if (!rows.some((r) => r.dealt || r.taken)) return null;
  return (
    <div className="sortie-meter small">
      <div className="sortie-side-head">{title}</div>
      {rows.map((r, i) => (
        <div key={i} className="sortie-meter-line">
          <span className="sortie-meter-name">{r.name}</span>
          <span className="sortie-meter-bars">
            <span className="dealt" style={{ width: `${(r.dealt / top) * 100}%` }} />
            <span className="taken" style={{ width: `${(r.taken / top) * 100}%` }} />
          </span>
          <span className="sortie-meter-num">{r.dealt} <span className="muted">/ {r.taken}</span></span>
        </div>
      ))}
      <div className="muted">Wounds dealt / taken.</div>
    </div>
  );
}
