import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeCampaignJson } from '../cloud/mergeCampaign';
import { newForce, newUnit } from './factory';
import { rawBackup } from './io';
import { readSaved } from './loadState';
import { restoreCampaign, restoreOwn } from './restore';
import { keepSafetyCopy, listSafetyCopies, SAFETY_COPIES, safetyCopyCampaign, safetyCopyText, type CopyShelf } from './safetyCopies';
import { onceSaved, saveHealth, setSaveHealth, whyNotSaved } from './saveHealth';
import { buildSeedState, hasBuiltins } from './seed';
import type { AppState, Campaign } from './types';

const state = (): AppState => buildSeedState();
const newCampaign = (name: string) => ({ id: name, name, round: 1, updatedAt: 't', factions: [], sectors: [], log: [] }) as unknown as Campaign;
const owned = (name: string, owner?: string) => ({ ...newForce(name), owner });

describe('reading a save', () => {
  it('drops only what is damaged, and names it', () => {
    const s = { ...state(), forces: [newForce('A'), { name: 'B' }], campaign: { id: 'c', name: 'C', factions: 'x', sectors: [] }, battleHistory: [{ id: 1 }] };
    const r = readSaved(JSON.stringify(s));
    expect(r.state?.forces.map((f) => f.name)).toEqual(['A']);
    expect(r.state?.campaign).toBeUndefined();
    expect(r.state?.books.length).toBe(2);
    expect(r.lost).toEqual(['the force B', 'some finished battles', 'the campaign']);
  });
  it('leaves out only the damaged unit or field of a force', () => {
    const f = { ...newForce('A'), relicVault: 'x', wins: null, units: [newUnit({ name: 'Vey' }), null, { name: 'no id' }, { ...newUnit({ name: 'Kor' }), relics: 5, xp: 'x' }] };
    const { state: s, lost, mended } = readSaved(JSON.stringify({ ...state(), forces: [newForce('B'), f] }));
    expect(s?.forces.map((x) => x.name)).toEqual(['B', 'A']);
    const got = s!.forces[1];
    expect(got.units.map((u) => u.name)).toEqual(['Vey', 'Kor']);
    expect(got.units[1]).toMatchObject({ relics: [], xp: 0 });
    expect(got).toMatchObject({ wins: 0 });
    expect(got.relicVault).toBeUndefined();
    expect(lost).toEqual(['2 units of A', 'some details of A', 'some details of Kor in A']);
    expect(mended).toEqual([got.id]);
  });
  it('mends a force of an old version too, and a damaged weapon', () => {
    const u = newUnit({ name: 'Vey', weapons: [{ id: 'w', name: 'Rifle', count: 1, range: 24, attacks: 1, rules: null, traits: [{ id: 't', name: 'Poison', unique: false }, 7] }] as never });
    const { state: s, lost } = readSaved(JSON.stringify({ ...state(), forces: [{ ...newForce('A'), rulesVersion: 1, units: [u] }] }));
    expect(s?.forces[0].units[0].weapons[0]).toMatchObject({ rules: [], traits: [{ name: 'Bane' }] });
    expect(lost).toEqual(['some details of Vey in A']);
  });
  it('reads a sound one in full, and nothing of one cut short', () => {
    expect(readSaved(JSON.stringify(state())).lost).toEqual([]);
    expect(readSaved(JSON.stringify(state()).slice(0, 200)).state).toBeNull();
  });
});

describe('restoring while signed in', () => {
  it('brings back only your own forces', () => {
    const now = state();
    const mine = owned('Mine', 'me@x');
    const theirs = owned('Theirs', 'them@x');
    now.forces = [{ ...mine, name: 'Mine, later' }, { ...theirs, name: 'Theirs, later' }];
    const from = { ...state(), forces: [mine, theirs, owned('Taken over', 'them@x')], campaign: newCampaign('Old') };
    const out = restoreOwn(now, from, 'me@x', 'now');
    expect(out).toEqual({ forces: ['Mine'], others: 2 });
    expect(now.forces.map((f) => [f.name, f.owner])).toEqual([['Mine', 'me@x'], ['Theirs, later', 'them@x']]);
    expect(now.forces[0].updatedAt).toBe('now');
    expect(now.campaign).toBeUndefined();
  });
});

