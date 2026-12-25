/**
 * Commands of `chest` (docs/modules/chest.md). The four of a player only PLAN one inventory mutation; bag and chest change when
 * the InventoryService of the server committed it. Every refusal emits exactly one `chest.rejected`, also for a command that
 * waited behind an automatic pickup.
 */
import { CHEST_CONTENT_LIMITS, NPC_CONTENT_LIMITS, type ChestRules } from '@ronnage/content-schema';
import type { ChestKind } from '@ronnage/shared';
import { z } from 'zod';
import type { Command, CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import {
  deferBehindBackground,
  inventoryOf,
  type ChestMutation,
  type Inventory,
} from '../inventory';
import { chestStateOf, npcSessionOf } from '../npc';
import { isBot } from '../presence';
import { Level } from '../progression';
import { Dead } from '../vitals';
import { chestViewOf, planRulesOf, requestLoad, requestMove, showChests } from './api';
import { ChestView } from './components';
import { planMoveInside, planSort, planTransfer, type ChestPlan } from './plan';
import { chestStateIn, noteRevision } from './state';
import {
  CHEST_COMMANDS,
  CHEST_ERRORS,
  type ChestError,
  type ChestLoadedPayload,
  type ChestMovePayload,
  type ChestSortPayload,
  type ChestTransferPayload,
} from './types';

const Id = z.string().min(1).max(NPC_CONTENT_LIMITS.maxIdLength);
const Kind = z.enum(['own', 'shared']);
const Count = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const Amount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const TransferSchema = z
  .strictObject({
    npcId: Id,
    chest: Kind,
    lines: z
      .array(z.strictObject({ instanceId: Id, qty: Count, to: Id.optional() }))
      .max(CHEST_CONTENT_LIMITS.maxLines),
    gold: Count.optional(),
  })
  .refine(
    ({ lines, gold }) =>
      (lines.length > 0 || gold !== undefined) &&
      new Set(lines.map((line) => line.instanceId)).size === lines.length &&
      (lines.length === 1 || lines.every((line) => line.to === undefined)),
  );
const MoveSchema = z.strictObject({
  npcId: Id,
  chest: Kind,
  from: Id,
  to: Id,
  qty: Count.optional(),
});
const SortSchema = z.strictObject({ npcId: Id, chest: Kind });

const snapshotSchema = <K extends ChestKind>(kind: K) =>
  z.object({
    chestId: Id,
    kind: z.literal(kind),
    revision: Amount,
    currency: Amount,
    items: z.array(z.object({ slot: Id, instanceId: Id, itemId: Id, qty: Count })).max(256),
  });
const LoadedSchema = z.object({
  entity: Count,
  npcId: Id,
  chests: z.object({ own: snapshotSchema('own'), shared: snapshotSchema('shared') }).nullable(),
});

/** Who moves things and where, after the checks every move starts with. */
interface Mover {
  entity: EntityId;
  inventory: Inventory;
  view: ChestView;
  rules: ChestRules;
}

/**
 * `CHEST_ERRORS` in order up to `busy`, then `plan`, the budget and the request. A plan without steps is accepted: the owner gets
 * the picture as it is.
 */
function move<S extends z.ZodType<{ npcId: string; chest: ChestKind }>>(
  command: Command<unknown>,
  ctx: SimContext,
  action: ChestMutation['action'],
  schema: S,
  plan: (mover: Mover, payload: z.output<S>) => ChestPlan,
): CommandResult {
  const { world, content, bus } = ctx;
  const entity = command.actor;
  const inventory = entity === null ? undefined : inventoryOf(world, entity);
  // Nobody to answer: not a loaded player.
  if (entity === null || !inventory) return { ok: false, reason: CHEST_ERRORS.invalid };
  const parsed = schema.safeParse(command.payload);
  const npcId = parsed.success ? parsed.data.npcId : '';
  const refuse = (reason: ChestError, missing?: number): CommandResult => {
    const level = content.balance.chest?.shared_put_min_level;
    bus.emit('chest.rejected', {
      entity,
      npcId,
      action,
      reason,
      ...(reason === CHEST_ERRORS.level_too_low && level !== undefined && { level }),
      ...(missing !== undefined && { missing }),
    });
    return { ok: false, reason };
  };
  if (!parsed.success) return refuse(CHEST_ERRORS.invalid);
  if (world.has(entity, Dead)) return refuse(CHEST_ERRORS.dead);
  const state = chestStateOf(world, content, entity, npcId);
  if (state !== 'ok') return refuse(state);
  const view = chestViewOf(world, entity);
  const rules = content.balance.chest;
  // The conversation is open, but the chests are still being read.
  if (!view || !rules) return refuse(CHEST_ERRORS.no_session);
  if (isBot(world, entity)) return refuse(CHEST_ERRORS.invalid);
  const pending = deferBehindBackground(ctx, command);
  if (pending) return pending.ok ? pending : refuse(CHEST_ERRORS.busy);

  const planned = plan({ entity, inventory, view, rules }, parsed.data);
  if (!planned.ok) return refuse(planned.reason, planned.missing);
  if (planned.ops.length === 0) {
    showChests(ctx, entity);
    return { ok: true };
  }
  const refused = requestMove(ctx, entity, npcId, parsed.data.chest, action, planned);
  return refused === null ? { ok: true } : refuse(refused);
}

/** `chest.put` and `chest.take`: between the bag and one chest, everything or nothing. */
function transfer(action: 'put' | 'take'): CommandHandler<ChestTransferPayload> {
  return {
    type: CHEST_COMMANDS[action],
    handle: (command, ctx) =>
      move(command, ctx, action, TransferSchema, ({ entity, inventory, view, rules }, payload) => {
        const { chest: kind, gold } = payload;
        const level = ctx.world.get(entity, Level)?.level ?? 1;
        const mayPut = kind === 'own' || level >= rules.shared_put_min_level;
        if (action === 'put' && !mayPut) return { ok: false, reason: CHEST_ERRORS.level_too_low };
        // Money lies only in the shared chest.
        if (kind === 'own' && gold !== undefined)
          return { ok: false, reason: CHEST_ERRORS.invalid };
        const { revision, currency, items } = inventory;
        const bag = { revision, currency, items: Object.values(items) };
        return planTransfer(action, bag, view[kind], payload, planRulesOf(ctx, kind), mayPut);
      }),
  };
}
export const putCommand = transfer('put');
export const takeCommand = transfer('take');

/** `chest.move`: a stack or a part of it to another place of the same chest. */
export const moveCommand: CommandHandler<ChestMovePayload> = {
  type: CHEST_COMMANDS.move,
  handle: (command, ctx) =>
    move(command, ctx, 'move', MoveSchema, ({ view }, { chest: kind, from, to, qty }) =>
      planMoveInside(
        view[kind],
        { from, to, ...(qty !== undefined && { qty }) },
        planRulesOf(ctx, kind),
      ),
    ),
};

/** `chest.sort`: joins stacks and puts everything in order. */
export const sortCommand: CommandHandler<ChestSortPayload> = {
  type: CHEST_COMMANDS.sort,
  handle: (command, ctx) =>
    move(command, ctx, 'sort', SortSchema, ({ view }, { chest: kind }) => ({
      ok: true,
      ops: planSort(view[kind], ctx.content.items, planRulesOf(ctx, kind)),
    })),
};

/** An answer older than what is known is read again this many times; then the database is right, whatever was known. */
const MAX_STALE_READINGS = 3;

/**
 * `chest.loaded` (trusted): what the room read. A picture older than one that was already seen is read again, so an open window
 * never goes back in time. A newer one also reaches everybody else who looks into the same chest.
 */
export const loadedCommand: CommandHandler<ChestLoadedPayload> = {
  type: CHEST_COMMANDS.loaded,
  handle(command, ctx) {
    const { world, bus } = ctx;
    if (command.actor !== null) return { ok: false, reason: 'forbidden' };
    const parsed = LoadedSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: CHEST_ERRORS.invalid };
    const { entity, chests } = parsed.data;
    const state = chestStateIn(world);
    if (!world.exists(entity)) {
      state.reading.delete(entity);
      return { ok: true };
    }
    const { asked, stale } = state.reading.get(entity) ?? { asked: 1, stale: 0 };
    if (asked > 1) state.reading.set(entity, { asked: asked - 1, stale });
    else state.reading.delete(entity);
    const session = npcSessionOf(world, entity);
    const open = session?.chest === true;

    if (!chests) {
      // An open window keeps its picture: a move on an old one is refused by its revision and read again.
      if (open && !world.has(entity, ChestView)) {
        const { npcId } = session;
        const reason = CHEST_ERRORS.failed;
        bus.emit('chest.rejected', { entity, npcId, action: 'open', reason });
      }
      return { ok: true };
    }
    const both = [chests.own, chests.shared];
    const old = both.some(({ chestId, revision }) => revision < (state.known.get(chestId) ?? 0));
    if (old && stale < MAX_STALE_READINGS) {
      if (!open) return { ok: true };
      state.reading.set(entity, { asked: Math.max(0, asked - 1), stale: stale + 1 });
      requestLoad(ctx, entity, session.npcId);
      return { ok: true };
    }
    for (const { chestId, revision } of both) {
      if (old) state.known.set(chestId, revision);
      else noteRevision(state, chestId, revision);
    }
    if (open) {
      world.add(entity, ChestView, chests);
      showChests(ctx, entity);
    }
    for (const other of world.query(ChestView)) {
      const view = world.require(other, ChestView);
      if (other === entity || view.shared.chestId !== chests.shared.chestId) continue;
      if (view.shared.revision >= chests.shared.revision) continue;
      world.add(other, ChestView, { ...view, shared: chests.shared });
      showChests(ctx, other);
    }
    return { ok: true };
  },
};
