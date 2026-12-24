import { useEffect, useState, type ReactNode } from 'react';
import type { Unit } from '../../model/types';
import { SHARD_TYPES } from '../../rules/downtimeData';
import { clearProblem, clearRubble, gradeName, levelDmg, reach, type Piece, type Tower, type TowerGun, type TrainingRun } from '../../rules/training';
import { act } from './act';
import { PieceActions, type MoveRule } from './PieceActions';
import { xpShown } from '../../rules/engine';
import { ShardBadge } from './ShardBadge';
import { buildOf } from '../../rules/training/buildView';
import { specsOf } from '../../rules/training/specs';
import { towerBrief, type Brief } from '../../rules/training/brief';
import { SpecChoice } from './TrainingBuild';
import { RoleBadge } from '../warpath/RoleBadge';
import { pieceChips, type Chip, type ChipTone } from './pieceView';

export interface PieceInfoProps {
  run: TrainingRun;
  piece: Piece;
  /** The crafted unit's datasheet and record (its trait and scar badges). */
  record?: Unit;
  onClose: () => void;
  /** After a level up or upgrade: the shell refreshes (and saves). */
  onChange: () => void;
  /** Start a Scout move or Ambush swap (the shell waits for a tap on the map). */
  onMove?: (rule: MoveRule) => void;
  /** More buttons for it (what it can be combined into here). */
  children?: ReactNode;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A weapon in one line: attacks, reach, damage a hit and its rules (the recipe book). */
export function gunLine(t: Tower, g: TowerGun): string {
  const rules = [g.ap ? `AP(${g.ap})` : '', g.blast > 1 ? `Blast(${g.blast})` : '', g.deadly > 1 ? `Deadly(${g.deadly})` : '', g.rending ? 'Rending' : '']
    .filter(Boolean).join(', ');
  const dmg = r1(Math.max(1, g.deadly) + levelDmg(t, g));
  const air = g.air && g.air !== 1 ? ` · ×${g.air} to flyers` : '';
  const only = g.only === 'air' ? ' · flyers only' : g.only === 'land' ? ' · walkers only' : '';
  return `${g.name}: ${r1(g.attacks)} attack${g.attacks === 1 ? '' : 's'}, ${g.melee ? 'melee' : `${r1(reach(t, g))} cells`}, ${dmg} dmg${rules ? ` · ${rules}` : ''}${air}${only}`;
}

/** A weapon's numbers in short, after its name: reach, attacks × damage, its rules. */
function gunStats(t: Tower, g: TowerGun): string {
  const rules = [g.ap ? `AP${g.ap}` : '', g.blast > 1 ? `Blast ${g.blast}` : '', g.deadly > 1 ? `Deadly ${g.deadly}` : '', g.rending ? 'Rending' : '']
    .filter(Boolean).join(' ');
  const dmg = r1(Math.max(1, g.deadly) + levelDmg(t, g));
  const air = g.air && g.air !== 1 ? ` · ×${g.air} vs flyers` : '';
  const only = g.only === 'air' ? ' · flyers only' : g.only === 'land' ? ' · walkers only' : '';
  return `${g.melee ? 'melee' : `${r1(reach(t, g))} cells`} · ${r1(g.attacks)}×${dmg} dmg${rules ? ` · ${rules}` : ''}${air}${only}`;
}

const TONE: Record<ChipTone, string> = {
  rule: '', trait: 'green', scar: 'red', good: 'green', bad: 'red', relic: 'gold', Common: '', Rare: 'red', Legendary: 'gold', Trophy: 'gold',
};

const chipKey = (c: Chip) => `${c.kind}|${c.name}`;

/** Tags that explain themselves: a tap opens one (one at a time, across the card) and says what it does under the row;
 *  `all` writes every one out instead. */
function Chips({ chips, open, onOpen, all }: { chips: Chip[]; open: string | null; onOpen: (k: string | null) => void; all: boolean }) {
  if (!chips.length) return null;
  if (all) {
    return (
      <div className="training-record">
        {chips.map((c) => (
          <div key={chipKey(c)} className="training-record-row"><span className={`tag ${TONE[c.tone]}`}>{c.name}</span><span className="muted">{c.text}</span></div>
        ))}
      </div>
    );
  }
  const shown = chips.find((c) => chipKey(c) === open);
  return (
    <>
      <div className="training-chips">
        {chips.map((c) => {
          const on = chipKey(c) === open;
          return (
            <button key={chipKey(c)} className={`tag ${TONE[c.tone]}${on ? ' on' : ''}`} aria-expanded={on} onClick={() => onOpen(on ? null : chipKey(c))}>
              {c.name}
            </button>
          );
        })}
      </div>
      {shown && <div className="training-chip-text"><b>{shown.name}</b> <span className="muted">({shown.kind.toLowerCase()}) · {shown.text}</span></div>}
    </>
  );
}

/** What a tapped tower or enemy does, how strong it is and what it is weak at, a line each. */
export function BriefLines({ brief }: { brief: Brief }) {
  return (
    <div className="training-brief">
      <div>{brief.does}</div>
      <div className="training-brief-strong">{brief.strong}</div>
      {brief.weak && <div className="training-brief-weak">{brief.weak}</div>}
    </div>
  );
}

/** What the selected piece is, in short: what it does, how strong it is, what it is weak at, and its buttons. More
 *  opens the rest: its signature and specialisations, its weapons each with their own rules, its live bonuses, then
 *  every other ability once, as a tag that explains itself on a tap. */
export function PieceInfo({ run, piece, record, onClose, onChange, onMove, children }: PieceInfoProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => { setOpen(null); setMore(false); }, [piece.id]);
  if (piece.kind === 'rubble') return <RubbleInfo run={run} id={piece.id} onClose={onClose} onChange={onChange} />;
  const unit = piece.kind === 'unit' ? piece : null;
  const built = piece.kind !== 'shard' ? buildOf(run).towers.find((x) => x.id === piece.id) : undefined;
  const chips = piece.kind !== 'shard' ? pieceChips(piece, record, built?.cards ?? []) : undefined;
  // Not yet specialised and not yet due: the two it will choose between, so it's plain what it can grow into.
  const specChips: Chip[] = unit && built && !built.spec && !built.specChoice
    ? specsOf(built.role).map((s) => ({ name: s.name, text: s.text, tone: 'rule', kind: 'Specialisation' }))
    : [];
  const count = (chips?.rest.length ?? 0) + Object.values(chips?.byGun ?? {}).flat().length + specChips.length;
  const cp = { open, onOpen: setOpen, all };
  return (
    <div className="panel training-info small">
      <div className="row">
        {piece.kind === 'shard' && <ShardBadge type={piece.type} grade={piece.grade} size={18} />}
        {piece.kind === 'default' && piece.slots.map(([t, g], i) => <ShardBadge key={i} type={t} grade={g} size={18} />)}
        <b className="grow">
          {piece.kind === 'shard' ? `${gradeName(piece.grade)} ${SHARD_TYPES[piece.type].name} Shard` : piece.name}
          {piece.kind === 'default' && <span className="muted"> · defence{piece.upgraded ? ' · upgraded' : ''}</span>}
          {unit && <span className="muted"> · Lv {unit.up}/{unit.cap}</span>}
        </b>
        <button className="ghost small training-info-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</button>
        <button className="ghost small" onClick={onClose} aria-label="Deselect">×</button>
      </div>
      <BriefLines brief={towerBrief(run, piece)} />
      {piece.kind === 'shard' && piece.draft && <div className="muted">From this draft: keep it or it crumbles.</div>}
      {built && <SpecChoice run={run} t={built} onChange={onChange} />}
      {piece.kind !== 'shard' && <PieceActions run={run} piece={piece} onChange={onChange} onMove={onMove} />}
      {children}
      {more && (
        <>
          {built?.role && <div className="training-info-role"><RoleBadge role={built.role} /> {unit && <span className="muted">{unit.category} · Tough {unit.tough}</span>}</div>}
          {built?.spec && <div><span className="muted">Specialised:</span> <b>{built.spec.name}</b> <span className="muted">· {built.spec.text}</span></div>}
          {specChips.length > 0 && (
            <div className="training-info-spec">
              <span className="muted">{built?.specLine?.replace(/^Specialises/, 'Specialises into one of these')}:</span>
              <Chips chips={specChips} {...cp} />
            </div>
          )}
          {piece.kind === 'default' && <div className="muted">A defence has no XP, levels, traits or relics.</div>}
          {piece.guns.length > 0 && <div className="training-info-head">Weapons</div>}
          {piece.guns.map((g, i) => (
            <div key={i} className="training-info-gun">
              <div><b>{g.name}</b> <span className="muted">{gunStats(piece, g)}</span></div>
              {chips?.byGun[g.name] && <Chips chips={chips.byGun[g.name]} {...cp} />}
            </div>
          ))}
          {built && built.live.length > 0 && <div className="training-build-live">{built.live.join(' · ')}</div>}
          {chips && chips.rest.length > 0 && (
            <>
              <div className="training-info-head">Abilities</div>
              <Chips chips={chips.rest} {...cp} />
            </>
          )}
          <div className="row training-info-foot">
            <span className="muted grow">Quality {piece.quality}+ · {piece.kills} kill{piece.kills === 1 ? '' : 's'} · {Math.round(piece.dealt)} dmg{unit ? ` · ${xpShown(unit.xp)} XP` : ''}</span>
            {count > 0 && <button className="ghost small" onClick={() => { setAll(!all); setOpen(null); }}>{all ? 'Tags only' : 'Explain all'}</button>}
          </div>
        </>
      )}
    </div>
  );
}

/** Selected rubble: what it is, and a Destroy button (a tap on the map only selects it, so none goes by mistake). */
function RubbleInfo({ run, id, onClose, onChange }: { run: TrainingRun; id: number; onClose: () => void; onChange: () => void }) {
  const why = clearProblem(run, id);
  return (
    <div className="panel training-info small">
      <div className="row">
        <b className="grow">Rubble</b>
        <button className="ghost small" onClick={onClose} aria-label="Deselect">×</button>
      </div>
      <div className="muted">It blocks walkers like any piece. Destroying it is free, between waves.</div>
      <div className="row">
        <button className="danger small" disabled={!!why} data-tip={why ?? undefined} onClick={() => { if (act(() => clearRubble(run, id), onChange)) onClose(); }}>Destroy</button>
      </div>
    </div>
  );
}
