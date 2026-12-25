/**
 * The walking stick under the left thumb (docs/modules/client-touch.md „Páčka“). Pure: `pointer.ts` says what the finger
 * does, `ui/touch/stick.ts` says where a stick may begin and draws it. What it orders goes the way of the movement keys
 * (`WorldInput.moveAxes` → `SteerController`), so the server, the prediction and every rule about held keys are the same.
 */
import { NO_MOVE_AXES, type MoveAxes } from './steer-keys';

/** Radius of the stick (px at interface size 1): so far a thumb has to go. */
export const STICK_RADIUS_PX = 76;
/** Shares of the radius. In the middle the character stands. */
export const STICK_DEAD = 0.14;
/** Further out it runs: the server knows two speeds, walking and running. */
export const STICK_RUN = 0.55;
/** It walks again only this much further in, so that a thumb on the border does not stumble. */
export const STICK_RUN_SLACK = 0.1;
/** Directions of a whole turn: a trembling thumb is no new order, and the eight of the keys are among them. */
const DIRECTIONS = 256;

export interface StickPlace {
  /** Client px. */
  readonly area: Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom'>;
  readonly radiusPx: number;
}

/** What a finger `dx`, `dy` px from the middle orders. `running` = it runs already. */
export function stickAxes(dx: number, dy: number, radiusPx: number, running: boolean): MoveAxes {
  const share = Math.hypot(dx, dy) / radiusPx;
  if (!(share >= STICK_DEAD)) return NO_MOVE_AXES;
  const step = (2 * Math.PI) / DIRECTIONS;
  const local = Math.round(Math.atan2(dx, -dy) / step) * step;
  return {
    forward: Math.cos(local),
    right: Math.sin(local),
    run: share > STICK_RUN - (running ? STICK_RUN_SLACK : 0),
  };
}

/** The held stick, for whoever draws it (client px). */
export interface HeldStick {
  readonly middle: { readonly x: number; readonly y: number };
  readonly dx: number;
  readonly dy: number;
  readonly radiusPx: number;
  readonly axes: MoveAxes;
}

export class TouchStick {
  private place: (() => StickPlace | null) | null = null;
  private finger: number | null = null;
  private now: HeldStick | null = null;
  private readonly watchers = new Set<(stick: HeldStick | null) => void>();

  /** Where a stick may begin now (asked at every press, null = nowhere). Without anybody here there is none. */
  offer(place: () => StickPlace | null): () => void {
    this.place = place;
    return () => {
      if (this.place !== place) return;
      this.release();
      this.place = null;
    };
  }

  /** Hears every change of the stick, null = let go. Returns how to stop that. */
  watch(watcher: (stick: HeldStick | null) => void): () => void {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  }

  /** May a finger that comes down here become the stick? */
  covers(x: number, y: number): boolean {
    const area = this.place?.()?.area;
    return !!area && x >= area.left && x < area.right && y >= area.top && y < area.bottom;
  }

  get held(): HeldStick | null {
    return this.now;
  }

  get axes(): MoveAxes {
    return this.now?.axes ?? NO_MOVE_AXES;
  }

  /** The finger came down at `middle`. */
  begin(finger: number, middle: { readonly x: number; readonly y: number }): void {
    const radiusPx = this.place?.()?.radiusPx;
    if (!radiusPx) return;
    this.finger = finger;
    this.now = { middle: { x: middle.x, y: middle.y }, dx: 0, dy: 0, radiusPx, axes: NO_MOVE_AXES };
  }

  move(finger: number, x: number, y: number): void {
    const { now } = this;
    if (!now || finger !== this.finger) return;
    const { middle, radiusPx } = now;
    const [dx, dy] = [x - middle.x, y - middle.y];
    this.tell({ ...now, dx, dy, axes: stickAxes(dx, dy, radiusPx, now.axes.run === true) });
  }

  /** That finger is gone, or whoever holds the stick has to let go: the finger has to come down anew. */
  release(finger: number | null = this.finger): void {
    if (!this.now || finger !== this.finger) return;
    this.finger = null;
    this.tell(null);
  }

  private tell(stick: HeldStick | null): void {
    this.now = stick;
    for (const watcher of this.watchers) watcher(stick);
  }
}

/** The one of the page: the world input and the picture of the stick meet here. */
export const worldStick = new TouchStick();
