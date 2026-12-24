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
/** (A screen at 50 a second counts as quick.) */
const QUICK = 21;
/** Quick windows in a row before a better look is tried, and the most that wait grows to when tries keep failing. */
const PATIENCE = 6;
const MOST_PATIENCE = 48;
/** The slowest screen there is (30 a second: a phone saving power), with a little to spare. If the barest look's frames
 *  come this quick and no quicker, that is taken for the screen's own pace: slow, then, is `OVER` that and quick `ABOUT` it. */
const SLOWEST_SCREEN = 34.8;
const OVER = 1.15;
const ABOUT = 1.05;
/** Averages this near (ms) at the full look and at the barest: the drawing makes no difference. */
const ALIKE = 1.5;

export class Quality {
  level = 0;
  private sum = 0;
  private last = 0;
  private n = 0;
  private good = 0;
  private patience = PATIENCE;
  /** The average gap before the latest run of steps down. */
  private before = 0;
  /** The screen's own gap, once the barest look has shown it to be a slow one (0: it keeps up with 60). */
  private pace = 0;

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
    // It can do better than it did: the phone has stopped saving power.
    if (avg <= QUICK) this.pace = 0;
    if (avg > Math.max(SLOW, this.pace * OVER)) {
      this.good = 0;
      if (this.level === 0) this.before = avg;
      if (this.level < LOOKS.length - 1) {
        // Each step down makes the next try for better wait longer, so it can't flicker between two looks.
        this.patience = Math.min(MOST_PATIENCE, this.patience * 1.5);
        this.level++;
        return true;
      }
      if (avg > SLOWEST_SCREEN) return false;
      this.pace = avg;
      this.patience = PATIENCE;
      if (Math.abs(avg - this.before) > ALIKE) return false;
      this.level = 0;
      return true;
    }
    if (avg > Math.max(QUICK, this.pace * ABOUT)) {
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
