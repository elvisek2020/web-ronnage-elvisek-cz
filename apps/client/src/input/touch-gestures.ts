/**
 * Fingers on the world (iPad, touch screens): a tap is a left click, two dragged fingers turn and tilt the
 * camera (the owner's choice, 24 December 2026; one dragged finger does nothing, zoom has no gesture yet).
 * Pure (no DOM): `bindWorldInput` feeds it the pointer events of `pointerType` `touch`; mouse, trackpad and
 * pen keep the mouse scheme. Unlike the mouse, a finger clicks when it is lifted: on the way down nobody knows
 * yet whether a second one follows.
 */

/** A finger that travelled less (px in total) taps; it rests less calmly than a mouse. */
export const TAP_MAX_TRAVEL_PX = 24;

export interface CameraMove {
  dx: number;
  dy: number;
}

interface Point {
  x: number;
  y: number;
}

export class TouchGestures {
  private readonly fingers = new Map<number, Point>();
  private travel = 0;
  /** Two fingers were down during this touch: lifting them is no tap. */
  private camera = false;

  /** The camera follows the fingers now. */
  get turning(): boolean {
    return this.fingers.size > 1;
  }

  down(id: number, x: number, y: number): void {
    if (this.fingers.size === 0) {
      this.travel = 0;
      this.camera = false;
    }
    this.fingers.set(id, { x, y });
    if (this.fingers.size > 1) this.camera = true;
  }

  /** What the camera does (the way of the middle of the fingers); null with a single finger. */
  move(id: number, x: number, y: number): CameraMove | null {
    const finger = this.fingers.get(id);
    if (!finger) return null;
    const dx = x - finger.x;
    const dy = y - finger.y;
    this.travel += Math.abs(dx) + Math.abs(dy);
    finger.x = x;
    finger.y = y;
    const { size } = this.fingers;
    return size > 1 ? { dx: dx / size, dy: dy / size } : null;
  }

  /** True when lifting this finger is a tap. A cancelled touch never is one. */
  up(id: number, cancelled = false): boolean {
    if (!this.fingers.delete(id)) return false;
    if (cancelled) this.camera = true;
    return this.fingers.size === 0 && !this.camera && this.travel < TAP_MAX_TRAVEL_PX;
  }

  has(id: number): boolean {
    return this.fingers.has(id);
  }

  clear(): void {
    this.fingers.clear();
  }
}