describe('copies before a round ends', () => {
  const shelf = (): CopyShelf & { m: Map<string, any> } => {
    const m = new Map<string, any>();
    return { m, all: async () => [...m.values()], put: async (c) => void m.set(c.id, c), drop: async (id) => void m.delete(id) };
  };
  it('keeps the last few, once each, and gives them back', async () => {
    const on = shelf();
    expect(await keepSafetyCopy(state(), 't', on)).toBe(false);
    const s = { ...state(), campaign: newCampaign('Nexus') };
    for (let i = 1; i <= SAFETY_COPIES + 2; i++) {
      s.campaign.round = i;
      expect(await keepSafetyCopy(s, `2026-12-0${i}`, on)).toBe(true);
      expect(await keepSafetyCopy(s, `2026-12-0${i}x`, on)).toBe(true);
    }
    const list = await listSafetyCopies(on);
    expect(list.map((c) => c.round)).toEqual([7, 6, 5, 4, 3]);
    expect(JSON.parse(await safetyCopyText(list[4].id, on)).campaign.round).toBe(3);
    await expect(safetyCopyText('gone', on)).rejects.toThrow(/no longer/);
  });
  it('says when it cannot, and lists none', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken: CopyShelf = { all: () => Promise.reject(new Error('no')), put: async () => {}, drop: async () => {} };
    expect(await keepSafetyCopy({ ...state(), campaign: newCampaign('N') }, 't', broken)).toBe(false);
    expect(await listSafetyCopies(broken)).toEqual([]);
  });
  it('restores the campaign for everyone, even though the shared one is further on, and no force', async () => {
    const on = shelf();
    const s = { ...state(), forces: [owned('F', 'them@x')], campaign: newCampaign('Nexus') };
    s.campaign.round = 4;
    s.campaign.log = [];
    await keepSafetyCopy(s, 't', on);
    const now = structuredClone(s);
    now.campaign!.round = 5;
    now.campaign!.log.push({ id: 'l', round: 5, text: 'ended' } as any);
    now.forces[0].wins = 3;
    const shared = JSON.stringify(now.campaign);
    restoreCampaign(now, await safetyCopyCampaign((await listSafetyCopies(on))[0].id, on), new Date().toISOString());
    expect(now.forces[0].wins).toBe(3);
    const merged = JSON.parse(mergeCampaignJson(shared, JSON.stringify(now.campaign), shared, true).json);
    expect(merged.round).toBe(4);
    expect(merged.log).toEqual([]);
  });
});

describe('save health', () => {
  const at = (length: number) => vi.stubGlobal('localStorage', { length });
  beforeEach(() => setSaveHealth({ saving: 'ok', damaged: null }));
  afterEach(() => vi.unstubAllGlobals());
  it('tells full from blocked', () => {
    at(3);
    expect(whyNotSaved({ name: 'QuotaExceededError' })).toBe('full');
    at(0);
    expect(whyNotSaved({ name: 'QuotaExceededError' })).toBe('blocked');
    expect(whyNotSaved({ name: 'SecurityError' })).toBe('blocked');
  });
  it('waits with tidying up until a save works, then does it once', () => {
    setSaveHealth({ saving: 'full' });
    const done = vi.fn();
    onceSaved(done);
    setSaveHealth({ saving: 'blocked' });
    expect(done).not.toHaveBeenCalled();
    setSaveHealth({ saving: 'ok' });
    setSaveHealth({ saving: 'full' });
    setSaveHealth({ saving: 'ok' });
    expect(done).toHaveBeenCalledTimes(1);
    expect(saveHealth().saving).toBe('ok');
  });
});

describe('starting without the big books', () => {
  it('knows a save that already holds the built-in book', () => {
    expect(hasBuiltins(null)).toBe(false);
    expect(hasBuiltins('{"books":[]}')).toBe(false);
    expect(hasBuiltins(JSON.stringify(state()))).toBe(true);
    expect(hasBuiltins(JSON.stringify(state()).slice(0, -5))).toBe(false);
  });
  it('makes a backup from the raw save, or hands it over as it is', () => {
    expect(JSON.parse(rawBackup(JSON.stringify(state())))).toMatchObject({ kind: 'opr-crusade-backup', version: 1 });
    expect(rawBackup('{broken')).toBe('{broken');
  });
});
