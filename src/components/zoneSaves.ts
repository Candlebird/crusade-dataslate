import { useStore } from '../model/store';

// What the first screen asks about zone battles, apart from the battles themselves (ZoneFight.tsx).

/** Zone battles are open to every player (they once shipped to the GM first, behind `Campaign.zoneOpen`). */
export function useZoneBattles() {
  return true;
}

/** The saved zone battle with this id, if any. */
export function useZoneSave(id: string | undefined) {
  const { state } = useStore();
  return id ? state.zoneSaves?.find((z) => z.id === id) : undefined;
}
