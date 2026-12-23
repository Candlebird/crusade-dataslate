import { uid } from '../model/factory';
import type { AssetUse, Campaign, CatalogBook, EchoMark, Force, ForceNexus, HeroOffer, Marauder, RoundSnapshot, Sector, TurnReport } from '../model/types';
import { CATEGORIES } from './data';
import { refreshSectors, type Rand } from './hexmap';
import {
  ECHOES, MANIPULATION_PREFIX, NEXUS_CRISIS, NEXUS_ROUNDS, PRODUCTION, STRATEGIC_ASSETS, activeCrisis, activeEvent, crisisUntil, currentRound, emptyNexusPick, eventById, nexusEntry, stormed,
  WARLORDS, factionName, incomeItems, lordById, type NexusItem, type NexusPick,
} from './nexus';
import { endSieges } from './sieges';
import { crisisRound, placeCrisis, rollEvent, settleCrisis, type CrisisEnd } from './events';
import { pickSpread, resolveMarks, type MarkEnd } from './voidspawn';
import { cycled } from './cycle';
import { factionClaimedRound } from './detachments';
import { rateSectors, rateGuardians } from './difficulty';
import { regrowCuts } from './fieldCap';
import { explore } from './fog';
import { regroup } from './movement';
import { moveMarauders, type Raid, type Toll } from './marauders';
import { placeGuardians } from './guardians';
import { rollOffers } from './heroes';
import { accrueProduction, buildingsHeld, finishConstruction, warded } from './production';
import { accrueResearch } from './tech';
import { buildReport } from './report';
import { hasPerk, syncWarlords } from './warlords';
import { localDate } from '../model/date';
import { siegeAssets } from './siegeAssets';
import { runaways } from './runaway';

// Nexus Wars rounds. During a round players fight as many skirmishes as they like (no sector changes hands; a win earns
// a Strategic Asset, and one against the Echoes is a patrol). The round closes with the Battle: the sealed-order attacks.
// The GM then ends the round:
//  - every faction's holdings are noted, and each force claims that round's sector income whenever its player is ready,
//  - the Void Echoes take the sectors marked when the round began, unless the line was held (voidspawn.ts), and their
//    threat moves (up each round, down for every win against them),
//  - unspent Strategic Assets are lost,
//  - claimed space hulks and Lost Archives fade and new points of interest turn up (refreshSectors, hexmap.ts),
//  - every sector's difficulty is rescaled to the factions' current Supply, and AI garrisons roll new modifiers,
//  - the round's Nexus Crisis is settled, a Galactic Event is rolled for the next round, and a new Crisis rises if it's
//    time (events.ts),
//  - planets bank their Materials (production.ts), factions earn Research (tech.ts), every faction's map is explored (fog.ts), wandering heroes come and
//    go (heroes.ts) and AI-held sites get guardians (guardians.ts), given the forces and army books,
//  - the Echoes mark the next round's targets, as many as their new threat says (placeEchoMarks),
//  - and the round's turn report is written (report.ts).
// Values live in NEXUS_ROUNDS (nexusData.ts).

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export const threatOf = (c: Campaign) => c.threat ?? NEXUS_ROUNDS.threatStart;
export const spreadsAt = (threat: number) => NEXUS_ROUNDS.spreadsByThreat[clamp(threat, 0, NEXUS_ROUNDS.spreadsByThreat.length - 1)];
/** The first rounds: no home-sector challenges, and the Echoes only spread into unclaimed space. */
export const inGrace = (c: Campaign) => currentRound(c) <= NEXUS_ROUNDS.graceRounds;

/** Sectors each faction holds, not counting its home. */
export function sectorCounts(c: Campaign): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of c.factions) out[f.id] = c.sectors.filter((s) => s.owner === f.id && s.type !== 'home').length;
  return out;
}

/** The faction(s) holding the most sectors, when anyone is ahead at all. */
export function leaders(c: Campaign): string[] {
  const counts = sectorCounts(c);
  const values = Object.values(counts);
  if (!values.length) return [];
  const top = Math.max(...values);
  if (top === Math.min(...values)) return [];
  return Object.keys(counts).filter((id) => counts[id] === top);
}

