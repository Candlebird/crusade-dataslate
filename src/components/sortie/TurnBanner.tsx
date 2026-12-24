import { SLOTS, actingSquad, slotOf, squadByKey, type SortieRun, type SortieSquad } from '../../rules/sortie';
import { foresee, lastTurn, steady } from '../../rules/sortieReport';
import { Face } from './Face';

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** The strip over the fight: whose turn it is, and what the turn before did. */
export function TurnBanner({ run }: { run: SortieRun }) {
  const c = run.combat!;
  const me = actingSquad(run);
  const next = squadByKey(c, c.queue[0]?.key ?? '');
  const last = lastTurn(run);
  const did = last?.lines.length ? `${last.lines[0]}${last.lines.length > 1 ? `, and ${last.lines.length - 1} more` : ''}` : '';
  const actor = last ? squadByKey(c, last.key) : undefined;
  const nextText = next && (next.echo ? `Next: ${next.name}, ${lower(foresee(run, next).text)}` : `Next: ${next.name}, your turn`);

  let who: SortieSquad | undefined;
  let head: string;
  let sub: string | undefined;
  if (c.need === 'next') {
    // The pause after a turn: what it did, then who is next.
    who = actor;
    head = did || (actor ? `${actor.name} did nothing` : '…');
    sub = nextText;
  } else if (me) {
    who = me;
    head = `Your turn: ${me.name}`;
    sub = !steady(me).length ? 'Shaken: it steadies itself this turn, whatever the order.' : did ? `Just now: ${did}` : `At the ${SLOTS[slotOf(me)]}. Give it an order.`;
  } else {
    who = next;
    head = next ? `Round ${c.round}. First up: ${next.name}` : `Round ${c.round}`;
    sub = did ? `Just now: ${did}` : 'See what each Echo means to do, then start. They may change their minds as units move, fall or act first.';
  }
  const side = c.need === 'start' ? 'wait' : who?.echo ? 'foe' : 'mine';
  return (
    <div className={`sortie-turn ${side}`} role="status">
      {who && <Face s={who} size={34} />}
      <span className="sortie-turn-text">
        <b>{head}</b>
        <span>{sub}</span>
      </span>
    </div>
  );
}

/** Who acts next this round, fastest first. Back-to-back turns of one squad share a token. */
export function TurnOrder({ run }: { run: SortieRun }) {
  const c = run.combat!;
  const turns: { key: string; n: number }[] = [];
  for (const t of c.queue) {
    const last = turns[turns.length - 1];
    if (last?.key === t.key) last.n++;
    else turns.push({ key: t.key, n: 1 });
  }
  turns.splice(8);
  return (
    <div className="sortie-init" data-tip="Who acts next this round, fastest first. Green is yours, red is an Echo.">
      <span className="sortie-init-label">Turn order</span>
      <div className="sortie-init-row">
        {turns.map((t, i) => {
          const s = squadByKey(c, t.key);
          return s && (
            <span key={i} className={`sortie-init-tok${s.echo ? ' echo' : ' mine'}${i === 0 ? ' now' : ''}`} data-tip={`${s.name}${t.n > 1 ? `, ${t.n} turns in a row` : ''}`}>
              {i === 0 && <span className="sortie-init-now">{c.need === 'start' ? 'First' : c.need === 'next' ? 'Next' : 'Now'}</span>}
              <Face s={s} size={i === 0 ? 30 : 26} />
              {t.n > 1 && <span className="sortie-init-n">×{t.n}</span>}
              <span className="sortie-init-name">{s.name}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
