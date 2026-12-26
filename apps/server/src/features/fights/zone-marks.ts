/**
 * Marks, traps and burning patches on the ground (R2.1, ADR 0088, docs/modules/marks.md), server side. Both are entities of the
 * simulation, so its area of interest says who sees them: `ground_mark` when one comes into sight and after every `self`,
 * `ground_mark_end` to whoever still sees its place. Only the simulation decides whom a mark hits.
 */
import type { GroundMarkMessage, GroundMarkResult } from '@ronnage/protocol';
import {
  AoiObserver,
  type EntityId,
  GroundMark,
  HazardPatch,
  Position,
  visibleTo,
  type World,
} from '@ronnage/sim';
import type { RoomSurface } from '../../rooms/host/room-host';

/** Thousandths are enough for a place on the ground and an angle. */
export const round = (value: number): number => Math.round(value * 1000) / 1000;

/** `ground_mark` of a mark or a patch at `nowMs`, null for every other entity. */
export function groundMarkMessageOf(
  world: World,
  entity: EntityId,
  nowMs: number,
): GroundMarkMessage | null {
  const mark = world.get(entity, GroundMark);
  const patch = mark ? undefined : world.get(entity, HazardPatch);
  const laid = mark ?? patch;
  if (!laid) return null;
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

  private end(id: EntityId, result: GroundMarkResult): void {
    const { world } = this.room.sim;
    for (const observer of world.query(AoiObserver)) {
      if (!visibleTo(world, observer).includes(id)) continue;
      this.room.sendToEntity(observer, 'ground_mark_end', { id, result });
    }
  }
}
