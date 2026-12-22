import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Every open dialog, oldest first. Only the last one listens to Escape and keeps the focus. */
const open: object[] = [];

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const shown = (el: HTMLElement) => el.getClientRects().length > 0;

/** What Tab can reach in the dialog, then the messages (toasts) above it, so an Undo there is never out of reach. */
function stops(box: HTMLElement): HTMLElement[] {
  const within = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(shown);
  const toasts = [...document.querySelectorAll<HTMLElement>('.toasts')].filter((t) => !box.contains(t));
  return [...within(box), ...toasts.flatMap(within)];
}

/** A group of radio buttons is one Tab stop, so the browser has to do the moving; we only step in at the two ends. */
function trapTab(e: KeyboardEvent, box: HTMLElement) {
  const all = stops(box);
  if (!all.length) {
    e.preventDefault();
    box.focus();
    return;
  }
  const at = document.activeElement as HTMLElement | null;
  const inside = !!at && (box.contains(at) || !!at.closest('.toasts'));
  const first = all[0];
  const last = all[all.length - 1];
  const own = all.filter((x) => box.contains(x));
  const to = (el: HTMLElement) => {
    e.preventDefault();
    el.focus();
  };
  if (!inside) to(e.shiftKey ? last : first);
  else if (e.shiftKey && (at === first || at === box)) to(last);
  else if (!e.shiftKey && at === last) to(first);
  // The toasts live elsewhere on the page: walk to and from them by hand.
  else if (!e.shiftKey && at === own[own.length - 1]) to(all[own.length]);
  else if (e.shiftKey && own.length && at === all[own.length]) to(own[own.length - 1]);
}

/**
 * Makes `ref` behave as a dialog: focus moves in when it opens, stays in, and goes back to what opened it;
 * Escape calls `onClose`, for the top dialog only. The element needs role="dialog", aria-modal and tabIndex={-1}.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Read while rendering: by the time effects run, an autoFocus field inside has already taken the focus.
  const opener = useRef<Element | null | undefined>(undefined);
  if (opener.current === undefined) opener.current = typeof document === 'undefined' ? null : document.activeElement;

  useLayoutEffect(() => {
    const me = {};
    open.push(me);
    const box = ref.current;
    const from = opener.current;
    if (box && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
    const on = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== me || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        // One press closes one dialog, even when closing it uncovers another before the event is done.
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab' && ref.current) trapTab(e, ref.current);
    };
    window.addEventListener('keydown', on);
    return () => {
      window.removeEventListener('keydown', on);
      const i = open.indexOf(me);
      if (i >= 0) open.splice(i, 1);
      const at = document.activeElement;
      // Leave the focus alone if something outside has taken it on purpose since.
      const lost = !at || at === document.body || !at.isConnected || !!box?.contains(at);
      if (lost && from instanceof HTMLElement && from.isConnected && from !== document.body) from.focus({ preventScroll: true });
    };
  }, [ref]);
}
