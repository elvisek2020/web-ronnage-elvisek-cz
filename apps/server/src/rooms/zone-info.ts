import type { ContentBundle } from '@ronnage/content-schema';
import type { ZoneInfo } from '@ronnage/protocol';

/** The `welcome.zone` payload for a content zone; throws for an unknown zone id. */
export function zoneInfoOf(content: ContentBundle, zoneId: string): ZoneInfo {
  const zone = content.zones[zoneId];
  if (!zone) throw new Error(`zone "${zoneId}" is not in the content bundle`);
  return {
    id: zone.id,
    nameKey: zone.name_key,
    width: zone.size.width,
    depth: zone.size.depth,
    spawnX: zone.spawn_point.x,
    spawnZ: zone.spawn_point.z,
  };
}
