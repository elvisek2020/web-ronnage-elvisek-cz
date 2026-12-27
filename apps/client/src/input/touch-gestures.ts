/**
 * Fingers on the world (iPad, touch screens; docs/modules/client-touch.md „Prsty ve světě“): a tap is a left click, a
 * finger that rests asks what is under it, two or three dragged fingers turn and tilt the camera and bring it nearer or
 * further when they go apart or together (`pinch.ts`; both the owner's choice, 24 and 27 December 2026; one dragged finger
 * does nothing). A finger that comes down in the area of the stick and moves is the stick (`touch-stick.ts`); while it is
 * held, one dragged finger turns the camera: that makes two.
 * Pure (no DOM, time comes in): `bindWorldInput` feeds it the pointer events of `pointerType` `touch`; mouse, trackpad and
 * pen keep the mouse scheme. Unlike the mouse, a finger clicks when it is lifted: on the way down nobody knows
 * yet whether a second one follows.
 */
import { HOLD_MS, HOLD_TRAVEL_PX } from '../ui/drag/contracts';
import type { ClickedEntity } from './click-intent';
import { Pinch, type CameraMove, type Point } from './pinch';

/** A finger that travelled less (px in total) taps; it rests less calmly than a mouse. */
export const TAP_MAX_TRAVEL_PX = 24;

/** What a resting finger does, null = nothing: then letting go is a tap all the same. */
export interface HoldRule {
  /** The thing becomes the target; a creature is not attacked. */
  readonly select: boolean;
  /** Its name, or the menu of a player (`WorldInputTarget.held`). */
  readonly tell: boolean;
}

export function holdRule(entity: ClickedEntity | null): HoldRule | null {
  switch (entity?.kind) {
    case 'mob':
      return entity.dead ? null : { select: true, tell: false };
    case 'player':
      return { select: true, tell: true };
    case 'loot':
    case 'npc':
      return { select: false, tell: true };
    default:
      return null;
  }
}

/** The finger became the stick; its middle is where it came down. */
export interface StickStart {
  readonly from: Readonly<Point>;
}

/** A finger in the area of the stick that has not moved yet. */
interface Thumb extends Point {
  readonly id: number;
  readonly from: Readonly<Point>;
  /** Beside a finger that began elsewhere: where that one was then, and how far it has gone since. */
  other: { from: Readonly<Point>; way: number } | null;
  /** It has moved far enough beside that one: its next step decides. */
  moved: boolean;
}

export class TouchGestures {
  private readonly fingers = new Map<number, Point>();
  private travel = 0;
  /** Where and when (`timeStamp`) this touch began. */
  private began = { x: 0, y: 0, atMs: 0 };
  /** The finger has not moved since: it may still become a hold. */
  private rests = false;
  /** No tap and no hold: a second finger was there, or the browser took one away. */
  private spent = false;
  /** The rest was used for something: letting go does nothing. */
  private answered = false;
  private thumb: Thumb | null = null;
  private stick: number | null = null;
  /** One finger turns the camera: it moved while the stick was held, and goes on until it is lifted. */
  private alone = false;
  /** Since these very fingers are the ones of the camera; another one, or one less, begins anew. */
  private pinch: Pinch | null = null;

  /** Fingers on the world now, without the stick and a thumb that may become it beside another finger. */
  get count(): number {
    return this.fingers.size;
  }

  /** The camera follows the fingers now. */
  get turning(): boolean {
    return this.fingers.size > 1 || this.alone;
  }

  /** `inArea` = this one may become the stick. True when the finger begins a touch of its own, so it may tap and rest. */
  down(id: number, x: number, y: number, atMs: number, inArea = false): boolean {
    const { thumb } = this;
    const others = this.fingers.size - (thumb && this.fingers.has(thumb.id) ? 1 : 0);
    if (thumb && !inArea && others === 0) {
      // A thumb that rests and a finger elsewhere: until they move each is for itself, so the second one may tap.
      this.fingers.delete(thumb.id);
      thumb.other = { from: { x, y }, way: 0 };
    } else if (thumb) this.pair();
    else if (inArea && this.stick === null && (others < 2 || this.alone)) {
      const [other] = this.fingers.values();
      this.thumb = {
        id,
        x,
        y,
        from: { x, y },
        other: other ? { from: { ...other }, way: 0 } : null,
        moved: false,
      };
      if (other) return false;
    }
    const first = this.fingers.size === 0;
    if (first) {
      this.travel = 0;
      this.began = { x, y, atMs };
      this.rests = true;
      this.spent = false;
      this.answered = false;
    }
    this.fingers.set(id, { x, y });
    this.pinch = null;
    if (!first) this.spent = true;
    return first;
  }

