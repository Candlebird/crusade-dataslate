import { memo, useMemo } from 'react';
import type { Campaign, Force, Sector, SectorType } from '../model/types';
import { emblemLayers } from '../model/emblem';
import { hexCorners, hexKey, isPlaced, rng, toPixel, type Hex } from '../rules/hexmap';
import { ECHOES, SECTOR_TYPES, activeCrisis, activeEvent, factionColor, factionName, lordById, stormed } from '../rules/nexus';
import { markOn } from '../rules/voidspawn';
import { allWorks } from '../rules/greatWorks';
import { aiDefended, ratingFor } from '../rules/difficulty';
import { isReinforced, isStation } from '../rules/production';
import type { Sight } from '../rules/fog';
import { detachmentName } from '../rules/detachments';
import { EmblemShapes } from './Emblem';
import { GLYPHS, SvgIcon } from './Icon';

/** Circumradius of a hex, in the map's own units. */
export const SIZE = 40;
export const GLYPH: Record<SectorType, string> = { home: '♜', planet: '◉', research: '⌬', void: '✠', anomaly: '✺', empty: '·', voidspawn: '☣', archive: '❖' };
export const STATION_GLYPH = '🛰';
/** A space station that's built (or building) something: held empty space with a building. */
export const hasStation = isStation;
export const MARK_TIP = `The ${ECHOES.name} are massing here. It falls at round end unless your detachment stands here `
  + `or someone breaks the mark by winning a battle against the ${ECHOES.name}.`;

/** A sector's glyph drawn in the map: its icon, a space station's, or the plain dot for empty space. */
function HexGlyph({ type, x, y, station }: { type: SectorType; x: number; y: number; station?: boolean }) {
  const g = station ? STATION_GLYPH : GLYPH[type];
  const name = GLYPHS[g];
  return name ? <SvgIcon name={name} x={x} y={y - 4} size={18} className="hex-glyph" /> : <text x={x} y={y + 3} className="hex-glyph">{g}</text>;
}

interface Bounds { x0: number; y0: number; w: number; h: number }