/** Catch-up Umbra Shards per faction: so many per sectors behind the leader. */
export function underdogBonus(c: Campaign): Record<string, number> {
  const counts = sectorCounts(c);
  const top = Math.max(0, ...Object.values(counts));
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(counts)) out[id] = NEXUS_ROUNDS.underdogUs * Math.min(NEXUS_ROUNDS.underdogMax, Math.floor((top - n) / NEXUS_ROUNDS.underdogStep));
  return out;
}

/** Wins against the Void Echoes in a round: sector games, at the Voidspawn, and skirmishes (patrols), counted apart. */
export function echoWins(c: Campaign, round: number) {
  let wins = 0;
  let voidspawn = 0;
  let patrols = 0;
  for (const e of c.log) {
    if (e.spread || e.crisis || (e.round ?? 1) !== round || !e.winner || e.winner === ECHOES.id) continue;
    if (e.attacker !== ECHOES.id && e.defender !== ECHOES.id) continue;
    if (e.skirmish) patrols++;
    else if (c.sectors.find((s) => s.id === e.sectorId)?.type === 'voidspawn') voidspawn++;
    else wins++;
  }
  return { wins, voidspawn, patrols };
}

/** Where the threat is heading if the round ended now. */
export function nextThreat(c: Campaign) {
  const { wins, voidspawn, patrols } = echoWins(c, currentRound(c));
  const R = NEXUS_ROUNDS;
  const event = activeEvent(c)?.threat ?? 0;
  // Hunting Season: every win against the Echoes counts for more.
  const hunt = activeEvent(c)?.perWin ?? 0;
  // However many Umbral Spires stand, the threat drops by one Spire's worth.
  const spires = c.factions.some((f) => buildingsHeld(c, f.id, 'spire') > 0) ? PRODUCTION.spire.threat : 0;
  const threat = clamp(threatOf(c) + R.threatPerRound + event - wins * R.threatPerWin - voidspawn * R.threatPerVoidspawnWin - patrols * R.threatPerPatrolWin - (wins + voidspawn + patrols) * hunt - spires, 0, R.threatMax);
  // The Crisis: a win pushes the Echoes back further; left standing to its last round, they rage at full threat.
  const crisis = activeCrisis(c);
  if (!crisis) return threat;
  if (crisis.result === 'won') return clamp(threat - NEXUS_CRISIS.threatDrop, 0, R.threatMax);
  return currentRound(c) >= crisisUntil(crisis) ? R.threatMax : threat;
}

// ---- skirmishes and Strategic Assets ----

/** Skirmishes a faction has won this round. */
export const skirmishWins = (c: Campaign, factionId: string) =>
  c.log.filter((e) => e.skirmish && e.winner === factionId && (e.round ?? 1) === currentRound(c)).length;

/** Strategic Assets a faction has this round: earned (one per skirmish win or Weekly Siege won, capped), spent, and left. */
export function assetsOf(c: Campaign, factionId: string) {
  // A Strategium gives one more, won skirmish or not, and so does a Warmaster Warlord's Strategist.
  const won = skirmishWins(c, factionId) + siegeAssets(c, factionId);
  const earned = Math.min(NEXUS_ROUNDS.assetsMax, won) + Math.min(1, buildingsHeld(c, factionId, 'strategium'))
    + (hasPerk(c, factionId, 'strategist') ? WARLORDS.assets : 0);
  const spent = (c.assetsSpent ?? []).filter((a) => a.factionId === factionId && a.round === currentRound(c));
  return { earned, spent, left: Math.max(0, earned - spent.length) };
}

export const assetName = (key: string) => STRATEGIC_ASSETS.find((a) => a.key === key)?.name ?? key;

