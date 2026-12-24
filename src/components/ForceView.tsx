import { useWaiting } from './useWaiting';
import { claims } from '../rules/tracker';
import { useEffect, useState, type CSSProperties } from 'react';
import { useStore } from '../model/store';
import { useCloud } from '../cloud/CloudSync';
import { exportForce, readImageAsDataUrl } from '../model/io';
import { uid } from '../model/factory';
import { battlePoints, forceTotals, levelForXp, pendingLevels, relicBearer, validateUnit } from '../rules/engine';
import { carryProblem, equipRelic, sendRelic, vaultOf } from '../rules/relicVault';
import { forceArmyUrl } from '../armyforge/book';
import { go, href } from '../route';
import AddUnitModal from './AddUnitModal';
import SpendShop from './SpendShop';
import RoundIncome, { ClaimAll } from './RoundIncome';
import DowntimePanel from './DowntimePanel';
import ZoneFight, { useZoneBattles, useZoneSave } from './ZoneFight';
import { practiceBattle, practiceId } from '../rules/zone/practice';
import type { TrackedBattle } from '../rules/tracker';
import { LEDGER_RECENT, LedgerTable } from './Ledger';
import type { Force } from '../model/types';
import { CATEGORIES, type Category } from '../rules/data';
import { NEXUS_DETACHMENTS, unitsUsed, emptyNexus, factionName, homeOf, unlockedTables } from '../rules/nexus';
import { factionForces } from '../rules/detachments';
import { nowIso } from '../model/factory';
import { claimableRounds } from '../rules/rounds';
import { RESULT_LABEL, unitName } from '../rules/battle';
import { listTotals, newList } from '../rules/lists';
import { matchesTags, tagsIn, unitTags } from '../model/tags';
import { TagFilter, UnitTags, WornTag } from './Tags';
import { Panel, Stepper, TextArea, TextField, XpBar, confirmAction, toast } from './ui';
import { EditModeButton, EditModeNotice, Fixed, isTheirs, TheirForceNotice, useEditMode, useTheirs } from './editMode';
import { localDate } from '../model/date';
import { EmblemButton } from './Emblem';
import { defaultEmblem, emblemLayers } from '../model/emblem';
import { Icon } from './Icon';
import { UNIT_SORTS, findUnits, sortUnits, weaponsLine, xpLine, type UnitSort } from './unitList';
import UndoReport from './UndoReport';
import { capFor, fieldCap, heldOver, isLean } from '../rules/fieldCap';
import { FIELD_CAP } from '../rules/nexusData';

