import { keepSafetyCopy } from '../model/safetyCopies';
import { GmChecklist } from './RoundTodo';
import { nowIso, uid } from '../model/factory';
import { useStore } from '../model/store';
import type { Campaign, Force, Sector } from '../model/types';
import { placeGuardians, rerollGuardians } from '../rules/guardians';
import {
  ECHOES, GALACTIC_EVENTS, NEXUS_CRISIS, NEXUS_ROUNDS, STRATEGIC_ASSETS, activeCrisis, activeEvent, crisisUntil, currentRound, factionColor, factionName, lordById,
} from '../rules/nexus';
import { crisisForfeits, rollEvent, setEvent } from '../rules/events';
import { detachmentName } from '../rules/detachments';
import { href } from '../route';
import {
  assetName, assetsOf, echoWins, endRound, inGrace, leaders, nextThreat, placeEchoMarks, refundAsset, roundEndText, sectorCounts, spendAsset, spreadsAt,
  roundAge, threatOf, underdogBonus, autoRounds, roundEndsAt, type RoundEnd,
} from '../rules/rounds';
import { difficultyLevel, difficultyRange, rateSectors } from '../rules/difficulty';
import { DIFFICULTY_LEVELS, FIELD_CAP, RATING_BANDS } from '../rules/nexusData';
import { fieldCap } from '../rules/fieldCap';
import { Panel, Stepper, confirmAction, toast, umbraShards } from './ui';
import { localDate, timeLeft } from '../model/date';
import { useCloud } from '../cloud/CloudSync';
import { countingOrders, resolveMoves, revealOrders, roundStart, type PlayerOrders } from '../rules/orders';
import { ordersNumber, sameSide } from '../rules/orderRound';
import { applyLateOrders, closeRevealedOrders, pooledOrders } from '../rules/lateOrders';
import { syncBase } from '../model/syncBase';
import { useSealedOrders } from './sealedOrders';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
import { breaksLeft, echoMarks, holders } from '../rules/voidspawn';
import { Icon } from './Icon';
import { WarWord } from './WarWord';
import { runaways } from '../rules/runaway';
import { useSiegeSettle } from './training/useSiegeSettle';

/** End the current round on a copy of the campaign (the spread is random, so it's rolled once, here) and store the result. */
export function useEndRound() {
  const { update } = useStore();
  const { isGm, email } = useCloud();
  // Ends the round on the latest campaign in the store, so a change made since the page last drew isn't lost.
  // `before`: last things done to the round as it closes (the auto-ender makes the locked-in moves still waiting).
  // `only`: end it only if this is still the round being played (another device may have ended it since).
  return (before?: (c: Campaign, forces: Force[]) => void, only?: number): RoundEnd | undefined => {
    let out: { r: RoundEnd; c: Campaign } | undefined;
    update((d) => {
      if (!d.campaign || (only !== undefined && currentRound(d.campaign) !== only)) return;
      before?.(d.campaign, d.forces);
      // Kept for "Undo this round end": the copy is read off the state before the round ends (it is written later).
      // The signed-in GM's device keeps one whichever device ends the round (cloud/CloudSync.tsx), so not here too.
      if (!(isGm && email)) void keepSafetyCopy({ ...d, campaign: { ...d.campaign, updatedAt: nowIso() } });
      const r = endRound(d.campaign, Math.random, undefined, d.forces, d.books);
      d.campaign.updatedAt = nowIso();
      out = { r, c: d.campaign };
    });
    if (out) {
      const { c, r } = out;
      // With the turn report on the page it tells the round; the toast just says it ended and what the report leaves out.
      const shown = !!document.getElementById('turn-report');
      toast(shown
        ? `Round ${r.round} ended: ${ECHOES.name} threat ${r.threatBefore} → ${r.threat}.`
          + (r.difficulty ? ` Sectors rescaled to ${r.difficulty.min}–${r.difficulty.max} Supply.` : '')
          + (r.warlords?.lost ?? []).map((w) => ` ${factionName(c, w.factionId)} lost its Warlord, ${w.name}.`).join('')
          + ` Round ${currentRound(c)} begins: the turn report below has the rest.`
        : roundEndText(c, r));
      // The new turn report is what everyone reads next: bring it into view where it's on the page (the Map tab).
      setTimeout(() => {
        const el = document.getElementById('turn-report');
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }, 50);
    }
    return out?.r;
  };
}

