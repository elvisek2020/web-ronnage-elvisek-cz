/**
 * The totems of the hall of fame (ADR 0065, docs/modules/client-fame.md) as the client knows them: carved posts of
 * the map (`fame_totem`, tools/map-gen/src/totems.ts), no entity and no message. Whoever stands at one reads the
 * public list, so the server is not asked who stands where. Pure.
 */
import type { MapProp } from '@ronnage/content-schema';

export interface FameTotem {
  /** Order in the map; the pick id counts from it. */
  readonly index: number;
  readonly x: number;
  readonly z: number;
}

export function totemsOf(props: readonly MapProp[]): FameTotem[] {
  return props
    .filter(({ model }) => model === 'fame_totem')
    .map(({ x, z }, index) => ({ index, x, z }));
}

/**
 * Pick and label ids: `-300 - index`, between the labels of the waystones (-1 …) and the quest objects (-500 …,
 * `quests/contracts.ts`). Never sent to the server.
 */
const TOTEM_PICK_ID_BASE = -300;
const TOTEM_PICK_ID_COUNT = 200;

export const totemPickId = (index: number): number => TOTEM_PICK_ID_BASE - index;

/** Index of a pick id, null for any other id. */
export function totemOfPickId(id: number): number | null {
  const index = TOTEM_PICK_ID_BASE - id;
  return Number.isInteger(index) && index >= 0 && index < TOTEM_PICK_ID_COUNT ? index : null;
}

/** The nearest totem within `radiusM`, null = none. */
export function nearestTotem(
  totems: readonly FameTotem[],
  at: { readonly x: number; readonly z: number },
  radiusM: number,
): FameTotem | null {
  let best: FameTotem | null = null;
  let bestM = radiusM;
  for (const totem of totems) {
    const metres = Math.hypot(totem.x - at.x, totem.z - at.z);
    if (metres > bestM) continue;
    best = totem;
    bestM = metres;
  }
  return best;
}
