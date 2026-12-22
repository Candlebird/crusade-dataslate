import { describe, expect, it } from 'vitest';
import { restoreCampaign } from '../model/restore';
import type { AppState, Campaign } from '../model/types';
import { CLAIM_STALE_MS, ENDING_STALE_MS, endingLeftOpen, hideAgain, inStep, needsStep, nextClaim, openToEnd, stepOrders } from './orderRound';
import type { OrderRound } from './orders';

const T0 = Date.parse('2026-03-02T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

/** The cloud's copy, changed one transaction at a time, and devices that each hold their own copy of the campaign. */
function cloud(round = 4, number = 7) {
  let now = T0;
  let cur: OrderRound | null = { campaignId: 'c', round: number, revealed: false, campaignRound: round, at: iso(T0 - 3 * 24 * 60 * MIN) };
  const step = (to: OrderRound | null) => {
    if (to) cur = to;
    return !!to;
  };
  const device = (r = round) => {
    const d = { campaign: { id: 'c', round: r, updatedAt: iso(T0) } as Campaign };
    const ask = (campaignRound: number) => ({ campaignId: 'c', campaignRound, wentBack: d.campaign.wentBack });
    return {
      get c() { return d.campaign; },
      open: () => step(nextClaim(cur, ask(d.campaign.round!), now)),
      claimEnd: () => step(nextClaim(cur, ask(d.campaign.round! + 1), now)),
      /** Claims the end, and only then ends it. */
      end() {
        if (!this.claimEnd()) return false;
        d.campaign = { ...d.campaign, round: d.campaign.round! + 1 };
        return true;
      },
      openToEnd: (key: string) => step(cur && openToEnd(cur, ask(d.campaign.round! + 1), now, key)),
      restore: (copy: Campaign) => restoreCampaign(d as unknown as AppState, copy, iso(now)),
      /** What the GM's device does by itself once its campaign is in the cloud. */
      follow: () => step(cur && stepOrders(cur, d.campaign, d.campaign.round!, now)),
      hears: (c: Campaign) => void (d.campaign = structuredClone(c)),
    };
  };
  return { device, get cur() { return cur!; }, wait: (ms: number) => void (now += ms), get now() { return now; }, hide: (key: string) => step(hideAgain(cur, key)) };
}

describe('ending a round', () => {
  it('lets only one of two devices end it', () => {
    const w = cloud();
    const [a, b] = [w.device(), w.device()];
    expect([a.end(), b.end()]).toEqual([true, false]);
    expect(w.cur).toMatchObject({ campaignRound: 5, round: 8, revealed: false });
  });

  it('lets a claim whose device went away be taken over, once', () => {
    const w = cloud();
    const [a, b, c] = [w.device(), w.device(), w.device()];
    expect(a.claimEnd()).toBe(true);
    w.wait(CLAIM_STALE_MS + MIN);
    expect([b.end(), c.end()]).toEqual([true, false]);
    expect(w.cur).toMatchObject({ campaignRound: 5, round: 8 });
  });
});

describe('going back', () => {
  it('lets the round end again at once after an undo, under its own number, and still only once', () => {
    const w = cloud();
    const [gm, other] = [w.device(), w.device()];
    const copy = structuredClone(gm.c);
    gm.end();
    other.hears(gm.c);
    w.wait(MIN);
    gm.restore(copy);
    expect(gm.end()).toBe(false); // not before the orders have followed
    expect(gm.follow()).toBe(true);
    expect(w.cur).toMatchObject({ campaignRound: 4, round: 7, revealed: false });

    // The other device still has the undone round: it neither opens the next orders again nor ends anything.
    expect(other.open()).toBe(false);
    expect(other.end()).toBe(false);
    other.hears(gm.c);
    expect([other.end(), gm.end()]).toEqual([true, false]);
    expect(w.cur).toMatchObject({ campaignRound: 5, round: 8, wentBack: gm.c.wentBack });
  });

  it('works for a copy from several rounds back, and for taking the going back back', () => {
    const w = cloud(2, 3);
    const gm = w.device();
    const old = structuredClone(gm.c);
    gm.end(); gm.end(); gm.end();
    const latest = structuredClone(gm.c);
    expect(w.cur).toMatchObject({ campaignRound: 5, round: 6 });
    gm.restore(old);
    gm.follow();
    expect(w.cur).toMatchObject({ campaignRound: 2, round: 3 });
    gm.restore(latest); // same moment on the clock: still counts as later
    expect(gm.follow()).toBe(true);
    expect(w.cur).toMatchObject({ campaignRound: 5, round: 6 });
    expect(gm.end()).toBe(true);
  });

  it('is done once, and not by a device that has not heard of it', () => {
    const w = cloud();
    const [gm, late] = [w.device(), w.device()];
    const copy = structuredClone(gm.c);
    gm.end();
    late.hears(gm.c);
    w.wait(MIN);
    gm.restore(copy);
    gm.follow();
    expect(gm.follow()).toBe(false);
    expect(late.follow()).toBe(false);
    expect(w.cur.campaignRound).toBe(4);
  });

  it('acts on no orders until campaign and orders match', () => {
    const w = cloud();
    const gm = w.device();
    const copy = structuredClone(gm.c);
    gm.end();
    expect(inStep(w.cur, gm.c, 5)).toBe(true);
    w.wait(MIN);
    gm.restore(copy);
    // The next round's orders are still open here: acting on them would make them on the older map.
    expect(inStep(w.cur, gm.c, 4)).toBe(false);
    gm.follow();
    expect(inStep(w.cur, gm.c, 4)).toBe(true);
  });

  it('keeps a reveal when the copy is from the same round', () => {
    const cur: OrderRound = { campaignId: 'c', round: 7, revealed: true, campaignRound: 4, at: iso(T0) };
    expect(stepOrders(cur, { id: 'c', wentBack: iso(T0) }, 4, T0)).toMatchObject({ round: 7, revealed: true });
    expect(needsStep(cur, { id: 'other', wentBack: iso(T0) }, T0)).toBe(false);
  });

  it('starts the week again only for an earlier round', () => {
    const d = { campaign: { id: 'c', round: 5, roundStarted: '2020-01-08' } } as unknown as AppState;
    restoreCampaign(d, { id: 'c', round: 5, roundStarted: '2020-01-08' } as Campaign, iso(T0));
    expect(d.campaign!.roundStarted).toBe('2020-01-08');
    restoreCampaign(d, { id: 'c', round: 4, roundStarted: '2020-01-01' } as Campaign, iso(T0));
    expect(d.campaign!.roundStarted! > '2020-01-08').toBe(true);
  });
});

describe('opening the orders up to end the round', () => {
  it('shows nothing when the round is already claimed', () => {
    const w = cloud();
    const [a, gm] = [w.device(), w.device()];
    a.end();
    expect(gm.openToEnd('x')).toBe(false);
    expect(w.cur.revealed).toBe(false);
  });

  it('hides them again when another device gets in between', () => {
    const w = cloud();
    const [a, gm] = [w.device(), w.device()];
    expect(gm.openToEnd('x')).toBe(true);
    expect(w.cur.revealed).toBe(true);
    expect(a.end()).toBe(true); // which opens fresh, hidden orders
    expect(gm.end()).toBe(false);
    expect(w.hide('x')).toBe(false);
    expect(w.cur).toMatchObject({ round: 8, revealed: false });
    expect(w.cur.ending).toBeUndefined();
  });

  it('hides them again when the end fails, or its device goes away, but never a real reveal', () => {
    const w = cloud();
    const gm = w.device();
    const key = `${iso(w.now)} a`;
    gm.openToEnd(key);
    expect(w.hide('someone else')).toBe(false);
    expect(endingLeftOpen(w.cur, w.now + MIN)).toBe(false);
    expect(endingLeftOpen(w.cur, w.now + ENDING_STALE_MS + 1)).toBe(true);
    expect(w.hide(key)).toBe(true);
    expect(w.cur).toMatchObject({ round: 7, revealed: false });
    const revealed: OrderRound = { ...w.cur, revealed: true };
    expect(openToEnd(revealed, { campaignId: 'c', campaignRound: 5 }, w.now, 'y')).toBe(revealed);
    expect(hideAgain(revealed, 'y')).toBeNull();
  });

  it('shows nobody the next orders when taking over a hanging claim', () => {
    const w = cloud();
    const [a, gm] = [w.device(), w.device()];
    a.claimEnd();
    w.wait(CLAIM_STALE_MS + MIN);
    expect(gm.openToEnd('x')).toBe(true);
    expect(w.cur.revealed).toBe(false);
  });
});
