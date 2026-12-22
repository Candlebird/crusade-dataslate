import { useCallback } from 'react';
import { useStore } from '../model/store';
import { asCopy, readJsonFile } from '../model/io';
import type { CatalogBook, Force } from '../model/types';
import { restoreCampaign, restoreOwn, type Restored } from '../model/restore';
import { nowIso } from '../model/factory';
import { useCloud } from '../cloud/CloudSync';
import { fetchBook, normalizeBook, proxyOf } from '../armyforge/book';
import { listBookUids, listToForce } from '../armyforge/list';
import { confirmAction, toast } from './ui';
import { localDate } from '../model/date';
import { syncBase } from '../model/syncBase';

const BUNDLED_UID = 'ykNPXx5YgsdGWqJi';

/** Fetch army books a list needs that aren't imported yet: the bundled one, else Army Forge via the proxy. */
async function missingBooks(raw: any, have: CatalogBook[], proxy: string): Promise<CatalogBook[]> {
  const out: CatalogBook[] = [];
  for (const id of listBookUids(raw).filter((id) => !have.some((b) => b.uid === id))) {
    if (id === BUNDLED_UID) out.push(normalizeBook((await import('../data/spears-of-dothea.raw.json')).default));
    else if (proxy) {
      const book = await fetchBook(id, proxy).catch(() => undefined);
      if (book) out.push(book);
    }
  }
  return out;
}

/** Handle dropped JSON files: forces, campaigns, full backups, raw Army Forge books, or Army Forge lists. */
export function useImporter() {
  const { email: me, isGm, status } = useCloud();
  const { state, update, addBook, replaceState } = useStore();

  return useCallback(
    async (files: File[]) => {
      // What this drop has added so far: `state` is the render-time copy, so a book or force from an earlier file in the
      // same drop isn't in it yet.
      let books = state.books;
      let forces = state.forces;
      for (const file of files) {
        try {
          const got = await readJsonFile(file);
          // `me` is also empty while sign-in loads, or when the cloud couldn't load on a device that has synced: restoring
          // as if signed out would then replace everything a signed-in player has here.
          if ((got.kind === 'campaign' || got.kind === 'backup') && !me && (status === 'loading' || (status === 'error' && syncBase()))) {
            throw new Error(status === 'loading' ? 'Still signing in, try again in a moment. Nothing was changed.' : "Can't tell who is signed in, try again once you're connected. Nothing was changed.");
          }
          if (got.kind === 'book') {
            const old = books.find((b) => b.uid === got.book.uid);
            if (old?.edited && !confirmAction(`"${old.name}" has datasheets edited in the app. Importing it again replaces them with the file's. Continue?`)) continue;
            addBook(got.book);
            books = [...books.filter((b) => b.uid !== got.book.uid), got.book];
            toast(`Army book "${got.book.name}" imported (${got.book.units.length} datasheets).`);
          } else if (got.kind === 'armyList') {
            const fetched = await missingBooks(got.raw, books, proxyOf(state.settings));
            const force = listToForce(got.raw, [...books, ...fetched]);
            fetched.forEach(addBook);
            books = [...books, ...fetched];
            update((d) => void d.forces.push(force));
            forces = [...forces, force];
            toast(`Created "${force.name}" from the Army Forge list (${force.units.length} units, ${force.units.reduce((n, u) => n + u.points, 0)} pts).`);
          } else if (got.kind === 'coreRules') {
            update((d) => void (d.coreRules = got.rules));
            toast(`Core rules imported (${got.rules.length} rules). List glossaries now include them.`);
          } else if (got.kind === 'force') {
            const existing = forces.find((f) => f.id === got.force.id);
            const theirs = !!existing?.owner && !!me && existing.owner !== me;
            if (theirs) {
              // Another player's force can't be replaced from a file; a copy of your own is fine.
              const copy = asCopy(got.force);
              update((d) => void d.forces.push(copy));
              forces = [...forces, copy];
            } else if (existing) {
              const replace = window.confirm(
                `"${existing.name}" already exists. OK = replace it with the file's version, Cancel = keep both.`,
              );
              const copy = asCopy(got.force);
              const back: Force = { ...got.force, owner: existing.owner, updatedAt: nowIso() };
              update((d) => {
                if (replace) d.forces = d.forces.map((f) => (f.id === back.id ? back : f));
                else d.forces.push(copy);
              });
              forces = replace ? forces.map((f) => (f.id === back.id ? back : f)) : [...forces, copy];
            } else {
              // Someone else's force from a file stays on this device until you claim it.
              const mine: Force = me && got.force.owner !== me ? { ...got.force, owner: undefined } : got.force;
              update((d) => void d.forces.push(mine));
              forces = [...forces, mine];
            }
            toast(`Force "${got.force.name}" imported.${got.lost ? ` Damaged and left out: ${got.lost.join(', ')}.` : ''}`, got.lost ? 'error' : undefined);
          } else if (got.kind === 'campaign') {
            const cur = state.campaign;
            if (me) {
              if (!isGm) throw new Error('Only the GM can replace the shared campaign. Nothing was changed.');
              if (!window.confirm(`Replace the shared campaign for EVERYONE with "${got.campaign.name}" from this file (updated ${localDate(got.campaign.updatedAt)})? Every order, sector and round since then is lost.`)) continue;
            } else if (cur && !window.confirm(
              cur.id === got.campaign.id
                ? `Replace your copy of "${cur.name}" with this file (updated ${localDate(got.campaign.updatedAt)})?`
                : `Replace the campaign "${cur.name}" with "${got.campaign.name}"? Forces linked to its factions must be re-linked.`,
            )) continue;
            update((d) => restoreCampaign(d, got.campaign, me ? nowIso() : got.campaign.updatedAt));
            toast(`Campaign "${got.campaign.name}" loaded (${got.campaign.sectors.length} sectors).`);
          } else {
            const left = got.lost ? ` Damaged and left out: ${got.lost.join(', ')}.` : '';
            if (me) {
              if (!window.confirm('Bring back your own forces from this backup? They go back to how they were in the file. Other players\' forces and the shared campaign stay as they are.')) continue;
              let back: Restored = { forces: [], others: 0 };
              update((d) => void (back = restoreOwn(d, got.state, me, nowIso())));
              toast((back.forces.length ? `Brought back ${back.forces.join(', ')}.` : 'This backup holds none of your own forces.') + left);
              const c = got.state.campaign;
              if (isGm && c && window.confirm(`Also replace the shared campaign for EVERYONE with the one in this backup (updated ${localDate(c.updatedAt)})? Every order, sector and round since then is lost. Cancel keeps the campaign as it is.`)) {
                update((d) => restoreCampaign(d, c, nowIso()));
                toast(`The campaign is back to how it was in this backup, for everyone.`);
              }
              continue;
            }
            if (!window.confirm('Restore this backup? It replaces ALL forces, books and settings in this browser.')) continue;
            replaceState(got.state);
            toast(`Backup restored.${left}`);
          }
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e), 'error');
        }
      }
    },
    [state.forces, state.campaign, state.books, state.settings.armyForgeProxy, update, addBook, replaceState, me, isGm, status],
  );
}
