import { applyChestOps, recordedLedgerEntries, type ChestKind } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import {
  applyOptionsOf,
  chestPlacesOf,
  inventoryOf,
  requestMutation,
  type ChestMutation,
} from '../inventory';
import { npcSessionOf } from '../npc';
import { ChestView } from './components';
import type { ChestPlan, ChestPlanRules } from './plan';
import { chestStateIn, takeRows } from './state';
import { CHEST_ERRORS, type ChestError } from './types';

/** The chests a character has open, undefined without a window. */
export function chestViewOf(world: World, entity: EntityId): ChestView | undefined {
  return world.exists(entity) ? world.get(entity, ChestView) : undefined;
}

/** @internal Sizes and stacks for the planner. */
export function planRulesOf({ content }: SimContext, kind: ChestKind): ChestPlanRules {
  const options = applyOptionsOf(content, () => '');
  return {
    bagSlots: options.bagSlots,
    chestSlots: chestPlacesOf(content, kind),
    maxStackOf: (itemId) => options.maxStackOf(itemId),
  };
}

/** @internal The whole picture for the owner (`chest_open`); nothing without an open window. */
export function showChests({ world, bus }: SimContext, entity: EntityId): void {
  const view = chestViewOf(world, entity);
  const npcId = npcSessionOf(world, entity)?.npcId;
  if (view && npcId !== undefined) bus.emit('chest.opened', { entity, npcId, ...view });
}

/**
 * @internal Asks the room for both chests. One reading is enough for everybody who asks while it is on its way: it stands behind
 * the transactions of the character, and a picture that is too old is noticed (`known`). Only after a lost answer (`withBag`)
 * another one is asked for.
 */
export function requestLoad(
  { world, bus }: SimContext,
  entity: EntityId,
  npcId: string,
  withBag = false,
): void {
  const { reading } = chestStateIn(world);
  const running = reading.get(entity) ?? { asked: 0, stale: 0 };
  if (running.asked > 0 && !withBag) return;
  reading.set(entity, { ...running, asked: running.asked + 1 });
  bus.emit('chest.load_requested', { entity, npcId, withBag });
}

/**
 * @internal The last step of every move: tries the plan on the open chest, takes its ledger rows from the budget of the account
 * and asks for the transaction. Null = asked, otherwise why not.
 */
export function requestMove(
  ctx: SimContext,
  entity: EntityId,
  npcId: string,
  kind: ChestKind,
  action: ChestMutation['action'],
  { ops }: Extract<ChestPlan, { ok: true }>,
): ChestError | null {
  const { world, content, clock } = ctx;
  const inventory = inventoryOf(world, entity);
  const view = chestViewOf(world, entity);
  const rules = content.balance.chest;
  if (!inventory || !view || !rules) return CHEST_ERRORS.no_session;
  const before = view[kind];
  const { revision, currency, items } = inventory;
  const tried = applyChestOps({ revision, currency, items: Object.values(items) }, before, ops, {
    ...applyOptionsOf(content, (opIndex) => `new:${opIndex}`),
    chestSlots: chestPlacesOf(content, kind),
  });
  // More money than a purse can count, or a planner that is wrong: the database would refuse it as well.
  if (!tried.ok) return CHEST_ERRORS.invalid;
  const rows = recordedLedgerEntries(tried.ledger).length;
  // One shared chest per account, so it names the account; the simulation knows no other name for it.
  if (!takeRows(chestStateIn(world), view.shared.chestId, rows, rules, clock.nowMs)) {
    return CHEST_ERRORS.too_fast;
  }
  const reason = action === 'put' ? 'chest_put' : action === 'take' ? 'chest_take' : 'chest_move';
  const requested = requestMutation(ctx, entity, {
    reason,
    ops,
    sourceRef: npcId,
    chest: { action, before, rows },
  });
  if (requested.ok) return null;
  return requested.reason === 'busy' ? CHEST_ERRORS.busy : CHEST_ERRORS.invalid;
}
