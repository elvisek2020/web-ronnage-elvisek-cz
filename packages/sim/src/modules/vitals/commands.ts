import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { setImmobile } from '../movement';
import { InZone, Position, zoneSpawnPosition } from '../spatial';
import { VITALS_MODULE_ID } from './api';
import { CombatClock, Dead, Health, Mana, RegenCarry } from './components';
import { VITALS_COMMANDS, VITALS_ERRORS, type RespawnPayload } from './types';

const RespawnPayloadSchema = z.strictObject({});

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `vitals.respawn` (M3.md §5.3): actor must be a dead entity with Health/Position/InZone ->
 * remove Dead, clear Immobile, full HP/MP, Position = zone spawn point (heading 0), reset the
 * combat clock, emit `vitals.respawned`.
 */
export const respawnCommand: CommandHandler<RespawnPayload> = {
  type: VITALS_COMMANDS.respawn,
  handle(command, ctx) {
    const { world, bus, content } = ctx;
    const actor = command.actor;
    // 1. actor
    if (actor === null || !world.exists(actor)) return reject(VITALS_ERRORS.invalid_actor);
    const health = world.get(actor, Health);
    const inZone = world.get(actor, InZone);
    if (!health || !inZone || !world.has(actor, Position)) {
      return reject(VITALS_ERRORS.invalid_actor);
    }
    const zone = Object.hasOwn(content.zones, inZone.zoneId)
      ? content.zones[inZone.zoneId]
      : undefined;
    if (!zone) return reject(VITALS_ERRORS.invalid_actor);
    // 2. payload
    if (!RespawnPayloadSchema.safeParse(command.payload).success) {
      return reject(VITALS_ERRORS.invalid_payload);
    }
    // 3. must be dead
    if (!world.has(actor, Dead)) return reject(VITALS_ERRORS.not_dead);

    world.remove(actor, Dead);
    setImmobile(world, actor, false, VITALS_MODULE_ID);
    world.add(actor, Health, { hp: health.maxHp, maxHp: health.maxHp });
    const mana = world.get(actor, Mana);
    if (mana) world.add(actor, Mana, { mp: mana.maxMp, maxMp: mana.maxMp });
    world.remove(actor, RegenCarry);
    const position = zoneSpawnPosition(zone);
    world.add(actor, Position, position);
    world.add(actor, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
    bus.emit('vitals.respawned', {
      entity: actor,
      x: position.x,
      z: position.z,
      heading: position.heading,
    });
    return { ok: true };
  },
};