/** Hands the force to another player on the campaign, e.g. when you've been looking after their army. */
function TransferForce({ f }: { f: Force }) {
  const cloud = useCloud();
  const others = cloud.players.filter((e) => e !== cloud.email);
  const [picked, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  if (!others.length) return null;
  const to = others.includes(picked) ? picked : others[0];
  return (
    <div className="row" style={{ marginBottom: '0.75rem' }}>
      <select value={to} onChange={(e) => setTo(e.target.value)}>
        {others.map((e) => <option key={e} value={e}>{cloud.nameOf(e)}</option>)}
      </select>
      <button
        disabled={busy || cloud.status !== 'synced'}
        onClick={async () => {
          if (!window.confirm(`Hand "${f.name}" over to ${cloud.nameOf(to)}? They become its owner and you can only view it.`)) return;
          setBusy(true);
          try {
            await cloud.transfer(f.id, to);
            toast(`${f.name} now belongs to ${cloud.nameOf(to)}.`);
          } catch (err) {
            toast(`Couldn't hand it over: ${err instanceof Error ? err.message : String(err)}`, 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        Transfer to player
      </button>
    </div>
  );
}

/** More units than this and the list gets its search and order controls. */
const LONG_LIST = 8;
/** Level-up buttons shown at the top of a long list; the rest are found in the list, which sorts them first. */
const LEVEL_CHIPS = 6;

export default function ForceView({ forceId }: { forceId: string }) {
  const { state, update, updateForce } = useStore();
  const cloud = useCloud();
  const [adding, setAdding] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [more, setMore] = useState(false);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<UnitSort>('added');
  const [practice, setPractice] = useState<TrackedBattle | null>(null);
  const zoneOn = useZoneBattles();
  const practiceSave = useZoneSave(practiceId(forceId));
  const f = state.forces.find((x) => x.id === forceId);
  const { edit, nexus: locks } = useEditMode(f);
  const { waiting } = useWaiting();
  const theirs = useTheirs(f);
  /** Another player's, even while the GM is fixing it: its rewards, games and ownership stay theirs. */
  const other = isTheirs(f, cloud.email);
  // A force without an emblem (an old save or an imported file) gets its default one, so it shows on the war map too.
  const needsEmblem = !!f && !other && !emblemLayers(f.emblem);
  useEffect(() => {
    if (needsEmblem) updateForce(forceId, (d) => void (d.emblem = defaultEmblem(forceId)));
  }, [needsEmblem, forceId, updateForce]);
  if (!f) return <NotShown what="force" />;

  const s = state.settings;
  const armyUrl = forceArmyUrl(f, state.books);
  const t = forceTotals(f, s);
  const set = (fn: Parameters<typeof updateForce>[1]) => updateForce(f.id, fn);
  const listed = f.units.filter((u) => showRemoved || u.status !== 'removed');
  // A long list gets a search box and a choice of order.
  const long = listed.length > LONG_LIST;
  const tagged = listed.filter((u) => matchesTags(unitTags(u, state.books), tagFilter));
  const units = long ? sortUnits(findUnits(tagged, query), sort) : tagged;
  const removedCount = f.units.filter((u) => u.status === 'removed').length;
  const levelling = f.units.filter((u) => pendingLevels(u) > 0);
  // Round income waiting for this force's faction: shown at the top, so it isn't missed at the bottom of the page.
  const c = state.campaign;
  const n = f.nexus;
  const inCampaign = !!c && !!n && c.factions.some((x) => x.id === n.factionId);
  // Units that already fought this round (patrol, Expedition, task): they fight Battle-Worn until the round ends.
  const worn = new Set(unitsUsed(f, c));
  // A finished battle this force still has rewards from: the button claims those, instead of a blank report to fill in again.
  const claim = (() => {
    for (const b of other || !f ? [] : [...waiting].reverse()) {
      const done = claims(b, state.forces);
      const side = b.sides.find((x) => !x.ai && x.forceId === f.id && !(x.id in done));
      if (side) return { battle: b.id, side: side.id, name: b.mission.name };
    }
    return undefined;
  })();
  const toClaim = !other && c && n && inCampaign ? claimableRounds(c, n, state.forces) : [];
  // One gold button on the page: the first thing waiting, or Record battle when nothing is. Claim all (round income) is gold itself.
  const toLevel = theirs ? [] : levelling;
  const chips = long ? toLevel.slice(0, LEVEL_CHIPS) : toLevel;
  const gold = toClaim.length > 0 ? 'income' : claim ? 'claim' : toLevel.length > 0 ? 'level' : 'record';

  const addLedger = (label: string, rp: number, supply: number) =>
    set((d) => void d.ledger.push({ id: uid(), date: localDate(), label, rp, supply }));

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><a href={href.forces()}>Forces</a> / Order of Battle</div>
          <h1 className="with-emblem">
            <EmblemButton emblem={f.emblem} fallback={defaultEmblem(f.id)} readOnly={theirs} title="Emblem"
              onChange={(e) => set((d) => void (d.emblem = e ?? defaultEmblem(f.id)))}>
              <p className="muted small" style={{ margin: 0 }}>
                {theirs ? `Only ${cloud.nameOf(f.owner)} can change this force's emblem.` : 'Stands for the force on the war map.'}
              </p>
            </EmblemButton>
            {f.name}
          </h1>
          {inCampaign && (
            <div className="muted small" data-tip={`A force's Supply limit can grow further each round. Supply past that goes to the faction bank.${isLean(f) ? `
Lean: fielding ${FIELD_CAP.lean} pts or less, it moves ${FIELD_CAP.leanMove} more hex${FIELD_CAP.leanMove === 1 ? '' : 'es'}.` : ''}`}>
              Supply limit {t.supplyLimit}, can grow to {capFor(c, f)}
              {heldOver(c, f) ? ` (held over this round's ${fieldCap(c)}: grows no more until that passes it)` : ''}
              {isLean(f) ? ' · Lean' : ''}
            </div>
          )}
        </div>
        <div className="row">
          {!theirs && <button className={gold === 'record' ? 'primary' : undefined} onClick={() => go(href.battle(f.id))}><Icon name="g:crossed-swords" /> Record battle</button>}
          {/* A Nexus Wars force raises its units at its planets (Production, in the Nexus Wars panel); adding one here skips the bank. */}
          {edit && <button onClick={() => setAdding(true)}>+ Add unit</button>}
          {/* While edit mode is on, the way out of it stays in sight. */}
          {!other && locks && edit && <EditModeButton f={f} />}
          <button aria-expanded={more} onClick={() => setMore(!more)}>More <Icon name={more ? 'l:chevron-down' : 'l:chevron-right'} /></button>
          {more && (
            <>
              {armyUrl && <a className="btn" href={armyUrl} target="_blank" rel="noreferrer">Army Forge <Icon name="l:external-link" /></a>}
              {zoneOn && !other && (
                <button disabled={!f.units.some((u) => u.status === 'active')} onClick={() => setPractice(practiceBattle(f, state.books, s, state.campaign))}
                  data-tip="A zone battle against Void Echoes of about the same points. Nothing is lost and nothing is earned">
                  <Icon name="g:archery-target" /> {practiceSave ? 'Resume practice' : 'Practice'}</button>
              )}
              {!cloud.isGm && f.units.some((u) => u.status === 'active') && (
                <a className="btn" href={href.playtest(f.id)} data-tip="Play this army in any mode on a copy, to help check the balance: nothing is saved to the force, and the GM sees your games as playtests"><Icon name="g:test-tubes" /> Playtest</a>
              )}
              {cloud.isGm && (
                <>
                  <a className="btn" href={href.review('games', f.id)} data-tip="GM: this force's finished games, next to the bot playing its units"><Icon name="g:eyeball" /> Review games</a>
                  <a className="btn" href={href.review('sandbox', f.id)} data-tip="GM: play this force in any mode on a copy; nothing is saved"><Icon name="g:test-tubes" /> Sandbox</a>
                </>
              )}
              {!other && !(locks && edit) && <EditModeButton f={f} />}
            </>
          )}
        </div>
      </div>

      {!other && <EditModeNotice f={f} />}

      <TheirForceNotice f={f} />

      {(toClaim.length > 0 || claim || toLevel.length > 0) && (
        <div className="panel notice">
          <div className="panel-title">
            <h3><Icon name="g:upgrade" /> Waiting on you</h3>
          </div>
          {toClaim.length > 0 && c && (
            <div className="list-item">
              <span className="grow">
                <b>Round income</b>{' '}
                <span className="muted small">ready for {toClaim.length === 1 ? `round ${toClaim[0].round}` : `${toClaim.length} rounds`}</span>
              </span>
              <ClaimAll force={f} c={c} onPick={() => setClaiming(true)} />
              <button onClick={() => setClaiming(true)}>Choose…</button>
            </div>
          )}
          {claim && (
            <div className="list-item">
              <span className="grow">
                <b>Battle rewards</b>{' '}
                <span className="muted small">from {claim.name}</span>
              </span>
              <a className={`btn${gold === 'claim' ? ' primary' : ''}`} href={href.battle(f.id, claim.battle, claim.side)} data-tip={`Filled in from ${claim.name}`}><Icon name="g:crossed-swords" /> Claim battle rewards</a>
            </div>
          )}
          {toLevel.length > 0 && (
            <div className="list-item level-ups">
              <span className="grow"><b>Level up</b> <span className="muted small">pick a unit's upgrades</span></span>
              <span className="level-chips">
                {chips.map((u, i) => {
                  const k = pendingLevels(u);
                  return (
                    <a key={u.id} className={`btn${gold === 'level' && i === 0 ? ' primary' : ''}`} href={href.unit(f.id, u.id)}
                      aria-label={`Level up ${unitName(u)}: ${k} upgrade${k > 1 ? 's' : ''} to pick`}>
                      {unitName(u)} <span className="level-n">{k}</span>
                    </a>
                  );
                })}
                {toLevel.length > chips.length && (
                  <button onClick={() => {
                    // Nothing may hide them: no search or tags, and the list unfolded.
                    setSort('level');
                    setQuery('');
                    setTagFilter([]);
                    const box = document.getElementById('force-units');
                    box?.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
                    box?.scrollIntoView({ block: 'start' });
                  }}>+{toLevel.length - chips.length} more in the list</button>
                )}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="panel force-totals">
        <div className="stats" style={{ marginTop: 0 }}>
          <div className={`stat${t.pointsUsed > t.supplyLimit ? ' over' : ''}`}><b>{t.pointsUsed} / {t.supplyLimit}</b><span>Points / Supply limit</span></div>
          <div className="stat"><b>{t.activeUnits}</b><span>Units</span></div>
          <div className="stat"><b>{t.rp}</b><span>Requisition</span></div>
          <div className="stat"><b>{t.bp}</b><span>Battle points</span></div>
          <div className="stat"><b>{f.umbraShards}</b><span>Umbra shards</span></div>
        </div>
        {t.pointsUsed > t.supplyLimit && (
          <ul className="issues" style={{ marginTop: '0.75rem' }}>
            <li className="error">{t.pointsUsed - t.supplyLimit} pts over the Supply limit.</li>
          </ul>
        )}
      </div>

      <div className="cols-main">
        <div>
          <Panel
            id="force.units"
            domId="force-units"
            title="Order of Battle"
            empty={!listed.length && <>No units yet. {edit ? <button onClick={() => setAdding(true)}>+ Add the first one</button> : <>Produce them at your planets, on the <a href={href.campaign('map', 'faction')}>War page</a>.</>}</>}
            extra={removedCount > 0 && (
              <label className="row small muted">
                <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} />
                Show {removedCount} fallen
              </label>
            )}
          >
            {long && (
              <div className="unit-find">
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a unit, rule or weapon" aria-label="Find a unit" />
                <label className="row small muted">
                  Order
                  <select value={sort} onChange={(e) => setSort(e.target.value as UnitSort)}>
                    {Object.entries(UNIT_SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
              </div>
            )}
            <TagFilter tags={tagsIn(listed.map((u) => unitTags(u, state.books)))} value={tagFilter} onChange={setTagFilter} />
            {units.length === 0 ? (
              <div className="empty">No unit matches. Clear the search or the tags.</div>
            ) : (
              <ul className="unit-rows">
                {units.map((u) => {
                  const issues = validateUnit(u).filter((i) => i.level !== 'info');
                  return (
                    <li key={u.id} className={u.status === 'removed' ? 'removed' : undefined}>
                      <div className="unit-row-head">
                        {/* The link covers the whole row (styles.css), so a tap anywhere opens the sheet. */}
                        <a className="unit-row-link" href={href.unit(f.id, u.id)}>
                          <b>{u.name || u.unitType}</b>
                          {u.name && <span className="muted small"> {u.unitType}</span>}
                        </a>
                        <span className="unit-row-pts">{u.points} pts</span>
                      </div>
                      {/* The essentials, so picking a unit doesn't take opening every sheet. */}
                      <div className="unit-row-stats">
                        <span><b>Q{u.quality}+ D{u.defense}+</b>{u.size > 1 && ` · ${u.size} models`}{u.tough > 1 && ` · Tough ${u.tough}`}</span>
                        {u.weapons.length > 0 && <span className="unit-row-arms muted">{weaponsLine(u.weapons)}</span>}
                      </div>
                      <div className="unit-row-line small muted">
                        <span>{u.category} · Lvl {levelForXp(u.xp)} · {xpLine(u.xp)} · {battlePoints(u, s)} BP</span>
                        <XpBar xp={u.xp} mini />
                        {pendingLevels(u) > 0 && <span className="tag next" data-tip="Level-ups waiting to be picked"><Icon name="g:upgrade" /> Level up</span>}
                        {u.status === 'comatose' && <span className="tag cyan">Comatose</span>}
                        {u.status === 'removed' && <span className="tag red">Fallen</span>}
                        {u.status === 'active' && worn.has(u.id) && <WornTag />}
                        {u.scars.length > 0 && <span className="tag red">{u.scars.length} scar{u.scars.length > 1 ? 's' : ''}</span>}
                        {issues.length > 0 && <span className="tag warn" data-tip={issues.map((i) => i.text).join('\n')}><Icon name="g:hazard-sign" /> {issues.length}</span>}
                        <UnitTags unit={u} editable={false} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          {!other && f.units.length > 0 && <DowntimePanel f={f} />}

          <Panel
            id="force.lists"
            title="Battle lists"
            fold={(f.lists?.length ?? 0) > 5}
            empty={!f.lists?.length && 'No lists yet. A list prints the units you pick for one game.'}
            extra={!theirs && (
              <button
                onClick={() => {
                  const l = newList(f, uid());
                  set((d) => void (d.lists = [...(d.lists ?? []), l]));
                  go(href.list(f.id, l.id));
                }}
              >
                + New list
              </button>
            )}
          >
            {f.lists?.map((l) => {
                const lt = listTotals(f, l, s);
                return (
                  <div key={l.id} className="list-item">
                    <a className="grow" href={href.list(f.id, l.id)}><b>{l.name}</b></a>
                    <span className={`small ${lt.points > l.pointsLimit ? 'tag red' : 'muted'}`}>{lt.points} / {l.pointsLimit} pts · {lt.units} units</span>
                  </div>
                );
            })}
          </Panel>

          <Panel
            id="force.ledger"
            title="Requisition ledger"
            empty={!f.ledger.length && `No entries. Starting Supply limit is ${f.startingSupply}.`}
            extra={!theirs && (
              <div className="row">
                <button onClick={() => setShopping(true)}>Spend…</button>
                {edit && <button onClick={() => addLedger('Battle reward', 1, 0)}>+1 RP</button>}
                {edit && <button onClick={() => addLedger('Adjustment', 0, 0)}>+ Entry</button>}
              </div>
            )}
          >
            <LedgerTable f={f} edit={edit} set={set} limit={LEDGER_RECENT} />
            {f.ledger.length > LEDGER_RECENT && (
              <div className="row ledger-all"><a href={href.ledger(f.id)}>See all {f.ledger.length} entries</a></div>
            )}
          </Panel>

          <Panel
            id="force.log"
            title="Battle log"
            fold={(f.battleLog?.length ?? 0) > 3}
            empty={!f.battleLog?.length && <>No battles yet.{!theirs && <> <a href={href.battle(f.id)}>Record one</a> after your next game.</>}</>}
            extra={<span className="muted small">{f.wins} win{f.wins === 1 ? '' : 's'} in {f.battles} battle{f.battles === 1 ? '' : 's'}</span>}
          >
            {[...(f.battleLog ?? [])].reverse().map((b) => (
                <details key={b.id} className="list-item" style={{ display: 'block' }}>
                  <summary className="row">
                    <span className={`tag ${b.result === 'win' ? 'green' : b.result === 'loss' ? 'red' : 'gold'}`}>{RESULT_LABEL[b.result]}</span>
                    <b>vs {b.opponent || 'unknown'}{b.vsAi ? ' (AI)' : ''}</b>
                    {b.sectorName && <span className="tag cyan">{b.sectorName}</span>}
                    <span className="muted small">{b.date} · {b.myBp} vs {b.oppBp} BP{b.agendas.length ? ` · ${b.agendas.join(', ')}` : ''}</span>
                  </summary>
                  <ul className="small">{b.summary.map((line, i) => <li key={i}>{line}</li>)}</ul>
                  {b.notes && <p className="small muted">{b.notes}</p>}
                  {!theirs && <UndoReport force={f} recordId={b.id} />}
                </details>
            ))}
          </Panel>
        </div>

        <div>
          <Panel id="force.details" title="Force details" h={3} collapsed lead={<ForceImage image={f.image} readOnly={theirs} onChange={(img) => set((d) => void (d.image = img))} />}>
            <div className="fields" style={{ marginTop: '0.75rem' }}>
              {theirs ? (
                <>
                  <label className="field span-all">Name<Fixed>{f.name}</Fixed></label>
                  <label className="field span-all">Faction<Fixed>{f.faction || '—'}</Fixed></label>
                  <label className="field span-all">Player<Fixed>{f.player || '—'}</Fixed></label>
                </>
              ) : (
                <>
                  <label className="field span-all">Name<TextField value={f.name} onCommit={(v) => set((d) => void (d.name = v))} /></label>
                  <label className="field span-all">Faction<TextField value={f.faction} onCommit={(v) => set((d) => void (d.faction = v))} /></label>
                  <label className="field span-all">
                    Army Forge link
                    <TextField value={f.armyLink ?? ''} placeholder={armyUrl ?? 'Paste the army or list link'} onCommit={(v) => set((d) => void (d.armyLink = v.trim() || undefined))} />
                  </label>
                  <label className="field span-all">Player<TextField value={f.player} onCommit={(v) => set((d) => void (d.player = v))} /></label>
                </>
              )}
              {edit ? (
                <>
                  <label className="field span-all">Starting supply<Stepper value={f.startingSupply} step={50} min={0} onChange={(n) => set((d) => void (d.startingSupply = n))} /></label>
                  <label className="field">Battles<Stepper value={f.battles} min={0} onChange={(n) => set((d) => void (d.battles = n))} /></label>
                  <label className="field">Wins<Stepper value={f.wins} min={0} onChange={(n) => set((d) => void (d.wins = n))} /></label>
                  <label className="field span-all">Umbra shards<Stepper value={f.umbraShards} min={0} onChange={(n) => set((d) => void (d.umbraShards = n))} /></label>
                </>
              ) : (
                <>
                  <label className="field span-all">Starting supply<Fixed>{f.startingSupply}</Fixed></label>
                  <label className="field">Battles<Fixed>{f.battles}</Fixed></label>
                  <label className="field">Wins<Fixed>{f.wins}</Fixed></label>
                  <label className="field span-all">Umbra shards<Fixed>{f.umbraShards}</Fixed></label>
                </>
              )}
              {theirs
                ? f.description && <div className="span-all"><span className="small muted">Description / lore</span><p style={{ whiteSpace: 'pre-wrap', margin: '0.25rem 0 0' }}>{f.description}</p></div>
                : <label className="field span-all">Description / lore<TextArea rows={5} value={f.description} onCommit={(v) => set((d) => void (d.description = v))} /></label>}
            </div>
          </Panel>
          <RelicVault f={f} readOnly={theirs} />
          <NexusPanel f={f} onShop={() => setShopping(true)} />
          {other ? <div className="panel"><button onClick={() => exportForce(f)}>Export force file</button></div> : <div className="panel">
            <div className="panel-title"><h3>Manage force</h3></div>
            <div className="row" style={{ marginBottom: '0.5rem' }}>
              <button onClick={() => exportForce(f)} data-tip="A file with this force and its units, to back it up or import it on another device">Export force file</button>
            </div>
            {cloud.email && f.owner === cloud.email && <TransferForce f={f} />}
            <button
              className="danger"
              onClick={() => {
                if (!window.confirm(`Delete "${f.name}" and all its units${f.owner && cloud.email ? ' for every player' : ''}? Export it first to keep a copy.`)) return;
                update((d) => void (d.forces = d.forces.filter((x) => x.id !== f.id)));
                toast(`Deleted ${f.name}.`);
                go(href.forces());
              }}
            >
              Delete force
            </button>
          </div>}
        </div>
      </div>

      {claiming && c && <RoundIncome force={f} c={c} onClose={() => setClaiming(false)} />}
      {practice && (
        <ZoneFight id={practiceId(f.id)} title={`${f.name}: practice`} tracked={practice} ctx={{ kind: 'practice', forceId: f.id }} modes={['command', 'quick']} practice
          onApply={() => undefined} onClose={() => setPractice(null)} />
      )}
      {shopping && <SpendShop force={f} onClose={() => setShopping(false)} />}
      {adding && (
        <AddUnitModal
          budget={t.supplyLimit - t.pointsUsed}
          onClose={() => setAdding(false)}
          onAdd={(newUnits) => {
            set((d) => void d.units.push(...newUnits));
            setAdding(false);
            toast(`Added ${newUnits.length} unit(s).`);
            if (newUnits.length === 1) go(href.unit(f.id, newUnits[0].id));
          }}
        />
      )}
    </>
  );
}

/** Producing new units at one of the faction's planets, paid from its bank (Nexus Wars). */
/** Relics none of the force's units carry: give one to any unit with room, or stow one from a unit's sheet. */
function RelicVault({ f, readOnly }: { f: Force; readOnly: boolean }) {
  const { state, update, updateForce } = useStore();
  const cloud = useCloud();
  const vault = vaultOf(f);
  // The player's other forces: a stored relic can move to their vaults (another player's force can't be changed from here).
  const mine = state.forces.filter((x) => x.id !== f.id && !isTheirs(x, cloud.email));
  const send = (relicId: string, toId: string) =>
    update((d) => {
      const from = d.forces.find((x) => x.id === f.id);
      const to = d.forces.find((x) => x.id === toId);
      if (!from || !to || !sendRelic(from, to, relicId, localDate())) return;
      from.updatedAt = to.updatedAt = nowIso();
    });
  const carried = f.units.filter((u) => u.status !== 'removed' && u.relics.length);
  if (!vault.length && !carried.length) return null;
  const bearers = f.units.filter((u) => u.status !== 'removed' && relicBearer(u));
  return (
    <Panel id="force.vault" title="Relic vault" h={3} extra={<span className="muted small">{vault.length} stored</span>} fold={vault.length > 5}
      empty={!vault.length && 'Empty. "To vault" on a unit’s relic stores it here.'}>
      {vault.map((r) => (
        <div key={r.id} className="list-item vault-item">
          <div className="grow">
            <b>{r.name}</b> <span className="tag gold">{r.tier}</span>
            {r.profile && <div className="muted small">{r.profile}</div>}
          </div>
          {!readOnly && (
            <div className="vault-moves">
              <select value="" aria-label={`Give ${r.name} to`} onChange={(e) => e.target.value && updateForce(f.id, (d) => void equipRelic(d, e.target.value, r.id))}>
                <option value="">Give to…</option>
                {bearers.map((u) => {
                  const why = carryProblem(u, r);
                  return <option key={u.id} value={u.id} disabled={!!why} title={why}>{unitName(u)}{why ? ` - ${why}` : ''}</option>;
                })}
              </select>
              {mine.length > 0 && (
                <select value="" aria-label={`Send ${r.name} to another force`} title="Moves it to that force's relic vault"
                  onChange={(e) => e.target.value && send(r.id, e.target.value)}>
                  <option value="">Send to force…</option>
                  {mine.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              )}
            </div>
          )}
        </div>
      ))}
      {carried.length > 0 && (
        <p className="muted small">Carried: {carried.map((u) => `${unitName(u)} (${u.relics.map((r) => r.name).join(', ')})`).join('; ')}.</p>
      )}
    </Panel>
  );
}

/**
 * A force's or unit's picture with its change/remove buttons. With no picture it is just an "Add picture" button, so an
 * empty sheet doesn't spend half the column on a placeholder; read-only, it shows the picture if there is one.
 */
export function ForceImage({ image, onChange, readOnly }: { image?: string; onChange: (img: string | undefined) => void; readOnly?: boolean }) {
  if (readOnly) return image ? <img className="portrait" src={image} alt="" /> : null;
  return (
    <div>
      {image && <img className="portrait" src={image} alt="" />}
      <div className="row" style={image ? { marginTop: '0.4rem' } : undefined}>
        <label className="btn" style={{ cursor: 'pointer' }}>
          <Icon name="g:holy-symbol" /> {image ? 'Change picture' : 'Add picture'}
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                onChange(await readImageAsDataUrl(file));
              } catch (err) {
                toast(err instanceof Error ? err.message : String(err), 'error');
              }
            }}
          />
        </label>
        {image && <button className="ghost" onClick={() => onChange(undefined)}>Remove</button>}
      </div>
    </div>
  );
}

function NexusPanel({ f, onShop }: { f: Force; onShop: () => void }) {
  const { state, updateForce } = useStore();
  const c = state.campaign;
  const set = (fn: Parameters<typeof updateForce>[1]) => updateForce(f.id, fn);
  const { edit, theirs } = useEditMode(f);
  const n = f.nexus;
  const faction = n && c?.factions.find((x) => x.id === n.factionId);
  const home = c && n ? homeOf(c, n.factionId) : undefined;
  const researchHome = home?.benefit === 'researchStation';

  return (
    <Panel id="force.nexus" title="Nexus Wars" h={3} className="nexus-box" style={{ '--fc': faction?.color } as CSSProperties} extra={!theirs && <button onClick={onShop}>Spend</button>}>
      {!c ? (
        <>
          <p className="muted small">No campaign loaded. <a href={href.campaign()}>Import or start one</a> to link a faction.</p>
        </>
      ) : (
        <div className="fields">
          <label className="field span-all">
            Campaign faction
            {!edit && faction ? <Fixed>{faction.name}</Fixed> : <select value={n?.factionId ?? ''} onChange={(e) => {
              const id = e.target.value;
              // Joining a faction that already has a force makes this one a detachment: its Supply comes from the others.
              const detachment = !!id && factionForces(state.forces, id).some((x) => x.id !== f.id);
              const zero = detachment && f.startingSupply !== NEXUS_DETACHMENTS.startingSupply;
              if (zero && !confirmAction(`${factionName(c, id)} already has a force, so ${f.name} becomes a detachment. Its Starting Supply drops from ${f.startingSupply} to ${NEXUS_DETACHMENTS.startingSupply}; reorganise detachments to give it Supply, shards and units. Link it?`)) return;
              // Unlinking throws the war record away, so say what goes.
              if (!id && n && !confirmAction(`Take ${f.name} out of ${faction ? `${faction.name}'s` : 'its faction\'s'} war? It loses its faction link, trait tokens, bonuses waiting for the next match, unlocked Nexus tables${n.run ? ', the Expedition under way' : ''} and its record of this round's jobs and claimed income.${n.forged?.length ? ` The ${n.forged.length === 1 ? `${n.forged[0]} relic` : `${n.forged.length} relics (${n.forged.join(', ')})`} forged and not yet taken from the shop ${n.forged.length === 1 ? 'is' : 'are'} lost too.` : ''} Linking it again starts from nothing.`)) return;
              set((d) => {
                if (!id) d.nexus = undefined;
                else if (d.nexus) d.nexus.factionId = id;
                else d.nexus = emptyNexus(id);
                if (zero) d.startingSupply = NEXUS_DETACHMENTS.startingSupply;
              });
            }}>
              <option value="">Not linked</option>
              {c.factions.map((x) => <option key={x.id} value={x.id}>{x.name}{x.player ? ` (${x.player})` : ''}</option>)}
            </select>}
          </label>
          {n && !faction && <p className="span-all small" style={{ color: 'var(--warn)', margin: 0 }}>This faction isn't in the loaded campaign.</p>}
          {n && faction && (
            <>
              <p className="span-all small muted" style={{ margin: 0 }}>
                Income, the faction bank, detachments, production and heroes for hire are on the <a href={href.campaign('map', 'faction')}>War page</a>.
              </p>
              {researchHome && (
                <label className="field span-all">
                  Research Station: permanent table
                  <select value={n.permanentTables[0] ?? ''} onChange={(e) => set((d) => void (d.nexus!.permanentTables = e.target.value ? [e.target.value as Category] : []))}>
                    <option value="">— choose —</option>
                    {CATEGORIES.map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                </label>
              )}
              <div className="span-all small">
                <span className="muted">Unlocked Nexus tables: </span>
                {unlockedTables(n).length ? unlockedTables(n).join(', ') : 'none'}
                {n.tempTables === 'all' || n.tempTables.length ? <span className="muted"> (temporary ones last until your next income)</span> : null}
              </div>
              <label className="field span-all">
                Trait tokens
                {edit ? <Stepper value={n.traitTokens} min={0} onChange={(v) => set((d) => void (d.nexus!.traitTokens = v))} /> : <Fixed>{n.traitTokens}</Fixed>}
              </label>
              <div className="span-all small">
                <div className="muted">Pending for next match</div>
                {n.pending.length === 0 ? <span className="muted">Nothing.</span> : n.pending.map((p, i) => (
                  <div key={i} className="row">
                    <span className="grow">{p}</span>
                    {edit && <button className="ghost icon" aria-label="Remove" onClick={() => set((d) => void d.nexus!.pending.splice(i, 1))}><Icon name="l:x" /></button>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}

/** A shared link to something that isn't here: say why it can't be shown, rather than only that there is nothing. */
export function NotShown({ what }: { what: 'force' | 'unit' }) {
  const cloud = useCloud();
  if (cloud.status === 'loading' || cloud.status === 'syncing') return <div className="panel empty">Loading…</div>;
  if (cloud.status === 'signed-out') return (
    <div className="panel empty">
      <p>Sign in to see this {what}.</p>
      <button type="button" className="primary" onClick={cloud.signIn}>Sign in</button>
    </div>
  );
  return (
    <div className="panel empty">
      {cloud.status === 'not-member' ? `Your account hasn't been let into the group yet, so this ${what} can't be shown.` : what === 'force' ? 'Force not found.' : 'Unit not found.'}
      {' '}<a href={href.forces()}>Back to forces</a>
    </div>
  );
}
