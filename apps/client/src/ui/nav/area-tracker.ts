/**
 * Area tracking for the area banner and the minimap label (docs/milestones/M4.5.md §7.5). Pure:
 * fed with the own position each nav tick; a new area counts only after it held for
 * `AREA_CONFIRM_MS` (no flicker when walking along a border), the first fix after `reset`
 * announces at once.
 */
import { BIOMES, type WorldGuideArea } from '@ronnage/content-schema';
import { areaAt } from '@ronnage/shared';
import type { MessageParams } from '../../i18n/translator';

export const AREA_CONFIRM_MS = 600;
/** How long the banner stays (ms) and how long it fades out (ms, none with reduced motion). */
export const AREA_BANNER_MS = 3_500;
export const AREA_BANNER_FADE_MS = 300;

export interface AreaUpdate<A> {
  /** Confirmed current area (null = in no named area). */
  current: A | null;
  /** Set on the tick that confirmed an entry into an area (never for "no area"). */
  entered: A | null;
}

export class AreaTracker<A extends { id: string; rect: WorldGuideArea['rect'] }> {
  private areas: readonly A[];
  private readonly confirmMs: number;
  private current: A | null = null;
  private hasFix = false;
  /** Id of the candidate waiting for confirmation: undefined = none, null = "no area". */
  private pendingId: string | null | undefined = undefined;
  private pendingSince = 0;

  constructor(areas: readonly A[], confirmMs = AREA_CONFIRM_MS) {
    this.areas = areas;
    this.confirmMs = confirmMs;
  }

  /** New zone (or a respawn far away): forget the state; the next fix announces at once. */
  reset(areas: readonly A[] = this.areas): void {
    this.areas = areas;
    this.current = null;
    this.hasFix = false;
    this.pendingId = undefined;
    this.pendingSince = 0;
  }

  get area(): A | null {
    return this.current;
  }

  update(x: number, z: number, nowMs: number): AreaUpdate<A> {
    const found = areaAt(this.areas, x, z);
    if (!this.hasFix) {
      this.hasFix = true;
      this.current = found;
      this.pendingId = undefined;
      return { current: found, entered: found };
    }
    if (sameArea(found, this.current)) {
      this.pendingId = undefined;
      return { current: this.current, entered: null };
    }
    const id = found ? found.id : null;
    if (this.pendingId !== id || this.pendingSince > nowMs) {
      this.pendingId = id;
      this.pendingSince = nowMs;
    }
    if (nowMs - this.pendingSince >= this.confirmMs) {
      this.current = found;
      this.pendingId = undefined;
      return { current: found, entered: found };
    }
    return { current: this.current, entered: null };
  }
}

function sameArea(a: { id: string } | null, b: { id: string } | null): boolean {
  return a === b || (a !== null && b !== null && a.id === b.id);
}

/** Second line of the banner / map label: recommended levels or "safe place"; null for none. */
export function areaSubtitle(
  area: Pick<WorldGuideArea, 'kind' | 'levelRange'>,
): { key: string; params?: MessageParams } | null {
  if (area.kind === 'town') return { key: 'ui.nav.area_safe' };
  const range = area.levelRange;
  if (!range) return null;
  if (range.min === range.max)
    return { key: 'ui.nav.area_level_label', params: { min: range.min } };
  return { key: 'ui.nav.area_levels_label', params: { min: range.min, max: range.max } };
}

/**
 * M6.2: a region = a wild area whose id is a biome (the ten big regions of the 1 km zone, the
 * old valley `valley` included; docs/milestones/M6.2.md §3.8).
 */
export function isRegionArea(area: Pick<WorldGuideArea, 'id' | 'kind'>): boolean {
  return area.kind === 'wild' && (BIOMES as readonly string[]).includes(area.id);
}

/**
 * M6.2 (docs/milestones/M6.2.md §12.2): which confirmed area entries show the banner. Small areas
 * (towns, landmarks, passes, the old valley's meadows) always do; a region only when it is not
 * the region announced last, so walking town → valley → meadow → valley does not repeat
 * "Zelená úžlabina" every time (the `valley` catch-all wraps all the old areas).
 */
export class AreaAnnouncer {
  private lastRegion: string | null = null;

  /** True = show the banner for this entry. */
  enter(area: Pick<WorldGuideArea, 'id' | 'kind'>): boolean {
    if (!isRegionArea(area)) return true;
    const repeat = area.id === this.lastRegion;
    this.lastRegion = area.id;
    return !repeat;
  }

  reset(): void {
    this.lastRegion = null;
  }
}
