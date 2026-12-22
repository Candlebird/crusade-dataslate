/** Everything that touches the Firebase SDK. Loaded on demand so the app starts without it. */
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { collection, deleteDoc, doc, getDoc, getDocs, getFirestore, limit, onSnapshot, orderBy, query, runTransaction, setDoc, where, writeBatch } from 'firebase/firestore';
import { firebaseConfig } from './config';
import { imageRefs } from './docs';
import { fingerprint, gmPart, overlayGm, planCampaignWrite, type CampaignDoc, type Sent, type Merged } from './mergeCampaign';
import type { LocalDoc, RemoteDoc } from './sync';
import type { Declared, OrderRound, PlayerOrders } from '../rules/orders';
import type { RunLog } from '../rules/runLog';
import type { SkirmishDoc } from '../rules/skirmish/cloud';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

export type { User };

export const watchUser = (cb: (u: User | null) => void) => onAuthStateChanged(auth, cb);
export const signIn = () => signInWithPopup(auth, new GoogleAuthProvider()).then(() => undefined);
export const signOutUser = () => signOut(auth);

export function listen(
  name: string,
  cb: (docs: RemoteDoc[], fromCache: boolean) => void,
  onError: (err: Error) => void,
): () => void {
  return onSnapshot(
    collection(db, name),
    { includeMetadataChanges: true },
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            path: `${name}/${d.id}`,
            // The GM's part of the campaign counts over whatever else is in it (mergeCampaign.ts).
            json: name === 'campaign' ? overlayGm(String(v.data ?? ''), v.gm as string | undefined) : String(v.data ?? ''),
            updatedAt: String(v.updatedAt ?? ''),
            owner: v.owner as string | undefined,
            confirmed: !d.metadata.hasPendingWrites,
            ...(typeof v.rev === 'number' ? { rev: v.rev } : {}),
            ...(typeof v.from === 'string' ? { from: v.from } : {}),
            guarded: v.gm !== undefined,
          };
        }),
        snap.metadata.fromCache,
      ),
    onError,
  );
}

/** Pictures this session has already uploaded, so they aren't sent again with every edit. */
const uploaded = new Set<string>();

/** Write a document together with any of its pictures that aren't up yet. */
export async function push(d: LocalDoc, images: Map<string, string>): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(db, d.path), { data: d.json, updatedAt: d.updatedAt, ...(d.from ? { from: d.from } : {}), ...d.fields });
  const sent = imageRefs(d.json).filter((h) => !uploaded.has(h) && images.has(h));
  for (const h of sent) batch.set(doc(db, 'images', h), { data: images.get(h) });
  await batch.commit();
  for (const h of sent) uploaded.add(h);
}

/** Campaign changes this session tried to write, by fingerprint: a write whose answer got lost may still have landed. */
const sentCampaign = new Map<string, Sent>();

/**
 * Write the campaign, combining it with whatever the server holds by now. Needs a connection (it reads first). Losing
 * a race with another device can come back as a refusal, so a refused write is tried again before it counts.
 */
export async function pushCampaign(d: LocalDoc, base: string | null, images: Map<string, string>, isGm: boolean): Promise<Merged> {
  const ref = doc(db, d.path);
  const attempt = () =>
    runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const { write, result } = planCampaignWrite(snap.data() as CampaignDoc | undefined, d, base, isGm, Date.now(), sentCampaign);
      const sent = write ? imageRefs(write.data).filter((h) => !uploaded.has(h) && images.has(h)) : [];
      if (write) tx.set(ref, write);
      for (const h of sent) tx.set(doc(db, 'images', h), { data: images.get(h) });
      return { result, sent };
    });
  for (let tries = 0; ; tries++) {
    try {
      const { result, sent } = await attempt();
      for (const h of sent) uploaded.add(h);
      sentCampaign.clear();
      return result;
    } catch (err) {
      sentCampaign.set(fingerprint(d.json), { json: d.json, base });
      if ((err as { code?: string }).code !== 'permission-denied' || tries >= 2) throw err;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
    }
  }
}

/** GM only: guard the GM's part of a campaign saved before that existed. */
export async function ensureGm(path: string): Promise<void> {
  const ref = doc(db, path);
  await runTransaction(db, async (tx) => {
    const v = (await tx.get(ref)).data() as CampaignDoc | undefined;
    if (!v || v.gm !== undefined) return;
    tx.set(ref, { ...v, gm: gmPart(v.data), rev: v.rev !== undefined ? v.rev + 1 : Date.now() });
  });
}

