/** M6.5 (ADR 0085, docs/modules/walkers.md): who stops a walker, when it goes on and how it catches up. */
import { catchUp, stayLeftMs, walkerPoseAt, walkerTimeOf, walkPoseAt } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, EntityId, EventBus, SimContext, SystemDef, World } from '../../core';
import { isBot, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { NpcApproach, NpcSession } from './components';
import { closeSession, failApproach } from './helpers';
import { NPC_ERRORS, NPC_WALK_COMMANDS, type NpcWorldClockPayload } from './types';
import {
  clockOffsetMs,
  createWalks,
  hurries,
  walksOf,
  worldTimeOf,
  type Raid,
  type Walker,
  type Walks,
} from './walkers';

type Point = { readonly x: number; readonly z: number };

const metres = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Who talks to each person, or is on the way to talk, by NPC id. */
function companyOf(world: World): ReadonlyMap<string, readonly EntityId[]> {
  const company = new Map<string, EntityId[]>();
  for (const component of [NpcSession, NpcApproach]) {
    for (const entity of world.query(component)) {
      const { npcId } = world.require<{ npcId: string }>(entity, component);
      const others = company.get(npcId);
      if (others) others.push(entity);
      else company.set(npcId, [entity]);
    }
  }
  return company;
}

/** An invasion or a step of a chain is announced or runs near this stop. */
function isRaided({ raid, chain, rules }: Walks, walker: Walker, stop: Point): boolean {
  return [raid, chain].some((event) => event !== null && isNear(event, rules, walker, stop));
}

function isNear(raid: Raid, rules: Walks['rules'], walker: Walker, stop: Point): boolean {
  if (raid.zoneId !== walker.zoneId) return false;
  const { area, spawn } = raid;
  const toArea = area
    ? Math.hypot(
        Math.max(area.x - stop.x, 0, stop.x - area.x - area.width),
        Math.max(area.z - stop.z, 0, stop.z - area.z - area.depth),
      )
    : Number.POSITIVE_INFINITY;
  return Math.min(toArea, metres(spawn, stop) - spawn.radius) <= rules.raid_range_m;
}

/** No player is near any of the places (bots see nobody jump). */
function unseen({ world }: SimContext, { rules }: Walks, walker: Walker, places: Point[]): boolean {
  return !world.query(Player, Position, InZone).some((entity) => {
    if (isBot(world, entity) || world.require(entity, InZone).zoneId !== walker.zoneId)
      return false;
    const at = world.require(entity, Position);
    return places.some((place) => metres(place, at) <= rules.reset_range_m);
  });
}

/** Ends every talk with the walker and every walk to it: the road does not wait. */
function sendAway(ctx: SimContext, npcId: string, company: readonly EntityId[]): void {
  const { world } = ctx;
  for (const entity of company) {
    if (world.get(entity, NpcSession)?.npcId === npcId) closeSession(ctx, entity, 'walked_on');
    if (world.get(entity, NpcApproach)?.npcId === npcId) {
      failApproach(ctx, entity, NPC_ERRORS.walking_on);
    }
  }
}

/** One tick of one walker. */
function walk(
  ctx: SimContext,
  walks: Walks,
  walker: Walker,
  company: readonly EntityId[] = [],
): void {
  const { rules, clock } = walks;
  const { npcId, plan } = walker;
  const now = clock.nowMs;
  const worldMs = worldTimeOf(walks);
  const pose = walkerPoseAt(plan, walker, worldMs);
  const changed = (): void => ctx.bus.emit('npc.walker_changed', { npcId });
  const raided = (): boolean => pose.stop !== null && isRaided(walks, walker, pose);

  if (walker.heldAtMs !== null) {
    if (raided()) {
      walker.patienceFromMs = now;
      return;
    }
    const patient = now - walker.patienceFromMs < rules.hold_max_s * 1000;
    if (!patient) {
      sendAway(ctx, npcId, company);
      walker.hurriesUntilMs = now + rules.hold_pause_s * 1000;
    } else if (company.length > 0 || now - walker.heldFromMs < rules.hold_min_s * 1000) {
      return;
    }
    // Later by as long as it stood: it goes on from the very same place.
    walker.delayMs = Math.max(0, walker.delayMs + worldMs - walker.heldAtMs);
    walker.heldAtMs = null;
    changed();
    return;
  }

  if (pose.stop !== null) {
    if (walker.delayMs > 0) {
      // Nobody could see the jump: it is on time again, wherever that is.
      if (!raided() && unseen(ctx, walks, walker, [pose, walkPoseAt(plan, worldMs)])) {
        walker.delayMs = 0;
        changed();
        return;
      }
      // Otherwise the stay gets shorter.
      const delayMs = catchUp(plan, walker, worldMs);
      if (delayMs !== walker.delayMs) {
        walker.delayMs = delayMs;
        changed();
      }
    }
    // Still there in the next tick, however quickly the clock glides? Then nothing holds it yet.
    const nextTick = ctx.tickMs + rules.clock_slew_ms;
    if (stayLeftMs(plan, walkerTimeOf(walker, worldMs)) > nextTick) return;
    if (!raided()) {
      if (company.length === 0) return;
      if (hurries(walks, walker)) return sendAway(ctx, npcId, company);
    }
  } else if (company.length === 0) {
    return;
  }
  walker.heldAtMs = worldMs;
  walker.heldFromMs = walker.patienceFromMs = now;
  changed();
}

/**
 * `npc.walk` (phase `update`, order 24, after `npc.leash`): a talk opened in this tick holds the walker in this tick, at
 * the very place it was opened at.
 */
export const walkSystem: SystemDef = {
  id: 'npc.walk',
  phase: 'update',
  order: 24,
  run(ctx) {
    const walks = walksOf(ctx.world);
    if (!walks) return;
    const company = companyOf(ctx.world);
    for (const walker of walks.walkers.values()) {
      walk(ctx, walks, walker, company.get(walker.npcId));
    }
  },
};

const WorldClockSchema = z.strictObject({ epochMs: z.number().min(0).max(8.64e15) });

/**
 * `npc.world_clock` (trusted): what time it is. The first one and an error above `clock_jump_s` count at once, a smaller
 * one glides. A jump moves everybody to where the timetable says, but whoever is talked to or waits for the end of a raid
 * stays where it is and is later by the jump (never earlier: after a jump back it moves like the others).
 */
export const worldClockCommand: CommandHandler<NpcWorldClockPayload> = {
  type: NPC_WALK_COMMANDS.worldClock,
  handle(command, ctx) {
    if (command.actor !== null) return { ok: false, reason: NPC_ERRORS.forbidden };
    const parsed = WorldClockSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: NPC_ERRORS.invalid };
    const walks = walksOf(ctx.world);
    if (!walks) return { ok: true };
    const { worldClock, rules, clock } = walks;
    const offset = clockOffsetMs(walks);
    const target = parsed.data.epochMs - clock.nowMs;
    const error = target - offset;
    const jumps = !worldClock.set || Math.abs(error) > rules.clock_jump_s * 1000;
    if (jumps) {
      const company = companyOf(ctx.world);
      const worldMs = worldTimeOf(walks);
      for (const walker of walks.walkers.values()) {
        const pose = walkerPoseAt(walker.plan, walker, worldMs);
        const stays =
          walker.heldAtMs !== null ||
          company.has(walker.npcId) ||
          (pose.stop !== null && isRaided(walks, walker, pose));
        if (!stays) continue;
        const { cycle_ms } = walker.plan;
        const late = (((walker.delayMs + error) % cycle_ms) + cycle_ms) % cycle_ms;
        walker.delayMs = late <= cycle_ms / 2 ? late : 0;
        if (walker.heldAtMs !== null) walker.heldAtMs += error;
      }
    }
    worldClock.fromMs = jumps ? target : offset;
    worldClock.toMs = target;
    worldClock.sinceTick = clock.tick;
    worldClock.set = true;
    return { ok: true };
  },
};

