import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, setLogLevel, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// The published rules know the GM by the hash of an address nobody writes down here, so the tests put a made-up GM's
// hash in its place. Everything else is the file as it is published.
const GM = 'gm@example.com';
const ANN = 'ann.lee+wars@example.com';
const BOB = 'bob@example.com';
const OUT = 'stranger@example.com';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const source = readFileSync('firestore.rules', 'utf8');
const HASH = /toHexString\(\)\.lower\(\) == '([0-9a-f]{64})'/g;

// `emulators:exec` says where its emulator listens, so another port in the config works too.
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8085').split(':');

// Every refusal is reported by the client too; the tests expect them.
setLogLevel('silent');

let env: RulesTestEnvironment;
const as = (email: string, verified = true) => env.authenticatedContext(email, { email, email_verified: verified }).firestore() as unknown as Firestore;
const nobody = () => env.unauthenticatedContext().firestore() as unknown as Firestore;
/** Puts documents in place without asking the rules. */
const seed = (docs: Record<string, object>) => env.withSecurityRulesDisabled(async (c) => {
  for (const [path, v] of Object.entries(docs)) await setDoc(doc(c.firestore() as unknown as Firestore, path), v);
});

const ok = assertSucceeds;
const no = assertFails;
const read = (db: Firestore, path: string) => getDoc(doc(db, path));
const put = (db: Firestore, path: string, v: object) => setDoc(doc(db, path), v);
const del = (db: Firestore, path: string) => deleteDoc(doc(db, path));

beforeAll(async () => {
  expect([...source.matchAll(HASH)]).toHaveLength(1);
  env = await initializeTestEnvironment({
    projectId: 'demo-dataslate',
    firestore: { rules: source.replace(HASH, `toHexString().lower() == '${sha(GM)}'`), host, port: Number(port) },
  });
});
afterAll(() => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed({ [`members/${ANN}`]: { name: 'Ann' }, [`members/${BOB}`]: { name: 'Bob' } });
});

const force = (owner: string, data = '{}') => ({ owner, data, updatedAt: 't' });

describe('who is who', () => {
  it('knows the GM by the hash of their address, however it is written', async () => {
    await seed({ 'forces/f': force(ANN) });
    await ok(read(as(GM), 'forces/f'));
    await ok(read(as('GM@Example.com'), 'forces/f'));
    await ok(put(as(GM), 'shared/settings', { data: '{}' }));
    await no(put(as(ANN), 'shared/settings', { data: '{}' }));
    await no(read(as('gm@example.co'), 'forces/f'));
  });

  it('keeps out strangers, unverified addresses and anyone signed out', async () => {
    const paths = ['forces/f', 'campaign/current', 'books/b', 'images/i', 'battles/b', 'shared/coreRules', 'orderRound/current', `declared/${ANN}`, `orders/${ANN}`, `members/${ANN}`, 'runlogs/r', 'paint/p', 'paintPhotos/p', 'skirmishes/s'];
    for (const db of [as(OUT), as(GM, false), nobody()]) {
      for (const p of paths) {
        await no(read(db, p));
        await no(put(db, p, { owner: OUT, data: '{}' }));
      }
    }
  });
});

describe('forces', () => {
  beforeEach(() => seed({ 'forces/f': force(ANN) }));

  it('are read by every player and created only as your own', async () => {
    await ok(read(as(BOB), 'forces/f'));
    await ok(put(as(BOB), 'forces/g', force(BOB)));
    await no(put(as(BOB), 'forces/h', force(ANN)));
    await no(put(as(GM), 'forces/h', force(ANN)));
  });
  it('are changed by their owner, who can hand them to a player', async () => {
    await ok(put(as(ANN), 'forces/f', force(ANN, '{"a":1}')));
    await no(put(as(BOB), 'forces/f', force(ANN, '{"a":2}')));
    await no(put(as(BOB), 'forces/f', force(BOB)));
    await no(put(as(ANN), 'forces/f', force(OUT)));
    await ok(put(as(ANN), 'forces/f', force(GM)));
    await ok(put(as(GM), 'forces/f', force(BOB)));
  });
  it('can be fixed by the GM, who can not take, hand on or delete them', async () => {
    await ok(put(as(GM), 'forces/f', force(ANN, '{"fixed":1}')));
    await no(put(as(GM), 'forces/f', force(GM)));
    await no(put(as(GM), 'forces/f', force(BOB)));
    await no(put(as(GM), 'forces/f', { data: '{}' }));
    await no(del(as(GM), 'forces/f'));
  });
  it('are deleted only by their owner', async () => {
    await no(del(as(BOB), 'forces/f'));
    await ok(del(as(ANN), 'forces/f'));
  });
});