export async function remove(path: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, path));
  await batch.commit();
}

export async function fetchImage(hash: string): Promise<string | undefined> {
  const snap = await getDoc(doc(db, 'images', hash));
  const data = snap.data()?.data;
  if (typeof data !== 'string') return undefined;
  uploaded.add(hash);
  return data;
}

/** Someone on the campaign (members/<email>) or asking to join it (requests/<email>). */
export interface Person {
  email: string;
  name: string;
  at: string;
}

const toPerson = (id: string, v: Record<string, unknown>): Person => ({ email: id, name: String(v.name ?? ''), at: String(v.at ?? '') });

export function watchPeople(name: 'members' | 'requests', cb: (people: Person[]) => void, onError: (err: Error) => void): () => void {
  return onSnapshot(collection(db, name), (snap) => cb(snap.docs.map((d) => toPerson(d.id, d.data()))), onError);
}

/** Whether this user's own member / request document exists. */
export function watchOwn(name: 'members' | 'requests', email: string, cb: (exists: boolean) => void, onError: (err: Error) => void): () => void {
  return onSnapshot(doc(db, name, email), (snap) => cb(snap.exists()), onError);
}

export const requestToJoin = (email: string, name: string) => setDoc(doc(db, 'requests', email), { email, name, at: new Date().toISOString() });
export const withdrawRequest = (email: string) => deleteDoc(doc(db, 'requests', email));

/** GM only: let someone in, clearing their request if they made one. */
export async function addMember(email: string, name: string): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(db, 'members', email), { email, name, at: new Date().toISOString() });
  batch.delete(doc(db, 'requests', email));
  await batch.commit();
}

export const removeMember = (email: string) => deleteDoc(doc(db, 'members', email));

// ---- Nexus Wars sealed orders: kept out of the app state so nobody's picks sit on another device before the reveal ----

/** orderRound/current, or null before the GM opens the first round. */
export function watchRound(cb: (r: OrderRound | null) => void, onError: (err: Error) => void): () => void {
  return onSnapshot(doc(db, 'orderRound', 'current'), (snap) => cb(snap.exists() ? (snap.data() as OrderRound) : null), onError);
}

const toOrders = (id: string, v: Record<string, unknown>): PlayerOrders =>
  ({ email: id, round: Number(v.round ?? 0), picks: (v.picks ?? {}) as Record<string, string>, ...(v.locked === true ? { locked: true } : {}) });

/** The orders this player may read: their own and everyone's locked in (email), or everyone's once revealed (null). */
export function watchOrders(email: string | null, cb: (orders: PlayerOrders[]) => void, onError: (err: Error) => void): () => void {
  if (!email) return onSnapshot(collection(db, 'orders'), (snap) => cb(snap.docs.map((d) => toOrders(d.id, d.data()))), onError);
  let own: PlayerOrders[] = [];
  let locked: PlayerOrders[] = [];
  const send = () => cb([...own, ...locked.filter((o) => o.email !== email)]);
  const offs = [
    onSnapshot(doc(db, 'orders', email), (snap) => { own = snap.exists() ? [toOrders(snap.id, snap.data())] : []; send(); }, onError),
    onSnapshot(query(collection(db, 'orders'), where('locked', '==', true)), (snap) => { locked = snap.docs.map((d) => toOrders(d.id, d.data())); send(); }, onError),
  ];
  return () => offs.forEach((o) => o());
}

/** Everyone's locked-in orders (or all, once revealed), read once: for ending the round. */
export async function fetchOrders(revealed: boolean): Promise<PlayerOrders[]> {
  const snap = await getDocs(revealed ? collection(db, 'orders') : query(collection(db, 'orders'), where('locked', '==', true)));
  return snap.docs.map((d) => toOrders(d.id, d.data()));
}

export function watchDeclared(cb: (d: Declared[]) => void, onError: (err: Error) => void): () => void {
  return onSnapshot(
    collection(db, 'declared'),
    (snap) => cb(snap.docs.map((d) => ({ email: d.id, round: Number(d.data().round ?? 0), factions: (d.data().factions ?? []) as string[], ...(d.data().locked === true ? { locked: true } : {}) }))),
    onError,
  );
}

