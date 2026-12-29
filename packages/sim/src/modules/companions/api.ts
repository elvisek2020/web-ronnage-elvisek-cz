/** D2: what others ask about companions, and the hook of „Družina“ (docs/milestones/D2.md §4.3, §4.7). */
import type { ContentBundle } from '@ronnage/content-schema';
import { activeCompanions } from '@ronnage/shared';
import type { EntityId, World } from '../../core';
import { groundFor } from './ground';
import { companionsStateOf } from './state';
import type { CompanionView } from './types';

/** Who goes, or may go, with this character; null = nobody (asleep, a bot, not in the zone, or the quest is not finished). */
export function companionOf(world: World, characterId: string): CompanionView | null {
  const state = companionsStateOf(world);
  if (!state?.friends.has(characterId)) return null;
  const walk = state.walks.get(characterId);
  return {
    companionId: state.companion.id,
    mood: walk?.mood ?? 'home',
    entity: walk?.entity ?? null,
    arrivesAtMs: walk?.mood === 'comes' ? walk.arrivesAtMs : null,
    refusal: walk?.refusal ?? null,
    pebbleAtMs: state.pebbleAtMs.get(characterId) ?? 0,
    watches: walk?.mood === 'with' && walk.watches,
  };
}

/** Everybody who is out with a friend now, ascending by the friend; `entity` null = not to be seen. */
export function companionsOut(world: World): { owner: EntityId; entity: EntityId | null }[] {
  return [...(companionsStateOf(world)?.walks.values() ?? [])]
    .map(({ friend, entity }) => ({ owner: friend, entity }))
    .sort((a, b) => a.owner - b.owner);
}

/** Builds the ground companions walk on ahead of time, like `prepareNavigation`; without it the first whistle pays for it. Nothing while they sleep. */
export function prepareCompanions(content: ContentBundle, zoneId: string): void {
  const active = activeCompanions(content);
  const [companion] = Object.values(active?.companions ?? {});
  if (active && companion) groundFor(content, zoneId, companion, active.rules);
}

/** Whether another player goes along with this character now. */
export type HasCompany = (characterId: string) => boolean;

const company = new WeakMap<World, HasCompany>();

/**
 * The hook of „Družina“ (D1): two get along without him, so he goes to sit at home. `party` stands below and knows nothing of companions; the `subscribe` of this
 * module registers the question. Asked again with every thought, so no event is needed.
 */
export function registerCompany(world: World, has: HasCompany): void {
  company.set(world, has);
}

/** Without anybody registered nobody has company. */
export const hasCompany = (world: World, characterId: string): boolean =>
  company.get(world)?.(characterId) ?? false;