/** Space behind the hexes: drawn once per map, never again on a pan, a zoom or an order. */
export const MapSky = memo(function MapSky({ seed, bounds }: { seed: string; bounds: Bounds }) {
  const stars = useMemo(() => {
    const rand = rng(seed);
    const n = Math.round((bounds.w * bounds.h) / 900);
    // Two paths rather than a thousand circles: a dot is a round-capped line of no length.
    const dots = { dim: '', bright: '' };
    for (let i = 0; i < n; i++) {
      const at = `M${(bounds.x0 + rand() * bounds.w).toFixed(1)} ${(bounds.y0 + rand() * bounds.h).toFixed(1)}h0`;
      dots[rand() < 0.12 ? 'bright' : 'dim'] += at;
    }
    return dots;
  }, [seed, bounds]);
  const nebulae = useMemo(() => {
    const rand = rng(seed + '-neb');
    const hues = ['#5fb3b3', '#8e44ad', '#b3352b', '#c9a24a'];
    return Array.from({ length: 3 }, () => ({ x: bounds.x0 + rand() * bounds.w, y: bounds.y0 + rand() * bounds.h, r: (0.25 + rand() * 0.3) * Math.max(bounds.w, bounds.h), c: hues[Math.floor(rand() * hues.length)] }));
  }, [seed, bounds]);
  return (
    <g pointerEvents="none">
      <defs>
        {nebulae.map((n, i) => (
          <radialGradient key={i} id={`neb${i}`}>
            <stop offset="0" stopColor={n.c} stopOpacity="0.22" />
            <stop offset="1" stopColor={n.c} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      <rect x={bounds.x0 - bounds.w} y={bounds.y0 - bounds.h} width={bounds.w * 3} height={bounds.h * 3} fill="#07080b" />
      {nebulae.map((n, i) => <circle key={i} cx={n.x} cy={n.y} r={n.r} fill={`url(#neb${i})`} />)}
      <path d={stars.dim} stroke="#fff" strokeWidth={1.4} strokeLinecap="round" opacity={0.5} />
      <path d={stars.bright} stroke="#fff" strokeWidth={2.4} strokeLinecap="round" opacity={0.75} />
    </g>
  );
});

/** Everything one hex shows, as plain values: a hex whose values are the same as before isn't drawn again. */
interface Tile {
  q: number; r: number; label: string; sel: boolean; at: boolean; seen: 'blank' | Sight;
  id?: string; type?: SectorType; name?: string; image?: string; col?: string; moving?: boolean; front?: boolean; dim?: boolean;
  station?: boolean; reinforced?: boolean; claimed?: boolean; storm?: string; crisis?: string; guardian?: string; echo?: boolean; rating?: number; cut?: number;
  force?: string; forces?: number; forceCol?: string; emblem?: string;
}

const same = (a: { t: Tile }, b: { t: Tile }) => {
  const keys = Object.keys(b.t) as (keyof Tile)[];
  return keys.length === Object.keys(a.t).length && keys.every((k) => a.t[k] === b.t[k]);
};

const HexTile = memo(function HexTile({ t }: { t: Tile }) {
  const p = toPixel(t, SIZE);
  const at = { 'data-q': t.q, 'data-r': t.r, role: 'button', tabIndex: t.at ? 0 : -1, 'aria-label': t.label };
  const edge = hexCorners(p.x, p.y, SIZE - 1);
  const sel = t.sel ? ' hex-sel' : '';
  if (t.seen === 'blank') return <polygon {...at} className={`hex hex-blank${sel}`} points={edge} />;
  if (t.seen === 'remembered') {
    // Seen before: its type and name, nothing of who holds it now.
    return (
      <g {...at} className={`hex hex-${t.type}${sel}`} opacity={0.45}>
        <polygon points={edge} className="hex-base" fill="#121418" />
        <polygon points={edge} fill="none" className="hex-edge" stroke="#4a525c" strokeWidth={1} strokeDasharray="3 3" />
        <HexGlyph type={t.type!} x={p.x} y={p.y} />
        <text x={p.x} y={p.y + 21} className="hex-name">{t.name}</text>
      </g>
    );
  }
  const layers = t.emblem ? emblemLayers(JSON.parse(t.emblem)) : undefined;
  return (
    <g {...at} className={`hex hex-${t.type}${sel}${t.front ? ' hex-front' : ''}${t.moving ? ' hex-moving' : ''}`} opacity={t.dim ? 0.45 : 1}>
      <polygon points={edge} className="hex-base" fill={t.type === 'empty' ? '#0e1014' : '#1a1d22'} />
      {t.image && <>
        <defs><clipPath id={`clip-${t.id}`}><polygon points={edge} /></clipPath></defs>
        <image href={t.image} x={p.x - SIZE} y={p.y - SIZE} width={SIZE * 2} height={SIZE * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#clip-${t.id})`} opacity="0.75" />
      </>}
      {t.col && <polygon points={edge} fill={t.col} fillOpacity={t.image ? 0.15 : 0.3} />}
      <polygon points={hexCorners(p.x, p.y, SIZE - (t.col ? 3 : 1))} fill="none" className="hex-edge" stroke={t.col ?? (t.front ? '#5fb3b3' : '#4a525c')} strokeWidth={t.col || t.front ? 3 : 1} />
      <HexGlyph type={t.type!} x={p.x} y={p.y} station={t.station} />
      <text x={p.x} y={p.y + 21} className="hex-name">{t.name}</text>
      {t.reinforced && <SvgIcon name="g:checked-shield" x={p.x - 15} y={p.y - 21} size={11} className="hex-mark" title="Reinforced" />}
      {t.claimed && <SvgIcon name="g:check-mark" x={p.x + 15} y={p.y - 21} size={11} className="hex-mark" title="Reward claimed" />}
      {t.storm && <SvgIcon name="g:tornado" x={p.x} y={p.y - 21} size={11} className="hex-mark" title={t.storm} />}
      {t.crisis && <SvgIcon name="g:crowned-skull" x={p.x - 15} y={p.y - 21} size={11} className="hex-mark" title={t.crisis} />}
      {t.guardian && <SvgIcon name="g:warlord-helmet" x={p.x + 15} y={p.y - 21} size={11} className="hex-mark" title={t.guardian} />}
      {t.echo && <SvgIcon name="g:hazard-sign" x={p.x + 19} y={p.y + 9} size={11} className="hex-mark hex-echo" title={MARK_TIP} />}
      {t.rating !== undefined && <text x={p.x} y={p.y + 32} className="hex-diff" data-tip={`AI garrison: ${t.rating} Supply${t.cut ? ` (raids cut it ${Math.round(t.cut * 100)}%)` : ''}`}>{t.rating}</text>}
      {t.force && (
        <g className="hex-force" transform={`translate(${p.x - 21}, ${p.y - 3})`} data-tip={t.force}>
          {/* The first detachment's emblem if it has one, ringed in its faction's colour; else the plain marker. */}
          {layers ? <>
            <circle r={9} fill="#07080b" stroke={t.forceCol} strokeWidth={1.6} />
            <g transform="translate(-7 -7) scale(0.14)"><EmblemShapes layers={layers} /></g>
            {t.forces! > 1 && <>
              <circle cx={7} cy={-7} r={4.2} fill={t.forceCol} stroke="#07080b" strokeWidth={1} />
              <text x={7} y={-5} className="hex-force-n" style={{ fontSize: 6 }}>{t.forces}</text>
            </>}
          </> : <>
            <circle r={6.5} fill={t.forceCol} stroke="#07080b" strokeWidth={1.5} />
            {t.forces! > 1 ? <text y={3} className="hex-force-n">{t.forces}</text> : <SvgIcon name="g:barbute" x={0} y={0} size={9} className="hex-force-n" />}
          </>}
        </g>
      )}
    </g>
  );
}, same);

/** Every hex of the map. Work out what each one shows, then only the changed ones are drawn again. */
export const MapHexes = memo(function MapHexes({ c, all, forces, posted, sight, viewAs, front, sel, at, moving }: {
  c: Campaign; all: Hex[]; forces: Force[]; posted: Map<string, Force[]>; sight: (s: Sector) => Sight; viewAs: string;
  /** Sectors in reach this round, when the map is seen as a faction. */
  front: Set<string> | null;
  sel?: string;
  /** The one hex the Tab key stops at; the arrow keys move it. */
  at?: string;
  moving?: string | null;
}) {
  const tiles = useMemo(() => {
    const bySector = new Map(c.sectors.filter(isPlaced).map((s) => [hexKey(s.q, s.r), s]));
    const crisis = activeCrisis(c);
    // Great Works show through the fog, so a hex says so whatever else is known of it.
    const works = new Map(allWorks(c).filter((w) => w.status !== 'lost').map((w) => [w.site!.id, `Great Work: ${w.def.name}`]));
    return all.map((h): Tile => {
      const key = hexKey(h.q, h.r);
      const s = bySector.get(key);
      const seen: Sight = s ? sight(s) : 'hidden';
      const base = { q: h.q, r: h.r, sel: sel === key, at: at === key };
      if (!s || seen === 'hidden') return { ...base, seen: 'blank', label: [viewAs ? 'Uncharted space' : 'Empty hex', s && works.get(s.id)].filter(Boolean).join(', ') };
      const name = s.name.length > 16 ? `${s.name.slice(0, 15)}…` : s.name;
      const what = `${s.name}, ${SECTOR_TYPES[s.type].label}`;
      if (seen === 'remembered') return { ...base, seen, id: s.id, type: s.type, name, label: [what, 'out of sight', works.get(s.id)].filter(Boolean).join(', ') };
      // Detachments: your own always, anyone else's only while you can see the sector.
      const here = posted.get(s.id) ?? [];
      const inReach = !!front?.has(s.id);
      const mark = markOn(c, s.id);
      const rating = aiDefended(s) ? ratingFor(s, viewAs, c) : undefined;
      const names = here.map((x) => detachmentName(c, forces, x)).join(', ');
      return {
        ...base, seen, id: s.id, type: s.type, name, image: s.image, col: factionColor(c, s.owner), moving: moving === s.id, front: inReach,
        dim: !!front && s.owner !== viewAs && !inReach,
        station: hasStation(s), reinforced: isReinforced(s), claimed: s.type === 'void' && !!s.rewardClaimed,
        storm: stormed(c, s.id) ? `${activeEvent(c)?.name}: can't be attacked this round` : undefined,
        crisis: crisis?.sectorId === s.id ? `Nexus Crisis: ${lordById(crisis.lord)?.name}` : undefined,
        guardian: s.guardian && `Guardian: ${s.guardian.name} (${s.guardian.tier})`,
        echo: !!mark && !mark.brokenBy, rating, cut: s.cut,
        force: names || undefined, forces: here.length, forceCol: here.length ? factionColor(c, here[0].nexus?.factionId) ?? '#888' : undefined,
        emblem: here[0]?.emblem ? JSON.stringify(here[0].emblem) : undefined,
        label: [what, factionName(c, s.owner), names && `here: ${names}`, rating !== undefined && `garrison ${rating} Supply`, inReach && 'in reach', works.get(s.id)].filter(Boolean).join(', '),
      };
    });
  }, [c, all, forces, posted, sight, viewAs, front, sel, at, moving]);
  return <>{tiles.map((t) => <HexTile key={hexKey(t.q, t.r)} t={t} />)}</>;
});

/** The hex an arrow key moves to: along the row, or straight up and down the map. */
export function stepHex(h: Hex, key: string): Hex | undefined {
  const col = h.q + Math.floor(h.r / 2);
  switch (key) {
    case 'ArrowLeft': return { q: h.q - 1, r: h.r };
    case 'ArrowRight': return { q: h.q + 1, r: h.r };
    case 'ArrowUp': return { q: col - Math.floor((h.r - 1) / 2), r: h.r - 1 };
    case 'ArrowDown': return { q: col - Math.floor((h.r + 1) / 2), r: h.r + 1 };
  }
}