describe('members and requests', () => {
  it('lets only the GM add and remove players, and themselves', async () => {
    await no(put(as(OUT), `members/${OUT}`, { name: 'x' }));
    await no(put(as(ANN), `members/${OUT}`, { name: 'x' }));
    await no(del(as(ANN), `members/${BOB}`));
    await ok(put(as(GM), `members/${OUT}`, { name: 'x' }));
    await ok(put(as(GM), `members/${GM}`, { name: 'The GM' }));
    await ok(del(as(GM), `members/${OUT}`));
  });
  it('shows members to players, and your own entry to you', async () => {
    await ok(read(as(ANN), `members/${BOB}`));
    await ok(read(as(OUT), `members/${OUT}`));
    await no(read(as(OUT), `members/${ANN}`));
  });
  it('lets anyone ask to join for themselves only', async () => {
    await ok(put(as(OUT), `requests/${OUT}`, { email: OUT, name: 'x' }));
    await no(put(as(OUT), `requests/${ANN}`, { email: OUT }));
    await no(put(as(OUT), `requests/${OUT}`, { email: ANN }));
    await ok(read(as(OUT), `requests/${OUT}`));
    await ok(read(as(GM), `requests/${OUT}`));
    await no(read(as(ANN), `requests/${OUT}`));
    await no(del(as(ANN), `requests/${OUT}`));
    await ok(del(as(GM), `requests/${OUT}`));
  });
});

describe('campaign', () => {
  const c = (rev: number, extra: object = {}) => ({ id: 'c1', gm: 'g', data: '{}', rev, ...extra });

  it('is started and ended by the GM', async () => {
    await no(put(as(ANN), 'campaign/current', c(1)));
    await ok(put(as(GM), 'campaign/current', c(1)));
    await no(del(as(ANN), 'campaign/current'));
    await ok(del(as(GM), 'campaign/current'));
  });
  it('is changed by players one revision at a time, leaving the GM part alone', async () => {
    await seed({ 'campaign/current': c(4) });
    await ok(read(as(ANN), 'campaign/current'));
    await ok(put(as(ANN), 'campaign/current', c(5, { data: '{"a":1}' })));
    await no(put(as(ANN), 'campaign/current', c(5)));
    await no(put(as(ANN), 'campaign/current', c(7)));
    await no(put(as(ANN), 'campaign/current', c(6, { gm: 'mine' })));
    await no(put(as(ANN), 'campaign/current', c(6, { id: 'c2' })));
    await ok(put(as(GM), 'campaign/current', c(6, { gm: 'new' })));
  });
  it('takes a first revision on a campaign saved before revisions', async () => {
    await seed({ 'campaign/current': { id: 'c1', data: '{}' } });
    await ok(put(as(ANN), 'campaign/current', { id: 'c1', data: '{"a":1}', rev: 100 }));
  });
});

describe.each(['books', 'battles'])('%s', (col) => {
  it('are added under your own name, or without one by an older app', async () => {
    await ok(put(as(ANN), `${col}/a`, { data: '{}', owner: ANN }));
    await ok(put(as(ANN), `${col}/b`, { data: '{}' }));
    await no(put(as(ANN), `${col}/c`, { data: '{}', owner: BOB }));
  });
  it('are read and changed by every player, who can not change who added them', async () => {
    await seed({ [`${col}/a`]: { data: '{}', owner: ANN } });
    await ok(read(as(BOB), `${col}/a`));
    await ok(put(as(BOB), `${col}/a`, { data: '{"claimed":1}', owner: ANN }));
    await no(put(as(BOB), `${col}/a`, { data: '{}', owner: BOB }));
  });
  it('are deleted only by whoever added them or the GM', async () => {
    await seed({ [`${col}/a`]: { data: '{}', owner: ANN }, [`${col}/b`]: { data: '{}', owner: ANN } });
    await no(del(as(BOB), `${col}/a`));
    await ok(del(as(ANN), `${col}/a`));
    await ok(del(as(GM), `${col}/b`));
  });
  it('with nobody recorded are used by everyone and deleted only by the GM', async () => {
    await seed({ [`${col}/old`]: { data: '{}' } });
    await ok(put(as(BOB), `${col}/old`, { data: '{"x":1}' }));
    await no(put(as(BOB), `${col}/old`, { data: '{}', owner: BOB }));
    await no(del(as(BOB), `${col}/old`));
    await ok(del(as(GM), `${col}/old`));
  });
  it('still take an older app’s write, which leaves nobody recorded', async () => {
    await seed({ [`${col}/a`]: { data: '{}', owner: ANN } });
    await ok(put(as(BOB), `${col}/a`, { data: '{"x":1}' }));
    await no(del(as(ANN), `${col}/a`));
  });
});

