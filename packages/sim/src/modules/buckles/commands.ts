/**
 * `buckles.temper` (docs/modules/buckles.md) only PLANS one step as one inventory mutation: gold, grains and the step change together when the
 * InventoryService of the server committed it. Certain, no luck. Every refusal emits exactly one `buckles.rejected`.
 */
import { EquipSlotSchema } from '@ronnage/content-schema';
import { activeBuckles, nextBuckleStep } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import {
  bagCountOf,
  deferBehindBackground,
  inventoryOf,
  planExchange,
  requestMutation,
} from '../inventory';
import { smithStateOf } from '../npc';
import { isBot, Player } from '../presence';
import { Level } from '../progression';
import { Dead } from '../vitals';
import {
  BUCKLES_COMMANDS,
  BUCKLES_ERRORS,
  type BucklesError,
  type BuckleTemperPayload,
} from './types';

const Count = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const TemperSchema = z.strictObject({ slot: EquipSlotSchema, step: Count, total: Count });
const SlotOnly = z.looseObject({ slot: EquipSlotSchema });

export const temperCommand: CommandHandler<BuckleTemperPayload> = {
  type: BUCKLES_COMMANDS.temper,
  handle(command, ctx) {
    const { world, content, bus } = ctx;
    const entity = command.actor;
    const inventory = entity === null ? undefined : inventoryOf(world, entity);
    // Nobody to answer: not a loaded player.
    if (entity === null || !inventory) return { ok: false, reason: BUCKLES_ERRORS.invalid };
    const slot = SlotOnly.safeParse(command.payload).data?.slot ?? null;
    const refuse = (
      reason: BucklesError,
      more: { level?: number; missing?: number } = {},
    ): CommandResult => {
      bus.emit('buckles.rejected', { entity, slot, reason, ...more });
      return { ok: false, reason };
    };
    const parsed = TemperSchema.safeParse(command.payload);
    if (!parsed.success || isBot(world, entity)) return refuse(BUCKLES_ERRORS.invalid);
    const rules = activeBuckles(content.balance);
    const classId = world.get(entity, Player)?.classId ?? '';
    if (!rules || !Object.hasOwn(rules.bonus, classId)) return refuse(BUCKLES_ERRORS.unavailable);
    if (world.has(entity, Dead)) return refuse(BUCKLES_ERRORS.dead);
    const state = smithStateOf(world, content, entity);
    if (state !== 'ok') return refuse(state);
    const pending = deferBehindBackground(ctx, command);
    if (pending) return pending.ok ? pending : refuse(BUCKLES_ERRORS.busy);
    if ((world.get(entity, Level)?.level ?? 1) < rules.min_level)
      return refuse(BUCKLES_ERRORS.level_too_low, { level: rules.min_level });

    const { step, total } = parsed.data;
    const next = nextBuckleStep(rules, inventory.buckles, parsed.data.slot);
    if (next?.step !== step) return refuse(BUCKLES_ERRORS.not_next);
    if (next.gold !== total) return refuse(BUCKLES_ERRORS.price_changed);
    if (inventory.currency < next.gold)
      return refuse(BUCKLES_ERRORS.not_enough_gold, { missing: next.gold - inventory.currency });
    const plan = planExchange(ctx, entity, [{ itemId: rules.grain, qty: next.grains }], []);
    if (!plan.ok) {
      const missing = next.grains - bagCountOf(world, entity)(rules.grain);
      return refuse(BUCKLES_ERRORS.not_enough_grains, { missing });
    }
    const requested = requestMutation(ctx, entity, {
      reason: 'temper',
      ops: [{ op: 'currency', delta: -next.gold }, ...plan.ops],
      sourceRef: `buckle:${parsed.data.slot}:${step}`,
      buckle: { slot: parsed.data.slot, step },
    });
    if (requested.ok) return { ok: true };
    return refuse(requested.reason === 'busy' ? BUCKLES_ERRORS.busy : BUCKLES_ERRORS.invalid);
  },
};
