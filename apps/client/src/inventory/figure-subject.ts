/**
 * The own figure in the character window (M4.14): own look, weapon, off-hand and (M6.5) clothes from the bag, never from
 * the class.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import {
  decodeAppearance,
  encodeWorn,
  WORN_SLOTS,
  type CharacterSummary,
  type EquipSlotName,
  type PlayableClass,
} from '@ronnage/protocol';
import type { PlayerSnapshot } from '../net';
import type { CharacterPreviewSubject } from '../render/character-preview';
import { equippedGearOf } from '../render/figures/appearance-render';
import { withoutHead } from '../render/figures/wardrobe/pieces';
import type { SettingsStore } from '../settings';
import type { InventoryModel } from './inventory-model';
import { catalogItem } from './item-catalog';

export interface FigureSource {
  readonly character: CharacterSummary;
  /** The own character in the state, undefined = not in the world. */
  readonly self: PlayerSnapshot | undefined;
  readonly model: InventoryModel;
  readonly items: ItemCatalog | null;
  readonly classes: readonly Pick<PlayableClass, 'id' | 'color'>[];
  /** M6.5: `interface.hideHead`. */
  readonly settings: Pick<SettingsStore, 'get'>;
}

/** `tryOn` = a piece from the bag the figure wears for a look („Zkoušíš“): nothing is sent and nobody else sees it. */
export function figureSubject(
  source: FigureSource,
  tryOn: string | null = null,
): CharacterPreviewSubject {
  const { character, self, model, items, classes, settings } = source;
  const tried = tryOn !== null && items ? catalogItem(items, tryOn) : undefined;
  const itemIn = (slot: EquipSlotName, known: string | undefined): string =>
    tried?.slot === slot ? tried.id : ((model.loaded ? model.equipped(slot)?.itemId : known) ?? '');
  const worn = model.loaded
    ? encodeWorn(Object.fromEntries(WORN_SLOTS.map((slot) => [slot, itemIn(slot, '')])))
    : self?.worn;
  // Who tries a helmet on wants to see it.
  const headHidden = settings.get().interface.hideHead && tried?.slot !== 'head';
  const shown = headHidden ? withoutHead(worn) : worn;
  return {
    classId: character.classId,
    color: classes.find((entry) => entry.id === character.classId)?.color ?? '#808080',
    appearance: self?.appearance ? decodeAppearance(self.appearance) : character.appearance,
    equipped: equippedGearOf(
      itemIn('right_hand', self?.weapon),
      itemIn('left_hand', self?.offhand),
      items,
    ),
    ...(shown === undefined ? {} : { worn: shown }),
  };
}
