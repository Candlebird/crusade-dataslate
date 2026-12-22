import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { ToastSlot } from './ui';

export interface Reward {
  /** What was earned: "+10 XP", "3 Umbra Shards". */
  what: ReactNode;
  /** Who or what gets it, or where it came from. */
  who?: ReactNode;
  /** An Icon name. */
  icon?: IconName;
}

/** Everything earned, one line each. Use it instead of listing rewards in a toast. */
export function RewardList({ rewards, none = 'Nothing earned this time.' }: { rewards: Reward[]; none?: ReactNode }) {
  if (!rewards.length) return <p className="empty">{none}</p>;
  return (
    <ul className="reward-list">
      {rewards.map((r, i) => (
        <li key={i}>
          {r.icon && <Icon name={r.icon} />}
          {r.who && <span className="grow">{r.who}</span>}
          <b className={r.who ? undefined : 'grow'}>{r.what}</b>
        </li>
      ))}
    </ul>
  );
}

/**
 * The page at the end of a game: what happened, what was earned, the rest folded away, and the buttons fixed at the bottom.
 * Goes in a GameFrame's `result`. Messages show at its top while it is open, never over it.
 */
export function ResultPage({ title, tone = 'plain', outcome, facts, rewards, noRewards, details, children, actions }: {
  /** One or two words: "Victory", "Turned back". */
  title: ReactNode;
  tone?: 'win' | 'loss' | 'draw' | 'plain';
  /** One sentence saying what happened. */
  outcome?: ReactNode;
  /** A few numbers worth seeing first: waves held, points, time. */
  facts?: { label: ReactNode; value: ReactNode }[];
  /** Leave out if the game never gives any; an empty list says there were none. */
  rewards?: Reward[];
  noRewards?: ReactNode;
  /** Folded sections: the log, the full numbers. */
  details?: { title: ReactNode; body: ReactNode }[];
  /** Anything the player still has to choose, between the rewards and the details. */
  children?: ReactNode;
  /** The buttons. One of them is `primary`, and comes last. */
  actions: ReactNode;
}) {
  const head = useRef<HTMLHeadingElement>(null);
  // The button that ended the game has gone, so start a screen reader and the keyboard at the outcome.
  useEffect(() => head.current?.focus({ preventScroll: true }), []);
  return (
    <div className={`result-page ${tone}`}>
      <ToastSlot />
      <div className="game-scroll">
        <div className="game-col">
          <header className="result-head">
            <h3 ref={head} tabIndex={-1}>{title}</h3>
            {outcome && <p>{outcome}</p>}
          </header>
          {!!facts?.length && (
            <dl className="result-facts">
              {facts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
            </dl>
          )}
          {rewards && (
            <section>
              <h4>Rewards</h4>
              <RewardList rewards={rewards} none={noRewards} />
            </section>
          )}
          {children}
          {details?.map((d, i) => (
            <details key={i} className="result-more">
              <summary>{d.title}</summary>
              <div>{d.body}</div>
            </details>
          ))}
        </div>
      </div>
      <div className="game-bar">{actions}</div>
    </div>
  );
}
