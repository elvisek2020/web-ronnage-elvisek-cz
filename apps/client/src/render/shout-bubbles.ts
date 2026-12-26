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

export class ShoutBubbles implements WorldLayer {
  readonly id = 'shouts';
  private readonly bubbles: ChatBubbles;
  private readonly at = new Map<number, { x: number; z: number; top: number }>();

  /** `placeOf` = where the state has it, null = it is gone; then the words stay where they were. */
  constructor(
    scene: Scene,
    private readonly placeOf: (id: number) => Shouter | null,
    showS: number,
  ) {
    this.bubbles = new ChatBubbles(scene, showS);
  }

  show(id: number, text: string, nowMs: number): void {
    const place = this.placeOf(id);
    if (!place) return;
    this.at.set(id, { ...place });
    this.bubbles.show(id, text, nowMs);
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
