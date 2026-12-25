/**
 * M6.5 (ADR 0084): the clothes of a character on the wire: five item names, head to feet, joined by commas
 * (`guild_helm,guild_armor,,,`); '' = nothing at all. Item ids and not pictures: the server knows nothing about
 * how a piece looks, the client finds its family in the item catalog.
 */

/** Slots of the text, in this order. */
export const WORN_SLOTS = ['head', 'chest', 'legs', 'hands', 'feet'] as const;
export type WornSlot = (typeof WORN_SLOTS)[number];

/** Item id (`item.guild_helm`) per slot; an empty slot is missing. */
export type WornItemIds = Readonly<Partial<Record<WornSlot, string>>>;

export const WORN_LIMITS = {
  /** Longest name of an item without `item.`. */
  maxNameLength: 48,
  /** Longest text: five names and four commas. */
  maxLength: 250,
} as const;

const PREFIX = 'item.';
const NAME = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/** The text of a set of clothes; an id that does not fit counts as nothing in that slot. */
export function encodeWorn(worn: WornItemIds): string {
  const names = WORN_SLOTS.map((slot) => {
    const id = worn[slot] ?? '';
    const name = id.startsWith(PREFIX) ? id.slice(PREFIX.length) : '';
    return name.length <= WORN_LIMITS.maxNameLength && NAME.test(name) ? name : '';
  });
  return names.every((name) => name === '') ? '' : names.join(',');
}

/** Inverse of `encodeWorn`. Never throws: what does not belong into the text is an empty slot. */
export function decodeWorn(text: string): WornItemIds {
  const worn: Partial<Record<WornSlot, string>> = {};
  if (typeof text !== 'string' || text.length > WORN_LIMITS.maxLength) return worn;
  const names = text.split(',');
  WORN_SLOTS.forEach((slot, i) => {
    const name = names[i] ?? '';
    if (name.length <= WORN_LIMITS.maxNameLength && NAME.test(name)) worn[slot] = PREFIX + name;
  });
  return worn;
}