describe('pictures', () => {
  it('are added and read by players, sent again only unchanged, and never deleted by a player', async () => {
    await ok(put(as(ANN), 'images/h', { data: 'data:x' }));
    await ok(read(as(BOB), 'images/h'));
    await ok(put(as(BOB), 'images/h', { data: 'data:x' }));
    await no(put(as(BOB), 'images/h', { data: 'data:other' }));
    await no(del(as(ANN), 'images/h'));
    await ok(del(as(GM), 'images/h'));
  });
  it('go up in one batch with the force that shows them', async () => {
    const db = as(ANN);
    const b = writeBatch(db);
    b.set(doc(db, 'forces/f'), force(ANN));
    b.set(doc(db, 'images/h'), { data: 'data:x' });
    await ok(b.commit());
  });
});

describe('shared rules and missions', () => {
  it.each(['coreRules', 'missions'])('%s: every player adds and changes, only the GM deletes', async (id) => {
    await ok(put(as(ANN), `shared/${id}`, { data: '[]' }));
    await ok(put(as(BOB), `shared/${id}`, { data: '[1]' }));
    await ok(read(as(BOB), `shared/${id}`));
    await no(del(as(ANN), `shared/${id}`));
    await ok(del(as(GM), `shared/${id}`));
  });
  it('settings: read by all, written by the GM', async () => {
    await seed({ 'shared/settings': { data: '{}' } });
    await ok(read(as(ANN), 'shared/settings'));
    await no(put(as(ANN), 'shared/settings', { data: '{"a":1}' }));
    await no(del(as(ANN), 'shared/settings'));
    await ok(put(as(GM), 'shared/settings', { data: '{"a":1}' }));
  });
});

describe.each(['zone-1', 'blueprint-1', 'trainingrun-f1', 'warpathrun-f1'])('saved run shared/%s', (id) => {
  const path = `shared/${id}`;
  const inside = (e: string, pad = '') => JSON.stringify({ id: '1', owner: e, pad });

  it('is its player’s alone to change or delete, and the GM’s', async () => {
    await ok(put(as(ANN), path, { data: inside(ANN), owner: ANN }));
    await ok(read(as(BOB), path));
    await no(put(as(BOB), path, { data: inside(BOB), owner: BOB }));
    await no(put(as(BOB), path, { data: inside(ANN) }));
    await no(del(as(BOB), path));
    await ok(put(as(ANN), path, { data: inside(ANN, 'x'), owner: ANN }));
    await ok(put(as(GM), path, { data: inside(ANN, 'y'), owner: ANN }));
    await ok(del(as(ANN), path));
  });
  it('is not created in someone else’s name', async () => {
    await no(put(as(BOB), path, { data: inside(ANN), owner: ANN }));
  });
  it('from before owners were recorded belongs to the player named inside it', async () => {
    await seed({ [path]: { data: inside(ANN, 'z'.repeat(700_000)) } });
    await no(put(as(BOB), path, { data: inside(BOB) }));
    await no(del(as(BOB), path));
    await ok(put(as(ANN), path, { data: inside(ANN) }));
    await ok(put(as(ANN), path, { data: inside(ANN, 'x'), owner: ANN }));
    await ok(put(as(ANN), path, { data: inside(ANN, 'old app') }));
    await ok(del(as(ANN), path));
  });
});

it('a run goes along with a force that was handed over', async () => {
  await seed({ 'forces/f1': force(BOB), 'shared/trainingrun-f1': { data: '{}', owner: ANN }, 'shared/warpathrun-f1': { data: '{}', owner: ANN }, 'shared/trainingrun-f1~siege': { data: '{}', owner: ANN } });
  await ok(put(as(BOB), 'shared/trainingrun-f1', { data: '{}', owner: BOB }));
  await ok(put(as(BOB), 'shared/trainingrun-f1~siege', { data: '{}', owner: BOB }));
  await ok(del(as(BOB), 'shared/warpathrun-f1'));
});

describe('run logs', () => {
  const log = { owner: ANN, data: '{}' };
  it('are written once by their player and read or cleared only by the GM', async () => {
    await ok(put(as(ANN), 'runlogs/r', log));
    await no(put(as(ANN), 'runlogs/r', { ...log, data: '{"a":1}' }));
    await no(put(as(BOB), 'runlogs/s', log));
    await no(put(as(ANN), 'runlogs/big', { ...log, data: 'x'.repeat(300_000) }));
    await no(read(as(ANN), 'runlogs/r'));
    await ok(read(as(GM), 'runlogs/r'));
    await no(del(as(ANN), 'runlogs/r'));
    await ok(del(as(GM), 'runlogs/r'));
  });
});

