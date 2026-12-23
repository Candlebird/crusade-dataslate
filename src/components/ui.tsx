import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LEVEL_THRESHOLDS } from '../rules/data';
import { xpProgress, xpShown, type Issue } from '../rules/engine';
import { Icon, IconText } from './Icon';
import { TOASTS_SHOWN, addToast, makeToast, type ToastMsg, type ToastOptions } from './toastQueue';
import { useDialog } from './useDialog';

/** A window over the page. Focus moves in and comes back on close, Escape closes only the top one, and the footer stays in reach while the body scrolls. */
export function Modal({ title, onClose, onEscape, children, footer, wide }: {
  title: ReactNode;
  onClose: () => void;
  /** What Escape does instead of closing, such as going back a step inside the window. */
  onEscape?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(box, onEscape ?? onClose);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="modal" style={wide ? { maxWidth: 980 } : undefined} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="ghost tap" onClick={onClose} aria-label="Close"><Icon name="l:x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** A relic in a dropdown, greyed out with who holds it when it's already claimed. */
export function RelicOption({ name, label = name, taken }: { name: string; label?: string; taken?: string }) {
  return <option value={name} disabled={!!taken}>{taken ? `${label} — ${taken.charAt(0).toLowerCase()}${taken.slice(1)}` : label}</option>;
}

export function Stepper({ value, onChange, step = 1, min }: { value: number; onChange: (n: number) => void; step?: number; min?: number }) {
  const clamp = (n: number) => (min != null ? Math.max(min, n) : n);
  return (
    <span className="stepper">
      <button type="button" aria-label="Less" onClick={() => onChange(clamp(value - step))}>−</button>
      <input type="number" value={value} onChange={(e) => onChange(clamp(Number(e.target.value) || 0))} />
      <button type="button" aria-label="More" onClick={() => onChange(clamp(value + step))}>+</button>
    </span>
  );
}

/** Text input that commits on blur/Enter, so typing doesn't spam the store. */
export function TextField({ value, onCommit, placeholder, className }: {
  value: string;
  onCommit: (s: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      className={className}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onCommit(v)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** A number box that keeps what's typed (a lone "-", "1.") until it reads as a number, so negatives can be entered. Empty commits 0 on blur. */
export function NumberField({ value, onCommit, step }: { value: number; onCommit: (n: number) => void; step?: number }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV((cur) => (Number(cur) === value && cur.trim() !== '' ? cur : String(value))), [value]);
  return (
    <input
      type="number"
      step={step}
      value={v}
      onChange={(e) => {
        const raw = e.target.value;
        setV(raw);
        const n = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n);
      }}
      onBlur={() => {
        const n = Number(v);
        if (v.trim() === '' || !Number.isFinite(n)) {
          if (value !== 0) onCommit(0);
          setV('0');
        }
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function TextArea({ value, onCommit, rows = 3, placeholder }: { value: string; onCommit: (s: string) => void; rows?: number; placeholder?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <textarea rows={rows} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onCommit(v)} />;
}

export function XpBar({ xp, mini }: { xp: number; mini?: boolean }) {
  const p = xpProgress(xp);
  const label = p.next == null ? `LVL ${p.level} · ${xpShown(xp)} XP · ${p.replacements} swap(s)` : `LVL ${p.level} · ${xpShown(xp)} / ${p.next} XP`;
  return (
    <div>
      <div className={`xpbar${mini ? ' mini' : ''}`} data-tip={label}>
        <div style={{ width: `${Math.round(p.pct * 100)}%` }} />
        {!mini && <span>{label}</span>}
      </div>
      {!mini && (
        <div className="levels">
          {LEVEL_THRESHOLDS.map((t, i) => (
            <i key={t} className={i < p.level ? 'on' : ''} data-tip={`Level ${i + 1} at ${t} XP`} />
          ))}
        </div>
      )}
    </div>
  );
}

export function Issues({ issues }: { issues: Issue[] }) {
  if (!issues.length) return <p className="muted small">No issues. The Emperor approves.</p>;
  return (
    <ul className="issues">
      {issues.map((i, n) => (
        <li key={n} className={i.level}>{i.text}</li>
      ))}
    </ul>
  );
}

export function Dropzone({ onFiles, accept, children }: { onFiles: (files: File[]) => void; accept?: string; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={`dropzone${over ? ' over' : ''}`}
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles([...e.dataTransfer.files]);
      }}
    >
      {children}
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </div>
  );
}

// ---- toasts ----

const listeners = new Set<(t: ToastMsg) => void>();
const dropListeners = new Set<(id: number) => void>();

/** A short message at the bottom of the window. `toast('Saved')`, `toast('No room', 'error')`, or options for a button or a set time. Returns an id for `dropToast`. */
export function toast(text: string, opts: ToastMsg['kind'] | ToastOptions = 'ok') {
  const t = makeToast(text, typeof opts === 'string' ? { kind: opts } : opts);
  listeners.forEach((l) => l(t));
  return t.id;
}

/** Takes a message away early, once its button no longer makes sense. */
export const dropToast = (id: number) => dropListeners.forEach((l) => l(id));

/** A message with an Undo button (Ctrl+Z works too), for a removal that needn't ask first. `undo` must put back only what was removed. */
export const toastUndo = (text: string, undo: () => void) => toast(text, { action: { label: 'Undo', run: undo } });

let slot: HTMLElement | null = null;
const slotListeners = new Set<(el: HTMLElement | null) => void>();

/** Where messages go while it is on the page, instead of floating over it. ResultPage has one, so nothing covers the result. */
export function ToastSlot() {
  const ref = useCallback((el: HTMLElement | null) => {
    slot = el;
    slotListeners.forEach((l) => l(el));
  }, []);
  return <div ref={ref} className="toast-slot" />;
}

function ToastItem({ t, onDone }: { t: ToastMsg; onDone: (id: number) => void }) {
  const [held, setHeld] = useState(false);
  const left = useRef(t.ms);
  // The clock stops while the pointer or the focus is on it, and always leaves two seconds afterwards.
  useEffect(() => {
    if (held) return;
    const start = Date.now();
    const timer = window.setTimeout(() => onDone(t.id), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(2000, left.current - (Date.now() - start));
    };
  }, [held, t.id, onDone]);
  return (
    <div className={`toast${t.kind === 'error' ? ' error' : ''}`} role={t.kind === 'error' ? 'alert' : undefined}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span className="toast-text"><IconText text={t.text} /></span>
      {t.action && <button type="button" onClick={() => { onDone(t.id); t.action!.run(); }}>{t.action.label}</button>}
      <button type="button" className="ghost icon toast-close" aria-label="Dismiss message" onClick={() => onDone(t.id)}><Icon name="l:x" /></button>
    </div>
  );
}

/** Shows the messages: up to three at once, the rest in turn. Mounted once, in App. */
export function Toaster() {
  const [queue, setQueue] = useState<ToastMsg[]>([]);
  const [into, setInto] = useState(slot);
  const done = useCallback((id: number) => setQueue((q) => q.filter((t) => t.id !== id)), []);
  const visible = queue.slice(0, TOASTS_SHOWN);
  const undo = [...visible].reverse().find((t) => t.action?.label === 'Undo');

  useEffect(() => {
    const on = (t: ToastMsg) => setQueue((q) => addToast(q, t));
    listeners.add(on);
    dropListeners.add(done);
    slotListeners.add(setInto);
    setInto(slot);
    return () => {
      listeners.delete(on);
      dropListeners.delete(done);
      slotListeners.delete(setInto);
    };
  }, [done]);

  useEffect(() => {
    if (!undo) return;
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      done(undo.id);
      undo.action!.run();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [undo, done]);

  const list = <div className="toasts" role="status" aria-live="polite">{visible.map((t) => <ToastItem key={t.id} t={t} onDone={done} />)}</div>;
  return into ? createPortal(list, into) : list;
}

/** The brief stand-in while a lazily loaded page or panel arrives. */
export function Loading() {
  return <div className="loading muted small" role="status"><span className="spinner" aria-hidden /> Loading…</div>;
}

export const confirmAction = (text: string) => window.confirm(text);

/** "US", for stat tiles and compact cost labels only (spell out Umbra Shards everywhere else), with the full name on hover. */
export const UsAbbr = () => <abbr className="us-abbr" title="Umbra Shards">US</abbr>;
/** "3 Umbra Shards", "1 Umbra Shard": the words for sentences, buttons and headings. */
export const umbraShards = (n: number) => `${n} Umbra Shard${n === 1 ? '' : 's'}`;

// ---- collapsible panels ----

const COLLAPSED_KEY = 'opr-collapsed-panels';

function readCollapsed(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** Whether a panel is folded away. Remembered per device, by `id`, so the same panel stays shut on every force or unit. */
export function useCollapsed(id: string, initial = false): [boolean, () => void] {
  const [closed, setClosed] = useState<boolean>(() => readCollapsed()[id] ?? initial);
  const toggle = () => {
    const next = !closed;
    setClosed(next);
    try {
      const all = readCollapsed();
      if (next === initial) delete all[id];
      else all[id] = next;
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(all));
    } catch {
      // Storage full or blocked: the panel still folds, it just won't be remembered.
    }
  };
  return [closed, toggle];
}

/** The one line shown where a list would be when there is nothing in it. */
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

/**
 * A panel whose body can be folded away with the chevron next to its heading. `extra` stays visible either way.
 * Folding is for long, optional panels: pass `fold={false}` for one that is short or always needed, and `empty` when it has nothing in it.
 */
export function Panel({ id, title, extra, h = 2, className, style, domId, collapsed, lead, fold = true, empty, children }: {
  id: string;
  title: ReactNode;
  style?: CSSProperties;
  extra?: ReactNode;
  h?: 2 | 3;
  className?: string;
  domId?: string;
  /** Start folded until the user opens it. */
  collapsed?: boolean;
  /** Shown above the children even while the panel is folded. */
  lead?: ReactNode;
  /** False: no arrow, always open, whatever was folded on this device before. */
  fold?: boolean;
  /** One line shown instead of the children, with no arrow. Pass it only while there is nothing to show: `empty={!list.length && 'No duels yet.'}`. */
  empty?: ReactNode;
  children: ReactNode;
}) {
  const [shut, toggle] = useCollapsed(id, collapsed);
  const folds = fold && !empty;
  const closed = folds && shut;
  const H = h === 2 ? 'h2' : 'h3';
  return (
    <div id={domId} style={style} className={`panel${className ? ` ${className}` : ''}${closed ? ' collapsed' : ''}`}>
      <div className="panel-title">
        <span className="panel-head">
          {folds && (
            <button type="button" className="ghost icon fold" onClick={toggle} aria-expanded={!closed} data-tip={closed ? 'Expand' : 'Collapse'} aria-label={closed ? 'Expand' : 'Collapse'}>
              <Icon name={closed ? 'l:chevron-right' : 'l:chevron-down'} />
            </button>
          )}
          {/* The title folds it too: a bigger target on phones. The arrow stays the keyboard control. */}
          <H className={folds ? 'fold-title' : undefined} onClick={folds ? toggle : undefined}>{title}</H>
        </span>
        {extra}
      </div>
      {lead && <div className="panel-lead">{lead}</div>}
      {empty ? <Empty>{empty}</Empty> : !closed && children}
    </div>
  );
}
