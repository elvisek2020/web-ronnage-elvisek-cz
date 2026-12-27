import { EquipSlotSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler } from '../../core';
import {
  InZone,
  isInsideZone,
  isWalkable,
  navGridFor,
  Position,
  zoneSpawnPosition,
} from '../spatial';
import { Player } from './components';
import { findPlayerEntity } from './queries';
import {
  PRESENCE_COMMANDS,
  PRESENCE_ERRORS,
  type DespawnPayload,
  type DespawnReason,
  type SpawnPayload,
} from './types';

/**
 * Any JS number, NaN and ±Infinity included: a non-finite saved position is not a malformed
 * payload but an unusable one, so it falls back to the zone spawn point (see SpawnPayload).
 */
const AnyNumber = z.custom<number>((value) => typeof value === 'number');

const FiniteNumber = z.number().refine(Number.isFinite);

/** M5: upper bound of inventory rows in a spawn payload (bag cap 100 + paper doll, generous). */
const MAX_SPAWN_INVENTORY_ITEMS = 256;

const SpawnPayloadSchema = z.object({
  characterId: z.string().min(1),
  name: z.string().min(1),
  classId: z.string().min(1),
  zoneId: z.string().min(1),
  position: z.object({ x: AnyNumber, z: AnyNumber, heading: AnyNumber }).nullable(),
  // M3: saved HP/MP must be finite numbers when present (absent / null = full).
  vitals: z.object({ hp: FiniteNumber, mp: FiniteNumber }).nullable().optional(),
  // M4: saved level/XP/SP must be finite numbers when present (absent / null = level 1, 0, 0);
  // `progression` clamps them.
  progress: z
    .object({ level: FiniteNumber, xp: FiniteNumber, sp: FiniteNumber })
    .nullable()
    .optional(),
  // M5: the DB inventory (structure only; `inventory` checks slot keys and content ids).
  inventory: z
    .object({
      revision: z.number().int().min(0),
      currency: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      items: z
        .array(
          z.object({
            slot: z.string().min(1),
            instanceId: z.string().min(1),
            itemId: z.string().min(1),
            qty: z.number().int().min(1),
          }),
        )
        .max(MAX_SPAWN_INVENTORY_ITEMS),
      buckles: z.partialRecord(EquipSlotSchema, z.number().int().min(1)).optional(), // V3
    })
    .nullable()
    .optional(),
  bot: z.boolean().optional(), // M4.19
});

const DESPAWN_REASONS = ['leave', 'kicked', 'shutdown'] as const satisfies readonly DespawnReason[];

const DespawnPayloadSchema = z.object({
  characterId: z.string().min(1),
  reason: z.enum(DESPAWN_REASONS),
});

/**
 * See docs/milestones/M1.md §5.2, M2.md §5.2 and docs/modules/presence.md for the exact semantics.
 */
export const spawnCommand: CommandHandler<SpawnPayload> = {
  type: PRESENCE_COMMANDS.spawn,
  handle(command, { world, bus, content }) {
    if (command.actor !== null) return { ok: false, reason: PRESENCE_ERRORS.forbidden };
    const parsed = SpawnPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: PRESENCE_ERRORS.invalid_payload };
    const {
      characterId,
      name,
      classId,
      zoneId,
      position: saved,
      vitals,
      progress,
      inventory,
      bot,
    } = parsed.data;

    const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
    if (!zone) return { ok: false, reason: PRESENCE_ERRORS.unknown_zone };
    if (!Object.hasOwn(content.classes, classId)) {
      return { ok: false, reason: PRESENCE_ERRORS.unknown_class };
    }
    if (findPlayerEntity(world, characterId) !== undefined) {
      return { ok: false, reason: PRESENCE_ERRORS.already_present };
    }

    // M2: the saved spot must also be walkable on the zone's navigation grid (a map edit may
    // have put a house where the character logged out); otherwise back to the spawn point.
    // M3: a character saved dead (hp <= 0) respawns on rejoin: spawn point, full HP/MP.
    const savedDead = vitals != null && vitals.hp <= 0;
    const position: Position =
      !savedDead &&
      saved !== null &&
      isInsideZone(zone, saved.x, saved.z) &&
      isWalkable(navGridFor(content, zoneId), saved.x, saved.z)
        ? { x: saved.x, z: saved.z, heading: Number.isFinite(saved.heading) ? saved.heading : 0 }
        : zoneSpawnPosition(zone);

    const entity = world.createEntity();
    world.add(entity, Player, { characterId, name, classId, ...(bot === true ? { bot } : {}) });
    world.add(entity, Position, position);
    world.add(entity, InZone, { zoneId });
    bus.emit('presence.player_entered', {
      entity,
      characterId,
      name,
      classId,
      x: position.x,
      z: position.z,
      heading: position.heading,
      ...(vitals != null && !savedDead ? { vitals: { hp: vitals.hp, mp: vitals.mp } } : {}),
      // M4: progress is kept also for a character saved dead (only vitals are dropped).
      ...(progress != null
        ? { progress: { level: progress.level, xp: progress.xp, sp: progress.sp } }
        : {}),
      // M5: copied, so later changes of the command payload never leak into the sim.
      ...(inventory != null
        ? {
            inventory: {
              revision: inventory.revision,
              currency: inventory.currency,
              items: inventory.items.map((item) => ({ ...item })),
              ...(inventory.buckles && { buckles: { ...inventory.buckles } }),
            },
          }
        : {}),
    });
    return { ok: true };
  },
};

export const despawnCommand: CommandHandler<DespawnPayload> = {
  type: PRESENCE_COMMANDS.despawn,
  handle(command, { world, bus }) {
    if (command.actor !== null) return { ok: false, reason: PRESENCE_ERRORS.forbidden };
    const parsed = DespawnPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: PRESENCE_ERRORS.invalid_payload };
    const { characterId, reason } = parsed.data;

    const entity = findPlayerEntity(world, characterId);
    if (entity === undefined) return { ok: false, reason: PRESENCE_ERRORS.not_present };

    const { x, z, heading } = world.require(entity, Position);
    // Emit while the entity still exists so listeners can read its components; then destroy.
    bus.emit('presence.player_left', { entity, characterId, x, z, heading, reason });
    world.destroyEntity(entity);
    return { ok: true };
  },
};
