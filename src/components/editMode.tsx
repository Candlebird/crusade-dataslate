import { useSyncExternalStore, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { useCloud } from '../cloud/CloudSync';
import { capital } from '../cloud/names';
import type { Force } from '../model/types';
import { gmFixing, setGmFixing, useGmFixing } from '../model/gmFix';
import { Icon } from './Icon';

// Forces with edit mode switched on. Kept in memory only, so every reload starts locked again.
const editing = new Set<string>();
const listeners = new Set<() => void>();

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

function setEditing(forceId: string, on: boolean) {
  if (on) editing.add(forceId);
  else editing.delete(forceId);
  listeners.forEach((l) => l());
}

/**
 * Is this force read-only here? It is while it belongs to another signed-in player (the sync would undo a change), unless
 * the GM has switched on fixing it. For "is it mine?" use isTheirs, which stays true while the GM fixes it.
 */
export function useTheirs(f: Force | undefined): boolean {
  const cloud = useCloud();
  const fixing = useGmFixing(f?.id ?? '');
  return isTheirs(f, cloud.email) && !fixing;
}

/** useTheirs outside a hook: whether the force belongs to another signed-in player. */
export const isTheirs = (f: Force | undefined, email: string | null | undefined): boolean => !!f && !!email && !!f.owner && f.owner !== email;

/**
 * Whether the force's manual controls (adding units, RP, shards, XP, traits…) are shown.
 * A force in a Nexus War gets these from the campaign, so they stay hidden until its player turns on edit mode
 * to fix a mistake. Every other force of the player's own can always be edited; another player's force never,
 * unless the GM is fixing it: then they are all shown.
 */
export function useEditMode(f: Force | undefined): { nexus: boolean; edit: boolean; theirs: boolean; toggle: () => void } {
  const { state } = useStore();
  const theirs = useTheirs(f);
  const id = f?.id ?? '';
  const on = useSyncExternalStore(subscribe, () => editing.has(id));
  const nexus = !!f?.nexus && !!state.campaign;
  const fixing = useGmFixing(id);
  return { nexus, theirs, edit: !theirs && (!nexus || on || fixing), toggle: () => setEditing(id, !on) };
}

/**
 * On another player's force page: whose it is and, for the GM, the switch to fix it. Off after a reload; what the GM
 * changes is written in the force's log (model/gmFix.ts).
 */
export function TheirForceNotice({ f }: { f: Force }) {
  const cloud = useCloud();
  const fixing = useGmFixing(f.id);
  if (!isTheirs(f, cloud.email)) return null;
  const who = cloud.nameOf(f.owner);
  return (
    <div className="panel notice their-force">
      <span className="grow">
        {fixing
          ? <><b>You are fixing this force as GM.</b> It still belongs to {who}. Every change is written in its log as a GM fix.</>
          : <><b>{capital(who)}</b>'s force. You can view it and print lists{cloud.isGm ? '.' : ', but only they or the GM can edit it.'}</>}
      </span>
      {cloud.isGm && (
        <button aria-pressed={fixing} className={fixing ? 'primary' : undefined} onClick={() => setGmFixing(f, !gmFixing(f.id))}>
          {fixing ? 'Done fixing' : 'Fix this force as GM'}
        </button>
      )}
    </div>
  );
}

/** The top-right switch on a Nexus Wars force's pages. */
export function EditModeButton({ f }: { f: Force }) {
  const { nexus, edit, toggle } = useEditMode(f);
  const { email } = useCloud();
  if (!nexus || isTheirs(f, email)) return null;
  return (
    <button
      className={edit ? 'on' : ''}
      aria-pressed={edit}
      onClick={toggle}
      data-tip={edit ? 'Hide the manual controls' : 'Show manual controls to fix an untracked game or wrong reward'}
    >
      <Icon name="l:pencil" /> {edit ? 'Done editing' : 'Edit mode'}
    </button>
  );
}

/** The reminder shown while edit mode is on. */
export function EditModeNotice({ f }: { f: Force }) {
  const { nexus, edit } = useEditMode(f);
  const { email } = useCloud();
  if (!nexus || !edit || isTheirs(f, email)) return null;
  return (
    <div className="panel notice warn-notice small">
      <b>Edit mode is on.</b> <span className="muted">Changes skip the Nexus Wars rules: nothing is paid for or checked. Fix mistakes, then switch it off.</span>
    </div>
  );
}

/** A value shown in place of its input while edit mode is off. */
export function Fixed({ children }: { children: ReactNode }) {
  return <span className="fixed">{children}</span>;
}
