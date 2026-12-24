// Keeping up on a slow phone: when frames run long for a while, the field is drawn with fewer effects, then on a coarser
// canvas; when they've been quick for a while it tries the better look again. The game itself never changes.

/** From the full look down: effects trimmed (`lean`), and the most canvas pixels per CSS pixel. */
export const LOOKS = [{ lean: false, dpr: 2 }, { lean: true, dpr: 2 }, { lean: true, dpr: 1.5 }, { lean: true, dpr: 1 }] as const;

/** Frames looked at together, and the average gap (ms) that counts as slow, or as quick. */
const WINDOW = 90;
const SLOW = 24;
const QUICK = 18.5;
/** Quick windows in a row before a better look is tried, and the most that wait grows to when tries keep failing. */
const PATIENCE = 6;
const MOST_PATIENCE = 48;
/** A step down must shorten frames by this share, or it wasn't the drawing that was slow. */
const WORTH = 0.06;

export class Quality {
  level = 0;
  private sum = 0;
  private n = 0;
  private good = 0;
  private patience = PATIENCE;
  /** The average gap before the latest run of steps down. */
  private before = 0;
  /** The screen itself is slow (a phone saving power runs at 30): lowering the look buys nothing, so it isn't tried again. */
  private capped = false;

  get look() { return LOOKS[this.level]; }

  /** One frame of play, `gap` ms after the last. Returns true when the look changed. */
  frame(gap: number): boolean {
    // A long stall (another tab, a card, the phone waking) says nothing about the drawing.
    if (gap > 250 || gap <= 0) return false;
    this.sum += gap;
    if (++this.n < WINDOW) return false;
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
      if (avg > this.before * (1 - WORTH)) {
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