describe('sealed orders', () => {
  const round = (n: number, revealed = false) => ({ campaignId: 'c1', round: n, revealed });
  beforeEach(() => seed({ 'orderRound/current': round(3) }));

  it('stay hidden until locked or revealed, and are final once locked', async () => {
    const mine = `orders/${ANN}`;
    await ok(put(as(ANN), mine, { round: 3, data: 'a' }));
    await ok(read(as(ANN), mine));
    await no(read(as(BOB), mine));
    await no(read(as(GM), mine));
    await no(put(as(BOB), mine, { round: 3 }));
    await no(put(as(ANN), mine, { round: 2 }));
    await ok(put(as(ANN), mine, { round: 3, locked: true }));
    await ok(read(as(BOB), mine));
    await no(put(as(ANN), mine, { round: 3, data: 'b' }));
    await ok(put(as(GM), mine, { round: 3, locked: false }));
    await no(del(as(ANN), mine));
  });
  it('show picks never locked in once their round is over, but not before', async () => {
    const theirs = `orders/${ANN}`;
    await seed({ [theirs]: { round: 3, picks: { f: 's' }, locked: false } });
    await no(read(as(BOB), theirs));
    await no(read(as(GM), theirs));
    await no(read(as(OUT), theirs));
    await seed({ 'orderRound/current': round(4) });
    await ok(read(as(BOB), theirs));
    await ok(read(as(GM), theirs));
    await no(read(as(OUT), theirs));
    await no(read(nobody(), theirs));
    // Reading is all the others get: the picks stay their player's.
    await no(put(as(BOB), theirs, { round: 3, picks: {} }));
  });
  it('show everyone who has declared', async () => {
    await ok(put(as(ANN), `declared/${ANN}`, { round: 3 }));
    await ok(read(as(BOB), `declared/${ANN}`));
    await no(put(as(BOB), `declared/${ANN}`, { round: 3 }));
    await no(del(as(ANN), `declared/${ANN}`));
  });
  it('move on one round at a time from any player’s device', async () => {
    await ok(read(as(ANN), 'orderRound/current'));
    await no(put(as(ANN), 'orderRound/current', round(5)));
    await no(put(as(ANN), 'orderRound/current', round(3, true)));
    await ok(put(as(ANN), 'orderRound/current', round(4)));
    await ok(put(as(GM), 'orderRound/current', round(4, true)));
    await no(put(as(ANN), 'orderRound/current', round(4)));
    await no(del(as(ANN), 'orderRound/current'));
  });
});

describe('painting progress (the painting page)', () => {
  it('is edited by whoever owns the unit’s force, with its photo', async () => {
    await seed({ 'forces/f': force(ANN) });
    await ok(put(as(ANN), 'paint/u', { owner: ANN, forceId: 'f' }));
    await no(put(as(BOB), 'paint/v', { owner: BOB, forceId: 'f' }));
    await ok(put(as(BOB), 'paint/x-1', { owner: BOB }));
    await ok(read(as(BOB), 'paint/u'));
    await no(put(as(BOB), 'paint/u', { owner: BOB, forceId: 'f' }));
    await ok(put(as(ANN), 'paintPhotos/u', { owner: ANN, data: 'x' }));
    await no(put(as(BOB), 'paintPhotos/u', { owner: BOB, data: 'x' }));
    await ok(read(as(BOB), 'paintPhotos/u'));
    await no(del(as(BOB), 'paintPhotos/u'));
    await ok(del(as(ANN), 'paintPhotos/u'));
    await no(del(as(BOB), 'paint/u'));
    await ok(del(as(ANN), 'paint/u'));
  });
});

