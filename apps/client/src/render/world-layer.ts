/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): what a feature draws in the 3D world. It adds a layer to `WorldView`
 * (`addLayer`) and takes it away again when it is disposed of; the view asks every layer at the places where it asks
 * its own figures, and knows none of them by name. A new hook needs two layers that use it.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import type { Scene } from 'three';
import type { Translate } from '../i18n/translator';
import { reportLater } from '../util/report-later';
import type { PickCandidate } from '../util/targeting';
import type { NameplateRef } from './nameplate-declutter';
import type { RenderQuality } from './render-quality';

interface Ground {
  readonly x: number;
  readonly z: number;
}

export interface LayerContext {
  readonly scene: Scene;
  readonly t: Translate;
  /** Element of the 3D view. */
  readonly container: HTMLElement;
  /** The graphics preset now; a change comes with `applyQuality`. */
  readonly quality: () => RenderQuality;
}

/** Valid only during the call. */
export interface LayerFrame {
  readonly dtS: number;
  /** `performance.now()`. */
  readonly nowMs: number;
  /** Ground or water as it is drawn. */
  readonly heightAt: (x: number, z: number) => number;
  /** Where the own figure is drawn, null = it is not there. */
  readonly self: Ground | null;
  /** What the scene is built around: the own figure, without one the place it is expected at. */
  readonly focus: Ground;
  /** Text of the key `F` ('' = unbound), null = it only picks up now (own drop at hand, a window, dead). */
  readonly keyText: () => string | null;
}

/**
 * When a thing gets the click, next to what else lies under the pointer (`WorldView.pick`):
 * `object` = like an object of a quest (`preferObjectHit`): a creature, a person and an own drop beside it come first;
 * `last` = only where nothing of the game is, before a corpse and before a player behind it (`lastTakesClick`).
 */
export type PickRank = 'object' | 'last';

export interface LayerPicks {
  readonly rank: PickRank;
  /** Volumes with ids of the own range (`PICK_IDS`); the feature behind them owns the click (`PickPart`). */
  readonly candidates: () => Iterable<PickCandidate>;
  /** Pick id of the thing whose drawn plate is under a point of the page. */
  readonly plateAt?: (clientX: number, clientY: number) => number | null;
  /** M6.7: its name for a finger that rests on it; null = not one of this layer. */
  readonly nameOf?: (pickId: number) => string | null;
  /** The thing under the pointer, maybe one of another layer; null = none. */
  readonly setHovered: (pickId: number | null) => void;
}

export interface WorldLayer {
  /** Once in the world. */
  readonly id: string;
  readonly picks?: LayerPicks;
  /** Every frame, after the figures have moved and before the pointer is looked at. */
  update(frame: LayerFrame): void;
  /** Plates that are shown now, for the common layout (`nameplate-declutter.ts`). */
  collectPlates?(out: NameplateRef[]): void;
  /** A talk or a window that wants no names beside it. */
  setPlatesHidden?(hidden: boolean): void;
  /** The map of the zone, null = there is none. A layer that comes later hears of it at once. */
  setScene?(scene: ZoneScene | null, collision: CollisionGrid | null): void;
  /** Pieces near a point that do not have their final look yet: the loading screen and the veil wait for them. */
  loadingNear?(x: number, z: number, radiusM: number): number;
  applyQuality?(quality: RenderQuality): void;
  /** The room is gone, the visit may go on: nothing stays on the page until the next frame with an own figure. */
  leave(): void;
  dispose(): void;
}

export type CreateLayer<T extends WorldLayer> = (ctx: LayerContext) => T;

/**
 * The layers of a `WorldView`, in the order they came. One that throws while it is asked something is reported and taken
 * down (M6.5), so it happens once: the picture, the clicks and the other layers go on, also when a frame asks.
 */
export class WorldLayers {
  private layers: readonly WorldLayer[] = [];
  private zone: Parameters<NonNullable<WorldLayer['setScene']>> | null = null;

  constructor(
    private readonly ctx: LayerContext,
    private readonly failed: (error: Error) => void = reportLater,
  ) {}

  add<T extends WorldLayer>(create: CreateLayer<T>): T {
    const layer = create(this.ctx);
    if (this.layers.some(({ id }) => id === layer.id)) {
      layer.dispose();
      throw new Error(`layer "${layer.id}" is in the world twice`);
    }
    if (this.zone) layer.setScene?.(...this.zone);
    this.layers = [...this.layers, layer];
    return layer;
  }

  /** Takes it down; one that is gone already is fine. */
  remove(layer: WorldLayer): void {
    if (!this.layers.includes(layer)) return;
    this.layers = this.layers.filter((other) => other !== layer);
    layer.dispose();
  }

  update(frame: LayerFrame): void {
    this.each((layer) => layer.update(frame));
  }

  *candidates(rank: PickRank): Iterable<PickCandidate> {
    for (const layer of this.layers) {
      if (layer.picks?.rank !== rank) continue;
      yield* this.ask(layer, ({ picks }) => [...picks!.candidates()], []);
    }
  }

  plateAt(rank: PickRank, clientX: number, clientY: number): number | null {
    for (const layer of this.layers) {
      if (layer.picks?.rank !== rank) continue;
      const id = this.ask(layer, ({ picks }) => picks!.plateAt?.(clientX, clientY) ?? null, null);
      if (id !== null) return id;
    }
    return null;
  }

  nameOf(pickId: number): string | null {
    for (const layer of this.layers) {
      const name = this.ask(layer, ({ picks }) => picks?.nameOf?.(pickId) ?? null, null);
      if (name !== null) return name;
    }
    return null;
  }

  setHovered(pickId: number | null): void {
    this.each(({ picks }) => picks?.setHovered(pickId));
  }

  collectPlates(out: NameplateRef[]): void {
    this.each((layer) => layer.collectPlates?.(out));
  }

  setPlatesHidden(hidden: boolean): void {
    this.each((layer) => layer.setPlatesHidden?.(hidden));
  }

  setScene(scene: ZoneScene | null, collision: CollisionGrid | null): void {
    this.zone = [scene, collision];
    this.each((layer) => layer.setScene?.(scene, collision));
  }

  loadingNear(x: number, z: number, radiusM: number): number {
    const near = (layer: WorldLayer) => layer.loadingNear?.(x, z, radiusM) ?? 0;
    return this.layers.reduce((sum, layer) => sum + this.ask(layer, near, 0), 0);
  }

  applyQuality(quality: RenderQuality): void {
    this.each((layer) => layer.applyQuality?.(quality));
  }

  leave(): void {
    this.each((layer) => layer.leave());
  }

  dispose(): void {
    const { layers } = this;
    this.layers = [];
    this.each((layer) => layer.dispose(), layers);
  }

  private each(run: (layer: WorldLayer) => void, layers = this.layers): void {
    for (const layer of layers) this.ask(layer, run, undefined);
  }

  private ask<T>(layer: WorldLayer, question: (layer: WorldLayer) => T, otherwise: T): T {
    try {
      return question(layer);
    } catch (cause) {
      this.failed(new Error(`layer "${layer.id}" failed: ${String(cause)}`, { cause }));
      try {
        this.remove(layer);
      } catch {
        // It is out of the list; what it could not take down stays in the scene.
      }
      return otherwise;
    }
  }
}
