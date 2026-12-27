/**
 * Marks, traps, burning patches and crusts (V1, ADR 0096) on the ground (R2.1, ADR 0088, docs/modules/marks.md), server side. All are entities of the
 * simulation, so its area of interest says who sees them: `ground_mark` when one comes into sight and after every `self`,
 * `ground_mark_end` to whoever still sees its place. Only the simulation decides whom a mark hits.
 */
import type { GroundMarkMessage, GroundMarkResult } from '@ronnage/protocol';
import {
  AoiObserver,
  type EntityId,
  GroundMark,
  HazardCrust,
  HazardPatch,
  Position,
  visibleTo,
  type World,
} from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';

/** Thousandths are enough for a place on the ground and an angle. */
export const round = (value: number): number => Math.round(value * 1000) / 1000;

/** V1: a crust in the words of the wire. While it melts `totalMs` is all it can carry, else its whole age. */
function crustMessageOf(world: World, entity: EntityId, nowMs: number): GroundMarkMessage | null {
  const crust = world.get(entity, HazardCrust);
  if (!crust) return null;
  const { x, z } = world.require(entity, Position);
  const { r, source, skillId, fromMs, untilMs, carries, clod } = crust;
  const leftMs = (ms: number) => Math.max(0, Math.round(ms));
  return {
    ...{ id: entity, source, skillId, side: 'mob', shape: { kind: 'circle', r } },
    ...{ x: round(x), z: round(z), heading: 0 },
    remainingMs: leftMs(untilMs - nowMs),
    totalMs: Math.round(carries?.ms ?? untilMs - fromMs),
    crust: {
      ...(carries ? { carriesMs: leftMs(carries.sinceMs + carries.ms - nowMs) } : {}),
      ...(clod ? { clod } : {}),
    },
  };
}

/** `ground_mark` of a mark, a patch or a crust at `nowMs`, null for every other entity. */
export function groundMarkMessageOf(
  world: World,
  entity: EntityId,
  nowMs: number,
): GroundMarkMessage | null {
  const mark = world.get(entity, GroundMark);
  const patch = mark ? undefined : world.get(entity, HazardPatch);
  const laid = mark ?? patch;
  if (!laid) return crustMessageOf(world, entity, nowMs);
  const { x, z } = world.require(entity, Position);
  const untilMs = mark?.landsMs ?? patch?.untilMs ?? nowMs;
  return {
    id: entity,
    source: laid.source,
    skillId: laid.skillId,
    // Only creatures leave burning ground behind.
    side: mark?.side ?? 'mob',
    shape: laid.shape,
    x: round(x),
    z: round(z),
    heading: round(laid.heading),
    remainingMs: Math.max(0, Math.round(untilMs - nowMs)),
    totalMs: Math.round(untilMs - laid.fromMs),
    ...(mark?.armsMs === undefined
      ? {}
      : { armedInMs: Math.max(0, Math.round(mark.armsMs - nowMs)) }),
    ...(patch ? { hazard: patch.hazard } : {}),
    ...(mark?.pulses
      ? {
          pulses: {
            left: mark.pulses.left,
            everyMs: Math.round(mark.pulses.everyMs),
            nextInMs: Math.max(0, Math.round(mark.pulses.nextMs - nowMs)),
          },
        }
      : {}),
  };
}

export class ZoneMarks {
  constructor(private readonly room: Pick<RoomSurface, 'sim' | 'sendToEntity'>) {}

  subscribe(): void {
    const { bus } = this.room.sim;
    bus.on('aoi.entered', ({ observer, entity }) => this.show(observer, entity));
    bus.on('marks.ended', ({ mark, result }) => this.end(mark, result));
    bus.on('hazards.patch_ended', ({ patch }) => this.end(patch, 'over'));
    // Whoever sees it already hears the same id again.
    bus.on('hazards.crust_changed', ({ crust }) => {
      for (const observer of this.observersOf(crust)) this.show(observer, crust);
    });
    bus.on('hazards.crust_ended', ({ crust, result }) => this.end(crust, result));
  }

  /** After every `self`; at a spawn nothing is in sight yet, `aoi.entered` of the same step follows. */
  sendJoinState(entity: EntityId): void {
    for (const seen of visibleTo(this.room.sim.world, entity)) this.show(entity, seen);
  }

  private show(observer: EntityId, entity: EntityId): void {
    const { world, clock } = this.room.sim;
    const message = groundMarkMessageOf(world, entity, clock.nowMs);
    if (message) this.room.sendToEntity(observer, 'ground_mark', message);
  }

  private observersOf(id: EntityId): EntityId[] {
    const { world } = this.room.sim;
    return world.query(AoiObserver).filter((observer) => visibleTo(world, observer).includes(id));
  }

  private end(id: EntityId, result: GroundMarkResult): void {
    for (const observer of this.observersOf(id)) {
      this.room.sendToEntity(observer, 'ground_mark_end', { id, result });
    }
  }
}
