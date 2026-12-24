import type { ReactNode } from 'react';
import type { Blocked } from '../rules/hexActions';
import { Icon } from './Icon';

/** One thing to do: its name and cost, and, once tapped, what it means and the button that does it. */
export function Act({ id, open, onOpen, icon, tone, label, detail, cost, children }: {
  id: string; open: string; onOpen: (id: string) => void; icon: ReactNode; tone?: 'move' | 'attack' | 'on'; label: ReactNode; detail?: ReactNode; cost?: ReactNode; children: ReactNode;
}) {
  const on = open === id;
  return (
    <li className={`hex-act${tone ? ` is-${tone}` : ''}${on ? ' open' : ''}`}>
      <button className="hex-act-head" aria-expanded={on} onClick={() => onOpen(on ? '' : id)}>
        <span className="hex-act-icon">{icon}</span>
        <span className="grow"><b>{label}</b>{detail && <span className="muted small">{detail}</span>}</span>
        {cost && <span className="hex-act-cost">{cost}</span>}
        <Icon name={on ? 'l:chevron-down' : 'l:chevron-right'} />
      </button>
      {on && <div className="hex-act-body small">{children}</div>}
    </li>
  );
}

/** What can't be done now, folded away with the reasons. */
export function NotNow({ items, label }: { items: Blocked[]; label: string }) {
  if (!items.length) return null;
  return (
    <details className="hex-not small">
      <summary>{label}</summary>
      <ul>{items.map((x) => <li key={x.label}><b>{x.label}</b> <span className="muted">{x.why}</span></li>)}</ul>
    </details>
  );
}