describe('notes (Commonplace)', () => {
  const note = (over: object = {}) => ({ owner: OUT, members: [OUT, ANN], editors: [OUT], text: 'a', ...over });
  it('are private to their owner and whoever they are shared with', async () => {
    await ok(put(as(OUT), 'notes/n', note()));
    await no(put(as(ANN), 'notes/m', note()));
    await ok(read(as(ANN), 'notes/n'));
    await no(read(as(GM), 'notes/n'));
    await no(updateDoc(doc(as(ANN), 'notes/n'), { text: 'b' }));
    await ok(put(as(OUT), 'notes/n', note({ editors: [OUT, ANN] })));
    await ok(updateDoc(doc(as(ANN), 'notes/n'), { text: 'b' }));
    await no(updateDoc(doc(as(ANN), 'notes/n'), { editors: [ANN] }));
    await no(del(as(ANN), 'notes/n'));
    await ok(del(as(OUT), 'notes/n'));
  });
  it('sit in notebooks only their owner changes', async () => {
    await ok(put(as(OUT), 'notebooks/n', note()));
    await ok(read(as(ANN), 'notebooks/n'));
    await no(read(as(BOB), 'notebooks/n'));
    await no(updateDoc(doc(as(ANN), 'notebooks/n'), { text: 'b' }));
    await ok(updateDoc(doc(as(OUT), 'notebooks/n'), { text: 'b' }));
    await no(del(as(ANN), 'notebooks/n'));
    await ok(del(as(OUT), 'notebooks/n'));
  });
  it('share their photos the same way', async () => {
    await ok(put(as(OUT), 'notePhotos/n', note({ data: 'x' })));
    await ok(read(as(ANN), 'notePhotos/n'));
    await no(read(as(BOB), 'notePhotos/n'));
    await no(updateDoc(doc(as(ANN), 'notePhotos/n'), { data: 'y' }));
    await ok(updateDoc(doc(as(OUT), 'notePhotos/n'), { data: 'y' }));
    await no(del(as(ANN), 'notePhotos/n'));
    await ok(del(as(OUT), 'notePhotos/n'));
  });
});

describe('duels', () => {
  const duel = (over: object = {}) => ({ a: ANN, b: BOB, players: [ANN, BOB], status: 'invited', next: BOB, turns: 0, data: '{}', ...over });
  it('are sent, accepted and played by turns between two players', async () => {
    await no(put(as(ANN), 'skirmishes/x', duel({ b: OUT, players: [ANN, OUT], next: OUT })));
    await ok(put(as(ANN), 'skirmishes/s', duel()));
    await no(read(as(GM), 'skirmishes/s'));
    await ok(read(as(BOB), 'skirmishes/s'));
    await no(put(as(ANN), 'skirmishes/s', duel({ status: 'active' })));
    await ok(put(as(BOB), 'skirmishes/s', duel({ status: 'active', next: ANN })));
    await no(put(as(BOB), 'skirmishes/s', duel({ status: 'active', next: BOB, turns: 1 })));
    await ok(put(as(ANN), 'skirmishes/s', duel({ status: 'active', next: BOB, turns: 1 })));
    await no(del(as(ANN), 'skirmishes/s'));
    await no(put(as(ANN), 'skirmishes/s', duel({ status: 'done', turns: 1, winner: ANN })));
    await ok(put(as(ANN), 'skirmishes/s', duel({ status: 'done', turns: 1, winner: BOB })));
  });
  it('can be claimed by the waiting player after a week without a move', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const left = (days: number) => duel({ status: 'active', next: BOB, turns: 3, updatedAt: ago(days) });
    const end = (winner: string, over: object = {}) => duel({ status: 'done', next: '', turns: 3, winner, updatedAt: ago(0), ...over });
    await seed({ 'skirmishes/new': left(5), 'skirmishes/a': left(7.01), 'skirmishes/b': left(30), 'skirmishes/odd': duel({ status: 'active', next: BOB, turns: 3, updatedAt: 't' }) });
    await no(put(as(ANN), 'skirmishes/new', end(ANN)));
    await no(put(as(ANN), 'skirmishes/new', end('draw')));
    await no(put(as(ANN), 'skirmishes/odd', end(ANN)));
    await no(put(as(BOB), 'skirmishes/b', end(BOB))); // it was their move
    await no(put(as(ANN), 'skirmishes/b', end(ANN, { data: '{"changed":1}' })));
    await no(put(as(ANN), 'skirmishes/b', end(ANN, { turns: 4 })));
    await no(put(as(OUT), 'skirmishes/b', end(OUT)));
    await ok(put(as(ANN), 'skirmishes/a', end(ANN)));
    await ok(put(as(ANN), 'skirmishes/b', end('draw')));
  });
  it('can be withdrawn before they start', async () => {
    await seed({ 'skirmishes/s': duel() });
    await no(del(as(GM), 'skirmishes/s'));
    await ok(del(as(ANN), 'skirmishes/s'));
  });
  it('can name the GM, who has no member entry', async () => {
    await ok(put(as(ANN), 'skirmishes/g', duel({ b: GM, players: [ANN, GM], next: GM })));
  });
});

it('nothing else can be read or written', async () => {
  await no(read(as(GM), 'other/x'));
  await no(put(as(GM), 'other/x', {}));
});
