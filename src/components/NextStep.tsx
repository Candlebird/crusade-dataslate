import { useMemo, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import type { Campaign } from '../model/types';
import { href } from '../route';
import { factionForces } from '../rules/detachments';
import { inStepOrder, roundIdeas, stepWord } from '../rules/nextStep';
import { autoRounds, roundEndsAt } from '../rules/rounds';
import type { RoundTodo } from '../rules/roundStatus';
import { isTheirs } from './editMode';
import { useRoundItems } from './RoundTodo';
import { Glyph, Icon } from './Icon';

/** How many of the other lines show before the rest fold away: none on a phone, where the map should stay close. */
const shownNow = () => (window.matchMedia?.('(max-width: 600px), (max-height: 480px)').matches ? 0 : 3);

/**
 * The top of a player's campaign page: the one thing to do next, with a button that goes straight there, then the rest
 * in short. `onGo` shows what is on this page already (false: follow the line's link). `slim`: the rest starts folded.
 */
export default function NextStep({ c, me, onGo, slim }: { c: Campaign; me?: string; onGo: (t: RoundTodo) => boolean; slim?: boolean }) {
  if (me) return <Steps c={c} me={me} onGo={onGo} slim={slim} />;
  return (
    <section className="next-step" aria-label="Your next step">
      <div className="next-now">
        <span className="next-icon" aria-hidden><Icon name="l:flag" /></span>
        <p className="grow"><span className="next-eyebrow">Next step</span>Your army isn&apos;t in the war yet. Open its page and pick a faction.</p>
        <a className="btn primary" href={href.forces()}>Pick your army</a>
      </div>
    </section>
  );
}

function Steps({ c, me, onGo, slim }: { c: Campaign; me: string; onGo: (t: RoundTodo) => boolean; slim?: boolean }) {
  const { state } = useStore();
  const { email } = useCloud();
  const [all, setAll] = useState(false);
  const [few] = useState(() => (slim ? 0 : shownNow()));
  const waiting = useRoundItems(c, me);
  const steps = useMemo(() => {
    const own = factionForces(state.forces, me).filter((f) => !isTheirs(f, email));
    return inStepOrder([...waiting, ...roundIdeas(c, own, me)]);
  }, [waiting, c, state.forces, me, email]);
  const [now, ...rest] = steps;
  const ends = autoRounds(c) ? roundEndsAt(c) : undefined;
  const link = (t: RoundTodo) => ({ href: t.href, onClick: (e: { preventDefault: () => void }) => { if (onGo(t)) e.preventDefault(); } });
  const shown = all ? rest : rest.slice(0, few);
  return (
    <section className={`next-step${now?.urgent ? ' urgent' : ''}`} aria-label="Your next step">
      <div className="next-now">
        <span className="next-icon" aria-hidden>{now ? <Glyph g={now.icon} /> : <Icon name="l:check" />}</span>
        <p className="grow">
          <span className="next-eyebrow">{now ? 'Next step' : 'All done'}{now?.urgent && <span className="next-when"> · before the round ends</span>}</span>
          {now?.text ?? <>Nothing is waiting on you{ends ? <> until the round ends on {ends.toLocaleDateString(undefined, { weekday: 'long' })}</> : ''}.</>}
        </p>
        {now ? <a className="btn primary" {...link(now)}>{stepWord(now)} <Icon name="l:arrow-right" /></a>
          : <a className="btn" href={href.play()}>Find a game to play</a>}
      </div>
      {rest.length > 0 && (
        <ul className="next-rest" aria-label="Then">
          {shown.map((t) => (
            <li key={t.key} className={t.urgent ? 'todo-urgent' : undefined}>
              <a {...link(t)}><span className="todo-icon" aria-hidden><Glyph g={t.icon} /></span><span className="grow">{t.text}</span><Icon name="l:chevron-right" /></a>
            </li>
          ))}
          {rest.length > few && (
            <li><button className="ghost next-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `${rest.length - few} more${few ? '' : ' to do'}`}</button></li>
          )}
        </ul>
      )}
    </section>
  );
}
