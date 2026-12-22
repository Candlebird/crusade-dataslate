import { useStore } from '../model/store';
import type { Campaign } from '../model/types';
import { comingTonight, planNight, setComing, type NightTable, type TableKind } from '../rules/gameNight';
import { rng } from '../rules/hexmap';
import { currentRound, factionColor, factionName } from '../rules/nexus';
import { revealOrders, roundStart } from '../rules/orders';
import { href } from '../route';
import { useSealedOrders } from './NexusOrders';
import { pickTable } from './nightTable';
import { Panel } from './ui';

type SetC = (fn: (c: Campaign) => void) => void;

const KIND: Record<TableKind, string> = {
  pvp: 'Attack',
  standin: 'Attack (stand-in)',
  ai: 'Attack on an AI sector',
  guardian: 'Guardian fight',
  marauder: 'Marauder hunt',
  skirmish: 'Skirmish',
};

/**
 * The Game Night Planner: who's coming this round, and the evening's tables worked out from the revealed orders.
 * Players tick their own faction (`me`); the GM ticks anyone.
 */
export default function GameNightPanel({ c, setC, me, gm }: { c: Campaign; setC: SetC; me?: string; gm: boolean }) {
  const { state } = useStore();
  const { online, current, counting } = useSealedOrders(c);
  const round = currentRound(c);
  const coming = comingTonight(c);
  const attacks = current && counting.length ? revealOrders(roundStart(c, current.round), counting, current.round, state.forces).attacks : [];
  // Seeded by the round, so the missions don't change each time the page draws.
  const tables = planNight(c, state.forces, attacks, coming, rng(`${c.id}:night:${round}`));

  return (
    <div className="cols-2">
      <Panel id="campaign.night.coming" title={`Who's coming · round ${round}`} extra={<span className="muted small">{coming.length} of {c.factions.length}</span>}>
        <p className="muted small" style={{ marginTop: 0 }}>
          {me ? 'Tick your faction if you are coming to game night. ' : ''}The app then sets the evening's tables: the attacks from locked-in orders first, then marauder hunts and skirmishes for everyone else.
        </p>
        {c.factions.map((f) => (
          <label key={f.id} className="list-item small" style={{ cursor: gm || f.id === me ? 'pointer' : undefined }}
            data-tip={!gm && f.id !== me ? `Only ${f.name}'s player (or the GM) ticks this` : undefined}>
            <input type="checkbox" checked={coming.includes(f.id)} disabled={!gm && f.id !== me}
              onChange={(e) => setC((d) => setComing(d, f.id, e.target.checked))} />
            <span className="swatch" style={{ background: factionColor(c, f.id) }} />
            <span className="grow">{f.name}{f.player && <span className="muted"> · {f.player}</span>}</span>
          </label>
        ))}
        <p className="muted small">
          {!online ? 'Offline. Sign in to see attacks from sealed orders.'
            : !current ? 'No sealed orders open. Everyone coming plays marauders or skirmishes.'
            : !attacks.length ? 'No attacks locked in yet. Until there are, everyone plays marauders or skirmishes.'
            : `${attacks.length} attack${attacks.length === 1 ? '' : 's'} locked in this round.`}
        </p>
      </Panel>
      <Panel id="campaign.night.tables" title="Tonight's tables" extra={<span className="muted small">{tables.length} table{tables.length === 1 ? '' : 's'}</span>}>
        {tables.length === 0 && <p className="muted small">Tick who's coming to see the tables.</p>}
        {tables.map((t, i) => <TableRow key={i} c={c} t={t} n={i + 1} />)}
      </Panel>
    </div>
  );
}

function TableRow({ c, t, n }: { c: Campaign; t: NightTable; n: number }) {
  const sector = c.sectors.find((s) => s.id === t.sectorId);
  const who = t.factions.map((id) => factionName(c, id)).join(' vs ');
  return (
    <div className="list-item small" style={{ alignItems: 'flex-start' }}>
      <span className="muted">#{n}</span>
      <span className="grow">
        <b>{KIND[t.kind]}</b>{t.forceIds && <span className="tag" style={{ marginLeft: 4 }}>Muster</span>}{t.big && <span className="tag red" style={{ marginLeft: 4 }} data-tip="The mustered armies are over the Supply limit together: a big game, on a bigger table">Big</span>}{t.raid && <span className="tag red" style={{ marginLeft: 4 }}>Raid</span>}{sector && <> at <a href={href.campaign('map', sector.id)}>{sector.name}</a></>}: {who}{t.foe && <> vs <b>{t.foe}</b></>}
        <br />
        <span className="muted">{t.points} pts · <a href={href.missions()} data-tip={t.mission.summary}>{t.mission.name}</a></span>
        {t.notes.map((x) => <div key={x} className="muted">· {x}</div>)}
      </span>
      <a className="btn" href={href.night()} onClick={() => pickTable({ table: t, campaignId: c.id, round: currentRound(c), no: n })} data-tip="Set this table up in the battle tracker, filled in">Start</a>
    </div>
  );
}
