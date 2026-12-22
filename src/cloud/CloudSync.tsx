import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../model/store';
import { toast } from '../components/ui';
import { emailHash, GM_HASH, isGmEmail } from './config';
import { addClash, docOf, docTitle, keptWhenRefused } from './clashes';
import { applyDoc, CAMPAIGN_PATH, COLLECTIONS, fromCloudJson, imageRefs, localDocs, MISSIONS_PATH, toCloudJson } from './docs';
import { mergeJson } from './mergeForce';
import { mayDeleteDoc } from './mayDelete';
import { personName } from './names';
import { basesWriter, readBases, readRefused, writeRefused } from './savedBases';
import { mergeCampaignJson } from './mergeCampaign';
import { SyncEngine } from './sync';
import { fixArrived, gmMayWrite, onGmFix, unsentFixes } from '../model/gmFix';
import { keepSafetyCopy } from '../model/safetyCopies';
import { setSyncBase, syncBase } from '../model/syncBase';
import type { RunLog } from '../rules/runLog';

type Firebase = typeof import('./firebase');
export type { Person } from './firebase';
type Person = import('./firebase').Person;

/** not-member: signed in, but the GM hasn't let this account into the campaign (yet). */
export type CloudStatus = 'loading' | 'signed-out' | 'not-member' | 'syncing' | 'synced' | 'error';

interface Cloud {
  status: CloudStatus;
  /** Signed-in Google account, or null. */
  email: string | null;
  name: string | null;
  isGm: boolean;
  signIn: () => void;
  signOut: () => void;
  /** Hands one of your forces to another player; it comes back to you read-only. */
  transfer: (forceId: string, to: string) => Promise<void>;
  /** Changes that aren't in the campaign yet: refused by the server, or waiting for it. */
  trouble: Trouble;
  /** Try again: to connect, or to send what is still here. */
  retry: () => void;
  /** What to call an account. Never show the email itself to anyone but its owner. */
  nameOf: (email: string | null | undefined) => string;
  /** May this account delete a shared thing (a document path such as `books/<uid>`)? The GM and whoever added it may. */
  mayDelete: (path: string) => boolean;
  /** Everyone in the campaign, GM first (once the GM's account is known here). */
  players: string[];
  members: Person[];
  /** People asking to join; only the GM sees these. */
  requests: Person[];
  /** This account has asked to join and is waiting for the GM. */
  requested: boolean;
  requestJoin: () => Promise<void>;
  withdrawRequest: () => Promise<void>;
  /** GM only. */
  addPlayer: (email: string, name?: string) => Promise<void>;
  denyRequest: (email: string) => Promise<void>;
  removePlayer: (email: string) => Promise<void>;
  /** Write a finished game for the GM's review (rules/runLog.ts); quietly nothing when not in the campaign. */
  postRunLog: (log: RunLog) => void;
  /** The finished games this account may read: everyone's for the GM, else its own. */
  fetchRunLogs: () => Promise<RunLog[]>;
  /** GM only. */
  deleteRunLog: (id: string) => Promise<void>;
}

export interface Trouble {
  refused: number;
  waiting: number;
}
const FINE: Trouble = { refused: 0, waiting: 0 };
/** How long a change may be on its way before the player is told. */
const LATE_MS = 10_000;

interface User {
  email: string;
  name: string | null;
  gm: boolean;
}

/** Edits to these on two devices are put together (mergeForce.ts). */
const combines = (path: string) => path.startsWith('forces/') || path.startsWith('battles/') || path === MISSIONS_PATH;

const Ctx = createContext<Cloud | null>(null);

const knownKey = (email: string) => `crusade-dataslate:synced:${email}`;

