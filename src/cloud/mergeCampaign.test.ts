import { describe, expect, it } from 'vitest';
import type { Campaign, CampaignFaction } from '../model/types';
import { recordBankMove } from '../rules/fieldCap';
import { CampaignGone, fingerprint, gmPart, mergeCampaignJson, overlayGm, planCampaignWrite, type CampaignDoc, type Sent } from './mergeCampaign';
import { SyncEngine, type LocalDoc, type RemoteDoc } from './sync';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const faction = (id: string, more: object = {}) => ({ id, name: id, player: '', color: '#fff', ...more });
const camp = (more: object = {}): Loose => ({
  id: 'c', name: 'Nexus', updatedAt: '2026-01-01', round: 1,
  factions: [faction('red'), faction('blue')], sectors: [{ id: 's1', name: 'One' }, { id: 's2', name: 'Two' }], log: [], ...more,
});
/** Three copies: the base, and what each side makes of it. */
function merge(base: Loose, mine: (c: Loose) => void, theirs: (c: Loose) => void, isGm = false) {
  const [m, t] = [structuredClone(base), structuredClone(base)];
  mine(m);
  theirs(t);
  const r = mergeCampaignJson(JSON.stringify(base), JSON.stringify(m), JSON.stringify(t), isGm);
  return { c: JSON.parse(r.json) as Loose, notes: r.notes };
}
const spend = (f: Loose, id: string, n: number) => {
  f.bank = (f.bank ?? 0) - n;
  recordBankMove(f as CampaignFaction, id, -n);
  f.grants = [...(f.grants ?? []), { id, forceId: `for-${id}`, supply: n }];
};

