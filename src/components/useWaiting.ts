import { useCloud } from '../cloud/CloudSync';
import { isTheirs } from './editMode';
import { useStore } from '../model/store';
import { claims } from '../rules/tracker';

/** Past battles one of this player's forces fought in without claiming its side yet, and those forces. */
export function useWaiting() {
  const { state } = useStore();
  const cloud = useCloud();
  const all = state.battleHistory ?? [];
  // Forces this player can record into: their own, or signed out, every one on this device.
  const mine = state.forces.filter((f) => !isTheirs(f, cloud.email));
  const waiting = all.filter((x) => {
    const done = claims(x, state.forces);
    return x.sides.some((side) => !side.ai && !(side.id in done) && mine.some((f) => f.id === side.forceId));
  });
  return { all, mine, waiting };
}
