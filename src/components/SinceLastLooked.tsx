import { useEffect, useMemo, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import { digest, freshItems, loadSeen, saveSeen } from '../rules/digest';
import { recap } from '../rules/recap';
import { href } from '../route';
import { Panel } from './ui';
import { Glyph } from './Icon';

const SHOWN = 8;

/** Last round (the home page): its turn report, and the news you haven't marked seen, each a link to the thing itself. */
export default function SinceLastLooked() {
  const { state } = useStore();
  const cloud = useCloud();
  const c = state.campaign;
  const mine = useMemo(() => state.forces.filter((f) => (cloud.email ? f.owner === cloud.email : !f.owner)), [state.forces, cloud.email]);
  const me = mine.map((f) => f.nexus?.factionId).find((id) => id && c?.factions.some((x) => x.id === id));
  const items = useMemo(() => digest(c, mine, me), [c, mine, me]);
  const [seen, setSeen] = useState(loadSeen);
  const [all, setAll] = useState(false);
  // The campaign page's recap tells the same news: read here, it is read there too.
  const known = () => [...items.map((i) => i.key), ...(c && me ? recap(c, me, null).map((l) => l.key) : [])];

  // A first visit (once there is news, so a page still syncing doesn't count) starts with everything seen.
  useEffect(() => {
    if (seen || items.length === 0) return;
    const keys = known();
    saveSeen(keys);
    setSeen(new Set(keys));
  }, [seen, items]);

  const fresh = seen ? freshItems(items, seen) : [];
  const last = c?.reports?.[c.reports.length - 1];
  const link = last && !fresh.some((i) => i.key === `report:${last.round}`) ? last.round : undefined;
  if (fresh.length === 0 && link === undefined) return null;
  const markSeen = () => {
    const keys = known();
    saveSeen(keys);
    setSeen(new Set(keys));
  };
  return (
    <Panel id="home.digest" title="Last round" extra={fresh.length > 0 && <button onClick={markSeen}>Mark all seen</button>}>
      {link !== undefined && <p><a href={href.campaign('map', `report-${link}`)}>Round {link}'s turn report</a>{fresh.length === 0 && <span className="muted"> · nothing new since you last looked</span>}</p>}
      <ul className="report">
        {(all ? fresh : fresh.slice(0, SHOWN)).map((i) => (
          <li key={i.key}><span className="report-icon"><Glyph g={i.icon} /></span><a href={i.href}>{i.text}</a></li>
        ))}
      </ul>
      {!all && fresh.length > SHOWN && <button className="ghost small" onClick={() => setAll(true)}>{fresh.length - SHOWN} more</button>}
    </Panel>
  );
}
