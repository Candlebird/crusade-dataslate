import { useWaiting } from './useWaiting';
import { useEffect, useMemo, useState } from 'react';
import { useCloud } from '../cloud/CloudSync';
import { useStore } from '../model/store';
import { ZONE_REWARDS } from '../rules/zone/rewards';
import { claims, mvpForce, score, sideOfForce, teamName, wizardPrefill, type TeamKey } from '../rules/tracker';
import { clearDraft, draftKey, loadDraft, mergeDraft, saveDraft } from '../rules/reportDraft';
import { keepUndo, makeUndo, type CampaignUndo } from '../rules/undoBattle';
import UndoReport from './UndoReport';
import { isTheirs, useTheirs } from './editMode';
import { gmFixing } from '../model/gmFix';
import { uid } from '../model/factory';
import type { BattleResult, Campaign, Force, Unit } from '../model/types';
import { AGENDAS, MAX_AGENDAS, REWARD_TABLES, SCAR_TABLE, type RewardTableKey } from '../rules/data';
import { cycled } from '../rules/cycle';
import { matchBonusesEarned } from '../rules/detachments';
import { ECHOES, emptyNexusPick, nexusEntry, nexusGeneration, recordSectorGame, takeOneOff, unitsUsed, type NexusContext, type NexusPick } from '../rules/nexus';
import { depositNearest, depositText, rewardOrigin } from '../rules/production';
import { deathDiceCount, deathOutcome, forceTotals, levelForXp, rollDice, rollScarEntry, xpShown, type DeathOutcome } from '../rules/engine';
import {
  RESULT_LABEL,
  battleScarUnits,
  emptyPick,
  emptyUnitBattle,
  mainTable,
  winsSkirmish,
  materialsLine,
  participationXp,
  resolveBattle,
  restartInput,
  rewardRows,
  rollReward,
  sufferingCount,
  unitName,
  xpCandidates,
  type BattleInput,
  type BattleOutcome,
  type RewardPick,
  type RewardRow,
  type UnitBattle,
} from '../rules/battle';
import { go, href } from '../route';
import NexusBox, { UnitSelect } from './NexusBox';
import { Stepper, UsAbbr, confirmAction, toast, umbraShards } from './ui';
import { SOLO_PATROL } from '../rules/downtimeData';
import { play, warm } from '../sound/sound';
import { localDate } from '../model/date';
import { Icon } from './Icon';
import { WornTag } from './Tags';
import { WarWord } from './WarWord';

const STEPS = ['Setup', 'Units', 'Deaths', 'Rewards', 'Summary'] as const;
const OUTCOME_LABEL: Record<DeathOutcome, string> = { scar: 'Battle scar', xp: '+1 XP', none: 'Nothing' };

function initialInput(f: Force, bp: number): BattleInput {
  const units: Record<string, UnitBattle> = {};
  for (const u of f.units) if (u.status !== 'removed') units[u.id] = emptyUnitBattle(u);
  return {
    date: localDate(),
    opponent: '', result: 'win', vsAi: false, agendas: [], myBp: bp, oppBp: bp, notes: '',
    table: '', agendaRp: 0, units, rewards: {},
  };
}

type Props = { forceId: string; battleId?: string; sideId?: string };

/** The report, once there is something to report on: a force and, when the link names one, a battle. */
export default function BattleWizard(props: Props) {
  const { forceId, battleId, sideId } = props;
  const { state } = useStore();
  const cloud = useCloud();
  const f = state.forces.find((x) => x.id === forceId);
  const theirs = useTheirs(f);
  const past = battleId ? state.battleHistory?.find((b) => b.id === battleId) : undefined;
  const there = !!f && (!battleId || (past ? past.sides.some((x) => x.id === sideId) : state.battle?.id === battleId));
  // Once open, the report stays open: saving the battle it came from must not pull the page out from under it.
  const [open, setOpen] = useState(there);
  if (there && !open) setOpen(true);
  // Another player's force (unless the GM is fixing it): a report would change units only they may change.
  if (f && theirs) return (
    <div className="panel empty">
      <p>Only {cloud.nameOf(f.owner)} can record battles for {f.name}. The GM can too, after switching on GM fixing on its page.</p>
      <p><a href={href.force(f.id)}>Back to {f.name}</a></p>
    </div>
  );
  if (f && open) return <Report {...props} />;

  // Still fetching: don't call anything missing yet.
  if (cloud.status === 'loading' || cloud.status === 'syncing') return <div className="panel empty">Loading…</div>;
  if (!f && cloud.status === 'signed-out') return (
    <div className="panel empty">
      <p>Sign in to see this force.</p>
      <button type="button" className="primary" onClick={cloud.signIn}>Sign in</button>
    </div>
  );
  if (!f) return (
    <div className="panel empty">
      {cloud.status === 'not-member' ? "Your account hasn't been let into the group yet, so this force can't be shown." : 'Force not found.'}
      {' '}<a href={href.forces()}>Back to forces</a>
    </div>
  );
  return (
    <div className="panel empty">
      <p>This battle is gone. It was deleted, or the link is out of date.</p>
      <p><a href={href.pastBattles()}>Past battles</a> · <a href={href.battle(f.id)}>Record a different battle</a> · <a href={href.force(f.id)}>Back to {f.name}</a></p>
    </div>
  );
}

