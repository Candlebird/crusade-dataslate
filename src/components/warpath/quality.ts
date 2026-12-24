// Keeping up on a slow phone: when frames run long for a while, the field is drawn with fewer effects, then on a coarser
// canvas; when they've been quick for a while it tries the better look again. The game itself never changes.

/** From the full look down: effects trimmed (`lean`), and the most canvas pixels per CSS pixel. */
export const LOOKS = [{ lean: false, dpr: 2 }, { lean: true, dpr: 2 }, { lean: true, dpr: 1.5 }, { lean: true, dpr: 1 }] as const;

/** Frames looked at together (or, when they crawl, this many ms of them), and the average gap (ms) that counts as slow, or as quick. */
const WINDOW = 90;
const WINDOW_MS = 3000;
/** A lone gap this long is a stall (another tab, the phone waking) and says nothing about the drawing. */
const STALL = 250;
const SLOW = 24;
const QUICK = 18.5;
/** Quick windows in a row before a better look is tried, and the most that wait grows to when tries keep failing. */
const PATIENCE = 6;
const MOST_PATIENCE = 48;
/** The gap of a screen that runs at 30 (a phone saving power), and how near to it counts: if frames sit there at the full
 *  look and at the barest one alike, it isn't the drawing that's slow. */
const THIRTY = 33.3;
const NEAR_THIRTY = 1.5;
const atThirty = (ms: number) => Math.abs(ms - THIRTY) < NEAR_THIRTY;

export class Quality {
  level = 0;
  private sum = 0;
  private last = 0;
  private n = 0;
  private good = 0;
  private patience = PATIENCE;
  /** The average gap before the latest run of steps down. */
  private before = 0;
  /** The screen itself runs at 30: lowering the look buys nothing, so it isn't tried again. */
  private capped = false;

  get look() { return LOOKS[this.level]; }

  /** One frame of play, `gap` ms after the last. Returns true when the look changed. */
  frame(gap: number): boolean {
    const lone = gap > STALL && this.last < STALL / 2;
    this.last = gap;
    if (lone || gap <= 0) return false;
    this.sum += gap;
    if (++this.n < WINDOW && this.sum < WINDOW_MS) return false;
    const avg = this.sum / this.n;
    this.sum = this.n = 0;
    if (avg > SLOW) {
      this.good = 0;
      if (this.capped) return false;
      if (this.level === 0) this.before = avg;
      if (this.level < LOOKS.length - 1) {
        // Each step down makes the next try for better wait longer, so it can't flicker between two looks.
        this.patience = Math.min(MOST_PATIENCE, this.patience * 1.5);
        this.level++;
        return true;
      }
      if (atThirty(avg) && atThirty(this.before)) {
        this.capped = true;
        this.level = 0;
        return true;
      }
      return false;
    }
    if (avg > QUICK) {
      this.good = 0;
      return false;
    }
    if (this.level > 0 && ++this.good >= this.patience) {
      this.good = 0;
      this.level--;
      return true;
    }
    return false;
  }
}
