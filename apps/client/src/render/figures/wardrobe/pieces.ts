/**
 * M6.5 visible armour: from the items a character wears to the five pieces that draw it. Pure: no three.js, no
 * files. What a piece changes on its neighbours (hair, beard, legs under a robe) is written in its file and
 * applied in `worn-parts.ts`, so a mix of any two families needs no table here. Families and their models:
 * content/visuals/wardrobe.yaml (`Wardrobe`), the family of an item: its `look`.
 */
import {
  type ItemCatalog,
  PLAIN_LOOK,
  type Wardrobe,
  type WardrobeBreath,
} from '@ronnage/content-schema';
import {
  decodeWorn,
  encodeWorn,
  WORN_SLOTS,
  type WornItemIds,
  type WornSlot,
} from '@ronnage/protocol';
import type { ProceduralArmour } from '../../character-model';
import { multiplyColors } from '../colors';

/** What an empty slot shows (a bare head shows the hair). */
export const PLAIN_FAMILY = PLAIN_LOOK;

export { WORN_SLOTS, type WornSlot };

/** One worn item: its id and the family it is drawn as (null = the build does not know it). */
export interface WornItem {
  readonly itemId: string;
  readonly look: string | null;
  /** P2: `item.dye`. */
  readonly dye?: string;
}
export type WornItems = Readonly<Partial<Record<WornSlot, WornItem | null>>>;

/** One slot of a dressed character. */
export interface WornPiece {
  readonly slot: WornSlot;
  /** Class whose set is drawn (not always the class of the wearer). */
  readonly classId: string;
  readonly family: string;
  /** Model asset id of the family. */
  readonly asset: string;
  /** Texture asset id of the class. */
  readonly atlas: string;
  /** P2: colour over the painted one (`#rrggbb`). */
  readonly dye?: string;
}

export interface WornPieces {
  /** Head to feet; a bare head has no entry. */
  readonly pieces: readonly WornPiece[];
  /** Stands in for a piece whose file cannot be loaded. */
  readonly plain: Omit<WornPiece, 'slot'>;
  /** Colours of the procedural figure (`low`). */
  readonly low: ProceduralArmour;
  /** R2.4: all five pieces are of one family whose lines breathe; null = the light stands still. */
  readonly breath: WardrobeBreath | null;
}

/** The worn items with their families; what is no piece for its slot counts as an empty slot. */
export function wornItemsOf(ids: WornItemIds, catalog: ItemCatalog | null): WornItems {
  const worn: Partial<Record<WornSlot, WornItem>> = {};
  for (const slot of WORN_SLOTS) {
    const itemId = ids[slot] ?? '';
    const item = catalog ? own(catalog.items, itemId) : undefined;
    // An item newer than this build is a piece nobody can draw, not a bare head.
    if (item ? item.slot === slot : itemId !== '')
      worn[slot] = {
        ...{ itemId, look: item?.look ?? null },
        ...(item?.dye ? { dye: item.dye } : {}),
      };
  }
  return worn;
}

/**
 * The pieces of a character from the text the server sends (`encodeWorn`). Undefined = the server has not said what it
 * wears: null, the figure then wears the outfit of its class and claims nothing about its equipment.
 */
export function piecesOfWorn(
  text: string | undefined,
  classId: string,
  wardrobe: Wardrobe | null | undefined,
  catalog: ItemCatalog | null,
): WornPieces | null {
  if (text === undefined) return null;
  return piecesOf(wardrobe, classId, wornItemsOf(decodeWorn(text), catalog));
}

/** The text without the helmet or hood (`interface.hideHead`). */
export function withoutHead<T extends string | undefined>(text: T): T | string {
  return text === undefined ? text : encodeWorn({ ...decodeWorn(text), head: '' });
}

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A family drawn by a class, or null when that class has none. */
function sourceOf(
  wardrobe: Wardrobe,
  classId: string,
  family: string,
): Omit<WornPiece, 'slot'> | null {
  const cls = own(wardrobe.classes, classId);
  const entry = cls && own(cls.families, family);
  return cls && entry ? { classId, family, asset: entry.asset, atlas: cls.atlas } : null;
}

/**
 * The pieces of a character of `classId`. A family comes from the class `drawn_by` names, else from the class
 * of the wearer, else from any class that has it; an unknown one is drawn as simple clothes. Null when there is
 * no wardrobe for the class: the figure then wears the outfit of its class as before M6.5. `simple` = family that stands for the
 * simple clothes below the neck (`person.simple`).
 */
export function piecesOf(
  wardrobe: Wardrobe | null | undefined,
  classId: string,
  worn: WornItems,
  simple?: string,
): WornPieces | null {
  const plain = wardrobe ? sourceOf(wardrobe, classId, PLAIN_FAMILY) : null;
  if (!wardrobe || !plain) return null;
  const familyOf = (first: string, family: string): Omit<WornPiece, 'slot'> | null => {
    let source: Omit<WornPiece, 'slot'> | null = null;
    for (const id of [first, classId, ...Object.keys(wardrobe.classes)])
      source ??= sourceOf(wardrobe, id, family);
    return source;
  };
  const folk = simple === undefined ? null : familyOf(classId, simple);
  const pieces: WornPiece[] = [];
  for (const slot of WORN_SLOTS) {
    const item = worn[slot] ?? null;
    if (!item && slot === 'head') continue;
    const look = item?.look ?? null;
    let source =
      item && look !== null ? familyOf(own(wardrobe.drawn_by, item.itemId) ?? classId, look) : null;
    if (folk && slot !== 'head' && (source ?? plain).family === PLAIN_FAMILY) source = folk;
    const dye = source && item?.dye ? { dye: item.dye } : {};
    pieces.push({ slot, ...(source ?? plain), ...dye });
  }
  return { pieces, plain, low: lowOf(wardrobe, pieces), breath: breathOf(wardrobe, pieces) };
}

/** A hidden helmet or hood is not worn for anybody who looks (`encodeWorn` leaves it out), so the set is not whole. */
function breathOf(wardrobe: Wardrobe, pieces: readonly WornPiece[]): WardrobeBreath | null {
  const [first] = pieces;
  if (!first || pieces.length < WORN_SLOTS.length) return null;
  if (pieces.some(({ family }) => family !== first.family)) return null;
  return own(own(wardrobe.classes, first.classId)?.families ?? {}, first.family)?.breath ?? null;
}

/** What the procedural figure shows of the clothes: the chest, and that something is on the head. */
function lowOf(wardrobe: Wardrobe, pieces: readonly WornPiece[]): ProceduralArmour {
  const colorsOf = (slot: WornSlot) => {
    const piece = pieces.find((entry) => entry.slot === slot);
    return piece && own(own(wardrobe.classes, piece.classId)?.families ?? {}, piece.family)?.low;
  };
  const chest = colorsOf('chest');
  const dye = pieces.find(({ slot }) => slot === 'chest')?.dye;
  return {
    cloth: (chest && dye) ?? chest?.cloth ?? null,
    trim: chest?.trim && dye ? multiplyColors(chest.trim, dye) : (chest?.trim ?? null),
    head: colorsOf('head')?.head ?? null,
  };
}

/** Identity of the models (equal keys = the same pieces). */
export function wornKey(worn: WornPieces): string {
  return worn.pieces.map(({ slot, asset, dye = '' }) => `${slot}:${asset}${dye}`).join(',');
}
