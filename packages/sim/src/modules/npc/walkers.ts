/**
 * M6.5 (ADR 0085, docs/modules/walkers.md): people who walk. A walker is no entity: where it is follows from the world
 * time and its route (`walks.ts` of @ronnage/shared). The simulation knows how late it is and since when somebody holds
 * it; nothing of it is saved. This file holds that memory, the world clock and the questions; `walk-system.ts` changes it.
 */
import {
  WALK_ROAD,
  type NpcPlacement,
  type NpcWalkRules,
  type WalkPlan,
  type Zone,
  type ZoneArea,
} from '@ronnage/content-schema';
import { isPlacedFor, walkerPoseAt, type WalkerState, type WalkPose } from '@ronnage/shared';
import type { Clock, EntityId, SimContext, World } from '../../core';
import { InZone } from '../spatial';

/** @internal Real time in ms, kept apart from the ticks: Colyseus drops the backlog after a hitch, so ticks fall behind. */
export interface WorldClock {
  /** World time minus simulation time at `sinceTick` … */
  fromMs: number;
  /** … gliding to this, `clock_slew_ms` a tick. */
  toMs: number;
  sinceTick: number;
  /** False until the first `npc.world_clock`: the offset is 0 then (tests, `sim:run`). */
  set: boolean;
}

/** @internal */
export interface Walker extends WalkerState {
  readonly npcId: string;
  readonly zoneId: string;
  readonly plan: WalkPlan;
  delayMs: number;
  heldAtMs: number | null;
  /** Simulation times. Since when it is held … */
  heldFromMs: number;
  /** … since when its patience runs (a raid at its stop costs none) … */
  patienceFromMs: number;
  /** … and until when nobody can stop it on the road. */
  hurriesUntilMs: number;
}

/** @internal Where an announced or running event is: nobody sets off beside it. */
export interface Raid {
  readonly zoneId: string;
  readonly area: ZoneArea['rect'] | null;
  readonly spawn: { readonly x: number; readonly z: number; readonly radius: number };
}

/** @internal */
export interface Walks {
  readonly rules: NpcWalkRules;
  readonly clock: Clock;
  readonly worldClock: WorldClock;
  /** By NPC id, in the order of `zone.npcs`. */
  readonly walkers: ReadonlyMap<string, Walker>;
  raid: Raid | null;
  /** R2.3: the place of a running step of a chain, beside an invasion. */
  chain: Raid | null;
}

const walksByWorld = new WeakMap<World, Walks>();

/** @internal Null while nobody walks. */
export const walksOf = (world: World): Walks | null => walksByWorld.get(world) ?? null;

/** @internal Everybody of the content who has a route, on time; null when nobody walks. */
export function createWalks({ world, content, clock }: SimContext): Walks | null {
  const plans = content.walks ?? {};
  const walkers = Object.values(content.zones).flatMap((zone) =>
    zone.npcs.flatMap(({ npc }) =>
      Object.hasOwn(plans, npc)
        ? [{ npcId: npc, zoneId: zone.id, plan: plans[npc] as WalkPlan }]
        : [],
    ),
  );
  if (walkers.length === 0) return null;
  const rules = content.balance.npc.walk;
  if (!rules) throw new Error('npc: people walk, but `balance.npc.walk` is missing');
  const walks: Walks = {
    rules,
    clock,
    worldClock: { fromMs: 0, toMs: 0, sinceTick: 0, set: false },
    walkers: new Map(
      walkers.map((walker) => [
        walker.npcId,
        {
          ...walker,
          delayMs: 0,
          heldAtMs: null,
          heldFromMs: 0,
          patienceFromMs: 0,
          hurriesUntilMs: 0,
        },
      ]),
    ),
    raid: null,
    chain: null,
  };
  walksByWorld.set(world, walks);
  return walks;
}

/** @internal World time minus simulation time in this tick. */
export function clockOffsetMs({ worldClock, clock, rules }: Walks): number {
  const { fromMs, toMs, sinceTick } = worldClock;
  const glided = rules.clock_slew_ms * (clock.tick - sinceTick);
  const left = toMs - fromMs;
  return Math.abs(left) <= glided ? toMs : fromMs + Math.sign(left) * glided;
}

/** @internal The world time (epoch ms) of this tick; one value for the whole tick. */
export const worldTimeOf = (walks: Walks): number => walks.clock.nowMs + clockOffsetMs(walks);

/** @internal Nobody can stop it on the road now: it was held for too long just before, or it is far too late. */
export function hurries({ clock, rules }: Walks, walker: Walker): boolean {
  return clock.nowMs < walker.hurriesUntilMs || walker.delayMs >= rules.late_max_s * 1000;
}