/**
 * End the round once, whichever device does it: claim it in the cloud (so no other device ends it too), make the
 * locked-in moves still waiting (meetings nobody called pass by, fights nobody played are draws), end it, and the
 * claim has opened the next orders. Picks saved but not locked in are used too (rules/lateOrders.ts): the GM's device
 * opens everyone's up first, a player's reads them once the claim has made the round a past one. Any it couldn't read
 * are settled by their player's device next time it opens (NexusAuto). Signed out: just end it here. Signed in but not
 * connected: refused, as everyone's orders would be ignored. Resolves to false when another device got there first.
 */
export function useCloseRound(c: Campaign, sealed: ReturnType<typeof useSealedOrders>) {
  const end = useEndRound();
  const cloud = useCloud();
  const { fb, round, current, revealed, orders } = sealed;
  return async (): Promise<RoundEnd | undefined | false> => {
    const R = currentRound(c);
    if (!cloud.email || !sealed.online) {
      // Ended just here, everyone's orders would be ignored: only a device that isn't in the shared campaign may. That is
      // one signed out, or one that has never synced with it (an account not let in, or the cloud failing to load).
      const synced = syncBase()?.email;
      const alone = cloud.email
        ? cloud.status === 'not-member' && synced !== cloud.email
        : cloud.status === 'signed-out' || (cloud.status === 'error' && !synced);
      if (alone) return end(undefined, R);
      throw new Error(cloud.status === 'loading' ? 'still signing in, try again in a moment' : "you're not connected to the campaign, try again once it has connected");
    }
    if (!fb || round === undefined) throw new Error('the orders are still loading, try again in a moment');
    if (current && !sameSide(current, c.wentBack)) throw new Error('the orders are still following the campaign back, try again in a moment');
    const ask = { campaignId: c.id, campaignRound: R + 1, wentBack: c.wentBack };
    const ordersRound = current ? ordersNumber(current, R) : undefined;
    // Read the orders before the claim moves them on (a revealed round's are only readable until then). The GM's device
    // opens everyone's up for that, only once the cloud says this round can be ended, and hides them again if it isn't.
    let open = revealed;
    let ending: string | undefined;
    let claimed = false;
    let all: PlayerOrders[] = [];
    try {
      if (current && !open && cloud.isGm) {
        ending = `${nowIso()} ${uid()}`;
        const opened = await fb.openOrdersToEnd(ask, ending);
        if (!opened) return false;
        open = opened.revealed;
      }
      if (ordersRound !== undefined) all = await fb.fetchOrders(open);
      claimed = await fb.claimOrdersRound(ask);
    } finally {
      if (ending && !claimed) await fb.closeAgain(ending).catch((err) => console.error('Hiding the orders again failed:', err));
    }
    if (!claimed) return false;
    // The claim has made this a past round, so a player's device can now read the picks others never locked in (the GM's
    // read them above). The round is claimed: it ends even if this fails or hangs.
    let past: PlayerOrders[] = [];
    if (!cloud.isGm && !revealed && ordersRound !== undefined) {
      const slow = new Promise<PlayerOrders[]>((_, no) => setTimeout(() => no(new Error('it took too long')), 10_000));
      past = await Promise.race([fb.fetchPastOrders(ordersRound), slow]).catch((err) => { console.error("Reading the orders not locked in failed:", err); return []; });
    }
    const own = orders.filter((o) => !o.locked && o.email === cloud.email);
    return end((cc, forces) => {
      if (ordersRound === undefined) return;
      const counting = countingOrders(all, ordersRound, revealed);
      resolveMoves(cc, revealOrders(roundStart(cc, ordersRound), counting, ordersRound, forces).moves, forces, ordersRound, () => true, true);
      if (revealed) closeRevealedOrders(cc, all, ordersRound);
      else applyLateOrders(cc, pooledOrders(ordersRound, all, past, own), ordersRound, forces);
    }, R);
  };
}

