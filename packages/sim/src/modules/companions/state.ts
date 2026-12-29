import type { Companion, CompanionRules } from '@ronnage/content-schema';
import type { HelpGiven } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import type { NavGrid, Point2 } from '../spatial';
import type { CompanionChange, CompanionMoodName } from './types';

/** @internal One companion on the way. At home there is none of it. */
export interface Walk {
  readonly characterId: string;
  readonly friend: EntityId;
  mood: Exclude<CompanionMoodName, 'home'>;
  /** Null while he has no place. */
  entity: EntityId | null;
  /** With `comes`. */
  arrivesAtMs: number;
  /** With `stays_out`. */
  refusal: string | null;
  /** Nobody is connected to his friend. */
  isAway: boolean;
  /** His friend went by a stone, a portal, the staff or a revival since the last thought. */
  hasJumped: boolean;
  /** A current carries his friend. */
  isCarried: boolean;
  /** The drop he fetches. */
  fetches: EntityId | null;
  /** Drops he does not get to. */
  readonly leaves: Set<EntityId>;
  /** The last search for a way: when the next one may be, where to, how many in a row were refused. */
  search: { nextAtMs: number; goal: Point2 | null; refused: number };
  /** The marks he has looked at: he steps aside while one of them lies there. */
  readonly marks: Set<EntityId>;
  /** When his friend last walked or fought. Whoever does nothing for long gives the place in the zone to somebody else. */
  busyAtMs: number;
  /** K1: the last own blow, cast or skill of his friend. Whoever does nothing gets nothing to eat. */
  deedAtMs: number;
  /** K1: his friend is in a fight he only watches. */
  watches: boolean;
  /** Until then his hand is busy with the last throw. */
  handAtMs: number;
  /** What he walked on in the last thought: another one (the gullies began to run) ends his way. */
  grid: NavGrid | null;
}

/** @internal */
export interface CompanionsState {
  readonly rules: CompanionRules;
  readonly companion: Companion;
  /** By character. */
  readonly walks: Map<string, Walk>;
  /** Who may have him: characters in the zone that have finished his quest. */
  readonly friends: Map<string, EntityId>;
  /** By character, only while it is to come. Kept when the character leaves, or a new join would refill his pocket. */
  readonly pebbleAtMs: Map<string, number>;
  /** K1: the last food by character, kept like the pebble. */
  readonly given: Map<string, HelpGiven>;
  /** Drops he has in his hands until the bag of his friend has them, with the friend. */
  readonly brings: Map<EntityId, EntityId>;
}

const states = new WeakMap<World, CompanionsState>();

/** @internal Null while companions sleep. */
export const companionsStateOf = (world: World): CompanionsState | null =>
  states.get(world) ?? null;

/** @internal */
export function setCompanionsState(world: World, state: CompanionsState): void {
  states.set(world, state);
}

/** @internal The walk with this friend. */
export function walkWith(state: CompanionsState, friend: EntityId): Walk | undefined {
  return [...state.walks.values()].find((walk) => walk.friend === friend);
}

/** @internal A new thought about where to go: nothing of the last search counts. */
export const freshSearch = (): Walk['search'] => ({ nextAtMs: 0, goal: null, refused: 0 });

/** @internal */
export function tell(
  { bus }: SimContext,
  walk: Walk,
  reason?: CompanionChange,
  lost = false,
): void {
  bus.emit('companions.changed', {
    owner: walk.friend,
    ...(reason ? { reason } : {}),
    ...(lost ? { lost: true as const } : {}),
  });
}

/** @internal He is not to be seen any more. */
export function removeBody({ world }: SimContext, walk: Walk): void {
  const { entity } = walk;
  walk.entity = null;
  walk.fetches = null;
  walk.leaves.clear();
  walk.marks.clear();
  walk.search = freshSearch();
  if (entity !== null && world.exists(entity)) world.destroyEntity(entity);
}

/** @internal He turns up later, on foot. */
export function comeOnFoot(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  lost = false,
): void {
  removeBody(ctx, walk);
  walk.mood = 'comes';
  walk.refusal = null;
  walk.arrivesAtMs = ctx.clock.nowMs + state.rules.follow.late_s * 1000;
  tell(ctx, walk, 'on_foot', lost);
}

/** @internal He sits at home again. */
export function sendHome(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  reason?: CompanionChange,
): void {
  removeBody(ctx, walk);
  state.walks.delete(walk.characterId);
  tell(ctx, walk, reason);
}
