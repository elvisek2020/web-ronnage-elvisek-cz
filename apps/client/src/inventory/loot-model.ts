/**
 * M5 (docs/milestones/M5.md §9, §10.1, ADR 0028): the ground drops in the area of interest
 * (`state.loot` snapshots) and the label rules. Pure.
 *
 * - `mine`: the drop may be picked up by the own character now (not protected, or protected with
 *   `ownerId` = the own entity id). A protected drop with `ownerId` 0 belongs to a character that is
 *   not in the zone. The server still checks the owner by character.
 * - Labels: a drop that is mine shows its name in the rarity colour (with `×qty` for stacks, the
 *   money amount for money); another player's protected drop shows the name with „(cizí)“ in grey.
 * - Visibility: by default only labels of drops that are mine and within the nameplate distance;
 *   holding Alt shows every label in the area of interest (also the protected ones).
 * - M4.10 (docs/milestones/M4.10.md §8.2): every drop within `ItemCatalog.loot.labelRadiusM` of the
 *   own character always shows its label (another player's protected one dimmed); `expiring`
 *   (the last `expiryWarningS` seconds) makes the marker blink and fade; the tooltip of a label
 *   says why it is dimmed or about to vanish (`lootLabelHints`).
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { MessageParams, Translate } from '../i18n/translator';
import type { LootSnapshot } from '../net/zone-state';
import { NAMEPLATE_MAX_DISTANCE_M } from '../util/targeting';

/** Grey of a protected drop's label (another player's). */
export const PROTECTED_LABEL_COLOR = '#8f8a80';

export function isMine(
  loot: Pick<LootSnapshot, 'ownerId' | 'isProtected'>,
  selfId: number | null,
): boolean {
  if (!loot.isProtected) return true;
  return selfId !== null && loot.ownerId !== 0 && loot.ownerId === selfId;
}

/** Money drop (the currency id instead of an item id). */
export function isMoney(loot: Pick<LootSnapshot, 'itemId'>, catalog: ItemCatalog | null): boolean {
  return catalog !== null && loot.itemId === catalog.currency.id;
}

export interface LootLabel {
  /** i18n key and params of the text (`ui.loot.label*`). */
  i18nKey: string;
  params: MessageParams;
  /** `#rrggbb` of the text. */
  color: string;
  /** Another player's drop during its protection. */
  protected: boolean;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Label colour of a rarity (catalog), the common colour for unknown ones. */
export function rarityColor(catalog: ItemCatalog | null, rarity: string): string {
  const colors = catalog?.rarityColors as Readonly<Record<string, string>> | undefined;
  const color = colors && Object.hasOwn(colors, rarity) ? colors[rarity] : colors?.common;
  return color && HEX_COLOR.test(color) ? color : '#d9d4c7';
}

/** Text and colour of a drop's label for the viewer `selfId`. */
export function lootLabel(
  loot: LootSnapshot,
  selfId: number | null,
  catalog: ItemCatalog | null,
  t: Translate,
): LootLabel {
  const name =
    isMoney(loot, catalog) && catalog
      ? t(catalog.currency.amountKey, { count: loot.qty })
      : t(loot.nameKey);
  const mine = isMine(loot, selfId);
  if (!mine) {
    return {
      i18nKey: 'ui.loot.label_protected',
      params: { name },
      color: PROTECTED_LABEL_COLOR,
      protected: true,
    };
  }
  const stack = loot.qty > 1 && !isMoney(loot, catalog);
  return {
    i18nKey: stack ? 'ui.loot.label_qty' : 'ui.loot.label',
    params: stack ? { name, qty: loot.qty } : { name },
    color: rarityColor(catalog, loot.rarity),
    protected: false,
  };
}

/**
 * Whether a drop's label is shown (see the file comment). `nearRadiusM` (M4.10, `labelRadiusM`):
 * within it every drop shows its label, also another player's protected one; 0 = off.
 */
export function lootLabelVisible(
  loot: Pick<LootSnapshot, 'ownerId' | 'isProtected'>,
  selfId: number | null,
  distanceM: number | null,
  altHeld: boolean,
  nearRadiusM = 0,
): boolean {
  if (altHeld) return true;
  if (distanceM !== null && nearRadiusM > 0 && distanceM <= nearRadiusM) return true;
  if (!isMine(loot, selfId)) return false;
  return distanceM === null || distanceM <= NAMEPLATE_MAX_DISTANCE_M;
}

/**
 * M4.10: extra tooltip lines of a drop label (i18n keys): another player's protected drop, a drop
 * about to vanish. Empty for an ordinary drop.
 */
export function lootLabelHints(
  loot: Pick<LootSnapshot, 'ownerId' | 'isProtected' | 'expiring'>,
  selfId: number | null,
): string[] {
  const hints: string[] = [];
  if (!isMine(loot, selfId)) hints.push('ui.loot_ground.protected_other');
  if (loot.expiring) hints.push('ui.loot_ground.expiring');
  return hints;
}

/** The drops of the area of interest (one per entity id). */
export class LootModel {
  private readonly drops = new Map<number, LootSnapshot>();

  get size(): number {
    return this.drops.size;
  }

  upsert(loot: LootSnapshot): void {
    this.drops.set(loot.id, { ...loot });
  }

  remove(id: number): boolean {
    return this.drops.delete(id);
  }

  clear(): void {
    this.drops.clear();
  }

  has(id: number): boolean {
    return this.drops.has(id);
  }

  get(id: number): LootSnapshot | undefined {
    return this.drops.get(id);
  }

  values(): IterableIterator<LootSnapshot> {
    return this.drops.values();
  }

  /** Any drop within `radiusM` of a point. */
  near(at: { readonly x: number; readonly z: number }, radiusM: number): boolean {
    return [...this.drops.values()].some(({ x, z }) => Math.hypot(x - at.x, z - at.z) <= radiusM);
  }

  /** The own character may pick one up within `radiusM` of a point (`near` counts what belongs to others, too). */
  mineNear(
    at: { readonly x: number; readonly z: number },
    radiusM: number,
    selfId: number | null,
  ): boolean {
    return this.pickable(selfId).some(({ x, z }) => Math.hypot(x - at.x, z - at.z) <= radiusM);
  }

  /** Drops the own character may pick up now. */
  pickable(selfId: number | null): LootSnapshot[] {
    return [...this.drops.values()].filter((loot) => isMine(loot, selfId));
  }
}
