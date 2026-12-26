/** R2.4: sets of clothes of the content, baked in as `__GEAR_SETS__`; what they add says `wornSetsOf` of @ronnage/shared. */
import type { GearSet } from '@ronnage/content-schema';
import { EQUIP_SLOTS } from '@ronnage/protocol';
import { equipSlotKey, type InventoryModel } from './inventory-model';
import type { WornGear } from './tooltip-model';

/** The baked sets; empty outside a Vite build (tests pass their own) and for a content without any. */
export function bakedGearSets(): readonly GearSet[] {
  return typeof __GEAR_SETS__ === 'undefined' ? [] : __GEAR_SETS__;
}

/** What the words about sets are counted from: the sets of the build and what the bag says is worn now. */
export const wornGearOf = (
  model: Pick<InventoryModel, 'at'>,
  sets: readonly GearSet[] = bakedGearSets(),
): WornGear => ({
  sets,
  worn: EQUIP_SLOTS.flatMap((slot) => model.at(equipSlotKey(slot))?.itemId ?? []),
});
