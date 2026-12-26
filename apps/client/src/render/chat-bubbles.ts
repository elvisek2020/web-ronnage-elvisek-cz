/**
 * M4.7 speech bubbles (docs/milestones/M4.7.md §10.6, ADR 0023 §7): CSS2D labels above the heads
 * of players who said something in Okolí. One bubble per entity (a new line replaces it), shown
 * for `bubbleDurationS(text)` seconds, then faded out over `BUBBLE_FADE_S`. The bubble follows the
 * drawn figure (`positionOf` = `PlayerFigures.position`), so only figures in the area of interest
 * get one; a figure that left the view loses its bubble. The text arrives already masked and is
 * written through `textContent` only. Width and the three-line clamp are CSS (`.chat-bubble`).
 */
import { Group, type Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { BubbleRef } from './nameplate-declutter';

/** Shortest and longest time a bubble stays fully visible (s). */
export const BUBBLE_MIN_S = 4;
export const BUBBLE_MAX_S = 10;
/** Extra visible time per code point of the text (s). */
export const BUBBLE_PER_CODE_POINT_S = 0.06;
/** Fade-out after the visible time (s). */
export const BUBBLE_FADE_S = 0.5;
/** Height of the bubble's lower edge above the head (m). */
export const BUBBLE_LIFT_M = 0.55;
/** Upper bound of bubbles at once (oldest dropped first). */
const MAX_BUBBLES = 32;

/** `clamp(4 + 0.06 × codePoints, 4, 10)` seconds. */
export function bubbleDurationS(text: string): number {
  const length = [...text].length;
  return Math.min(
    BUBBLE_MAX_S,
    Math.max(BUBBLE_MIN_S, BUBBLE_MIN_S + BUBBLE_PER_CODE_POINT_S * length),
  );
}

/** Opacity of a bubble `ageS` seconds old; `alive` false once it faded out completely. */
export function bubbleState(ageS: number, durationS: number): { alive: boolean; opacity: number } {
  if (ageS < durationS) return { alive: true, opacity: 1 };
  const fade = (ageS - durationS) / BUBBLE_FADE_S;
  return fade >= 1 ? { alive: false, opacity: 0 } : { alive: true, opacity: 1 - fade };
}

/** Drawn position of a figure (`PlayerFigures.position`); null when it is not visible. */
export type BubbleAnchor = (
  entityId: number,
) => { x: number; y: number; z: number; top: number } | null;

interface Bubble {
  object: CSS2DObject;
  element: HTMLElement;
  /** Handed to the nameplate declutter every frame (one object per bubble). */
  ref: BubbleRef;
  bornMs: number;
  durationS: number;
}

export class ChatBubbles {
  private readonly group = new Group();
  private readonly bubbles = new Map<number, Bubble>();
  private enabled = true;

  /** `showS` = every bubble stays this long, else by the length of its text. */
  constructor(
    scene: Scene,
    private readonly showS: number | null = null,
  ) {
    this.group.name = 'chat-bubbles';
    scene.add(this.group);
  }

  get count(): number {
    return this.bubbles.size;
  }

  /** Bubbles on/off (chat setting); off removes the visible ones. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  /** Shows `text` above `entityId` (replacing its previous bubble); placed on the next update. */
  show(entityId: number, text: string, nowMs: number): void {
    if (!this.enabled || text === '') return;
    this.drop(entityId);
    const element = document.createElement('div');
    element.className = 'chat-bubble';
    const box = document.createElement('div');
    box.className = 'chat-bubble__box';
    const body = document.createElement('div');
    body.className = 'chat-bubble__text';
    body.textContent = text;
    box.append(body);
    element.append(box);
    const object = new CSS2DObject(element);
    object.center.set(0.5, 1);
    object.visible = false;
    this.group.add(object);
    this.bubbles.set(entityId, {
      object,
      element,
      ref: { object, element },
      bornMs: nowMs,
      durationS: this.showS ?? bubbleDurationS(text),
    });
    while (this.bubbles.size > MAX_BUBBLES) {
      const oldest = this.bubbles.keys().next();
      if (oldest.done) break;
      this.drop(oldest.value);
    }
  }

  /** Every frame: follow the figures, fade, drop expired bubbles and those of hidden figures. */
  update(nowMs: number, positionOf: BubbleAnchor): void {
    for (const [id, bubble] of this.bubbles) {
      const state = bubbleState((nowMs - bubble.bornMs) / 1000, bubble.durationS);
      const at = state.alive ? positionOf(id) : null;
      if (!at) {
        this.drop(id);
        continue;
      }
      bubble.object.position.set(at.x, at.y + at.top + BUBBLE_LIFT_M, at.z);
      bubble.object.visible = true;
      bubble.element.style.opacity = String(state.opacity);
    }
  }

  /**
   * The shown bubble of `entityId` (nameplate declutter: it moves up with its owner's nameplate),
   * null when there is none or it is not placed yet.
   */
  anchorOf(entityId: number): BubbleRef | null {
    const bubble = this.bubbles.get(entityId);
    return bubble?.object.visible ? bubble.ref : null;
  }

  clear(): void {
    for (const id of [...this.bubbles.keys()]) this.drop(id);
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }

  private drop(entityId: number): void {
    const bubble = this.bubbles.get(entityId);
    if (!bubble) return;
    this.bubbles.delete(entityId);
    // CSS2DObject removes its element only when it is removed itself.
    bubble.object.removeFromParent();
  }
}
