import { drawEmblem } from '../Emblem';
import type { Side } from '../../rules/skirmish/data';
import { modelsLeft, unitOf, type Body, type Fx, type Shot, type World } from '../../rules/skirmish/sim';
import type { Ground } from '../../rules/skirmish/terrain';

// Drawing a Skirmish field: the ground as a bitmap redrawn only where it changed, then water, units, shots and effects.

/** World x and y at the screen's top-left, and screen pixels per world pixel. */
export interface Cam { x: number; y: number; s: number }

export interface Overlay {
  sel?: Body;
  /** The enemy it would strike. */
  foe?: { x: number; y: number; r: number };
  /** Where the selected unit ends its move, if it moves. */
  ghost?: { x: number; y: number };
  /** How far it can go: a ring for a flier, a band for a walker. */
  reach?: { x: number; y: number; r: number; flying: boolean };
  aim?: [number, number][];
  /** Deployment zones, shaded across the field's height. */
  zones?: { x0: number; x1: number; color: string }[];
  /** Rings on the field: how near an enemy a unit may go, how far a Scout may move. */
  rings?: { x: number; y: number; r: number; color: string }[];
  /** The aim handle, on the screen: a line from the body to a knob to drag (dim until an aim is set). */
  handle?: { x0: number; y0: number; x: number; y: number; set: boolean };
  shots: Shot[];
  colors: Record<Side, string>;
  /** Units that can't act this turn (resting), drawn dim. */
  dim: Set<Body>;
  frame: number;
  /** Less motion was asked for: nothing pulses or ripples on its own. */
  still?: boolean;
}

const hash = (x: number, y: number) => ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) & 15;

export class GroundPainter {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;

  constructor(private readonly g: Ground) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = g.w;
    this.canvas.height = g.h;
    this.ctx = this.canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(g.w, g.h);
    this.paint(0, 0, g.w - 1, g.h - 1);
    // A phone may drop the canvas's pixels to free memory, and hand it back blank: paint it all again then.
    this.canvas.addEventListener('contextrestored', () => { this.stale = true; });
  }

  /** The canvas lost what was painted on it (it comes back blank). */
  private stale = false;
  /** A cheap mark in the corner of the canvas: if it reads back empty, the canvas was wiped. */
  private checked = 0;

  /** Repaint what the turn has blown away (or everything, if the canvas was wiped). */
  update(w: World) {
    if (++this.checked % 30 === 0 && !this.stale) this.stale = this.wiped();
    if (this.stale) {
      this.stale = false;
      w.dirty.length = 0;
      this.ctx.putImageData(this.img, 0, 0);
      return;
    }
    for (const [x0, y0, x1, y1] of w.dirty.splice(0)) this.paint(x0, y0, x1, Math.min(this.g.h - 1, y1 + 5));
  }

  /** Whether the canvas has lost its pixels: the bottom row is always earth, so it should never read back clear. */
  private wiped(): boolean {
    const lost = (this.ctx as CanvasRenderingContext2D & { isContextLost?: () => boolean }).isContextLost?.();
    if (lost) return false; // Wait for it to come back (contextrestored).
    const { w, h, solid } = this.g;
    const x = solid.indexOf(1, (h - 1) * w) - (h - 1) * w;
    if (x < 0) return false;
    try {
      return this.ctx.getImageData(x, h - 1, 1, 1).data[3] === 0;
    } catch {
      return false;
    }
  }

  private paint(x0: number, y0: number, x1: number, y1: number) {
    const { w, h, solid } = this.g;
    const d = this.img.data;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        const o = i * 4;
        if (!solid[i]) { d[o + 3] = 0; continue; }
        let top = 0;
        while (top < 4 && y - top - 1 >= 0 && solid[i - (top + 1) * w]) top++;
        const n = hash(x, y);
        if (top < 3) {
          d[o] = 92 + n; d[o + 1] = 150 + n * 2; d[o + 2] = 64; d[o + 3] = 255;
        } else {
          const k = 1 - (y / h) * 0.45;
          d[o] = (118 + n * 2) * k; d[o + 1] = (86 + n) * k; d[o + 2] = (58 + n) * k; d[o + 3] = 255;
        }
      }
    }
    this.ctx.putImageData(this.img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }
}