/** Spend one of a faction's Strategic Assets this round. False when it has none left. */
export function spendAsset(c: Campaign, factionId: string, asset: string, id: string, date: string, forceId?: string): boolean {
  if (assetsOf(c, factionId).left < 1) return false;
  const use: AssetUse = { id, round: currentRound(c), factionId, asset, date, ...(forceId ? { forceId } : {}) };
  c.assetsSpent = [...(c.assetsSpent ?? []), use];
  return true;
}

/** Take back a spent Asset (it was spent by mistake). */
export function refundAsset(c: Campaign, id: string) {
  c.assetsSpent = (c.assetsSpent ?? []).filter((a) => a.id !== id);
}

/**
 * Mark where the Echoes will spread when the current round ends: as many sectors as the threat (and the Galactic Event)
 * says, picked from their frontier. They go for whoever is ahead and are drawn to an Umbral Spire; an Echo Ward keeps
 * them out, and while the campaign is young they only mark unclaimed space. After that, a faction far ahead (runaways)
 * gets NEXUS_ROUNDS.runaway.echoMarks more marks on its own sectors.
 */
export function placeEchoMarks(c: Campaign, rand: Rand = Math.random, threat = threatOf(c)): EchoMark[] {
  const ahead = new Set(leaders(c));
  const weight = (s: Sector) =>
    (s.owner && ahead.has(s.owner) ? NEXUS_ROUNDS.leaderWeight : 1) * (s.owner && buildingsHeld(c, s.owner, 'spire') ? PRODUCTION.spire.weight : 1);
  const marks: EchoMark[] = [];
  const only = (s: Sector) => (!inGrace(c) || !s.owner) && !warded(c, s) && !stormed(c, s.id) && !marks.some((m) => m.sectorId === s.id);
  for (let i = 0; i < Math.max(0, spreadsAt(threat) + (activeEvent(c)?.spread ?? 0)); i++) {
    const target = pickSpread(c, rand, weight, only);
    if (!target) break;
    marks.push({ sectorId: target.id });
  }
  // A faction far ahead draws more of them: so many more marks, on its own sectors only.
  if (!inGrace(c)) {
    for (const id of runaways(c)) {
      for (let i = 0; i < NEXUS_ROUNDS.runaway.echoMarks; i++) {
        const target = pickSpread(c, rand, weight, (s) => s.owner === id && only(s));
        if (target) marks.push({ sectorId: target.id });
      }
    }
    // Notoriety (a handicap the GM sets): so many more marks, on the faction's own sectors only.
    for (const f of c.factions) {
      for (let i = 0; i < Math.min(f.notoriety ?? 0, NEXUS_ROUNDS.notorietyMax); i++) {
        const target = pickSpread(c, rand, weight, (s) => s.owner === f.id && only(s));
        if (target) marks.push({ sectorId: target.id });
      }
    }
  }
  c.echoMarks = { round: currentRound(c), marks };
  return marks;
}

export interface RoundEnd {
  round: number;
  threatBefore: number;
  threat: number;
  wins: number;
  voidspawnWins: number;
  patrols: number;
  /** The sectors the Echoes took. */
  spread: Sector[];
  /** How each of the round's marks ended. */
  marks: MarkEnd[];
  /** The sectors marked for the next round. */
  marked: Sector[];
  /** The new range of sector ratings, when the forces were given to rescale them. */
  difficulty?: { min: number; max: number };
  /** Claimed space hulks and Lost Archives that faded, as they were. */
  cleared: Sector[];
  /** New points of interest. */
  fresh: Sector[];
  /** The Galactic Event of the round that ended. */
  event?: string;
  /** The round's Nexus Crisis, settled. */
  crisis?: CrisisEnd;
  /** The Galactic Event rolled for the next round. */
  nextEvent?: string;
  /** A Nexus Crisis rose for the next round: the Lord and where. */
  newCrisis?: { lord: string; sectorName: string };
  /** Materials banked by each sector. */
  production: { sector: Sector; gained: number }[];
  /** Research each faction earned. */
  research: { factionId: string; gained: number }[];
  built: { sector: Sector; building: string }[];
  /** Hero offers that turned up and that left (needs the forces and books). */
  offers?: { fresh: HeroOffer[]; gone: HeroOffer[] };
  /** Sectors that got a new guardian (needs the forces and books). */
  guardians: Sector[];
  /** What the Marauders did: raids (and raids thrown back), and bands that turned up. */
  marauders: { raids: Raid[]; spawned: Marauder[]; tolls?: Toll[] };
  /** Warlords lost and levelled (when the forces were given). */
  warlords?: ReturnType<typeof syncWarlords>;
  report: TurnReport;
}

