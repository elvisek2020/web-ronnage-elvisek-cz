/**
 * Animation level of detail (M4.3 §7.6): the nearest `maxAnimatedFigures` GLB figures within
 * `animationLodDistanceM` of the camera target advance their mixer every frame, all others (and
 * every figure off screen) at the reduced rate (10 Hz, `animator.ts`). Pure apart from the callbacks; deterministic for ties
 * (stable sort keeps the input order).
 */

export interface LodEntry {
  readonly distanceSq: number;
  /** false = off screen: always the reduced rate (default true). */
  readonly visible?: boolean;
  setFullRate(full: boolean): void;
  /** Lets the figure cast a shadow or not (`assignShadowCasters`). */
  setCastShadow?(cast: boolean): void;
}

/**
 * Shadow casters among the figures: the nearest `maxCasters` (visible first, then by distance)
 * cast, the rest do not. Every figure in the sun's shadow frustum is drawn a second time in the
 * shadow pass, which doubled the draw calls of a crowded square (browser measurement: 648 → 288
 * calls with shadows off and 25 figures). Returns how many cast.
 */
export function assignShadowCasters(entries: readonly LodEntry[], maxCasters: number): number {
  const limit = Number.isFinite(maxCasters) ? Math.max(Math.floor(maxCasters), 0) : 0;
  const sorted = [...entries].sort((a, b) => {
    const va = a.visible === false ? 1 : 0;
    const vb = b.visible === false ? 1 : 0;
    return va !== vb ? va - vb : a.distanceSq - b.distanceSq;
  });
  let casting = 0;
  for (const entry of sorted) {
    const cast = casting < limit;
    entry.setCastShadow?.(cast);
    if (cast) casting += 1;
  }
  return casting;
}

/** Shadow-casting figures for a quality profile: a quarter of the full-rate animated ones. */
export function shadowFigureLimit(maxAnimatedFigures: number): number {
  return Number.isFinite(maxAnimatedFigures) ? Math.max(Math.ceil(maxAnimatedFigures / 4), 1) : 1;
}

/** Marks the entries; returns how many animate at the full rate. */
export function assignAnimationLod(
  entries: readonly LodEntry[],
  maxAnimated: number,
  lodDistanceM: number,
): number {
  const limit = Number.isFinite(maxAnimated) ? Math.max(Math.floor(maxAnimated), 0) : 0;
  const maxSq = Number.isFinite(lodDistanceM) && lodDistanceM > 0 ? lodDistanceM * lodDistanceM : 0;
  const sorted = [...entries].sort((a, b) => a.distanceSq - b.distanceSq);
  let full = 0;
  for (const entry of sorted) {
    const near = full < limit && entry.distanceSq <= maxSq && entry.visible !== false;
    entry.setFullRate(near);
    if (near) full += 1;
  }
  return full;
}
