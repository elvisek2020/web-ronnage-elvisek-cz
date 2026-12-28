/** D2 (docs/modules/client-companions.md): what stands around the character, for the lines of the companion (`TalkAround`). Pure. */
import type { WorldGuideArea } from '@ronnage/content-schema';

interface Place {
  readonly x: number;
  readonly z: number;
}

interface Creature extends Place {
  readonly templateId: string;
  readonly dead: boolean;
  readonly targetId: number;
}

/** Every area whose rectangle contains the place, not only the first: a mill stands in its fields. */
export function areasAt(areas: readonly WorldGuideArea[], { x, z }: Place): Set<string> {
  const inside = ({ rect }: WorldGuideArea) =>
    x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;
  return new Set(areas.filter(inside).map(({ id }) => id));
}

/** Kinds of creatures alive within `radiusM` that fight nobody: about the others there is nothing to joke. */
export function mobsNear(
  creatures: Iterable<Creature | null>,
  { x, z }: Place,
  radiusM: number,
): Set<string> {
  const near = new Set<string>();
  for (const one of creatures)
    if (one && !one.dead && one.targetId === 0 && Math.hypot(one.x - x, one.z - z) <= radiusM)
      near.add(one.templateId);
  return near;
}