/**
 * End the current round: note holdings for income, move the threat, spread the Echoes, start the next round. With the
 * campaign's forces, sector difficulty is rescaled to their Supply too.
 */
export function endRound(
  c: Campaign, rand: Rand = Math.random, date = localDate(), forces?: Force[], books?: CatalogBook[],
): RoundEnd {
  const round = currentRound(c);
  // Warlords' levels are brought up to date, and fallen ones lost, before their perks count.
  const warlords = forces ? syncWarlords(c, forces) : undefined;
  const holdings: RoundSnapshot['holdings'] = {};
  for (const f of c.factions) holdings[f.id] = c.sectors.filter((s) => s.owner === f.id).map((s) => s.id);
  const snapshot: RoundSnapshot = { round, date, holdings, underdog: underdogBonus(c) };
  const event = activeEvent(c);
  if (event) snapshot.event = event.id;

  // Income is noted from what was held; production is banked the same way.
  const production = accrueProduction(c);
  const research = accrueResearch(c);
  // Buildings going up are finished; they work from the next round (so a new Barracks didn't bank this round's 500).
  const built = finishConstruction(c);

  const threatBefore = threatOf(c);
  const { wins, voidspawn, patrols } = echoWins(c, round);
  const threat = nextThreat(c);
  // The Crisis, unless it was won, takes a sector from everyone.
  const crisis = settleCrisis(c, date);
  // Sieges fought (or won) end; ones past their last round lapse.
  const lapsed = endSieges(c, forces);

  // The Echoes take the round's marked sectors, unless the line was held. A campaign from before marks rolls them now.
  const marked = c.echoMarks?.round === round ? c.echoMarks.marks : placeEchoMarks(c, rand, threat);
  const marks = resolveMarks(c, marked, date, forces);
  const spread = marks.filter((m) => m.result === 'fell').map((m) => m.sector);
  delete c.echoMarks;

  c.rounds = [...(c.rounds ?? []), snapshot].slice(-NEXUS_ROUNDS.keepRounds);
  c.threat = threat;
  c.round = round + 1;
  c.roundStarted = date;
  // Strategic Assets don't carry over.
  delete c.assetsSpent;
  // The map moves on: claimed hulks and archives fade and new points of interest turn up. The round's income still counts the hulks.
  const { cleared, fresh } = refreshSectors(c, rand, event?.hulks ?? 0);
  const held = new Set(Object.values(holdings).flat());
  const was = cleared.filter((s) => held.has(s.id));
  if (was.length) snapshot.was = was;
  // Raided garrisons nobody attacked this round grow back a little, then everything is rated on the new round's cap.
  regrowCuts(c, round);
  const difficulty = forces ? rateSectors(c, forces, rand, { reroll: true }) : undefined;
  // What the next round brings.
  rollEvent(c, rand);
  let newCrisis: RoundEnd['newCrisis'];
  if (crisisRound(c.round) && placeCrisis(c, rand))
    newCrisis = { lord: lordById(c.crisis!.lord)?.name ?? '', sectorName: c.sectors.find((s) => s.id === c.crisis!.sectorId)?.name ?? '' };
  // …and where the Echoes mass for it.
  const next = placeEchoMarks(c, rand, threat).map((m) => c.sectors.find((s) => s.id === m.sectorId)!);
  // Detachments in sectors that drifted off or changed hands fall back.
  regroup(c);
  explore(c);
  const marauders = moveMarauders(c, threat, rand, uid, forces);
  const offers = forces && books ? rollOffers(c, books, forces, rand, uid) : undefined;
  const guardians = forces && books ? placeGuardians(c, books, forces, rand, uid) : [];
  if (difficulty) rateGuardians(c);
  const end: Omit<RoundEnd, 'report'> = {
    round, threatBefore, threat, wins, voidspawnWins: voidspawn, patrols, spread, marks, marked: next, difficulty, cleared, fresh,
    event: event?.id, crisis, nextEvent: c.event?.id, newCrisis, production, research, built, offers, guardians, marauders, warlords,
  };
  const report = buildReport(c, end, { production, research, built, offers, guardians }, date, rand);
  for (const x of lapsed) {
    const f = forces?.find((y) => y.id === x.forceId);
    report.lines.push({ icon: '⛺', text: `${f?.name ?? factionName(c, x.factionId)}'s siege of ${c.sectors.find((y) => y.id === x.sectorId)?.name ?? 'a sector'} lapsed unfought.` });
  }
  return { ...end, report };
}

