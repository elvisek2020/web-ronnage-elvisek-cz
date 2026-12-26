import type { Portal } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';

/**
 * R2.4: may the character go through a portal with this quest in `requires`? True while the quest runs and for ever after it is
 * done. Cheap and pure.
 */
export type PortalGate = (ctx: SimContext, entity: EntityId, questId: string) => boolean;

const gates = new WeakMap<World, PortalGate>();

/**
 * Who answers for the portals: the module `quests`, from its own `subscribe`, because `travel` stands below it and never imports it
 * (like `registerDialogueFacts` of `npc`). One per world, the last one counts.
 */
export function registerPortalGate(world: World, gate: PortalGate): void {
  gates.set(world, gate);
}

/** One without `requires` is always open; with it, and nobody to ask, it stays shut. */
export function isPortalOpen(
  ctx: SimContext,
  entity: EntityId,
  { requires }: Pick<Portal, 'requires'>,
): boolean {
  return !requires || (gates.get(ctx.world)?.(ctx, entity, requires.quest) ?? false);
}