const stamps = new WeakMap<Fx, number>();
/** Frames a damage number stays up after the last hit it counts. */
const HURT = 130;

export function drawField(ctx: CanvasRenderingContext2D, w: World, cam: Cam, vw: number, vh: number, painter: GroundPainter, o: Overlay) {
  const X = (x: number) => (x - cam.x) * cam.s;
  const Y = (y: number) => (y - cam.y) * cam.s;
  // Sky.
  const sky = ctx.createLinearGradient(0, 0, 0, vh);
  sky.addColorStop(0, '#1d2a44');
  sky.addColorStop(1, '#5b6f8f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, vw, vh);
  // Far hills, drifting slower than the field.
  ctx.fillStyle = '#34405a';
  ctx.beginPath();
  ctx.moveTo(0, vh);
  for (let sx = 0; sx <= vw + 20; sx += 20) {
    const wx = cam.x * 0.4 + sx / cam.s;
    ctx.lineTo(sx, Y(330) + Math.sin(wx / 90) * 30 * cam.s + Math.sin(wx / 37) * 12 * cam.s);
  }
  ctx.lineTo(vw, vh);
  ctx.fill();

  painter.update(w);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(painter.canvas, X(0), Y(0), w.ground.w * cam.s, w.ground.h * cam.s);

  // Water.
  const wy = Y(w.water);
  ctx.fillStyle = 'rgba(38, 88, 150, 0.88)';
  ctx.fillRect(0, wy, vw, vh - wy);
  ctx.strokeStyle = 'rgba(160, 210, 255, 0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let sx = 0; sx <= vw; sx += 8) ctx.lineTo(sx, wy + Math.sin((sx / cam.s + cam.x) / 18 + (o.still ? 0 : o.frame / 20)) * 2);
  ctx.stroke();

  // Reach and the move's end.
  if (o.reach) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (o.reach.flying) ctx.arc(X(o.reach.x), Y(o.reach.y), o.reach.r * cam.s, 0, Math.PI * 2);
    else {
      ctx.moveTo(X(o.reach.x - o.reach.r), Y(o.reach.y) - 30);
      ctx.lineTo(X(o.reach.x - o.reach.r), Y(o.reach.y) + 30);
      ctx.moveTo(X(o.reach.x + o.reach.r), Y(o.reach.y) - 30);
      ctx.lineTo(X(o.reach.x + o.reach.r), Y(o.reach.y) + 30);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (o.sel && o.ghost) {
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(X(o.ghost.x), Y(o.ghost.y), o.sel.r * cam.s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (o.foe) {
    ctx.strokeStyle = '#ffd27a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(X(o.foe.x), Y(o.foe.y), (o.foe.r + 4) * cam.s, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Units.
  /** Labels drawn so far: the next one moves up clear of them. */
  const labels: [number, number, number][] = [];
  for (const b of w.bodies) {
    if (b.out) continue;
    const u = unitOf(w, b);
    const x = X(b.x);
    const y = Y(b.y);
    const r = b.r * cam.s;
    ctx.globalAlpha = o.dim.has(b) ? 0.55 : 1;
    if (b === o.sel) {
      ctx.fillStyle = 'rgba(255, 235, 140, 0.25)';
      ctx.beginPath();
      ctx.arc(x, y, r + 7 + (o.still ? 0 : Math.sin(o.frame / 8) * 2), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#15161b';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    drawEmblem(ctx, u.face, x - r * 0.8, y - r * 0.8, r * 1.6);
    ctx.strokeStyle = o.colors[b.side];
    ctx.lineWidth = b === o.sel ? 3 : 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    // Health and models left.
    const bw = Math.max(22, r * 2 + 8);
    const by = y - r - 9;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - bw / 2, by, bw, 4);
    ctx.fillStyle = o.colors[b.side];
    ctx.fillRect(x - bw / 2, by, (bw * b.hp) / b.max, 4);
    const n = modelsLeft(w, b);
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.lineWidth = 3;
    const label = u.size > 1 ? `${u.name.slice(0, 14)} ×${n}` : u.name.slice(0, 16);
    const half = ctx.measureText(label).width / 2;
    let ly = by - 4;
    for (let k = 0; k < 4 && labels.some(([lx, y0, h0]) => Math.abs(lx - x) < h0 + half + 2 && Math.abs(y0 - ly) < 12); k++) ly -= 12;
    labels.push([x, ly, half]);
    ctx.strokeText(label, x, ly);
    ctx.fillText(label, x, ly);
    ctx.globalAlpha = 1;
  }

  // Aim line.
  if (o.aim && o.aim.length > 1) {
    ctx.strokeStyle = 'rgba(255, 240, 160, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    o.aim.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Deployment.
  for (const z of o.zones ?? []) {
    ctx.fillStyle = z.color;
    ctx.fillRect(X(z.x0), Y(0), (z.x1 - z.x0) * cam.s, w.ground.h * cam.s);
  }
  for (const r of o.rings ?? []) {
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(X(r.x), Y(r.y), r.r * cam.s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Aim handle.
  const h = o.handle;
  if (h) {
    ctx.globalAlpha = h.set ? 1 : 0.6;
    ctx.strokeStyle = 'rgba(255, 240, 160, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(h.x0, h.y0);
    ctx.lineTo(h.x, h.y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(20, 20, 28, 0.75)';
    ctx.strokeStyle = '#ffe9a0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(h.x, h.y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Four ticks: grab and drag.
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(h.x + dx * 4, h.y + dy * 4);
      ctx.lineTo(h.x + dx * 8, h.y + dy * 8);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Shots.
  for (const s of o.shots) {
    if (s.done || s.wait > 0) continue;
    const big = s.gun.blast > 1;
    ctx.fillStyle = big ? '#ffcf6a' : '#fff6c8';
    ctx.beginPath();
    ctx.arc(X(s.x), Y(s.y), (big ? 3 : 1.6) * Math.max(1, cam.s), 0, Math.PI * 2);
    ctx.fill();
  }

  // Effects, aged by frames since they appeared.
  const hurt = new Map<Body, { n: number; lost: number; age: number }>();
  for (const f of w.fx) {
    if (!stamps.has(f)) stamps.set(f, o.frame);
    const age = o.frame - stamps.get(f)!;
    const x = X(f.x);
    const y = Y(f.y);
    if (f.k === 'boom' && age < 24) {
      ctx.fillStyle = `rgba(255, ${150 + age * 3}, 60, ${1 - age / 24})`;
      ctx.beginPath();
      ctx.arc(x, y, (f.r ?? 10) * cam.s * (0.6 + age / 40), 0, Math.PI * 2);
      ctx.fill();
    } else if ((f.k === 'chip' || f.k === 'miss') && age < 10) {
      ctx.fillStyle = `rgba(255, 230, 160, ${1 - age / 10})`;
      ctx.beginPath();
      ctx.arc(x, y, 3 * cam.s, 0, Math.PI * 2);
      ctx.fill();
    } else if (f.k === 'splash' && age < 30) {
      ctx.strokeStyle = `rgba(200, 230, 255, ${1 - age / 30})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, y, (4 + age) * cam.s, (2 + age / 3) * cam.s, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (f.k === 'strike' && age < 16) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${1 - age / 16})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 14 * cam.s, -1.2, 1.2);
      ctx.stroke();
    } else if (f.k === 'dmg' && f.on) {
      // A volley's hits add up into one number over the unit, rather than a stack of small ones.
      const sum = hurt.get(f.on) ?? { n: 0, lost: 0, age };
      hurt.set(f.on, { n: sum.n + (f.n ?? 0), lost: sum.lost + (f.lost ?? 0), age: Math.min(sum.age, age) });
    }
  }
  for (const [b, d] of hurt) {
    if (d.age >= HURT || d.n < 0.05) continue;
    const text = `−${d.n.toFixed(1)}${d.lost && unitOf(w, b).size > 1 ? ` (${d.lost} lost)` : ''}${b.out ? ' destroyed' : ''}`;
    // Off the field, it still shows at its edge.
    const x = Math.max(30, Math.min(vw - 30, X(b.x)));
    const y = Y(b.y) - b.r * cam.s - 26 - (o.still ? 0 : Math.min(8, d.age * 0.3));
    ctx.globalAlpha = Math.min(1, (HURT - d.age) / 30);
    ctx.font = '700 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff8f7a';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.lineWidth = 4;
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  }
}