/** One line for the log / a toast. */
export function roundEndText(c: Campaign, r: RoundEnd) {
  const gone = (type: string, what: string, did: string) => {
    const g = r.cleared.filter((s) => s.type === type);
    return g.length ? ` ${what}${g.length === 1 ? '' : 's'} ${did}: ${g.map((s) => s.name).join(', ')}.` : '';
  };
  const where = r.spread.length ? `spread to ${r.spread.map((s) => s.name).join(', ')}` : 'did not spread';
  const names = (ms: MarkEnd[]) => ms.map((m) => m.sector.name).join(', ');
  const stood = (r.marks ?? []).filter((m) => m.result === 'held' || m.result === 'broken');
  const faded = (r.marks ?? []).filter((m) => m.result === 'cutOff' || m.result === 'warded');
  const lines = `${stood.length ? ` The line held at ${names(stood)}.` : ''}${faded.length ? ` Their push on ${names(faded)} came to nothing.` : ''}`;
  const massing = r.marked?.length ? ` The ${ECHOES.name} are massing at ${r.marked.map((s) => s.name).join(', ')}.` : '';
  const crisis = !r.crisis ? ''
    : r.crisis.result === 'won' ? ` The Nexus Crisis was won: ${r.crisis.lord} is beaten.`
    : ` The Nexus Crisis was lost: ${r.crisis.lord} took ${r.crisis.lost.map((s) => s.name).join(', ') || 'nothing'}.`;
  const next = `${r.nextEvent ? ` Galactic event: ${eventById(r.nextEvent)?.name}.` : ''}${r.newCrisis ? ` Nexus Crisis! ${r.newCrisis.lord} rises at ${r.newCrisis.sectorName}.` : ''}`;
  const sector = (id: string) => c.sectors.find((s) => s.id === id)?.name ?? 'the map edge';
  const raids = r.marauders.raids.map((x) => x.barred
    ? ` ${x.band} were barred at ${x.barred.sector} on their way to ${x.sector}.`
    : x.repelled
    ? ` ${x.band} were thrown back from ${x.sector}${x.garrison === 'held' ? ' by its garrison' : ''}.`
    : ` ${x.band} raided ${x.sector} (−${x.stolen} Materials${x.garrison ? ', halved by its garrison' : ''}).`).join('');
  const tolls = (r.marauders.tolls ?? []).map((t) => ` ${t.band} took ${t.paid} Materials off ${factionName(c, t.factionId)} for barring their road.`).join('');
  const bands = r.marauders.spawned.map((m) => ` Marauders! ${m.name} (${m.strength} Supply) turned up at ${sector(m.sectorId)}.`).join('');
  const lords = (r.warlords?.lost ?? []).map((w) => ` ${factionName(c, w.factionId)} lost its Warlord, ${w.name}.`).join('');
  return `Round ${r.round} ended.${crisis} ${ECHOES.name} threat ${r.threatBefore} → ${r.threat}; they ${where}.${lines}${gone('void', 'Space hulk', 'drifted off')}${gone('archive', 'Lost Archive', 'faded')}${r.fresh.length ? ` New point${r.fresh.length === 1 ? '' : 's'} of interest: ${r.fresh.map((s) => s.name).join(', ')}.` : ''}${r.difficulty ? ` Sectors rescaled to ${r.difficulty.min}–${r.difficulty.max} Supply.` : ''}${raids}${tolls}${bands}${lords} Round ${currentRound(c)} begins.${next}${massing}`;
}

