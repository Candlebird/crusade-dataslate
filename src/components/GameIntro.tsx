import type { ReactNode } from 'react';

/** How every game opens: what it is in a line or two, with the rules behind a tap. */
export function GameIntro({ what, how, summary = 'How it plays', open }: { what: ReactNode; how?: ReactNode[]; summary?: string; open?: boolean }) {
  return (
    <div className="game-intro">
      <p>{what}</p>
      {how && (
        <details open={open}>
          <summary>{summary}</summary>
          <ul>{how.map((h, i) => <li key={i}>{h}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
