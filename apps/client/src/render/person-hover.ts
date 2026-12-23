/**
 * M6: the person under the resting pointer (lit plate, pointer cursor). The listener only remembers the
 * newest position; the world view asks once per frame, and again while the pointer rests, because the
 * camera and the crowd move under it. A pressed button (camera drag) is no hover.
 */
import { pointerNdc } from '../input/pointer';

/** A resting pointer is looked at again this often (ms). */
const REST_INTERVAL_MS = 200;
/** Class of the viewport while a person is under the pointer (ui/styles/npc-plate.css). */
const HOVER_CLASS = 'viewport--person';

export interface HoverPoint {
  readonly ndcX: number;
  readonly ndcY: number;
}

export class PersonHover {
  private event: PointerEvent | null = null;
  private fresh = false;
  private askedAtMs = Number.NEGATIVE_INFINITY;
  private shown = false;

  constructor(private readonly container: HTMLElement) {
    container.addEventListener('pointermove', this.onMove);
    container.addEventListener('pointerleave', this.onLeave);
  }

  /** Where to look now: a point, `none` = over nothing of the world, null = nothing new. */
  due(nowMs = performance.now()): HoverPoint | 'none' | null {
    if (!this.fresh && nowMs - this.askedAtMs < REST_INTERVAL_MS) return null;
    const left = this.event === null;
    if (left && !this.fresh) return null;
    this.fresh = false;
    this.askedAtMs = nowMs;
    const { event } = this;
    if (!event || event.buttons !== 0) return 'none';
    const canvas = this.container.querySelector('canvas');
    const ndc = canvas
      ? pointerNdc(event.clientX, event.clientY, canvas.getBoundingClientRect())
      : null;
    return ndc ? { ndcX: ndc.x, ndcY: ndc.y } : 'none';
  }

  show(person: boolean): void {
    if (person === this.shown) return;
    this.shown = person;
    this.container.classList.toggle(HOVER_CLASS, person);
  }

  dispose(): void {
    this.show(false);
    this.container.removeEventListener('pointermove', this.onMove);
    this.container.removeEventListener('pointerleave', this.onLeave);
  }

  private readonly onMove = (event: PointerEvent): void => {
    this.event = event;
    this.fresh = true;
  };

  private readonly onLeave = (): void => {
    this.event = null;
    this.fresh = true;
  };
}