/**
 * Ended rounds this force's faction hasn't claimed income for. Income is the faction's, so a claim by any of its
 * detachments (in `forces`) counts. A faction new to the campaign starts from the latest round.
 */
export function claimableRounds(c: Campaign, n: ForceNexus, forces: Force[] = []): RoundSnapshot[] {
  const rounds = c.rounds ?? [];
  if (!rounds.length || !c.factions.some((f) => f.id === n.factionId)) return [];
  const claimed = [n.claimedRound, factionClaimedRound(forces.map((f) => cycled(c, f)), n.factionId)].filter((r): r is number => r !== undefined);
  const from = claimed.length ? Math.max(...claimed) : rounds[rounds.length - 1].round - 1;
  return rounds.filter((r) => r.round > from);
}

/** Everything a faction's holdings paid in an ended round. Keys are prefixed with the round. */
export function roundIncomeItems(c: Campaign, factionId: string, snap: RoundSnapshot): NexusItem[] {
  const items: NexusItem[] = [];
  for (const id of snap.holdings[factionId] ?? []) {
    const s = snap.was?.find((x) => x.id === id) ?? c.sectors.find((x) => x.id === id);
    if (s) items.push(...incomeItems(s, `r${snap.round}:`));
  }
  const behind = snap.underdog[factionId] ?? 0;
  if (behind > 0) {
    items.push({ key: `r${snap.round}:underdog`, kind: 'us', source: 'Catch-up bonus', us: behind });
    const supply = Math.round(behind / NEXUS_ROUNDS.underdogUs) * NEXUS_ROUNDS.underdogSupply;
    if (supply) items.push({ key: `r${snap.round}:underdogSupply`, kind: 'supply', source: 'Catch-up bonus', supply });
  }
  const event = eventById(snap.event);
  if (event?.income?.us) items.push({ key: `r${snap.round}:eventUs`, kind: 'us', source: event.name, us: event.income.us });
  if (event?.income?.supply) items.push({ key: `r${snap.round}:eventSupply`, kind: 'supply', source: event.name, supply: event.income.supply });
  return items.map((i) => ({ ...i, source: `Round ${snap.round} — ${i.source.replace(/^Conquest — /, '')}` }));
}

export interface RoundIncomeOutcome {
  us: number;
  supply: number;
  /** Materials from Anomaly rolls: the caller banks them nearest the force (depositNearest). */
  materials: number;
  lines: string[];
  warnings: string[];
}