/** Where the invasion `eventId` is, null when the content does not know it. */
function raidOf({ content }: SimContext, eventId: string): Raid | null {
  const invasion = content.events?.invasions.find(({ id }) => id === eventId);
  if (!invasion) return null;
  const { zone: zoneId, area, spawn } = invasion;
  return {
    zoneId,
    area: content.zones[zoneId]?.areas.find(({ id }) => id === area)?.rect ?? null,
    spawn: { ...spawn.center, radius: spawn.radius },
  };
}

/** Where a step of a chain is (R2.3), null when the content does not know it. */
function placeOf({ content }: SimContext, eventId: string, stepId: string): Raid | null {
  const chain = content.events?.chains?.find(({ id }) => id === eventId);
  const place = chain?.steps[stepId]?.place;
  return chain && place
    ? { zoneId: chain.zone, area: null, spawn: { ...place.center, radius: place.radius } }
    : null;
}

/** Sets the walkers up and listens to events (by name, without a dependency on the module `events`). */
export function subscribeWalkers(bus: EventBus, ctx: SimContext): void {
  const walks = createWalks(ctx);
  if (!walks) return;
  bus.on('events.phase_changed', ({ eventId, phase, step }) => {
    const goesOn = phase === 'announced' || phase === 'running';
    if (step === undefined) walks.raid = goesOn ? raidOf(ctx, eventId) : null;
    else walks.chain = goesOn ? placeOf(ctx, eventId, step) : null;
  });
}