/** The world time (epoch ms) the walkers go by; the simulation time while nobody walks or no clock was set. */
export function worldMsOf({ world, clock }: Pick<SimContext, 'world' | 'clock'>): number {
  const walks = walksOf(world);
  return walks ? worldTimeOf(walks) : clock.nowMs;
}

/** What `walkers` and `walker_state` say about somebody who walks. */
export interface WalkerView extends WalkerState {
  readonly npcId: string;
}

/** Everybody who walks (server adapter); empty when nobody does. */
export function walkersOf(world: World): WalkerView[] {
  const walkers = walksOf(world)?.walkers.values() ?? [];
  return [...walkers].map(({ npcId, delayMs, heldAtMs }) => ({ npcId, delayMs, heldAtMs }));
}

/** Where a walker is in this tick; undefined for everybody who only stands. */
export function walkerPoseOf(world: World, npcId: string): WalkPose | undefined {
  const walks = walksOf(world);
  const walker = walks?.walkers.get(npcId);
  return walks && walker ? walkerPoseAt(walker.plan, walker, worldTimeOf(walks)) : undefined;
}

/** The `at_stop` of a walker (`WALK_ROAD` on the way); undefined for everybody who only stands. */
export function stopOf(world: World, npcId: string): string | undefined {
  const pose = walkerPoseOf(world, npcId);
  return pose && (pose.stop ?? WALK_ROAD);
}

/** @internal It goes past and does not stop for a talk now (`walking_on`). At a stop and while it is held it can be talked to. */
export function goesPast(world: World, npcId: string): boolean {
  const walks = walksOf(world);
  const walker = walks?.walkers.get(npcId);
  if (!walks || !walker || walker.heldAtMs !== null || !hurries(walks, walker)) return false;
  return walkerPoseOf(world, npcId)?.stop === null;
}

/** The first row of `npcId` in the content: for a walker its first stop. Undefined when it is not placed in the zone. */
export function npcAt(zone: Pick<Zone, 'npcs'>, npcId: string): NpcPlacement | undefined {
  return zone.npcs.find((placement) => placement.npc === npcId);
}

/**
 * `npcAt` with the place where the person is in this tick. Whoever measures a distance to a person asks this, or `placeFor` when it is about a character.
 */
export function placeOf(
  world: World,
  zone: Pick<Zone, 'npcs'>,
  npcId: string,
): NpcPlacement | undefined {
  const row = npcAt(zone, npcId);
  const pose = row && walkerPoseOf(world, npcId);
  return pose ? { ...row, x: pose.x, z: pose.z } : row;
}

/** P4: whether a character has finished a quest; a log nobody has read yet has finished none. */
export type QuestsDone = (entity: EntityId, questId: string) => boolean;

const questsDone = new WeakMap<World, QuestsDone>();

/** P4: `quests` says it from its own `subscribe`, because `npc` stands below it. Without it nobody has finished anything. */
export function registerQuestsDone(world: World, isDone: QuestsDone): void {
  questsDone.set(world, isDone);
}

/** D2: whether a person is on the way with this character now, so that nobody sits at home for it. */
export type IsElsewhere = (entity: EntityId, npcId: string) => boolean;

const elsewhere = new WeakMap<World, IsElsewhere>();

/** D2 (ADR 0100): `companions` says it from its own `subscribe`, because `npc` stands below it. Without it everybody is where the content puts him. */
export function registerElsewhere(world: World, isElsewhere: IsElsewhere): void {
  elsewhere.set(world, isElsewhere);
}

/**
 * P4 (`NpcPlacement.when`): `placeOf` for one character, in its own zone. A person may stand somewhere else after a story, or nowhere: undefined, and for
 * this character there is nobody then. Whoever knows the character asks this.
 */
export function placeFor(
  { world, content }: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
  npcId: string,
): NpcPlacement | undefined {
  const zoneId = world.exists(entity) ? world.get(entity, InZone)?.zoneId : undefined;
  if (zoneId === undefined || !Object.hasOwn(content.zones, zoneId)) return undefined;
  if (elsewhere.get(world)?.(entity, npcId)) return undefined;
  const isDone = (questId: string) => questsDone.get(world)?.(entity, questId) === true;
  const row = content.zones[zoneId]?.npcs.find(
    (one) => one.npc === npcId && isPlacedFor(one, isDone),
  );
  const pose = row && walkerPoseOf(world, npcId);
  return pose ? { ...row, x: pose.x, z: pose.z } : row;
}
