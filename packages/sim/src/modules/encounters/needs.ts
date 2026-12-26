import type { EntityId, SimContext, World } from '../../core';

/** Does a quest or a contract of the character wait for this encounter now? Cheap and pure. */
export type EncounterNeed = (ctx: SimContext, entity: EntityId, encounterId: string) => boolean;

const needs = new WeakMap<World, EncounterNeed>();

/**
 * Who says whether a character may call the creature: the module `quests`, from its own `subscribe`, because `encounters` stands
 * below it and never imports it (like `registerPortalGate` of `travel`). One per world, the last one counts; without any nobody may.
 */
export function registerEncounterNeed(world: World, need: EncounterNeed): void {
  needs.set(world, need);
}

/** @internal */
export const isNeeded: EncounterNeed = (ctx, entity, encounterId) =>
  needs.get(ctx.world)?.(ctx, entity, encounterId) ?? false;
