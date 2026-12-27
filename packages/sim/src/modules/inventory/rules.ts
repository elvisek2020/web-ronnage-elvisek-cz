import type { ContentBundle, Item } from '@ronnage/content-schema';
import {
  activeBuckles,
  applyChestOps,
  applyInventoryOps,
  compareSlotKeys,
  gearBonusOf,
  isBagSlotKey,
  parseSlotKey,
  sameBuckles,
  temperedBuckles,
  type ApplyOptions,
  type BuckleSteps,
  type ChestKind,
  type ChestSnapshot,
  type InventoryItem,
  type InventorySnapshot,
} from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { refreshStats } from '../progression';
import { Player } from '../presence';
import { setGearBonus } from '../vitals';
import { Inventory } from './components';
import type { InventoryMutation } from './types';

/** Content item by id (own properties only), undefined for unknown ids. */
export function itemOf(content: ContentBundle, itemId: string): Item | undefined {
  return Object.hasOwn(content.items, itemId) ? content.items[itemId] : undefined;
}

/** Largest stack of an item: `max_stack` for stackables, 1 otherwise (unknown ids: 1). */
export function maxStackOf(content: ContentBundle, itemId: string): number {
  return itemOf(content, itemId)?.stackable === true ? content.balance.inventory.max_stack : 1;
}

/** `applyInventoryOps` options of this content (instance ids from `newInstanceId`). */
export function applyOptionsOf(
  content: ContentBundle,
  newInstanceId: (opIndex: number) => string,
): ApplyOptions {
  return {
    bagSlots: content.balance.inventory.slots,
    maxStackOf: (itemId) => maxStackOf(content, itemId),
    newInstanceId,
  };
}

/** M6.5: places of a chest (`balance.chest`), 0 without the rules. */
export function chestPlacesOf(content: ContentBundle, kind: ChestKind): number {
  return content.balance.chest?.[kind === 'own' ? 'own_slots' : 'shared_slots'] ?? 0;
}

/** What a mutation makes of the bag and the buckles (V3), and of its chest when it has one (M6.5); null = it does not fit the view. */
export function applyMutation(
  content: ContentBundle,
  inventory: Readonly<Inventory>,
  { ops, chest, buckle }: Pick<InventoryMutation, 'ops' | 'chest' | 'buckle'>,
  newInstanceId: (opIndex: number) => string,
): {
  bag: Pick<InventorySnapshot, 'currency' | 'items'>;
  buckles: BuckleSteps | undefined;
  chest?: ChestSnapshot;
} | null {
  const options = applyOptionsOf(content, newInstanceId);
  const { revision, currency } = inventory;
  const bag = { revision, currency, items: Object.values(inventory.items) };
  const buckles = buckle ? temperedBuckles(inventory.buckles, buckle) : inventory.buckles;
  if (buckles === null) return null;
  if (!chest) {
    const result = applyInventoryOps(bag, ops, options);
    return result.ok ? { bag: result.snapshot, buckles } : null;
  }
  const { before } = chest;
  const chestSlots = chestPlacesOf(content, before.kind);
  const result = applyChestOps(bag, before, ops, { ...options, chestSlots });
  return result.ok ? { bag: result.bag, buckles, chest: { ...before, ...result.chest } } : null;
}

/** Occupied places sorted by slot key (bag by index, then the paper doll). */
export function sortedItems(inventory: Pick<Inventory, 'items'>): InventoryItem[] {
  return Object.values(inventory.items).sort((a, b) => compareSlotKeys(a.slot, b.slot));
}

/** The item with `instanceId`, undefined when the inventory has none. */
export function findInstance(
  inventory: Pick<Inventory, 'items'>,
  instanceId: string,
): InventoryItem | undefined {
  return Object.values(inventory.items).find((item) => item.instanceId === instanceId);
}

/** True for a valid bag place of this content. */
export function isBagPlace(content: ContentBundle, slot: string): boolean {
  return isBagSlotKey(slot, content.balance.inventory.slots);
}

/** Items keyed by slot (copies), the shape of the `Inventory` component. */
export function itemsBySlot(items: readonly InventoryItem[]): Record<string, InventoryItem> {
  const record: Record<string, InventoryItem> = {};
  for (const item of items) record[item.slot] = { ...item };
  return record;
}

/** Slot keys whose content differs between two item maps (occupied, emptied or replaced). */
export function changedSlots(
  before: Readonly<Record<string, InventoryItem>>,
  after: Readonly<Record<string, InventoryItem>>,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const key of keys) {
    const a = Object.hasOwn(before, key) ? before[key] : undefined;
    const b = Object.hasOwn(after, key) ? after[key] : undefined;
    if (
      a?.instanceId !== b?.instanceId ||
      a?.itemId !== b?.itemId ||
      a?.qty !== b?.qty ||
      (a === undefined) !== (b === undefined)
    ) {
      changed.push(key);
    }
  }
  return changed.sort(compareSlotKeys);
}

/**
 * After the view changed: `inventory.equipment_changed` per changed `equip:*` place, then, when any of them or a buckle (V3) changed, the new gear
 * bonus (`vitals.setGearBonus`) and `progression.refreshStats`, and `inventory.buckles_changed` last.
 */
export function applyEquipmentChanges(
  ctx: SimContext,
  entity: EntityId,
  changed: readonly string[],
  before: Pick<Inventory, 'buckles'>,
): void {
  const { world, bus, content } = ctx;
  const { items, buckles } = world.require(entity, Inventory);
  let worn = false;
  for (const key of changed) {
    const parsed = parseSlotKey(key);
    if (parsed?.kind !== 'equip') continue;
    worn = true;
    const item = Object.hasOwn(items, key) ? items[key] : undefined;
    bus.emit('inventory.equipment_changed', {
      entity,
      slot: parsed.slot,
      itemId: item?.itemId ?? null,
    });
  }
  const tempered = !sameBuckles(before.buckles, buckles);
  if (!worn && !tempered) return;
  setGearBonus(
    world,
    entity,
    gearBonusOf(Object.values(items), content.items, content.sets, {
      rules: activeBuckles(content.balance),
      classId: world.get(entity, Player)?.classId ?? '',
      steps: buckles,
    }),
  );
  refreshStats(ctx, entity);
  if (tempered) bus.emit('inventory.buckles_changed', { entity });
}
