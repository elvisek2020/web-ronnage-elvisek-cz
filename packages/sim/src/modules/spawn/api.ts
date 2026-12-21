import type { ContentBundle, Mob as MobTemplate } from '@ronnage/content-schema';
import type { EntityId, World } from '../../core';
import { Mob } from './components';

/** Content template of a mob entity, or undefined for non-mobs / unknown templates. */
export function mobTemplateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
): MobTemplate | undefined {
  const mob = world.exists(entity) ? world.get(entity, Mob) : undefined;
  if (!mob || !Object.hasOwn(content.mobs, mob.templateId)) return undefined;
  return content.mobs[mob.templateId];
}

/** Number of mob entities currently alive or lying as corpses (metrics, invariants). */
export function mobCount(world: World): number {
  return world.query(Mob).length;
}
