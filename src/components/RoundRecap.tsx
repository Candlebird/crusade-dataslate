import { useMemo, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign } from '../model/types';
import type { ChronicleEntry } from '../rules/chronicle';
import { loadSeen } from '../rules/digest';
import { markRecapSeen, recap, type RecapLine } from '../rules/recap';
import { Glyph, Icon } from './Icon';

/** How many lines of each half show before "more": fewer on a phone, where the map should stay near. */
const shownNow = () => (window.matchMedia('(max-width: 600px), (max-height: 480px)').matches ? 2 : 3);

/** What changed since you last looked, your own news first. `onJump` shows a line's place on the map, or its game. */
export default function RoundRecap({ c, me, onJump }: { c: Campaign; me: string; onJump: (e: ChronicleEntry) => void }) {
  const { state } = useStore();
  const { email } = useCloud();
  const [seen, setSeen] = useState(loadSeen);
  const [all, setAll] = useState(false);
  const [few] = useState(shownNow);
  const lines = useMemo(() => recap(c, me, seen), [c, me, seen]);
  if (!lines.length) return null;
  const yours = lines.filter((l) => l.own), theirs = lines.filter((l) => !l.own);
  const shown = (l: RecapLine[]) => (all ? l : l.slice(0, few));
  const hidden = lines.length - shown(yours).length - shown(theirs).length;
  const read = () => setSeen(markRecapSeen(c, me, state.forces.filter((f) => (email ? f.owner === email : !f.owner)), lines));
  const half = (title: string, items: RecapLine[], none?: string) => (items.length > 0 || none) && (
    <div className="recap-half">
      <h3>{title}</h3>
      {items.length ? (
        <ul>
          {shown(items).map(({ key, entry }) => (
            <li key={key}>
              {entry.sectorId || entry.eventId
                ? <button onClick={() => onJump(entry)}><Glyph g={entry.icon} /><span>{entry.text}</span><Icon name="l:chevron-right" /></button>
                : <span className="recap-line"><Glyph g={entry.icon} /><span>{entry.text}</span></span>}
            </li>
          ))}
        </ul>
      ) : <p className="muted small">{none}</p>}
    </div>
  );
  return (
    <section className="round-recap" aria-label="Since you last looked">
      <div className="recap-head">
        <h2>Since you last looked</h2>
        <button className="tap" onClick={read}><Icon name="l:check" /> Got it</button>
      </div>
      <div className="recap-halves">
        {half('You', yours, 'Nothing new for you.')}
        {half('Everyone else', theirs)}
      </div>
      {(hidden > 0 || all) && <button className="ghost recap-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `${hidden} more`}</button>}
    </section>
  );
}
