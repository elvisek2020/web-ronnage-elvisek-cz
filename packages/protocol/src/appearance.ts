/**
 * Character appearance on the wire (M4.3, ADR 0015). A selection is a `slot id -> option id` map
 * (ids from content/appearance.yaml). HTTP carries it as a JSON object; the zone state carries it
 * as one canonical string `slot=option;slot=option` (`PlayerState.appearance`), set once when the
 * player enters (static, costs bytes only on AOI entry). Validation against the content catalog
 * lives in @ronnage/shared (`validateAppearance`, `resolveAppearance`).
 */
import { z } from 'zod';
import { PROTOCOL_LIMITS } from './client-messages';

/** A selection: slot id -> option id. */
export type AppearanceSelection = Readonly<Record<string, string>>;

const APPEARANCE_ID_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/** Slot or option id on the wire (snake_case, bounded). */
export const AppearanceIdSchema = z
  .string()
  .max(PROTOCOL_LIMITS.maxAppearanceIdLength)
  .regex(APPEARANCE_ID_PATTERN, 'must be a snake_case id');

/**
 * Request field (strict): at most `maxAppearanceSlots` entries of snake_case ids. Unknown slots or
 * options are rejected later by the server against content (`appearance_invalid`), not here.
 */
export const AppearanceSelectionSchema = z
  .record(AppearanceIdSchema, AppearanceIdSchema)
  .refine((value) => Object.keys(value).length <= PROTOCOL_LIMITS.maxAppearanceSlots, {
    error: `at most ${PROTOCOL_LIMITS.maxAppearanceSlots} slots`,
  });

/**
 * Canonical wire string of a selection: `slot=option` pairs joined by `;`, in `slotOrder` (the
 * content catalog's slot order); slots missing from `slotOrder` follow sorted by id. Pure and
 * deterministic: equal selections give equal strings.
 */
export function encodeAppearance(
  selection: AppearanceSelection,
  slotOrder: readonly string[] = [],
): string {
  const rank = new Map(slotOrder.map((slot, index) => [slot, index]));
  return Object.keys(selection)
    .sort((a, b) => {
      const ra = rank.get(a) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b) ?? Number.MAX_SAFE_INTEGER;
      return ra !== rb ? ra - rb : a < b ? -1 : a > b ? 1 : 0;
    })
    .map((slot) => `${slot}=${selection[slot]}`)
    .join(';');
}

/**
 * Inverse of `encodeAppearance`. Never throws: malformed pairs, bad ids, duplicate slots after the
 * first, and anything beyond the protocol limits are dropped (the caller resolves missing slots to
 * class defaults with `resolveAppearance`).
 */
export function decodeAppearance(encoded: string): Record<string, string> {
  const selection: Record<string, string> = {};
  if (typeof encoded !== 'string' || encoded.length > PROTOCOL_LIMITS.maxAppearanceLength) {
    return selection;
  }
  let count = 0;
  for (const pair of encoded.split(';')) {
    if (count >= PROTOCOL_LIMITS.maxAppearanceSlots) break;
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;
    const slot = pair.slice(0, separator);
    const option = pair.slice(separator + 1);
    if (!AppearanceIdSchema.safeParse(slot).success) continue;
    if (!AppearanceIdSchema.safeParse(option).success) continue;
    if (Object.hasOwn(selection, slot)) continue;
    selection[slot] = option;
    count++;
  }
  return selection;
}
