import { useMemo, type ReactNode } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign } from '../model/types';
import { currentRound } from '../rules/nexus';
import { autoRounds, roundEndsAt } from '../rules/rounds';
import { roundStart, foughtFor, myDetachments, revealOrders } from '../rules/orders';
import { meetingState, meetings } from '../rules/meetings';
import { factionStatus, gmTodos, roundTodos, type RoundTodo } from '../rules/roundStatus';
import { href } from '../route';
import { lockedIn, useSealedOrders } from './sealedOrders';
import { Panel, toast } from './ui';
import FixMistake from './FixMistake';
import { Glyph, Icon } from './Icon';

/** The to-do list itself: each line a link to where it's done, the ones lost at round end marked. */
export function TodoList({ items }: { items: RoundTodo[] }) {
  return (
    <ul className="todo-list">
      {items.map((t) => (
        <li key={t.key} className={t.urgent ? 'todo-urgent' : undefined}>
          <a href={t.href} onClick={() => { if (location.hash === t.href) document.getElementById('war-round')?.scrollIntoView({ behavior: 'smooth' }); }}>
            <span className="todo-icon" aria-hidden><Glyph g={t.icon} /></span>
            <span className="grow">
              {t.text}
              {t.urgent && <span className="tag next small" data-tip="Lost, or goes against you, if it's still open when the round ends">Before the round ends</span>}
            </span>
            <Icon name="l:chevron-right" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** What a player's faction (me) could still do this round, the sealed orders first. */
export function useRoundItems(c: Campaign, me: string): RoundTodo[] {
  const { state } = useStore();
  const cloud = useCloud();
  const { current, revealed, declared, counting } = useSealedOrders(c);
  return useMemo(() => {
    const out = roundTodos(c, state.forces, me);
    if (!current) return out;
    const mine = myDetachments(c, state.forces, cloud.email).filter((f) => f.nexus!.factionId === me);
    const round = currentRound(c);
    for (const a of revealOrders(roundStart(c, current.round), counting, current.round, state.forces).attacks) {
      if (a.factionId !== me || foughtFor(c, a, round)) continue;
      const s = c.sectors.find((x) => x.id === a.sectorId);
      out.unshift({ key: `attack:${a.sectorId}:${a.forceId ?? ''}`, icon: '⚔', href: href.campaign('map', a.sectorId),
        text: `Your attack on ${s?.name ?? 'a sector'} is waiting to be fought.` });
    }
    // Two detachments ran into each other: this side hasn't said whether it fights.
    const start = roundStart(c, current.round);
    for (const m of meetings(start, { moves: revealOrders(start, counting, current.round, state.forces).moves }, state.forces)) {
      const side = mine.find((f) => m.sides.includes(f.id));
      if (!side || meetingState(c, m, current.round) !== 'open' || (c.meetings?.round === current.round && c.meetings.calls[m.key]?.[side.id])) continue;
      out.unshift({ key: `meeting:${m.key}`, icon: '⚔', urgent: true, href: href.campaign('map', m.sectorId),
        text: `${side.name} runs into another detachment at ${c.sectors.find((x) => x.id === m.sectorId)?.name ?? 'open space'}: fight or pass?` });
    }
    if (!revealed) {
      const { isDeclared } = lockedIn(c, state.forces, declared, current.round);
      const left = mine.filter((f) => !isDeclared(f));
      if (left.length)
        out.unshift({ key: 'orders', icon: '🔒', urgent: true, href: href.campaign('map'),
          text: left.length === 1 ? `Give ${left[0].name} its orders on the map.` : `Give your ${left.length} detachments their orders on the map.` });
    }
    return out;
  }, [c, state.forces, me, current, revealed, declared, counting, cloud.email]);
}

const JOURNAL: Record<string, string> = { none: '—', deal: 'Can take one', play: 'To play', offer: 'Pick an ending', done: 'Done' };

/** The GM's round at a glance: what each step still needs, with its button, then where each faction stands. */
export function GmChecklist({ c }: { c: Campaign }) {
  const { state } = useStore();
  const cloud = useCloud();
  const { online, current, revealed, declared } = useSealedOrders(c);
  const rows = useMemo(() => factionStatus(c, state.forces), [c, state.forces]);
  const steps = useMemo(() => gmTodos(c), [c]);
  const round = currentRound(c);
  const locks = current && !revealed ? lockedIn(c, state.forces, declared, current.round) : undefined;
  const late = locks?.waiting ?? [];
  const lateNames = late.map((f) => `${f.name}${f.player ? ` (${f.player})` : ''}`).join(', ');
  const ends = autoRounds(c) ? roundEndsAt(c) : undefined;
  const coming = c.gameNight?.round === round ? rows.filter((r) => r.coming).length : undefined;
  /** Goes to a panel further down: opened if it's folded, with the keyboard on it. */
  const toPanel = (id: string) => () => {
    const el = document.getElementById(id);
    if (!el) return;
    const fold = el.querySelector<HTMLButtonElement>('.fold');
    if (el.classList.contains('collapsed')) fold?.click();
    fold?.focus({ preventScroll: true });
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const remind = async () => {
    const text = `Reminder: lock in your orders for round ${round}. Still waiting on: ${lateNames}.`
      + (ends ? ` The round ends ${ends.toLocaleDateString('en-GB', { weekday: 'long' })} at midnight.` : '');
    try {
      await navigator.clipboard.writeText(text);
      toast('Reminder copied. Paste it to the group.');
    } catch {
      window.prompt('Copy this reminder:', text);
    }
  };
  const ordersFor = (id: string) => {
    if (!online) return <span className="muted" data-tip="Sign in to see orders">—</span>;
    if (!current) return <span className="muted">Not open</span>;
    if (revealed) return <span className="muted">Revealed</span>;
    const own = locks!.expected.filter((f) => f.nexus!.factionId === id);
    if (!own.length) return <span className="muted">—</span>;
    const done = own.filter(locks!.isDeclared).length;
    return <span className={`tag${done === own.length ? ' green' : ''}`}>{done === own.length ? <Icon name="l:check" /> : '…'} {done}/{own.length}</span>;
  };
  /** done: undefined for a line that is only a way in, with nothing to tick. */
  const line = (key: string, done: boolean | undefined, text: ReactNode, action?: ReactNode) => (
    <li key={key} className={done ? 'done' : undefined}>
      <span className="gm-tick" aria-hidden>{done ? <Icon name="l:check" /> : null}</span>
      <span className="grow">{text}</span>
      {action}
    </li>
  );

  return (
    <Panel id="campaign.checklist" fold={false} title="Round checklist"
      extra={<span className="muted small">{steps.length ? `${steps.length} step${steps.length === 1 ? '' : 's'} open` : 'Round steps done'}</span>}>
      <ul className="gm-lines">
        {line('orders', !!locks && !late.length,
          !online ? 'Orders: sign in to see who has locked in.'
            : !locks ? (revealed ? 'Orders are revealed.' : 'Orders are not open yet.')
              : late.length ? `Not locked in yet: ${lateNames}.` : 'Everyone has locked in their orders.',
          late.length > 0 && <button className="small tap" onClick={remind}>Copy reminder</button>)}
        {cloud.requests.length > 0 && line('join', false, `${cloud.requests.length} asking to join.`,
          <a className="btn small tap" href={href.settings()}>Accept or deny</a>)}
        {line('night', coming !== undefined, coming === undefined ? 'Game night: not planned for this round.' : `Game night: ${coming} coming.`,
          <a className="btn small tap" href={href.campaign('night')}>Game night</a>)}
        {c.reports?.some((r) => r.round === round - 1) && line('report', true, `What happened: the round ${round - 1} report.`,
          <button className="small tap" onClick={toPanel('turn-report')}>Show it</button>)}
        {line('fix', undefined, 'Something went wrong?', <button className="small tap" onClick={toPanel('fix-mistake')}>Fix a mistake</button>)}
      </ul>
      {steps.length > 0 && (<><h4>Needs you</h4><TodoList items={steps} /></>)}
      {rows.length === 0 ? <p className="muted small">No factions yet: add them on the Setup tab.</p> : (
        <div className="table-wrap">
          <table className="compact stack round-check">
            <thead><tr><th>Faction</th><th>Orders</th><th>Assets left</th><th>Echo marks</th><th>Journal</th><th>Warlord</th><th>Game night</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="s-full" data-label="Faction"><b>{r.name}</b>{r.player && <span className="muted"> · {r.player}</span>}</td>
                  <td data-label="Orders">{ordersFor(r.id)}</td>
                  <td data-label="Assets left">{r.assetsLeft ? <span className="tag">{r.assetsLeft}</span> : <span className="muted">0</span>}</td>
                  <td data-label="Echo marks">
                    {r.openMarks.length ? <span className="tag red" data-tip="Fall at round end unless a detachment stands there">{r.openMarks.join(', ')}</span> : <span className="muted">None open</span>}
                    {r.breaks > 0 && <span className="tag">Can break {r.breaks}</span>}
                  </td>
                  <td data-label="Journal">{r.journal === 'none' || r.journal === 'done' ? <span className="muted">{JOURNAL[r.journal]}</span> : <span className="tag">{JOURNAL[r.journal]}</span>}</td>
                  <td data-label="Warlord">{r.warlord ?? <span className="muted">None</span>}</td>
                  <td data-label="Game night">{c.gameNight?.round === currentRound(c) ? (r.coming ? <span className="tag green">Coming</span> : <span className="muted">Not yet</span>) : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/** What the GM page shows under the Round panel; the checklist itself sits above it, inside RoundPanel. */
export function RoundChecklist({ c }: { c: Campaign }) {
  return <FixMistake c={c} />;
}
