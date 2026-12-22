/**
 * Lazy access to the zone scenes baked into the build (`virtual:ronnage-zone-scenes`, see
 * vite.config.ts). The dynamic import keeps the map data in its own chunk, fetched only when the
 * player enters the world. M6.2 (docs/milestones/M6.2.md §10.1): the module carries the run arrays
 * packed (`scene-codec.ts`); a scene is unpacked once, on first use, into the plain `ZoneScene`.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import { unpackZoneScene, type PackedZoneScene } from './scene-codec';

let scenes: Promise<Readonly<Record<string, PackedZoneScene>>> | null = null;
const unpacked = new Map<string, ZoneScene>();

/** The scene of `zoneId` from the module's entries, unpacked (pure, tested without the module). */
export function zoneSceneOf(
  all: Readonly<Record<string, PackedZoneScene>>,
  zoneId: string,
): ZoneScene | null {
  const packed = Object.hasOwn(all, zoneId) ? all[zoneId] : undefined;
  return packed ? unpackZoneScene(packed) : null;
}

/** The scene of `zoneId`, or null for a zone without a map (the flat fallback ground is drawn). */
export async function loadZoneScene(zoneId: string): Promise<ZoneScene | null> {
  scenes ??= import('virtual:ronnage-zone-scenes').then((module) => module.default);
  try {
    const all = await scenes;
    const cached = unpacked.get(zoneId);
    if (cached) return cached;
    const scene = zoneSceneOf(all, zoneId);
    if (scene) unpacked.set(zoneId, scene);
    return scene;
  } catch (error) {
    // A failed chunk load (e.g. a deploy replaced the hashed file) is retried next time.
    scenes = null;
    throw error;
  }
}