/** Pay a force its round income. Last claim's temporary table unlocks end here. */
export function resolveRoundIncome(
  force: Force, c: Campaign, rounds: RoundSnapshot[], items: NexusItem[], picks: Record<string, NexusPick>, date: string, newId: () => string,
): RoundIncomeOutcome {
  const out: RoundIncomeOutcome = { us: 0, supply: 0, materials: 0, lines: [], warnings: [] };
  const n = force.nexus;
  if (!n || !rounds.length) return out;
  n.tempTables = [];
  const ledger = (label: string, supply: number, us?: number) => force.ledger.push({ id: newId(), date, label, rp: 0, supply, ...(us ? { us } : {}) });
  const addUs = (label: string, k: number) => {
    out.us += k;
    ledger(label, 0, k);
  };
  const addSupply = (label: string, k: number) => {
    out.supply += k;
    ledger(label, k);
  };
  for (const item of items) {
    const pick = picks[item.key] ?? emptyNexusPick();
    const src = item.source;
    switch (item.kind) {
      case 'us': addUs(src, item.us ?? 0); break;
      case 'supply': addSupply(src, item.supply ?? 0); break;
      case 'shardRoll':
        if (!pick.roll) out.warnings.push(`${src}: not rolled yet.`);
        else if (pick.roll >= NEXUS_ROUNDS.shardMineRoll) addUs(`${src} (rolled ${pick.roll})`, NEXUS_ROUNDS.shardMineUs);
        else out.lines.push(`${src}: rolled ${pick.roll} — no shard.`);
        break;
      case 'research':
        if (!CATEGORIES.includes(pick.choice as never)) out.warnings.push(`${src}: choose a Nexus Traits table.`);
        else {
          if (n.tempTables !== 'all' && !n.tempTables.includes(pick.choice as never)) n.tempTables.push(pick.choice as never);
          out.lines.push(`${src}: ${pick.choice} Nexus traits unlocked until your next round income.`);
        }
        break;
      case 'manipulation':
        n.pending.push(`${MANIPULATION_PREFIX}: ${pick.choice || 'any'} (free)`);
        out.lines.push(`${src}: a free Combat Manipulation for your next match.`);
        break;
      case 'medicae':
      case 'anomaly': {
        const e = nexusEntry(item, pick);
        if (!e) {
          out.warnings.push(`${src}: not rolled yet.`);
          break;
        }
        const label = `${src}${pick.roll && item.kind !== 'medicae' ? ` (${pick.roll})` : ''}: ${e.text}`;
        if (e.us) addUs(label, e.us);
        if (e.supply) addSupply(label, e.supply);
        if (e.materials) out.materials += e.materials;
        if (e.removeScar) {
          const [unitId, scarId] = pick.target.split(':');
          const u = force.units.find((x) => x.id === unitId && x.status !== 'removed');
          const scar = u?.scars.find((x) => x.id === scarId);
          if (u && scar) {
            u.scars = u.scars.filter((x) => x !== scar);
            out.lines.push(`${label} — ${scar.name} removed from ${u.name || u.unitType}.`);
          } else out.warnings.push(`${src}: choose a scar to remove.`);
        }
        if (e.unlockAll) n.tempTables = 'all';
        if (e.traitToken) n.traitTokens += 1;
        if (!e.us && !e.supply && !e.removeScar) out.lines.push(label);
        break;
      }
    }
  }
  n.claimedRound = Math.max(n.claimedRound ?? 0, ...rounds.map((r) => r.round));
  force.umbraShards += out.us;
  const which = rounds.length === 1 ? `round ${rounds[0].round}` : `rounds ${rounds[0].round}–${rounds[rounds.length - 1].round}`;
  out.lines.unshift(`${factionName(c, n.factionId)} income for ${which}: +${out.us} Umbra Shard${out.us === 1 ? '' : 's'}, +${out.supply} Supply${out.materials ? `, +${out.materials} Materials` : ''}.`);
  return out;
}

/** The local date the current round began: when it was started, else when the last round ended. */
export const roundStartDate = (c: Campaign): string | undefined => c.roundStarted ?? c.rounds?.[c.rounds.length - 1]?.date;

/** Rounds end on their own each week, unless the GM has switched it off for the campaign. */
export const autoRounds = (c: Campaign) => c.autoRounds !== false;

/**
 * When the current round ends on its own: local midnight at the start of the first NEXUS_ROUNDS.endDay after the day
 * it began (a round begun on a Monday runs to the next Monday). Undefined while nobody has noted when it began.
 */
export function roundEndsAt(c: Campaign): Date | undefined {
  const start = roundStartDate(c);
  if (!start) return undefined;
  const d = new Date(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10));
  do d.setDate(d.getDate() + 1); while (d.getDay() !== NEXUS_ROUNDS.endDay);
  return d;
}

/** The round is over and should end now: rounds end on their own and the weekly rollover has passed. */
export function roundDue(c: Campaign, now: Date = new Date()): boolean {
  const at = autoRounds(c) && c.factions.length ? roundEndsAt(c) : undefined;
  return !!at && now.getTime() >= at.getTime();
}