describe('mergeCampaignJson', () => {
  it('keeps changes both sides made to different things', () => {
    const { c } = merge(camp(), (c) => { c.sectors[0].owner = 'red'; c.log.push({ id: 'a' }); }, (c) => { c.sectors[1].owner = 'blue'; c.log.push({ id: 'b' }); });
    expect(c.sectors.map((s: Loose) => s.owner)).toEqual(['red', 'blue']);
    expect(c.log.map((l: Loose) => l.id).sort()).toEqual(['a', 'b']);
  });

  it('banks the Materials of an Expedition recorded on two devices once', () => {
    const base = camp();
    base.sectors[0].bank = 5;
    const record = (id: string, n: number) => (c: Loose) => {
      c.sectors[0].bank += n;
      c.runsBanked = [...(c.runsBanked ?? []), { id, banks: [{ sectorId: 's1', n }] }];
    };
    expect(merge(base, record('r1', 10), record('r1', 10)).c.sectors[0].bank).toBe(15);
    expect(merge(base, record('r1', 10), record('r2', 20)).c.sectors[0].bank).toBe(35);
  });

  it('takes the newer side when both changed the same thing', () => {
    const own = (who: string, at: string) => (c: Loose) => { c.sectors[0].owner = who; c.updatedAt = at; };
    expect(merge(camp(), own('red', '2026-01-03'), own('blue', '2026-01-02')).c.sectors[0].owner).toBe('red');
    const later = merge(camp(), own('red', '2026-01-02'), own('blue', '2026-01-03')).c;
    expect([later.sectors[0].owner, later.updatedAt]).toEqual(['blue', '2026-01-03']);
  });

  it('adds up what both sides earned, and never goes below 0', () => {
    const base = camp({ factions: [faction('red', { research: 10 })] });
    expect(merge(base, (c) => (c.factions[0].research = 14), (c) => (c.factions[0].research = 7)).c.factions[0].research).toBe(11);
    expect(merge(base, (c) => { c.factions[0].research = 11; c.updatedAt = '2026-01-02'; }, (c) => (c.factions[0].research = 11)).c.factions[0].research).toBe(12);
    expect(merge(base, (c) => (c.factions[0].research = 2), (c) => (c.factions[0].research = 3)).c.factions[0].research).toBe(0);
  });

  it('keeps removals, on either side', () => {
    const base = camp({ log: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
    const { c } = merge(base, (c) => c.log.splice(0, 1), (c) => { c.log.splice(1, 1); c.log.push({ id: 'd' }); });
    expect(c.log.map((l: Loose) => l.id)).toEqual(['c', 'd']);
  });

  it('merges techs as a set and keeps the better run on a board', () => {
    const base = camp({ factions: [faction('red', { techs: ['x'] })] });
    const run = (score: number, tech: string, at: string) => (c: Loose) => {
      c.sortieBoard = [{ week: 1, forceId: 'f', score }];
      c.factions[0].techs.push(tech);
      c.updatedAt = at;
    };
    const { c } = merge(base, run(50, 'm', '2026-01-02'), run(20, 't', '2026-01-03'));
    expect(c.sortieBoard).toEqual([{ week: 1, forceId: 'f', score: 50 }]);
    expect(c.factions[0].techs.sort()).toEqual(['m', 't', 'x']);
  });

  it('never blends two different campaigns', () => {
    const fresh = (c: Loose) => { c.id = 'new'; c.updatedAt = '2027'; };
    expect(merge(camp(), fresh, (c) => (c.round = 2), true).c.id).toBe('new');
    expect(merge(camp(), fresh, (c) => (c.round = 2)).c.id).toBe('c');
    expect(merge(camp(), (c) => (c.round = 2), fresh, true).c.id).toBe('new');
  });

  it("lets the server's end of the round stand, but keeps my bank handout", () => {
    const base = camp({ factions: [faction('red', { bank: 500, research: 0 })] });
    const { c, notes } = merge(base,
      (c) => { c.round = 2; c.factions[0].research = 5; spend(c.factions[0], 'g', 200); },
      (c) => { c.round = 2; c.factions[0].research = 5; });
    expect([c.round, c.factions[0].research, c.factions[0].bank, c.factions[0].grants.length]).toEqual([2, 5, 300, 1]);
    expect(notes).toHaveLength(1);
  });
});

describe('going back a round', () => {
  const back = (c: Loose) => { c.round = 2; c.sectors[0].owner = 'red'; };
  it('stands when nobody else changed anything', () => {
    const { c, notes } = merge(camp({ round: 3 }), back, () => {}, true);
    expect([c.round, c.sectors[0].owner, notes]).toEqual([2, 'red', []]);
  });
  it('is not done when someone else saved meanwhile', () => {
    const { c, notes } = merge(camp({ round: 3 }), back, (t) => { t.log.push({ id: 'game', round: 3 }); }, true);
    expect([c.round, c.sectors[0].owner, c.log.length]).toEqual([3, undefined, 1]);
    expect(notes.join()).toMatch(/not done/);
  });
});

describe('the faction bank', () => {
  const base = camp({ factions: [faction('red', { bank: 500 })] });

  it('keeps both handouts when there is enough', () => {
    const { c, notes } = merge(base, (c) => spend(c.factions[0], 'a', 200), (c) => spend(c.factions[0], 'b', 300));
    expect(c.factions[0].bank).toBe(0);
    expect(c.factions[0].grants.map((g: Loose) => g.id).sort()).toEqual(['a', 'b']);
    expect(notes).toEqual([]);
  });

  it('cancels my uncollected handout when the Supply was spent already', () => {
    const { c, notes } = merge(base, (c) => spend(c.factions[0], 'a', 400), (c) => spend(c.factions[0], 'b', 300));
    expect(c.factions[0].bank).toBe(200);
    expect(c.factions[0].grants.map((g: Loose) => g.id)).toEqual(['b']);
    expect(notes[0]).toMatch(/400 Supply handout was cancelled/);
  });

  it('owes what is already in an army', () => {
    const { c, notes } = merge(base, (c) => { spend(c.factions[0], 'a', 400); delete c.factions[0].grants; }, (c) => spend(c.factions[0], 'b', 300));
    expect(c.factions[0].bank).toBe(-200);
    expect(c.factions[0].grants.map((g: Loose) => g.id)).toEqual(['b']);
    expect(notes[0]).toMatch(/owes 200/);
  });

  it("counts a change once when it's already on the server, collected or not", () => {
    const { c } = merge(base, (c) => spend(c.factions[0], 'a', 400), (c) => { spend(c.factions[0], 'a', 400); delete c.factions[0].grants; });
    expect([c.factions[0].bank, c.factions[0].grants]).toEqual([100, undefined]);
  });

  it('counts changes an older version made without a record', () => {
    expect(merge(base, (c) => (c.factions[0].bank = 600), (c) => (c.factions[0].bank = 450)).c.factions[0].bank).toBe(550);
  });
});

describe("the GM's part", () => {
  it('undoes a change to settings or factions, and leaves the rest', () => {
    const was = camp({ difficulty: 'hard', factions: [faction('red', { bank: 70 }), faction('blue')] });
    const gm = gmPart(JSON.stringify(was));
    const c = structuredClone(was);
    c.name = 'Mine';
    delete c.difficulty;
    c.autoRounds = false;
    c.round = 2;
    c.factions = [{ ...c.factions[1], name: 'Hacked', notoriety: 9, research: 3 }, faction('extra')];
    const out = JSON.parse(overlayGm(JSON.stringify(c), gm, JSON.stringify(was))) as Loose;
    expect([out.name, out.difficulty, out.autoRounds, out.round]).toEqual(['Nexus', 'hard', undefined, 2]);
    expect(out.factions).toEqual([{ ...faction('blue'), research: 3 }, faction('red', { bank: 70 })]);
  });

  it('leaves a campaign alone that already matches, or has no guard yet', () => {
    const j = JSON.stringify(camp());
    expect(overlayGm(j, gmPart(j))).toBe(j);
    expect(overlayGm(j, undefined)).toBe(j);
  });
});

describe('planCampaignWrite', () => {
  const local = (c: Loose): LocalDoc => ({ path: 'campaign/current', json: JSON.stringify(c), updatedAt: c.updatedAt, canWrite: true });
  const b = camp();
  const server = (c: Loose, more: Partial<CampaignDoc> = {}): CampaignDoc => ({ data: JSON.stringify(c), updatedAt: c.updatedAt, id: c.id, rev: 5, gm: gmPart(JSON.stringify(b)), ...more });

  it('creates, counts writes, and notices a deleted campaign', () => {
    expect(planCampaignWrite(undefined, local(b), null, true, 99).write).toMatchObject({ rev: 99, id: 'c' });
    expect(planCampaignWrite(server(b), local(camp({ round: 2 })), JSON.stringify(b), false, 99).write).toMatchObject({ rev: 6, gm: server(b).gm });
    expect(() => planCampaignWrite(undefined, local(b), JSON.stringify(b), true, 99)).toThrow(CampaignGone);
  });

  it("keeps a player's hands off the GM's settings, while the GM can change them", () => {
    const d = local(camp({ name: 'Mine' }));
    const p = planCampaignWrite(server(b), d, JSON.stringify(b), false, 99);
    expect([p.write, p.result.json]).toEqual([undefined, JSON.stringify(b)]);
    expect(p.result.notes[0]).toMatch(/Only the GM/);
    expect(JSON.parse(planCampaignWrite(server(b), d, JSON.stringify(b), true, 99).write!.gm!).name).toBe('Mine');
  });

  it("doesn't make a change twice when the answer to the first write got lost", () => {
    const f = (n: number) => camp({ factions: [faction('red', { research: n }), faction('blue')] });
    const first = local(f(5));
    const landed = planCampaignWrite(server(b), first, JSON.stringify(b), false, 99).write!;
    expect(planCampaignWrite(landed, first, JSON.stringify(b), false, 99).write).toBeUndefined();
    const again = planCampaignWrite(landed, local(f(8)), JSON.stringify(b), false, 99, new Map([[fingerprint(first.json), { json: first.json, base: JSON.stringify(b) }]])).write!;
    expect((JSON.parse(again.data) as Campaign).factions[0].research).toBe(8);
  });
});

describe('several devices at once', () => {
  /** A pretend server, with writes and snapshots that arrive late, get lost, or fail. */
  function world(seed: number, devices: number) {
    let r = seed;
    let clock = 0;
    const rand = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const start = camp({ factions: [faction('red', { bank: 1000, research: 0 })] });
    let doc: CampaignDoc = { data: JSON.stringify(start), updatedAt: start.updatedAt, id: 'c', rev: 1, gm: gmPart(JSON.stringify(start)) };
    const wait: (() => void)[] = [];
    const later = () => new Promise<void>((ok) => wait.push(ok));
    const notes: string[] = [];
    const all = Array.from({ length: devices }, () => {
      const sent = new Map<string, Sent>();
      const d = { json: doc.data, queue: [] as RemoteDoc[], engine: null as unknown as SyncEngine, sync: () => {} };
      d.engine = new SyncEngine({
        push: async () => {}, remove: async () => {}, canDelete: () => false, readOnly: () => {}, saveKnown: () => {},
        failed: (_, e) => { throw e; },
        merges: () => true,
        wrote: (_, n) => void notes.push(...n),
        pushMerged: async (l, base) => {
          await later();
          if (rand() < 0.2) throw Object.assign(new Error('offline'), { code: 'unavailable' });
          const p = planCampaignWrite(doc, l, base, false, 0, sent);
          if (p.write) { doc = p.write; show(); }
          await later();
          if (rand() < 0.2) { sent.set(fingerprint(l.json), { json: l.json, base }); throw Object.assign(new Error('lost'), { code: 'unavailable' }); }
          sent.clear();
          return p.result;
        },
        apply: async (_, json, from) => {
          if (rand() < 0.5) await later();
          d.json = from !== undefined && d.json !== from ? mergeCampaignJson(from, d.json, json!, false).json : json!;
          return d.json;
        },
      }, new Set(['campaign/current']), () => clock, { 'campaign/current': d.json });
      d.sync = () => d.engine.setLocal([{ path: 'campaign/current', json: d.json, updatedAt: (JSON.parse(d.json) as Loose).updatedAt, canWrite: true }]);
      return d;
    });
    const show = () => all.forEach((d) => d.queue.push({ path: 'campaign/current', json: doc.data, updatedAt: doc.updatedAt, rev: doc.rev, confirmed: true }));
    show();
    const tick = async () => {
      clock += 200;
      if (wait.length) wait.splice(Math.floor(rand() * wait.length), 1)[0]();
      const d = all[Math.floor(rand() * all.length)];
      d.sync();
      if (d.queue.length && rand() < 0.7) d.engine.setRemote('campaign', [d.queue.shift()!], false);
      if (rand() < 0.3) d.engine.resume();
      for (let i = 0; i < 12; i++) await Promise.resolve();
    };
    return { all, tick, rand, notes, server: () => JSON.parse(doc.data) as Loose };
  }

  it('loses nothing and counts nothing twice, whatever order things arrive in', async () => {
    for (let seed = 1; seed <= 300; seed++) {
      const w = world(seed, 3);
      let n = 0;
      let debt = 0;
      for (let i = 0; i < 60; i++) {
        if (w.rand() < 0.35) {
          const d = w.all[Math.floor(w.rand() * 3)];
          const c = JSON.parse(d.json) as Loose;
          const id = `e${++n}`;
          c.log.push({ id });
          c.factions[0].research += 1;
          c.factions[0].bank -= 10;
          recordBankMove(c.factions[0] as CampaignFaction, id, -10);
          debt += 10;
          c.updatedAt = `2026-02-01T${String(n).padStart(5, '0')}`;
          d.json = JSON.stringify(c);
        }
        await w.tick();
      }
      for (let i = 0; i < 400; i++) await w.tick();
      const c = w.server();
      expect([seed, c.log.length, c.factions[0].research, c.factions[0].bank]).toEqual([seed, n, n, 1000 - debt]);
      for (const d of w.all) expect(JSON.parse(d.json)).toEqual(c);
    }
  }, 60_000);
});
