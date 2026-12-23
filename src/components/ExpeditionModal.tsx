import { useState } from 'react';
import { useStore } from '../model/store';
import { nowIso, uid } from '../model/factory';
import { localDate } from '../model/date';
import type { Campaign, Force } from '../model/types';
import { unitName } from '../rules/battle';
import { EXPEDITION } from '../rules/downtimeData';
import {
  bringHome, broughtHome, carried, checkOdds, checkText, chooseOption, currentEncounter, expeditionSite, headHome, pressOn, rewardText, scaledReward, squadBonus, unhurt,
  type Expedition,
} from '../rules/downtime';
import { runKey, runPaid } from '../rules/runKey';
import { CarryNote } from './CarryNote';
import { GameFrame } from './GameFrame';
import { GameRules } from './GameRules';
import { ResultPage, type Reward } from './ResultPage';
import SendOutModal, { type Job } from './SendOutModal';
import { Modal, toast } from './ui';
import { play } from '../sound/sound';

/**
 * Sending units out. With no Expedition under way it is the one job window (SendOutModal); with one, it is that run: a
 * short dice-story into the Nexus. The run is saved on the force after every step, so "Back" keeps it and it resumes.
 */
export default function ExpeditionModal({ force, c, job = 'expedition', onClose }: { force: Force; c: Campaign; job?: Job; onClose: () => void }) {
  const { update, updateForce } = useStore();
  const [home, setHome] = useState<{ run: Expedition; summary: string; banked: string } | null>(null);
  const saved = force.nexus?.run;
  const e = home?.run ?? (saved && expeditionSite(saved.site) ? saved : undefined);
  // The run this window last showed, to say what happened if it is brought home on another device meanwhile.
  const [shown, setShown] = useState<string>();
  if (saved && shown !== runKey(saved)) setShown(runKey(saved));
  const gone = !home && (saved ? runPaid(force, saved) : !!shown && !!force.nexus?.runsPaid?.includes(shown));
  if (gone) {
    const done = () => {
      // A leftover copy of the run is removed here; nothing is paid.
      if (saved) update((st) => {
        const f = st.forces.find((x) => x.id === force.id);
        // Only the paid copy: a run set out since must not be recorded by closing this window.
        if (f?.nexus?.run && runPaid(f, f.nexus.run) && st.campaign && bringHome(f, st.campaign, localDate(), uid)) f.updatedAt = nowIso();
      });
      onClose();
    };
    return (
      <Modal title="Expedition" onClose={done} footer={<button className="primary" onClick={done}>Done</button>}>
        <p>This Expedition has already come home and been recorded, maybe on another device. Nothing is paid a second time.</p>
      </Modal>
    );
  }
  if (!e) return <SendOutModal force={force} c={c} job={job} onClose={onClose} />;

  const s = expeditionSite(e.site)!;
  const enc = currentEncounter(e);
  const bonus = squadBonus(force.units.filter((u) => e.squad.includes(u.id)));
  const name = (id: string) => {
    const u = force.units.find((x) => x.id === id);
    return u ? unitName(u) : 'a unit';
  };

  // Each step changes the saved run itself, so a reload can't roll it again.
  const step = (fn: (x: Expedition) => void) => updateForce(force.id, (d) => { if (d.nexus?.run) fn(d.nexus.run); });

  // Recording takes the saved run off the force in the same change, so it pays once.
  const record = () => {
    let out = null as ReturnType<typeof bringHome>;
    update((st) => {
      const f = st.forces.find((x) => x.id === force.id);
      if (!f || !st.campaign) return;
      out = bringHome(f, st.campaign, localDate(), uid);
      if (out) f.updatedAt = nowIso();
    });
    // 'paid': the window says so by itself, as the run is gone and known as paid.
    if (!out || out === 'paid') return;
    setHome(out);
    play(out.run.finished ? 'win' : 'goodend');
    toast('Expedition recorded.');
  };

  if (home) {
    const got = broughtHome(e);
    const squad = e.squad.map(name).join(', ');
    const rewards: Reward[] = [
      ...(e.haul.xp ? [{ what: `+${e.haul.xp} XP each`, who: squad }] : []),
      ...(got.supply ? [{ what: `+${got.supply} Supply`, who: force.name }] : []),
      ...(got.rp ? [{ what: `+${got.rp} RP`, who: force.name }] : []),
      ...(got.us ? [{ what: `+${got.us} Umbra Shards`, who: force.name }] : []),
      ...(got.materials ? [{ what: `+${got.materials} Materials`, who: home.banked || 'Faction bank' }] : []),
    ];
    return (
      <GameFrame
        title="Expedition"
        onBack={onClose}
        backTip="Back to the force"
        result={
          <ResultPage
            title={e.finished ? 'Made it through' : 'Home'}
            tone={e.finished ? 'win' : 'plain'}
            outcome={`${squad} ${e.squad.length > 1 ? 'are' : 'is'} back from ${s.name} and out for the rest of this round.`}
            rewards={rewards}
            details={e.log.length ? [{ title: 'What happened', body: <ol>{e.log.map((l, i) => <li key={i}>{l}</li>)}</ol> }] : undefined}
            actions={<button className="primary" onClick={onClose}>Done</button>}
          >
            <p className="small"><b>Recorded on {force.name}:</b> {home.summary}</p>
          </ResultPage>
        }
      />
    );
  }

  const headNow = () => {
    step(headHome);
    record();
  };

  return (
    <GameFrame
      title="Expedition"
      onBack={onClose}
      tools={<GameRules game="expedition" />}
      end={e.phase === 'encounter' ? { label: 'Head home', banks: `The squad turns back now and brings home ${rewardText(broughtHome(e))}.`, onEnd: headNow } : undefined}
      bar={e.phase === 'crossroads' ? (
        <>
          <span className="grow" />
          <button onClick={headNow}>Head home</button>
          <button className="primary" onClick={() => step((x) => void pressOn(x, Math.random, force.units))}>Press on</button>
        </>
      ) : e.phase === 'done' ? (
        <>
          <span className="grow muted small">The expedition is over.</span>
          <button className="primary" onClick={record}>Bring the haul home</button>
        </>
      ) : undefined}
    >
        <div className="row small">
          <span className="grow">
            <b>{s.name}</b> · {e.phase === 'done' ? (e.finished ? 'made it all the way' : 'heading home') : `encounter ${Math.min(e.stage + 1, e.deck.length)} of ${e.deck.length}`}
            {' '}· squad: {e.squad.map(name).join(', ')}
          </span>
          <span data-tip="Bonus is added to every roll. Each failed roll raises the danger; pressing on rolls a D6 against it for an ambush.">
            Bonus <b>+{bonus}</b> · Danger <b>{e.danger}</b>
          </span>
        </div>
        <p className="small" style={{ margin: '0.5rem 0' }}>
          <span className="muted">Bringing home:</span> <b>{rewardText(broughtHome(e))}</b>
          {unhurt(e).length < EXPEDITION.squadMax && rewardText({ ...e.haul, xp: 0 }) !== 'nothing' && <span className="muted"> · found {rewardText({ ...e.haul, xp: 0 })}</span>}
        </p>
        {unhurt(e).length < EXPEDITION.squadMax && <CarryNote carrying={unhurt(e).length} why={carryWhy(e, name)} />}
        {e.log.length > 0 && (
          <ol className="small" style={{ paddingLeft: '1.2rem' }}>
            {e.log.map((l, i) => <li key={i}>{l}</li>)}
          </ol>
        )}
        {e.injuries.length > 0 && (
          <p className="small" style={{ color: 'var(--warn)' }}>
            {e.injuries.map((x) => `${name(x.unitId)}: ${x.scar ?? 'Comatose (sits out the next battle)'}`).join(' · ')}
          </p>
        )}
        {e.phase === 'encounter' && enc && (
          <div className="panel">
            <h3>{enc.title}</h3>
            <p>{enc.text}</p>
            {enc.choices.map((ch, i) => (
              <div key={i} className="row" style={{ marginTop: '0.4rem' }}>
                <button onClick={() => step((x) => void chooseOption(x, i, bonus))}>{ch.label}</button>
                <span className="muted small grow">
                  {ch.check ? `${checkText(ch.check)} · ${Math.round(checkOdds(ch.check, bonus) * 100)}%` : 'no roll'}
                  {/* What it adds to the haul brought home, at the squad's share, and what the squad finds when that's more. */}
                  {choiceGain(e, scaledReward(ch.reward, e.stage))}
                </span>
              </div>
            ))}
          </div>
        )}
        {e.phase === 'crossroads' && (
          <p className="small">
            {e.danger
              ? `Press on and roll a D6: on ${e.danger === 1 ? 'a 1' : e.danger >= 6 ? 'any roll' : `1–${e.danger}`} the squad is ambushed and a unit is scarred or left Comatose.`
              : 'No danger yet. Pressing on is safe.'}
            {' '}Rewards deeper in are worth more.
          </p>
        )}
    </GameFrame>
  );
}

/** Why fewer than a full squad's worth of units can carry: empty places in the squad, and who's hurt. */
function carryWhy(e: Expedition, name: (id: string) => string) {
  const empty = EXPEDITION.squadMax - e.squad.length;
  const hurt = e.squad.filter((id) => !unhurt(e).includes(id)).map(name);
  return [
    empty > 0 && `${e.squad.length} unit${e.squad.length > 1 ? 's' : ''} sent`,
    hurt.length > 0 && `${hurt.join(' and ')} ${hurt.length > 1 ? 'are' : 'is'} hurt and can't carry`,
  ].filter(Boolean).join('; ');
}

/** A choice's reward as it comes home, plus what's found when the squad can't carry it all. */
function choiceGain(e: Expedition, r: Parameters<typeof carried>[1]) {
  const home = rewardText(carried(e, r));
  if (home === 'nothing') return '';
  const found = rewardText({ ...r, xp: 0 });
  return unhurt(e).length < EXPEDITION.squadMax && found !== 'nothing' ? ` · ${home} home (of ${found} found)` : ` · ${home}`;
}