/** Days since the current round began (undefined while unknown). Past NEXUS_ROUNDS.overdueDays, a round ended by hand is overdue. */
export function roundAge(c: Campaign, today = localDate()): number | undefined {
  const last = roundStartDate(c);
  if (!last) return undefined;
  const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.max(0, Math.round((day(today) - day(localDate(last))) / 86400000));
}

// ---- Undoing a round end ----

export interface UndoCheck {
  /** Why it can't be undone; empty when it can. */
  blocked: string[];
  /** What goes back with it, beyond the round end itself. */
  lost: string[];
}

/** The safety copy to go back to: taken in the round just ended, and the latest state of it. */
export function roundEndCopy<T extends { campaign: Campaign }>(now: Campaign, copies: T[]): T | undefined {
  return copies
    .filter((x) => x.campaign.id === now.id && currentRound(x.campaign) === currentRound(now) - 1)
    .sort((a, b) => b.campaign.updatedAt.localeCompare(a.campaign.updatedAt))[0];
}

/**
 * Whether the last round end can be taken back by putting `copy` in place of `now`. Only the campaign goes back, not
 * forces or sealed orders, so anything done since that reaches outside the campaign, or that a player did, refuses it.
 */
export function undoRoundCheck(now: Campaign, copy: Campaign, forces: Force[], lockedIn = 0): UndoCheck {
  const blocked: string[] = [];
  const lost: string[] = [];
  const ended = currentRound(copy);
  if (now.id !== copy.id || currentRound(now) !== ended + 1) return { blocked: ['The safety copy is not from the round that just ended.'], lost };

  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const had = new Set(copy.log.map((e) => e.id));
  // The round end writes its own entries (Echoes taking sectors), dated to the round it ended.
  const games = now.log.filter((e) => !had.has(e.id) && !(e.attacker === ECHOES.id && !e.battleId && !e.skirmish && e.round === ended));
  if (games.length) blocked.push(`${games.length} game${games.length === 1 ? ' has' : 's have'} been recorded since the copy was made.`);
  if (!same(now.journals, copy.journals)) blocked.push('A Crossroads Journal has moved on since.');
  if (!same(now.duels, copy.duels)) blocked.push('A Nexus Duel has changed since.');
  if (Object.keys(now.assetsSpent ?? {}).length) blocked.push('A Strategic Asset has been used since.');
  if (lockedIn > 0) blocked.push(`${lockedIn} detachment${lockedIn === 1 ? ' has' : 's have'} already locked in orders for round ${ended + 1}.`);
  if (forces.some((f) => (f.nexus?.claimedRound ?? 0) >= ended)) blocked.push(`A force has already collected its income for round ${ended}.`);

  for (const f of now.factions) {
    const was = copy.factions.find((x) => x.id === f.id);
    if (!was) { lost.push(`The faction ${f.name}, added since`); continue; }
    const spent = (['blueprints', 'cores', 'archives', 'bank'] as const).some((k) => (f[k] ?? 0) < (was[k] ?? 0));
    const changed = spent || (f.techs ?? []).some((t) => !(was.techs ?? []).includes(t))
      || (f.warlord && (f.warlord.since > ended || f.warlord.unitId !== was.warlord?.unitId))
      || (f.bankMoves ?? []).some((m) => !(was.bankMoves ?? []).some((x) => x.id === m.id))
      || (f.grants ?? []).some((g) => !(was.grants ?? []).some((x) => x.id === g.id));
    if (changed) blocked.push(`${f.name} has spent, researched or named a Warlord since.`);
  }

  if (now.gameNight?.round === currentRound(now) && now.gameNight.coming.length) lost.push('Game night answers for the new round');
  if (!same(now.siegeBoard, copy.siegeBoard) || !same(now.sortieBoard, copy.sortieBoard)) lost.push('Siege and Sortie scores since the copy');
  lost.push(`Orders saved for round ${ended + 1} but not locked in`);
  lost.push('Any map or settings changes made since');
  return { blocked, lost };
}

/** The campaign to put back: the copy, with its week counted from today so it doesn't end again at once. */
export const undoneRound = (copy: Campaign, today = localDate()): Campaign => ({ ...structuredClone(copy), roundStarted: today });
