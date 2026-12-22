import { WORLD_LIMITS } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { Player } from '../presence';
import { Discoveries, DiscoveryUnknown } from './components';
import { DISCOVERY_COMMANDS, DISCOVERY_ERRORS, type DiscoveryRestorePayload } from './types';
import { discoverableAreaIds, zoneOfEntity } from './zone';

const RestorePayloadSchema = z.strictObject({
  entity: z.number().int().min(1),
  waystones: z.array(z.string()).max(WORLD_LIMITS.maxDiscoverablesPerZone),
  landmarks: z.array(z.string()).max(WORLD_LIMITS.maxDiscoverablesPerZone),
  unknown: z.boolean().optional(),
});

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `discovery.restore` (M6.2.md §6.2). Check order: actor !== null → `forbidden`; payload
 * `{entity: int >= 1, waystones: string[] (<= 256), landmarks: string[] (<= 256)}` strict →
 * `invalid_payload`; entity is a player with InZone of a known zone → else `not_found`; then
 * `Discoveries` = sorted union of the current lists and the payload ids that exist in the zone
 * (waystone ids from `zone.waystones`, landmark ids from areas with `discover` or `vista`);
 * `known_by_default` stones are never stored. Review fix: `unknown: true` (the stored set could
 * not be loaded) marks the entity `DiscoveryUnknown`, so the scan pauses for it (no discovery, no
 * discovery XP paid twice); a later restore without `unknown` clears the mark. No event;
 * `{ok: true}`.
 */
export const restoreCommand: CommandHandler<DiscoveryRestorePayload> = {
  type: DISCOVERY_COMMANDS.restore,
  handle(command, ctx) {
    if (command.actor !== null) return reject(DISCOVERY_ERRORS.forbidden);
    const parsed = RestorePayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(DISCOVERY_ERRORS.invalid_payload);
    const { entity, waystones, landmarks, unknown } = parsed.data;
    const { world, content } = ctx;
    if (!world.exists(entity) || !world.has(entity, Player)) {
      return reject(DISCOVERY_ERRORS.not_found);
    }
    const zone = zoneOfEntity(world, content, entity);
    if (!zone) return reject(DISCOVERY_ERRORS.not_found);
    const storable = new Set(
      (zone.waystones ?? []).filter((s) => !s.known_by_default).map((s) => s.id),
    );
    const areas = new Set(discoverableAreaIds(zone));
    const current = world.get(entity, Discoveries) ?? { waystones: [], landmarks: [] };
    world.add(entity, Discoveries, {
      waystones: [
        ...new Set([...current.waystones, ...waystones.filter((id) => storable.has(id))]),
      ].sort(),
      landmarks: [
        ...new Set([...current.landmarks, ...landmarks.filter((id) => areas.has(id))]),
      ].sort(),
    });
    if (unknown === true) world.add(entity, DiscoveryUnknown, {});
    else world.remove(entity, DiscoveryUnknown);
    return { ok: true };
  },
};
