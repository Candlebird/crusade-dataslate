/** The short messages at the bottom of the window: which are showing, which wait, and for how long. No React in here, so it can be tested. */

export interface ToastAction { label: string; run: () => void }
export interface ToastOptions {
  kind?: 'ok' | 'error';
  /** One button in the message, such as Undo. */
  action?: ToastAction;
  /** How long it stays, in ms. Leave out: longer text stays longer. */
  ms?: number;
}
export interface ToastMsg { id: number; text: string; kind: 'ok' | 'error'; action?: ToastAction; ms: number }

/** This many show at once; the rest wait their turn. */
export const TOASTS_SHOWN = 3;

/** Four seconds, or longer for more words; at least ten when there is something to press. */
export function toastTime(text: string, hasAction = false): number {
  return Math.max(hasAction ? 10000 : 4000, Math.min(15000, 2000 + 60 * text.length));
}

let nextId = 1;
export function makeToast(text: string, opts: ToastOptions = {}): ToastMsg {
  return { id: nextId++, text, kind: opts.kind ?? 'ok', action: opts.action, ms: opts.ms ?? toastTime(text, !!opts.action) };
}

/** Adds a message at the end. Plain text already in the queue moves to a fresh message instead of showing twice; one with an action never merges. */
export function addToast(queue: ToastMsg[], t: ToastMsg): ToastMsg[] {
  const same = t.action ? -1 : queue.findIndex((x) => !x.action && x.text === t.text && x.kind === t.kind);
  return same < 0 ? [...queue, t] : queue.map((x, i) => (i === same ? t : x));
}
