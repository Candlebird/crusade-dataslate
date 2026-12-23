import { useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { SoundButton } from './SoundButton';
import { Modal } from './ui';
import { useDialog } from './useDialog';

/**
 * The one window every solo mode and duel plays in: the same size for all of them, and the whole screen on a phone.
 * It shows `result` if there is one, else `start`, else the play area (`children`).
 */
export function GameFrame({ title, onBack, backTip = 'Your progress is saved', end, tools, start, bar, fill, result, children }: {
  title: ReactNode;
  /** Save and leave. "Back" and Escape both call it, so it must never throw anything away or ask first. */
  onBack: () => void;
  /** What "Back" does, on hover, for a game where it is not plain saving. */
  backTip?: string;
  /** Ending for good, offered only while playing. `banks` says what the player keeps, and is shown before anything ends. */
  end?: { label?: string; banks: ReactNode; onEnd: () => void };
  /** Small extra buttons in the title bar. */
  tools?: ReactNode;
  /** The screen before a run: what it is, and what to choose. */
  start?: ReactNode;
  /** Fixed along the bottom, under the start screen or the play area. Usually a StartBar. */
  bar?: ReactNode;
  /** The play area is a canvas that takes all the height there is; leave out for a form that scrolls. */
  fill?: boolean;
  /** A ResultPage. It brings its own buttons, so `bar` is hidden. */
  result?: ReactNode;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [ending, setEnding] = useState(false);
  useDialog(box, onBack);
  const playing = !result && !start;
  const endLabel = end?.label ?? 'End run';
  return (
    <div className="game-back">
      <div ref={box} className="game-frame" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="game-head">
          <button type="button" className="ghost" onClick={onBack} data-tip={backTip}><Icon name="l:arrow-left" /> Back</button>
          <h2 id={titleId}>{title}</h2>
          <div className="game-tools">
            {tools}
            <SoundButton />
            {playing && end && <button type="button" onClick={() => setEnding(true)}>{endLabel}</button>}
          </div>
        </div>
        {/* Keyed, so each screen opens at its own top. */}
        {result ?? (start
          ? <div key="start" className="game-scroll"><div className="game-col">{start}</div></div>
          : fill ? <div key="play" className="game-fill">{children}</div>
            : <div key="play" className="game-scroll"><div className="game-col wide">{children}</div></div>)}
        {!result && bar && <div className="game-bar">{bar}</div>}
      </div>
      {playing && end && ending && (
        <div className="game-ask">
          <Modal title={`${endLabel}?`} onClose={() => setEnding(false)} footer={
            <>
              <button type="button" onClick={() => setEnding(false)}>Keep playing</button>
              <button type="button" className="primary" onClick={() => { setEnding(false); end.onEnd(); }}>{endLabel}</button>
            </>
          }>
            {typeof end.banks === 'string' ? <p>{end.banks}</p> : end.banks}
          </Modal>
        </div>
      )}
    </div>
  );
}

/** The main start button, for a GameFrame's `bar` or a Modal's `footer`: both keep it at the bottom of the window on every size. */
export function StartBar({ label, onStart, disabled, why, note, children }: {
  label: ReactNode;
  onStart: () => void;
  disabled?: boolean;
  /** Why it can't be pressed yet. Shown as text, since a phone has no hover. */
  why?: string;
  /** What is chosen so far, such as "300 / 500 pts". */
  note?: ReactNode;
  /** Quieter buttons beside it, such as New run next to Resume. */
  children?: ReactNode;
}) {
  const whyId = useId();
  const blocked = disabled && why;
  return (
    <>
      <span className="start-note grow">
        {note && <b>{note}</b>}
        {blocked && <span id={whyId} className="muted small">{why}</span>}
      </span>
      {children}
      <button type="button" className="primary start-main" disabled={disabled} aria-describedby={blocked ? whyId : undefined} onClick={onStart}>{label}</button>
    </>
  );
}
