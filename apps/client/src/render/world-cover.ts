/**
 * M4.15 (docs/milestones/M4.15.md §5): the loading screen or the travel veil covers the world.
 * While it is up nobody sees the canvas, so the renderer draws nothing and the scene builds with a
 * larger budget per frame (`build`); then the finished scene is drawn a few times behind the cover
 * (`draw`: shader variants, shadow map, texture uploads) and only after that the cover goes away.
 * Page-wide like `world-occlusion.ts`: there is one world view.
 */
export type WorldCoverPhase =
  /** The player sees the world. */
  | 'none'
  /** Covered, the scene is being built: no frame is drawn. */
  | 'build'
  /** Covered, frames are drawn to warm the GPU up. */
  | 'draw';

/** Time the scene may spend building per frame while it is covered (ms). */
export const COVERED_BUILD_BUDGET_MS = 40;

let phase: WorldCoverPhase = 'none';

export function setWorldCover(next: WorldCoverPhase): void {
  phase = next;
}

export function worldCover(): WorldCoverPhase {
  return phase;
}

/** True while the player cannot see the world (models then appear at once instead of fading in). */
export function worldCovered(): boolean {
  return phase !== 'none';
}
