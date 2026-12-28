/**
 * When the stage gives up some of its sharpness: a slow device draws fewer pixels rather than fewer pictures. A display that shows
 * only thirty pictures a second (the low power mode of an iPad) is not slow: there they come evenly, whatever is drawn. Pure.
 */

/** Longer than this between two pictures, on average, is slow (ms). */
const SLOW_MS = 24;
/** So many pictures are looked at before anything changes. */
const LOOKED_AT = 90;
/** The rhythm of thirty pictures a second, and how evenly they come then (ms, share of the pictures). */
const HALF_MS = 1000 / 30;
const EVEN_MS = 2.5;
const EVEN_SHARE = 0.85;

export class Pace {
  private readonly last: number[] = [];

  /** One more picture came `frameMs` after the one before; true = draw fewer pixels from now on. */
  slower(frameMs: number): boolean {
    this.last.push(Math.min(frameMs, 100));
    if (this.last.length < LOOKED_AT) return false;
    const mean = this.last.reduce((sum, ms) => sum + ms, 0) / this.last.length;
    const even = this.last.filter((ms) => Math.abs(ms - HALF_MS) < EVEN_MS).length;
    if (mean >= SLOW_MS && even < this.last.length * EVEN_SHARE) {
      this.last.length = 0;
      return true;
    }
    this.last.shift();
    return false;
  }
}
