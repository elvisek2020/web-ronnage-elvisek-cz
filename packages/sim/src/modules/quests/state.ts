import type { ContentBundle, QuestsContent, Zone } from '@ronnage/content-schema';
import { questTaskOf, type QuestTask } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { InZone } from '../spatial';

/** @internal State of the module per simulation. */
export interface QuestsState {
  /** Contract day; '' until the first `quests.day_changed`. */
  day: string;
  /** M4.18 rare hunts: zone and mob → character id of the hunter whose kill called the mob, until it is dead. */
  huntCallers: Map<string, string>;
  /** M4.18: character and mob, when the called mob died while its caller was away (`countHunts` settles it). */
  huntDebts: Set<string>;
  /** P3: zone and group of lamps → who lit one and when, and when all of them last burned at once (`clock.nowMs`). */
  lampHelpers: Map<string, { wholeAtMs: number; litAtMs: Map<string, number> }>;
}

const states = new WeakMap<World, QuestsState>();

/** @internal */
export function questsStateOf(world: World): QuestsState {
  let state = states.get(world);
  if (!state) {
    state = { day: '', huntCallers: new Map(), huntDebts: new Set(), lampHelpers: new Map() };
    states.set(world, state);
  }
  return state;
}

const tasks = new WeakMap<QuestsContent, Map<string, QuestTask>>();

/** @internal The quest or contract with this id (`questTaskOf`, indexed once per content). */
export function taskOf(content: ContentBundle, id: string): QuestTask | undefined {
  const { quests } = content;
  if (!quests) return undefined;
  let index = tasks.get(quests);
  if (!index) {
    index = new Map();
    const ids = [
      ...quests.quests.map((quest) => quest.id),
      ...quests.boards.flatMap((board) => board.contracts.map((contract) => contract.id)),
    ];
    for (const known of ids) {
      const task = questTaskOf(quests, known);
      if (task) index.set(known, task);
    }
    tasks.set(quests, index);
  }
  return index.get(id);
}

/** @internal The zone of an entity with InZone, when the content knows it. */
export function zoneOf(
  { world, content }: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
): Zone | undefined {
  const zoneId = world.get(entity, InZone)?.zoneId;
  return zoneId !== undefined && Object.hasOwn(content.zones, zoneId)
    ? content.zones[zoneId]
    : undefined;
}
