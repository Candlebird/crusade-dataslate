import { useMemo, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign } from '../model/types';
import type { ChronicleEntry } from '../rules/chronicle';
import { loadSeen } from '../rules/digest';
import { markRecapSeen, recap, type RecapLine } from '../rules/recap';
import { Glyph, Icon } from './Icon';

/** On a phone, where the map should stay near, it starts as its first line, yours before others', without the two halves. */
const smallNow = () => window.matchMedia('(max-width: 600px), (max-height: 480px)').matches;
const FEW = 3, FEW_SMALL = 1;

/** What changed since you last looked, your own news first. `onJump` shows a line's place on the map, or its game. */
export default function RoundRecap({ c, me, onJump }: { c: Campaign; me: string; onJump: (e: ChronicleEntry) => void }) {
  const { state } = useStore();
  const { email } = useCloud();
  const [seen, setSeen] = useState(loadSeen);
  const [all, setAll] = useState(false);
  const [small] = useState(smallNow);
  const lines = useMemo(() => recap(c, me, seen), [c, me, seen]);
  if (!lines.length) return null;
  const yours = lines.filter((l) => l.own), theirs = lines.filter((l) => !l.own);
  const shown = (l: RecapLine[]) => (all ? l : l.slice(0, FEW));
  const folded = small && !all;
  const hidden = lines.length - (folded ? Math.min(FEW_SMALL, lines.length) : shown(yours).length + shown(theirs).length);
  const read = () => setSeen(markRecapSeen(c, me, state.forces.filter((f) => (email ? f.owner === email : !f.owner)), lines));
  const row = ({ key, entry }: RecapLine) => (
    <li key={key}>
      {entry.sectorId || entry.eventId
        ? <button onClick={() => onJump(entry)}><Glyph g={entry.icon} /><span>{entry.text}</span><Icon name="l:chevron-right" /></button>
        : <span className="recap-line"><Glyph g={entry.icon} /><span>{entry.text}</span></span>}
    </li>
  );
  const more = (hidden > 0 || all) && <button className="ghost recap-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `${hidden} more`}</button>;
  const half = (title: string, items: RecapLine[], none?: string) => (items.length > 0 || none) && (
    <div className="recap-half">
      <h3>{title}</h3>
      {items.length ? (
        <ul>
          {shown(items).map(row)}
        </ul>
      ) : <p className="muted small">{none}</p>}
    </div>
  );
  return (
    <section className="round-recap" aria-label="Since you last looked">
      <div className="recap-head">
        <h2>Since you last looked</h2>
        {small && more}
        <button className="tap" onClick={read}><Icon name="l:check" /> Got it</button>
      </div>
      {folded ? <div className="recap-half"><ul>{lines.slice(0, FEW_SMALL).map(row)}</ul></div> : (
        <div className="recap-halves">
          {half('You', yours, 'Nothing new for you.')}
          {half('Everyone else', theirs)}
        </div>
      )}
      {!small && more}
    </section>
  );
}
