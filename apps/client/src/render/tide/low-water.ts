/** P1: how high the sea of a map stands at low water; the scene is built with it, everything above comes from `render/tide`. */
import type { TideGuide, ZoneScene } from '@ronnage/content-schema';
import { bakedTideGuide } from '../../tide/tide-now';

/** `zone.tide.sea_m[0]` of the zone with this map (`map.<name>` belongs to `zone.<name>`); null = its sea stands still and finds its own level. */
export function lowWaterOf(
  scene: Pick<ZoneScene, 'id' | 'tide'>,
  guide: TideGuide | null = bakedTideGuide(),
): number | null {
  if (!scene.tide || !guide) return null;
  const zoneId = scene.id.replace(/^map\./, 'zone.');
  return Object.hasOwn(guide.zones, zoneId) ? (guide.zones[zoneId]?.sea_m[0] ?? null) : null;
}
