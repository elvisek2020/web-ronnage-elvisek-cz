/**
 * M6.3 (docs/milestones/M6.3.md §7): which arrival view (`arrivals` of content/visuals/world.yaml) the
 * camera takes when the own character appears at a point. Pure.
 */
import type { ArrivalView, WorldGuideWaystone } from '@ronnage/content-schema';

export function arrivalViewAt(
  views: Readonly<Record<string, ArrivalView>> | undefined,
  stones: readonly Pick<WorldGuideWaystone, 'id' | 'x' | 'z'>[],
  x: number,
  z: number,
): ArrivalView | null {
  if (!views) return null;
  for (const stone of stones) {
    const view = Object.hasOwn(views, stone.id) ? views[stone.id] : undefined;
    if (view && Math.hypot(stone.x - x, stone.z - z) <= view.radius_m) return view;
  }
  return null;
}