/**
 * The campaign round: the Void Echoes' threat, who's ahead, and the GM's End round button. A player's panel (gm false)
 * has no GM controls, and only their own faction's (viewer) Strategic Assets.
 */
export default function RoundPanel({ c, gm = true, viewer }: { c: Campaign; gm?: boolean; viewer?: string }) {
  const close = useCloseRound(c, useSealedOrders(c));
  const { state, update } = useStore();
  const range = difficultyRange(c, state.forces);
  const round = currentRound(c);
  const threat = threatOf(c);
  const coming = nextThreat(c);
  const counts = sectorCounts(c);
  const ahead = new Set(leaders(c));
  const behind = underdogBonus(c);
  const far = new Set(runaways(c));
  const grace = inGrace(c);
  const { patrols } = echoWins(c, round);
  const unspent = c.factions.reduce((n, f) => n + assetsOf(c, f.id).left, 0);
  const event = activeEvent(c);
  const crisis = activeCrisis(c);
  const age = roundAge(c);
  const auto = autoRounds(c);
  const endsAt = auto ? roundEndsAt(c) : undefined;
  const overdue = !auto && age !== undefined && age >= NEXUS_ROUNDS.overdueDays;
  const spreads = Math.max(0, spreadsAt(coming) + (event?.spread ?? 0));
  // Where the Echoes are massing, and whether the line holds there so far.
  const marked = c.echoMarks?.round === round;
  const marks = echoMarks(c).flatMap((m) => {
    const s = c.sectors.find((x) => x.id === m.sectorId);
    if (!s || s.owner === ECHOES.id) return [];
    const by = m.brokenBy ? [m.brokenBy] : holders(c, s, state.forces);
    return [{ s, by, status: m.brokenBy ? 'broken' : by.length ? 'held' : 'open' }];
  });
  const open = marks.filter((m) => m.status === 'open').map((m) => m.s.name);
  const breakers = c.factions.filter((f) => breaksLeft(c, f.id) > 0);
  const markNow = () => {
    let text = '';
    update((d) => {
      if (!d.campaign) return;
      const placed = placeEchoMarks(d.campaign);
      text = placed.map((m) => d.campaign!.sectors.find((s) => s.id === m.sectorId)?.name).join(', ');
      d.campaign.updatedAt = nowIso();
    });
    toast(text ? `The ${ECHOES.name} are massing at ${text}.` : `The ${ECHOES.name} have nowhere to mass.`);
  };

  const endNow = () => {
    // One fact per line: confirm() can't format more, but a list reads at a glance.
    const facts = [
      'Sector income is fixed (players claim it on the War page).',
      marked
        ? `The ${ECHOES.name} take ${open.length ? open.join(', ') : 'nothing (the line held everywhere)'}; their threat goes to ${coming}.`
        : `The ${ECHOES.name}' threat goes to ${coming}; they spread ${spreads} sector${spreads === 1 ? '' : 's'}${grace ? ' (into unclaimed space only)' : ''}.`,
      ...(breakers.length ? [`${breakers.map((f) => f.name).join(', ')} still ha${breakers.length === 1 ? 's' : 've'} a mark to break: it goes to their own marked sector.`] : []),
      ...(crisis && crisis.result !== 'won' && round >= crisisUntil(crisis) ? [`The Nexus Crisis wasn't won: the ${ECHOES.name} take each faction's sector nearest ${lordById(crisis.lord)?.name ?? 'the Lord'}.`] : []),
      ...(unspent ? [`${unspent} unspent Strategic Asset${unspent === 1 ? ' is' : 's are'} lost.`] : []),
      'Claimed space hulks drift off, new points of interest appear and a Galactic Event is rolled.',
      `Sectors rescale to ${range.min}–${range.max} Supply; AI-held sectors roll new modifiers.`,
    ];
    if (!confirmAction(`End round ${round}${auto ? ' now, before the week is out' : ''}?\n\n${facts.map((f) => `• ${f}`).join('\n')}`)) return;
    close().then((r) => { if (r === false) toast('Another device has just ended this round.'); }, (err: unknown) => toast(`Couldn't end the round: ${err instanceof Error ? err.message : String(err)}`, 'error'));
  };
  const setAuto = (on: boolean) => update((d) => {
    if (!d.campaign) return;
    d.campaign.autoRounds = on;
    if (on && !d.campaign.roundStarted) d.campaign.roundStarted = localDate();
    d.campaign.updatedAt = nowIso();
  });
  return (
    <>
    {gm && <GmChecklist c={c} />}
    <Panel id="campaign.round" domId="war-round" fold={false} title={`Round ${round}`}
      extra={gm && (
        <span className="row" style={{ gap: 8 }}>
          <label className="row small" style={{ gap: 4 }} data-tip={`On: the round ends on its own at the weekly rollover (${WEEKDAYS[NEXUS_ROUNDS.endDay]} at midnight), on whichever player's device is open first. Off: you end rounds by hand`}>
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Ends weekly
          </label>
          <button className={auto ? '' : 'primary'} onClick={endNow} data-tip={auto ? 'End it now, without waiting for the week to turn over' : 'When everyone has played this round'}>End round…</button>
        </span>
      )}>
      {gm && overdue && (
        <p className="small" style={{ margin: '0 0 0.5rem' }}>
          <span className="tag warn"><Icon name="g:hazard-sign" /> Round overdue</span> It began {age} days ago. Rounds never wait on table games:
          battles not played yet carry on as sieges, or lapse.
        </p>
      )}
      <div className="row small" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        {age !== undefined && <span className="tag" data-tip={auto ? 'Players lock in their orders and fight their battles during the week' : `You end rounds by hand; after ${NEXUS_ROUNDS.overdueDays} days it's overdue`}>Round {round} began {age === 0 ? 'today' : age === 1 ? 'yesterday' : `${age} days ago`}</span>}
        {endsAt && <span className="tag" data-tip="It ends on its own then: income is fixed, the Echoes move, and the next orders open">
          <Icon name="g:sands-of-time" /> Ends {endsAt.toLocaleDateString(undefined, { weekday: 'long' })} (in {timeLeft(endsAt.getTime() - Date.now())})</span>}
        <span className="tag red" data-tip={`Up ${NEXUS_ROUNDS.threatPerRound} each round, down ${NEXUS_ROUNDS.threatPerWin} per attack won against them (${NEXUS_ROUNDS.threatPerVoidspawnWin} at a Voidspawn) and ${NEXUS_ROUNDS.threatPerPatrolWin} per patrol (a skirmish won against them)`}>
          <Icon name="g:biohazard" /> {ECHOES.name} threat {threat}/{NEXUS_ROUNDS.threatMax}
        </span>
        {marked
          ? <span className="muted">If the round ended now: threat {coming}{patrols ? ` (${patrols} patrol${patrols === 1 ? '' : 's'} won so far)` : ''}.</span>
          : <span className="muted">If the round ended now: threat {coming}, spreading {spreads} sector{spreads === 1 ? '' : 's'}{ahead.size ? ', most likely into the leader\'s space' : ''}{patrols ? ` (${patrols} patrol${patrols === 1 ? '' : 's'} won so far)` : ''}.</span>}
        {gm && !marked && (
          <button className="small" onClick={markNow} data-tip={`Show where the ${ECHOES.name} spread at round end, so players can hold the line`}><Icon name="g:hazard-sign" /> Mark their targets</button>
        )}
      </div>
      {marked && (
        <div className="row small" style={{ flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}
          data-tip={`Each falls at round end unless its faction's detachment (anyone's, if unclaimed) stands there, or a faction that won an attack against the ${ECHOES.name} this round breaks the mark`}>
          <span className="muted"><Icon name="g:hazard-sign" /> The {ECHOES.name} are massing:</span>
          {!marks.length && <span className="muted">nowhere this round.</span>}
          {marks.map(({ s, by, status }) => (
            <span key={s.id} className={`tag ${status === 'open' ? 'red' : 'green'}`}>
              {s.name}{s.owner ? ` (${factionName(c, s.owner)})` : ''}
              {status === 'held' ? ` · held by ${by.map((id) => factionName(c, id)).join(', ')}` : status === 'broken' ? ` · broken by ${factionName(c, by[0])}` : ' · falls'}
            </span>
          ))}
          {breakers.map((f) => (
            <span key={f.id} className="tag" data-tip={`Won an attack against the ${ECHOES.name}: break a mark from its sector panel on the map`}>
              {f.name} can break {breaksLeft(c, f.id)}
            </span>
          ))}
        </div>
      )}
      <div className="row small" style={{ flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
        <span className="tag" data-tip={`Bands of the Supply limit (${fieldCap(c)} a detachment this round): about ${RATING_BANDS.near}× near the homes, ${RATING_BANDS.far}× at the far reach, ${RATING_BANDS.setPiece}× for set pieces; × ${difficultyLevel(c).scale} for ${difficultyLevel(c).name} difficulty. Rescaled when the round ends`}>
          Supply limit {fieldCap(c)} · sectors {range.min}–{range.max} Supply
        </span>
        {gm && <span className="muted">Change these on the <b>Setup</b> tab.</span>}
      </div>
      {grace && (
        <p className="small" style={{ margin: '0.5rem 0 0' }}>
          <span className="tag">Opening rounds</span> Until round {NEXUS_ROUNDS.graceRounds + 1}: no home-sector challenges, and the {ECHOES.name} only spread into unclaimed sectors.
        </p>
      )}
      {c.factions.length > 0 && (
        <div className="row small" style={{ flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
          <span className="muted">Sectors held, not counting homes:</span>
          {c.factions.map((f) => (
            <span key={f.id} className="tag" style={{ borderColor: factionColor(c, f.id) }}>
              {f.name}: {counts[f.id] ?? 0} sector{counts[f.id] === 1 ? '' : 's'}
              {ahead.has(f.id) && (far.has(f.id)
                ? <span data-tip="Far ahead: Increase Supply and Forced Expansion cost more, the Echoes mark one more of its sectors and Marauders go for its worlds first."> · far ahead</span>
                : ' · leading')}
              {(f.notoriety ?? 0) > 0 && <span data-tip={`Notoriety ${f.notoriety}: the Echoes mark ${f.notoriety} more of its own sectors each round.`}> · notorious {f.notoriety}</span>}
              {(behind[f.id] ?? 0) > 0 && ` · catch-up +${umbraShards(behind[f.id])}, +${Math.round(behind[f.id] / NEXUS_ROUNDS.underdogUs) * NEXUS_ROUNDS.underdogSupply} Supply`}
            </span>
          ))}
        </div>
      )}
      <EventRow c={c} gm={gm} />
      {crisis && <CrisisRow c={c} />}
      {c.factions.length > 0 && (gm || viewer) && <AssetsRow c={c} only={gm ? undefined : viewer} />}
    </Panel>
    </>
  );
}

/**
 * The GM's rarely used campaign settings, folded away from the round: difficulty, rescaling sectors, opening zone
 * battles to everyone, and the guardians.
 */
export function CampaignSettingsPanel({ c }: { c: Campaign }) {
  const { state, update } = useStore();
  const range = difficultyRange(c, state.forces);
  const rated = c.sectors.some((s) => s.difficulty !== undefined);
  const change = (fn: (d: Campaign) => void) => update((s) => {
    if (!s.campaign) return;
    fn(s.campaign);
    s.campaign.updatedAt = nowIso();
  });
  const rescale = () => {
    if (rated && !confirmAction(`Rescale every sector to ${range.min}–${range.max} Supply? Sectors keep their modifiers; unrated ones roll theirs.`)) return;
    change((d) => void rateSectors(d, state.forces));
    toast(`Sectors rated ${range.min}–${range.max} Supply.`);
  };
  // A new difficulty level rescales the sectors straight away (if they're rated yet), so the map always matches it.
  const setDifficulty = (id: string) => {
    let text = '';
    change((d) => {
      d.difficulty = id;
      if (rated) {
        const r = rateSectors(d, state.forces);
        text = ` Sectors rescaled to ${r.min}–${r.max} Supply.`;
      }
    });
    toast(`Difficulty: ${DIFFICULTY_LEVELS.find((l) => l.id === id)?.name}.${text}`);
  };
  const guard = () => {
    let placed: Sector[] = [];
    change((d) => void (placed = placeGuardians(d, state.books, state.forces, Math.random, uid)));
    toast(placed.length
      ? `Guardians placed: ${placed.map((s) => s.name).join(', ')}.`
      : "No new guardians: every site has already rolled for one, or Void Echoes isn't imported.");
  };
  const reguard = () => {
    if (!confirmAction('Re-roll every guardian? Each AI-held site loses its guardian (and its relic) and rolls again.')) return;
    let placed: Sector[] = [];
    change((d) => void (placed = rerollGuardians(d, state.books, state.forces, Math.random, uid)));
    toast(placed.length ? `Guardians re-rolled: ${placed.map((s) => s.name).join(', ')}.` : 'Guardians re-rolled: none this time.');
  };
  return (
    <Panel id="campaign.settings" title="Difficulty and sectors">
      <div className="settings-list small">
        <div>
          <label className="row" style={{ gap: '0.35rem' }}>
            <b>Difficulty</b>
            <select value={difficultyLevel(c).id} onChange={(e) => setDifficulty(e.target.value)}>
              {DIFFICULTY_LEVELS.map((l) => <option key={l.id} value={l.id}>{l.name} (×{l.scale})</option>)}
            </select>
          </label>
          <p className="muted">Scales every sector rating; changing it rescales the sectors now.</p>
        </div>
        <FieldCapSetting c={c} change={change} />
        <div>
          <button onClick={rescale}>{rated ? 'Rescale sectors now' : 'Rate sectors'}</button>
          <p className="muted">Rates sectors {range.min}–{range.max} Supply in bands of the Supply limit. Each round end does this too.</p>
        </div>
        <div>
          <span className="row"><button onClick={guard}>Place guardians</button><button onClick={reguard}>Re-roll guardians</button></span>
          <p className="muted">Place rolls for a guardian at each AI-held planet, station, anomaly, void sector and Lost Archive that hasn't rolled yet (round end does this too). Re-roll removes every guardian and rolls each site again.</p>
        </div>
      </div>
    </Panel>
  );
}

/** This round's Galactic Event, which the GM can re-roll or pick by hand. */
function EventRow({ c, gm }: { c: Campaign; gm: boolean }) {
  const { update } = useStore();
  const event = activeEvent(c);
  const change = (fn: (d: Campaign) => void) => update((s) => {
    if (!s.campaign) return;
    fn(s.campaign);
    s.campaign.updatedAt = nowIso();
  });
  const storm = event?.sectorIds.map((id) => c.sectors.find((x) => x.id === id)?.name).filter(Boolean) ?? [];
  return (
    <div className="small" style={{ marginTop: '0.5rem' }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <span className="tag"><Icon name="g:diamonds" /> Galactic Event: {event ? event.name : 'none'}</span>
        {gm && <><button className="small" onClick={() => change((d) => rollEvent(d))} data-tip={`Roll a D${GALACTIC_EVENTS.length} on the Galactic Events table`}>{event ? 'Re-roll' : 'Roll a Galactic Event'}</button>
        <select value="" aria-label="Pick the Galactic Event" onChange={(e) => e.target.value && change((d) => setEvent(d, e.target.value))}>
          <option value="">Pick one…</option>
          {GALACTIC_EVENTS.map((x, i) => <option key={x.id} value={x.id}>{i + 1}. {x.name}</option>)}
        </select></>}
      </div>
      {event && (
        <p style={{ margin: '0.25rem 0 0' }}>
          {event.desc}{event.battle && <> <b>In every battle this round:</b> {event.battle}</>}
          {storm.length > 0 && <> Cut off: <b>{storm.join(', ')}</b>.</>}
        </p>
      )}
    </div>
  );
}

/** This round's Nexus Crisis: the Echo Lord, how it's going, and what happens if it isn't won. */
function CrisisRow({ c }: { c: Campaign }) {
  const { state } = useStore();
  const crisis = activeCrisis(c)!;
  const lord = lordById(crisis.lord);
  const at = c.sectors.find((x) => x.id === crisis.sectorId);
  const forfeits = crisisForfeits(c);
  const left = crisisUntil(crisis) - currentRound(c);
  return (
    <div className="small" style={{ marginTop: '0.5rem' }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <span className="tag red"><Icon name="g:crowned-skull" /> Nexus Crisis: {lord?.name ?? 'an Echo Lord'} at {at?.name ?? 'the Voidspawn'}</span>
        <span className={`tag${crisis.result === 'won' ? ' gold' : ''}`}>{crisis.result === 'won' ? 'Won'
          : left > 0 ? `Not beaten yet · ${left + 1} rounds left, this one too` : 'Last round to beat it'}</span>
        {!crisis.battleId && <a className="btn small" href={href.crisis()}>Start the Crisis battle</a>}
      </div>
      <p style={{ margin: '0.25rem 0 0' }}>
        {lord?.desc} All factions fight it together against the AI, by the end of round {crisisUntil(crisis)}; a lost battle can be fought again.
        Win: the threat drops {NEXUS_CRISIS.threatDrop}, each side claims +{umbraShards(NEXUS_CRISIS.winUs)} and the side whose units earned the most XP takes a {NEXUS_CRISIS.mvpTier} relic
        {crisis.mvp ? ` (MVP: ${state.forces.find((f) => f.id === crisis.mvp)?.name ?? 'a force not on this device'})` : ''}.
        {crisis.result !== 'won' && <> Still standing after round {crisisUntil(crisis)}: the threat goes to {NEXUS_ROUNDS.threatMax} and the {ECHOES.name} take {forfeits.length
          ? forfeits.map((x) => `${x.name} (${factionName(c, x.owner)})`).join(', ')
          : "each faction's sector nearest the Lord"}.</>}
      </p>
    </div>
  );
}

/** Each faction's Strategic Assets this round (one per skirmish or Weekly Siege won), and spending them on the Battle.
 *  Only one faction's, with only. Finished siege weeks are settled first. */
function AssetsRow({ c, only }: { c: Campaign; only?: string }) {
  const { state: { forces }, update } = useStore();
  useSiegeSettle(c);
  const change = (fn: (d: Campaign) => void) => update((s) => {
    if (!s.campaign) return;
    fn(s.campaign);
    s.campaign.updatedAt = nowIso();
  });
  // Only the factions with an asset this round (earned or spent): a row of "0 of 0" says nothing.
  const shown = c.factions.filter((f) => (!only || f.id === only) && (assetsOf(c, f.id).earned > 0 || assetsOf(c, f.id).spent.length > 0));
  return (
    <div className="small" style={{ marginTop: '0.5rem' }}>
      <span className="muted" data-tip={`One per skirmish won this round, and one per Weekly Siege won (Training), up to ${NEXUS_ROUNDS.assetsMax} in all. Spend them on your attacks; unspent ones are lost at round end.`}>
        Strategic Assets (1 per skirmish or Weekly Siege won, up to {NEXUS_ROUNDS.assetsMax}; lost if unspent at round end){shown.length ? ':' : `: ${only ? 'none' : 'nobody has one'} this round.`}
      </span>
      {shown.length > 0 && <span className="muted"> Spend them on a <WarWord say="Battle">Battle</WarWord>, or on a Forced March.</span>}
      {shown.map((f) => {
        const a = assetsOf(c, f.id);
        return (
          <div key={f.id} className="row" style={{ flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.25rem' }}>
            <span className="tag" style={{ borderColor: factionColor(c, f.id) }}>{f.name}: {a.left} of {a.earned} left</span>
            {a.spent.map((u) => (
              <span key={u.id} className="tag" data-tip={STRATEGIC_ASSETS.find((x) => x.key === u.asset)?.desc}>
                {assetName(u.asset)}{u.forceId && `: ${forces.find((d) => d.id === u.forceId)?.name ?? 'a detachment'}`}
                <button className="ghost icon" aria-label={`Take back ${assetName(u.asset)}`} data-tip="Take back a mistaken spend"
                  onClick={() => change((d) => refundAsset(d, u.id))}><Icon name="l:x" /></button>
              </span>
            ))}
            {a.left > 0 && (
              <select value="" aria-label={`Spend a Strategic Asset for ${f.name}`}
                onChange={(e) => {
                  const [key, forceId] = e.target.value.split(':');
                  if (key) change((d) => void spendAsset(d, f.id, key, uid(), localDate(), forceId));
                }}>
                <option value="">Spend one…</option>
                {STRATEGIC_ASSETS.map((x) => x.key === 'forcedMarch' ? (
                  <optgroup key={x.key} label={`${x.name}: ${x.desc}`}>
                    {forces.filter((d) => d.nexus?.factionId === f.id).map((d) => (
                      <option key={d.id} value={`${x.key}:${d.id}`} title={x.desc}>{x.name}: {detachmentName(c, forces, d)}</option>
                    ))}
                  </optgroup>
                ) : <option key={x.key} value={x.key} title={x.desc}>{x.name}: {x.desc}</option>)}
              </select>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The GM's override of the field cap: where it starts, how much it grows a round and where it stops. */
function FieldCapSetting({ c, change }: { c: Campaign; change: (fn: (d: Campaign) => void) => void }) {
  const cap = c.fieldCap ?? FIELD_CAP;
  const set = (key: 'base' | 'perRound' | 'max', v: number) => change((d) => {
    const next = { base: cap.base, perRound: cap.perRound, max: cap.max, [key]: v };
    if (next.base === FIELD_CAP.base && next.perRound === FIELD_CAP.perRound && next.max === FIELD_CAP.max) delete d.fieldCap;
    else d.fieldCap = next;
  });
  return (
    <div>
      <div className="row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
        <b>Supply limit</b>
        <label className="row" style={{ gap: '0.25rem' }}>start <Stepper value={cap.base} step={100} min={500} onChange={(v) => set('base', v)} /></label>
        <label className="row" style={{ gap: '0.25rem' }}>+ a round <Stepper value={cap.perRound} step={25} min={0} onChange={(v) => set('perRound', v)} /></label>
        <label className="row" style={{ gap: '0.25rem' }}>max <Stepper value={cap.max} step={250} min={500} onChange={(v) => set('max', v)} /></label>
        {c.fieldCap && <button className="ghost small" onClick={() => change((d) => void delete d.fieldCap)}>Default</button>}
      </div>
      <p className="muted">
        The most Supply one detachment holds: {fieldCap(c)} this round. Supply past it goes to the faction bank. Ratings follow it at the next round end
        (or Rescale now).
      </p>
    </div>
  );
}