function readKnown(email: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(knownKey(email)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Signs in and keeps the app state in step with the shared Firestore database. */
export function CloudProvider({ children }: { children: ReactNode }) {
  const { state, current, save, update, setSignedIn, adopted } = useStore();
  const [fb, setFb] = useState<Firebase | null>(null);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [status, setStatus] = useState<CloudStatus>('loading');
  /** Whether the GM has let this account in; undefined while checking. */
  const [member, setMember] = useState<boolean | undefined>(undefined);
  const [requested, setRequested] = useState(false);
  const [members, setMembers] = useState<Person[]>([]);
  const [requests, setRequests] = useState<Person[]>([]);
  /** The GM's account, found among the members and force owners by its fingerprint. */
  const [gmEmail, setGmEmail] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<Trouble>(FINE);
  /** Counts up to connect again. */
  const [attempt, setAttempt] = useState(0);
  const retryRef = useRef<(() => void) | null>(null);
  /** The shared documents and who added each, as last seen on the server. */
  const ownersRef = useRef(new Map<string, string | undefined>());
  /** Local changes not yet handed to the engine; flushed before every remote snapshot. */
  const flushRef = useRef<(() => void) | null>(null);
  const transferRef = useRef<((forceId: string, to: string) => Promise<void>) | null>(null);

  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    let turn = 0;
    import('./firebase').then(
      (m) => {
        if (!alive) return;
        setFb(m);
        off = m.watchUser(async (u) => {
          const mine = ++turn;
          const gm = u?.email ? await isGmEmail(u.email).catch(() => false) : false;
          if (alive && mine === turn) setUser(u?.email ? { email: u.email, name: u.displayName, gm } : null);
        });
      },
      (err) => {
        console.error(err);
        if (alive) setStatus('error');
      },
    );
    return () => {
      alive = false;
      off?.();
    };
    // Once Firebase is here it stays: only a failed load is tried again.
  }, [fb ? 0 : attempt]);

  const email = user?.email ?? null;
  const isGm = user?.gm ?? false;
  useEffect(() => setSignedIn(email), [email, setSignedIn]);

  // Is this account in the campaign? The GM always is; anyone else once the GM lets them in.
  useEffect(() => {
    setMember(undefined);
    setRequested(false);
    if (!fb || !email) return;
    if (isGm) return setMember(true);
    const fail = (err: Error) => {
      console.error(err);
      setStatus('error');
      toast(`Couldn't check campaign membership: ${err.message}`, 'error');
    };
    const offs = [fb.watchOwn('members', email, setMember, fail), fb.watchOwn('requests', email, setRequested, fail)];
    return () => offs.forEach((o) => o());
  }, [fb, email, isGm, attempt]);

  useEffect(() => {
    setMembers([]);
    setRequests([]);
    if (!fb || !member) return;
    const fail = (err: Error) => console.error(err);
    const offs = [fb.watchPeople('members', setMembers, fail)];
    if (isGm) offs.push(fb.watchPeople('requests', setRequests, fail));
    return () => offs.forEach((o) => o());
  }, [fb, member, isGm, attempt]);

  // Only the GM's fingerprint is in the app. The GM is on the list of members, so the others know who to call the GM
  // and can hand a force over.
  const addresses = [...new Set([...members.map((m) => m.email), ...state.forces.map((f) => f.owner ?? '')])].filter(Boolean).sort().join('\n');
  useEffect(() => {
    if (isGm) return setGmEmail(email);
    let alive = true;
    const all = addresses ? addresses.split('\n') : [];
    Promise.all(all.map(emailHash)).then(
      (hashes) => alive && setGmEmail(all[hashes.indexOf(GM_HASH)] ?? null),
      () => {},
    );
    return () => void (alive = false);
  }, [addresses, isGm, email]);
  const listed = useRef(false);
  useEffect(() => {
    if (!fb || !isGm || !email || listed.current || !members.length || members.some((m) => m.email === email)) return;
    listed.current = true;
    fb.addMember(email, user?.name ?? '').catch((err) => console.error('Could not add the GM to the members', err));
  }, [fb, isGm, email, members, user]);

  // Connect again by itself once there is a connection.
  useEffect(() => {
    if (status !== 'error') return;
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [status]);

  // The GM's device keeps a copy of everything as it was before each round ended.
  const before = useRef(state);
  useEffect(() => {
    const was = before.current;
    before.current = state;
    if (isGm && was.campaign && was.campaign.id === state.campaign?.id && (state.campaign.round ?? 1) > (was.campaign.round ?? 1)) void keepSafetyCopy(was);
  }, [state, isGm]);

  useEffect(() => {
    if (!fb || user === undefined) return;
    if (!user) return setStatus('signed-out');
    if (member === undefined) return setStatus('loading');
    if (!member) return setStatus('not-member');
    const me = user.email;
    const gm = user.gm;
    const images = new Map<string, string>();
    let cloudCampaignId: string | undefined;
    let stopped = false;
    const campaignJson = () => {
      const c = current().campaign;
      return c ? toCloudJson(c, images) : null;
    };
    const tell = (notes: string[]) => notes.forEach((n) => toast(n, 'error'));
    const localJson = (path: string) => {
      const v = docOf(current(), path);
      return v ? toCloudJson(v, images) : null;
    };
    /** A change that lost to another one: its owner chooses later (SyncLine). */
    const keepClash = (path: string, where: string[], kept: unknown) => {
      const name = [docOf(current(), path), kept].map((v) => (v as { name?: unknown } | undefined)?.name).find((n) => typeof n === 'string');
      const full = kept === undefined ? undefined : fromCloudJson(JSON.stringify(kept), images);
      addClash(me, { path, where, kept: full, at: new Date().toISOString(), name: (name as string | undefined) ?? 'A shared battle' }, kept);
    };
    const saved = readBases(me);
    // Noted only once the state they belong to is saved.
    const keepBases = basesWriter(me, saved, save);
    const base = syncBase();
    const engine: SyncEngine = new SyncEngine(
      {
        push: (d, over) => {
          // Whoever adds a book or a finished battle is noted with it; later changes leave that as it is.
          const adder = /^(books|battles)\//.test(d.path) ? (over ? over.owner : me) : undefined;
          return fb.push(adder ? { ...d, fields: { ...d.fields, owner: adder } } : d, images);
        },
        remove: (path) => fb.remove(path),
        merges: (path) => path === CAMPAIGN_PATH,
        pushMerged: (d, from) => fb.pushCampaign(d, from, images, gm),
        saveBase: (_, json) => {
          if (stopped) return;
          setSyncBase({ email: me, json });
          save();
        },
        wrote: (_, notes) => {
          if (stopped) return;
          tell(notes);
        },
        paused: (_, err) => {
          console.warn('The campaign could not be saved to the cloud yet', err);
        },
        apply: async (path, json, from) => {
          if (json !== null) {
            const missing = imageRefs(json).filter((h) => !images.has(h));
            const got = await Promise.all(missing.map((h) => fb.fetchImage(h).catch(() => undefined)));
            missing.forEach((h, i) => got[i] && images.set(h, got[i]!));
          }
          if (stopped) return;
          if (path === CAMPAIGN_PATH) {
            // Changes made here since `from` stay, on top of what came in.
            const mine = campaignJson();
            if (json !== null && from !== undefined && mine === null) return null;
            const m = json !== null && from !== undefined && mine !== null && mine !== from ? mergeCampaignJson(from, mine, json, gm) : { json, notes: [] };
            setSyncBase(json === null ? undefined : { email: me, json });
            update((d) => applyDoc(d, path, m.json === null ? null : fromCloudJson(m.json, images)), true);
            tell(m.notes);
            return campaignJson();
          }
          if (json !== null && from !== undefined && combines(path)) {
            const mine = localJson(path);
            if (mine === null) return null;
            const m = mine === from ? { json, clashes: [] } : mergeJson(from, mine, json);
            for (const c of m.clashes) keepClash(path, c.where, c.kept);
            update((d) => applyDoc(d, path, fromCloudJson(m.json, images)), true);
            return localJson(path);
          }
          update((d) => applyDoc(d, path, json === null ? null : fromCloudJson(json, images)), true);
        },
        combines,
        clash: (path, kept) => {
          if (!stopped) keepClash(path, [], JSON.parse(kept));
        },
        overwrote: (path, kept, from) => {
          // Runs and zone battles in progress just go on from the newest one.
          if (stopped || !keptWhenRefused(path)) return;
          const doc = JSON.parse(kept) as unknown;
          const full = fromCloudJson(kept, images);
          addClash(me, { path, where: [], kept: full, at: new Date().toISOString(), name: docTitle(path, doc), refused: true, ...(from === undefined || path !== CAMPAIGN_PATH ? {} : { base: from }) }, doc);
        },
        saveRefused: (refused) => writeRefused(me, refused),
        saveBases: (bases) => {
          if (!stopped) keepBases(bases);
        },
        canDelete: (r) => mayDeleteDoc(r.path, r.owner, me, gm),
        readOnly: (path) =>
          toast(
            path.startsWith('forces/')
              ? "That's another player's force. Change undone."
              : /^(books|battles)\/|^shared\/.*-/.test(path)
                ? 'Only the GM or whoever added it can do that. Change undone.'
                : 'Only the GM can change that. Change undone.',
            'error',
          ),
        failed: (path, err) => {
          console.error(`Could not sync ${path}`, err);
          // A change that is kept here is shown under the top bar until it is sent (SyncLine).
          if (engine.refused.includes(path) || engine.unsent().includes(path)) return;
          toast(`Couldn't sync ${path.split('/')[0]}: ${errorText(err)}`, 'error');
        },
        saveKnown: (paths) => {
          try {
            localStorage.setItem(knownKey(me), JSON.stringify(paths));
          } catch {
            // only used to notice deletions made elsewhere
          }
        },
      },
      readKnown(me),
      Date.now,
      base?.email === me ? { [CAMPAIGN_PATH]: base.json } : {},
      saved,
      readRefused(me),
    );

    let timer: number | undefined;
    let releaseTimer: number | undefined;
    let tabs = adopted();
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      const docs = localDocs(current(), { email: me, isGm: gm, cloudCampaignId, fixing: gmMayWrite }, images);
      if (adopted() === tabs) return engine.setLocal(docs);
      // Another tab made these changes and sends them. If it was closed first, this one does.
      tabs = adopted();
      engine.adopt(docs);
      clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => {
        const b = syncBase();
        engine.release(readBases(me), b?.email === me ? { [CAMPAIGN_PATH]: b.json } : {});
      }, 5000);
    };
    /** GM fixes that have arrived: those forces are the player's alone again. */
    const settleFixes = () => {
      for (const id of unsentFixes()) if (engine.inSync(`forces/${id}`)) fixArrived(id);
    };
    flushRef.current = () => {
      clearTimeout(timer);
      timer = window.setTimeout(flush, 400);
    };
    flush();
    // What passes is tried again by itself, less and less often; what was refused waits for the player.
    let wait = 5000;
    let next = 0;
    const retry = () => {
      flush();
      engine.retryFailed(true);
      engine.resume();
    };
    const online = () => {
      wait = 5000;
      retry();
    };
    retryRef.current = () => {
      flush();
      engine.retryFailed();
      engine.resume();
      look();
    };
    const look = () => {
      const now = { refused: engine.refused.length, waiting: engine.unsent(LATE_MS).length };
      setTrouble((t) => (t.refused === now.refused && t.waiting === now.waiting ? t : now));
    };
    const poll = window.setInterval(() => {
      if (unsentFixes().length) {
        flush();
        settleFixes();
      }
      if (!engine.paused && !engine.unsent(LATE_MS).length) {
        wait = 5000;
        next = Date.now() + wait;
      } else if (Date.now() >= next) {
        retry();
        wait = Math.min(wait * 2, 60_000);
        next = Date.now() + wait;
      }
      look();
    }, 2000);
    window.addEventListener('online', online);
    // The page may be closed next: send what is typed now, not in a moment.
    const leaving = () => {
      if (timer !== undefined && (document.visibilityState === 'hidden' || !document.hasFocus())) flush();
    };
    document.addEventListener('visibilitychange', leaving);
    window.addEventListener('pagehide', leaving);
    const offFix = onGmFix(flush);

    // Written straight to the cloud: once the owner changes, the sync won't push this force any more.
    // The engine then pulls the new version back like any other remote change.
    transferRef.current = async (forceId, to) => {
      flush();
      const f = current().forces.find((x) => x.id === forceId);
      if (!f || f.owner !== me) throw new Error("That force isn't yours to hand over.");
      const moved = { ...f, owner: to, updatedAt: new Date().toISOString() };
      await fb.push(
        { path: `forces/${f.id}`, json: toCloudJson(moved, images), updatedAt: moved.updatedAt, canWrite: true, fields: { owner: to } },
        images,
      );
    };

    setStatus('syncing');
    const ready = new Set<string>();
    let guarding = false;
    const offs = COLLECTIONS.map((name) =>
      fb.listen(
        name,
        (docs, fromCache) => {
          flush();
          if (name === 'campaign') {
            const c = docs.find((d) => d.path === CAMPAIGN_PATH);
            const id = c ? (JSON.parse(c.json) as { id?: string }).id : undefined;
            if (id !== cloudCampaignId) {
              cloudCampaignId = id;
              flush();
            }
            if (c && !c.guarded && !fromCache && gm && !guarding) {
              guarding = true;
              fb.ensureGm(CAMPAIGN_PATH).catch((err) => console.error("Could not guard the GM's settings", err));
            }
          }
          for (const p of ownersRef.current.keys()) if (p.startsWith(`${name}/`)) ownersRef.current.delete(p);
          for (const d of docs) ownersRef.current.set(d.path, d.owner);
          engine.setRemote(name, docs, fromCache);
          settleFixes();
          if (!fromCache) ready.add(name);
          if (ready.size === COLLECTIONS.length) setStatus('synced');
        },
        (err) => {
          console.error(err);
          setStatus('error');
          toast(
            /permission/i.test(err.message) ? `${me} can't access the campaign database.` : `Cloud sync stopped: ${err.message}`,
            'error',
          );
        },
      ),
    );
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(releaseTimer);
      clearInterval(poll);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', leaving);
      window.removeEventListener('pagehide', leaving);
      offFix();
      retryRef.current = null;
      ownersRef.current.clear();
      setTrouble(FINE);
      flushRef.current = null;
      transferRef.current = null;
      offs.forEach((o) => o());
    };
  }, [fb, user, member, update, current, save, adopted, attempt]);

  useEffect(() => {
    flushRef.current?.();
  }, [state]);

  const signIn = useCallback(() => {
    if (!fb) {
      setAttempt((n) => n + 1);
      return toast('No connection yet. Try again in a moment.', 'error');
    }
    fb.signIn().catch((err) => {
      if (!/popup-closed|cancelled-popup/.test(errorText(err))) toast(`Sign-in failed: ${errorText(err)}`, 'error');
    });
  }, [fb]);
  const signOut = useCallback(() => void fb?.signOutUser(), [fb]);
  const transfer = useCallback(async (forceId: string, to: string) => {
    if (!transferRef.current) throw new Error('Sign in to hand a force over.');
    await transferRef.current(forceId, to);
  }, []);

  const need = <T,>(v: T | null | undefined): T => {
    if (!v) throw new Error('Not signed in.');
    return v;
  };
  const requestJoin = useCallback(async () => void (await need(fb).requestToJoin(need(email), user?.name ?? '')), [fb, email, user]);
  const withdrawRequest = useCallback(async () => void (await need(fb).withdrawRequest(need(email))), [fb, email]);
  const addPlayer = useCallback(async (e: string, name?: string) => {
    const who = e.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(who)) throw new Error(`"${e}" isn't an email address.`);
    await need(fb).addMember(who, name ?? requests.find((r) => r.email === who)?.name ?? '');
  }, [fb, requests]);
  const denyRequest = useCallback(async (e: string) => void (await need(fb).withdrawRequest(e)), [fb]);
  const removePlayer = useCallback(async (e: string) => void (await need(fb).removeMember(e)), [fb]);
  const postRunLog = useCallback((log: RunLog) => {
    if (!fb || !email || !member || log.owner !== email) return;
    fb.writeRunLog(log).catch((err) => console.error('Could not save the run log', err));
  }, [fb, email, member]);
  // Run logs are the GM's alone (firestore.rules lets nobody else read them).
  const fetchRunLogs = useCallback(async () => {
    if (!isGm) throw new Error('Only the GM can read run logs.');
    return need(fb).fetchRunLogs();
  }, [fb, isGm]);
  const deleteRunLog = useCallback(async (id: string) => void (await need(fb).deleteRunLog(id)), [fb]);
  const players = [...(gmEmail ? [gmEmail] : []), ...members.map((m) => m.email).filter((e) => e !== gmEmail)];
  const nameOf = (e: string | null | undefined) => personName(e, { me: email, myName: user?.name ?? null, members, gm: gmEmail, forces: state.forces });
  const mayDelete = (path: string) => !email || !ownersRef.current.has(path) || mayDeleteDoc(path, ownersRef.current.get(path), email, isGm);
  const retry = useCallback(() => {
    if (status !== 'error' && retryRef.current) return retryRef.current();
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, [status]);

  return (
    <Ctx.Provider
      value={{
        status: fb || status === 'error' ? status : 'loading', email, name: user?.name ?? null, isGm, signIn, signOut, transfer, trouble, retry, nameOf, mayDelete,
        players, members, requests, requested, requestJoin, withdrawRequest, addPlayer, denyRequest, removePlayer,
        postRunLog, fetchRunLogs, deleteRunLog,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useCloud(): Cloud {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCloud outside CloudProvider');
  return c;
}
