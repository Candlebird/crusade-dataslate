import type { ReactNode } from 'react';
import type { Unit } from '../model/types';
import { MAX_WEAPON_TRAITS } from '../rules/data';
import { FREE_BEARER_RELICS, levelForXp, pendingLevels, relicBearer, relicCost } from '../rules/engine';
import { Icon } from './Icon';

/** The cost of each way to spend a level-up, in the words the buttons use. */
export function relicCostText(u: Unit, rp: number, freeDue: boolean): string {
  const noPick = relicBearer(u) && u.relics.length < FREE_BEARER_RELICS;
  const use = noPick ? 'No upgrade used' : 'Uses 1 upgrade';
  if (freeDue && rp < relicCost('Common')) return `${use} · free, you have won one`;
  return `${use} · from ${relicCost('Common')} RP (you have ${rp})${freeDue ? ', or free: you have won one' : ''}`;
}

function Choice({ title, cost, children }: { title: string; cost: string; children: ReactNode }) {
  return (
    <div className="level-choice">
      <b>{title}</b>
      <span className="muted small">{cost}</span>
      {children}
    </div>
  );
}

/** A unit with level-ups waiting: the ways to spend one, what each costs and what it gives. */
export default function LevelUp({ u, rp, canRelic, freeRelicDue, onTrait, onWeapon, onRelic }: {
  u: Unit; rp: number; canRelic: boolean; freeRelicDue: boolean;
  onTrait: () => void; onWeapon: (weaponId: string) => void; onRelic: () => void;
}) {
  const pending = pendingLevels(u);
  const infantry = u.category === 'Infantry';
  return (
    <div className="panel notice">
      <div className="panel-title">
        <h3><Icon name="g:upgrade" /> Level {levelForXp(u.xp)} reached — {pending} upgrade{pending > 1 ? 's' : ''} to pick</h3>
      </div>
      <p className="muted small level-note">Pick one of these for each upgrade. You can roll for it or choose.</p>
      <div className="level-choices">
        <Choice title="Unit trait" cost="Uses 1 upgrade · no RP">
          <button className="primary" onClick={onTrait}>Pick a trait</button>
        </Choice>
        {u.weapons.length > 0 && (
          <Choice title={infantry ? 'Weapon upgrade (2 traits)' : 'Weapon trait'} cost="Uses 1 upgrade · no RP">
            <select value="" onChange={(e) => e.target.value && onWeapon(e.target.value)} aria-label="Add a weapon trait">
              <option value="">Weapon trait for…</option>
              {u.weapons.map((w) => {
                // A stack of copies always has room: the upgrade splits off a fresh copy.
                const full = w.count === 1 && w.traits.length >= MAX_WEAPON_TRAITS;
                return (
                  <option key={w.id} value={w.id} disabled={full} title={full ? 'This weapon has the max upgrades' : undefined}>
                    {w.name} ({Math.min(w.traits.length, MAX_WEAPON_TRAITS)}/{MAX_WEAPON_TRAITS}){full && ' - max upgrades'}
                  </option>
                );
              })}
            </select>
          </Choice>
        )}
        {canRelic && (
          <Choice title="Relic" cost={relicCostText(u, rp, freeRelicDue)}>
            <button onClick={onRelic}>{freeRelicDue && rp < relicCost('Common') ? 'Pick your free relic' : 'Buy a relic'}</button>
          </Choice>
        )}
      </div>
    </div>
  );
}
