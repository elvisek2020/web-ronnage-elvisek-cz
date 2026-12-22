/**
 * M6.2 (docs/milestones/M6.2.md §10.6): entities that enter the 96 m AOI window emerge over
 * `FADE_IN_S` instead of popping in: the figure grows from `FADE_IN_SCALE` and rises from just
 * under the ground while its nameplate fades in. Scale and height only (no transparent material
 * swaps, so no shader recompiles and no sorting issues); the fog at the AOI edge hides the rest.
 */
import type { Object3D } from 'three';

/** Duration of the emergence (s). */
export const FADE_IN_S = 0.4;
/** Starting scale share of an emerging figure. */
export const FADE_IN_SCALE = 0.72;
/** Starting depth under the ground (m). */
export const FADE_IN_SINK_M = 0.5;

/** Eased progress 0 → 1 of an emergence `ageS` seconds old (ease-out cubic). Pure. */
export function fadeInProgress(ageS: number): number {
  if (!(ageS > 0)) return 0;
  const t = Math.min(ageS / FADE_IN_S, 1);
  return 1 - Math.pow(1 - t, 3);
}

/** Emergence start times of figures by entity id. */
export class FadeIns {
  private readonly started = new Map<number, number>();

  begin(id: number, nowMs: number): void {
    this.started.set(id, nowMs);
  }

  forget(id: number): void {
    this.started.delete(id);
  }

  /**
   * Applies the emergence to a figure root already placed at its ground position (call after the
   * position update) and to its nameplate element; returns true while it is still emerging.
   */
  apply(id: number, root: Object3D, nameplate: HTMLElement | null, nowMs: number): boolean {
    const start = this.started.get(id);
    if (start === undefined) return false;
    const k = fadeInProgress((nowMs - start) / 1000);
    if (k >= 1) {
      this.started.delete(id);
      root.scale.setScalar(1);
      if (nameplate) nameplate.style.opacity = '';
      return false;
    }
    root.scale.setScalar(FADE_IN_SCALE + (1 - FADE_IN_SCALE) * k);
    root.position.y -= (1 - k) * FADE_IN_SINK_M;
    if (nameplate) nameplate.style.opacity = k.toFixed(3);
    return true;
  }
}
