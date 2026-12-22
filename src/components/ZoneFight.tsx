import { Suspense, useMemo, useRef, useState } from 'react';
import { lazyPage } from './lazyPage';
import { useStore } from '../model/store';
import { useCloud } from '../cloud/CloudSync';
import { nowIso } from '../model/factory';
import { ZONE_REWARDS, type ZoneMode } from '../rules/zone/rewards';
import { savedBattle, type ZoneCtx, type ZoneSave } from '../rules/zone/save';
import { notCountedIn, startZoneBattle } from '../rules/zone/setup';
import type { ZBattle } from '../rules/zone/state';
import type { TrackedBattle } from '../rules/tracker';
import { GameFrame, StartBar } from './GameFrame';
import { GameRules } from './GameRules';
import { Icon } from './Icon';

const ZoneBattleModal = lazyPage(() => import('./ZoneBattleModal'));

// Starting and resuming a zone battle: pick how it's played, then the battle itself. It's saved (and synced) after
// every step, so closing it, or picking it up on another device, loses nothing.

/** Zone battles are open to every player (they once shipped to the GM first, behind `Campaign.zoneOpen`). */
export function useZoneBattles() {
  return true;
}

/** The saved zone battle with this id, if any. */
export function useZoneSave(id: string | undefined) {
  const { state } = useStore();
  return id ? state.zoneSaves?.find((z) => z.id === id) : undefined;
}

const MODE_TEXT: Record<ZoneMode, { label: string; text: string }> = {
  command: { label: 'Command', text: 'You give every order for your side; the AI plays the other.' },
  quick: { label: 'Quick', text: 'The AI plays both sides while you watch.' },
};
/** What taking the result of a tracked battle does. */
const TRACKER_AFTER = 'Taking it fills in the battle tracker: losses, kill XP, objectives and the winner. Then record the battle for each force from there, as after a table game.';
const rewardText = (m: ZoneMode) => `${Math.round(ZONE_REWARDS[m].xp * 100)}% XP${ZONE_REWARDS[m].rolls ? ' and reward rolls' : ', no reward rolls'}; no match bonus or Strategic Asset`;

/**
 * A zone battle for `tracked`, saved as `id`. With no save yet it asks how to play it (`modes`), then plays it.
 * `onApply` gets the ended battle once the player takes the result; the save goes then. `stakes` stands in for the
 * losses-and-rewards text when only the outcome counts (a meeting engagement, a Marauder band).
 */
export default function ZoneFight({ id, title, tracked, ctx, modes = ['command', 'quick'], practice, stakes, onApply, onClose }: {
  id: string; title: string; tracked: TrackedBattle; ctx: ZoneCtx; modes?: ZoneMode[]; practice?: boolean; stakes?: string;
  onApply: (z: ZBattle, mode: ZoneMode, tracked: TrackedBattle) => void; onClose: () => void;
}) {
  const { state, update } = useStore();
  const cloud = useCloud();
  const saved = useZoneSave(id);
  // Once a battle is on screen it stays there, even if its save goes missing under it (a sync from another device):
  // the next step saves it again.
  const last = useRef<ZoneSave>();
  const ended = useRef(false);
  if (saved) last.current = saved;
  const save = saved ?? (ended.current ? undefined : last.current);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<ZoneMode>(modes[0]);

  const fresh = !save;
  const skipped = useMemo(() => (fresh ? notCountedIn(tracked, state.forces, state.books) : []), [fresh, tracked, state.forces, state.books]);

  const start = () => {
    try {
      const { battle, effects } = startZoneBattle(tracked, state.forces, state.books, mode, state.campaign);
      if (practice) battle.practice = true;
      const s: ZoneSave = { id, owner: cloud.email ?? '', updatedAt: nowIso(), title, mode, ctx, tracked: structuredClone(tracked), effects, battle: savedBattle(battle) };
      update((d) => { d.zoneSaves = [...(d.zoneSaves ?? []).filter((z) => z.id !== id), s]; });
    } catch (e) {
      console.error(e);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const store = (z: ZBattle, mode: ZoneMode) => update((d) => {
    const s = d.zoneSaves?.find((x) => x.id === id);
    const step = { battle: savedBattle(z), mode, updatedAt: nowIso() };
    if (s) Object.assign(s, step);
    else if (last.current) d.zoneSaves = [...(d.zoneSaves ?? []), { ...structuredClone(last.current), ...step }];
  });
  const done = (z: ZBattle, mode: ZoneMode) => {
    ended.current = true;
    if (!practice) onApply(z, mode, save?.tracked ?? tracked);
    update((d) => { d.zoneSaves = (d.zoneSaves ?? []).filter((x) => x.id !== id); });
    onClose();
  };

  if (save) {
    return (
      <Suspense fallback={<GameFrame title={title} onBack={onClose}><p className="muted">Loading the battle…</p></GameFrame>}>
        <ZoneBattleModal key={save.id} battle={save.battle} mode={save.mode} effects={save.effects} title={save.title}
          canQuick={modes.includes('quick')} earns={!practice && !stakes} after={practice ? undefined : stakes ?? (ctx.kind === 'tracker' ? TRACKER_AFTER : undefined)} onSave={store} onDone={done} onClose={onClose} />
      </Suspense>
    );
  }
  const intro = (
    <>
      <p style={{ marginTop: 0 }}>
        {practice ? 'Practice: nothing is lost and nothing is earned.' : stakes ?? 'Losses carry over as after a table game.'}
        {' '}It's saved after every step, so you can close it and carry on later, on any device.
      </p>
      <h3>Who gives the orders?</h3>
      <div className="zb-modes">
        {modes.map((m) => (
          <button key={m} type="button" className={m === mode ? 'on' : ''} aria-pressed={m === mode} onClick={() => setMode(m)}>
            <b>{m === mode && <Icon name="l:check" />} {MODE_TEXT[m].label}</b>
            <span>{MODE_TEXT[m].text}</span>
            {!practice && !stakes && <span className="muted">{rewardText(m)}</span>}
          </button>
        ))}
      </div>
      <details>
        <summary>How the board works</summary>
        <p>
          A battle on a board of 12" zones, each split into four 6" squares. Units move a square to Advance and two to Rush or Charge,
          and shoot in squares (24" is 4). Both sides take turns to deploy and to activate a unit, as at the table.
        </p>
      </details>
      {skipped.length > 0 && (
        <details>
          <summary>Not counted here, or only in part ({skipped.length})</summary>
          <ul className="zb-effects small">{skipped.map((x) => <li key={x}>{x}</li>)}</ul>
        </details>
      )}
      {err && <p className="warn-text" role="alert">{err}</p>}
    </>
  );
  return (
    <GameFrame title={<><Icon name="g:crossed-swords" /> {title}</>} onBack={onClose} backTip="Nothing has started yet" start={intro} tools={<GameRules game="zone" />}
      bar={<StartBar label="Start battle" onStart={start} note={MODE_TEXT[mode].label} />} />
  );
}
