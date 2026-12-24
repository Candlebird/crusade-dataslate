import type { SortieSquad } from '../../rules/sortie';
import { hpOf, maxOf } from '../../rules/sortie';
import { Icon } from '../Icon';

/** Past this many models a squad's figures are drawn small. */
const MANY = 6;

/** A squad on the field, model by model: each figure fills with the wounds it has left. A lone model gets one long bar. */
export function Troop({ s }: { s: SortieSquad }) {
  const left = hpOf(s);
  const all = maxOf(s);
  const lone = s.models.length === 1;
  return (
    <span className={`sortie-troop${lone ? ' lone' : s.models.length > MANY ? ' many' : ''}`}>
      {s.models.map((m, i) => {
        const down = m.hp <= 0;
        const share = Math.max(0, m.hp) / m.max;
        return (
          <span key={i} className={`sortie-fig${down ? ' down' : ''}${m.routed ? ' routed' : ''}${m.shaken ? ' shaken' : ''}${share <= 1 / 3 ? ' low' : share <= 2 / 3 ? ' hurt' : ''}`}>
            {down ? <Icon name="g:death-skull" /> : <i style={lone ? { width: `${share * 100}%` } : { height: `${share * 100}%` }} />}
          </span>
        );
      })}
      <span className="sortie-troop-n">{left}<span>/{all}</span></span>
    </span>
  );
}

const STATUS_NAME: Record<string, string> = { slow: 'slowed', stun: 'stunned', daze: 'dazed', mark: 'marked', bleed: 'bleeding' };

/** What is on a squad: its shield, shaken nerves and statuses. */
export function Marks({ s, round }: { s: SortieSquad; round: number }) {
  const on = Object.entries(s.status).filter(([, r]) => (r ?? -1) >= round).map(([k]) => STATUS_NAME[k] ?? k);
  const shaken = s.models.some((m) => m.shaken && m.hp > 0 && !m.routed);
  if (!on.length && !shaken && !s.shield) return null;
  return (
    <span className="sortie-marks">
      {s.shield > 0 && <span className="shield" data-tip={`Soaks the next ${s.shield} wounds`}><Icon name="g:shield" /> {s.shield}</span>}
      {shaken && <span className="bad"><Icon name="g:knocked-out-stars" /> shaken</span>}
      {on.map((x) => <span key={x}>{x}</span>)}
    </span>
  );
}