/** Seal this player's orders, and tell everyone which detachments have declared. Locked: final, and readable by everyone. */
export async function saveOrders(email: string, round: number, picks: Record<string, string>, locked = false): Promise<void> {
  const at = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, 'orders', email), { round, picks, at, locked });
  batch.set(doc(db, 'declared', email), { round, factions: Object.keys(picks), at, locked });
  await batch.commit();
}

/** GM only: open a round, or reveal it. */
export const setRound = (r: OrderRound) => setDoc(doc(db, 'orderRound', 'current'), r);

/**
 * Move the orders on to a campaign round, once, whoever's device gets there first: open the next orders for
 * `campaignRound`, unless they're open for it (or a later round) already. Ending a campaign round claims it this way
 * first, so two devices never end the same round. A claim whose round never ended (its device went away) can be taken
 * again after `staleMs`. Returns whether this device made the change.
 */
export async function claimOrdersRound(campaignId: string, campaignRound: number, staleMs = 15 * 60_000): Promise<boolean> {
  return runTransaction(db, async (tx) => {
    const ref = doc(db, 'orderRound', 'current');
    const snap = await tx.get(ref);
    const cur = snap.exists() ? (snap.data() as OrderRound) : null;
    const same = cur?.campaignId === campaignId;
    // Orders from before rounds were tracked, still open: they're this round's.
    if (same && cur.campaignRound === undefined && !cur.revealed) {
      tx.set(ref, { ...cur, campaignRound, at: new Date().toISOString() });
      return true;
    }
    if (same && cur.campaignRound !== undefined && cur.campaignRound >= campaignRound) {
      // Claimed already: only take over a claim left hanging (its round is still the one before).
      const stale = cur.campaignRound === campaignRound && Date.now() - Date.parse(cur.at ?? '') > staleMs;
      if (!stale) return false;
      tx.set(ref, { ...cur, at: new Date().toISOString() });
      return true;
    }
    tx.set(ref, { campaignId, round: same ? cur.round + 1 : (cur?.round ?? 0) + 1, revealed: false, campaignRound, at: new Date().toISOString() });
    return true;
  });
}

// ---- Finished games (rules/runLog.ts): written once by their player, read on demand by the GM's review ----
// Not part of the synced state, so no device downloads every player's history just by opening the app.

export const writeRunLog = (l: RunLog) =>
  setDoc(doc(db, 'runlogs', l.id), { owner: l.owner, forceId: l.forceId, mode: l.mode, at: l.at, data: JSON.stringify(l) });

/** The newest `n` run logs: everyone's (the GM), or just `owner`'s. */
/** Every player's newest run logs. Only the GM may read them (firestore.rules). */
export async function fetchRunLogs(n = 500): Promise<RunLog[]> {
  const snap = await getDocs(query(collection(db, 'runlogs'), orderBy('at', 'desc'), limit(n)));
  const out: RunLog[] = [];
  for (const d of snap.docs) {
    try { out.push(JSON.parse(String(d.data().data)) as RunLog); } catch { /* unreadable: skipped */ }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export const deleteRunLog = (id: string) => deleteDoc(doc(db, 'runlogs', id));

// ---- Skirmish duels (rules/skirmish): each is read and written only by its two players (firestore.rules) ----

export function watchSkirmishes(email: string, cb: (docs: SkirmishDoc[]) => void, onError: (err: Error) => void): () => void {
  return onSnapshot(
    query(collection(db, 'skirmishes'), where('players', 'array-contains', email)),
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as SkirmishDoc), id: d.id }))),
    onError,
  );
}

export const createSkirmish = (d: SkirmishDoc) => setDoc(doc(db, 'skirmishes', d.id), d);

/** Write a change to a duel only if no other turn landed first (`turns` is still what this device last saw). */
export async function updateSkirmish(id: string, turns: number, next: (cur: SkirmishDoc) => SkirmishDoc): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'skirmishes', id);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('That game is gone.');
    const cur = { ...(snap.data() as SkirmishDoc), id };
    if (cur.turns !== turns) throw new Error('The game has moved on since: try again.');
    tx.set(ref, next(cur));
  });
}

export const deleteSkirmish = (id: string) => deleteDoc(doc(db, 'skirmishes', id));
