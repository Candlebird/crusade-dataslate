import type { ReactNode } from 'react';
import { woundsLeft } from '../rules/zone/combat';
import { explain, tellingLines } from '../rules/zone/explain';
import { previewText, type AttackKind, type ZPreview } from '../rules/zone/preview';
import type { LogLine, ZUnit } from '../rules/zone/state';

// The parts of a zone battle's turn that say what will happen and what just did: the enemies an attack can go to, each
// with its likely result, and the line above the board for the last activation.

/** The enemies in reach, one row each; a tap attacks (or for a charge, goes on to the square to strike from). */
export function TargetList({ targets, kind, previews, face, onPick }: {
  targets: ZUnit[]; kind: AttackKind; previews: Map<string, ZPreview>; face: (u: ZUnit) => ReactNode; onPick: (u: ZUnit) => void;
}) {
  return (
    <div className="zb-targets">
      {targets.map((t) => {
        const p = previews.get(t.id);
        return (
          <button key={t.id} onClick={() => onPick(t)} data-target={t.id}>
            <span className="zb-target-face">{face(t)}</span>
            <span className="zb-target-text">
              <b>{t.name}</b>
              <span className="small">{p ? previewText(p, t, kind) : `${woundsLeft(t)} wounds left`}</span>
            </span>
            {p && p.kill >= 0.05 && <i className="zb-target-kill" style={{ width: `${Math.round(p.kill * 100)}%` }} />}
          </button>
        );
      })}
    </div>
  );
}

/** What the last activation came to, with how the dice added up. */
export function LastAction({ lines, tone }: { lines: LogLine[]; tone: (l: LogLine) => string }) {
  const told = tellingLines(lines);
  if (!told.length) return <div className="zb-now small idle" aria-hidden="true" />;
  return (
    <div className="zb-now small" role="status">
      {told.slice(0, 4).map((l, i) => {
        const why = explain(l);
        return <span key={i} className={`zb-now-line ${tone(l)}`}>{l.text}{why && <span className="muted"> {why}.</span>}</span>;
      })}
    </div>
  );
}
