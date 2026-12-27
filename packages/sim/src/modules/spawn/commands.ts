import { z } from 'zod';
import type { CommandHandler } from '../../core';
import { lairOf, resolveArea, spawnSlot } from './slots';
import { spawnStateOf, type Slot } from './state';
import { SPAWN_COMMANDS, SPAWN_ERRORS, type PopulatePayload } from './types';

const PopulatePayloadSchema = z.object({ zoneId: z.string().min(1) });

/** `spawn.populate` (M3.md §5.5): build the zone's spawn slots and spawn every slot's first mob. */
export const populateCommand: CommandHandler<PopulatePayload> = {
  type: SPAWN_COMMANDS.populate,
  handle(command, ctx) {
    if (command.actor !== null) return { ok: false, reason: SPAWN_ERRORS.forbidden };
    const parsed = PopulatePayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: SPAWN_ERRORS.invalid_payload };
    const { zoneId } = parsed.data;
    const { content, world } = ctx;
    const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
    if (!zone) return { ok: false, reason: SPAWN_ERRORS.unknown_zone };
    const state = spawnStateOf(world);
    if (state.zones.has(zoneId)) return { ok: false, reason: SPAWN_ERRORS.already_populated };

    // Resolve everything first, so broken content throws before any state changes.
    const created: Slot[] = [];
    zone.spawns.forEach((spawn, spawnIndex) => {
      if (!Object.hasOwn(content.mobs, spawn.mob)) {
        throw new Error(
          `spawn: zone "${zoneId}" spawn #${spawnIndex} uses unknown mob "${spawn.mob}"`,
        );
      }
      if (spawn.rare && !Object.hasOwn(content.mobs, spawn.rare.mob)) {
        throw new Error(
          `spawn: zone "${zoneId}" spawn #${spawnIndex} uses unknown rare mob "${spawn.rare.mob}"`,
        );
      }
      const area = resolveArea(ctx, zone, spawnIndex);
      const rare = spawn.rare
        ? { mobId: spawn.rare.mob, chance: spawn.rare.chance, lair: lairOf(spawn.rare) }
        : null;
      for (let i = 0; i < spawn.count; i++) {
        created.push({
          index: state.slots.length + created.length,
          zoneId,
          spawnIndex,
          mobId: spawn.mob,
          rare,
          templateId: null,
          area,
          entity: null,
          respawnAtMs: null,
          corpses: [],
          phase: spawn.phase ?? null,
          broughtTide: null,
        });
      }
    });

    state.zones.add(zoneId);
    for (const slot of created) {
      state.slots.push(slot);
      // P3: what comes with the tide waits for the first tick: only there the time of the world is known.
      if (slot.phase === null) spawnSlot(ctx, slot);
    }
    return { ok: true };
  },
};
