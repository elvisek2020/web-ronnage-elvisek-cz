/**
 * R2.2: the words over the head of a creature that shouts, in the bubbles of the chat (`chat-bubbles.ts`). A layer of the feature `people`:
 * the body is where the state has it, so the words glide after it.
 */
import type { Scene } from 'three';
import { ChatBubbles } from './chat-bubbles';
import { smoothingFactor } from './smoothing';
import type { LayerFrame, WorldLayer } from './world-layer';

/** Over the name of the creature, whose own bubble stands lower (m). */
const LIFT_M = 0.35;
const FOLLOW_RATE = 9;

export interface Shouter {
  readonly x: number;
  readonly z: number;
  /** Height of its head (m). */
  readonly top: number;
}

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
/** Between the banner and the words under it (px). */
const CLEAR_PX = 4;

/** So far down (px) words have to go that would stand behind a banner or above it; `down` = how far they are down already. Pure. */
export function downFrom(banner: Box, words: Box, down: number): number {
  if (words.right <= banner.left || banner.right <= words.left) return 0;
  const top = words.top - down;
  // Higher up than the banner there is only the edge of the page: those words go under it, too.
  return Math.max(0, banner.bottom + CLEAR_PX - top);
}

/**
 * So far up (px, 0 or less) words have to go that would stand behind the panel in the middle of the page (`.hud__death`); whoever beat the character stands
 * right behind it. `moved` = how far they are moved already. Pure.
 */
export function upFrom(panel: Box, words: Box, moved: number): number {
  if (words.right <= panel.left || panel.right <= words.left) return 0;
  const [top, bottom] = [words.top - moved, words.bottom - moved];
  if (bottom <= panel.top - CLEAR_PX || panel.bottom + CLEAR_PX <= top) return 0;
  return panel.top - CLEAR_PX - bottom;
}

export class ShoutBubbles implements WorldLayer {
  readonly id = 'shouts';
  private readonly bubbles: ChatBubbles;
  private readonly at = new Map<number, { x: number; z: number; top: number; down: number }>();

  /**
   * `placeOf` = where the state has it, null = it is gone; then the words stay where they were. `bannersOf` (R2.4) = the banner of the own
   * fight on the page and the frame of the target right below it: who stands far to the north speaks under them, not behind them. `panelsOf` = what lies
   * over the middle of the page: words go above it.
   */
  constructor(
    scene: Scene,
    private readonly placeOf: (id: number) => Shouter | null,
    showS: number,
    private readonly bannersOf: () => readonly Box[] = () => [],
    private readonly panelsOf: () => readonly Box[] = () => [],
  ) {
    this.bubbles = new ChatBubbles(scene, showS);
  }

  /** `at` = where it was, for somebody who is gone or was never in the state. */
  show(
    id: number,
    text: string,
    nowMs: number,
    { at, showS }: { readonly at?: Shouter | undefined; readonly showS?: number | undefined } = {},
  ): void {
    const place = this.placeOf(id) ?? at;
    if (!place) return;
    this.at.set(id, { ...place, down: 0 });
    this.bubbles.show(id, text, nowMs, showS);
  }

  update({ dtS, heightAt, nowMs }: Pick<LayerFrame, 'dtS' | 'heightAt' | 'nowMs'>): void {
    if (this.bubbles.count === 0) {
      if (this.at.size > 0) this.at.clear();
      return;
    }
    const share = smoothingFactor(dtS, FOLLOW_RATE);
    this.bubbles.update(nowMs, (id) => {
      const drawn = this.at.get(id);
      if (!drawn) return null;
      const place = this.placeOf(id);
      if (place) {
        drawn.x += (place.x - drawn.x) * share;
        drawn.z += (place.z - drawn.z) * share;
      }
      const { x, z } = drawn;
      return { x, y: heightAt(x, z), z, top: drawn.top + LIFT_M };
    });
    // Measured where the last frame drew them, and only while somebody speaks.
    const banners = this.bannersOf();
    const panels = this.panelsOf();
    for (const [id, drawn] of this.at) {
      const element = this.bubbles.anchorOf(id)?.element;
      if (!element?.isConnected) continue;
      const words = element.getBoundingClientRect();
      const under = Math.max(0, ...banners.map((banner) => downFrom(banner, words, drawn.down)));
      const down = Math.round(
        under > 0 ? under : Math.min(0, ...panels.map((panel) => upFrom(panel, words, drawn.down))),
      );
      if (down === drawn.down) continue;
      drawn.down = down;
      element.style.setProperty('translate', `0 ${down}px`);
    }
  }

  leave(): void {
    this.bubbles.clear();
    this.at.clear();
  }

  dispose(): void {
    this.leave();
    this.bubbles.dispose();
  }
}
