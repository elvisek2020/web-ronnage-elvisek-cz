/**
 * The road of a class on the creation screen: what the same person can wear at level 10 and 20. Nothing is written down here twice:
 * the clothes and weapons come from the catalog of the game (`req_level`, `classes`, `look`), so the picture never promises a thing
 * nobody can get, and a new class or a new set shows itself.
 */
import { RARITIES, type ItemCatalog, type ItemCatalogEntry } from '@ronnage/content-schema';
import { encodeWorn, WORN_SLOTS, type WornSlot } from '@ronnage/protocol';
import { equippedGearOf } from '../../render/figures/appearance-render';
import type { PreviewSubject } from '../lobby-model';

/** The steps of the road after today. */
export const ROAD_LEVELS: readonly number[] = [10, 20];

/** What somebody of a class can wear at a level: one whole family of clothes and what it holds. */
export interface RoadGear {
  readonly level: number;
  readonly worn: Readonly<Partial<Record<WornSlot, string>>>;
  /** Item ids, '' = nothing. */
  readonly weapon: string;
  readonly offhand: string;
}

/** The later and the rarer one first; the id decides the rest, so every build shows the same. */
function better(a: ItemCatalogEntry, b: ItemCatalogEntry): number {
  return (
    b.reqLevel - a.reqLevel ||
    RARITIES.indexOf(b.rarity) - RARITIES.indexOf(a.rarity) ||
    a.id.localeCompare(b.id)
  );
}

/** The best clothes of one family and the best weapons of `classId` at `level`; null = the class has no such clothes. */
export function roadGearOf(
  catalog: ItemCatalog | null,
  classId: string,
  level: number,
): RoadGear | null {
  if (!catalog) return null;
  const usable = Object.values(catalog.items)
    .filter((item) => item.reqLevel <= level && (item.classes?.includes(classId) ?? true))
    .sort(better);
  const chest = usable.find((item) => item.slot === 'chest' && item.look !== undefined);
  if (!chest) return null;
  const worn: Partial<Record<WornSlot, string>> = {};
  for (const slot of WORN_SLOTS) {
    const piece = usable.find((item) => item.slot === slot && item.look === chest.look);
    if (piece) worn[slot] = piece.id;
  }
  const held = (slot: 'right_hand' | 'left_hand') =>
    usable.find((item) => item.slot === slot && item.visual !== null)?.id ?? '';
  return { level, worn, weapon: held('right_hand'), offhand: held('left_hand') };
}

/** The same person in that gear, bareheaded: the face is what the player has just chosen. */
export function onTheRoad(
  subject: PreviewSubject,
  gear: RoadGear,
  catalog: ItemCatalog | null,
): PreviewSubject {
  return {
    ...subject,
    equipped: equippedGearOf(gear.weapon, gear.offhand, catalog),
    worn: encodeWorn({ ...gear.worn, head: '' }),
  };
}