  /** Thumb and finger are the two of the camera after all. */
  private pair(): void {
    const { thumb } = this;
    if (thumb) this.fingers.set(thumb.id, { x: thumb.x, y: thumb.y });
    this.thumb = null;
    this.pinch = null;
    this.spent = true;
  }

  /** The thumb has moved: the stick, or one of two fingers that move together. */
  private moveThumb(thumb: Thumb, x: number, y: number): StickStart | null {
    thumb.x = x;
    thumb.y = y;
    if (Math.hypot(x - thumb.from.x, y - thumb.from.y) < HOLD_TRAVEL_PX) return null;
    if (thumb.other && !this.alone) {
      if (thumb.other.way >= HOLD_TRAVEL_PX / 2) {
        this.pair();
        return null;
      }
      // In a quick turn of the camera both fingers move in one frame, and the browser tells of them one after the other.
      if (!thumb.moved) {
        thumb.moved = true;
        return null;
      }
    }
    this.fingers.delete(thumb.id);
    this.thumb = null;
    this.stick = thumb.id;
    return { from: thumb.from };
  }

  /**
   * What the camera does (the way of the middle of the fingers, and how far they go apart), or that this finger is the stick from now on; null with a
   * single finger.
   */
  move(id: number, x: number, y: number): CameraMove | StickStart | null {
    const { thumb } = this;
    if (thumb?.id === id) {
      const start = this.moveThumb(thumb, x, y);
      if (start) return start;
    }
    const finger = this.fingers.get(id);
    if (!finger) return null;
    if (this.fingers.size > 1) this.pinch ??= new Pinch([...this.fingers.values()]);
    const dx = x - finger.x;
    const dy = y - finger.y;
    this.travel += Math.abs(dx) + Math.abs(dy);
    finger.x = x;
    finger.y = y;
    if (Math.hypot(x - this.began.x, y - this.began.y) >= HOLD_TRAVEL_PX) {
      this.rests = false;
      if (this.stick !== null) this.alone = this.spent = true;
    }
    if (thumb?.other && thumb.id !== id) {
      const { from } = thumb.other;
      thumb.other.way = Math.hypot(x - from.x, y - from.y);
      if (thumb.other.way >= HOLD_TRAVEL_PX && !this.alone) this.pair();
    }
    const { size } = this.fingers;
    if (!this.turning) return null;
    const turn = { dx: dx / size, dy: dy / size };
    return this.pinch?.move([...this.fingers.values()]) ?? turn;
  }

  /** `hold` once per touch, when its only finger has rested long enough. */
  due(nowMs: number): 'hold' | null {
    if (!this.rests || this.spent || this.fingers.size !== 1) return null;
    if (nowMs - this.began.atMs < HOLD_MS) return null;
    this.rests = false;
    return 'hold';
  }

  /** The hold did something (`HoldRule`). */
  answer(): void {
    this.answered = true;
    // What has told its name is no stick any more.
    if (this.thumb && this.fingers.has(this.thumb.id)) this.thumb = null;
  }

  /** Another finger pressed something that is not the world: this one only rested meanwhile, whatever it does now. */
  otherFinger(): void {
    this.spent = true;
  }

  /**
   * What lifting this finger is: a tap, the end of a hold that did something, or nothing (null). A cancelled touch never
   * is a tap.
   */
  up(id: number, atMs: number, cancelled = false): 'tap' | 'told' | null {
    if (this.stick === id) this.stick = null;
    if (this.thumb?.id === id) this.thumb = null;
    if (!this.fingers.delete(id)) return null;
    this.pinch = null;
    if (this.thumb) this.thumb.other = null;
    if (this.fingers.size === 0) this.alone = false;
    // On a page that stood still the timer of the hold may come before a finger that was lifted in time.
    if (this.answered && atMs - this.began.atMs >= HOLD_MS) return 'told';
    if (cancelled) this.spent = true;
    const taps = this.fingers.size === 0 && !this.spent && this.travel < TAP_MAX_TRAVEL_PX;
    return taps ? 'tap' : null;
  }

  has(id: number): boolean {
    return this.fingers.has(id) || this.stick === id || this.thumb?.id === id;
  }

  /** Is another finger than this one counted? */
  hasOther(id: number | undefined): boolean {
    return [...this.fingers.keys(), this.stick, this.thumb?.id].some(
      (it) => it != null && it !== id,
    );
  }

  clear(): void {
    this.fingers.clear();
    this.thumb = null;
    this.stick = null;
    this.pinch = null;
    this.alone = false;
  }
}
