import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { nowIso, uid } from '../model/factory';
import { useStore } from '../model/store';
import { readImageAsDataUrl } from '../model/io';
import type { Campaign, CampaignEvent, Force, Marauder, Sector, SectorType } from '../model/types';
import {
  cells, clampToMap, defaultCounts, defaultMap, frontier, generateMap, hexCorners, hexKey, isPlaced, randomSeed, rng, rollSector, toPixel,
  type GenCounts, type GenOptions, type Hex,
} from '../rules/hexmap';
import {
  BENEFITS, ECHOES, SECTOR_TYPES, SECTOR_TYPE_KEYS, activeCrisis, activeEvent, benefitOf, factionColor, factionName, homeChallengeBlock, isStronghold, lordById, sidesOf, stormed,
} from '../rules/nexus';
import { breakMark, breaksLeft, holders, markOn, pickSpread, restoreMark, spreadInto, spreadTargets } from '../rules/voidspawn';
import { aiDefended, bandFightSize, rateSectors, ratingFor } from '../rules/difficulty';
import {
  bankCap, build, buildBlock, buildCost, buildingById, buildingSlots, cancelBuilding, coreBlock, demolish, exchange, exchangeBlock, freeSlots, hasBuilding, installCore,
  factionBanked, isReinforced, isStation, produces, productionRate, tradeBonus, type ExchangeTrade,
} from '../rules/production';
import { knows } from '../rules/tech';
import { sightMap, type Sight } from '../rules/fog';
import { positionOf, reach, setPosition } from '../rules/movement';
import { detachmentName } from '../rules/detachments';
import { emblemLayers } from '../model/emblem';
import { EmblemBadge, EmblemShapes } from './Emblem';
import { MARAUDER_ID, bandHeading, bandsAt, isRaided, marauderTier, payToll, recordMarauderGame } from '../rules/marauders';
import { bandBattle, bandBlocker, bandHunters, foughtBand } from '../rules/bandBattle';
import ZoneFight from './ZoneFight';
import type { TrackedBattle } from '../rules/tracker';
import { BUILDINGS, GUARDIANS, MARAUDERS, PRODUCTION } from '../rules/nexusData';
import { removeGuardian } from '../rules/guardians';
import { go, href } from '../route';
import { Modal, Panel, Stepper, TextArea, TextField, confirmAction, toast, umbraShards } from './ui';
import SectorDanger from './SectorDanger';
import { localDate } from '../model/date';
import { GLYPHS, Glyph, Icon, SvgIcon } from './Icon';
import { AskOrder, OrderLayer, SquadDetail, SquadTray, type Choices } from './SquadOrders';
import { orderChoices, readOrder, type OrderChoice } from '../rules/orderMap';
import { siegeOf } from '../rules/sieges';
import type { MyOrders } from './sealedOrders';

const MIN_ZOOM = 0.5, MAX_ZOOM = 6;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const NO_CHOICES: Choices = new Map();

type SetC = (fn: (c: Campaign) => void) => void;
type Tool = 'select' | 'type' | 'owner' | 'move' | 'unplace';

const SIZE = 40;
const GLYPH: Record<SectorType, string> = { home: '♜', planet: '◉', research: '⌬', void: '✠', anomaly: '✺', empty: '·', voidspawn: '☣', archive: '❖' };
const STATION_GLYPH = '🛰';
/** A space station that's built (or building) something: held empty space with a building. */
const hasStation = isStation;
/** A sector's glyph drawn in the map: its icon, a space station's, or the plain dot for empty space. */
function HexGlyph({ type, x, y, station }: { type: SectorType; x: number; y: number; station?: boolean }) {
  const g = station ? STATION_GLYPH : GLYPH[type];
  const name = GLYPHS[g];
  return name ? <SvgIcon name={name} x={x} y={y - 4} size={18} className="hex-glyph" /> : <text x={x} y={y + 3} className="hex-glyph">{g}</text>;
}
const TOOLS: { key: Tool; label: string; hint: string }[] = [
  { key: 'select', label: 'Select', hint: 'Click a hex to see or edit it' },
  { key: 'type', label: 'Paint type', hint: 'Click hexes to set their type (empty space gets a new sector)' },
  { key: 'owner', label: 'Paint owner', hint: 'Click sectors to hand them to a faction' },
  { key: 'move', label: 'Move', hint: 'Click a sector, then its new hex (swaps if occupied)' },
  { key: 'unplace', label: 'Take off map', hint: 'Click sectors to remove them from the map (they stay in the list)' },
];

/**
 * The sector map. The GM's map (gm) has the editing tools and can be seen as any faction sees it; a player's map is fogged
 * for their faction (fog: its id; none for the whole map) and only shows what they know.
 */
export default function HexMapPanel({ c, setC, onRecord, gm = true, fog, focus, orders }: {
  c: Campaign; setC: SetC; onRecord?: (sectorId: string) => void; gm?: boolean; fog?: string;
  /** A sector to pick and scroll to (a new `n` each time it's asked for). */
  focus?: Focus;
  /** Your sealed orders, to give them on the map itself. */
  orders?: MyOrders;
}) {
  const [genOpen, setGenOpen] = useState(false);
  if (!c.map && !gm) {
    return (
      <div className="panel">
        <div className="panel-title"><h2>Sector map</h2></div>
        <p className="muted small">The GM hasn't laid out the map yet.</p>
      </div>
    );
  }
  if (!c.map) {
    return (
      <div className="panel">
        <div className="panel-title"><h2>Sector map</h2></div>
        <p className="muted small">Generate a hex map from your factions and sectors, or paint an empty grid yourself.</p>
        <div className="row">
          <button className="primary" onClick={() => setGenOpen(true)}>Generate map…</button>
          <button onClick={() => setC((d) => void (d.map = defaultMap(d.factions.length)))}>Empty grid</button>
        </div>
        {genOpen && <GenerateDialog c={c} setC={setC} onClose={() => setGenOpen(false)} />}
      </div>
    );
  }
  return <MapEditor c={c} setC={setC} onRecord={onRecord} gm={gm} fog={fog} focus={focus} orders={orders} />;
}

export interface Focus { sectorId: string; n: number }