function Report({ forceId, battleId, sideId }: Props) {
  const { state, current, update, updateForce } = useStore();
  const { mine } = useWaiting();
  const cloud = useCloud();
  const f = state.forces.find((x) => x.id === forceId)!;
  // A past battle being claimed, or an ended game in the battle tracker that this force played, fills the report in.
  const [source] = useState(() => {
    const past = battleId ? state.battleHistory?.find((b) => b.id === battleId) : undefined;
    if (past) return past.sides.some((x) => x.id === sideId) ? { battle: past, side: sideId!, past: past.finishedAt } : undefined;
    const side = sideOfForce(state.battle, forceId);
    return side && state.battle ? { battle: state.battle, side, past: '' } : undefined;
  });
  // Every unit but a comatose one can fight any battle: one that already fought this round (a Solo patrol, an Expedition
  // or a task) is just Battle-Worn.
  const [worn] = useState(() => {
    const c = state.campaign;
    const on = c?.factions.some((x) => x.id === f.nexus?.factionId);
    return on ? unitsUsed(f, c) : [];
  });
  /** The report as it opens: empty, or filled in from the battle. */
  const startInput = () => {
    const blank = initialInput(f, forceTotals(f, state.settings).bp);
    return source ? wizardPrefill(source.battle, source.side, blank, f, state.campaign, state.forces) : blank;
  };
  // Saved in this browser as it's filled in, so leaving the page doesn't lose it.
  const key = draftKey(forceId, source?.battle.id);
  const [draft] = useState(() => loadDraft(key));
  // What the tracker filled in as the report opened: saved with the draft, to tell later what the battle has changed.
  const [prefill, setPrefill] = useState(() => (source ? startInput() : undefined));
  const [input, setInput] = useState<BattleInput>(() => {
    if (!draft) return prefill ?? startInput();
    if (draft.blank) return mergeDraft(restartInput(initialInput(f, forceTotals(f, state.settings).bp), draft.input, []), draft.input);
    // Drafted mid-game: the battle's final result, losses and kills come in over the old ones.
    return mergeDraft(prefill ?? startInput(), draft.input, prefill && { before: draft.prefill });
  });
  const [blank, setBlank] = useState(!!draft?.blank);
  const [chosenStep, setStep] = useState(draft?.step ?? 0);
  const [dirty, setDirty] = useState(!!draft);
  const [resumed, setResumed] = useState(!!draft);
  /** Bumped to reopen the Setup step fresh. */
  const [restarts, setRestarts] = useState(0);
  const [applied, setApplied] = useState<{ outcome: BattleOutcome; recordId: string } | null>(null);
  useEffect(() => {
    if (dirty && !applied) saveDraft(key, { input, step: chosenStep, blank, prefill });
  }, [key, dirty, applied, input, chosenStep, blank, prefill]);
  // Steps with nothing to do are left out: no death rolls when nothing died, no reward rolls on a Solo patrol.
  const steps = STEPS.map((_, i) => i).filter((i) =>
    (i !== 2 || Object.values(input.units).some((r) => r.in && r.destroyed)) && (i !== 3 || !input.patrol));
  const step = steps.includes(chosenStep) ? chosenStep : 0;
  const at = steps.indexOf(step);

  const campaign = state.campaign;
  const factionId = f.nexus?.factionId;
  const nexus = useMemo(() => {
    const crisis = source?.battle.crisis;
    // A solo patrol earns no Nexus rewards (a win still counts as a patrol, below).
    const ctx = nexusGeneration(input.patrol ? undefined : campaign, factionId, input.sectorId ?? '', input.result, !!input.vsAi, undefined,
      { battleId: source?.battle.id, forceId: f.id, ...(crisis ? { crisis, mvp: mvpForce(source.battle) } : {}), ...(input.zone ? { zone: input.zone } : {}) });
    if (factionId && ctx.round) ctx.matchesElsewhere = matchBonusesEarned(state.forces.map((x) => cycled(campaign, x)), factionId, ctx.round, f.id);
    return ctx;
  }, [campaign, factionId, input.sectorId, input.result, input.vsAi, input.patrol, input.zone, state.forces, f.id, source]);
  // A comatose unit can't have fought, whatever a filled-in battle says.
  const full = useMemo(() => {
    const sits = Object.fromEntries(f.units.filter((u) => u.status === 'comatose' && input.units[u.id]?.in)
      .map((u) => [u.id, { ...input.units[u.id], in: false, destroyed: false, marked: false }]));
    return { ...input, units: { ...input.units, ...sits }, nexus };
  }, [f, input, nexus]);

  const preview = useMemo(() => {
    let n = 0;
    return resolveBattle(structuredClone(f), full, () => `preview${n++}`);
  }, [f, full]);

  const units = f.units.filter((u) => input.units[u.id]);
  /** The battle as it stands now: another player may have recorded a side since this page opened. */
  const live = (s: typeof state) => source && (s.battle?.id === source.battle.id ? s.battle : s.battleHistory?.find((b) => b.id === source.battle.id) ?? source.battle);
  const battle = live(state);
  /** Whether this side's report is already in, and on which force (none when that force is out of sight). */
  const claimed = source ? claims(battle!, state.forces) : {};
  const blocked = !!source && source.side in claimed;
  const claimedBy = source ? claimed[source.side] : undefined;
  const set = (patch: Partial<BattleInput>) => {
    setInput({ ...input, ...patch });
    setDirty(true);
  };
  const setUnit = (id: string, patch: Partial<UnitBattle>) => {
    const next = { ...input.units };
    if (patch.marked) for (const k of Object.keys(next)) next[k] = { ...next[k], marked: false };
    next[id] = { ...next[id], ...patch };
    set({ units: next });
  };
  const setPick = (key: string, patch: Partial<RewardPick>) =>
    set({ rewards: { ...input.rewards, [key]: { ...(input.rewards[key] ?? emptyPick()), ...patch } } });
  const setNexusPick = (key: string, patch: Partial<NexusPick>) =>
    set({ nexusPicks: { ...input.nexusPicks, [key]: { ...(input.nexusPicks?.[key] ?? emptyNexusPick()), ...patch } } });
  const goStep = (i: number) => { setStep(i); setDirty(true); window.scrollTo(0, 0); };
  const startAgain = () => {
    clearDraft(key);
    const next = startInput();
    setPrefill(source ? next : undefined);
    setInput(next);
    setBlank(false);
    setStep(0);
    setDirty(false);
    setResumed(false);
    setRestarts(restarts + 1);
  };
  // A Solo patrol is a minigame too: its result is heard here, where the fight at the table is written down.
  useEffect(() => { if (input.patrol) warm(); }, [input.patrol]);
  const linked = !!(campaign && f.nexus && campaign.factions.some((x) => x.id === f.nexus!.factionId));

  const apply = () => {
    const msg = preview.warnings.length
      ? `${preview.warnings.length} unresolved item(s):\n\n${preview.warnings.join('\n')}\n\nApply anyway?`
      : `Apply this battle to ${f.name}? It updates XP, scars, RP and Supply.`;
    if (!confirmAction(msg)) return;
    // Another device may have recorded this side while the question was up.
    const now = current();
    // It may have been handed to another player meanwhile.
    if (isTheirs(now.forces.find((x) => x.id === f.id), cloud.email) && !gmFixing(f.id)) return toast('Only its owner or the GM can record a battle for this force.', 'error');
    if (source && source.side in claims(live(now)!, now.forces)) return toast('This battle has already been recorded.', 'error');
    /** What this changes in the campaign, so the report can be undone. */
    const done: CampaignUndo = campaign && linked ? { round: campaign.round ?? 1 } : {};
    // Materials go to the faction's bank nearest the battle (or where the force stands, for a skirmish).
    let banked = '';
    if (preview.materials && linked)
      update((d) => {
        const c = d.campaign;
        if (!c) return;
        const sent = depositNearest(c, factionId!, preview.materials, rewardOrigin(c, f, input.sectorId));
        done.bank = sent.map(({ sectorId, n }) => ({ sectorId, n }));
        banked = depositText(preview.materials, sent);
        c.updatedAt = new Date().toISOString();
      });
    else if (preview.materials) banked = `${preview.materials} Materials, but this force isn't in the campaign: none banked`;
    const swap = (lines: string[]) => lines.map((l) => (banked && l === materialsLine(preview.materials) ? banked : l));
    let before: Force | undefined;
    let recordId = '';
    updateForce(f.id, (d) => {
      before = structuredClone(d);
      resolveBattle(d, full, uid);
      const log = d.battleLog?.[d.battleLog.length - 1];
      if (log) {
        log.summary = swap(log.summary);
        recordId = log.id;
      }
    });
    const voidItem = nexus.items.find((i) => i.kind === 'void');
    if (voidItem && nexusEntry(voidItem, input.nexusPicks?.void))
      update((d) => {
        const sector = d.campaign?.sectors.find((x) => x.id === input.sectorId);
        if (!d.campaign || !sector) return;
        done.oneOff = { sectorId: sector.id, had: !!sector.rewardClaimed };
        takeOneOff(d.campaign, sector.id, source?.battle.id);
      });
    // A won skirmish goes into the campaign log: it earns a Strategic Asset, and against the Echoes it's a patrol.
    const battleId = source?.battle.id;
    if (linked && winsSkirmish(input, source?.battle.crisis))
      update((d) => {
        const c = d.campaign;
        if (!c || (battleId && c.log.some((e) => e.skirmish && e.battleId === battleId && e.winner === factionId))) return;
        // The same side recorded on two devices at once gets the same id, so the campaign keeps one.
        done.skirmishId = battleId ? `sk-${battleId}-${source!.side}` : uid();
        recordSectorGame(c, {
          id: done.skirmishId, date: input.date, sectorId: '', attacker: factionId!, defender: input.vsAi ? ECHOES.id : '', winner: factionId!,
          notes: `${f.name} beat ${input.opponent || (input.vsAi ? ECHOES.name : 'an opponent')}`, skirmish: true, ...(battleId ? { battleId } : {}),
        });
        c.updatedAt = new Date().toISOString();
      });
    if (source && !source.past)
      update((d) => {
        if (d.battle?.id !== source.battle.id || d.battle.recorded.includes(source.side)) return;
        d.battle.recorded.push(source.side);
        done.side = { battleId: source.battle.id, sideId: source.side };
      });
    if (source && done.oneOff) done.side ??= { battleId: source.battle.id, sideId: source.side };
    // Last, so it sees the force as the app leaves it (field cap and veterancy included).
    updateForce(f.id, (d) => {
      if (before && recordId) keepUndo(d, recordId, makeUndo(before, d, done));
    });
    clearDraft(key);
    setApplied({ outcome: { ...preview, summary: swap(preview.summary) }, recordId });
    if (input.patrol) play(input.result === 'win' ? 'win' : input.result === 'loss' ? 'lose' : 'goodend');
    toast('Battle recorded.');
  };

  // After claiming a saved battle: this player's next force from the same battle, if any still has rewards waiting.
  const done = source?.past ? claims(source.battle, state.forces) : {};
  const next = source?.past
    ? source.battle.sides.find((x) => !x.ai && x.id !== source.side && !(x.id in done) && mine.some((g) => g.id === x.forceId))
    : undefined;
  // Recording from the battle tracker leads back to it; a claimed past battle back to the Battle page's list.
  const back = source ? { href: source.past ? href.pastBattles() : href.tracker(), label: source.past ? 'Back to past battles' : 'Back to the battle' } : undefined;
  // Forces from the same tracker battle that still have to record it.
  const waiting = source && !source.past
    ? source.battle.sides.filter((x) => x.forceId && x.id !== source.side && !state.battle?.recorded.includes(x.id) && state.forces.some((g) => g.id === x.forceId)).map((x) => x.name)
    : undefined;
  if (applied) return (
    <Applied force={f} outcome={applied.outcome} recordId={applied.recordId} waiting={waiting}
      back={next ? { href: href.battle(next.forceId!, source!.battle.id, next.id), label: `Claim ${next.name}'s rewards` } : source?.past ? undefined : back} />
  );

  const cancel = () => {
    if (!confirmAction('Discard this battle report?')) return;
    clearDraft(key);
    go(back?.href ?? href.force(f.id));
  };
  const head = (
    <div className="page-head">
      <div>
        <div className="crumbs"><a href={href.forces()}>Forces</a> / <a href={href.force(f.id)}>{f.name}</a> / Post-battle</div>
        <h1>Record battle</h1>
      </div>
      <div className="row">
        {blocked
          ? <a className="btn" href={back?.href ?? href.force(f.id)}>{back?.label ?? `Back to ${f.name}`}</a>
          : <button className="quiet" onClick={cancel}>Cancel</button>}
      </div>
    </div>
  );

  // One report per side of a battle: a second would pay XP, RP, Supply and Materials again.
  if (blocked) {
    const side = source.battle.sides.find((x) => x.id === source.side)?.name;
    return (
      <>
        {head}
        <div className="panel">
          <p><span className="tag warn">Already recorded</span> {side}'s report for this battle is in{claimedBy ? <>, on <b>{claimedBy.name}</b></> : ''}. It can't be recorded twice.</p>
          <p>
            {claimedBy && <><a href={href.force(claimedBy.id)}>Open the first report in {claimedBy.name}'s battle log</a> · </>}
            <a href={href.battle(f.id)}>Record a different battle</a>
          </p>
        </div>
      </>
    );
  }

  /** The battle's score by team, when it was tracked. */
  const points = battle ? Object.entries(score(battle)) as [TeamKey, { total: number }][] : [];

  return (
    <>
      {head}

      {points.some(([, p]) => p.total > 0) && (
        <p className="report-score"><span className="muted">Score</span> {points.map(([t, p]) => `${teamName(battle!, t)} ${p.total}`).join(' · ')}</p>
      )}
      {resumed && (
        <p className="panel notice small">
          Picked up where you left off. <button type="button" className="ghost small" onClick={startAgain}>Start again</button>
        </p>
      )}
      {step === 0 && source && !blank && (
        <p className="panel notice small">
          Filled in from {source.past ? 'past battle' : 'the battle tracker'} <a href={source.past ? href.pastBattles() : href.tracker()}>{source.battle.mission.name}</a>
          {source.past && ` (${localDate(source.past)}, as ${source.battle.sides.find((x) => x.id === source.side)?.name})`}. Check it, then add agendas, XP and rewards.
          {' '}<button className="ghost small" onClick={() => {
            setInput(restartInput(initialInput(f, forceTotals(f, state.settings).bp), input, []));
            setDirty(true);
            setBlank(true);
            setStep(0);
          }}>Start blank instead</button>
        </p>
      )}

      {step === 0 && input.zone && !input.patrol && (
        <p className="panel notice small">
          <span className="tag cyan"><WarWord say="Zone battle">Zone battle</WarWord> · {input.zone === 'command' ? 'Command' : 'Quick'}</span> Fought on the zone board, not at the table.
          {' '}Units earn {Math.round(ZONE_REWARDS[input.zone].xp * 100)}% of the usual XP{ZONE_REWARDS[input.zone].rolls ? ' and roll rewards as usual' : ' and roll no rewards'}; there's no match bonus or Strategic Asset.
        </p>
      )}
      {step === 0 && input.patrol && (
        <p className="panel notice small">
          <span className="tag cyan">Solo patrol</span> A downtime game of up to {SOLO_PATROL.points} pts vs the AI. Units earn their usual participation and kill XP, and the force earns {SOLO_PATROL.rp} RP: no reward rolls or Marked for Greatness.
          {input.zone && ` Fought on the zone board, it pays ${Math.round(ZONE_REWARDS[input.zone].xp * 100)}% of that XP.`}
          {linked && ' A win still counts as a patrol against the Echoes and earns a Strategic Asset.'}
        </p>
      )}

      <div className="steps">
        {steps.map((i, n) => (
          <button key={i} className={i === step ? 'on' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined} onClick={() => goStep(i)}>
            <span className="step-n">{n + 1}. </span>{STEPS[i]}
            {i === STEPS.length - 1 && preview.warnings.length > 0 && <span className="tag warn" data-tip="Items to check before you apply">{preview.warnings.length}</span>}
          </button>
        ))}
      </div>

      <p className="wizard-lead small">{stepLead(step, f.name, input)}</p>

      {step === 0 && <SetupStep key={`${blank}-${restarts}`} input={input} set={set} campaign={linked ? campaign : undefined} filled={!!source && !blank} />}
      {step === 1 && <UnitsStep units={units} input={full} setUnit={setUnit} worn={input.patrol ? [] : worn} preview={preview} />}
      {step === 2 && <DeathsStep units={units} input={input} setUnit={setUnit} />}
      {step === 3 && <RewardsStep units={units} input={full} set={set} setPick={setPick} warnings={preview.warnings} inNexus={!!f.nexus} />}
      {step === 3 && linked && <NexusRewards units={units} input={input} nexus={nexus} setPick={setNexusPick} />}
      {step === 4 && <SummaryStep outcome={preview} onShare={(overflow) => set({ overflow })} />}

      <div className="row wizard-nav">
        {at > 0 && <button onClick={() => goStep(steps[at - 1])}><Icon name="l:arrow-left" /> Back</button>}
        <span className="spacer" />
        {step < STEPS.length - 1 && <button className="primary" onClick={() => goStep(steps[at + 1])}>Next: {STEPS[steps[at + 1]]} <Icon name="l:arrow-right" /></button>}
        {step === STEPS.length - 1 && <button className="primary" onClick={apply}><Icon name="l:check" /> Apply to {f.name}</button>}
      </div>
    </>
  );
}

/** One plain line per step: what it decides, and what it will change on the force once applied. */
function stepLead(step: number, name: string, input: BattleInput): string {
  const nothingYet = `Nothing changes on ${name} until you apply on the Summary step.`;
  switch (step) {
    case 0: return `Decides the result${input.patrol ? '' : ', the agendas and which reward table you roll on'}. ${nothingYet}`;
    case 1: return `Decides who fought and how much XP each unit earns. Applying adds that XP to each unit, and a unit that reaches a new level rolls an upgrade on its sheet.`;
    case 2: return `Decides what the battle cost each destroyed unit. Applying adds any battle scar to that unit (a lost trait drops its XP to the level before), and a +1 XP result to its XP.`;
    case 3: return input.patrol
      ? 'A Solo patrol rolls no rewards. Go on to the Summary.'
      : `Roll each table and pick who gets the result. Applying adds the RP, Supply and XP to ${name}; free upgrades are left as reminders for the unit sheet.`;
    default: return `Everything below is what applying will change on ${name}. Go back to any step to fix it first.`;
  }
}

// ---- Step 1: setup ----

function SetupStep({ input, set, campaign, filled }: { input: BattleInput; set: (p: Partial<BattleInput>) => void; campaign?: Campaign; filled: boolean }) {
  // Filled in from a battle: show what it says, and only open the boxes to correct it.
  const [fixing, setFixing] = useState(!filled);
  const toggleAgenda = (name: string) =>
    set({ agendas: input.agendas.includes(name) ? input.agendas.filter((a) => a !== name) : [...input.agendas, name] });
  const suffering = sufferingCount(input);
  return (
    <div className="cols-2">
      <div className="panel">
        <div className="panel-title"><h2>The battle</h2>{!fixing && <button onClick={() => setFixing(true)}>Change…</button>}</div>
        {!fixing && (
          <dl className="battle-facts">
            <div><dt>Result</dt><dd>{RESULT_LABEL[input.result]}</dd></div>
            <div><dt>Opponent</dt><dd>{input.opponent || (input.vsAi ? 'The AI' : 'Not named')}</dd></div>
            <div><dt>Date</dt><dd>{input.date}</dd></div>
            {campaign && !input.patrol && <div><dt>Fought over</dt><dd>{input.sectorName ?? campaign.sectors.find((x) => x.id === input.sectorId)?.name ?? 'No sector'}</dd></div>}
            {(input.myBp > 0 || input.oppBp > 0) && <div><dt>Army strength (Battle Points)</dt><dd>{input.myBp} against {input.oppBp}</dd></div>}
            {!input.patrol && <div><dt>Reward table</dt><dd>{REWARD_TABLES[mainTable(input)].label}</dd></div>}
          </dl>
        )}
        {fixing && <div className="fields">
          <label className="field">Date<input type="date" value={input.date} onChange={(e) => set({ date: e.target.value })} /></label>
          <label className="field">Opponent<input value={input.opponent} placeholder="Player or force" onChange={(e) => set({ opponent: e.target.value })} /></label>
          <label className="field">
            Result
            <select value={input.result} onChange={(e) => set({ result: e.target.value as BattleResult })}>
              {(Object.keys(RESULT_LABEL) as BattleResult[]).map((r) => <option key={r} value={r}>{RESULT_LABEL[r]}</option>)}
            </select>
          </label>
          <label className="field">
            Opponent type
            <span className="row"><input type="checkbox" checked={input.vsAi} onChange={(e) => set({ vsAi: e.target.checked })} /> Solo / AI opponent</span>
          </label>
          {campaign && !input.patrol && (
            <label className="field span-all">
              Nexus Wars game
              <select value={input.sectorId ?? ''} onChange={(e) => {
                const sec = campaign.sectors.find((x) => x.id === e.target.value);
                set({ sectorId: sec?.id, sectorName: sec?.name, nexusPicks: {} });
              }}>
                <option value="">Skirmish (no sector)</option>
                <optgroup label="Battle over a sector">
                  {campaign.sectors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </optgroup>
              </select>
              <span className="muted small">
                {input.sectorId ? "The round's Battle: an attack you locked in." : "Any game away from the map. A win earns a Strategic Asset, and vs the AI it's also a patrol."}
              </span>
            </label>
          )}
          <label className="field">Your army strength (Battle Points)<Stepper value={input.myBp} min={0} onChange={(n) => set({ myBp: n })} /></label>
          <label className="field">Opponent army strength<Stepper value={input.oppBp} min={0} onChange={(n) => set({ oppBp: n })} /></label>
          {!input.patrol && <label className="field span-all">
            Reward table
            <select value={input.table} onChange={(e) => set({ table: e.target.value as RewardTableKey | '' })}>
              <option value="">By result ({REWARD_TABLES[mainTable({ ...input, table: '' })].label})</option>
              {(['winner', 'loser', 'ai'] as const).map((k) => <option key={k} value={k}>{REWARD_TABLES[k].label}</option>)}
            </select>
          </label>}
          <label className="field span-all">Notes<textarea rows={3} value={input.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        </div>}
        {input.result === 'draw' && !input.table && <p className="muted small">Draws use the Losers table by default. Change it above if your group differs.</p>}
        {suffering > 0 && <p className="small"><span className="tag next">Growth Through Suffering</span> {suffering} roll{suffering > 1 ? 's' : ''} for being {input.oppBp - input.myBp} BP down.</p>}
      </div>
      {input.patrol ? (
        <div className="panel">
          <div className="panel-title"><h2>Solo patrol</h2></div>
          <p className="muted small">No agendas on a patrol. Each unit that fought gains {Math.round(participationXp(input) * (input.zone ? ZONE_REWARDS[input.zone].xp : 1) * SOLO_PATROL.xp * 10) / 10} XP plus {input.zone ? `${ZONE_REWARDS[input.zone].xp * SOLO_PATROL.xp * 100}% of its kill XP` : 'its kill XP'}, and the force earns {SOLO_PATROL.rp} RP.</p>
        </div>
      ) : <div className="panel">
        <div className="panel-title">
          <h2>Agendas</h2>
          <span className="muted small">{input.agendas.length} / {MAX_AGENDAS} · participation {participationXp(input)} XP</span>
        </div>
        {AGENDAS.map((a) => {
          const on = input.agendas.includes(a.name);
          const full = !on && input.agendas.length >= MAX_AGENDAS;
          const tally = input.agendaTally?.find((t) => t.name === a.name);
          return (
            <label key={a.name} className={`shop-item${on ? ' selected' : ''}${full ? ' disabled' : ''}`}>
              <input type="checkbox" checked={on} disabled={full} onChange={() => toggleAgenda(a.name)} />
              <div className="grow">
                <b>{a.name}</b> {a.special && <span className="tag cyan">special</span>}
                {tally && (tally.done || tally.count > 0) && <> <span className={`tag${tally.done ? ' green' : ''}`}>{[tally.done && 'done', tally.count > 0 && `counted ${tally.count}`].filter(Boolean).join(', ')} in the tracker</span></>}
                <div className="muted small">{a.desc}</div>
              </div>
            </label>
          );
        })}
        <p className="muted small">No agendas: each unit that fought gains {participationXp({ ...input, agendas: [] })} XP instead. Record agenda XP per unit on the next step.</p>
      </div>}
    </div>
  );
}

// ---- Step 2: units ----

function UnitsStep({ units, input, setUnit, worn, preview }: {
  units: Unit[]; input: BattleInput; setUnit: (id: string, p: Partial<UnitBattle>) => void; worn: string[]; preview: BattleOutcome;
}) {
  const home = units.filter((u) => u.status === 'comatose');
  return (
    <div className="panel">
      <div className="panel-title">
        <h2>Who fought</h2>
        <span className="muted small">Kill XP: 1 per wound of each model destroyed (½ per model in 10+ model, 1-wound units)</span>
      </div>
      {home.length > 0 && (
        <p className="small">
          <span className="tag cyan">Staying home</span> {home.map(unitName).join(', ')}. {home.length === 1 ? 'It is' : 'They are'} <WarWord say="Comatose">Comatose</WarWord> and can't fight{input.patrol ? '.' : '; recovers when you apply this battle.'}
        </p>
      )}
      <div className="table-wrap">
        <table className="compact stack">
          <thead>
            <tr>
              <th>Fought</th><th>Unit</th><th>Destroyed</th><th data-tip="Marked for Greatness">Marked</th><th data-tip="Holding an objective at the end">Holding</th>
              <th className="num">Kills</th><th className="num">Kill XP</th><th className="num">Bonus XP</th><th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {units.map((u) => {
              const r = input.units[u.id];
              const comatose = u.status === 'comatose';
              const o = preview.units.find((x) => x.unitId === u.id);
              return (
                <tr key={u.id} className={r.in ? '' : 'removed'}>
                  <td data-label="Fought"><label className="tick-hit"><input type="checkbox" checked={r.in} disabled={comatose} aria-label={`${unitName(u)} fought`} onChange={(e) => setUnit(u.id, { in: e.target.checked })} /></label></td>
                  <td className="s-2">
                    <b>{unitName(u)}</b>
                    <div className="muted small">{u.name && u.unitType} {comatose && <span className="tag cyan" data-tip="Sits this battle out">Comatose</span>}
                      {worn.includes(u.id) && <WornTag />}</div>
                  </td>
                  <td data-label="Destroyed"><label className="tick-hit"><input type="checkbox" disabled={!r.in} checked={r.destroyed} aria-label={`${unitName(u)} was destroyed`} onChange={(e) => setUnit(u.id, { destroyed: e.target.checked, death: e.target.checked ? r.death : null })} /></label></td>
                  <td data-label="Marked"><label className="tick-hit"><input type="radio" name="marked" disabled={!r.in || input.patrol} checked={r.marked} aria-label={`${unitName(u)} is Marked for Greatness`} onChange={() => setUnit(u.id, { marked: true })} onClick={() => r.marked && setUnit(u.id, { marked: false })} /></label></td>
                  <td data-label="Holding"><label className="tick-hit"><input type="checkbox" disabled={!r.in} checked={r.holding} aria-label={`${unitName(u)} holds an objective`} onChange={(e) => setUnit(u.id, { holding: e.target.checked })} /></label></td>
                  <td className="num" data-label="Kills"><Stepper value={r.kills} min={0} onChange={(n) => setUnit(u.id, { kills: n })} /></td>
                  <td className="num" data-label="Kill XP"><Stepper value={r.killXp} min={0} onChange={(n) => setUnit(u.id, { killXp: n })} /></td>
                  <td className="num" data-label="Bonus XP">{input.patrol ? <span className="muted">—</span> : <Stepper value={r.bonusXp} min={0} onChange={(n) => setUnit(u.id, { bonusXp: n })} />}</td>
                  <td className="num s-full" data-label="Total XP">
                    <b>{xpShown(o?.gain ?? 0)}</b>
                    {!!o?.parts.length && <div className="muted small">{partsText(o)}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">Total is what applying adds as things stand. Death rolls, rewards and shared-out XP can still change it.</p>
      {units.some((u) => worn.includes(u.id)) && (
        <p className="muted small">Battle-Worn units already fought this round (a Solo patrol, an Expedition or a task): they fight at -1 Quality and -1 Defense at the table until the round ends (not in a zone battle).</p>
      )}
    </div>
  );
}

/** How a unit's XP adds up: "Participation +2, Kills +1.5, Over one level −1". */
function partsText(o: BattleOutcome['units'][number]): string {
  return o.parts.map((p) => `${p.label} ${p.xp < 0 ? '−' : '+'}${Math.round(Math.abs(p.xp) * 10) / 10}`).join(', ');
}

// ---- Step 3: deaths ----

export function DeathsStep({ units, input, setUnit }: { units: Unit[]; input: BattleInput; setUnit: (id: string, p: Partial<UnitBattle>) => void }) {
  const dead = units.filter((u) => input.units[u.id].in && input.units[u.id].destroyed);
  if (!dead.length) return <div className="panel empty">No units destroyed. Mark any on the Units step.</div>;
  return (
    <div className="panel">
      <div className="panel-title">
        <h2>Death rolls</h2>
        <span className="muted small">Roll a D6 per destroyed unit: 1 = battle scar, 6 = +1 XP</span>
      </div>
      {dead.map((u) => {
        const r = input.units[u.id];
        const n = deathDiceCount(u);
        const roll = () => {
          const dice = rollDice(n);
          const outcome = deathOutcome(dice);
          setUnit(u.id, { death: { dice, outcome }, scar: outcome === 'scar' ? r.scar : '' });
        };
        const has = (name: string) => u.scars.some((x) => x.name === name);
        const allHeld = SCAR_TABLE.every((s) => has(s.name));
        const rollScar = () => setUnit(u.id, { scar: `scar:${rollScarEntry(u.scars).name}` });
        const scarEntry = r.scar.startsWith('scar:') ? SCAR_TABLE.find((s) => `scar:${s.name}` === r.scar) : undefined;
        return (
          <div key={u.id} className="reward">
            <div className="reward-head">
              <h4>{unitName(u)}</h4>
              {n > 1 && <span className="tag red" data-tip="Lowered Constitution">2 dice</span>}
              <span className="spacer" />
              {r.death && r.death.dice.length > 0 && (
                <span className="dice-tray" style={{ margin: 0 }}>
                  {r.death.dice.map((d, i) => <span key={i} className={`die-face sm${d === 6 ? ' hit' : ''}${d === 1 ? ' one' : ''}`}>{d}</span>)}
                </span>
              )}
              <button onClick={roll}><Icon name="g:perspective-dice-six-faces-six" /> Roll {n}D6</button>
              <select
                value={r.death?.outcome ?? ''}
                onChange={(e) => setUnit(u.id, { death: e.target.value ? { dice: [], outcome: e.target.value as DeathOutcome } : null, scar: '' })}
              >
                <option value="">— result —</option>
                {(Object.keys(OUTCOME_LABEL) as DeathOutcome[]).map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
              </select>
            </div>
            {r.death?.outcome === 'scar' && (
              <div className="row" style={{ marginTop: '0.5rem' }}>
                <button onClick={rollScar} disabled={allHeld}><Icon name="g:perspective-dice-six-faces-six" /> Roll D10 scar</button>
                <select value={r.scar} onChange={(e) => setUnit(u.id, { scar: e.target.value })}>
                  <option value="">— choose —</option>
                  <optgroup label="Battle scars">
                    {SCAR_TABLE.map((s, i) => <option key={s.name} value={`scar:${s.name}`} disabled={has(s.name)}>{i + 1}. {s.name}{has(s.name) ? ' (already has it)' : ''}</option>)}
                  </optgroup>
                  {u.upgrades.length > 0 && (
                    <optgroup label="Lose a trait instead (XP drops to previous level)">
                      {u.upgrades.map((up) => <option key={up.id} value={`trait:${up.id}`}>Lose {up.name}</option>)}
                    </optgroup>
                  )}
                </select>
                {allHeld && <span className="muted small">{unitName(u)} already has every battle scar.</span>}
                {scarEntry && <span className="muted small grow">{scarEntry.desc}</span>}
                {u.scars.length >= 3 && r.scar.startsWith('scar:') && r.scar !== 'scar:Comatose' && <span className="tag red">4th scar — unit will be removed</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---- Step 4: rewards ----

function RewardsStep({ units, input, set, setPick, warnings, inNexus }: {
  units: Unit[];
  input: BattleInput;
  set: (p: Partial<BattleInput>) => void;
  setPick: (key: string, p: Partial<RewardPick>) => void;
  warnings: string[];
  inNexus: boolean;
}) {
  const rows = rewardRows(input);
  return (
    <div className="panel">
      <div className="panel-title">
        <h2>Rewards</h2>
        {!input.patrol && <label className="row small">Agenda RP <Stepper value={input.agendaRp} min={0} onChange={(n) => set({ agendaRp: n })} /></label>}
      </div>
      <p className="muted small">{input.patrol ? `Solo patrol: ${input.zone ? `${Math.round(ZONE_REWARDS[input.zone].xp * 100)}% of the` : 'the'} usual participation and kill XP and ${SOLO_PATROL.rp} RP, no reward rolls.` : 'Every battle earns 1 RP, plus any Agenda RP you set above.'}</p>
      {rows.map((row) => {
        // What still needs doing on this table (a result this force can't take, a unit to pick), shown where it's fixed.
        const todo = warnings.filter((w) => w.startsWith(`${row.source}: `) && !w.endsWith('not rolled yet.')).map((w) => w.slice(row.source.length + 2));
        return (
          <div key={row.key}>
            <RewardBox row={row} units={units} input={input} inNexus={inNexus} pick={input.rewards[row.key] ?? emptyPick()} setPick={(p) => setPick(row.key, p)} />
            {todo.map((w) => <p key={w} className="small reward-todo"><span className="tag next">To do</span> {w[0].toUpperCase() + w.slice(1)}</p>)}
          </div>
        );
      })}
    </div>
  );
}

function RewardBox({ row, units, input, inNexus, pick, setPick }: {
  row: RewardRow;
  units: Unit[];
  input: BattleInput;
  inNexus: boolean;
  pick: RewardPick;
  setPick: (p: Partial<RewardPick>) => void;
}) {
  const table = REWARD_TABLES[row.table];
  const e = row.entry;
  const fighters = units.filter((u) => input.units[u.id].in);
  const given = Object.values(pick.alloc).reduce((n, x) => n + x, 0);

  let scarOptions: { value: string; label: string }[] = [];
  if (e?.removeScar) {
    const battle = battleScarUnits(units, input).map((u) => ({ value: `${u.id}:battle`, label: `${unitName(u)} — undo ${input.units[u.id].scar.slice(5)} (this battle)` }));
    const old = e.removeScar === 'any' ? units.flatMap((u) => u.scars.map((s) => ({ value: `${u.id}:${s.id}`, label: `${unitName(u)} — ${s.name}` }))) : [];
    scarOptions = [...battle, ...old];
  }

  return (
    <div className="reward">
      <div className="reward-head">
        <h4>{row.source}</h4>
        {row.fixed ? <span className="tag green">granted</span> : (
          <>
            <span className="spacer" />
            <button onClick={() => setPick({ roll: rollReward(row.table, inNexus) })}><Icon name="g:perspective-dice-six-faces-six" /> Roll D{table.entries.length}</button>
            <select value={pick.roll ?? ''} onChange={(ev) => setPick({ roll: Number(ev.target.value) || null })}>
              <option value="">— result —</option>
              {table.entries.map((x, i) => <option key={i} value={i + 1}>{i + 1}. {x.text}</option>)}
            </select>
          </>
        )}
      </div>
      {e && <div style={{ marginTop: '0.35rem' }}><b className="cat">{e.text}</b></div>}

      {e?.xp && e.xpTarget === 'any' && (
        <>
          <div className="small" style={{ marginTop: '0.35rem' }}>
            Distribute {e.xp} XP · <span className={given > e.xp ? 'tag red' : given === e.xp ? 'tag green' : 'tag warn'}>{e.xp - given} left</span>
          </div>
          <div className="alloc">
            {fighters.map((u) => (
              <label key={u.id}>
                <span>{unitName(u)}</span>
                <Stepper value={pick.alloc[u.id] ?? 0} min={0} onChange={(n) => setPick({ alloc: { ...pick.alloc, [u.id]: n } })} />
              </label>
            ))}
          </div>
        </>
      )}

      {e?.xp && e.xpTarget !== 'any' && (
        <UnitSelect label={`${e.xp} XP to`} units={xpCandidates(units, input, e.xpTarget)} value={pick.target} onChange={(target) => setPick({ target })}
          empty={e.xpTarget === 'holder' ? 'No unit was marked as holding a point' : e.xpTarget === 'dead' ? 'No unit was destroyed' : 'No survivors'} />
      )}

      {e?.removeScar && (
        <div className="row" style={{ marginTop: '0.5rem' }}>
          <span className="small">Remove</span>
          <select value={pick.target} onChange={(ev) => setPick({ target: ev.target.value })}>
            <option value="">— choose a scar —</option>
            {scarOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {!scarOptions.length && <span className="muted small">No scars to remove{e.removeScar === 'battle' ? ' — re-roll' : ''}.</span>}
        </div>
      )}

      {e?.free && (
        <>
          <UnitSelect label={`${e.free} for`} units={units} value={pick.target} onChange={(target) => setPick({ target })} empty="No units" />
          <p className="muted small" style={{ margin: '0.35rem 0 0' }}>Added as a reminder. Pick the {e.free.toLowerCase()} on the unit sheet afterwards.</p>
        </>
      )}
    </div>
  );
}

function NexusRewards({ units, input, nexus, setPick }: {
  units: Unit[];
  input: BattleInput;
  nexus: NexusContext;
  setPick: (key: string, p: Partial<NexusPick>) => void;
}) {
  return (
    <div className="panel">
      <div className="panel-title">
        <h2>Nexus Wars</h2>
        <span className="muted small">Match rewards{input.sectorName ? ` · fought over ${input.sectorName}` : ''} · claim sector income each round on the War page</span>
      </div>
      {nexus.notes.map((n, i) => <p key={i} className="small"><span className="tag">Note</span> {n}</p>)}
      {nexus.items.length === 0 && <p className="muted small">Nothing generated this match.</p>}
      {nexus.items.map((item) => (
        <NexusBox key={item.key} item={item} units={units} fighters={units.filter((u) => input.units[u.id]?.in)} pick={input.nexusPicks?.[item.key] ?? emptyNexusPick()} setPick={(p) => setPick(item.key, p)} />
      ))}
    </div>
  );
}

// ---- Step 5: summary ----

/** XP past what a unit needs for one level, halved: the player says which other units get it. */
function ShareStep({ outcome, onShare }: { outcome: BattleOutcome; onShare: (given?: Record<string, number>) => void }) {
  const o = outcome.overflow;
  if (!o || !o.pool) return null;
  const given = Object.fromEntries(o.takers.map((t) => [t.unitId, t.given]));
  return (
    <div className="panel">
      <div className="panel-title">
        <h2>Share out XP</h2>
        <span className={o.unshared > 0 ? 'tag warn' : 'tag green'}>{o.unshared} of {o.pool} to share</span>
      </div>
      <p className="muted small">XP past what a unit needs for one level is halved and goes to others that fought.{o.lost > 0 && ` ${o.lost} has no unit with room for it.`}</p>
      <div className="alloc">
        {o.takers.map((t) => (
          <label key={t.unitId}>
            <span>{t.name} <span className="muted small">room for {t.room === Infinity ? 'any' : t.room}</span></span>
            <Stepper value={t.given} min={0} onChange={(n) => onShare({ ...given, [t.unitId]: n })} />
          </label>
        ))}
      </div>
      <button type="button" className="ghost small" onClick={() => onShare(undefined)}>Share it out for me</button>
    </div>
  );
}

function SummaryStep({ outcome, onShare }: { outcome: BattleOutcome; onShare: (given?: Record<string, number>) => void }) {
  return (
    <div className="cols-main">
      <div>
      <ShareStep outcome={outcome} onShare={onShare} />
      <div className="panel">
        <div className="panel-title"><h2>Experience</h2></div>
        <div className="table-wrap">
          <table className="compact stack">
            <thead><tr><th>Unit</th><th>Breakdown</th><th className="num">XP</th><th>Outcome</th></tr></thead>
            <tbody>
              {outcome.units.filter((o) => o.played || o.gain || o.wokeUp).map((o) => (
                <tr key={o.unitId}>
                  <td className="s-2"><b>{o.name}</b>{!o.played && <div className="muted small">did not fight</div>}</td>
                  <td className="small s-full" data-label="Breakdown">{partsText(o) || 'none'}</td>
                  <td className="num s-end" data-label="XP">{xpShown(o.xpBefore)} → <b>{xpShown(o.xpAfter)}</b>{o.gain > 0 && <span className="muted small"> (+{xpShown(o.gain)})</span>}</td>
                  <td className="s-full">
                    {o.levelsGained > 0 && <span className="tag next">Level {levelForXp(o.xpAfter)}!</span>}
                    {o.scarUndone && <span className="tag green">{o.scarName} undone</span>}
                    {!o.scarUndone && o.scarResult === 'scarred' && <span className="tag red">{o.scarName}</span>}
                    {o.scarResult === 'comatose' && <span className="tag cyan">Comatose</span>}
                    {o.scarResult === 'removed' && <span className="tag red">Removed (4th scar)</span>}
                    {o.lostTrait && <span className="tag red">Lost {o.lostTrait}</span>}
                    {o.removedScars.map((s) => <span key={s} className="tag green">−{s}</span>)}
                    {o.free.map((s) => <span key={s} className="tag cyan">{s}</span>)}
                    {o.wokeUp && <span className="tag cyan">Recovers</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </div>
      <div>
        <div className="panel">
          <div className="panel-title"><h3>Requisition</h3><b>+{outcome.rp} RP{outcome.supply ? ` · +${outcome.supply} Supply` : ''}{outcome.us ? ` · +${umbraShards(outcome.us)}` : ''}</b></div>
          {outcome.ledger.map((l, i) => (
            <div key={i} className="list-item small">
              <span className="grow">{l.label}</span>
              {l.rp !== 0 && <span className="tag">{l.rp > 0 ? '+' : ''}{l.rp} RP</span>}
              {l.supply !== 0 && <span className="tag">+{l.supply}</span>}
              {!!l.us && <span className="tag cyan">+{l.us} <UsAbbr /></span>}
            </div>
          ))}
        </div>
        {outcome.warnings.length > 0 && (
          <div className="panel">
            <div className="panel-title"><h3>Check before you apply</h3></div>
            <ul className="issues">{outcome.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Applied({ force, outcome, recordId, back, waiting }: {
  force: Force; outcome: BattleOutcome; recordId: string; back?: { href: string; label: string }; waiting?: string[];
}) {
  // Once undone, this page's figures are no longer true.
  if (!force.battleLog?.some((x) => x.id === recordId)) return (
    <div className="panel">
      <p>Report undone. {force.name} is as it was before this battle.</p>
      <p><a href={href.force(force.id)}>Back to {force.name}</a></p>
    </div>
  );
  const ups = outcome.units.filter((o) => o.levelsGained > 0);
  const todo = outcome.units.filter((o) => o.free.length || o.lostTrait);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><a href={href.forces()}>Forces</a> / <a href={href.force(force.id)}>{force.name}</a> / Post-battle</div>
          <h1>Battle recorded</h1>
        </div>
        <div className="row">
          {back && <a className="btn primary" href={back.href}>{back.label}</a>}
          <a className={`btn${back ? '' : ' primary'}`} href={href.force(force.id)}>Back to {force.name}</a>
        </div>
      </div>
      {waiting && (
        <p className="save-nudge">
          <b>Not saved to the campaign yet.</b>{' '}
          {waiting.length
            ? `Go back to the battle and press Save. ${waiting.join(' and ')} can claim ${waiting.length === 1 ? 'its' : 'their'} rewards after that.`
            : 'Last step: go back to the battle and press Save. That logs it to Nexus Wars and closes it.'}
        </p>
      )}
      <div className="panel">
        <div className="panel-title"><h2>What changed on {force.name}</h2></div>
        <ul>{outcome.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
        <h3>XP</h3>
        <ul>{outcome.units.filter((o) => o.gain > 0).map((o) => <li key={o.unitId}><b>{o.name}</b> +{xpShown(o.gain)}: {partsText(o)}</li>)}</ul>
        <UndoReport force={force} recordId={recordId} />
      </div>
      {(ups.length > 0 || todo.length > 0) && (
        <div className="panel">
          <div className="panel-title"><h2>Next: unit sheets</h2></div>
          {ups.map((o) => (
            <div key={o.unitId} className="list-item">
              <span className="grow"><b>{o.name}</b> reached level {levelForXp(o.xpAfter)} — roll for {o.levelsGained > 1 ? `${o.levelsGained} upgrades` : 'an upgrade'}.</span>
              <a className="btn" href={href.unit(force.id, o.unitId)}>Open unit</a>
            </div>
          ))}
          {todo.filter((o) => !ups.includes(o)).map((o) => (
            <div key={o.unitId} className="list-item">
              <span className="grow"><b>{o.name}</b>: {[...o.free, ...(o.lostTrait ? [`lost ${o.lostTrait}`] : [])].join(', ')}</span>
              <a className="btn" href={href.unit(force.id, o.unitId)}>Open unit</a>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
