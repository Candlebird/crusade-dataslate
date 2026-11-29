import { drawEmblem } from '../Emblem';
import type { Side } from '../../rules/skirmish/data';
import { modelsLeft, type Agent, type Fight } from '../../rules/versus/fight';

// Drawing a wave mode's field, top-down: the screen is a view onto field inches, possibly turned a quarter (a long
// Muster field on a tall phone). Units are discs with their portrait, a health bar and, for squads, models left.

export interface View {
  /** Screen pixels an inch. */
  s: number;
  /** Field inches to screen pixels, and back. */
  to(x: number, y: number): [number, number];
  from(px: number, py: number): [number, number];
}

/**
 * A view that fits a `w` × `h` inch field into the box (at `ox`, `oy`, size `bw` × `bh` pixels), centred. With `turn`,
 * the field is turned so its x runs up the screen (x = 0 at the bottom): for a wide field on a tall screen.
 */
export function fitView(w: number, h: number, ox: number, oy: number, bw: number, bh: number, turn = false): View {
  const fw = turn ? h : w;
  const fh = turn ? w : h;
  const s = Math.max(0.1, Math.min(bw / fw, bh / fh));
  const x0 = ox + (bw - fw * s) / 2;
  const y0 = oy + (bh - fh * s) / 2;
  if (!turn) return { s, to: (x, y) => [x0 + x * s, y0 + y * s], from: (px, py) => [(px - x0) / s, (py - y0) / s] };
  return {
    s,
    to: (x, y) => [x0 + y * s, y0 + (w - x) * s],
    from: (px, py) => [w - (py - y0) / s, (px - x0) / s],
  };
}

/** The field's ground: a flat fill with a faint grid every `grid` inches. */
export function drawGround(ctx: CanvasRenderingContext2D, v: View, w: number, h: number, fill: string, grid = 6) {
  const [ax, ay] = v.to(0, 0);
  const [bx, by] = v.to(w, h);
  ctx.fillStyle = fill;
  ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = grid; x < w; x += grid) {
    const [x1, y1] = v.to(x, 0);
    const [x2, y2] = v.to(x, h);
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  for (let y = grid; y < h; y += grid) {
    const [x1, y1] = v.to(0, y);
    const [x2, y2] = v.to(w, y);
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
}

/** A rectangle of field inches, filled or outlined. */
export function fieldRect(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, w: number, h: number, fill?: string, stroke?: string) {
  const [ax, ay] = v.to(x, y);
  const [bx, by] = v.to(x + w, y + h);
  const rx = Math.min(ax, bx);
  const ry = Math.min(ay, by);
  const rw = Math.abs(bx - ax);
  const rh = Math.abs(by - ay);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(rx, ry, rw, rh);
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
  }
}

/** Shots of the last moment: a line for each ranged volley, a flash for each strike. */
export function drawShots(ctx: CanvasRenderingContext2D, v: View, f: Fight, colors: Record<Side, string>) {
  for (const s of f.shots) {
    const age = f.t - s.t;
    if (age > 0.35 || age < 0) continue;
    const [x0, y0] = v.to(s.x0, s.y0);
    const [x1, y1] = v.to(s.x1, s.y1);
    ctx.globalAlpha = 1 - age / 0.35;
    if (s.melee) {
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath();
      ctx.arc((x0 + x1) / 2, (y0 + y1) / 2, Math.max(2, v.s * 0.5), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = colors[s.side];
      ctx.lineWidth = Math.max(1, v.s * 0.15);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/** One agent: a building as a square, a unit as a disc with its portrait; health bar and name when there's room. */
export function drawAgent(ctx: CanvasRenderingContext2D, v: View, a: Agent, color: string, o: { sel?: boolean; ghost?: boolean; label?: string; noBar?: boolean } = {}) {
  const [x, y] = v.to(a.x, a.y);
  const r = Math.max(3, a.r * v.s);
  ctx.globalAlpha = o.ghost ? 0.55 : 1;
  if (o.sel) {
    ctx.fillStyle = 'rgba(255, 235, 140, 0.3)';
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#15161b';
  if (a.struct) {
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    if (a.u.face.length && r >= 6) drawEmblem(ctx, a.u.face, x - r * 0.8, y - r * 0.8, r * 1.6);
    else if (/^#[0-9a-f]{6}$/i.test(color)) {
      // A building with no portrait (a castle, a treasury): tinted in its side's colour.
      ctx.fillStyle = `${color}33`;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = o.sel ? 3 : 2;
    ctx.strokeRect(x - r, y - r, r * 2, r * 2);
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (a.u.face.length && r >= 6) drawEmblem(ctx, a.u.face, x - r * 0.8, y - r * 0.8, r * 1.6);
    ctx.strokeStyle = color;
    ctx.lineWidth = o.sel ? 3 : r >= 6 ? 2 : 1.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (!o.noBar && a.hp < a.max - 1e-6) {
    const bw = Math.max(10, r * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - bw / 2, y - r - 5, bw, 3);
    ctx.fillStyle = color;
    ctx.fillRect(x - bw / 2, y - r - 5, (bw * a.hp) / a.max, 3);
  }
  const label = o.label ?? (a.u.size > 1 && r >= 5 ? `×${modelsLeft(a)}` : '');
  if (label) {
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    // A faceless building wears its label inside; anything else, under it.
    if (a.struct && !a.u.face.length && r >= 6) {
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y);
      ctx.textBaseline = 'alphabetic';
    } else ctx.fillText(label, x, y + r + 10);
  }
  ctx.globalAlpha = 1;
}

/** Size a canvas to its box at the screen's pixel density; its 2D context, drawing in CSS pixels. */
export function fitCanvas(c: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