function MapEditor({ c, setC, onRecord, gm, fog, focus, orders }: { c: Campaign; setC: SetC; onRecord?: (sectorId: string) => void; gm: boolean; fog?: string; focus?: Focus; orders?: MyOrders }) {
  const map = c.map!;
  const [tools, setTool] = useState<Tool>('select');
  const tool: Tool = gm ? tools : 'select';
  const [paintType, setPaintType] = useState<SectorType>('planet');
  const [paintOwner, setPaintOwner] = useState('');
  const [gmView, setViewAs] = useState('');
  // Whose eyes the map is seen through: that faction's fog of war, and where its detachments can reach this round.
  const viewAs = gm ? gmView : fog ?? '';
  const sight = useMemo(() => sightMap(c, viewAs || undefined), [c, viewAs]);
  const [sel, setSel] = useState<Hex | null>(null);
  useEffect(() => {
    const s = focus?.n ? c.sectors.find((x) => x.id === focus.sectorId) : undefined;
    if (!s || !isPlaced(s)) return;
    setSel({ q: s.q!, r: s.r! });
    setEditing(false);
    document.getElementById('sector-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus?.n]);
  const [moving, setMoving] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  // Two fingers zoom: every touch that is down, and how far apart the two were last time.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  // Orders: the detachment picked to be told where to go, the last one shown beside the map, and an open sector waiting for move or attack.
  const [squadId, setSquadId] = useState('');
  const [shownId, setShownId] = useState('');
  const [ask, setAsk] = useState<OrderChoice | null>(null);

  const all = useMemo(() => cells(map), [map.cols, map.rows]);
  const bounds = useMemo(() => {
    const pts = all.map((h) => toPixel(h, SIZE));
    const pad = SIZE * 1.2;
    const x0 = Math.min(...pts.map((p) => p.x)) - pad, y0 = Math.min(...pts.map((p) => p.y)) - pad;
    return { x0, y0, w: Math.max(...pts.map((p) => p.x)) + pad - x0, h: Math.max(...pts.map((p) => p.y)) + pad - y0 };
  }, [all]);
  // Seen as a faction, the map starts on the sectors it knows of, not the whole galaxy (mostly fog early on).
  const known = useMemo(() => {
    if (!viewAs) return undefined;
    const pts = c.sectors.filter((s) => isPlaced(s) && sight(s) !== 'hidden').map((s) => toPixel(s as Hex, SIZE));
    if (!pts.length) return undefined;
    const pad = SIZE * 2;
    const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
    const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
    const zoom = Math.min(3, Math.max(1, Math.min(bounds.w / (x1 - x0), bounds.h / (y1 - y0))));
    return { zoom, pan: { x: (x0 + x1) / 2 - (bounds.x0 + bounds.w / 2), y: (y0 + y1) / 2 - (bounds.y0 + bounds.h / 2) } };
  }, [c.sectors, sight, viewAs, bounds]);
  const resetView = () => {
    setZoom(known?.zoom ?? 1);
    setPan(known && known.zoom > 1 ? known.pan : { x: 0, y: 0 });
  };
  // Once per faction looked through (not on every change to the campaign, which would yank the view about).
  useEffect(resetView, [viewAs, map.cols, map.rows]);
  const stars = useMemo(() => {
    const rand = rng(map.seed);
    const n = Math.round((bounds.w * bounds.h) / 900);
    return Array.from({ length: n }, () => ({ x: bounds.x0 + rand() * bounds.w, y: bounds.y0 + rand() * bounds.h, r: rand() < 0.08 ? 1.4 : 0.4 + rand() * 0.6, o: 0.25 + rand() * 0.6 }));
  }, [map.seed, bounds]);
  const nebulae = useMemo(() => {
    const rand = rng(map.seed + '-neb');
    const hues = ['#5fb3b3', '#8e44ad', '#b3352b', '#c9a24a'];
    return Array.from({ length: 3 }, () => ({ x: bounds.x0 + rand() * bounds.w, y: bounds.y0 + rand() * bounds.h, r: (0.25 + rand() * 0.3) * Math.max(bounds.w, bounds.h), c: hues[Math.floor(rand() * hues.length)] }));
  }, [map.seed, bounds]);

  const bySector = new Map(c.sectors.filter(isPlaced).map((s) => [hexKey(s.q, s.r), s]));
  const forces = useStore().state.forces;
  // Where the detachments stand, and where the viewer's can get to this round (the sectors bordering its territory if it has none).
  const posted = useMemo(() => detachmentsBySector(c, forces), [c, forces]);
  const front = useMemo(() => {
    if (!viewAs) return null;
    const mine = forces.filter((f) => f.nexus?.factionId === viewAs);
    if (!mine.length) return frontier(c, viewAs);
    return new Set(mine.flatMap((f) => [...reach(c, f).keys()]));
  }, [c, forces, viewAs]);
  const unplaced = c.sectors.filter((s) => !isPlaced(s));
  const color = (id?: string) => factionColor(c, id);
  const selSector = sel ? bySector.get(hexKey(sel.q, sel.r)) : undefined;
  const selSight = selSector && sight(selSector);

  const vw = bounds.w / zoom, vh = bounds.h / zoom;
  const vx = bounds.x0 + (bounds.w - vw) / 2 + pan.x, vy = bounds.y0 + (bounds.h - vh) / 2 + pan.y;

  const setSector = (id: string, fn: (s: Sector) => void) => setC((d) => { const s = d.sectors.find((x) => x.id === id); if (s) fn(s); });

  const showOrders = !!orders && orders.mine.some((f) => !viewAs || f.nexus?.factionId === viewAs);
  const giving = showOrders && orders!.open && tool === 'select';
  const squad = giving ? orders!.mine.find((f) => f.id === squadId) : undefined;
  const shown = giving ? squad ?? orders!.mine.find((f) => f.id === shownId) : undefined;
  const choices = useMemo(() => (shown && !siegeOf(c, shown.id) ? orderChoices(c, shown) : NO_CHOICES), [c, shown]);

  /** Fit these hexes in the view, whatever shape the map is on screen. */
  const frame = (hexes: Hex[]) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box?.width || !hexes.length) return;
    const pts = hexes.map((h) => toPixel(h, SIZE));
    const pad = SIZE * 1.3;
    const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
    const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
    const fit = Math.min(box.width / (x1 - x0), box.height / (y1 - y0)) / Math.min(box.width / bounds.w, box.height / bounds.h);
    setZoom(Math.min(4, Math.max(1, fit)));
    setPan({ x: (x0 + x1) / 2 - (bounds.x0 + bounds.w / 2), y: (y0 + y1) / 2 - (bounds.y0 + bounds.h / 2) });
  };
  const pickSquad = (f: Force | undefined) => {
    setSquadId(f?.id ?? '');
    if (f) setShownId(f.id);
    setAsk(null);
  };
  /** Picked from its card: bring it and everywhere it can go into view. */
  const pickCard = (f: Force) => {
    if (squad?.id === f.id) return pickSquad(undefined);
    pickSquad(f);
    const at = positionOf(c, f);
    const spots = [at, ...(siegeOf(c, f.id) ? [] : [...orderChoices(c, f).values()].map((o) => o.sector))];
    frame(spots.filter((s): s is Sector => !!s && isPlaced(s)) as Hex[]);
  };
  const giveOrder = (f: Force, pick: string, choice?: OrderChoice) => {
    // The same order again keeps the marks it carries (raid, fight apart, ally).
    const now = readOrder(c, f, orders!.pickFor(f));
    const same = choice && (now.kind === 'move' || now.kind === 'attack') && now.target.id === choice.sector.id && choice[now.kind] === pick;
    if (!same) orders!.pick(f.id, pick);
    setShownId(f.id);
    setSquadId('');
    setAsk(null);
  };
  /** A tap (or right-click) while orders are open: picks a detachment, or sends the picked one there. */
  const orderHex = (h: Hex, badge: boolean, right: boolean) => {
    const s = bySector.get(hexKey(h.q, h.r));
    setAsk(null);
    const here = s ? orders!.mine.filter((f) => positionOf(c, f)?.id === s.id) : [];
    const choice = squad && s && choices.get(s.id);
    if (choice && !(badge && here.length)) {
      if (choice.move && choice.attack) setAsk(choice);
      else giveOrder(squad, (choice.move ?? choice.attack)!, choice);
    } else if (here.length) {
      // Several in one sector take turns; tapping the only one again puts it down.
      const i = here.findIndex((f) => f.id === squad?.id);
      pickSquad(i >= 0 ? here[i + 1] : here.find((f) => orders!.idle.includes(f)) ?? here[0]);
    } else if (squad && right) {
      toast(`${orders!.label(squad)} can't reach there this round. Pick a lit sector.`, 'error');
    }
  };

  const clickHex = (h: Hex, badge = false, right = false) => {
    if (giving) orderHex(h, badge, right);

    const s = bySector.get(hexKey(h.q, h.r));
    switch (tool) {
      case 'select':
        setSel(h);
        setEditing(false);
        break;
      case 'type':
        if (s) setSector(s.id, (d) => {
          d.type = paintType;
          if (!BENEFITS.some((b) => b.type === d.type && b.id === d.benefit)) d.benefit = undefined;
          if (d.type === 'voidspawn') d.owner = ECHOES.id;
        });
        else setC((d) => void d.sectors.push({ id: uid(), type: paintType, q: h.q, r: h.r, ...rollSector(paintType) }));
        setSel(h);
        break;
      case 'owner':
        if (s && !isStronghold(s)) setSector(s.id, (d) => void (d.owner = paintOwner || undefined));
        else if (s) toast(s.type === 'home' ? 'Home sectors always belong to their faction.' : `Voidspawns always belong to the ${ECHOES.name}.`, 'error');
        break;
      case 'move':
        if (!moving) {
          if (s) setMoving(s.id);
          return;
        }
        setC((d) => {
          const m = d.sectors.find((x) => x.id === moving);
          const other = d.sectors.find((x) => x.q === h.q && x.r === h.r);
          if (!m) return;
          if (other && other !== m) [other.q, other.r] = [m.q, m.r];
          m.q = h.q;
          m.r = h.r;
        });
        setMoving(null);
        setSel(h);
        break;
      case 'unplace':
        if (s) setSector(s.id, (d) => void (d.q = d.r = undefined));
        break;
    }
  };

  // Drag to pan; a press that doesn't move is a click on the hex under it.
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size > 1) {
        const [a, b] = [...touches.current.values()];
        pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
        drag.current = null;
        return;
      }
    }
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false };
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current) {
      const [a, b] = [...touches.current.values()];
      if (!a || !b) return;
      const apart = Math.hypot(a.x - b.x, a.y - b.y);
      const by = apart / pinch.current;
      pinch.current = apart || pinch.current;
      setZoom((z) => clampZoom(z * by));
      return;
    }
    const d = drag.current;
    if (!d || !svgRef.current) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    if (!d.moved) svgRef.current.setPointerCapture(e.pointerId);
    d.moved = true;
    const k = 1 / (svgRef.current.getScreenCTM()?.a || 1);
    setPan({ x: d.px - dx * k, y: d.py - dy * k });
  };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    endTouch(e);
    if (!d || d.moved) return;
    const hex = hexAt(e.target);
    if (hex) clickHex(hex, !!(e.target as Element).closest('.hex-force'));
  };
  // The finger left over from a pinch neither drags nor taps: the pinch is over once both are up.
  const endTouch = (e: ReactPointerEvent<SVGSVGElement>) => {
    drag.current = null;
    touches.current.delete(e.pointerId);
    if (!touches.current.size) pinch.current = 0;
  };
  const hexAt = (el: EventTarget): Hex | undefined => {
    const hex = (el as Element).closest('[data-q]');
    return hex ? { q: Number(hex.getAttribute('data-q')), r: Number(hex.getAttribute('data-r')) } : undefined;
  };
  // Right-click orders the picked detachment there. A long press on a phone is not one: it stays an ordinary tap.
  const onMenu = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (!giving) return;
    e.preventDefault();
    if ((e.nativeEvent as PointerEvent).pointerType === 'touch') return;
    drag.current = null;
    const hex = hexAt(e.target);
    if (hex) clickHex(hex, false, true);
  };

  const resize = (cols: number, rows: number) =>
    setC((d) => {
      d.map = { ...d.map!, cols, rows };
      clampToMap(d);
    });

  const exportPng = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const scale = 2;
    clone.setAttribute('viewBox', `${bounds.x0} ${bounds.y0} ${bounds.w} ${bounds.h}`);
    clone.setAttribute('width', String(bounds.w * scale));
    clone.setAttribute('height', String(bounds.h * scale));
    clone.querySelectorAll('.hex-sel, .hex-front').forEach((n) => n.classList.remove('hex-sel', 'hex-front'));
    // Orders are sealed: never in a picture that gets shared.
    clone.querySelectorAll('.order-layer').forEach((n) => n.remove());
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = MAP_EXPORT_CSS;
    clone.insertBefore(style, clone.firstChild);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = bounds.w * scale;
      canvas.height = bounds.h * scale;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => {
        if (!b) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `${c.name.replace(/[^\w-]+/g, '_')}-map.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      toast('Could not render the map image.', 'error');
    };
    img.src = url;
  };

  const hint = tool === 'move' && moving ? `Moving ${c.sectors.find((s) => s.id === moving)?.name} — click its new hex.` : TOOLS.find((t) => t.key === tool)!.hint;

  return (
    <>
      <Panel id={gm ? 'campaign.map' : 'campaign.playerMap'} domId="sector-map" title="Sector map" extra={
        <div className="row">
          {gm && <button onClick={() => setGenOpen(true)} data-tip="Make a new map: asks before replacing any sectors">Generate…</button>}
          {gm && <SpreadButton c={c} setC={setC} />}
          <button onClick={exportPng} data-tip="Download the whole map as a picture">Export PNG</button>
        </div>
      }>

        {gm && <><div className="map-toolbar">
          <div className="seg">
            {TOOLS.map((t) => (
              <button key={t.key} className={tool === t.key ? 'on' : ''} data-tip={t.hint} onClick={() => { setTool(t.key); setMoving(null); }}>{t.label}</button>
            ))}
          </div>
          {tool === 'type' && (
            <select value={paintType} onChange={(e) => setPaintType(e.target.value as SectorType)} aria-label="Type to paint">
              {SECTOR_TYPE_KEYS.map((t) => <option key={t} value={t}>{GLYPH[t]} {SECTOR_TYPES[t].label}</option>)}
            </select>
          )}
          {tool === 'owner' && (
            <select value={paintOwner} onChange={(e) => setPaintOwner(e.target.value)} aria-label="Owner to paint">
              <option value="">Unclaimed</option>
              {sidesOf(c).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          )}
          <span className="spacer" />
          <label className="row small">
            View as
            <select value={viewAs} onChange={(e) => setViewAs(e.target.value)} data-tip="See that faction's fog of war and where its detachments can reach this round">
              <option value="">Everything (GM)</option>
              {c.factions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
          <span className="row small">
            Size <Stepper value={map.cols} min={3} onChange={(n) => resize(Math.min(n, 30), map.rows)} /> × <Stepper value={map.rows} min={3} onChange={(n) => resize(map.cols, Math.min(n, 30))} />
          </span>
        </div>
        <p className="muted small" style={{ margin: '0.25rem 0' }}>{hint}</p></>}

        {giving && <SquadTray c={c} orders={orders!} squad={squad} onSquad={pickCard} />}
        <div className="map-wrap">
          <div className="map-view">
            <svg
              ref={svgRef}
              className={`hexmap tool-${tool}${squad ? ' ordering' : ''}`}
              viewBox={`${vx} ${vy} ${vw} ${vh}`}
              xmlns="http://www.w3.org/2000/svg"
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerLeave={endTouch}
              onPointerCancel={endTouch}
              onContextMenu={onMenu}
              onWheel={(e) => setZoom((z) => clampZoom(z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))}
            >
              <defs>
                {nebulae.map((n, i) => (
                  <radialGradient key={i} id={`neb${i}`}>
                    <stop offset="0" stopColor={n.c} stopOpacity="0.22" />
                    <stop offset="1" stopColor={n.c} stopOpacity="0" />
                  </radialGradient>
                ))}
                {c.sectors.filter((s) => isPlaced(s) && s.image).map((s) => {
                  const p = toPixel(s as Hex, SIZE);
                  return <clipPath key={s.id} id={`clip-${s.id}`}><polygon points={hexCorners(p.x, p.y, SIZE - 1)} /></clipPath>;
                })}
              </defs>
              <rect x={bounds.x0 - bounds.w} y={bounds.y0 - bounds.h} width={bounds.w * 3} height={bounds.h * 3} fill="#07080b" />
              {nebulae.map((n, i) => <circle key={i} cx={n.x} cy={n.y} r={n.r} fill={`url(#neb${i})`} />)}
              {stars.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o} />)}

              {all.map((h) => {
                const p = toPixel(h, SIZE);
                const s = bySector.get(hexKey(h.q, h.r));
                const isSel = !!sel && sel.q === h.q && sel.r === h.r;
                const known: Sight = s ? sight(s) : 'hidden';
                if (!s || known === 'hidden') {
                  return <polygon key={hexKey(h.q, h.r)} data-q={h.q} data-r={h.r} className={`hex hex-blank${isSel ? ' hex-sel' : ''}`} points={hexCorners(p.x, p.y, SIZE - 1)} />;
                }
                if (known === 'remembered') {
                  // Seen before: its type and name, nothing of who holds it now.
                  return (
                    <g key={s.id} data-q={h.q} data-r={h.r} className={`hex hex-${s.type}${isSel ? ' hex-sel' : ''}`} opacity={0.45}>
                      <polygon points={hexCorners(p.x, p.y, SIZE - 1)} className="hex-base" fill="#121418" />
                      <polygon points={hexCorners(p.x, p.y, SIZE - 1)} fill="none" className="hex-edge" stroke="#4a525c" strokeWidth={1} strokeDasharray="3 3" />
                      <HexGlyph type={s.type} x={p.x} y={p.y} />
                      <text x={p.x} y={p.y + 21} className="hex-name">{s.name.length > 16 ? s.name.slice(0, 15) + '…' : s.name}</text>
                    </g>
                  );
                }
                const col = color(s.owner);
                const dim = front && s.owner !== viewAs && !front.has(s.id);
                return (
                  <g key={s.id} data-q={h.q} data-r={h.r} className={`hex hex-${s.type}${isSel ? ' hex-sel' : ''}${front?.has(s.id) ? ' hex-front' : ''}${moving === s.id ? ' hex-moving' : ''}`} opacity={dim ? 0.45 : 1}>
                    <polygon points={hexCorners(p.x, p.y, SIZE - 1)} className="hex-base" fill={s.type === 'empty' ? '#0e1014' : '#1a1d22'} />
                    {s.image && <image href={s.image} x={p.x - SIZE} y={p.y - SIZE} width={SIZE * 2} height={SIZE * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#clip-${s.id})`} opacity="0.75" />}
                    {col && <polygon points={hexCorners(p.x, p.y, SIZE - 1)} fill={col} fillOpacity={s.image ? 0.15 : 0.3} />}
                    <polygon points={hexCorners(p.x, p.y, SIZE - (col ? 3 : 1))} fill="none" className="hex-edge" stroke={col ?? (front?.has(s.id) ? '#5fb3b3' : '#4a525c')} strokeWidth={col || front?.has(s.id) ? 3 : 1} />
                    <HexGlyph type={s.type} x={p.x} y={p.y} station={hasStation(s)} />
                    <text x={p.x} y={p.y + 21} className="hex-name">{s.name.length > 16 ? s.name.slice(0, 15) + '…' : s.name}</text>
                    {isReinforced(s) && <SvgIcon name="g:checked-shield" x={p.x - 15} y={p.y - 21} size={11} className="hex-mark" title="Reinforced" />}
                    {s.type === 'void' && s.rewardClaimed && <SvgIcon name="g:check-mark" x={p.x + 15} y={p.y - 21} size={11} className="hex-mark" title="Reward claimed" />}
                    {stormed(c, s.id) && <SvgIcon name="g:tornado" x={p.x} y={p.y - 21} size={11} className="hex-mark" title={`${activeEvent(c)?.name}: can't be attacked this round`} />}
                    {activeCrisis(c)?.sectorId === s.id && <SvgIcon name="g:crowned-skull" x={p.x - 15} y={p.y - 21} size={11} className="hex-mark" title={`Nexus Crisis: ${lordById(activeCrisis(c)!.lord)?.name}`} />}
                    {s.guardian && <SvgIcon name="g:warlord-helmet" x={p.x + 15} y={p.y - 21} size={11} className="hex-mark" title={`Guardian: ${s.guardian.name} (${s.guardian.tier})`} />}
                    {markOn(c, s.id) && !markOn(c, s.id)!.brokenBy && (
                      <SvgIcon name="g:hazard-sign" x={p.x + 19} y={p.y + 9} size={11} className="hex-mark hex-echo" title={MARK_TIP} />
                    )}
                    {ratingFor(s, viewAs, c) !== undefined && aiDefended(s) && <text x={p.x} y={p.y + 32} className="hex-diff" data-tip={`AI garrison: ${ratingFor(s, viewAs, c)} Supply${s.cut ? ` (raids cut it ${Math.round(s.cut * 100)}%)` : ''}`}>{ratingFor(s, viewAs, c)}</text>}
                    {/* Detachments: your own always, anyone else's only while you can see the sector. */}
                    {(() => {
                      const here = (posted.get(s.id) ?? []).filter((f) => !viewAs || known === 'visible' || f.nexus?.factionId === viewAs);
                      return here.length > 0 && (
                        <g className="hex-force" transform={`translate(${p.x - 19}, ${p.y + 9})`} data-tip={here.map((x) => detachmentName(c, forces, x)).join(', ')}>
                          {(() => {
                            // The first detachment's emblem if it has one, ringed in its faction's colour; else the plain marker.
                            const layers = emblemLayers(here[0].emblem);
                            const col = color(here[0].nexus?.factionId) ?? '#888';
                            if (!layers) return <>
                              <circle r={6.5} fill={col} stroke="#07080b" strokeWidth={1.5} />
                              {here.length > 1 ? <text y={3} className="hex-force-n">{here.length}</text> : <SvgIcon name="g:barbute" x={0} y={0} size={9} className="hex-force-n" />}
                            </>;
                            return <>
                              <circle r={9} fill="#07080b" stroke={col} strokeWidth={1.6} />
                              <g transform="translate(-7 -7) scale(0.14)"><EmblemShapes layers={layers} /></g>
                              {here.length > 1 && <>
                                <circle cx={7} cy={-7} r={4.2} fill={col} stroke="#07080b" strokeWidth={1} />
                                <text x={7} y={-5} className="hex-force-n" style={{ fontSize: 6 }}>{here.length}</text>
                              </>}
                            </>;
                          })()}
                        </g>
                      );
                    })()}
                  </g>
                );
              })}
              {/* Marauders: everyone sees them, fog or not, and the road each one takes next. */}
              {(c.marauders ?? []).map((m) => {
                const h = bandHeading(c, m);
                const s = c.sectors.find((x) => x.id === m.sectorId);
                if (!h || !s || !isPlaced(s)) return null;
                const pts = [s as Hex, ...h.road].map((x) => toPixel(x, SIZE));
                return (
                  <polyline key={`road-${m.id}`} className="band-road" points={pts.map((p) => `${p.x},${p.y}`).join(' ')} markerEnd="url(#band-arrow)" data-tip={headingText(c, m.name, h)} />
                );
              })}
              <defs>
                <marker id="band-arrow" viewBox="0 0 10 10" refX={8} refY={5} markerWidth={5} markerHeight={5} orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="#e05a4a" />
                </marker>
              </defs>
              {(c.marauders ?? []).map((m, i, all) => {
                const s = c.sectors.find((x) => x.id === m.sectorId);
                if (!s || !isPlaced(s)) return null;
                const p = toPixel(s as Hex, SIZE);
                const n = all.slice(0, i).filter((x) => x.sectorId === m.sectorId).length;
                return (
                  <g key={m.id} data-q={s.q} data-r={s.r} className="hex-band" transform={`translate(${p.x + 19 - n * 9}, ${p.y + 9})`} data-tip={`${m.name}: Marauders, ${m.strength} Supply`}>
                    <circle r={6.5} />
                    <SvgIcon name="g:hood" x={0} y={0} size={9} />
                  </g>
                );
              })}
              {showOrders && <OrderLayer c={c} orders={orders!} squad={squad} choices={choices} size={SIZE} />}
            </svg>
            {ask && squad && <AskOrder choice={ask} onOrder={(pick) => giveOrder(squad, pick, ask)} onClose={() => setAsk(null)} />}
            <div className="map-zoom">
              <button className="icon" aria-label="Zoom in" onClick={() => setZoom((z) => clampZoom(z * 1.25))}>+</button>
              <button className="icon" aria-label="Zoom out" onClick={() => setZoom((z) => clampZoom(z / 1.25))}>−</button>
              <button className="icon" aria-label="Reset view" data-tip={known && known.zoom > 1 ? 'Back to the sectors you know' : 'Reset view'} onClick={resetView}><Icon name="l:rotate-ccw" /></button>
            </div>
          </div>

          <div className="map-side">
            {shown && <SquadDetail key={shown.id} c={c} f={shown} orders={orders!} choices={choices} onOrder={(pick, choice) => giveOrder(shown, pick, choice)} />}
            {!sel && !shown && <SideIntro c={c} unplaced={gm ? unplaced : []} />}
            {sel && selSector && selSight !== 'hidden' && (editing && gm
              ? <SectorEditor c={c} s={selSector} setSector={(fn) => setSector(selSector.id, fn)} setC={setC} onDone={() => setEditing(false)} onDeleted={() => setSel(null)} />
              : <SectorView c={c} s={selSector} sight={selSight!} gm={gm} viewer={viewAs} setC={setC}
                onEdit={() => setEditing(true)} onRecord={onRecord && (() => onRecord(selSector.id))} />)}
            {sel && (selSector ? selSight === 'hidden' : !gm) && <Uncharted />}
            {selSector && <MarauderBox c={c} s={selSector} gm={gm} viewer={viewAs} setC={setC} />}
            {sel && !selSector && gm && <EmptyHex c={c} h={sel} unplaced={unplaced} setC={setC} />}
          </div>
        </div>

        <details className="map-key small">
        <summary>Map key</summary>
        {!gm && viewAs && <p className="muted">Fog of war: you see what your sectors see. Dimmed sectors were seen before; their current holder is unknown.</p>}
        <div className="map-legend small muted">
          {SECTOR_TYPE_KEYS.map((t) => <span key={t} data-tip={SECTOR_TYPES[t].desc}><Glyph g={GLYPH[t]} /> {SECTOR_TYPES[t].label}</span>)}
          <span><Icon name="g:checked-shield" /> Reinforced</span>
          <span><Icon name="l:check" /> Reward claimed</span>
          <span><Icon name="g:warlord-helmet" /> Guardian</span>
          <span><Icon name="g:hood" /> Marauders</span>
          <span data-tip="Where a band goes next round. Any detachment on its road stops it."><i className="swatch band-road-swatch" /> Marauder road</span>
          <span data-tip={MARK_TIP}><Icon name="g:hazard-sign" /> Echo mark</span>
          <span><Icon name="g:crowned-skull" /> Nexus Crisis</span>
          <span><Icon name="g:tornado" /> Can't be attacked this round</span>
          <span data-tip="Detachments posted there: hover or tap one to see whose"><Icon name="g:barbute" /> Detachment</span>
          <span data-tip="The red number under a sector: the Supply of its AI garrison, what you fight to take it"><b className="hex-diff-key">500</b> AI garrison (Supply)</span>
          {front && <span data-tip="A detachment of yours can reach these this round"><i className="swatch map-reach-swatch" /> In reach this round</span>}
          {viewAs && <span data-tip="Seen before: you don't know who holds it now"><i className="swatch map-seen-swatch" /> Seen before</span>}
          {sidesOf(c).map((f) => <span key={f.id}><i className="swatch" style={{ background: f.color }} /> {f.name}</span>)}
        </div>
        </details>
      </Panel>
      {/* Outside the panel so Generate… still opens it while the map is collapsed. */}
      {genOpen && <GenerateDialog c={c} setC={setC} onClose={() => setGenOpen(false)} />}
    </>
  );
}

