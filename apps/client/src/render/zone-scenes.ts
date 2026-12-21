/**
 * Lazy access to the zone scenes baked into the build (`virtual:ronnage-zone-scenes`, see
 * vite.config.ts). The dynamic import keeps the map data in its own chunk, fetched only when the
 * player enters the world.
 */
import type { ZoneScene } from '@ronnage/content-schema';

let scenes: Promise<Readonly<Record<string, ZoneScene>>> | null = null;

/** The scene of `zoneId`, or null for a zone without a map (the flat fallback ground is drawn). */
export async function loadZoneScene(zoneId: string): Promise<ZoneScene | null> {
  scenes ??= import('virtual:ronnage-zone-scenes').then((module) => module.default);
  try {
    const all = await scenes;
    return Object.hasOwn(all, zoneId) ? (all[zoneId] ?? null) : null;
  } catch (error) {
    // A failed chunk load (e.g. a deploy replaced the hashed file) is retried next time.
    scenes = null;
    throw error;
  }
}
