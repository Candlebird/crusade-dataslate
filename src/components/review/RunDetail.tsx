import { useState } from 'react';
import type { RunLog } from '../../rules/runLog';
import { N, WAYPOINTS } from '../../rules/training/map';
import type { WaveNote } from '../../rules/training/types';
import { TRAINING } from '../../rules/downtimeData';

// One finished game, opened from the review list: the waves (base HP each cost), the units and what they did, the
// cards, the last maze and the log.

/** Base HP lost on each wave, as bars on one baseline. A tooltip gives the wave's whole note. */
function WaveChart({ waves }: { waves: WaveNote[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!waves.length) return <p className="muted small">No wave notes: this run was logged before they were kept.</p>;
  const H = 120;
  const top = Math.max(10, ...waves.map((w) => w.lost ?? 0));
  const col = 14;
  const W = waves.length * col;
  const h = hover !== null ? waves[hover] : undefined;
  return (
    <div className="review-chart">
      <div className="review-chart-head small">
        <b>Base HP lost per wave</b>
        <span className="muted"> (the base holds {TRAINING.baseHp}; one wave can take at most {Math.round(TRAINING.leak.waveCap * TRAINING.baseHp)})</span>
      </div>
      <div className="review-chart-scroll">
        <svg width={W + 30} height={H + 24} role="img" aria-label="Base HP lost on each wave">
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line x1={26} x2={W + 30} y1={H - t * H + 2} y2={H - t * H + 2} className="review-grid" />
              <text x={22} y={H - t * H + 6} className="review-axis" textAnchor="end">{Math.round(t * top)}</text>
            </g>
          ))}
          {waves.map((w, i) => {
            const v = w.lost ?? 0;
            const bh = Math.max(v > 0 ? 2 : 0, (v / top) * H);
            const x = 28 + i * col;
            return (
              <g key={w.w} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={x - 1} y={0} width={col} height={H + 22} fill="transparent" />
                {bh > 0 && <path d={`M${x + 1},${H + 2} v${-(bh - 3)} q0,-3 3,-3 h${col - 8} q3,0 3,3 v${bh - 3} z`} className={`review-bar${w.fell ? ' fell' : ''}${hover === i ? ' on' : ''}`} />}
                {(w.boss || w.fly) && <text x={x + col / 2 - 1} y={H + 16} textAnchor="middle" className="review-axis">{w.boss ? 'B' : 'F'}</text>}
                {(i % 5 === 4 || i === 0) && !(w.boss || w.fly) && <text x={x + col / 2 - 1} y={H + 16} textAnchor="middle" className="review-axis">{w.w}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="review-chart-tip small" aria-live="polite">
        {h ? (
          <>Wave <b>{h.w}</b>{h.kind ? ` (${h.kind})` : ''}{h.boss ? ', boss' : ''}{h.fly ? ', flying' : ''}: {h.n} enemies, {h.leaked ?? 0} through,{' '}
            <b>{h.lost ?? 0} base HP lost</b> ({h.hpIn} going in). {h.units ?? 0} units out; units dealt {(h.uDealt ?? 0).toLocaleString()}, Shards and defences {(h.dDealt ?? 0).toLocaleString()}.
            {h.credits !== undefined ? ` ${h.credits} credits after.` : ''}{h.fell ? ' The run ended here.' : ''}</>
        ) : <span className="muted">Hover a bar for the wave. B: boss wave, F: flying wave.</span>}
      </div>
    </div>
  );
}

/** The run's last maze: units, defences, Shards and rubble on the map, with the route's pads and base. */
function Maze({ maze }: { maze: NonNullable<RunLog['maze']> }) {
  const s = 4;
  const fill = { u: 'var(--gold)', d: 'var(--cyan)', s: 'var(--muted)', r: 'var(--line-2)' } as const;
  return (
    <figure className="review-maze">
      <svg viewBox={`0 0 ${N * s} ${N * s}`} width={N * s} height={N * s} role="img" aria-label="The maze at the end of the run">
        <rect width={N * s} height={N * s} className="review-maze-bg" />
        <polyline points={WAYPOINTS.map((p) => `${(p.x + 1) * s},${(p.y + 1) * s}`).join(' ')} className="review-route" />
        {WAYPOINTS.map((p, i) => (
          <rect key={i} x={p.x * s} y={p.y * s} width={2 * s} height={2 * s} className={i === 0 ? 'review-spawn' : i === WAYPOINTS.length - 1 ? 'review-base' : 'review-pad'} />
        ))}
        {maze.map((p, i) => (
          <rect key={i} x={p.x * s + 0.5} y={p.y * s + 0.5} width={2 * s - 1} height={2 * s - 1} rx={p.k === 'u' ? 2 : 0} fill={fill[p.k]}>
            {p.n && <title>{p.n}</title>}
          </rect>
        ))}
      </svg>
      <figcaption className="small muted">
        <span className="review-key" style={{ background: 'var(--gold)' }} /> unit <span className="review-key" style={{ background: 'var(--cyan)' }} /> defence{' '}
        <span className="review-key" style={{ background: 'var(--muted)' }} /> Shard <span className="review-key" style={{ background: 'var(--line-2)' }} /> rubble.
        The line runs from the spawn over each pad to the base (red).
      </figcaption>
    </figure>
  );
}

export function RunDetail({ l, onDelete }: { l: RunLog; onDelete?: () => void }) {
  const [allLog, setAllLog] = useState(false);
  const training = l.mode === 'training' || l.mode === 'siege';
  const log = allLog ? l.log : l.log.slice(-60);
  return (
    <div className="review-detail">
      <p className="small" style={{ marginTop: 0 }}>
        <b>{l.result}</b>
        {training && <> · {l.credits ?? 0} credits unspent · Luck {l.luck ?? 0} · {l.mends ?? 0} mends{l.dmg !== undefined ? ` · ${l.dmg.toLocaleString()} damage to the colossus` : ''}</>}
        {l.auto && <> · <span className="tag">Auto</span> the bot played some of it</>}
      </p>
      {training && <WaveChart waves={l.waves ?? []} />}
      {!!l.checks?.length && (
        <div className="table-wrap">
          <table className="small review-checks">
            <thead><tr><th>Damage check</th><th className="num">Damage</th><th>Dealt by</th></tr></thead>
            <tbody>
              {l.checks.map((c, i) => (
                <tr key={i}>
                  <td>Check {i + 1} · wave {c.wave}</td>
                  <td className="num"><b>{c.dmg.toLocaleString()}</b></td>
                  <td>
                    {c.by.length
                      ? c.by.map((b) => `${b.name} ${b.dealt.toLocaleString()} (${c.dmg ? Math.round((b.dealt / c.dmg) * 100) : 0}%)`).join(' · ')
                      : <span className="muted">nothing hurt it</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="review-detail-cols">
        <div className="table-wrap">
          <table className="small">
            <thead><tr><th>Unit</th><th className="num">Pts</th>{training && <th className="num">Out after</th>}<th className="num">Damage</th><th className="num">Kills</th><th>Notes</th></tr></thead>
            <tbody>
              {l.units.map((u, i) => (
                <tr key={i}>
                  <td>{u.name}</td>
                  <td className="num">{u.points ?? ''}</td>
                  {training && <td className="num">{u.at !== undefined ? `wave ${u.at}` : ''}</td>}
                  <td className="num">{u.dealt?.toLocaleString() ?? ''}</td>
                  <td className="num">{u.kills ?? ''}</td>
                  <td className="muted">{[u.spec, u.up ? `${u.up} level-up${u.up === 1 ? '' : 's'}` : '', u.note].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!!l.cards?.length && <p className="small"><b>{l.mode === 'sortie' ? 'Boons' : l.mode === 'warpath' ? 'Doctrines' : 'Cards'}:</b> {l.cards.join(', ')}</p>}
          {!!l.trophies?.length && <p className="small"><b>Trophies:</b> {l.trophies.join(', ')}</p>}
        </div>
        {l.maze && l.maze.length > 0 && <Maze maze={l.maze} />}
      </div>
      <details className="review-log">
        <summary className="small">Log ({l.log.length} lines)</summary>
        {l.log.length > 60 && (
          <button className="small" onClick={() => setAllLog(!allLog)}>{allLog ? 'Show the last 60' : `Show all ${l.log.length}`}</button>
        )}
        <ol className="small" start={allLog ? 1 : Math.max(1, l.log.length - 59)}>
          {log.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      </details>
      {onDelete && <div className="row" style={{ justifyContent: 'flex-end' }}><button className="danger small" onClick={onDelete}>Delete this log</button></div>}
    </div>
  );
}