function SideIntro({ c, unplaced }: { c: Campaign; unplaced: Sector[] }) {
  return (
    <>
      <h3>{c.name}</h3>
      <p className="muted small">Click or tap a hex to see its sector. Drag to pan; scroll or use + and − to zoom.</p>
      {!c.factions.length && <p className="muted small">No factions on the map yet.</p>}
      {sidesOf(c).map((f) => {
        const n = c.sectors.filter((s) => s.owner === f.id).length;
        if (f.id === ECHOES.id && !n) return null;
        return <div key={f.id} className="row small"><i className="swatch" style={{ background: f.color }} /> <b>{f.name}</b> <span className="muted">{n} sector{n === 1 ? '' : 's'}</span></div>;
      })}
      {unplaced.length > 0 && <p className="small" style={{ color: 'var(--warn)' }}>{unplaced.length} sector{unplaced.length === 1 ? ' is' : 's are'} not on the map: {unplaced.map((s) => s.name).join(', ')}. Click an empty hex to place one.</p>}
    </>
  );
}

function Uncharted() {
  return (
    <>
      <h3>Uncharted space</h3>
      <p className="muted small">Beyond your sight. Take a sector nearby or raise a Watchtower to see further.</p>
    </>
  );
}

function SectorView({ c, s, sight, gm, viewer, setC, onEdit, onRecord }: {
  c: Campaign; s: Sector; sight: Sight; gm: boolean; viewer: string; setC: SetC; onEdit: () => void; onRecord?: () => void;
}) {
  const forces = useStore().state.forces;
  const benefit = benefitOf(s);
  const games = c.log.filter((e) => e.sectorId === s.id).slice(-4).reverse();
  const blocked = homeChallengeBlock(c, s);
  const ownerColor = factionColor(c, s.owner);
  const running = useStore().state.battle;
  if (sight === 'remembered') {
    return (
      <>
        {s.image && <img className="sector-art" src={s.image} alt="" />}
        <h3 style={{ marginBottom: 0 }}>{s.name}</h3>
        <div className="small"><span className="tag"><Glyph g={GLYPH[s.type]} /> {SECTOR_TYPES[s.type].label}</span><span className="tag">Out of sight</span></div>
        <p className="small muted">Out of sight now: who holds and guards it is unknown.</p>
        {s.notes && <p className="small lore">{s.notes}</p>}
      </>
    );
  }
  const g = s.guardian;
  const manage = (produces(s) || isStation(s)) && !!s.owner && c.factions.some((f) => f.id === s.owner) && (gm || viewer === s.owner);
  return (
    <>
      {s.image && <img className="sector-art" src={s.image} alt="" />}
      <h3 style={{ marginBottom: 0 }}>{s.name}</h3>
      <div className="small">
        <span className="tag"><Glyph g={GLYPH[s.type]} /> {SECTOR_TYPES[s.type].label}</span>
        {hasStation(s) && <span className="tag"><Glyph g={STATION_GLYPH} /> Space station</span>}
        <span className="tag" style={ownerColor ? { borderColor: ownerColor, color: ownerColor } : undefined}>{factionName(c, s.owner)}</span>
        {isReinforced(s) && <span className="tag"><Icon name="g:checked-shield" /> Reinforced{hasBuilding(s, 'walls') ? ' (Walls)' : ''}</span>}
        {s.type === 'void' && s.rewardClaimed && <span className="tag"><Icon name="l:check" /> Reward claimed</span>}
        {stormed(c, s.id) && <span className="tag red"><Icon name="g:tornado" /> {activeEvent(c)?.name}: can't be attacked this round</span>}
        {activeCrisis(c)?.sectorId === s.id && <span className="tag red"><Icon name="g:crowned-skull" /> Nexus Crisis: {lordById(activeCrisis(c)!.lord)?.name} rises here</span>}
        {isRaided(c, s) && <span className="tag red"><Icon name="g:hood" /> Raided: produces nothing this round</span>}
        <EchoMarkTag c={c} s={s} gm={gm} viewer={viewer} setC={setC} />
      </div>
      <p className="small">{benefit ? <><b>{benefit.name}:</b> {benefit.desc}</> : SECTOR_TYPES[s.type].desc}</p>
      <SectorDanger s={s} factionId={viewer} c={c} />
      {g && (
        <p className="small" data-tip={g.unit.notes}>
          <span className={`tag${g.tier === 'Legendary' ? ' gold' : g.tier === 'Rare' ? ' red' : ''}`}><Icon name="g:warlord-helmet" /> {g.tier} guardian</span>{' '}
          <b>{g.name}</b>, a {g.unit.unitType} ({g.unit.points} pts) with doubled Tough{g.unit.relics[0] ? <>, carrying <b>{g.unit.relics[0].name}</b></> : ''}.
          {' '}It leads the garrison{ratingFor(s, viewer, c) !== undefined ? <>: <b>{ratingFor(s, viewer, c)} Supply</b> in all</> : ''}. Slay it with a Hero and roll {GUARDIANS.stealRoll}+ to take its relic.
          {gm && (
            <>{' '}<button className="small" data-tip="GM: take the guardian (and its relic) off this sector. It won't get a new one at round end" onClick={() => {
              if (!confirmAction(`Remove ${g.name} from ${s.name}? Its relic goes with it, and the sector won't roll for a new guardian.`)) return;
              setC((d) => { const x = d.sectors.find((y) => y.id === s.id); if (x) removeGuardian(x); });
              toast(`${g.name} removed from ${s.name}.`);
            }}><Icon name="l:x" /> Remove guardian</button></>
          )}
        </p>
      )}
      {manage && <ProductionBox s={s} />}
      <DetachmentsHere c={c} s={s} forces={forces} gm={gm} setC={setC} />
      {s.notes && <p className="small lore">{s.notes}</p>}
      {games.length > 0 && (
        <div className="small">
          <b>Recent games</b>
          {games.map((e) => <div key={e.id} className="muted">{e.date}: {e.crisis ? `Nexus Crisis — ${e.winner === ECHOES.id ? 'the Echo Lord prevailed' : 'the Echo Lord fell'}` : `${factionName(c, e.attacker)} vs ${factionName(c, e.defender)} — ${e.winner ? `${factionName(c, e.winner)} won` : 'draw'}`}</div>)}
        </div>
      )}
      {blocked && <p className="small"><span className="tag red">{blocked}</span></p>}
      {running?.sectorId === s.id && <p className="small"><Icon name="g:crossed-swords" /> <a href={href.tracker()}>{running.mission.name}</a> is being fought here, round {running.round}.</p>}
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <a className="btn primary" href={href.tracker(s.id)} data-tip="Open the battle tracker for this sector; the result updates the map"><Icon name="g:crossed-swords" /> Start a battle here</a>
        {gm && onRecord && <button onClick={onRecord} data-tip="Log a game you didn't track">Record a game here</button>}
        {gm && <button onClick={onEdit}>Edit</button>}
      </div>
    </>
  );
}

/** The Marauder bands in a sector, and (for the GM) logging a game against one. */
/** Where a band is going and when it gets there, in words. */
function headingText(c: Campaign, band: string, h: NonNullable<ReturnType<typeof bandHeading>>) {
  const when = h.rounds <= 1 ? 'when this round ends' : `in ${h.rounds} rounds`;
  return `${band} are after ${factionName(c, h.target.owner)}'s ${h.target.name} (${h.target.bank ?? 0} Materials). They reach it ${when}. `
    + 'Walls or a detachment there throw them back. Any detachment on their road stops them.';
}

function MarauderBox({ c, s, gm, viewer, setC }: { c: Campaign; s: Sector; gm: boolean; viewer: string; setC: SetC }) {
  const { state, update } = useStore();
  const bands = bandsAt(c, s.id);
  const [by, setBy] = useState('');
  // The band's fight that is open: against a faction that barred it, or a detachment here that went looking for it.
  const [zone, setZone] = useState<{ bandId: string; factionId: string; forceId?: string; b: TrackedBattle } | null>(null);
  const [hunter, setHunter] = useState('');
  const zoneId = (bandId: string, fid: string, forceId?: string) => `band-${bandId}-${fid}${forceId ? `-${forceId}` : ''}`;
  // Bands coming for this sector, and the ones whose road runs through it.
  const coming = (c.marauders ?? []).flatMap((m) => {
    const h = bandHeading(c, m);
    return h && h.road.some((x) => x.id === s.id) ? [{ m, h }] : [];
  });
  if (!bands.length && !coming.length) return null;
  // Who fought, when the GM logs a game: a detachment, or a faction whose detachments aren't on the site.
  const fighters = [
    ...state.forces.filter((f) => f.nexus && c.factions.some((x) => x.id === f.nexus!.factionId))
      .map((f) => ({ id: f.id, factionId: f.nexus!.factionId, forceId: f.id, name: `${f.name} (${factionName(c, f.nexus!.factionId)})` })),
    ...c.factions.filter((x) => !state.forces.some((f) => f.nexus?.factionId === x.id)).map((x) => ({ id: x.id, factionId: x.id, forceId: undefined, name: x.name })),
  ];
  const record = (bandId: string, fid: string, winner: string, notes = '', forceId?: string, stories: string[] = []) => setC((d) => {
    const e: CampaignEvent = { id: uid(), date: localDate(), sectorId: s.id, attacker: fid, defender: MARAUDER_ID, winner, notes, ...(forceId ? { forceId } : {}), ...(stories.length ? { stories } : {}) };
    recordMarauderGame(d, e, bandId);
    toast(winner === fid ? `${factionName(d, fid)} broke the band${e.loot ? ` and found ${e.loot.name}` : ''}.`
      : winner ? `The Marauders held${e.toll ? ` and took ${e.toll} Materials` : ''}.` : 'Draw: the band stays but takes no toll.');
  });
  const fight = (m: Marauder, won: boolean) => {
    const x = fighters.find((y) => y.id === by);
    if (!x || !confirmAction(won ? `Log that ${x.name} beat ${m.name}? The band leaves the map and they roll for loot.` : `Log that ${x.name} lost to ${m.name}? The band stays.`)) return;
    record(m.id, x.factionId, won ? x.factionId : MARAUDER_ID, '', x.forceId);
  };
  const pay = (bandId: string, fid: string) => {
    if (!confirmAction(`Pay ${MARAUDERS.toll} Materials to be left alone?`)) return;
    setC((d) => toast(`Paid ${payToll(d, bandId, fid)} Materials.`));
  };
  const setUp = (m: Marauder, fid: string, forceId?: string) =>
    bandBattle(c, m, fid, state.forces, state.books, state.settings, Math.random, forceId);
  const startZone = (m: Marauder, fid: string, forceId?: string) => setZone({ bandId: m.id, factionId: fid, forceId, b: setUp(m, fid, forceId) });
  const toTable = (m: Marauder, f: Force) => {
    if (state.battle) return toast('There is already a battle on the tracker. Finish or discard it first.', 'error');
    update((d) => { d.battle = { ...setUp(m, f.nexus!.factionId, f.id), startedAt: new Date().toISOString() }; });
    go(href.tracker());
  };
  const resumes = (id: string) => state.zoneSaves?.some((z) => z.id === id);
  return (
    <div className="marauder-box small">
      {bands.map((m) => {
        const size = bandFightSize(c, m.strength, m.barred?.sectorId ?? m.sectorId);
        const tier = marauderTier(m, size);
        return (
          <div key={m.id}>
            <span className="tag red"><Icon name="g:hood" /> Marauders</span> <b>{m.name}</b>: <b>{m.strength} Supply</b>{size < m.strength ? ` (fights at ${size} here, the sector's band)` : ''}, about since round {m.since}.
            {' '}Beat them and roll <span className={`tag${tier === 'Legendary' ? ' gold' : ''}`}>{tier}</span> Guardian loot.
            {(() => {
              const h = bandHeading(c, m);
              return h ? <div className="muted">{headingText(c, 'They', h)}</div> : null;
            })()}
            {m.barred && (
              <div className="band-challenge">
                <span className="tag red"><Icon name="g:crossed-swords" /> Turned on {m.barred.by.map((id) => factionName(c, id)).join(' & ')}</span>{' '}
                for barring their road at {c.sectors.find((x) => x.id === m.barred!.sectorId)?.name}. Before round {m.barred.round} ends,
                fight them (win: they're broken; lose: they take {MARAUDERS.lostToll} Materials) or pay {MARAUDERS.toll} Materials.
                Do neither and they take {MARAUDERS.toll} anyway.
                {m.barred.by.filter((id) => gm || id === viewer).map((id) => (
                  <div key={id} className="row" style={{ marginTop: '0.35rem' }}>
                    <b>{factionName(c, id)}</b>
                    <button onClick={() => startZone(m, id)} data-tip="Fight the band as a zone battle with the detachment that barred them. The force keeps no losses">
                      <Icon name="g:crossed-swords" /> {resumes(zoneId(m.id, id)) ? 'Resume zone battle' : 'Zone battle'}</button>
                    <button onClick={() => pay(m.id, id)} data-tip={`Pay ${MARAUDERS.toll} Materials from your banks`}>Pay {MARAUDERS.toll}</button>
                  </div>
                ))}
              </div>
            )}
            {(gm || viewer) && (() => {
              const here = bandHunters(c, m, state.forces, gm ? undefined : viewer).filter((f) => !m.barred?.by.includes(f.nexus!.factionId));
              const f = here.find((x) => x.id === hunter) ?? here[0];
              if (!f) return m.barred && (gm || m.barred.by.includes(viewer)) ? null : <p className="muted">Move a detachment here to fight them.</p>;
              const fid = f.nexus!.factionId;
              const done = foughtBand(c, m, fid) && 'They have fought this band this round. Try again next round';
              return (
                <div className="row band-fight">
                  {here.length > 1 && (
                    <select value={f.id} onChange={(e) => setHunter(e.target.value)} aria-label="Detachment to fight the band">
                      {here.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  )}
                  <button disabled={!!done} data-tip={done || `${f.name} fights the band here as a zone battle. The force keeps no losses and earns no XP`} onClick={() => startZone(m, fid, f.id)}>
                    <Icon name="g:crossed-swords" /> {resumes(zoneId(m.id, fid, f.id)) ? 'Resume this fight' : 'Fight this band'}</button>
                  <button disabled={!!done} data-tip={done || `Sets up the battle tracker with ${f.name} and the band. The GM logs the result here afterwards`} onClick={() => toTable(m, f)}>Play it at the table</button>
                </div>
              );
            })()}
            {gm && fighters.length > 0 && (
              <div className="row band-fight">
                <select value={by} onChange={(e) => setBy(e.target.value)} aria-label="Who fought the band">
                  <option value="">Log a game: who fought?</option>
                  {fighters.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                <button disabled={!by} data-tip={by ? undefined : 'Pick who fought first'} onClick={() => fight(m, true)}>Beat them</button>
                <button disabled={!by} data-tip={by ? undefined : 'Pick who fought first'} onClick={() => fight(m, false)}>Lost</button>
              </div>
            )}
          </div>
        );
      })}
      {coming.map(({ m, h }) => (
        <div key={`coming-${m.id}`}>
          <span className="tag red"><Icon name="g:hood" /> {h.target.id === s.id ? 'Coming here' : 'On their road'}</span>{' '}
          {h.target.id === s.id
            ? headingText(c, `${m.name} (${m.strength} Supply)`, h)
            : `${m.name} (${m.strength} Supply) pass through here toward ${h.target.name}. Any faction's detachment here bars the road: they halt, raid nothing, then turn on it (fight or pay ${MARAUDERS.toll} Materials).`}
        </div>
      ))}
      {zone && (
        <ZoneFight id={zoneId(zone.bandId, zone.factionId, zone.forceId)} title={`${factionName(c, zone.factionId)} against the Marauders`} tracked={zone.b}
          ctx={{ kind: 'band', bandId: zone.bandId, factionId: zone.factionId }} onClose={() => setZone(null)}
          stakes="Only the outcome counts: win and the band is broken, lose and it takes its toll. The force keeps no losses and earns no XP."
          onApply={(z) => {
            const w = z.result?.winner;
            const team = w === undefined || w === 'draw' ? '' : z.teams[w];
            const side = zone.b.sides.find((x) => x.team === team);
            const winner = !side ? '' : side.ai ? MARAUDER_ID : zone.factionId;
            const m = c.marauders?.find((x) => x.id === zone.bandId);
            record(zone.bandId, zone.factionId, winner, 'Zone battle', zone.forceId ?? (m && bandBlocker(c, m, zone.factionId, state.forces)?.id), z.result ? [z.result.why] : []);
          }} />
      )}
    </div>
  );
}

/** Each placed sector's detachments (forces linked to a faction), where they stand. */
function detachmentsBySector(c: Campaign, forces: Force[]) {
  const out = new Map<string, Force[]>();
  for (const f of forces) {
    if (!f.nexus || !c.factions.some((x) => x.id === f.nexus!.factionId)) continue;
    const at = positionOf(c, f);
    if (at) out.set(at.id, [...(out.get(at.id) ?? []), f]);
  }
  return out;
}

/** The detachments in a sector (the viewer's own, or anyone's it can see), and the GM moving one here by hand. */
function DetachmentsHere({ c, s, forces, gm, setC }: { c: Campaign; s: Sector; forces: Force[]; gm: boolean; setC: SetC }) {
  const all = detachmentsBySector(c, forces);
  const here = all.get(s.id) ?? [];
  const elsewhere = [...all.entries()].filter(([id]) => id !== s.id).flatMap(([, fs]) => fs);
  const move = (f: Force) => setC((d) => setPosition(d, f.id, { sectorId: s.id, factionId: f.nexus!.factionId }));
  if (!here.length && !gm) return null;
  return (
    <div className="small">
      {here.length > 0 && (
        <p style={{ margin: '0.4rem 0' }}>
          <b>Detachments here:</b>{' '}
          {here.map((f) => (
            <span key={f.id} className="tag" style={{ borderColor: factionColor(c, f.nexus?.factionId) }}>
              {emblemLayers(f.emblem) ? <EmblemBadge emblem={f.emblem} size={14} /> : <Icon name="g:barbute" />} {detachmentName(c, forces, f)}
            </span>
          ))}
        </p>
      )}
      {gm && elsewhere.length > 0 && (
        <select value="" aria-label="Move a detachment here" data-tip="Place a detachment here by hand, outside orders"
          onChange={(e) => { const f = elsewhere.find((x) => x.id === e.target.value); if (f) move(f); }}>
          <option value="">Move a detachment here…</option>
          {elsewhere.map((f) => <option key={f.id} value={f.id}>{detachmentName(c, forces, f)} ({positionOf(c, f)?.name})</option>)}
        </select>
      )}
    </div>
  );
}

/** A held planet's production: its bank, its buildings, and starting a new one. Held empty space gets a station's one slot. */
function ProductionBox({ s }: { s: Sector }) {
  const { state, update } = useStore();
  const [pick, setPick] = useState('');
  const [payerId, setPayer] = useState('');
  const forces = state.forces.filter((f) => f.nexus?.factionId === s.owner);
  const b = pick ? buildingById(pick) : undefined;
  // Shards come from the chosen force, or the richest one.
  const payer = forces.find((f) => f.id === payerId) ?? [...forces].sort((x, y) => y.umbraShards - x.umbraShards)[0];
  const c = state.campaign;
  const owner = c?.factions.find((f) => f.id === s.owner);
  const block = pick ? buildBlock(s, pick, payer, c) : undefined;
  const station = isStation(s);
  const banked = station && c ? factionBanked(c, s.owner!) : s.bank ?? 0;
  // What the owner can build here: researched, home-only ones at home, and nothing that needs production on a station.
  const options = BUILDINGS.filter((x) => !hasBuilding(s, x.id) && knows(owner, x) && (!x.homeOnly || s.type === 'home') && !(station && x.producing));
  const locked = BUILDINGS.filter((x) => !knows(owner, x)).length;
  const k = s.construction;
  const going = k ? buildingById(k.id) : undefined;
  const built = s.buildings ?? [];
  const free = freeSlots(s, c ?? undefined);
  const today = localDate();
  const edit = (fn: (x: Sector, c: Campaign, forces: Force[]) => void) => update((d) => {
    const x = d.campaign?.sectors.find((y) => y.id === s.id);
    if (!x || !d.campaign) return;
    fn(x, d.campaign, d.forces);
    d.campaign.updatedAt = nowIso();
  });
  const price = (x: { cost: number; shards: number }) => `${x.cost} Materials${x.shards ? ` + ${umbraShards(x.shards)}` : ''}`;
  // What a building costs here: an Architect Warlord's faction pays less.
  const priced = (x: { cost: number; shards: number }) => ({ ...x, cost: buildCost(x, s, c ?? undefined) });
  const rate = productionRate(s, c ?? undefined);
  const cap = bankCap(s, c ?? undefined);
  const trade = tradeBonus(s, c ?? undefined);
  const X = PRODUCTION.exchange;
  const coreBlocked = c ? coreBlock(c, s) : 'No campaign';
  const trade1 = (t: ExchangeTrade) => (c ? exchangeBlock(c, s, t, payer) : 'No campaign');
  return (
    <div className="small" style={{ margin: '0.5rem 0' }}>
      {station ? (
        <div>
          <b><Glyph g={STATION_GLYPH} /> Space station</b>{' '}
          <span className="muted" data-tip={`It has no bank: its ${PRODUCTION.station.perRound} Materials a round go to your nearest bank (the next nearest when full), and its building costs ${PRODUCTION.station.extra} Materials more, taken from your nearest banks.`}>
            +{PRODUCTION.station.perRound} a round to your nearest bank · {banked} Materials banked across your sectors
          </span>
        </div>
      ) : (
        <div>
          <b><Icon name="g:anvil" /> Production</b>{' '}
          <span className="muted" data-tip={`Banks ${rate} Materials each round${trade ? ` (${trade} from its Trade Hub)` : ''}, up to ${cap}. Lost if the sector is taken.`}>
            {s.bank ?? 0}/{cap} Materials banked · +{rate} a round
          </span>
        </div>
      )}
      <div className="muted" style={{ marginTop: '0.25rem' }}>
        Buildings: {built.length + (k ? 1 : 0)} of {buildingSlots(s, c ?? undefined)} slots used{s.core && <> · <span className="tag gold" data-tip="Building Expansion: one more building slot"><Icon name="g:diamonds" /> Building Expansion</span></>}
      </div>
      {built.map((id) => {
        const x = buildingById(id);
        return (
          <div key={id} className="row" data-tip={x?.desc}>
            <span className="grow">
              <Glyph g={x?.icon} /> {x?.name ?? id} {x?.rule === 'table' && <span className="tag" data-tip="Not applied by the app: remember it at the table">at the table</span>}{' '}
              <span className="muted">— {x?.desc}</span>
            </span>
            <button className="ghost icon" aria-label={`Tear down ${x?.name ?? id}`} data-tip="Tear down (no refund)"
              onClick={() => confirmAction(`Tear down the ${x?.name ?? id} at ${s.name}? There's no refund.`) && edit((y) => demolish(y, id))}><Icon name="l:x" /></button>
          </div>
        );
      })}
      {k && (
        <div className="row" data-tip={going?.desc}>
          <span className="grow">
            <Icon name="g:crane" /> {going?.name ?? k.id} <span className="tag gold">building</span>{' '}
            <span className="muted">— done when round {k.round} ends. Paid {price({ cost: k.supply, shards: k.shards })}.</span>
          </span>
          <button className="ghost" data-tip="Stop building for a full refund"
            onClick={() => confirmAction(`Stop building the ${going?.name ?? k.id}? The ${price({ cost: k.supply, shards: k.shards })} paid comes back.`)
              && edit((y, cc, fs) => cancelBuilding(y, fs, today, uid, cc))}>Cancel</button>
        </div>
      )}
      {!k && free > 0 && (
        <>
          <div className="row" style={{ marginTop: '0.25rem' }}>
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Building to start" style={{ minWidth: 0, flex: 1 }}>
              <option value="">Start a building…</option>
              {options.map((x) => (
                <option key={x.id} value={x.id}>{x.icon} {x.name} — {price(priced(x))}</option>
              ))}
            </select>
            <button className="primary" disabled={!pick || !!block} data-tip={block} onClick={() => {
              edit((y, c, fs) => void build(c, y, pick, fs.find((f) => f.id === payer?.id), today, uid));
              toast(`${b!.name} started at ${s.name}. Done at round end.`);
              setPick('');
            }}>Start</button>
          </div>
          {b && (
            <div className="muted" style={{ marginTop: '0.25rem' }}>
              {b.desc}{' '}
              {b.shards > 0 && forces.length > 1 && (
                <label>Shards from{' '}
                  <select value={payer?.id ?? ''} onChange={(e) => setPayer(e.target.value)} aria-label="Force paying the Umbra Shards">
                    {forces.map((f) => <option key={f.id} value={f.id}>{f.name} ({umbraShards(f.umbraShards)})</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
          {b && <div className={block ? '' : 'muted'}>{block ? <span className="tag red">{block}</span>
            : <>Costs {buildCost(b, s, c ?? undefined)} of {banked} banked Materials{station ? ` across your sectors (nearest first; ${PRODUCTION.station.extra} of it for building out here)` : ''}{b.shards ? <> and {b.shards} of {payer?.name}'s {payer?.umbraShards} Umbra Shards</> : ''} now. Done when the round ends.</>}</div>}
        </>
      )}
      {!k && free > 0 && locked > 0 && <div className="muted">{locked} more building{locked === 1 ? '' : 's'} to research in the tech tree.</div>}
      {!k && free <= 0 && <div className="muted">All slots full. Tear one down (<Icon name="l:x" />) to build something else.</div>}
      {hasBuilding(s, 'exchange') && (
        <div className="row" style={{ marginTop: '0.25rem' }}>
          <span className="grow"><Icon name="l:arrow-left-right" /> Grand Exchange{s.exchanged === (c?.round ?? 1) ? <span className="muted"> — traded this round</span> : <span className="muted"> — once a round, with {payer?.name ?? 'a force'}</span>}</span>
          {([['buyShard', `${X.materials} Materials → ${umbraShards(X.shards)}`], ['sellShard', `${umbraShards(X.shards)} → ${X.back} Materials`]] as [ExchangeTrade, string][]).map(([t, label]) => (
            <button key={t} disabled={!!trade1(t)} data-tip={trade1(t)} onClick={() => {
              edit((y, cc, fs) => {
                const f = fs.find((x) => x.id === payer?.id);
                if (f) exchange(cc, y, t, f, today, uid);
              });
              toast(`Traded ${label} at ${s.name}.`);
            }}>{label}</button>
          ))}
        </div>
      )}
      {s.type === 'planet' && !s.core && (owner?.cores ?? 0) > 0 && (
        <div className="row" style={{ marginTop: '0.25rem' }}>
          <span className="grow"><Icon name="g:diamonds" /> {owner?.name} has {owner?.cores} Building Expansion{owner?.cores === 1 ? '' : 's'}: install one here for a permanent extra slot.</span>
          <button disabled={!!coreBlocked} data-tip={coreBlocked} onClick={() => confirmAction(`Install a Building Expansion at ${s.name}? It can't be moved and stays if the planet is taken.`)
            && edit((y, cc) => void installCore(cc, y))}>Install</button>
        </div>
      )}
      <details className="muted" style={{ marginTop: '0.25rem' }}>
        <summary>How building works</summary>
        <ul style={{ margin: '0.25rem 0', paddingLeft: '1.2rem' }}>
          <li>A sector builds <b>one building at a time</b>. Pay at the start; it's <b>done when the round ends</b> and works from the next round.</li>
          <li>Buildings cost this sector's banked Materials. Stronger ones also cost Umbra Shards from one of your forces.</li>
          <li>Tier 1 buildings are known from the start. Research the rest in the tech tree. Some are home-only.</li>
          <li>The app doesn't apply buildings marked <i>at the table</i>: remember them when you play here.</li>
          <li>Cancel before the round ends for a full refund.</li>
          <li>If the sector is taken, its bank and any unfinished building are lost. Finished buildings stay for the new owner.</li>
          {station
            ? <li>A space station makes <b>{PRODUCTION.station.perRound} Materials a round</b>, sent to your nearest bank (the next nearest when full). It has <b>one slot</b> and no bank: its building costs <b>{PRODUCTION.station.extra} Materials more</b>, taken from your nearest banks (a cancel puts them back in the nearest). It makes no units, so buildings that need production can't go here.</li>
            : <>
              <li>Produce new units here from your faction's panel, paid from the same bank.</li>
              <li>Hold a stretch of empty space and it's a space station: +{PRODUCTION.station.perRound} Materials a round to your nearest bank, and one building for {PRODUCTION.station.extra} Materials more.</li>
            </>}
        </ul>
      </details>
    </div>
  );
}

function SectorEditor({ c, s, setSector, setC, onDone, onDeleted }: {
  c: Campaign; s: Sector; setSector: (fn: (s: Sector) => void) => void; setC: SetC; onDone: () => void; onDeleted: () => void;
}) {
  const benefits = BENEFITS.filter((b) => b.type === s.type);
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="fields">
      <label className="field span-all">Name<TextField value={s.name} onCommit={(v) => setSector((d) => void (d.name = v || d.name))} /></label>
      <label className="field">
        Type
        <select value={s.type} onChange={(e) => setSector((d) => {
          d.type = e.target.value as SectorType;
          if (!BENEFITS.some((b) => b.type === d.type && b.id === d.benefit)) d.benefit = undefined;
          if (d.type === 'voidspawn') d.owner = ECHOES.id;
        })}>
          {SECTOR_TYPE_KEYS.map((t) => <option key={t} value={t}>{SECTOR_TYPES[t].label}</option>)}
        </select>
      </label>
      <label className="field">
        Controlled by
        <select value={s.owner ?? ''} disabled={s.type === 'voidspawn'} onChange={(e) => setSector((d) => void (d.owner = e.target.value || undefined))}>
          <option value="">Unclaimed</option>
          {sidesOf(c).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      {benefits.length > 0 && (
        <label className="field span-all">
          Benefit
          <select value={s.benefit ?? ''} onChange={(e) => setSector((d) => void (d.benefit = e.target.value || undefined))}>
            <option value="">— choose —</option>
            {benefits.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      <div className="span-all row small">
        <label className="row"><input type="checkbox" checked={!!s.reinforced} onChange={(e) => setSector((d) => void (d.reinforced = e.target.checked || undefined))} /> Reinforced</label>
        {s.type === 'void' && <label className="row"><input type="checkbox" checked={!!s.rewardClaimed} onChange={(e) => setSector((d) => void (d.rewardClaimed = e.target.checked || undefined))} /> Reward claimed</label>}
      </div>
      <label className="field span-all">Lore<TextArea value={s.notes} rows={4} placeholder="Lore, terrain, rumours…" onCommit={(v) => setSector((d) => void (d.notes = v))} /></label>
      <div className="span-all row">
        <button onClick={() => setSector((d) => { const r = rollSector(d.type); d.name = r.name; d.notes = r.notes; })} data-tip="Random name and lore"><Icon name="g:perspective-dice-six-faces-six" /> Reroll name &amp; lore</button>
      </div>
      <div className="span-all row">
        {s.image && <img className="sector-art thumb" src={s.image} alt="" />}
        <button onClick={() => fileRef.current?.click()}>{s.image ? 'Replace art' : 'Add art'}</button>
        {s.image && <button className="ghost" onClick={() => setSector((d) => void (d.image = undefined))}>Remove art</button>}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try {
            const url = await readImageAsDataUrl(file, 384);
            setSector((d) => void (d.image = url));
          } catch (err) {
            toast((err as Error).message, 'error');
          }
        }} />
      </div>
      <div className="span-all row">
        <button className="primary" onClick={onDone}>Done</button>
        <span className="spacer" />
        <button className="ghost" onClick={() => setSector((d) => void (d.q = d.r = undefined))} data-tip="Keeps the sector in the list">Take off map</button>
        <button className="danger" data-tip="Delete the sector (asks first)" onClick={() => {
          if (!confirmAction(`Delete ${s.name}? Its log entries will show "Deleted sector". This can't be undone.`)) return;
          setC((d) => void (d.sectors = d.sectors.filter((x) => x.id !== s.id)));
          onDeleted();
        }}>Delete</button>
      </div>
    </div>
  );
}

function EmptyHex({ c, h, unplaced, setC }: { c: Campaign; h: Hex; unplaced: Sector[]; setC: SetC }) {
  const [type, setType] = useState<SectorType>('planet');
  const [place, setPlace] = useState('');
  const col = h.q + Math.floor(h.r / 2) + 1;
  return (
    <>
      <h3>Open space</h3>
      <p className="muted small">Column {col}, row {h.r + 1}.</p>
      <div className="fields">
        <label className="field span-all">
          New sector
          <span className="row">
            <select value={type} onChange={(e) => setType(e.target.value as SectorType)}>
              {SECTOR_TYPE_KEYS.map((t) => <option key={t} value={t}>{SECTOR_TYPES[t].label}</option>)}
            </select>
            <button className="primary" onClick={() => setC((d) => void d.sectors.push({ id: uid(), type, q: h.q, r: h.r, ...rollSector(type) }))}>Create</button>
          </span>
        </label>
        {unplaced.length > 0 && (
          <label className="field span-all">
            Place an existing sector
            <span className="row">
              <select value={place} onChange={(e) => setPlace(e.target.value)}>
                <option value="">— choose —</option>
                {unplaced.map((s) => <option key={s.id} value={s.id}>{s.name} ({factionName(c, s.owner)})</option>)}
              </select>
              <button disabled={!place} onClick={() => setC((d) => { const s = d.sectors.find((x) => x.id === place); if (s) [s.q, s.r] = [h.q, h.r]; })}>Place</button>
            </span>
          </label>
        )}
      </div>
    </>
  );
}

function GenerateDialog({ c, setC, onClose }: { c: Campaign; setC: SetC; onClose: () => void }) {
  const forces = useStore().state.forces;
  // Never smaller than the default, so an old small map grows to fit the default sector counts.
  const fit = defaultMap(c.factions.length);
  const base = { cols: Math.max(fit.cols, c.map?.cols ?? 0), rows: Math.max(fit.rows, c.map?.rows ?? 0) };
  const [o, setO] = useState<GenOptions>({
    cols: base.cols, rows: base.rows, seed: randomSeed(), counts: defaultCounts(c.factions.length, base.cols, base.rows), startingSectors: 1,
    replace: c.sectors.some((s) => !isStronghold(s)),
  });
  const set = (p: Partial<GenOptions>) => setO({ ...o, ...p });
  // A new size resets the counts to fill the same share of it.
  const resize = (cols: number, rows: number) => set({ cols, rows, counts: defaultCounts(c.factions.length, cols, rows) });
  const setCount = (t: keyof GenCounts, n: number) => set({ counts: { ...o.counts, [t]: n } });
  const total = c.factions.length + Object.values(o.counts).reduce((a, b) => a + b, 0);
  const tooSmall = total > o.cols * o.rows;
  const keep = c.sectors.filter((s) => !isStronghold(s)).length;

  const run = () => {
    if (o.replace && keep && !confirmAction(`Replace deletes ${keep} sector${keep === 1 ? '' : 's'}, with their lore and art. Continue?`)) return;
    setC((d) => {
      generateMap(d, o);
      rateSectors(d, forces, rng(o.seed + ':mods'), { reroll: true });
    });
    toast('Map generated.');
    onClose();
  };

  return (
    <Modal title="Generate sector map" onClose={onClose} wide
      footer={<><span className="muted small grow">{tooSmall ? `${total} sectors won't fit on a ${o.cols}×${o.rows} grid.` : `${total} sectors on a ${o.cols}×${o.rows} grid.`}</span><button onClick={onClose}>Cancel</button><button className="primary" onClick={run}>Generate</button></>}>
      {c.factions.length === 0 && <p className="small" style={{ color: 'var(--warn)' }}>Add factions first — their home sectors are spread across the map.</p>}
      <div className="cols-2">
        <div className="fields">
          <label className="field">Columns<Stepper value={o.cols} min={3} onChange={(n) => resize(Math.min(n, 30), o.rows)} /></label>
          <label className="field">Rows<Stepper value={o.rows} min={3} onChange={(n) => resize(o.cols, Math.min(n, 30))} /></label>
          <label className="field span-all">
            Seed
            <span className="row"><input value={o.seed} onChange={(e) => set({ seed: e.target.value })} /><button onClick={() => set({ seed: randomSeed() })} data-tip="New seed" aria-label="New seed"><Icon name="g:perspective-dice-six-faces-six" /></button></span>
            <span className="muted small">The same seed and settings give the same map.</span>
          </label>
          <label className="field span-all">
            Starting sectors per faction
            <Stepper value={o.startingSectors} min={0} onChange={(n) => set({ startingSectors: n })} />
            <span className="muted small">Each faction takes its nearest unclaimed sectors (never void).</span>
          </label>
        </div>
        <div className="fields">
          {(Object.keys(o.counts) as (keyof GenCounts)[]).map((t) => (
            <label key={t} className="field" data-tip={SECTOR_TYPES[t].desc}><span><Glyph g={GLYPH[t]} /> {SECTOR_TYPES[t].label}</span><Stepper value={o.counts[t]} min={0} onChange={(n) => setCount(t, n)} /></label>
          ))}
          <label className="span-all row small">
            <input type="checkbox" checked={o.replace} onChange={(e) => set({ replace: e.target.checked })} />
            Replace existing sectors (keeps home sectors and Voidspawns)
          </label>
          {!o.replace && <p className="span-all muted small" style={{ margin: 0 }}>Existing sectors stay and count toward the totals. Only gaps are filled.</p>}
        </div>
      </div>
    </Modal>
  );
}

/** Styles inlined into the exported PNG, which can't see the page's stylesheet. */
const MAP_EXPORT_CSS = `
  .hex-blank { fill: rgba(255,255,255,0.015); stroke: rgba(255,255,255,0.09); }
  .hex-glyph { fill: #c9a24a; font: 20px Georgia, serif; text-anchor: middle; }
  .hex-research .hex-glyph { fill: #8fc1e3; }
  .hex-void .hex-glyph { fill: #5fb3b3; }
  .hex-archive .hex-glyph { fill: #e3c97a; }
  .hex-anomaly .hex-glyph { fill: #b583d6; }
  .hex-empty .hex-glyph { fill: #666; }
  .hex-name { fill: #d9d4c7; font: 600 7.5px 'Segoe UI', sans-serif; text-anchor: middle; paint-order: stroke; stroke: #07080b; stroke-width: 2.5px; }
  .hex-mark { fill: #d9d4c7; font: 11px sans-serif; text-anchor: middle; }
  .hex-echo { fill: #e05a4a; font-size: 13px; }
  .hex-force-n { fill: #07080b; font: 700 8px sans-serif; text-anchor: middle; }
  .band-road { fill: none; stroke: #e05a4a; stroke-width: 2px; stroke-dasharray: 5 4; opacity: 0.85; }
`;

const MARK_TIP = `The ${ECHOES.name} are massing here. It falls at round end unless your detachment stands here `
  + `or someone breaks the mark by winning a Battle against the ${ECHOES.name}.`;

/** A sector the Echoes have marked: who's holding the line, and a way to break the mark with a Battle won against them. */
function EchoMarkTag({ c, s, gm, viewer, setC }: { c: Campaign; s: Sector; gm: boolean; viewer: string; setC: SetC }) {
  const forces = useStore().state.forces;
  const m = markOn(c, s.id);
  if (!m || s.owner === ECHOES.id) return null;
  const held = holders(c, s, forces);
  // The GM breaks for whoever has a break to spend; a player only for their own faction.
  const can = c.factions.filter((f) => (gm || f.id === viewer) && breaksLeft(c, f.id) > 0);
  const breakIt = (factionId: string) => {
    setC((d) => void breakMark(d, s.id, factionId));
    toast(`${factionName(c, factionId)} broke the ${ECHOES.name}' mark on ${s.name}.`);
  };
  if (m.brokenBy)
    return <>
      <span className="tag green"><Icon name="g:shield" /> Mark broken by {factionName(c, m.brokenBy)}: the {ECHOES.name} won't take it this round</span>
      {gm && <button className="small" onClick={() => setC((d) => restoreMark(d, s.id))} data-tip="Undo the break">Restore mark</button>}
    </>;
  return <>
    <span className={`tag ${held.length ? 'green' : 'red'}`} data-tip={MARK_TIP}>
      <Icon name="g:hazard-sign" /> The {ECHOES.name} are massing here{held.length ? `: ${held.map((id) => factionName(c, id)).join(', ')} hold${held.length === 1 ? 's' : ''} the line` : ': it falls when the round ends'}
    </span>
    {!held.length && can.map((f) => (
      <button key={f.id} className="small" onClick={() => breakIt(f.id)}
        data-tip={`Spend ${f.name}'s Battle win against the ${ECHOES.name} this round to keep them out of ${s.name}`}>
        Break this mark{gm && can.length > 1 ? ` (${f.name})` : ''}
      </button>
    ))}
  </>;
}

/** Let the Void Echoes spread one sector by hand (the Echoes also spread when the GM ends a round). */
function SpreadButton({ c, setC }: { c: Campaign; setC: SetC }) {
  if (!c.sectors.some((s) => s.owner === ECHOES.id)) return null;
  const options = spreadTargets(c);
  const spread = () => {
    if (!confirmAction(`Let the ${ECHOES.name} spread into a random neighbouring sector?`)) return;
    const target = pickSpread(c);
    if (!target) return;
    setC((d) => void spreadInto(d, target.id));
    toast(`The ${ECHOES.name} spread to ${target.name}.`);
  };
  return (
    <button onClick={spread} disabled={!options.length}
      data-tip={options.length ? `Spread into one of ${options.length} neighbouring sector${options.length === 1 ? '' : 's'} at random` : 'No neighbouring sector to spread into'}>
      <Icon name="g:biohazard" /> {ECHOES.name} spread
    </button>
  );
}
